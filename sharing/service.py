"""Atlas shared projects. Every access goes through the same membership check."""

from werkzeug.exceptions import HTTPException
import hashlib
import base64
import json
import os
import re
import secrets
import uuid
import time
from pathlib import Path

from flask import Flask, abort, jsonify, request, send_from_directory
from google.cloud import firestore

app = Flask(__name__, static_folder=None)
app.config.update(MAX_CONTENT_LENGTH=850000)
web = Path(__file__).parent / "web"
db = firestore.Client() if os.getenv("K_SERVICE") else None
roles = ("viewer", "editor", "admin", "owner")
states = (
    "open",
    "unfinished",
    "active",
    "testing",
    "blocked",
    "review",
    "human_review",
    "done",
    "dropped",
    "replaced",
    "deferred",
)
fields = {
    "title": 160,
    "description": 4096,
    "area": 100,
    "next": 2048,
    "owner": 100,
    "blocker": 2048,
    "status": 32,
    "evidence": 8192,
    "dependencies": 80,
}
lifetime = 7 * 86400
slug = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,87}")
secret = re.compile(r"[a-zA-Z0-9_-]{43}")


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def key():
    return secrets.token_urlsafe(32)


def uid():
    return secrets.token_hex(12)


def expect(test, message, code=400):
    if not test:
        abort(code, description=message)


def string(value, limit, required=True):
    expect(
        isinstance(value, str)
        and len(value) <= limit
        and (not required or value.strip()),
        f"Expected text up to {limit} characters.",
    )
    expect("\x00" not in value, "Invalid text.")
    return value.strip()


def identifier(value):
    expect(isinstance(value, str) and slug.fullmatch(value), "Invalid ID.")
    return value


def read(ref, tx):
    return ref.get(transaction=tx).to_dict()


# The host and the identity provider are set at deployment; never trust a client-supplied origin.
import authn
import signin
from flask import g

cookie = authn.SESSION
lifetime = 7 * 86400


def now():
    return int(time.time())


def google_subject():
    if not hasattr(g, "identity"):
        g.identity = authn.google_user()
    return g.identity


def verify(tx):
    auth = request.headers.get("Authorization", "")
    device = auth.startswith("AtlasDevice ") and signin.PUBLIC
    robot = bool(auth) and not device
    token = auth.removeprefix("Bearer ") if robot else request.cookies.get(cookie, "")
    expect(
        (
            device
            and g.desktop
            or secret.fullmatch(token)
            and (not robot or auth.startswith("Bearer "))
        ),
        "Sign in again.",
        401,
    )
    if device:
        expect(
            g.desktop.get("project") and g.desktop["expires"] > now(),
            "Device pairing expired.",
            401,
        )
        g.app_board = g.desktop["project"]
        ref = db.collection("sessions").document(g.desktop["parent"])
    else:
        ref = db.collection("sessions").document(digest(token))
    user = read(ref, tx)
    expect(
        user
        and user["expires"] > now()
        and user["agent"] == robot
        and user.get("gateway") == authn.ORIGIN,
        "This session has expired. Sign in again.",
        401,
    )
    if device:
        expect(
            not user["agent"] and user["id"] == g.desktop["person"],
            "Invalid device pairing.",
            401,
        )
    if robot:
        expect(authn.GUEST and user.get("project"), "Invalid agent access.", 403)
        return user, ref
    if signin.PUBLIC:
        expect(
            user.get("verified")
            and not user.get("agent")
            and user.get("subject") == user.get("id")
            and user["subject"] == digest("atlas-mail-v1:" + user["email"]),
            "Sign in to Atlas again.",
            401,
        )
    elif not authn.GUEST:
        identity = google_subject()
        expect(
            user.get("verified")
            and user["subject"] == identity["subject"]
            and user["email"] == identity["email"],
            "Switch to your invited Google account.",
            401,
        )
    else:
        abort(401, description="Guest access has ended. Ask for an email invitation.")
    person = read(db.collection("accounts").document(user["id"]), tx)
    expect(
        person
        and person.get("epoch", 0) == user.get("epoch", 0)
        and not person.get("disabled"),
        "Device signed out.",
        401,
    )
    user["creator"] = True if signin.PUBLIC else identity["owner"]
    if now() - user["last"] >= 120 and request.json.get("present") is True:
        user["_touch"] = True
    return user, ref


def elevated(actor):
    expect(
        not actor["agent"] and actor.get("verified"),
        "Sign in again to continue.",
        403,
    )
    expect(now() - actor["started"] < 600, "Confirm your identity to continue.", 428)


def establish(tx, person, body):
    actor, duration = authn.record(person)
    body["_ttl"] = duration
    ref = db.collection("sessions").document(digest(body["_session"]))
    tx.create(ref, actor)
    old_token = request.cookies.get(cookie, "")
    if secret.fullmatch(old_token):
        tx.delete(db.collection("sessions").document(digest(old_token)))
    return actor


def google_login(tx, data):
    # Claims come only from the server's verifier. Recheck account and replay
    # protection inside the same transaction that creates the browser session.
    identity, challenge = g.google_login
    ref = db.collection("accounts").document(identity["subject"])
    account = read(ref, tx) or {}
    replay = db.collection("google_logins").document(challenge)
    expect(not read(replay, tx), "Sign-in already completed. Refresh Atlas.", 403)
    expect(
        not account.get("disabled")
        and account.get("subject", ref.id) == ref.id
        and account.get("email", identity["email"]) == identity["email"]
        and account.get("google_id", identity["google_id"]) == identity["google_id"],
        "Use the original Google account for this email.", 403,
    )
    expect(
        not data.get("again") or data["again"] == ref.id,
        "Continue with the same Google account.", 403,
    )
    person = dict(identity, id=ref.id, name=identity["email"], agent=False,
                  creator=True, verified=True, method="google", epoch=account.get("epoch", 0))
    tx.create(replay, {"expires": now() + 600})
    tx.set(ref, dict(email=person["email"], subject=ref.id, verified=True,
                      google_id=identity["google_id"]), merge=True)
    establish(tx, person, data)
    return {"ok": True, "email": person["email"]}


def identity_flow(tx, body):
    proof = None
    if signin.PUBLIC:
        google, proof = signin.login(tx, db, body)
    else:
        google = google_subject()
    sub = google["subject"]
    ref = db.collection("accounts").document(sub)
    account = read(ref, tx)
    expect(
        not account
        or account.get("subject") == sub
        and account.get("email") == google["email"]
        and not account.get("disabled"),
        "Access denied.",
        403,
    )
    grant = None
    if body.get("code"):
        grant = check_invitation(tx, body["code"], google)
    if signin.PUBLIC and not account and not proof:
        expect(
            body["action"] == "challenge", "Verify your address before signing in.", 401
        )
        return {"verifyEmail": True}
    if not signin.PUBLIC and not google["owner"] and not grant:
        choices = ref.collection("projects").stream(transaction=tx)
        authorized = any(
            listed(
                tx,
                db.collection("projects").document(v.id),
                read(
                    db.collection("projects")
                    .document(v.id)
                    .collection("members")
                    .document(sub),
                    tx,
                ),
            )
            for v in choices
        )
        expect(authorized, "Ask for a project invitation.", 403)
    person = dict(
        google,
        id=sub,
        name=google["email"],
        agent=False,
        creator=signin.PUBLIC or google["owner"],
        verified=True,
        epoch=(account or {}).get("epoch", 0),
    )
    if body["action"] == "challenge":
        return authn.options(
            tx, db, person, body["_session"], digest(body.get("code") or "")
        )
    intent = authn.finish(tx, db, person, body, account)
    if signin.PUBLIC and not account:
        expect(proof, "Verify your email before creating a passkey.", 403)
    if proof:
        tx.delete(proof)
    expect(intent == digest(body.get("code") or ""), "Invitation changed.", 403)
    establish(tx, person, body)
    if grant:
        accept(tx, grant, person)
        return {"joined": grant[1].id}
    return {"ok": True}


def active_devices(tx, person_id):
    rows = db.collection("sessions").where(
        filter=firestore.FieldFilter("id", "==", person_id)
    )
    return [
        s
        for s in rows.stream(transaction=tx)
        if s.get("expires") > now() and not s.get("agent")
    ]


def session_view(row, actor, mask):
    v = row.to_dict()
    addr = v.get("ip") or "Unavailable"
    if mask and addr != "Unavailable":
        addr = (
            addr.rsplit(".", 1)[0] + ".*"
            if "." in addr
            else ":".join(addr.split(":")[:3]) + "::"
        )
    return dict(
        id=v["device"],
        label=v["label"],
        ip=addr,
        seen=v["last"],
        current=v["device"] == actor["device"],
        expires=v["expires"],
        online=now() - v["last"] < 240,
    )


def device_action(tx, actor, data):
    rows = active_devices(tx, actor["id"])
    if data["action"] == "devices":
        return {"devices": [session_view(r, actor, False) for r in rows]}
    if data["action"] == "signout_all":
        if actor["verified"]:
            elevated(actor)
        tx.update(
            db.collection("accounts").document(actor["id"]),
            {"epoch": firestore.Increment(1)},
        )
        for r in rows:
            tx.delete(r.reference)
        return {"ok": True}
    row = next((r for r in rows if r.get("device") == data.get("device")), None)
    expect(row, "Device is no longer signed in.", 409)
    tx.delete(row.reference)
    return {"ok": True, "current": row.get("device") == actor["device"]}


def ticket_path(value):
    expect(
        isinstance(value, str) and len(value) <= 160 and value.count(".") == 1,
        "Invalid invite.",
        403,
    )
    project, token = value.split(".")
    expect(secret.fullmatch(token), "Invalid invite.", 403)
    board = db.collection("projects").document(identifier(project))
    return board, board.collection("invites").document(digest(token))


def permission(board, email):
    # The directory is private to this project. Never use a caller-supplied document ID.
    return board.collection("allowed_emails").document(digest(email))


def listed(tx, board, person):
    if (
        not person
        or not person.get("active")
        or not person.get("verified")
        or person.get("agent")
    ):
        return False
    email = person.get("email")
    if not email:
        return False
    grant = read(permission(board, email), tx)
    return bool(
        grant and grant.get("email") == email and grant.get("subject") == person["id"]
    )


def check_invitation(tx, value, identity):
    board, ref = ticket_path(value)
    row = read(ref, tx)
    expect(row and row["expires"] > now(), "Link used, canceled or expired.", 403)
    expect(
        board.id == row.get("project")
        and row.get("verified")
        and identity
        and row.get("email")
        and identity["email"] == row["email"],
        "Use the exact email approved for this project.",
        403,
    )
    grant = read(permission(board, row["email"]), tx)
    expect(
        grant
        and grant.get("pending") == ref.id
        and grant.get("email") == row["email"]
        and not grant.get("subject"),
        "Invitation no longer approved.",
        403,
    )
    issuer = access(tx, board, {"id": row["issuer"], "verified": True}, "admin")
    expect(
        issuer["id"] == row["issuer"]
        and issuer.get("grant") == row.get("issuer_grant"),
        "Invitation issuer changed.",
        403,
    )
    previous = read(board.collection("members").document(identity["subject"]), tx)
    expect(not (previous or {}).get("active"), "You already have project access.", 409)
    return ref, board, row, issuer


def accept(tx, ticket, user):
    ref, board, row, issuer = ticket
    expect(
        user.get("verified")
        and not user.get("agent")
        and user["email"] == row["email"],
        "Use your approved email.",
        403,
    )
    tx.delete(ref)
    tx.set(
        permission(board, row["email"]), dict(email=user["email"], subject=user["id"])
    )
    member = {k: user[k] for k in ("name", "id", "agent", "verified")}
    member.update(
        email=user["email"],
        grant=uid(),
        role=row["role"],
        active=True,
        issuer=issuer["id"],
        joined=now(),
        project_name=row["project_name"],
    )
    tx.set(board.collection("members").document(user["id"]), member)
    tx.set(
        db.collection("accounts")
        .document(user["id"])
        .collection("projects")
        .document(board.id),
        {"name": row["project_name"], "role": row["role"]},
    )
    event(tx, board, user, "Joined as " + row["role"])
    tx.update(
        board,
        {
            "shared": True,
            "arrival": dict(
                id=uid(),
                at=now(),
                name=user["name"],
                role=row["role"],
                person=user["id"],
            ),
        },
    )


def access(tx, board, user, required="viewer"):
    ref = board.collection("members").document(user["id"])
    member = read(ref, tx)
    expect(member and member.get("active"), "Project access revoked.", 403)

    if member.get("agent"):
        expect(
            user.get("agent") and user.get("project") == board.id, "Invalid agent.", 403
        )
        principal = read(board.collection("members").document(member["issuer"]), tx)
        expect(
            listed(tx, board, principal)
            and principal["role"] in ("owner", "admin")
            and principal.get("grant") == member.get("issuer_grant"),
            "Agent authorization revoked.",
            403,
        )
    else:
        expect(
            user.get("verified")
            and not user.get("agent")
            and listed(tx, board, member)
            and member["email"] == user.get("email", member["email"]),
            "Project access revoked.",
            403,
        )
    expect(
        roles.index(member["role"]) >= roles.index(required),
        "Insufficient project permissions.",
        403,
    )
    return dict(member, started=user.get("started", 0), email=user.get("email", ""))


def member_view(member):
    return {
        k: member.get(k) for k in ("name", "role", "id", "agent", "active", "verified")
    }


def item_values(raw):
    expect(
        type(raw) is dict and raw and raw.keys() <= fields.keys(), "Unknown task field."
    )
    changes = {}
    for field, value in raw.items():
        if field == "dependencies":
            expect(
                isinstance(value, list) and len(value) <= fields[field],
                "Invalid prerequisites.",
            )
            changes[field] = list(dict.fromkeys(map(identifier, value)))
        else:
            changes[field] = string(value, fields[field], field in ("title", "status"))
    return changes


def validate_project(tasks):
    expect(len(tasks) <= 500, "This version supports 500 tasks per project.")
    # A cycle or missing prerequisite must never reach a teammate's board.
    seen = set()

    def visit(task_id, path):
        expect(task_id in tasks, "Missing prerequisite: " + task_id)
        expect(task_id not in path, "Dependencies contain a cycle.")
        if task_id in seen:
            return
        entry = tasks[task_id]
        expect(
            entry.get("title") and entry["status"] in states,
            "Check title and status for " + task_id,
        )
        for previous in entry.get("dependencies", []):
            visit(previous, path | {task_id})
        seen.add(task_id)

    for task_id in tasks:
        visit(task_id, set())
    expect(
        len(json.dumps(tasks, ensure_ascii=False).encode()) <= 700000,
        "Project exceeds 700 KB. Share a smaller project.",
    )


def account(name, is_agent=False):
    return {
        "name": string(name, 64),
        "id": uid(),
        "agent": is_agent,
        "expires": int(time.time()) + lifetime,
    }


def event(tx, board, actor, reason, task_id=""):
    now = int(time.time() * 1000)
    tx.create(
        board.collection("events").document(),
        {
            "actor": actor["name"],
            "identity": actor["id"],
            "agent": actor["agent"],
            "at": now,
            "action": reason,
            "task": task_id,
        },
    )
    tx.update(board, {"version": firestore.Increment(1), "changed": now})


def join(tx, board, user, role, actor):
    row = dict(
        user, role=role, issuer=actor["id"], issuer_grant=actor["grant"], active=True
    )
    tx.create(board.collection("members").document(user["id"]), row)
    tx.create(
        db.collection("accounts")
        .document(user["id"])
        .collection("projects")
        .document(board.id),
        {"name": actor["project_name"], "role": role},
    )
    event(tx, board, actor, f"Added {user['name']} as {role}")


def create_project(tx, user, data):
    expect(
        user.get("creator") and user.get("verified") and not user["agent"],
        "Owner access required.",
        403,
    )
    name = string(data.get("name"), 96)
    tasks = {}
    rows = data.get("tasks", [])
    expect(isinstance(rows, list) and len(rows) <= 500, "Check imported tasks.")
    for row in rows:
        expect(type(row) is dict, "Invalid task.")
        tid = identifier(row.get("id"))
        expect(tid not in tasks, "Duplicate task ID.")
        task = item_values({k: v for k, v in row.items() if k != "id"})
        tasks[tid] = {"id": tid, "revision": 1, "status": "open", **task}
    validate_project(tasks)
    # Each installation keeps a stable random board ID. Only a verified creator
    # may publish it, and re-opening an existing board requires ownership.
    project_id = data.get("desktopId") if "desktopId" in data else str(uuid.uuid4())
    expect(
        isinstance(project_id, str)
        and re.fullmatch(
            "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",
            project_id,
        ),
        "Invalid project ID.",
    )
    board = db.collection("projects").document(project_id)
    if "desktopId" in data and read(board, tx):
        access(tx, board, user, "owner")
        return {"id": board.id}
    tx.create(
        board,
        {
            "name": name,
            "version": 1,
            "strict": True,
            "tasks": tasks,
            "brief": string(data.get("brief", ""), 8000, False),
            "changed": int(time.time() * 1000),
        },
    )
    tx.create(
        permission(board, user["email"]), dict(email=user["email"], subject=user["id"])
    )
    tx.create(
        board.collection("members").document(user["id"]),
        dict(
            email=user["email"],
            grant=uid(),
            id=user["id"],
            name=user["name"],
            agent=False,
            verified=True,
            role="owner",
            active=True,
            project_name=name,
            joined=now(),
        ),
    )
    tx.create(
        db.collection("accounts")
        .document(user["id"])
        .collection("projects")
        .document(board.id),
        {"name": name, "role": "owner"},
    )
    tx.create(
        board.collection("events").document(),
        dict(
            actor=user["name"],
            identity=user["id"],
            agent=False,
            at=int(time.time() * 1000),
            action="Created private project",
            task="",
        ),
    )
    return {"id": board.id}


def invite(tx, board, actor, data, agent):
    elevated(actor)
    role = data.get("role", "viewer")
    expect(
        agent or data.get("security") == "google",
        "An approved email is mandatory.",
        403,
    )
    expect(
        role in (("viewer", "editor", "admin") if not agent else ("viewer", "editor")),
        "Admins must use a verified email and passkey.",
        403,
    )
    token = key()
    if agent:
        person = account(data.get("name"), True)
        person.update(
            project=board.id,
            issuer=actor["id"],
            gateway=os.environ["QUICK_ORIGIN"],
            expires=now() + 604800,
            verified=False,
        )
        join(tx, board, person, role, actor)
        tx.create(db.collection("sessions").document(digest(token)), person)
        return {"token": token, "url": os.environ["QUICK_ORIGIN"]}
    minutes = data.get("minutes", 60)
    expect(type(minutes) is int and minutes in (15, 60, 1440), "Invalid expiry.")
    email = string(data.get("email", ""), 253, False).lower()
    expect(
        re.fullmatch(
            r"[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9][a-z0-9.-]*[.][a-z]{2,63}", email
        ),
        "Enter the exact email to approve.",
    )
    expect(email != actor["email"], "Your email is already allowed.")
    permitted = permission(board, email)
    existing = read(permitted, tx)
    expect(
        not existing or not existing.get("subject"),
        "This email already has access.",
        409,
    )
    if existing and existing.get("pending"):
        tx.delete(board.collection("invites").document(existing["pending"]))
    until = now() + minutes * 60
    ref = board.collection("invites").document(digest(token))
    entry = dict(
        project=board.id,
        issuer=actor["id"],
        project_name=actor["project_name"],
        role=role,
        expires=until,
        email=email,
        verified=True,
        issued=now(),
        by=actor["name"],
    )
    entry["issuer_grant"] = actor["grant"]
    tx.set(permitted, dict(email=email, pending=ref.id))
    tx.create(ref, entry)
    event(tx, board, actor, "Approved an email for " + role + " access")
    origin = os.environ["GOOGLE_ORIGIN"]
    # The browser sends only the project path to the HTTP server on navigation.
    return {"url": origin + "/p/" + board.id + "#access=" + token, "expires": until}


def roster(tx, board, member, actor):
    rows = board.collection("members").where(
        filter=firestore.FieldFilter("active", "==", True)
    )
    people = []
    privileged = member["role"] in ("admin", "owner")
    for row in rows.stream(transaction=tx):
        person = row.to_dict()
        if not person.get("agent") and not listed(tx, board, person):
            continue
        profile = member_view(person)
        if privileged and not person["agent"]:
            profile["email"] = person["email"]
        profile["joined"] = person.get("joined", 0)
        if privileged:
            if not person["agent"]:
                profile["devices"] = [
                    session_view(s, actor, False) for s in active_devices(tx, row.id)
                ]
            else:
                profile["expires"] = person.get("expires")
        people.append(profile)
    codes = []
    if privileged:
        future = board.collection("invites").where(
            filter=firestore.FieldFilter("expires", ">", now())
        )
        for row in future.stream(transaction=tx):
            if not row.get("verified") or not row.get("email"):
                continue
            pending = read(permission(board, row.get("email")), tx)
            if not pending or pending.get("pending") != row.id:
                continue
            codes.append(
                dict(
                    id=row.id,
                    **{
                        k: row.get(k)
                        for k in ("email", "role", "verified", "by", "expires")
                    },
                )
            )
    return {"members": people, "invitations": codes}


def cancel(tx, board, actor, data):
    elevated(actor)
    ref = board.collection("invites").document(identifier(data["id"]))
    row = read(ref, tx)
    expect(row, "Invite has already been canceled or used.", 409)
    if row.get("email"):
        allowed = permission(board, row["email"])
        if (read(allowed, tx) or {}).get("pending") == ref.id:
            tx.delete(allowed)
    tx.delete(ref)
    event(tx, board, actor, "Canceled an invitation")
    return {"ok": True}


def manage(tx, board, actor, msg):
    elevated(actor)
    target = board.collection("members").document(identifier(msg.get("id")))
    person = read(target, tx)
    expect(person and person["active"], "Member no longer active.", 409)
    expect(
        actor["id"] != target.id and person["role"] != "owner",
        "Owner access is protected.",
        403,
    )
    role = msg.get("role")
    choices = ["viewer", "editor", "revoke"]
    if person.get("verified") and not person["agent"]:
        choices.append("admin")
    expect(role in choices, "Admins must verify their email and passkey.", 403)
    if not person.get("agent"):
        expect(listed(tx, board, person), "Email is no longer allowed.", 403)
    if role == "revoke":
        if not person["agent"]:
            tx.delete(permission(board, person["email"]))
        tx.update(target, {"active": False})
        tx.delete(
            db.collection("accounts")
            .document(target.id)
            .collection("projects")
            .document(board.id)
        )
    else:
        tx.update(target, {"role": role})
        if not person["agent"]:
            tx.update(
                db.collection("accounts")
                .document(target.id)
                .collection("projects")
                .document(board.id),
                {"role": role},
            )
    event(tx, board, actor, person["name"] + " -> " + role)
    return {"ok": True}


# The browser receives a random challenge derived from the device secret.
# Only a signed-in browser can grant a transfer. Only the originating desktop
# can publish a snapshot or claim the resulting project-scoped session.
def start_share(tx, project, actor, session, data):
    opening = data["action"] == "startOpen"
    expect(
        signin.PUBLIC and (opening or actor.get("creator")) and actor.get("verified")
        and not actor["agent"] and not getattr(g, "desktop", None),
        "Sign in as the project owner.", 403,
    )
    ticket = data.get("ticket")
    expect(type(ticket) is str and secret.fullmatch(ticket), "Reopen Share from Atlas.")
    expect(type(project) is str and re.fullmatch("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", project),
           "Invalid project ID.")
    ref = db.collection("share_requests").document(digest(ticket))
    record = read(ref, tx)
    if record:
        expect(record.get("opening", False) == opening and record["project"] == project and record["parent"] == session.id
               and record["person"] == actor["id"], "Reopen Share from Atlas.",403)
        expect(record["expires"] > now(), "Share expired. Reopen it from Atlas.",410)
        if record.get("complete"):
            return {"ready": True}
        if record.get("error"):
            abort(409,description=record["error"])
        return {"ready": False}
    board = db.collection("projects").document(project)
    if opening:
        access(tx, board, actor)
    elif read(board, tx):
        access(tx, board, actor, "owner")
    tx.create(ref, dict(parent=session.id, project=project,person=actor["id"], opening=opening,
                        expires=min(now()+900,actor["expires"])))
    return {"ready": False}


def publish_share(tx, proof, body):
    # The device secret never passes through a URL, page script or cookie.
    opening = body["action"] == "openShared"
    prefix = "atlas-open-v1:" if opening else "atlas-publish-v1:"
    ticket = base64.urlsafe_b64encode(hashlib.sha256(
        (prefix + proof).encode("ascii")
    ).digest()).decode("ascii").rstrip("=")
    ref = db.collection("share_requests").document(digest(ticket))
    grant = read(ref, tx)
    if not grant:
        return {"ready": False}
    expect(grant.get("opening", False) == opening, "Wrong device request.", 403)
    project = grant["project"] if opening else body.get("project")
    expect(grant["project"] == project and grant["expires"] > now(),
           "That Share request has expired.", 410)
    expect(not grant.get("complete") and not grant.get("error"),"Share already used.",410)
    g.desktop = grant
    actor, parent = verify(tx)
    board = db.collection("projects").document(project)
    existing = read(board, tx)
    if opening:
        expect(existing, "Project unavailable.", 404)
        access(tx, board, actor)
    elif existing:
        access(tx, board, actor, "owner")
    if body["action"] == "shareProbe":
        return {"ready": True, "upload": not existing}
    if not opening and not existing:
        try:
            create_project(tx, actor, dict(
                desktopId=project, name=body.get("name"), tasks=body.get("tasks")
            ))
        except HTTPException as exc:
            if exc.code != 400:
                raise
            # Nothing is written by create_project before validation finishes.
            tx.update(ref, {"error":exc.description})
            return {"error":exc.description}
    token = key()
    tx.create(
        db.collection("desktop_pairs").document(digest(token)),
        dict(parent=parent.id,project=project,person=actor["id"],expires=actor["expires"]),
    )
    tx.update(ref, {"complete": True})
    return dict(session=token, email=actor["email"], expires=actor["expires"],project=project)


def apply(tx, project, data):
    action = data["action"]
    if action == "googleLogin" and signin.PUBLIC:
        return google_login(tx, data)
    if action in ("challenge", "unlock"):
        return identity_flow(tx, data)
    if action == "redeem":
        abort(
            410,
            description="Anonymous links are disabled. Ask for an email invitation.",
        )
    if action == "joinInvite" and signin.PUBLIC:
        actor, session = verify(tx)
        expect(
            not actor["agent"] and actor.get("verified"),
            "Sign in with your invited email.",
            403,
        )
        elevated(actor)
        ticket = check_invitation(tx, data.get("code"), actor)
        expect(ticket[1].id == project, "Open your original project link.", 403)
        accept(tx, ticket, actor)
        return {"joined": ticket[1].id}
    if action == "preview":
        if signin.PUBLIC:
            person, _ = verify(tx)
            expect(not person["agent"], "Sign in with your invited email.", 403)
            identity = person
        else:
            identity = google_subject()
        _, board, entry, actor = check_invitation(tx, data.get("code"), identity)
        return {
            "project": board.id,
            "name": entry["project_name"],
            "role": entry["role"],
            "expires": entry["expires"],
            "by": actor["name"],
        }
    actor, session = verify(tx)
    if getattr(g, "app_board", None):
        expect(
            project == g.app_board
            and action in ("read", "save", "history", "brief", "me", "members"),
            "Use your signed-in browser to manage sharing.",
            403,
        )
    if actor["agent"]:
        expect(
            action in ("me", "read", "save", "history"),
            "Agents can read or submit tasks only.",
            403,
        )
    if not actor["agent"]:
        if actor.pop("_touch", False):
            data["_presence"] = session
        if action in ("devices", "signout_all", "disconnect"):
            data["_presence"] = None
            return device_action(tx, actor, data)
    if action == "appLink":
        expect(
            signin.PUBLIC and not actor["agent"] and actor.get("verified"),
            "Open Atlas in your browser.",
            403,
        )
        board = db.collection("projects").document(identifier(project))
        access(tx, board, actor)
        token = key()
        # One use, limited to the project they just opened. The desktop session
        # can never create projects, generate invites or change permissions.
        ref = db.collection("desktop_pairs").document(digest(token))
        tx.create(
            ref,
            dict(
                parent=session.id,
                project=board.id,
                person=actor["id"],
                expires=actor["expires"],
                claim_until=now() + 60,
            ),
        )
        return {"handoff": token, "project": board.id}
    if action == "me":
        choices = []
        if getattr(g, "app_board", None):
            ref = db.collection("projects").document(g.app_board)
            row = access(tx, ref, actor)
            choices.append(
                dict(id=ref.id, name=read(ref, tx)["name"], role=row["role"])
            )
        elif actor["agent"]:
            ref = db.collection("projects").document(actor["project"])
            access(tx, ref, actor)
            choices.append(dict(id=ref.id, name=read(ref, tx)["name"]))
        else:
            rows = (
                db.collection("accounts").document(actor["id"]).collection("projects")
            )
            for row in rows.stream(transaction=tx):
                ref = db.collection("projects").document(row.id)
                person = read(ref.collection("members").document(actor["id"]), tx)
                if not listed(tx, ref, person) or person["email"] != actor["email"]:
                    continue
                choices.append(
                    dict(
                        id=row.id,
                        name=row.get("name"),
                        role=row.to_dict().get("role", "viewer"),
                    )
                )
        return {
            "name": actor["name"],
            "creator": actor.get("creator", False)
            and not getattr(g, "app_board", None),
            "projects": choices,
            "verified": actor.get("verified", False),
            "id": actor["id"],
            "method": actor.get("method", "passkey"),
            "recent": now() - actor.get("started", 0) < 540,
            "expires": actor.get("expires", 0),
        }
    if action == "logout":
        tx.delete(session)
        data["_presence"] = None
        return {"ok": True}
    if action in ("startShare", "startOpen"):
        return start_share(tx, project, actor, session, data)
    if action == "create":
        return create_project(tx, actor, data)
    board = db.collection("projects").document(identifier(project))
    expect(
        not actor["agent"] or actor["project"] == project,
        "Wrong project for this agent.",
        403,
    )
    needed = {
        "invite": "admin",
        "agent": "admin",
        "access": "admin",
        "members": "viewer",
        "cancelInvite": "admin",
        "save": "editor",
        "brief": "editor",
        "read": "viewer",
        "history": "viewer",
    }
    expect(action in needed, "Unknown action.")
    member = access(tx, board, actor, needed[action])
    if action == "members":
        expect(not actor["agent"], "Use the agent context.", 403)
        return roster(tx, board, member, actor)
    if action == "history":
        events = (
            board.collection("events").order_by("at", direction="DESCENDING").limit(40)
        )
        return {"events": [row.to_dict() for row in events.stream(transaction=tx)]}
    if action == "access":
        return manage(tx, board, member, data)
    if action == "cancelInvite":
        return cancel(tx, board, member, data)
    state = read(board, tx)
    expect(state, "Project unavailable.", 404)
    if action in ("invite", "agent"):
        member["project_name"] = state["name"]
        return invite(tx, board, member, data, action == "agent")
    if action == "read":
        if data.get("since") == state["version"]:
            return {"version": state["version"]}
        return dict(state, id=board.id, member=member_view(member))
    expect(
        type(data.get("version")) is int and data["version"] == state["version"],
        "The project changed. Read the latest version before saving.",
        409,
    )
    if action == "brief":
        expect(not actor["agent"], "Only people can edit the project brief.", 403)
        tx.update(board, {"brief": string(data["brief"], 8000, False)})
        event(tx, board, member, "Edited the project brief")
    else:
        changes = item_values(data.get("fields"))
        tasks = state["tasks"]
        task_id = identifier(data["id"])
        prior = tasks.get(task_id, {})
        expect(
            type(data.get("revision")) is int, "An integer task revision is required."
        )
        expect(
            prior.get("revision", 0) == data.get("revision"),
            "Task changed. Read the latest task before saving.",
            409,
        )
        task = {
            "id": task_id,
            "status": "open",
            **prior,
            **changes,
            "revision": data["revision"] + 1,
        }
        validate_project({**tasks, task_id: task})
        if actor["agent"]:
            expect(
                task["status"] not in ("done", "dropped", "replaced", "human_review")
                and prior.get("status")
                not in ("done", "dropped", "replaced", "human_review"),
                "Agents must submit work for human review.",
                403,
            )
        if prior.get("status") != "done" and task["status"] == "done":
            expect(task.get("evidence"), "Add evidence before marking a task done.")
            expect(
                all(tasks[d]["status"] == "done" for d in task.get("dependencies", [])),
                "Finish dependencies first.",
            )
        tx.update(board, {"tasks": {**tasks, task_id: task}})
        event(
            tx,
            board,
            member,
            "Updated " + ", ".join(changes) if prior else "Created task",
            task_id,
        )
    return {
        "version": state["version"] + 1,
        "revision": task["revision"] if action == "save" else None,
    }


@app.after_request
def headers(response):
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; frame-ancestors 'none'; script-src 'self'; "
        "base-uri 'none'; object-src 'none'; form-action 'self'; connect-src 'self' http://127.0.0.1:47832 http://127.0.0.1:47833"
    )
    if signin.PUBLIC and signin.GOOGLE_ID and request.endpoint == "home":
        provider = "https://accounts.google.com"
        policy = response.headers["Content-Security-Policy"]
        response.headers["Content-Security-Policy"] = (
            policy.replace("script-src 'self';", f"script-src 'self' {provider}/gsi/client;")
            .replace("connect-src 'self'", f"connect-src 'self' {provider}/gsi/")
            + f"; img-src 'self' data:; frame-src {provider}/gsi/; style-src 'self' {provider}/gsi/style"
        )
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Strict-Transport-Security"] = "max-age=31536000"
    response.headers["Permissions-Policy"] = (
        "camera=(), microphone=(), geolocation=(), payment=(), publickey-credentials-get=(self), publickey-credentials-create=(self)"
    )
    response.headers["Cross-Origin-Opener-Policy"] = (
        "same-origin-allow-popups" if signin.PUBLIC and signin.GOOGLE_ID else "same-origin"
    )
    return response


@app.get("/")
@app.get("/login")
@app.get("/p/<project>")
def home(project=None):
    if project is not None:
        identifier(project)
    if not authn.GUEST and not signin.PUBLIC:
        google_subject()
    return send_from_directory(web, "index.html")


@app.get("/assets/<filename>")
def asset(filename):
    return send_from_directory(web, filename)


@app.errorhandler(HTTPException)
def error_response(error):
    return jsonify(error=error.description), error.code


@app.get("/auth-mode")
def mode():
    if authn.GUEST:
        return jsonify(google=False, base=os.environ["GOOGLE_ORIGIN"])
    if signin.PUBLIC:
        flow = signin.google_config()
        if not flow:
            return jsonify(google=True, public=True)
        seed, nonce = flow
        response = jsonify(google=True, public=True, clientId=signin.GOOGLE_ID, nonce=nonce)
        response.set_cookie(signin.GOOGLE_BROWSER,seed,secure=True,httponly=True,
                            samesite="Lax",path="/",max_age=900)
        return response
    identity = google_subject()
    return jsonify(google=True, email=identity["email"])


@app.post("/api")
def api():
    expect(
        request.host_url.split("://")[-1].strip("/") == authn.DOMAIN,
        "Open the official Atlas address.",
        403,
    )
    expect(
        request.mimetype == "application/json"
        and request.headers.get("X-Atlas-Team") == "1",
        "Use the Atlas client.",
        403,
    )
    if signin.PUBLIC and request.headers.get("Authorization", "").startswith(
        "AtlasDevice "
    ):
        expect(
            "Origin" not in request.headers and not request.cookies,
            "Use a paired Atlas app.",
            403,
        )
        proof = request.headers["Authorization"].removeprefix("AtlasDevice ")
        expect(secret.fullmatch(proof), "Invalid app session.", 401)
        g.desktop = {"paired": True}
    elif request.headers.get("Authorization"):
        expect(
            authn.GUEST and "Origin" not in request.headers, "Use an agent client.", 403
        )
    else:
        expect(
            request.headers.get("Origin") == authn.ORIGIN
            and request.headers.get("Sec-Fetch-Site", "same-origin") == "same-origin",
            "Wrong origin.",
            403,
        )
    body = request.get_json(silent=True)
    expect(
        type(body) is dict
        and type(body.get("action")) is str
        and not any(k.startswith("_") for k in body),
        "Invalid request.",
    )
    expect(body["action"] != "join", "Legacy links were permanently disabled.", 410)
    if not authn.GUEST and not signin.PUBLIC:
        google_subject()
    op = body["action"]
    if getattr(g, "desktop", None):
        expect(
            op in ("shareProbe", "publishShare", "openShared", "claimDevice", "me", "read", "brief", "save", "history", "members"),
            "This device is limited to the opened board.",
            403,
        )
    if signin.PUBLIC and op == "googleLogin":
        expect("Authorization" not in request.headers, "Open Atlas in your browser.", 403)
        g.google_login = signin.google_identity(body)
        body.pop("credential", None)
    if signin.PUBLIC and op in ("emailStart", "emailConfirm"):
        expect(
            "Authorization" not in request.headers, "Open Atlas in your browser.", 403
        )
        try:
            reply, name, value, ttl = (
                signin.start if op == "emailStart" else signin.confirm
            )(db, body)
        except HTTPException:
            raise
        except Exception:
            abort(503, description="Sign-in is temporarily unavailable. Try again.")
        response = jsonify(reply)
        response.set_cookie(
            name,
            value,
            secure=True,
            httponly=True,
            samesite="Lax",
            path="/",
            max_age=ttl,
        )
        if op == "emailConfirm":
            response.delete_cookie(
                signin.PENDING, secure=True, httponly=True, samesite="Lax", path="/"
            )
        return response
    body["_session"] = key()

    @firestore.transactional
    def run(tx):
        body.pop("_presence", None)
        if getattr(g, "desktop", None):
            proof = request.headers["Authorization"].removeprefix("AtlasDevice ")
            if op in ("shareProbe", "publishShare", "openShared"):
                return publish_share(tx, proof, body)
            ref = db.collection("desktop_pairs").document(digest(proof))
            record = read(ref, tx)
            expect(
                record
                and record["project"] == body["project"]
                and record["expires"] > now(),
                "Session expired.",
                401,
            )
            if op == "claimDevice":
                expect(record.get("claim_until", 0) > now(), "Open Atlas again.", 403)
                g.desktop = record
                actor, _ = verify(tx)
                board = db.collection("projects").document(record["project"])
                access(tx, board, actor)
                permanent = key()
                record.pop("claim_until")
                tx.delete(ref)
                tx.create(
                    db.collection("desktop_pairs").document(digest(permanent)), record
                )
                return dict(
                    session=permanent, email=actor["email"], expires=record["expires"]
                )
            expect("claim_until" not in record, "Complete device sign-in first.", 403)
            g.desktop = record
        result = apply(tx, body.get("project", ""), body)
        if body.get("_presence"):
            tx.update(
                body["_presence"],
                {"last": now(), "ip": authn.network(), "label": authn.device_label()},
            )
        return result

    try:
        response = jsonify(run(db.transaction(max_attempts=5)))
    except HTTPException:
        raise
    except (KeyError, TypeError, OverflowError, RecursionError):
        abort(400, description="Check the request format.")
    except Exception as error:
        app.logger.error("Workspace request failed: %s", type(error).__name__)
        abort(503, description="Workspace unavailable. Refresh before trying again.")
    if op in ("unlock", "googleLogin"):
        if op == "googleLogin":
            response.delete_cookie(signin.GOOGLE_BROWSER, secure=True, httponly=True, samesite="Lax", path="/")
        response.delete_cookie(
            signin.READY, secure=True, httponly=True, samesite="Lax", path="/"
        )
        response.set_cookie(
            cookie,
            body["_session"],
            max_age=body["_ttl"],
            secure=True,
            httponly=True,
            samesite="Strict",
            path="/",
        )
    if (
        op in ("logout", "signout_all")
        or op == "disconnect"
        and response.json.get("current")
    ):
        response.delete_cookie(
            cookie, secure=True, httponly=True, samesite="Strict", path="/"
        )
        response.delete_cookie(
            signin.READY, secure=True, httponly=True, samesite="Lax", path="/"
        )
        response.delete_cookie(
            signin.PENDING, secure=True, httponly=True, samesite="Lax", path="/"
        )
    return response
