"""Single-machine Atlas roadmap. All task state derives from append-only events."""
from contextlib import contextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path, PureWindowsPath
import re
import sqlite3
import stat
import time

from paths import HOME, DEMO
from research import compact_study, is_research, references
from hierarchy import children_of, dependency_map, public_tasks, parent_change

PROJECT = DEMO
DB = HOME / "projects" / "demo" / "roadmap.sqlite"
CHECKS = ("normal", "alternate", "recovery", "comparison", "challenge")
REVIEWS = ("review", "human_review")
RETIRED = ("dropped", "replaced")
STATUSES = ("open", "unfinished", "active", "testing", "blocked", *REVIEWS, "done", *RETIRED, "deferred")
FIELDS = ("title", "description", "area", "status", "technology", "next",
          "blocker", "evidence", "dependencies", "custom_fields", "codename", "test", "pass", "agent", "reasoning", "why", "parent_id")
SCHEMA = """
CREATE TABLE IF NOT EXISTS events(
 seq INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>=1), action TEXT NOT NULL, at TEXT NOT NULL,
 desk TEXT NOT NULL, thread_id TEXT NOT NULL, attribution TEXT NOT NULL,
 reason TEXT NOT NULL, prior TEXT, result TEXT NOT NULL, UNIQUE(task_id,revision)
);
CREATE TRIGGER IF NOT EXISTS immutable_updates BEFORE UPDATE ON events
 BEGIN SELECT RAISE(ABORT,'append-only'); END;
CREATE TRIGGER IF NOT EXISTS immutable_deletes BEFORE DELETE ON events
 BEGIN SELECT RAISE(ABORT,'append-only'); END;
CREATE TRIGGER IF NOT EXISTS consecutive BEFORE INSERT ON events
 WHEN NEW.revision != COALESCE((SELECT max(revision) FROM events WHERE task_id=NEW.task_id),0)+1
 BEGIN SELECT RAISE(ABORT,'revision conflict'); END;
CREATE TABLE IF NOT EXISTS heads(
 task_id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE REFERENCES events(seq)
);
CREATE TRIGGER IF NOT EXISTS advance_head AFTER INSERT ON events BEGIN
 INSERT INTO heads VALUES(NEW.task_id,NEW.seq) ON CONFLICT(task_id) DO UPDATE SET seq=NEW.seq;
END;
PRAGMA user_version=1;
"""

# Older connected writers retain their original Python validation. Install a
# database guard as well, without rewriting any event or changing schema version.
WRITER_GUARDS = """
CREATE TRIGGER IF NOT EXISTS independent_challenge_gate BEFORE INSERT ON events
WHEN NEW.action IN ('update','revert') AND json_extract(NEW.result,'$.status')='done'
 AND (coalesce(json_type(NEW.result,'$.proof.challenge'),'')!='text'
      OR instr(coalesce(json_extract(NEW.result,'$.proof.challenge'),''),'=>')<2)
BEGIN SELECT RAISE(ABORT,'Review needs an independent challenge. Reconnect Atlas.'); END;
CREATE TRIGGER IF NOT EXISTS hierarchy_parent_gate BEFORE INSERT ON events
WHEN NEW.action!='seed' AND EXISTS(
 SELECT 1 FROM heads h JOIN events e USING(seq)
 WHERE e.action!='delete' AND json_extract(e.result,'$.parent_id')=NEW.task_id
 AND (NEW.action='delete' OR json_extract(NEW.result,'$.status') IN ('dropped','replaced') OR
      (json_extract(e.result,'$.status')!='done' AND
       (json_extract(NEW.result,'$.status') IN ('active','testing','review','human_review','done') OR
        coalesce(json_extract(NEW.result,'$.owner'),'')!=''))))
BEGIN SELECT RAISE(ABORT,'Finish subtasks before accepting or changing their parent'); END;
CREATE TRIGGER IF NOT EXISTS hierarchy_child_gate BEFORE INSERT ON events
WHEN NEW.action!='seed' AND json_extract(NEW.result,'$.status')!='done' AND EXISTS(
 SELECT 1 FROM heads h JOIN events e USING(seq)
 WHERE h.task_id=json_extract(NEW.result,'$.parent_id') AND e.action!='delete'
 AND (json_extract(e.result,'$.status') IN ('active','testing','review','human_review','done') OR
      coalesce(json_extract(e.result,'$.owner'),'')!=''))
BEGIN SELECT RAISE(ABORT,'Release and reopen parent before reopening a subtask'); END;
"""


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def ensure_schema(db):
    # Concurrent first starts can hit SQLITE_BUSY during the initial journal
    # mode switch even with busy_timeout set. Retry only initialization,
    # before any user write, and recheck the version on each attempt.
    for delay in (0.01, 0.02, 0.04, 0.08, 0.16, 0.32, 0.64, None):
        try:
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if version == 0:
                db.execute("PRAGMA journal_mode=WAL")
                db.executescript("BEGIN IMMEDIATE;\n" + SCHEMA + WRITER_GUARDS + "COMMIT;")
            elif version != 1:
                raise ValueError("Unsupported roadmap schema version")
            elif db.execute("""SELECT count(*) FROM sqlite_master WHERE type='trigger'
                               AND name IN ('hierarchy_parent_gate','hierarchy_child_gate',
                                            'independent_challenge_gate')""").fetchone()[0] != 3:
                db.executescript("BEGIN IMMEDIATE;\n" + WRITER_GUARDS + "COMMIT;")
            return
        except sqlite3.OperationalError as exc:
            db.rollback()
            if delay is None or getattr(exc, "sqlite_errorcode", 0) & 255 != sqlite3.SQLITE_BUSY:
                raise
            time.sleep(delay)


@contextmanager
def transaction(write=False):
    DB.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB, timeout=8, isolation_level=None)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA recursive_triggers=ON")
        ensure_schema(db)
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield db
        db.commit()
    finally:
        db.close()  # Closing rolls back any uncommitted write.


def check(ok, message):
    if not ok:
        raise ValueError(message)


def number(n, minimum=0, maximum=2**53-1):
    check(type(n) is int and minimum <= n <= maximum, f"Expected integer {minimum}..{maximum}")
    return n


def text(s, name, size=2048, required=False):
    check(isinstance(s, str) and len(s) <= size and not re.search(
        r"[\x00-\x08\x0b-\x1f\x7f\ud800-\udfff\u202a-\u202e\u2066-\u2069]", s
    ), f"Invalid {name} (max {size} characters)")
    check(not required or s.strip(), f"Missing {name}")
    return s.strip()


def ident(s):
    check(isinstance(s, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,79}", s),
          "Use an ID of 1-80 letters, digits, dots, hyphens or underscores starting with a letter or digit")
    return s


def inherited_session():
    """The session ID an agent client gives its child processes. Codex, then Claude Code."""
    return os.getenv("CODEX_THREAD_ID") or os.getenv("CLAUDE_CODE_SESSION_ID") or ""


def identity(desk, thread_id="", *, initial=False):
    desk = ident(desk)
    inherited = inherited_session()
    if inherited:
        check(thread_id in ("", inherited), "Thread differs from the inherited session ID")
        return desk, ident(inherited), "environment"
    if thread_id:
        return desk, ident(thread_id), "claimed"
    check(initial, "No inherited session ID. Supply thread_id for explicit claimed attribution")
    return desk, "", "unverified"


def validate(task, *, require_brief=True):
    if "parent_id" in task:
        parent = task["parent_id"]
        if parent:
            ident(parent)
            check(not task["id"].startswith("PROP-") and not parent.startswith("PROP-"), "Proposals cannot belong to a task hierarchy")
        else:
            check(parent == "", "Use an existing parent ID or an empty string")
            task.pop("parent_id")
    if task["id"].startswith("PROP-"):
        check(task["status"] == "deferred" and task["area"] == "Proposals" and not task["owner"],
              "Proposals stay outside the work queue. Apply approved changes to the actual task.")
    check(task["status"] in STATUSES, "Invalid status")
    for key in ("area", "title", "description", "next", "blocker", "technology", "owner"):
        required = key in ("area", "title")
        required |= require_brief and key == "description"
        required |= require_brief and key == "next" and task["status"] != "done"
        required |= key == "blocker" and task["status"] == "blocked"
        size = {"title": 160, "area": 100, "owner": 100}.get(key, 2048)
        task[key] = text(task[key], key, size, required)
    for key in ("dependencies", "evidence"):
        values = task[key]
        check(type(values) is list and len(values) <= 64, f"Invalid {key} list")
        items = [ident(v) if key == "dependencies" else text(v, key, 512, True) for v in values]
        check(len(set(items)) == len(items), f"Duplicate entry in {key}")
        task[key] = items
    if "custom_fields" in task:
        custom = task["custom_fields"]
        check(type(custom) is list and len(custom) <= 32, "Use up to 32 custom fields")
        seen_ids, seen_labels = set(), set()
        for field in custom:
            check(type(field) is dict and set(field) == {"id", "label", "value"}, "Invalid custom field")
            key = ident(field["id"])
            label = text(field["label"], "custom field label", 80, True)
            value = text(field["value"], "custom field value", 2048)
            check(key not in seen_ids and label.casefold() not in seen_labels, "Duplicate custom field")
            seen_ids.add(key)
            seen_labels.add(label.casefold())
            field.update(label=label, value=value)
    for key, size in (("codename",60),("test",2048),("pass",2048),("agent",50),("reasoning",32),("why",1024)):
        if key in task:
            task[key] = text(task[key], key, size)
    if task["status"] == "done":
        check(task["evidence"], "Done requires evidence")
        check(not task["blocker"], "Clear the blocker before completing")


def check_graph(tasks):
    children = children_of(tasks)
    links = dependency_map(tasks)
    for key, task in tasks.items():
        parent = task.get("parent_id")
        check(not parent or parent in tasks, f"Unknown parent task: {parent}")
        if children[key]:
            check(task["status"] not in RETIRED, f"Detach or restructure children before retiring {key}")
            if task["owner"] or task["status"] in ("active", "testing", *REVIEWS, "done"):
                check(all(tasks[child]["status"] == "done" for child in children[key]),
                      f"Finish subtasks before starting or accepting {key}")
    # Iterative DFS avoids recursion limits on long production chains.
    done = set()
    for key in tasks:
        stack = [(key, False)]
        visiting = set()
        while stack:
            node, returning = stack.pop()
            if node in done:
                continue
            if returning:
                visiting.remove(node)
                done.add(node)
                continue
            check(node in tasks, f"Missing dependency {node}")
            check(node not in visiting, f"Dependency cycle through {node}")
            visiting.add(node)
            stack.append((node, True))
            stack.extend((k, False) for k in links[node])


def check_parent_change(old, new, tasks, *, metadata_only=False):
    parents = parent_change(old, new, tasks)
    for parent in parents:
        check(not parent["owner"] and parent["status"] in ("open", "unfinished", "blocked", "deferred"),
              "Release and reopen parent before changing its subtasks: " + parent["id"])
    if parents and old:
        released_metadata = metadata_only and not old["claim_thread"] and (
            old["status"] == "done" or not old["owner"] and old["status"] in ("testing", *REVIEWS))
        check(not (new or {}).get("parent_id") or old["status"] not in RETIRED,
              "Retired tasks may be detached but cannot be added as required subtasks")
        check(released_metadata or (not old["owner"] and old["status"] in ("open", "unfinished", "blocked", "deferred", *RETIRED)),
              "Release and reopen the subtask before changing its parent")
    return parents


def touch_parents(db, who, parents, task_id, already_changed=(), reason=""):
    label=re.match(r"^\[[^\]\n]+\] ",reason)
    message=(label[0] if label else "")+"Subtask membership changed: "+task_id
    for parent in parents:
        if parent["id"] in already_changed:
            continue
        new = dict(parent, revision=parent["revision"]+1)
        new.pop("early_start", None)
        append(db, who, "hierarchy", message, parent, new)


def effective_task(row):
    task = json.loads(row[0])
    if task["status"] == "open" and not task["owner"] and row[1] == "release" and row[2] and json.loads(row[2])["status"] == "active":
        task["status"] = "unfinished"
    return task


def current(db, *, agent=False, detail=None):
    rows = db.execute("""SELECT e.result, e.action, CASE WHEN e.action='release' THEN e.prior END
                         FROM heads h JOIN events e USING(seq)
                         WHERE e.action NOT IN ('note','delete') ORDER BY h.rowid""")
    return {t["id"]: compact_study(t) if agent and t["id"] != detail else t
            for t in map(effective_task, rows)}


def _owner_field(task):
    return next((f for f in task.get("custom_fields", []) if f["id"] == "owner-feedback"), None)


def owner_feedback(task):
    return (_owner_field(task) or {}).get("value", "")


def append(db, who, action, reason, previous, task):
    if previous and not task["id"].startswith("NOTE-"):
        check(is_research(task) == is_research(previous),
              "Keep research and delivery classifications stable. Link a separate record via related_tasks.")
    if action != "owner_feedback" and not task["id"].startswith("NOTE-"):
        check(_owner_field(task) == _owner_field(previous or {}),
              "Preserve the owner's feedback. Only the local feedback editor can change it.")
    # Claims during review do not change the decision. Any edited brief needs a fresh decision.
    if action not in ("owner_approval", "claim", "release", "owner_release"):
        task.pop("owner_approval", None)
    at = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    seq = db.execute(
        """INSERT INTO events(task_id,revision,action,at,desk,thread_id,attribution,reason,prior,result)
           VALUES (?,?,?,?,?,?,?,?,?,?)""",
        (task["id"], task["revision"], action, at, *who, text(reason, "reason", 512, True),
         compact(previous) if previous else None, compact(task))).lastrowid
    return {"seq": seq, "id": task["id"], "revision": task["revision"], "status": task["status"]}


def new_task(data, *, initial=False):
    allowed = {"id", *FIELDS} | ({"owner", "revision"} if initial else set())
    check(type(data) is dict and data.keys() <= allowed, "Invalid task fields")
    task = dict(status="open", owner="", claim_thread="", title="", description="", area="",
                technology="", next="", blocker="", dependencies=[], evidence=[], revision=1)
    task.update(data)
    ident(task.get("id"))
    check(not task["id"].startswith("NOTE-"),"Reserved for milestone notes")
    number(task["revision"], 1, 1)
    validate(task)
    if task.get("parent_id"):
        check(task.get("test") and task.get("pass"), "Each new subtask needs its own test and observable pass condition")
    return task


def seed(tasks, desk="atlas-demo", reason="Initial roadmap import"):
    """One atomic import into an empty store. Existing work always wins."""
    with transaction(True) as db:
        if db.execute("SELECT 1 FROM events LIMIT 1").fetchone():
            return 0
        who = identity(desk, initial=True)
        rows = [new_task(t, initial=True) for t in tasks]
        graph = {t["id"]: t for t in rows}
        check(len(graph) == len(rows), "Duplicate seed ID")
        check_graph(graph)
        for t in rows:
            append(db, who, "seed", reason, None, t)
        return len(rows)


def resources(task):
    value=next((f["value"] for f in task.get("custom_fields",[]) if f["id"]=="resources"),"")
    return {key.strip().casefold() for key in re.split(r"[,\n]",value) if key.strip()}


def has_claim(task):
    """Done retains reviewer attribution. Only legacy rows may lack a thread field."""
    owner = task.get("owner")
    thread = task.get("claim_thread", owner)
    return (task["status"] not in ("done", *RETIRED, "deleted")
            and isinstance(owner, str) and bool(owner.strip())
            and isinstance(thread, str) and bool(thread.strip()))


def released(task):
    # A broken claim cannot identify a holder, but it is not safe to offer
    # that card to a new claimant. A normal release records an empty string.
    return task.get("claim_thread") == ""


def reservations(tasks):
    return {r: t["id"] for t in tasks if has_claim(t) for r in resources(t)}


def check_resources(task,tasks):
    current=resources(task)
    for other in tasks.values():
        if other["id"]==task["id"] or not has_claim(other):continue
        overlap=current & resources(other)
        check(not overlap,"Resources reserved by "+other["id"]+": "+", ".join(sorted(overlap)))


def restructure(task_id, expected_revision, parts, desk, reason, thread_id="", completion_ids=None):
    """Replace an unfinished task with scoped parts and preserve the dependency gate atomically."""
    who=identity(desk,thread_id)
    number(expected_revision,1)
    check(isinstance(parts,list) and 1<=len(parts)<=8,"Provide one to eight replacement or split tasks")
    with transaction(True) as db:
        tasks=current(db)
        old=tasks.get(ident(task_id))
        check(old and old["revision"]==expected_revision,"Task revision changed; read the task again")
        check(old["status"] not in ("done",*RETIRED),"Reopen closed work before restructuring")
        check(not old["owner"] or (old["owner"],old["claim_thread"])==who[:2],"Another agent owns this task")
        check(not children_of(tasks)[task_id], "Restructure the subtasks individually before replacing their parent")
        parents = check_parent_change(None, old, tasks)
        check(not review_policy(db,task_id)[0],"Owner decision required before replacing a human-review task; propose the change")
        from milestones import load,placement,conflicts,note
        milestones,_=load(PROJECT,note(db))
        assigned=placement(list(tasks.values()),milestones)
        stage=milestones[assigned[task_id]]["id"] if task_id in assigned else None
        created=[]
        for raw in parts:
            check(isinstance(raw,dict),"Expected task record")
            raw=dict(raw)
            check(not raw.get("parent_id") or raw["parent_id"] == old.get("parent_id"),
                  "Replacement parts inherit the original task's parent")
            if old.get("parent_id"):
                raw["parent_id"] = old["parent_id"]
            attrs=list(raw.get("custom_fields",[]))
            if stage and not any(f.get("id")=="milestone" for f in attrs):attrs.append({"id":"milestone","label":"Milestone","value":stage})
            raw["custom_fields"]=attrs
            new=new_task(raw)
            check(is_research(new) == is_research(old), "Preserve research or delivery classification when replacing work")
            check(new["status"] in ("open","unfinished","testing"),"New parts must remain actionable and unaccepted")
            check(new.get("test") and new.get("pass"),"Each part needs a test and observable pass condition")
            check(new["id"] not in tasks and not db.execute("SELECT 1 FROM heads WHERE task_id=?",(new["id"],)).fetchone(),"Task ID already exists: "+new["id"])
            check(task_id not in new["dependencies"],"Replacement cannot depend on the retired task")
            new["dependencies"]=list(dict.fromkeys(old["dependencies"]+new["dependencies"]))
            validate(new)
            tasks[new["id"]]=new;created.append(new)
        ids=[t["id"] for t in created]
        ends=ids if completion_ids is None else completion_ids
        check(isinstance(ends,list) and ends and len(set(ends))==len(ends) and set(ends)<=set(ids),"Completion IDs must identify the new parts")
        # Each omitted part must be upstream of a completion part, so no required work disappears.
        seen=set();stack=list(ends)
        while stack:
            key=stack.pop()
            if key in seen:continue
            check(key in tasks,"Unknown prerequisite: "+key)
            seen.add(key);stack.extend(tasks[key]["dependencies"])
        check(set(ids)<=seen,"Every split part must be covered by the completion IDs")
        replacements={}
        for t in list(tasks.values()):
            if t["id"]==task_id or task_id not in t["dependencies"]:continue
            check(not t["owner"],"Release the dependent task before changing its prerequisite: "+t["id"])
            check(t["status"]!="done","Reopen accepted dependent: "+t["id"])
            deps=list(dict.fromkeys(d for key in t["dependencies"] for d in (ends if key==task_id else [key])))
            new=dict(t,dependencies=deps,revision=t["revision"]+1);new.pop("early_start",None)
            replacements[t["id"]]=(t,new);tasks[t["id"]]=new
        attrs=[f for f in old.get("custom_fields",[]) if f["id"]!="replacement"]
        if stage and not any(f["id"]=="milestone" for f in attrs):
            attrs.append({"id":"milestone","label":"Milestone","value":stage})
        attrs.append({"id":"replacement","label":"Replaced by","value":", ".join(ids)})
        retired=dict(old,status="replaced",owner="",claim_thread="",custom_fields=attrs,revision=old["revision"]+1);retired.pop("early_start",None)
        retired.pop("parent_id", None)
        tasks[task_id]=retired
        validate(retired)
        check_graph(tasks)
        if milestones:
            allocated=placement(list(tasks.values()),milestones)
            check(all(key in allocated or is_research(tasks[key]) for key in ids),"Each new part needs a valid milestone")
            check(not conflicts(list(tasks.values()),milestones),"Restructure would create backward milestone links")
        for t in created:
            if t["status"]=="testing":check_prerequisites(t,tasks)
            append(db,who,"create","Split or replaced "+task_id+". "+reason[:400],None,t)
        for prior,new in replacements.values():
            append(db,who,"update","Rewired prerequisite "+task_id+" to "+", ".join(ends),prior,new)
        touch_parents(db, who, parents, task_id, replacements, reason)
        result=append(db,who,"update",reason,old,retired)
        return {**result,"parts":ids,"completion_ids":ends,"rewired":list(replacements)}


def create(task, desk, reason, thread_id=""):
    who = identity(desk, thread_id)
    row = new_task(task)
    check(row["status"] != "done", "Create unfinished work first, then review it")
    with transaction(True) as db:
        tasks = current(db)
        check(not db.execute("SELECT 1 FROM heads WHERE task_id=?", (row["id"],)).fetchone(), "Task ID already exists in history")
        parents = check_parent_change(None, row, tasks)
        tasks[row["id"]] = row
        check_graph(tasks)
        if not row["id"].startswith("PROP-"):
            from milestones import load, placement, conflicts, note
            milestones, _ = load(PROJECT, note(db))
            if milestones or is_research(row):
                check(is_research(row) or row["id"] in placement(list(tasks.values()), milestones), "Assign the task to a valid milestone using the milestone custom field or parent")
                check(row.get("test") and row.get("pass"), "Provide the task's test and observable pass condition")
                check(not conflicts(list(tasks.values()), milestones), "Dependency points backward or subtask is outside its parent's milestone")
        if row["status"] in ("active", "testing", *REVIEWS):
            check_prerequisites(row, tasks)
        touch_parents(db, who, parents, row["id"], reason=reason)
        return append(db, who, "create", reason, None, row)


def reparent(task_id, expected_revision, parent_id, desk, reason, thread_id=""):
    """Journal a planning-only relationship, including for previously accepted work."""
    who = identity(desk, thread_id)
    number(expected_revision, 1)
    if parent_id:
        ident(parent_id)
    else:
        check(parent_id == "", "Use an existing parent ID or an empty string")
    with transaction(True) as db:
        tasks = current(db)
        old = tasks.get(ident(task_id))
        check(old and old["revision"] == expected_revision, "Task revision changed; read the task again")
        check(not task_id.startswith("PROP-") and not parent_id.startswith("PROP-"), "Proposals cannot belong to a task hierarchy")
        check(parent_id != old.get("parent_id", ""), "Subtask membership is unchanged")
        new = dict(old, revision=old["revision"]+1)
        if parent_id:
            new["parent_id"] = parent_id
        else:
            new.pop("parent_id", None)
        parents = check_parent_change(old, new, tasks, metadata_only=True)
        tasks[task_id] = new
        check_graph(tasks)
        from milestones import load, placement, conflicts, note
        milestones, _ = load(PROJECT, note(db))
        if milestones:
            placed = placement(list(tasks.values()), milestones)
            check(is_research(new) or task_id in placed, "Task must remain assigned to a milestone")
            check(not conflicts(list(tasks.values()), milestones), "Parent and subtask must share a milestone; check prerequisite order")
        touch_parents(db, who, parents, task_id, reason=reason)
        return append(db, who, "hierarchy", reason, old, new)


def check_prerequisites(row, tasks):
    links = dependency_map(tasks)
    pending = list(links[row["id"]])
    seen = set()
    while pending:
        key = pending.pop()
        if key in seen:
            continue
        seen.add(key)
        check(tasks[key]["status"] == "done", f"Finish dependencies first: {key}")
        pending.extend(links[key])


def receipt(path):
    """Stat project files only. Never open contents or traverse links or junctions."""
    parts = path.replace("\\", "/").split("/")
    check(all(p and p not in (".", "..") and not p.endswith((" ", ".")) and
              not re.search(r'[:*?"<>|\x00-\x1f]', p) and not re.fullmatch(r"(?i)(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])",p.split(".")[0].rstrip())
              for p in parts), "Use project-relative evidence paths")
    current_path = PROJECT
    try:
        for part in parts:
            current_path /= part
            info = current_path.lstat()
            check(not stat.S_ISLNK(info.st_mode) and
                  not getattr(info, "st_file_attributes", 0) & getattr(stat,"FILE_ATTRIBUTE_REPARSE_POINT",0),
                  "Evidence cannot traverse links or junctions")
        check(stat.S_ISREG(info.st_mode) and info.st_size, "Evidence must be a nonempty file")
    except OSError:
        raise ValueError("Missing or inaccessible evidence file") from None
    return {"bytes": info.st_size, "mtime_ns": str(info.st_mtime_ns)}


def completion_proof(proof, reviewed, db=None):
    fields = {*CHECKS, "files", "review_revision", "risks", "handoff"}
    if reviewed["status"] == "human_review":
        fields.add("human_approval")
        check(type(proof) is dict and "human_approval" in proof,
              "Human review requires proof.human_approval pointing to the approval record")
    check(type(proof) is dict and proof.keys() == fields,
          "Done needs proof with review_revision, normal, alternate, recovery, comparison, challenge, files, handoff, risks")
    rev = number(proof["review_revision"], 1)
    check(rev == reviewed["revision"], "Stale proof. Check the current review revision")
    saved = {"kind": "self-report", "review_revision": rev}
    cases = set()
    for name in CHECKS:
        report = text(proof[name], name, 512, True)
        case, _, observation = report.partition("=>")
        key = " ".join(re.findall(r"\w+", case.casefold()))
        key = re.sub(r"^(?:(?:normal|alternate|recovery|comparison|challenge)\s+)+", "", key)
        result = " ".join(re.findall(r"\w+", observation.casefold()))
        check(len(key) >= 3 and len(result) >= 4 and re.search(r"\w", result) and
              result not in ("pass", "passed", "done", "true", "success", "none", "todo", "pending",
                             "fail", "failed", "false", "skipped", "unknown", "untested", "not tested",
                             "not run", "not attempted", "no issues", "no evidence", "unverified",
                             "not applicable", "not checked", "not verified", "no result", "no results") and
              observation.strip() not in reviewed["evidence"] and
              not re.fullmatch(r"\S+\.[a-z]\w*", observation.strip().casefold()),
              f"Use '{name} case => observed result' with a concrete observation")
        check(key not in cases, "Describe five distinct check cases, including an independent challenge")
        cases.add(key)
        saved[name] = report
    for name in ("handoff", "risks"):
        saved[name] = text(proof[name], name, 512, True)
    files = proof["files"]
    check(type(files) is list and 1 <= len(files) <= 8, "Cite 1-8 reviewed evidence files")
    paths = [text(p, "file", 512, True) for p in files]
    check(len(set(paths)) == len(paths) and set(paths) <= set(reviewed["evidence"]),
          "Use distinct file paths already listed in review evidence")
    saved["files"] = paths
    saved["receipts"] = [receipt(p) for p in paths]
    if "human_approval" in fields:
        path = text(proof["human_approval"], "human_approval", 512, True)
        check(PureWindowsPath(path) not in {PureWindowsPath(p) for p in paths},
              "Cite a separate human approval record")
        saved["human_approval"] = path
        if path.startswith("atlas-owner:"):
            approval = reviewed.get("owner_approval") or {}
            check(db is not None and approval.get("reference") == path, "Obtain fresh owner approval for this revision.")
            record = db.execute("""SELECT seq, at, result FROM events WHERE task_id=? AND revision=?
                                AND action='owner_approval' AND attribution='local'
                                AND desk='Local-user' AND thread_id='atlas-board'""",
                                (reviewed["id"], approval["review_revision"] + 1)).fetchone()
            check(record, "Missing local owner approval event.")
            accepted = json.loads(record["result"])
            check(accepted.get("owner_approval") == approval and
                  all(accepted.get(k) == reviewed.get(k) for k in FIELDS),
                  "The approved task changed. Request a fresh owner decision.")
            check(all(approval["evidence"].get(file) == details for file, details in zip(paths, saved["receipts"])),
                  "Review evidence changed since approval. Request a fresh owner decision.")
            saved["approval_receipt"] = {"seq": record["seq"], "at": record["at"], "decision": approval["decision"]}
        else:
            saved["approval_receipt"] = receipt(path)
    return saved


def review_policy(db, task_id):
    """Rebuild policy from immutable events, including records from older clients."""
    authors = set()
    human = False
    previous_approvals = set()
    for row in db.execute("SELECT action,thread_id,result FROM events WHERE task_id=?", (task_id,)):
        state = json.loads(row["result"])
        status = state["status"]
        human |= status == "human_review"
        # A reviewer may claim a submitted task. A claim during implementation
        # or a task edit disqualifies the chat even after releasing or reverting.
        # Merely importing the bootstrap catalog doesn't identify its authors.
        editor = row["action"] in ("create", "update", "revert", "contribute") and status != "done"
        working_claim = row["action"] == "claim" and status not in REVIEWS
        if (editor or working_claim) and row["thread_id"]:
            authors.add(row["thread_id"])
        if status == "done" and (path := state.get("proof", {}).get("human_approval")):
            previous_approvals.add(PureWindowsPath(path))
    return human, sorted(authors), previous_approvals


def record_exception(task_id, revision, desk, thread, reference):
    """Local-only record of an explicit owner decision. No MCP grant operation."""
    ref = text(reference, "decision", 320, True)
    with transaction(True) as db:
        tasks = current(db)
        old = tasks[ident(task_id)]
        check(not old["owner"] and old["revision"] == revision, "Already owned or stale revision")
        pending = [d for d in old["dependencies"] if tasks[d]["status"] != "done"]
        check(pending, "No unfinished dependencies")
        new = dict(old, revision=revision+1, early_start={
            "thread": ident(thread), "desk": ident(desk), "pending":pending, "decision":ref})
        return append(db, identity(desk, thread), "owner_exception", ref, old, new)


def enforce_start(old, new, tasks, action, who):
    pending = {d for d in old["dependencies"] + new["dependencies"] if tasks[d]["status"] != "done"}
    if action == "release":
        new.pop("early_start", None)
        return
    check(not (set(old["dependencies"])-set(new["dependencies"])) & pending,
          "Keep unfinished dependencies. Escalate corrections to the owner.")
    starting = action == "claim" or new["status"] in ("active", "testing", *REVIEWS)
    grant = old.get("early_start", {})
    if pending and starting:
        check((grant.get("desk"),grant.get("thread")) == who[:2] and
              pending <= set(grant.get("pending", [])), "Owner permission required before starting. Unfinished dependencies " + ", ".join(sorted(pending)))
    if not pending or (action != "claim" and not old["claim_thread"]):
        new.pop("early_start", None)


def change(action, task_id, expected_revision, desk, reason, thread_id="", **options):
    who = identity(desk, thread_id)
    number(expected_revision, 1)
    with transaction(True) as db:
        tasks = current(db)
        old = tasks.get(ident(task_id))
        check(old, "Unknown task")
        rev = old["revision"]
        check(rev == expected_revision, f"Revision conflict. Read {task_id} at revision {rev} before retry")
        check("claim_thread" in old, "Legacy task lacks claim metadata. Ask the project owner to recover it.")
        from knowledge import guard
        guard(db, who, action, task_id, tasks)
        if action == "contribute":
            check(old["status"] == "active" and has_claim(old), "Requires an active claim")
            check(not options, "A contribution cannot change the task")
            check_prerequisites(old, tasks)
            return append(db, who, action, reason, old, dict(old, revision=rev+1))
        check(not old["claim_thread"] or (old["owner"], old["claim_thread"]) == who[:2],
              f"Claimed by {old['owner']} in another chat. Request release first")
        new = old.copy()
        if action == "claim":
            check(released(old), "Already claimed or invalid claim metadata")
            check(old["status"] not in ("done", *RETIRED), "Closed task. Reopen before claiming")
            new.update(owner=desk, claim_thread=who[1])
            if old["status"] in ("open", "unfinished"):
                new["status"] = "active"
        elif action == "release":
            check(old["claim_thread"], "No live claim")
            new.update(owner="", claim_thread="")
            if old["status"] in ("active", "open"):
                new["status"] = "unfinished"
        elif action == "update":
            patch = options.pop("patch", None)
            check(type(patch) is dict and patch and patch.keys() <= set(FIELDS), "Invalid patch fields")
            new.update(patch)
        elif action == "revert":
            target = number(options.pop("target_revision", None), 1, rev - 1)
            prior = json.loads(db.execute(
                "SELECT result FROM events WHERE task_id=? AND revision=?", (task_id, target)).fetchone()[0])
            for k in FIELDS:
                if k in prior:
                    new[k] = prior[k]
                else:
                    new.pop(k, None)
            for k in ("codename","test","pass","agent","reasoning","why"):
                if k in prior:
                    new[k] = prior[k]
                else:
                    new.pop(k,None)
            reason = f"Restore revision {target}. " + text(reason, "reason", 460, True)
        else:
            raise ValueError("Unknown operation")
        if new["status"]=="replaced" and old["status"]!="replaced":
            check(False,"Use roadmap_restructure to preserve replacement links and history")
        if new["status"] in RETIRED:
            new.update(owner="", claim_thread="")
            new.pop("early_start", None)
        validate(new, require_brief=action != "release")
        if action in ("update", "revert") and new.get("parent_id") and (new.get("parent_id") != old.get("parent_id") or old.get("test") and old.get("pass")):
            check(new.get("test") and new.get("pass"), "Each subtask needs its own test and observable pass condition")
        parents = check_parent_change(old, new, tasks)
        tasks[task_id] = new
        check_graph(tasks)
        if new["dependencies"] != old["dependencies"] or new.get("custom_fields") != old.get("custom_fields") or parents:
            from milestones import load, placement, conflicts, note
            milestones, _ = load(PROJECT, note(db))
            if milestones and not task_id.startswith("PROP-"):
                check(is_research(new) or task_id in placement(list(tasks.values()), milestones), "Task must remain assigned to a milestone")
                check(not conflicts(list(tasks.values()), milestones), "Dependency points backward or subtask is outside its parent's milestone")
        if has_claim(new) and (not has_claim(old) or resources(old) != resources(new)):
            check_resources(new,tasks)
        enforce_start(old, new, tasks, action, who)
        if new["status"] in ("review", "done"):
            human, authors, approvals = review_policy(db, task_id)
            check(not human or (old["status"] == "human_review" and new["status"] == "done"),
                  "Human review remains required. Return this task to human_review")
        if new["status"] == "done":
            check(old["status"] != "done", "Reopen before editing completed work")
            check_prerequisites(new, tasks)
            check(old["status"] in REVIEWS, "Only review or human_review can move to done")
            check(all(old.get(k) == new.get(k) for k in FIELDS if k != "status"),
                  "Content changed. Review the updated task before completing")
            proof = completion_proof(options.pop("proof", None), old, db)
            check(who[2] == "environment", "Reviewer must inherit a session ID from Codex or Claude Code")
            check(authors, "An identified implementer must submit the task for review first")
            check(who[1].casefold() not in {t.casefold() for t in authors},
                  "Independent reviewer required. A separate chat must check the reviewed revision")
            if human:
                check(PureWindowsPath(proof["human_approval"]) not in approvals,
                      "Obtain a fresh human approval record for the current revision")
            proof.update(reviewer_thread=who[1], reviewer_desk=desk, implementing_threads=authors)
            new["proof"] = proof
            new["claim_thread"] = ""
        elif old["status"] == "done":
            links=dependency_map(tasks)
            for item in tasks.values():
                check(item["status"] != "done" or task_id not in links[item["id"]],
                      f"Reopen completed dependent {item['id']} first")
            new.pop("proof", None)
        check(not options, "Unexpected arguments")
        check(new != old, "No change")
        new["revision"] += 1
        touch_parents(db, who, parents, task_id, reason=reason)
        return append(db, who, action, reason, old, new)


def event(row):
    e = dict(row)
    previous = e.pop("prior")
    e["before"] = json.loads(previous) if previous else None
    e["after"] = json.loads(e.pop("result"))
    return e


def last_seq(db):
    return db.execute("SELECT COALESCE(MAX(seq),0) FROM events").fetchone()[0]


def actor_label(reason):
    tag=re.match(r"^\[([^|\]]*)\|([^|\]]*)(?:\|([^|\]]*))?(?:\|([^|\]]*))?\] (.*)$",reason or "")
    return dict(tool=tag[1],where=tag[2],chat=tag[3] or "",model=tag[4] or "",step=tag[5]) if tag else dict(tool="",where="",chat="",model="",step=reason or "")


def completed_by(db, task_id=None):
    """Attribute completion to the actual Done event, independent of recent-history pagination."""
    sql="""SELECT e.task_id,e.desk,e.thread_id,e.at,e.reason,e.action
           FROM heads h JOIN events head ON head.seq=h.seq
           JOIN events e ON e.seq=(SELECT max(seq) FROM events
             WHERE task_id=h.task_id AND action!='hierarchy' AND json_extract(result,'$.status')='done')
           WHERE json_extract(head.result,'$.status')='done'"""
    params=()
    if task_id is not None:
        sql+=" AND e.task_id=?"
        params=(task_id,)
    result={}
    for row in db.execute(sql,params):
        if row["action"]=="seed":continue
        label=actor_label(row["reason"])
        # Model identity is only reported by the completing call. A previous model
        # selection cannot establish which model performed this review.
        result[row["task_id"]]={"desk":row["desk"],"thread_id":row["thread_id"],"at":row["at"],"tool":label["tool"],"chat":label["chat"],"model":label["model"]}
    return result


def snapshot(limit=100, *, agent=False, detail=None):
    with transaction() as db:
        seq = last_seq(db)
        tasks = list(public_tasks(current(db, agent=agent, detail=detail)).values())
        if agent:
            # Agent consumers need attribution headers, the project plan and deleted IDs.
            # Reading both sides of every event can dwarf the entire working set.
            events = [dict(row) for row in db.execute(
                """SELECT task_id, desk, thread_id, reason, action, at FROM events
                   ORDER BY seq DESC LIMIT ?""", (number(limit, 0, 1000),))]
            from milestones import note
            plan = note(db)
            deleted = {row[0] for row in db.execute(
                "SELECT h.task_id FROM heads h JOIN events e USING(seq) WHERE e.action='delete'")}
            return {"seq": seq, "tasks": tasks, "events": events, "deleted": deleted,
                    "notes": {"NOTE-PLAN": plan} if plan else {}}
        events = [event(r) for r in db.execute(
            "SELECT * FROM events ORDER BY seq DESC LIMIT ?", (number(limit, 0, 1000),))]
        notes = {r[0]:json.loads(r[1]) for r in db.execute(
            "SELECT h.task_id,e.result FROM heads h JOIN events e USING(seq) WHERE e.action='note'")}
        deleted = {r[0]:{"id":r[0],"title":json.loads(r[1])["title"],"status":"deleted"} for r in db.execute(
            "SELECT h.task_id,e.result FROM heads h JOIN events e USING(seq) WHERE e.action='delete'")}
        return {"seq": seq, "tasks": tasks, "events": events, "notes":notes, "deleted":deleted, "completed_by":completed_by(db)}


def history(task_id, limit=10, before_seq=None):
    with transaction() as db:
        bound = 2**53 if before_seq is None else number(before_seq)
        return [event(r) for r in db.execute(
            "SELECT * FROM events WHERE task_id=? AND seq<? ORDER BY seq DESC LIMIT ?",
            (ident(task_id), bound, number(limit, 1, 100)))]


def changes(since=0, limit=10):
    with transaction() as db:
        return [event(r) for r in db.execute(
            "SELECT * FROM events WHERE seq>? ORDER BY seq LIMIT ?",
            (number(since), number(limit, 1, 100)))]


def query(task_id=None, status=None, area=None, search="", limit=10, offset=0, parent_id=None):
    with transaction() as db:
        seq = last_seq(db)
        if task_id is not None:
            ident(task_id)
            tasks = public_tasks(current(db, agent=True, detail=task_id))
            task = tasks.get(task_id)
            if task is None:
                record = db.execute("SELECT result,action,prior FROM heads JOIN events USING(seq) WHERE heads.task_id=?",
                                    (task_id,)).fetchone()
                check(record, "Unknown task")
                task = effective_task(record)
                check(task["status"] != "deleted", "This task was deleted by the project owner")
            return {"seq": seq, "task": task, **references(tasks.values(), task_id), **({"completed_by":completed_by(db,task_id).get(task_id)} if task["status"]=="done" else {})}
        check(status is None or status in STATUSES, "Invalid status")
        search = text(search, "search", 160).casefold()
        if area is not None:
            area = text(area, "area", 100, True)
        number(offset)
        number(limit, 1, 100)
        if parent_id is not None and parent_id != "":
            ident(parent_id)
        matches = []
        for t in public_tasks(current(db, agent=not search)).values():
            if parent_id is not None and (t.get("parent_id") or "") != parent_id:
                continue
            if (area and t["area"] != area) or (status and t["status"] != status):
                continue
            if search and search not in compact(list(t.values())).casefold():
                continue
            matches.append({k: t[k] for k in ("id", "title", "status", "revision", "owner", "parent_id", "progress") if t.get(k)})
        matches.sort(key=lambda t: t["id"])
        return {"seq": seq, "total": len(matches), "tasks": matches[offset:offset+limit]}
