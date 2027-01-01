"""Narrow public API shared by MCP and the CLI."""

import json
import time
import tempfile
import re
from pathlib import Path
import research
from agent_instructions import WHITEBOARD_RULE, DIAGRAM_FORMAT

from paths import ATLAS_ROOT, HOME
ROOT = ATLAS_ROOT


def prerequisites(task):
    return task.get("effective_dependencies", task["dependencies"])


def guide(file):
    return [] if file == "tracks.json" else {}


def readiness(task, db):
    ready = (task["status"] in ("open", "unfinished") and store.released(task)
             and task["description"] and task["next"]
             and all(db[d]["status"] == "done" for d in prerequisites(task)))
    if ready:
        priority = next((f["value"] for f in task.get("custom_fields", [])
                         if f["id"] == "priority"), "")
        return 0 if priority == "First" else 1
    return {"deferred": 3, "done": 4}.get(task["status"], 2)


def acceptance_fields(task, defaults=None):
    fields = dict(defaults or {})
    for field in task.get("custom_fields", []):
        if field["id"] in ("test", "pass") and field["value"].strip():
            fields.setdefault(field["id"], field["value"])
    for name in ("test", "pass"):
        if task.get(name):
            fields[name] = task[name]
    return fields


def plan_audit(snap=None):
    """Compact structural review for a project plan. Readiness is not staffing."""
    snap = snap if snap is not None else store.snapshot(limit=0, agent=True)
    all_tasks = snap["tasks"]
    tasks = [t for t in all_tasks if not research.is_research(t)]
    db = {t["id"]: t for t in all_tasks}
    depths = {}
    def depth(t):
        key = t["id"]
        if key not in depths:
            depths[key] = max((depth(db[d]) + 1 for d in prerequisites(t) if db[d]["status"] != "done"), default=0)
        return depths[key]
    for t in tasks:
        depth(t)
    ready = [t for t in tasks if readiness(t, db) < 2]
    levels = {}
    for t in tasks:
        if t["status"] in ("open", "unfinished") and depths[t["id"]] > 0:
            levels.setdefault(depths[t["id"]], []).append(t["id"])
    from milestones import load, placement
    milestones, _ = load(store.PROJECT, snap.get("notes", {}).get("NOTE-PLAN"))
    placed = placement(all_tasks, milestones)
    current = next((i for i in range(len(milestones)) if any(placed.get(t["id"]) == i and t["status"] not in ("done", "deferred", *store.RETIRED) for t in tasks)), None)
    current_ready = [t for t in ready if current is None or placed.get(t["id"]) == current]
    first = [t for t in current_ready if readiness(t, db) == 0] or current_ready
    selected = {}
    for t in sorted(first, key=lambda t: t["area"]):
        selected.setdefault(t["area"], t["id"])
    from milestones import conflicts
    backwards = conflicts(all_tasks, milestones)
    research_gates = {t["id"]: [key for key in prerequisites(t) if research.is_research(db[key])]
                      for t in tasks}
    checks = guide("checks.json")
    incomplete = {}
    for t in tasks:
        if t["status"] == "deferred":
            continue
        criteria = acceptance_fields(t, checks.get(t["id"]))
        incomplete[t["id"]] = [k for k in ("description", "next", "test", "pass")
                               if not (t.get(k) or criteria.get(k))]
    roots = [t["id"] for t in tasks if not prerequisites(t) and t["status"] not in ("done", "deferred", *store.RETIRED)]
    return dict(seq=snap["seq"], milestones=[{"id":m["id"],"title":m["title"],"tasks":sum(placed.get(t["id"])==i for t in tasks)} for i,m in enumerate(milestones)], current_milestone=milestones[current]["id"] if current is not None else None, unplaced=[t["id"] for t in tasks if t["id"] not in placed] if milestones else [], backwards_links=backwards, tasks=len(tasks), links=sum(len(prerequisites(t)) for t in tasks),
                hierarchy={t["id"]:{"children":t["children"],"progress":t["progress"]} for t in tasks if t.get("children")},
                research_gates={key: ids for key, ids in research_gates.items() if ids},
                roots=roots, eligible=[t["id"] for t in ready], first_by_department=selected,
                dependency_layers=dict(sorted(levels.items())), missing_brief={k:v for k,v in incomplete.items() if v},
                attention=[t["id"] for t in tasks if store.has_claim(t) or t["status"] in ("active", "blocked", "testing", "review", "human_review")],
                deferred=[t["id"] for t in tasks if t["status"] == "deferred"],
                guidance="Review root tasks against source scope and resource conflicts. Layers are dependency depth, not shared gates. Eligibility alone does not authorize parallel assignment.")


def queue(lane=None):
    snap = store.snapshot(limit=0, agent=True)
    db = {t["id"]: t for t in snap["tasks"]}
    result = []
    delivery = [t for t in db.values() if not research.is_research(t)]
    held = store.reservations(db.values())
    tracks = guide("tracks.json")
    automatic = not tracks or any(t.get("parent_id") for t in delivery)
    milestones = []
    current = None
    placed = {}
    if automatic:
        from milestones import load, placement
        milestones, _ = load(store.PROJECT, snap.get("notes", {}).get("NOTE-PLAN"))
        placed = placement(snap["tasks"], milestones)
        current = next((i for i in range(len(milestones)) if any(placed.get(t["id"]) == i and t["status"] not in ("done", "deferred", *store.RETIRED) for t in delivery)), None)
        ordered = sorted(delivery, key=lambda t: readiness(t, db))
        tracks = [dict(lane=str(i+1), title=a, deliver="See task acceptance notes.",
                       tasks=[t["id"] for t in ordered if t["area"] == a])
                  for i, a in enumerate(sorted({t["area"] for t in delivery}))]
        if not tracks:
            return {"seq": snap["seq"], "tracks": []}
    for row in tracks:
        keys = [k for k in row["tasks"] if k not in db or not research.is_research(db[k])]
        if row["tasks"] and not keys:
            continue
        if lane and lane != row["lane"]:
            continue
        entry = {"lane": row["lane"], "team": row["title"]}
        result.append(entry)
        for i, key in enumerate(keys, 1):
            t = db.get(key)
            if not t and key in snap.get("deleted",{}):
                continue
            if not t:
                entry.update(missing=key)
                break
            if research.is_research(t) or t["status"] in ("done", *store.RETIRED):
                continue
            entry.update(step=i, id=key, revision=t["revision"], title=t["title"],
                         status=t["status"])
            if key in placed:
                phase = placed[key]
                entry.update(milestone=milestones[phase]["title"], milestone_index=phase+1)
                if current is not None and phase > current:
                    entry["later_milestone"] = True
            waits = [d for d in prerequisites(t) if db[d]["status"] != "done"]
            if waits:
                entry["waiting_on"] = waits
            if store.has_claim(t):
                entry["owner"] = t["owner"]
            if t["blocker"]:
                entry["blocker"] = t["blocker"]
            missing_brief = [k for k in ("description", "next") if not t[k]]
            if missing_brief:
                entry["missing_brief"] = missing_brief
            busy = sorted({held[r] for r in store.resources(t) if r in held and held[r] != key})
            if busy:
                entry["resource_holders"] = busy
            entry["available"] = not busy and not waits and not missing_brief and store.released(t) and t["status"] in ("open", "unfinished")
            if lane:
                entry.update(next=t["next"], deliver=acceptance_fields(t).get("pass", row["deliver"]) if automatic else row["deliver"])
                suggestion = guide("routing.json").get(key, {})
                if suggestion or t.get("agent"):
                    entry["suggested_assignment"] = {**suggestion, **{k:t[k] for k in ("agent","reasoning","why") if k in t}}
            break
        else:
            entry.update(status="done")
    store.check(result or not lane, "Unknown lane")
    return {"seq": snap["seq"], "tracks": result, **({"current_milestone":milestones[current]["title"]} if current is not None else {})}


def milestone_action(expected_revision=None, milestones=None, objective=None, desk=None, reason=None, thread_id=""):
    from milestones import load, validate, digest, placement, conflicts, note
    with store.transaction(milestones is not None or objective is not None) as db:
        old = note(db)
        existing, revision = load(store.PROJECT, old)
        previous_objective = (old or {}).get("objective", "")
        if previous_objective:
            revision = digest({"milestones": existing, "objective": previous_objective})
        if milestones is None and objective is None:
            return {"revision": revision, "milestones": existing, "objective": previous_objective}
        if milestones is None:
            milestones = existing
        objective = previous_objective if objective is None else store.text(objective,"objective",1000,True)
        store.check(expected_revision == revision, "Milestone revision conflict. Read roadmap_milestones again.")
        store.check(milestones, "Plan at least one delivery milestone")
        validate(milestones)
        who = store.identity(desk, thread_id)
        all_tasks = list(store.current(db).values())
        tasks = [t for t in all_tasks if not research.is_research(t)]
        placed = placement(all_tasks, milestones)
        missing = [t["id"] for t in tasks if t["id"] not in placed and not t["id"].startswith("PROP-")]
        store.check(not missing, "Assign every task: " + ", ".join(missing))
        backwards = conflicts(all_tasks, milestones)
        store.check(not backwards, "Dependencies point backward across milestones: " + str(backwards))
        new = dict(id="NOTE-PLAN", title="Delivery milestones", description=f"{len(milestones)} milestones; {len(tasks)} existing tasks.",
                   status="note", revision=(old or {}).get("revision", 0)+1, milestones=milestones, objective=objective)
        result = store.append(db, who, "note", reason, old, new)
        return {**result, "revision": digest({"milestones":milestones,"objective":objective}) if objective else digest(milestones), "milestones": len(milestones)}


def start_brief(task_id=None, limit=4, full=False):
    from collections import Counter
    from milestones import load, placement
    from agent_instructions import INSTRUCTIONS, DECISION_CHECK, REVIEW_CHECK
    limit=store.number(limit,1,8)
    snap=store.snapshot(limit=200, agent=True, detail=task_id)
    tasks=[t for t in snap["tasks"] if not research.is_research(t)]
    db={t["id"]:t for t in snap["tasks"]}
    audit=plan_audit(snap)
    note=snap.get("notes",{}).get("NOTE-PLAN",{})
    milestones,_=load(store.PROJECT,note)
    placed=placement(snap["tasks"],milestones)
    current=next((m for m in milestones if m["id"]==audit["current_milestone"]),None)
    def short(t):
        result = {k:t[k] for k in ("id","title","status","revision","owner","parent_id","progress") if t.get(k)}
        if t["status"] != "done" and not store.has_claim(t):
            result.pop("owner", None)
        if feedback := store.owner_feedback(t):
            result["owner_feedback"] = feedback
        if approval := t.get("owner_approval"):
            result["owner_approval"] = {"decision": approval["decision"], "human_approval": approval["reference"]}
        return result
    def detail(t):
        return {**short(t),"description":t.get("description",""),"next":t.get("next",""),"test":t.get("test") or guide("checks.json").get(t["id"],{}).get("test",""),"why":t.get("why",""),"pass":t.get("pass") or guide("checks.json").get(t["id"],{}).get("pass",""),"needs":[d for d in prerequisites(t) if db[d]["status"]!="done"],"evidence":t.get("evidence",[])[:5],"suggested_agent":t.get("agent"),"reasoning":t.get("reasoning"),"milestone":milestones[placed[t["id"]]]["title"] if t["id"] in placed else None,**({"children":t["children"]} if t.get("children") else {})}
    first_ids=list(audit["first_by_department"].values())
    held = store.reservations(db.values())
    def available(t):return not (store.resources(t)&held.keys())
    ready=[db[key] for key in first_ids if available(db[key])][:limit]
    current_index=milestones.index(current) if current else None
    for key in audit["eligible"]:
        if len(ready)>=limit:break
        if db[key] not in ready and available(db[key]) and (current_index is None or placed.get(key)==current_index):ready.append(db[key])
    active=[]
    for t in tasks:
        if not store.has_claim(t):continue
        record=next((e for e in snap["events"] if e["task_id"]==t["id"] and e["desk"]==t["owner"] and e["thread_id"]==t.get("claim_thread")),None)
        def actor(e):
            tag=store.actor_label(e["reason"])
            return {"desk":e["desk"],"tool":tag["tool"],"chat":tag["chat"],"model":tag["model"],"report":tag["step"],"at":e["at"]}
        collaborators={}
        for e in snap["events"]:
            if e["task_id"]!=t["id"]:continue
            if e["action"] in ("claim","release"):break
            if e["action"]=="contribute" and e["thread_id"]!=t.get("claim_thread"):
                collaborators.setdefault(e["thread_id"],{**actor(e),"role":"assisting"})
        role={"testing":"testing","review":"reviewing","human_review":"reviewing"}.get(t["status"],"implementing")
        active.append({**short(t),"role":role,**(actor(record) if record else {"desk":t["owner"],"at":None}),"contributors":list(collaborators.values())})
    result={"seq":snap["seq"],"objective":note.get("objective") or (current["question"] if current else "Read project source scope and confirm the owner's intended outcome."),"milestone":{k:current[k] for k in ("id","title","question","gate")} if current else None,"counts":dict(Counter(t["status"] for t in tasks)),"accepted":[short(t) for t in tasks if t["status"]=="done"][-limit:],"active":active,"next":[detail(t) for t in ready],"attention":[short(db[k]) for k in audit["attention"] if not store.has_claim(db[k])][:limit],"plan_checks":{"unplaced":audit["unplaced"],"backward_links":audit["backwards_links"],"missing_brief":audit["missing_brief"]},"resources":{"reserved":held,"conflicts":{key:sorted(store.resources(db[key])&held.keys()) for key in audit["eligible"] if not available(db[key])},"rule":"Declare exclusive resource keys in custom field resources (comma separated). Atlas checks declared claims in this project. Confirm any external or cross-project activity separately."},"workflow":"Read actual source and current revision; claim only authorized eligible work; update concrete evidence and next steps; test, review independently, then release. Query any task for the full brief. Use roadmap_plan for the full graph audit."}
    result["research"] = f"{len(db)-len(tasks)} studies. Before repeating work check roadmap_research with related_to or search, then task_id only if relevant."
    if task_id:
        store.check(task_id in db,"Unknown task")
        result.update(research.references(db.values(), task_id))
        result["task"]=detail(db[task_id]);result["recent"]=[{k:e[k] for k in ("at","action","desk","reason")} for e in snap["events"] if e["task_id"]==task_id][:3]
    result["knowledge"] = "Use roadmap_knowledge(task_id=...) for current requirements before claim, contribution, update and revert. Stop for missing, conflicting or stale evidence. Use roadmap_knowledge_change for review or a sourced proposal."
    result["whiteboard"] = WHITEBOARD_RULE
    result["decision_check"] = DECISION_CHECK
    if task_id and db[task_id]["status"] in store.REVIEWS:
        result["decision_check"] += " " + REVIEW_CHECK
    if full:result["instructions"]=INSTRUCTIONS
    return result


def focus(task_id, desk, step, target="", thread_id="", tool="", chat="", model=""):
    """An expiring public pointer for the claim holder, never an edit."""
    actor = store.identity(desk, thread_id)
    t = store.query(task_id=task_id)["task"]
    store.check(store.has_claim(t) and (t["owner"], t.get("claim_thread")) == actor[:2], "Claim the task first")
    step = store.text(step, "step", 100, True)
    if target:
        store.query(task_id=target)
    payload = dict(id=task_id, tool=tool, chat=chat, model=model, revision=t["revision"], desk=desk, target=target or task_id,
                   step=step, at=int(time.time()*1000))
    folder = HOME / "pointers"
    folder.mkdir(parents=True,exist_ok=True)
    path = folder / ("pointer-" + PROJECT_KEY + "-" + task_id.encode().hex() + ".txt")
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=folder, delete=False) as f:
        f.write(store.compact(payload))
    temp = Path(f.name)
    try:
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)
    return {"target": payload["target"]}


if __package__:
    from . import store
else:
    import store


def obj(props, required=()):
    return {"type": "object", "properties": props, "additionalProperties": False,
            "required": list(required)}


S = {"type": "string"}
I = {"type": "integer"}
L = {"type": "array", "items": S}
STATUS = {"type": "string", "enum": store.STATUSES, "description": "open=To do; unfinished=Paused; active=Working; testing=To test; review=Review; human_review=Needs you; blocked=Stuck; done=Done; dropped=Dropped; replaced=Replaced; deferred=Later. Prereqs is derived from unfinished dependency links."}
FIELDS = {**dict.fromkeys(store.FIELDS, S), "evidence": L, "dependencies": L, "status": STATUS,
          "custom_fields": {"type": "array", "maxItems": 32, "items": obj(dict(id=S,label=S,value=S), ("id","label","value"))}}
FIELDS["parent_id"] = {"type":"string", "description":"Existing parent task ID. Empty string detaches an unfinished unclaimed task. Each child has independent prerequisites, tests and review. Parent waits for every direct child."}
ACTOR = {"desk": S, "reason": S, "thread_id": S, "tool": S, "where": S, "chat": S, "model": S}
WRITE = {"task_id": S, "expected_revision": I, **ACTOR}
NEED = ("desk", "reason")
EDIT = ("task_id", "expected_revision", *NEED)
PROOF_FIELDS = dict.fromkeys((*store.CHECKS, "handoff", "risks"), S)
PROOF_FIELDS["challenge"] = dict(S, description=(
    "Independent attempt to disprove the main claim, distinct from the other cases. "
    "Use 'specific counterexample tested => observed result'. Record any remaining doubt in risks."))
PROOF_FIELDS.update(review_revision=I, files=L)
PROOF = obj(dict(PROOF_FIELDS, human_approval=S), tuple(PROOF_FIELDS))
MILESTONE = obj(dict(id=S, title=S, question=S, gate=S, tasks=L), ("id", "title", "question", "gate", "tasks"))
ICON_ENTRY = obj(dict(kind=S, name=S, icon=S, source=S), ("kind","name","icon"))
TOOLS = {
    "reparent": ("Journal a metadata-only parent association for a released task, even accepted work. Preserve status, prerequisites, evidence and exact review proof. Parents must be released and unaccepted. Empty parent_id detaches. Read current task revision first.", obj(dict(WRITE,parent_id=S),(*EDIT,"parent_id"))),
    "restructure": ("Atomically split or replace an unfinished task with one or more narrower tasks. Preserve the original history and inherited prerequisites; rewire dependent tasks to the required completion IDs. Use a concrete reason and current original revision. Check scope and ownership first.", obj(dict(WRITE, parts={"type":"array","items":obj(dict(id=S,**FIELDS),("id","title","area","description","next","test","pass"))},completion_ids=L),(*EDIT,"parts"))),
    "icons": ("Read the Atlas icon bank and assignments, or register department/harness icons with current expected_revision, entries, desk and reason. Pick an indexed icon; use custom with a project-relative original PNG when needed.", obj(dict(entries={"type":"array","items":ICON_ENTRY}, expected_revision=I, **ACTOR))),
    "start": ("One-call project briefing: current objective, verified work, active assignments, next eligible tasks, constraints and proof. Optional task_id to resume a specific task; full=true includes onboarding instructions.", obj(dict(task_id=S,limit=I,full={"type":"boolean"}))),
    "milestones": ("Read or replace the ordered project milestones and project objective. To write, supply current revision string, milestones, desk and reason; all delivery tasks must be placed and dependency links cannot point backward. Writes are journaled. A new project can start with empty task lists.", obj(dict(expected_revision=S, objective=S, milestones={"type":"array","items":MILESTONE}, **ACTOR))),
    "plan": ("Audit the project after planning or changing dependencies. Returns eligible IDs, depth layers, unlinked roots, incomplete briefs, and review work. Atlas owns the common layout; do not create a project-specific UI.", obj({})),
    "research": ("Read the compact research index. related_to filters by a soft-linked task ID. Search IDs, titles, descriptions, outcome fields and evidence paths without reading files. Only task_id returns hypothesis, baseline, result, cost, failure, decision and evidence references. Use normal task operations for writes.",
                 obj(dict(task_id=S, related_to=S, status=STATUS, search=S, limit=I, offset=I))),
    "next": ("Current step per parallel track. Use a lane ID from the queue for details. Check scope before claiming.", obj(dict(lane=S))),
    "focus": ("Show a brief live step on a claimed task. Optional target task to point at. No history.", obj(dict(task_id=S,desk=S,step=S,target=S,thread_id=S,tool=S,chat=S,model=S), ("task_id","desk","step"))),
    "query": ("List summaries or read one full task by task_id. Filter direct subtasks with parent_id, or roots with parent_id empty. Parent detail includes children, actual progress and derived completion gates. Default 10.",
              obj(dict(task_id=S, status=STATUS, area=S, search=S, limit=I, offset=I, parent_id=S))),
    "changes": ("Compact events ascending after since. Page by last seq.",
                obj(dict(since=I, limit=I))),
    "history": ("Task events newest first. Set full for before/after.",
                obj(dict(task_id=S, limit=I, before_seq=I, full={"type": "boolean"}), ["task_id"])),
    "claim": ("Reserve for your desk and chat. For Claude Code MCP writes supply thread_id from the current shell. Omit for Codex.",
              obj(WRITE, EDIT)),
    "update": ("Lists replace. Preserve owner-feedback. Independent review to done needs unchanged content, proof with matching "
               "review_revision, five distinct 'case => observed result' checks including a challenge to the main claim, and files in reviewed evidence. For human_review, "
               "set proof.human_approval to task.owner_approval.reference after verifying the decision, or a separate approval file.",
               obj(dict(WRITE, patch=obj(FIELDS), proof=PROOF), (*EDIT, "patch"))),
    "contribute": ("Log a scoped contribution to an active claim without changing owner or fields. Refresh revision after.", obj(WRITE, EDIT)),
    "release": ("Release your claim.", obj(WRITE, EDIT)),
    "propose": ("File an idea without changing a live task. Give a new PROP-number, change, reason, test and optional target_id.",
                obj(dict(ACTOR, proposal_id=S, title=S, change=S, test=S, target_id=S),
                    (*NEED, "proposal_id", "title", "change", "test"))),
    "create": ("Add a task with a new stable id. Name an actual deliverable, give an actionable next step, test, pass condition, and real prerequisite IDs. Use plan to audit the resulting graph.",
               obj(dict(ACTOR, task=obj(dict(id=S, **FIELDS), ("id", "title", "area", "description"))),
                   (*NEED, "task"))),
    "revert": ("Restore earlier content in a new revision. Same proof rules as update for done.",
               obj(dict(WRITE, target_revision=I, proof=PROOF), (*EDIT, "target_revision"))),
}


FIELDS["custom_fields"]["description"] = DIAGRAM_FORMAT
PROJECT_KEY = 'demo'
TOOLS["knowledge"] = ("Read project questions by key (history), search, or task_id. Supply task_id alone before every linked claim, contribution, update or revert. Loads current sources for the calling thread. Stop on blocked entries. For non-Codex clients supply thread_id. " + WHITEBOARD_RULE,
                      obj(dict(key=S, search=S, task_id=S, thread_id=S)))
TOOLS["knowledge_change"] = (
    "Propose a question or evidence-backed revision, flag a conflict, or independently review. "
    "Use action propose, flag or review. Propose fields: topic, question, answer, evidence, path, sources and requires (ID to revision maps), related (question IDs). "
    "No fields for flag or review. Before review load roadmap_knowledge(key=...) in an independent thread. Give the finding and evidence in reason. Only the owner can select or change scope. " + WHITEBOARD_RULE,
    obj(dict(ACTOR, action=S, key=S, expected_revision=I,
             fields=obj(dict(topic=S, question=S, answer=S, evidence=S, path=S, related=L,
                             sources={"type":"object","additionalProperties":I},
                             requires={"type":"object","additionalProperties":I}))),
        (*NEED, "action","key","expected_revision")))
TOOLS["projects"] = ("List registered projects. Every tool accepts project ID or uses its working folder.", obj({}))
for _, schema in TOOLS.values():
    schema["properties"]["project"] = S


def routed(name, args):
    """Serialized stdio/CLI dispatch. Do not reuse global selection between requests."""
    import projects
    global PROJECT_KEY
    store.check(type(args) is dict, "Expected object")
    payload = dict(args)
    slug = payload.pop("project", None)
    if name == "projects":
        return {"projects": projects.project_list()}
    PROJECT_KEY = projects.select_project(slug)
    result = call(name, payload)
    return dict(project=PROJECT_KEY, **result)


def definitions():
    return [{"name": "roadmap_" + name, "description": desc, "inputSchema": schema}
            for name, (desc, schema) in TOOLS.items()]


def summary(e):
    first = e["before"] or {}
    after = e["after"]
    fields = [k for k in store.FIELDS + ("owner","codename","test","pass","agent","reasoning","why") if after.get(k) != first.get(k)]
    if first.get("proof") != after.get("proof"):
        fields.append("proof")
    if first.get("owner_approval") != after.get("owner_approval"):
        fields.append("owner_approval")
    meta = {k: v for k, v in e.items() if k not in ("before", "after")}
    meta["status"] = after["status"]
    if first:
        meta["fields"] = fields
    return meta


def call(name, args):
    store.check(name in TOOLS and type(args) is dict, "Expected operation and JSON object")
    schema = TOOLS[name][1]
    store.check(args.keys() <= schema["properties"].keys(), "Unexpected argument")
    store.check(set(schema["required"]) <= args.keys(), "Missing required arguments")
    for key, value in args.items():
        kind = schema["properties"][key]["type"]
        cls = {"boolean": bool, "string": str, "integer": int, "object": dict, "array": list}[kind]
        store.check(type(value) is cls, f"{key} must be {kind}")
    if {"tool","where","chat","model"} & args.keys():
        args = args.copy()
        tool = store.text(args.get("tool", ""), "tool", 32)
        chat = store.text(args.get("chat", ""), "chat", 72)
        where = store.text(args.pop("where", ""), "where", 110)
        model = store.text(args.pop("model", ""), "model", 72)
        store.check(not any(c in tool+where+chat+model for c in "[]|\r\n"), "Invalid work label")
        if name != "focus":
            args.pop("tool", None)
            args.pop("chat", None)
            store.text(args["reason"], "reason", 512, True)
            if tool or where or chat or model:
                tag = f"{tool}|{where}" + (f"|{chat}|{model}" if model else f"|{chat}" if chat else "")
                args["reason"] = f"[{tag}] " + args["reason"]
        else:
            args.update(chat=chat, tool=tool, model=model)
    if name == "icons":
        from icons import action
        return action(**args)
    if name == "research":
        return research.index(**args)
    if name in ("knowledge", "knowledge_change"):
        import knowledge
        if name == "knowledge":
            return knowledge.read(**args)
        store.check(args["action"] in ("propose","flag","review"), "Owner action unavailable to agents")
        return knowledge.write(**args)
    if name == "start":
        return start_brief(**args)
    if name == "milestones":
        return milestone_action(**args)
    if name == "plan":
        return plan_audit()
    if name == "next":
        return queue(**args)
    if name == "focus":
        return focus(**args)
    if name == "query":
        result = store.query(**args)
        if "task" in result:
            from agent_instructions import decision_check
            result["decision_check"] = decision_check(result["task"]["status"])
            code = guide("codes.json").get(result["task"]["id"])
            t = result["task"]
            if feedback := store.owner_feedback(t):
                result["owner_feedback"] = feedback
            if t.get("codename", code):
                result["codename"] = t.get("codename", code)
            criteria = guide("checks.json").get(result["task"]["id"])
            routing = guide("routing.json").get(result["task"]["id"])
            routing = {**(routing or {}), **{k:t[k] for k in ("agent","reasoning","why") if k in t}}
            criteria = acceptance_fields(t, criteria)
            if routing:
                result["suggested_assignment"] = routing
            if criteria:
                result["acceptance"] = criteria
        return result
    if name in ("changes", "history"):
        args = args.copy()
        full = args.pop("full", False)
        if full:
            args["limit"] = min(store.number(args.get("limit", 1), 1, 100), 5)
        events = (store.changes if name == "changes" else store.history)(**args)
        return {"events": events if full else list(map(summary, events))}
    if name == "propose":
        args = args.copy()
        key = args.pop("proposal_id")
        store.check(re.fullmatch(r"PROP-[0-9]{2,8}", key), "Use a fresh PROP-number")
        target = args.pop("target_id", "")
        ref = "New scope"
        if target:
            item = store.query(task_id=target)["task"]
            ref = f"{item['id']} r{item['revision']}"
        change = store.text(args.pop("change"), "change", 1900, True)
        test = store.text(args.pop("test"), "test", 1900, True)
        return store.create(dict(id=key, area="Proposals", status="deferred",
                                 title=args.pop("title"), description=f"{ref} / {change}",
                                 next=f"Owner decision required. Verify with {test}"), **args)
    if name == "restructure":
        return store.restructure(**args)
    if name == "reparent":
        return store.reparent(**args)
    if name == "create":
        if not research.is_research(args["task"]):
            from milestones import load, note
            with store.transaction() as db:
                configured, _ = load(store.PROJECT, note(db))
            store.check(configured, "Define delivery milestones via roadmap_milestones before creating tasks")
        return store.create(**args)
    result = store.change(name, **args)
    if name in ("claim", "contribute", "release", "update", "revert") and result.get("status") != "done":
        from agent_instructions import decision_check
        result = {**result, "decision_check": decision_check(result.get("status"))}
    return result
