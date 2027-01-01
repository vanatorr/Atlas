"""Project-local knowledge journal. Reads never seed a project from sample data."""
import json
import re
from datetime import datetime, timezone

import store
from store import check, ident, number, text


# Match list headings such as "01 Core", "(2) Intake" and "3.1 • Delivery".
# Names such as "3D models" and "IPv6" are subjects, not list numbers.
ORDINAL = re.compile(r"^(?:\(\d+(?:\.\d+)*\)|\[\d+\]|#?\s*\d+(?:\.\d+)*(?=$|[\s.:)·•|–—-]))[\s.:)·•|–—-]*")


def topic_parts(topic):
    return [' '.join(s.split()) for s in topic.split('/')]


def subject(parts):
    # Compare older numbered labels without changing any stored journal revision.
    return tuple(ORDINAL.sub('', s).casefold() for s in parts)


def proposal_topic(topic, question, entries, key):
    parts = topic_parts(topic)
    check(all(parts), "Use named topic segments")
    check(not any(ORDINAL.match(s) for s in parts),
          "Use unnumbered Knowledge topics at every level. Reuse an existing subject or name a new one.")
    target = subject(parts)
    normalized = ' '.join(question.casefold().split())
    for other, item in entries.items():
        if other == key or item['state'] == 'superseded':
            continue
        existing = topic_parts(item['topic'])
        if subject(existing) == target:
            check(' '.join(item['question'].casefold().split()) != normalized,
                  "Question already exists. Flag conflicts on its record.")
        # Keep shared parent labels consistent even for a newly added subtopic.
        for i, part in enumerate(existing):
            if i >= len(parts) or part.casefold() != target[i]:
                break
            parts[i] = part
    return text('/'.join(parts), 'topic', 100, True)


def installed(db):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='knowledge'").fetchone()


def install(db):
    # Only on an explicit first write. No executescript (it commits an open transaction).
    db.execute("""CREATE TABLE knowledge(
        seq INTEGER PRIMARY KEY, id TEXT, revision INTEGER, body TEXT NOT NULL,
        UNIQUE(id,revision))""")
    db.execute("""CREATE TABLE knowledge_reads(
        thread TEXT, task TEXT, snapshot TEXT, PRIMARY KEY(thread,task))""")
    db.execute("CREATE TABLE knowledge_allow(task TEXT PRIMARY KEY)")
    db.execute("""CREATE TRIGGER knowledge_consume AFTER INSERT ON events
        WHEN NEW.action IN ('claim','update','revert','contribute')
        BEGIN DELETE FROM knowledge_allow WHERE task=NEW.task_id; END""")
    # Also reject stale, still-connected MCP processes that predate knowledge.
    db.execute("""CREATE TRIGGER knowledge_gate BEFORE INSERT ON events
        WHEN NEW.action IN ('claim','update','revert','contribute')
        AND NOT EXISTS (SELECT 1 FROM knowledge_allow WHERE task=NEW.task_id)
        AND EXISTS (SELECT 1 FROM knowledge k, json_each(k.body,'$.tasks') t
            WHERE t.value=NEW.task_id AND json_extract(k.body,'$.state')!='superseded' AND k.revision=(SELECT max(revision)
            FROM knowledge WHERE id=k.id))
        BEGIN SELECT RAISE(ABORT,'Load current knowledge. Reconnect Atlas.'); END""")


def heads(db):
    if not installed(db):
        return {}
    return {row[0]: json.loads(row[1]) for row in db.execute(
        "SELECT id,body FROM knowledge WHERE seq IN (SELECT max(seq) FROM knowledge GROUP BY id)")}


def history(db, key):
    if not installed(db):
        return []
    return [json.loads(r[0]) for r in db.execute(
        "SELECT body FROM knowledge WHERE id=? ORDER BY revision DESC", (ident(key),))]


def revisions(tasks, keys):
    return {key: tasks.get(key, {}).get('revision') for key in keys}


def assess(entries, tasks):
    """Recompute against live heads, including indirect sources."""
    visiting = set()
    done = set()

    def visit(key):
        check(len(visiting) < 100, "Knowledge references too deep")
        check(key not in visiting, "Circular knowledge reference")
        item = entries[key]
        if key in done:
            return item
        visiting.add(key)
        issues = []
        for source, rev in item["sources"].items():
            current = tasks.get(source)
            if not current:
                issues.append(f"{source} missing")
            elif current["revision"] != rev:
                issues.append(f"{source} r{rev} → r{current['revision']}")
        for ref, rev in item["requires"].items():
            linked = visit(ref) if ref in entries else None
            if not linked or linked["revision"] != rev or not linked["usable"]:
                issues.append(f"{ref} r{rev} needs review")
        if item["state"] == "superseded":
            issues.append("Replaced by " + item["replacement"])
        item["issues"] = issues
        item["usable"] = not issues and item["state"] == "selected"
        visiting.remove(key)
        done.add(key)
        return item

    for key in entries:
        visit(key)
    return entries


def identifiers(raw):
    check(isinstance(raw, list) and len(raw) <= 64, "Expected up to 64 IDs")
    return list(dict.fromkeys(ident(value) for value in raw))


def pins(raw, records):
    check(type(raw) is dict and len(raw) <= 64, "Expected an ID to revision map")
    for key, rev in raw.items():
        check(ident(key) in records and records[key]["revision"] == number(rev, 1),
              f"Missing or changed source {key}. Reload the evidence.")
    return raw


def write(action, key, expected_revision, reason, fields=None, desk=None,
          thread_id="", *, owner=False):
    key = ident(key)
    number(expected_revision)
    reason = text(reason, 'reason', 1024, True)
    check(fields is None or type(fields) is dict, "Expected fields")
    data = dict(fields or {})
    if owner:
        actor = "local-owner"
    else:
        _, actor, origin = store.identity(desk, thread_id)
        check(actor.casefold() != "local-owner", "Reserved identity")
        check(origin == "environment" or action == "flag", "Use an inherited thread for knowledge changes")
    with store.transaction(True) as db:
        if not installed(db):
            install(db)
        entries = heads(db)
        tasks = store.current(db)
        old = entries.get(key, {})
        check(old.get("revision", 0) == expected_revision, "Knowledge changed. Reload before retrying.")
        item = dict(old)
        if action == 'propose':
            check(len(entries) < 5000 or old, 'Project knowledge limit reached')
            check(old.get('state') != 'superseded', "Use the replacement record")
            check('system_diagram' not in data, "Put system_diagram in a task custom field for Architecture")
            for field, size in [('topic', 100), ('question', 300), ('answer', 4000),
                                ('path', 350), ('evidence', 1800)]:
                item[field] = text(data.pop(field, ''), field, size, field in ('topic', 'question'))
            path = item['path']
            check(not path or all(s.strip() and s not in ('.','..') for s in path.rstrip('/').split('/')),
                  "Use a relative slash-separated navigation path")
            item["sources"] = pins(data.pop("sources", {}), tasks)
            item["requires"] = pins(data.pop("requires", {}), entries)
            item["related"] = identifiers(data.pop("related", []))
            check(all(k in entries and k != key for k in item['related']), "Unknown related question")
            scope = identifiers(data.pop("tasks", old.get("tasks", [])))
            check(owner or scope == old.get("tasks", []), "Only the owner may set task scope")
            check(set(scope) <= tasks.keys(), "Unknown task in scope")
            check(not set(scope).intersection(item["sources"]), "A task cannot be its own evidence")
            if old and set(old["tasks"]) - set(scope):
                check(owner and data.pop('confirm_scope_change', False) is True,
                      "Confirm removal of task requirements in the owner editor")
            check(not item['answer'] or (item['sources'] and item['evidence']),
                  "Cite a current task or research revision and explain the evidence")
            item['topic'] = proposal_topic(item['topic'], item['question'], entries, key)
            item.update(tasks=scope, author=actor, state='proposed' if item['answer'] else 'open')
            item.pop("reviewer", None)
        else:
            check(old and old['state'] != 'superseded', 'Choose a current record')
            assess(entries, tasks)
            if action == 'flag':
                item.update(state='review')
                item.pop("reviewer", None)
            elif action == 'review':
                check(not owner and origin == 'environment' and actor.casefold() != old['author'].casefold(),
                      "An independent agent must check this revision")
                check(old['state'] in ('proposed', 'review') and old['answer'] and not old['issues'],
                      "Resolve open or outdated evidence first")
                read_rev = db.execute("SELECT snapshot FROM knowledge_reads WHERE thread=? AND task=?",
                                      (actor, '@'+key)).fetchone()
                check(read_rev and read_rev[0] == str(expected_revision),
                      "Load roadmap_knowledge(key=...) and verify sources before reviewing")
                item.update(state='reviewed', reviewer=actor)
            elif action == 'select':
                check(owner and old['state'] == 'reviewed' and not old['issues'],
                      "Owner selection requires a current independent review")
                item.update(state='selected')
            elif action == 'supersede':
                replacement = entries.get(ident(data.pop('replacement', '')))
                check(owner and replacement and replacement['usable'] and replacement['id'] != key
                      and set(old['tasks']) <= set(replacement['tasks']), "Select a current replacement covering the same tasks")
                item.update(state='superseded', replacement=replacement['id'])
            else:
                raise ValueError("Unknown knowledge action")
        check(not data, "Unexpected knowledge field")
        item.update(id=key, revision=expected_revision+1, action=action, reason=reason, actor=actor,
                    at=datetime.now(timezone.utc).isoformat(timespec="seconds"))
        entries[key] = item
        assess(entries, tasks)
        if action == 'supersede':
            check(replacement['usable'], "Replacement must not rely on the record it supersedes")
        for field in ('issues', 'usable'):
            item.pop(field, None)
        db.execute("INSERT INTO knowledge(id,revision,body) VALUES(?,?,?)",
                   (key, item['revision'], store.compact(item)))
        return dict(id=key, revision=item["revision"], state=item["state"])


def applicable(entries, task):
    result = {}
    def include(entry):
        if entry["id"] in result:
            return
        result[entry["id"]] = entry
        for ref in entry["requires"]:
            if ref in entries:
                include(entries[ref])
    for e in entries.values():
        if task in e["tasks"] and e["state"] != "superseded":
            include(e)
    return result


def stamp(items, task):
    return store.compact([task['revision'], sorted((k, e['revision']) for k, e in items.items())])


def guard(db, who, action, task_id, tasks):
    if action not in ('claim','update','revert','contribute') or not installed(db):
        return
    items = applicable(assess(heads(db), tasks), task_id)
    if not items:
        return
    check(all(i["usable"] for i in items.values()), "Knowledge blocked. Check roadmap_knowledge, flag or propose an update.")
    seen = db.execute("SELECT snapshot FROM knowledge_reads WHERE thread=? AND task=?",
                      (who[1], task_id)).fetchone()
    check(seen and seen[0] == stamp(items, tasks[task_id]),
          "Load roadmap_knowledge(task_id=...) in this thread before the action")
    db.execute("INSERT INTO knowledge_allow VALUES(?)", (task_id,))


def read(task_id=None, key=None, search='', thread_id='', *, browser=False):
    check(not (task_id and (key or search)), "Load the full scope without filters")
    needle = text(search, "search", 200).casefold()
    with store.transaction(bool(task_id or (key and not browser))) as db:
        tasks = store.current(db)
        entries = assess(heads(db), tasks)
        result = {}
        if task_id:
            check(ident(task_id) in tasks, "Unknown task")
            entries = applicable(entries, task_id)
            result['required'] = list(entries)
            result['blocked'] = [k for k, e in entries.items() if not e['usable']]
            if entries and not result['blocked']:
                actor = store.identity('reader', thread_id)[1]
                db.execute("INSERT OR REPLACE INTO knowledge_reads VALUES(?,?,?)",
                           (actor, task_id, stamp(entries, tasks[task_id])))
                result['loaded_for_revision'] = tasks[task_id]['revision']
        elif key:
            check(ident(key) in entries, "Unknown question")
            result['history'] = history(db, key)
            if not browser:
                actor = store.identity('reader', thread_id, initial=True)[1]
                if actor:
                    db.execute("INSERT OR REPLACE INTO knowledge_reads VALUES(?,?,?)",
                               (actor, '@'+key, str(entries[key]['revision'])))
            requested = entries[key]
            pending = list(requested['requires'])
            nested = {}
            while pending:
                ref = pending.pop()
                if ref in entries and ref not in nested:
                    nested[ref] = entries[ref]
                    pending.extend(entries[ref]['requires'])
            result['requirements'] = list(nested.values())
            entries = {key: requested}
        elif needle:
            entries = {k:e for k,e in entries.items() if needle in ' '.join(
                [k,e['topic'],e['path'],e['question'],e['answer']]).casefold()}
        result['entries'] = list(entries.values())
        if task_id or key:
            refs = {r for e in [*entries.values(), *result.get('requirements', [])] for r in e['sources'] if r in tasks}
            result['sources'] = {k: {field: tasks[k].get(field) for field in
                ('title','revision','description','evidence','custom_fields')} for k in sorted(refs)}
        return result
