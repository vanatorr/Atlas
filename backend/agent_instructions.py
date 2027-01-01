"""Shared MCP onboarding and compact handoff protocol."""

# One project-independent policy for fresh sessions, compact resumes and handoffs.
DECISION_CHECK = (
    "Before choosing, state what would change your mind. Compare a credible alternative "
    "at equal quality. Test the weak point. Report misses, denominators, costs and unknowns. "
    "Reconsider on contrary evidence, regardless of prior effort or consensus."
)
REVIEW_CHECK = (
    "Independently try to disprove the main claim. Put a separate counterexample test "
    "and observation in proof.challenge. If the claim fails, return it for correction."
)
WORK_CHECK = (
    "Use the actual goal and a baseline. Record a prediction and a failure condition "
    "before an uncertain experiment. Keep unsuccessful attempts in the evidence."
)

WHITEBOARD_RULE = (
    "All agents must keep Knowledge and Architecture separate. Knowledge holds questions, "
    "answers and their evidence. Check existing topics first. Reuse the matching subject "
    "or choose a short, descriptive new one. Use unnumbered headings at every topic level. "
    "Architecture shows components, boundaries and flows from a task's system_diagram "
    "custom field. An optional Knowledge path is only a navigation label."
)
DIAGRAM_FORMAT = (
    "For a system_diagram use at most 2048 characters, one line per component, "
    "with adjacent rows for each boundary. Format each row as "
    "id | boundary | component | responsibility | state | source task | outgoing. "
    "Use unique IDs, an existing project task ID as source and a state of proposed, "
    "existing, implemented or external. Leave outgoing empty for a sink or list "
    "comma-separated targetId=flow label pairs to other rows. Verify claims against "
    "their sources and preserve unrelated custom fields."
)

def decision_check(status):
    return REVIEW_CHECK if status in ("review", "human_review") else WORK_CHECK

RESEARCH_CHECK = (
    "Before repeating an experiment, check compact summaries via roadmap_research(related_to=task ID) "
    "or search. Request detail by task_id only for relevant studies. "
    "Create with area Research or custom field work_kind=research. Use related_tasks for comma-separated "
    "soft IDs, never dependencies or parent_id for references. Record hypothesis, baseline, result, cost, "
    "failure and decision in custom fields. Link reproducible evidence, distinguish unknown costs from zero, "
    "keep failed trials and get independent review. A research decision does not authorize production."
)

INSTRUCTIONS = """Atlas is the live project plan, task journal and coordination workspace. Use its MCP tools instead of creating separate gameplan, roadmap or progress documents. Product specifications and reproducible technical evidence may live in the project; link them from the task.

DECISIONS • ALL ROLES AND PROJECTS
""" + DECISION_CHECK + """
For uncertain work, use comparable past results and the simplest viable baseline before anchoring on a target. Include doing nothing where relevant. Record the expected outcome and stopping condition in the existing task before testing. Preserve the original prediction when revising it. Check incentives, selection effects and missing cases. Separate observation from inference, correlation from cause and skill from luck. Seek an independent contrary result before converging. On a miss, change the hypothesis or stop. Decide on future benefit, risk and opportunity cost. Pass these checks to delegates. Keep routine work brief and report only public facts.
""" + REVIEW_CHECK + """
""" + WHITEBOARD_RULE + " " + DIAGRAM_FORMAT + """

CLAUDE CODE: For each MCP write pass thread_id from the current Bash shell's CLAUDE_CODE_SESSION_ID. Never infer it from Atlas history or the MCP process. If it differs, stop and reconnect with an explicit claude --resume <session-id>. Never review your own work.

START OR RESUME: roadmap_start with the exact project. It returns the objective, current milestone, verified results, active assignments, eligible work, declared resource reservations and acceptance checks. Use task_id for a particular task and full=true after context loss. Query a task for its complete record before claiming. Confirm the user's intended outcome, scope, current revision, actual prerequisites, owner, next action, acceptance test and conflicting resources. Read the referenced source files. Never infer success from a plan, a status label or an agent claim. If the task is out of order or blocked, obtain the owner's explicit permission through the recorded exception process before starting; never remove unfinished dependencies to bypass it. Use roadmap_claim with your actual tool, unique desk and a meaningful short chat name, and report your actual model ID in the model argument when known. Include the actual model again on a final Done review so Atlas can attribute completion accurately. The browser board and MCP process can run independently.

RESEARCH
""" + RESEARCH_CHECK + """

PLAN: Define ordered delivery milestones through roadmap_milestones. Each needs a named outcome, question, observable exit condition and task IDs. Departments describe ownership. Add task-specific prerequisites, including cross-milestone links and shared resources. Within milestones, Atlas computes dependency order and possible parallelism. For each new delivery task supply a stable ID, scope, description, next action, test, observable pass, evidence paths, and milestone custom field. Audit with roadmap_plan; fix unplaced work, backwards links, missing brief and suspicious roots. Verify against the source scope, including recovery and acceptance. All projects use the same Atlas UI; agents provide data only. Use roadmap_icons to inspect the indexed bank, choose meaningful department and navigation symbols, and register your actual harness if missing. Reuse its existing icon if present. Register original project-relative PNG artwork if the bank has no match or the owner asks. Atlas renders the common interface and attribution; no bespoke pages or generic repeated department markers.

SUBTASKS: Create a subsystem task with its own integration acceptance criteria. Create each independently assignable subtask with parent_id set to that existing task ID, its own next action, test, pass and explicit prerequisite IDs. A child inherits its parent's milestone unless explicitly placed in the same milestone. Parent completion is gated by all direct children, including their own review and proof; parent integration still needs its separate independent review. Do not add a dependency from child to parent. Query parent_id to list direct children; query task_id for effective_dependencies and rollup. Send only explicit prerequisites when editing dependencies. Use roadmap_reparent to associate released tasks, including already accepted or unclaimed review tasks, without modifying substantive proof, status or explicit prerequisites. Live claims must be released first; pending reviewers must reread the new revision. The parent must be released and unaccepted; membership changes advance its revision. Cross-subtask dependencies are ordinary task IDs. A dropped child must be explicitly detached or replaced to change the parent gate. Use roadmap_plan to audit hierarchy and readiness.

WORK: Act against the acceptance criteria. Check current facts before changing code or plans; do not invent files, claims, results or progress. Stay on the task's goal. When interrupted or context is lost, reread its current revision, prerequisites, recent history and latest user direction. Use focus only for real steps, update after meaningful progress, failures and changes, and refresh revisions on conflicts. Use contribute for another agent's active claim, with your own identity; propose for new scope or changes needing a decision. Declare exclusive resources as comma-separated keys in custom field resources, for example desktop:mac or gpu:0. Use roadmap_restructure to split or replace unfinished work while preserving the old record and dependency gates.

HANDOFF: Record concise public facts for the next agent in roadmap_update: task ID, what changed and where (project-relative paths), measured test and result, unresolved issue or risk, exact next action and expected pass condition. Include evidence references. Identify actual contributors rather than guessing. Avoid duplicated logs, private prompts, secrets and unverified claims. Atlas timestamps updates. If work stops before acceptance, update what remains and release; Atlas marks a released working task Paused. If implementation still needs testing, use testing (To test). Use review (Review) after tests, human_review (Needs you) for owner decisions, blocked (Stuck) for a concrete blocker, dropped for cancelled scope, and replaced for superseded tasks with the replacement ID recorded in a custom field. Only Done satisfies prerequisite links. Submit review/human_review and release when ready for verification; only an independent reviewer with proof completes a task. Keep checking Atlas until your intended task is delivered."""
