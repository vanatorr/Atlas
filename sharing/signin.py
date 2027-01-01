"""Browser sign-in. Only the server exchanges the single-use email action code.
A mailbox proof can enroll the first passkey, never replace an existing one.
"""

import hashlib
import os
import re
import secrets
import time

import requests
import jwt
from flask import abort, request
from google.cloud import firestore

import authn

PUBLIC = os.getenv("ATLAS_MODE") == "public"
API = "https://identitytoolkit.googleapis.com/v1/accounts:"
PENDING = "__Host-atlas-email"
READY = "__Host-atlas-enroll"


def sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def address(raw):
    if not isinstance(raw, str) or len(raw) > 253:
        abort(400, description="Enter your email address.")
    mail = raw.strip().lower()
    if not re.fullmatch(
        r"[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9][a-z0-9.-]*[.][a-z]{2,63}", mail
    ):
        abort(400, description="Enter your complete email address.")
    return mail


def opaque(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]{43}", value)


def provider(method, data):
    try:
        result = requests.post(
            API + method,
            params={"key": os.environ["ATLAS_WEB_KEY"]},
            json=data,
            timeout=9,
            allow_redirects=False,
        )
        item = result.json()
    except (KeyError, requests.RequestException, ValueError):
        abort(503, description="Email sign-in is temporarily unavailable.")
    if result.status_code != 200:
        if result.status_code == 429 or "TOO_MANY" in str(
            item.get("error", {}).get("message", "")
        ):
            abort(429, description="Wait before requesting another email.")
        if method == "sendOobCode":
            abort(
                503,
                description="Atlas couldn't send your sign-in email. Try again shortly.",
            )
        abort(
            403,
            description="This sign-in link is invalid or expired. Request a new one.",
        )
    return item


def ticket(db, collection, token):
    if not opaque(token):
        abort(401, description="Request a fresh sign-in link in this browser.")
    return db.collection(collection).document(sha(token))


def start(db, body):
    email = address(body.get("email"))
    now = int(time.time())
    proof = secrets.token_urlsafe(32)
    target = ticket(db, "login_requests", proof)

    @firestore.transactional
    def reserve(tx):
        limits = [
            (db.collection("login_limits").document(sha("mail:" + email)), 4),
            (
                db.collection("login_limits").document(
                    sha("source:" + authn.network())
                ),
                24,
            ),
        ]
        gates = [ref.get(transaction=tx).to_dict() or {} for ref, _ in limits]
        for (ref, maximum), entry in zip(limits, gates):
            stamps = [v for v in entry.get("attempts", []) if v > now - 3600]
            if (
                len(stamps) >= maximum
                or maximum == 4
                and stamps
                and stamps[-1] + 45 > now
            ):
                abort(429, description="Wait a minute before requesting another link.")
            tx.set(ref, dict(attempts=stamps + [now]))
        tx.create(target, dict(email=email, expires=now + 900))

    reserve(db.transaction())
    provider(
        "sendOobCode",
        dict(
            requestType="EMAIL_SIGNIN",
            email=email,
            continueUrl=authn.ORIGIN + "/login",
            canHandleCodeInApp=True,
        ),
    )
    return dict(sent=True), PENDING, proof, 900


def confirm(db, body):
    ref = ticket(db, "login_requests", request.cookies.get(PENDING))
    request_data = ref.get().to_dict()
    if not request_data or request_data["expires"] <= time.time():
        abort(401, description="Open the link in the browser where you requested it.")
    code = body.get("oob")
    if not isinstance(code, str) or not re.fullmatch(r"[A-Za-z0-9_-]{10,512}", code):
        abort(403, description="Invalid sign-in link.")
    result = provider(
        "signInWithEmailLink", dict(email=request_data["email"], oobCode=code)
    )
    uid = result.get("localId")
    lookup = provider("lookup", dict(idToken=result.get("idToken", "")))
    records = lookup.get("users", [])
    if (
        len(records) != 1
        or not uid
        or records[0].get("localId") != uid
        or records[0].get("disabled")
        or records[0].get("emailVerified") is not True
        or address(records[0].get("email")) != request_data["email"]
    ):
        abort(403, description="Atlas couldn't verify that address.")
    receipt = secrets.token_urlsafe(32)
    verified = ticket(db, "verified_mail", receipt)

    @firestore.transactional
    def spend(tx):
        row = ref.get(transaction=tx).to_dict()
        if (
            not row
            or row["expires"] <= time.time()
            or row["email"] != request_data["email"]
        ):
            abort(401, description="Sign-in request expired. Start again.")
        tx.delete(ref)
        tx.create(verified, dict(email=row["email"], expires=int(time.time()) + 420))

    spend(db.transaction())
    return dict(email=request_data["email"]), READY, receipt, 420


def login(tx, db, body):
    email = address(body.get("email"))
    # No mailbox evidence is needed for an existing credential: the assertion
    # itself proves possession. Registration always requires the mailbox receipt.
    subject = sha("atlas-mail-v1:" + email)
    proof = None
    raw = request.cookies.get(READY)
    if opaque(raw):
        ref = ticket(db, "verified_mail", raw)
        row = ref.get(transaction=tx).to_dict()
        if row and row["expires"] > time.time() and row["email"] == email:
            proof = ref
    return dict(email=email, subject=subject, owner=False), proof


# Google Identity Services posts an ID token to Atlas. No access token, refresh
# token or OAuth client secret is used. Fetch keys only from Google's fixed JWKS.
GOOGLE_BROWSER = "__Host-atlas-google"
GOOGLE_ID = os.environ.get("ATLAS_GOOGLE_CLIENT_ID", "").strip()
if GOOGLE_ID and not re.fullmatch(r"[0-9]{6,25}-[a-z0-9]{12,80}\.apps\.googleusercontent\.com", GOOGLE_ID):
    raise RuntimeError("Invalid Atlas web client ID.")

GOOGLE_KEYS = jwt.PyJWKClient(
    "https://www.googleapis.com/oauth2/v3/certs", timeout=6, lifespan=3600
)


def google_config():
    if not PUBLIC or not GOOGLE_ID:
        return None
    raw = request.cookies.get(GOOGLE_BROWSER)
    seed = raw if opaque(raw) else secrets.token_urlsafe(32)
    return seed, sha("google-request:" + seed)


def google_identity(body):
    config = google_config()
    if not config or not opaque(request.cookies.get(GOOGLE_BROWSER)):
        abort(401, description="Refresh Atlas before choosing your Google account.")
    raw = body.get("credential")
    if not isinstance(raw, str) or len(raw) > 12288 or raw.count(".") != 2:
        abort(403, description="Choose your Google account again.")
    try:
        header = jwt.get_unverified_header(raw)
        if header.get("alg") != "RS256" or not re.fullmatch(
            r"[A-Za-z0-9_-]{1,96}", header.get("kid") or ""
        ):
            raise ValueError("Invalid Google token header.")
        signing_key = GOOGLE_KEYS.get_signing_key(header["kid"]).key
        claims = jwt.decode(
            raw,
            signing_key,
            algorithms=["RS256"],
            issuer=["https://accounts.google.com", "accounts.google.com"],
            audience=GOOGLE_ID,
            options={"require": ["sub", "aud", "iat", "exp", "iss", "email", "email_verified", "nonce"],
                     "strict_aud": True},
            leeway=20,
        )
    except (jwt.exceptions.PyJWKClientConnectionError, requests.RequestException):
        abort(503, description="Google is unavailable. Please try again.")
    except (jwt.PyJWTError, ValueError, TypeError, KeyError):
        abort(403, description="Google sign-in expired. Choose your account again.")
    if (
        claims.get("azp", GOOGLE_ID) != GOOGLE_ID
        or claims["email_verified"] is not True
        or claims["nonce"] != config[1]
        or not isinstance(claims["sub"], str)
        or not 1 <= len(claims["sub"]) <= 255
        or not isinstance(claims["iat"], int)
        or claims["iat"] < time.time() - 360
    ):
        abort(403, description="Google sign-in could not be verified. Refresh Atlas.")
    mail = address(claims["email"])
    # Google isn't authoritative for a third-party address without a hosted domain.
    if not mail.endswith("@gmail.com") and not claims.get("hd"):
        abort(403, description="Use Continue with email to verify this non-Gmail address.")
    return dict(email=mail, subject=sha("atlas-mail-v1:" + mail),
                google_id=sha("google-sub:" + claims["sub"]), owner=False), sha(config[1])
