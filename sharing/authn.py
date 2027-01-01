"""Google Identity-Aware Proxy verification, passkeys, and browser device sessions."""

import hashlib
import ipaddress
import json
import os
import re
import secrets
import threading
import time
from urllib.parse import urlsplit

import jwt
import requests
import webauthn
from flask import abort, request
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria as Selection,
    PublicKeyCredentialDescriptor as Descriptor,
    ResidentKeyRequirement as ResidentKey,
    UserVerificationRequirement as Verification,
)

SESSION = "__Host-atlas-v2"
STEP_UP = 600
HOURS = 3600
VERIFY = Verification.REQUIRED
ORIGIN = os.getenv("ATLAS_ORIGIN", "")
DOMAIN = urlsplit(ORIGIN).hostname
OWNER = os.getenv("ATLAS_OWNER_HASH", "")
OWNER_EMAIL = os.getenv("ATLAS_EMAIL_HASH", "")
AUDIENCE = os.getenv("IAP_AUDIENCE", "")
GUEST = os.getenv("ATLAS_MODE") == "guest"
KEYS = {}
LOCK = threading.Lock()


def hash_value(s):
    return hashlib.sha256(s.encode()).hexdigest()


def check(condition, message="Access denied.", code=403):
    if not condition:
        abort(code, description=message)


def trusted_keys():
    # Fetch only Google's fixed signing-key endpoint. Do not take URLs from JWTs.
    with LOCK:
        if KEYS.get("valid_to", 0) < time.monotonic():
            response = requests.get(
                "https://www.gstatic.com/iap/verify/public_key", timeout=5
            )
            response.raise_for_status()
            KEYS.update(keys=response.json(), valid_to=time.monotonic() + 600)
        return KEYS["keys"]


def google_user():
    check(
        not GUEST and AUDIENCE and OWNER and OWNER_EMAIL,
        "Google sign-in is required.",
        401,
    )
    try:
        assertion = request.headers.get("X-Goog-IAP-JWT-Assertion", "")
        check(0 < len(assertion) < 12000, "Sign in with Google.", 401)
        header = jwt.get_unverified_header(assertion)
        check(header["alg"] == "ES256" and isinstance(header["kid"], str))
        claims = jwt.decode(
            assertion,
            trusted_keys()[header["kid"]],
            algorithms=["ES256"],
            issuer="https://cloud.google.com/iap",
            audience=AUDIENCE,
            leeway=30,
            options={
                "require": ["iss", "aud", "iat", "exp", "sub", "email"],
                "strict_aud": True,
            },
        )
        check(0 < claims["exp"] - claims["iat"] <= 660)
        mail = claims["email"].strip().lower()
        subject = claims["sub"].removeprefix("accounts.google.com:")
        check(subject.isdigit() and "@" in mail and len(mail) < 255)
        return {
            "email": mail,
            "subject": hash_value(subject),
            "owner": hash_value(subject) == OWNER and hash_value(mail) == OWNER_EMAIL,
        }
    except (
        jwt.PyJWTError,
        KeyError,
        TypeError,
        AttributeError,
        ValueError,
        requests.RequestException,
    ):
        abort(401, description="Google could not verify your account. Sign in again.")


def device_label():
    ua = request.headers.get("User-Agent", "")[:420]
    platform = next(
        (
            os
            for marker, os in [
                ("iPhone", "iPhone"),
                ("iPad", "iPad"),
                ("Android", "Android"),
                ("Windows", "Windows PC"),
                ("Macintosh", "Mac"),
                ("CrOS", "Chromebook"),
                ("Linux", "Linux"),
            ]
            if marker in ua
        ),
        "Device",
    )
    browser = next(
        (
            title
            for marker, title in [
                ("Edg/", "Edge"),
                ("OPR/", "Opera"),
                ("CriOS/", "Chrome"),
                ("FxiOS/", "Firefox"),
                ("Firefox/", "Firefox"),
                ("Chrome/", "Chrome"),
                ("Safari/", "Safari"),
            ]
            if marker in ua
        ),
        "Browser",
    )
    return browser + " / " + platform


def network():
    # Direct Cloud Run ingress: the front end appends the connecting peer.
    # Never trust user-provided IP fields, X-Real-IP or the left end of the list.
    raw = request.headers.get("X-Forwarded-For", "").rsplit(",", 1)[-1].strip()
    try:
        addr = ipaddress.ip_address(raw)
        if addr.is_global:
            return str(addr)
    except ValueError:
        pass
    return ""


def record(identity):
    now = int(time.time())
    duration = 7 * 86400 if not identity.get("verified") else 8 * HOURS
    device = secrets.token_hex(12)
    return (
        dict(
            identity,
            device=device,
            label=device_label(),
            ip=network(),
            started=now,
            last=now,
            expires=now + duration,
            gateway=ORIGIN,
        ),
        duration,
    )


def credentials(tx, db, person):
    return list(
        db.collection("accounts")
        .document(person)
        .collection("credentials")
        .limit(8)
        .stream(transaction=tx)
    )


def existing_account(tx, db, who):
    return db.collection("accounts").document(who).get(transaction=tx).to_dict()


def options(tx, db, identity, candidate, action):
    # All ceremonies are short-lived, single-use, and scoped to the Google subject.
    identifier = identity["id"]
    keys = credentials(tx, db, identifier)
    register = not keys
    check(
        not register or not existing_account(tx, db, identifier),
        "Use your registered passkey to sign in.",
        403,
    )
    descriptors = [
        Descriptor(id=webauthn.base64url_to_bytes(c.get("id"))) for c in keys
    ]
    if register:
        opt = webauthn.generate_registration_options(
            rp_id=DOMAIN,
            rp_name="Atlas",
            user_id=bytes.fromhex(identifier),
            user_name=identity["email"],
            user_display_name=identity["email"],
            timeout=120000,
            authenticator_selection=Selection(
                user_verification=VERIFY,
                require_resident_key=True,
                resident_key=ResidentKey.REQUIRED,
            ),
        )
    else:
        opt = webauthn.generate_authentication_options(
            rp_id=DOMAIN,
            timeout=120000,
            allow_credentials=descriptors,
            user_verification=VERIFY,
        )
    ref = db.collection("challenges").document(hash_value(candidate))
    challenge = json.loads(webauthn.options_to_json(opt))
    tx.create(
        ref,
        dict(
            person=identifier,
            subject=identity["subject"],
            email=identity["email"],
            register=register,
            challenge=challenge["challenge"],
            expires=int(time.time()) + 150,
            action=action,
        ),
    )
    return {"nonce": candidate, "register": register, "options": challenge}


def finish(tx, db, person, payload, existing):
    nonce = payload.get("nonce")
    check(type(nonce) is str and re.fullmatch(r"[a-zA-Z0-9_-]{43}", nonce))
    ref = db.collection("challenges").document(hash_value(nonce))
    challenge = ref.get(transaction=tx).to_dict()
    check(
        challenge
        and challenge["expires"] > time.time()
        and challenge["person"] == person["id"]
        and challenge["email"] == person["email"]
        and challenge["subject"] == person["subject"],
        "Sign-in timed out. Try again.",
        401,
    )
    item = payload.get("credential")
    check(
        isinstance(item, dict)
        and len(json.dumps(item)) < 23500
        and type(item.get("id")) is str
    )
    collection = (
        db.collection("accounts").document(person["id"]).collection("credentials")
    )
    doc = collection.document(hash_value(item["id"]))
    data = doc.get(transaction=tx).to_dict()
    kwargs = dict(
        credential=item,
        expected_origin=ORIGIN,
        expected_rp_id=DOMAIN,
        expected_challenge=webauthn.base64url_to_bytes(challenge["challenge"]),
        require_user_verification=True,
    )
    if challenge["register"]:
        check(
            not existing and not data and not credentials(tx, db, person["id"]),
            "A passkey is already registered. Sign in with it.",
            409,
        )
        try:
            auth = webauthn.verify_registration_response(**kwargs)
        except Exception:
            abort(403, description="Atlas could not verify this passkey. Try again.")
        check(auth.user_verified)
        tx.create(
            doc,
            dict(
                id=item["id"],
                public=auth.credential_public_key,
                counter=auth.sign_count,
            ),
        )
        tx.set(
            doc.parent.parent,
            dict(email=person["email"], subject=person["subject"], verified=True),
        )
    else:
        check(data and existing, "Use the passkey for this Atlas account.", 403)
        try:
            auth = webauthn.verify_authentication_response(
                **kwargs,
                credential_public_key=data["public"],
                credential_current_sign_count=data["counter"]
            )
        except Exception:
            abort(403, description="Passkey check failed. Try your registered device.")
        check(auth.user_verified)
        tx.update(doc, {"counter": auth.new_sign_count})
    tx.delete(ref)
    return challenge["action"]
