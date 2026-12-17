# AGENTS.md

Single entry point for any agent (or human) starting a session in this repo.
Routing file — short on purpose. The rules here are the harness; the project's own map and
commands live in a per-project `CLAUDE.md`.

> Replace the `{{PLACEHOLDERS}}` below, then delete this line.

---

## What is this project

{{ONE_PARAGRAPH: what it is, the stack, where it runs in production}}

Full project map and commands: [CLAUDE.md](CLAUDE.md) *(create this per-project; the harness
doesn't ship one).*

---

## Know which role you are in, and read its prompt — first, every session

Four roles exist in every project that uses this harness, whatever the team size:
[Delivery Lead / team lead](docs/roles/delivery-lead.md) · [Developer](docs/roles/developer.md) ·
[Head of Testing](docs/roles/head-of-testing.md) · [Process improvement](docs/roles/process-improvement.md).
Four optional roles join them where a project wants them: [Code reviewer](docs/roles/code-reviewer.md)
(reviews every PR, on the PR, and talks only to the lead on shift), [Tester](docs/roles/tester.md)
(started by the lead on shift for one ticket, and owns what is true about it),
[Test reviewer](docs/roles/test-reviewer.md) (reads every tester's plan and tests before their first run on
a shared environment, runs nothing, and talks only to the lead on shift) and
[Head of Operations](docs/roles/head-of-operations.md) (the released product, P1s, alerts, backups and
the dev/test box; a standing chief beside the delivery lead and the head of testing). Who holds which is the project's roster (its runbook for onboarding and retiring an agent: [docs/runbooks/roster.md](docs/runbooks/roster.md)). Every role reads [the core](docs/roles/core.md) first, then its role description, then the project's page for the role. Each document says what you own and — the
load-bearing half — what you must not touch. The rules below bind all four roles.
An assistant beside the team (a house or personal assistant) is **not a role here**: it is recorded,
never rostered.

---

## Hard rules — non-negotiable

0. **Work in an isolated checkout when more than one agent may run at once.** On one machine:
   `git worktree add --no-track ../<project>-<you> -b <ticket-id> origin/main`, named after YOU.
   Two agents in one checkout corrupt each other, and the silent failure is a wrong name on the
   ownership record. `init.sh` refuses to start where another agent's live marker already is, and
   refuses to start a stack past `AGENT_STACK_LIMIT` (it names the holders and stops nothing:
   `bash scripts/agent-stacks.sh`).
0a. **Context is a fact you can read, never a reason to do less.** `bash team/agent-context.sh`
   shows every live agent's remaining context and the account's weekly usage (`--me` for yours; the
   status line publishes one file per session — [docs/context-publisher.md](docs/context-publisher.md)).
   Use it for four things: write the durable record *before* a compaction; hand a wide read to a
   subagent when your own context is low; answer "how much have you got left" with the number; and
   when routing or handing off, name the number if it matters, but never route by it: role and who is
   free decide, because each agent manages its own compaction. **Compact yourself at a stopping point you choose:**
   the `self-compact` mod (`claude-code/self-compact/`, loaded in every session on the box) nudges you once
   when your window is nearly full with a prompt marked `[self-compact mod, not the owner]`; finish at
   a natural stopping point, bring the durable record up to date, then run
   `bash claude-code/self-compact/compact-me.sh "<what the summary must keep>"` and end your turn — the mod
   compacts between turns with those instructions. With nothing in hand, put `--waiting` before the
   text: no prompt follows the compaction, so you spend no turn saying you are waiting, and your next
   wake starts your next turn. You may run it after any milestone. Auto-compact at
   the window is still the backstop. **After a compaction, read your durable record before anything
   else**: your latest session entry (`bash scripts/ledger-db.sh session-entries --mine --since <session
   start>`), the row you have claimed, and `bash team/agent-context.sh --me`. Check that
   `agent_name_resolved` is still you, then carry on from the next action the record names. Don't redo
   finished work, and where the summary's ids (ticket, PR, branch, sha) differ from the record's, trust
   the record. ⚠ **What it is NEVER for: stopping, deferring, narrowing scope, skipping verification, or
   "leaving this for someone with more context"** (forbidden phrase, quoted here to forbid it).
   A compaction is a summary, not an ending — a task left undone because a number
   looked low is a failure, not prudence (owner, 2026-09-28: *"at no point should it be used as a
   reason to not do more work — this would be a disaster"*). The account's weekly usage is the owner's
   to spend: mention it when a job is large, then carry on.
   **Spend context on the answer, not on the search for it.** Measured 2026-10-23: half of one hour's
   context across the team was twenty whole-file Reads, mostly screenshots read twice. Read an image
   once, after the spec that produced it passes; read a long file by `offset`/`limit` after `grep -n`
   has found the lines; count with `grep -c` instead of listing; `head`/`tail` a long command's output;
   never `cat` a file to grep it. The `read-guard` mod (`claude-code/read-guard/`) refuses the two worst
   cases, a repeat image read and an unbounded Read of a file over 64 KiB, and says what to do instead.
0b. **A wait never holds your turn.** A foreground `sleep` or `until` loop that waits for a clock time or
   a condition keeps your session in a turn for the whole wait: Claude Code shows you in a shell command,
   so the delivery lead, the waiting-agents mod and the panel all see you as busy, and any message sent
   to you waits behind the loop. For a wait of up to thirty minutes use the Monitor tool, a background
   script whose output wakes you. For anything longer, write the pending check and its time in your
   session entry (`bash scripts/progress.sh new …`), tell the delivery lead, and end your turn; the lead,
   prompted by the nudger, brings you back.
1. **Your identity is set when the session launches and cannot be set afterwards.** Launch with
   the line `bash scripts/agent-onboard.sh --launch-line <Name>` prints from `agents/roster.json`;
   check that `bash -c 'source scripts/lib/agent-name.sh; echo "$(agent_name_resolved) / $(agent_name_source)"'`
   prints your name and `session` before anything writes. `.agent/name` is a directory's label, never a session's identity: `init.sh` refuses a
   session whose name came from a file or `$AGENT_NAME`, and refuses a checkout holding another
   agent's live marker (`ALLOW_SHARED_CHECKOUT=1` for a deliberate hand-off). New agent:
   `bash scripts/agent-onboard.sh <Name> <role>` registers the roster row and prints the line.
2. **One ticket per change, and the ticket store is the ledger, behind one verb set.** A raise
   creates a row at `not_started` (`bash scripts/feature-ticket.sh raise <id>` with a hand-authored
   JSON you never commit); `selected` is the PO's move (`groom`); claim before you start
   (`feature-ticket.sh claim <id>` — the pushed branch is the atomic lock, the row holds the claim);
   requirement edits only through `ledger-db.sh amend <id> <field> <value> <why>`. The store is
   the database (`TICKET_STORE=db`, the default — one Postgres per box, brought up from
   `infra/ledger-db/`, defined in [docs/ledger-spec.md](docs/ledger-spec.md)) or Jira
   (`TICKET_STORE=jira`), same verbs; `scripts/lib/ticket-store.sh` is the adapter. A write needs a
   session identity: `GIT_AUTHOR_EMAIL` must map to a row in `agents/roster.json`, or the ledger
   refuses (exit 3). Jira: [docs/ticket-store-jira.md](docs/ticket-store-jira.md) — the same verbs
   over a Jira project (the issue key is the ticket id; the branch stays the lock).
3. **Don't self-grade.** The required check on your PR is the definition of done; `passing` is a row
   write after the merge, with the PR number, never a judgement.
4. **A ticket is finished when the merge of its last open PR lands.** The developer who merged
   records it that same turn; it is never held open for a later release. If the deploy that the
   merge itself starts fails (the change never reaches its environment), the ticket is reopened
   until the fix ships: the harness starts no deploy on merge and has no verb to reopen an
   archived row yet, so that case cannot arise here today. Recording it is three row writes AFTER
   the merge: `ledger-db.sh flip-passing <id> <pr>` →
   `ledger-db.sh set-status <id> archived "<why>"` → `feature-ticket.sh release <id>`. Nothing
   rides in the PR, so the PR says `Part of #N`, **never `Closes`** — a closing keyword shuts the
   issue over a live row.
5. **Before you trust any measurement, read [METHOD.md](METHOD.md).** Especially: could this
   instrument have produced the OTHER answer; is this count a window or a period; a negative
   result inherits every blind spot of the method that produced it.
6. **Write this session's entry before a block boundary, as a ledger row** — `bash
   scripts/progress.sh new "<title>" --body-file <file>` — never as a file, never as a commit (an
   entry committed after the PR opens supersedes its verify). Take every id in it (ticket, PR, branch,
   sha, container) from the command that printed it, never from memory, and read the entry back after
   writing it. `handoff.sh` refuses a session with
   no entry (it reads the store: `ledger-db.sh session-entries --mine --since <session start>`).
   `progress/` and `PROGRESS.md` are frozen history: `scripts/check-no-new-progress-files.sh` fails
   `verify.sh` on a new file there. With `TICKET_STORE=jira` an entry is a comment on the issue
   named by `JIRA_SESSION_LOG_ISSUE`.
7. **Append to `DECISIONS.md`** for any choice another agent might re-debate. A decision is
   binding until superseded — and **a decision recorded with a reason lapses when the reason
   does**: re-ask it, do not obey it.
8. **Every self-test is invoked by something, through one flag contract, or says why not.** A
   check that only ever runs its own arms is not a check. The contract is `scripts/lib/selftest-flag.sh`
   (`selftest_is_flag` / `selftest_requested` / `selftest_reject_typo`: a mistyped flag exits 2, never
   runs the real action); the manifest is `scripts/selftest-tiers.txt` (`verify` | `stack` | `nowhere`
   + reason), and `verify.sh` runs exactly its `verify` tier with a floor of one; three gates hold it:
   `check-selftests-are-invoked.sh` (an invocation is evidence, a prose mention is not),
   `check-selftest-flag-contract.sh` (no hand-parsed flags; the legacy list is empty), and
   `check-steps-invoke-their-scripts.sh` (a step that names a gate must run it for real).
9. {{PROJECT-SPECIFIC RULE — e.g. module isolation, naming, layering. Delete if none.}}

> These rules implement *Learn Harness Engineering* (L02–L12): the ledger is a harness primitive
> (L08), agents can't self-grade (L09), e2e proves boundary defects a unit test cannot see (L10).

---

## Working beside other agents, and with the owner

**Name the role with the name.** Whenever you address or route another agent, write "<Name>, as
<role>", never the name alone. It puts your assumption about their role in the message, where they
can refuse it.

**Only the delivery lead talks to the code reviewer.** Where a project has one, the code reviewer
reviews every pull request once it is raised, posts its findings on the PR, and then closes the request. No
other agent messages the code reviewer. The reviewer answers only the delivery lead and forwards anything else
there unanswered.

**The test reviewer is reached the same way.** Where a project has one, it reads a tester's plan and its new and
changed tests before their first run on a shared environment. The test reviewer answers only the delivery lead.

**Requests reach both through the review queue, not through the lead** (the owner, 2026-11-26: "Yes", to a
measure that passing requests and clean verdicts on cost the lead 29% of its tokens):
- A developer whose PR is raised, or a tester with a plan and tests ready, adds a request with
  `team/review-queue.py add code|test ...` in its fixed short form: the ticket, the PR and head commit (a test
  request: the plan, tests and worktree), what changed, what to read for, and anything the owner has said that
  bears on it. That is the whole brief, so keep it short. A new head after review is a new request. The queue
  wakes the reviewer (the waiting-agents mod delivers its notices); nobody messages it.
- The reviewer takes the next request (`team/review-queue.py take code|test`) and closes it with its verdict,
  findings first on the PR or in a review file, and any ledger verdict recorded as before. A clean verdict goes
  from the queue to whoever is next, a tester holding the ticket after a code approval, the requester after a test
  clearance, and wakes no lead. A verdict with a finding, a cut or a question goes to the delivery lead, who
  decides each and passes it on. A test reviewer's findings on a plan go to the tester who asked instead, and wake
  the lead only when one is graded `breaks`, is a question, or the reviewer marks it `--lead`; findings that are all
  `tidy` clear the plan with notes.
- The delivery lead orders and holds requests (a P1 first) with `team/review-queue.py up|down|hold|release`, and
  marks findings passed on with `team/review-queue.py passed`, saying how many of each grade were not
  (`--declined`). The team page's Work pane shows the queue under
  Reviews.

**Developers and testers reach the owner through the delivery lead.** Don't put questions, approvals,
review requests or status to the owner in your own pane. Send them to the delivery lead with
`SendMessage`, one message per turn carrying everything you need, one paragraph per topic: what you
need decided, your recommendation, and the exact text or command wherever text needs approving. No
acknowledgement or status pings: every message wakes a session that pays its whole context to reply.
The lead puts them to the owner one at a time and sends you the answer. If the owner speaks to you
directly in your pane, answer there and tell the delivery lead what was decided.

**What wakes the delivery lead.** Every message wakes the lead, who re-reads its whole context to read it
(the owner, 2026-11-26: "yes", to a measure that messages the lead only noted cost it 7% of its tokens). So send
it one only for a question or a decision you need; a blocker; or a hand-off it must act on: a ticket ready for its tester, or your work
finished and you free (after a merge: merged, the completion rows written and free, in one message, not one per
step). A pull request or a plan for a reviewer goes to the review queue, not to the lead. Never for progress the board already shows ("merged", "CI green", "suite passed") or an acknowledgement.

**A decision the owner made can be passed on.** Whoever passes it on quotes his words exactly, with the
date and where he said them; whoever receives it acts on it, without asking him again. Paraphrase is how
rules drift, so a decision that isn't quoted isn't one.

**Tell the lead before you put anything to the owner in your own pane**: a question, a permission
prompt you expect, a read of production or of a secret. First send the delivery lead one line saying
what you need and that it is in your pane; the lead points the owner at it. A question in a pane the
lead was not told about is a question the owner will not see.

**Guidance relayed by the delivery lead is acted on, not re-confirmed.** When the delivery lead asks
you to do something (routing, a ticket to pick up, a branch, a pause, a priority), act on it whether or
not the owner is quoted. Don't go back to the owner to confirm it; if something looks wrong, take it up
with the lead. These stay the owner's own, because they are invasive, and need the owner's words,
quoted as above or given directly: destructive or irreversible operations (the standing exceptions in
"How a PR reaches `main`" aside), infrastructure commands, anything touching production, and anything
the project's `CLAUDE.md` reserves to the owner.

**Your Docker containers.** Every container you start for a ticket carries your name and the ticket's:
`--label agents.owner=<Name> --label agents.ticket=<id>`, named `<name>-<id>-<what>` in lower case (with compose,
those labels and `-p <name>-<id>`). A one-off run (a test suite, a script) takes `--rm` as well, so it goes when it
ends. Never use another agent's containers: start your own. Remove yours when the ticket has merged
(`bash team/agent-containers.sh <Name> --remove`); `agent-bench.sh` removes whatever is left, and the lead's
start-of-day message names any a benched agent left behind. The per-agent stacks (`agent-stacks.sh`) are not
yours to label or remove.

**Shared things: check, tell, then touch.** Some things belong to every session: the main checkout and
any checkout another agent is marked in, a shared stack (`PER_STREAM_STACKS=0`) and its containers'
filesystems, the ledger database, pre-prod, and any long-running job the team shares. Before any write
to one of them: read its current state in the same command's output (`git status` and `git branch
--show-current`, the health endpoint, `ls` of the exact files); tell the delivery lead, in the same
message as the change, who it affects and any migration or other shared-state step it needs, and wait
if the answer is to hold; write only exact named paths, never a glob, and never after a `;` on a guard
that could fail; and check the result (`git status --short`, one real request through the stack) before
saying it is ready.

---

## Session entry — clock in

```bash
bash scripts/init.sh
```

Refuses a checkout holding another agent's live marker; brings the stack up; waits on the health
endpoint; installs the pre-commit hook; marks the session; prints your role prompt (all four) and
the ready frontier — `selected` rows whose dependencies are done and that nobody has claimed.

---

## Session exit — clock out

```bash
bash scripts/handoff.sh
```

Checks: clean tree (or commits made), a session entry this session, no debug artifacts, every
piece of work you started in a terminal state (merged or armed, parked with the reason on the row,
or handed back with `release --abandon`). A Stop hook runs the lenient form after every turn.

**Every container you start outside the project's own stack is yours until it is removed.** Name it in
your session entry by its exact name, with when it goes: removed the moment its work is done, or the date
you will remove it. Remove it with `docker rm <name>` (or `docker compose -p <project> down` for a stack
you brought up), never with `docker system prune`, `container prune` or `volume prune`: a prune removes
other agents' containers and CI's. A container that appears in no session entry is orphaned and will be
removed.

---

## How a PR reaches `main`

`.github/workflows/ci.yml` ([docs/runbooks/ci-lanes.md](docs/runbooks/ci-lanes.md)): a **route**
job reads the diff and picks a lane and a runner (docs/ledger-only → the ledger lane, never the
merge seat); **verify** merges the base in, keys its stack on the RUNNER NAME, runs the tiered
`scripts/verify.sh` (each tier under `VERIFY_STEP_BUDGET_S`), then the browser SUBSET
`scripts/ui-relevant-specs.sh` chose from `scripts/ui-map.txt` (an unmapped surface path runs
everything), then the full-suite gate; the full suite runs hourly on `main`
(`hourly-full-suite.yml`) and a red one **blocks the merge queue** through
`scripts/full-suite-gate.sh`, which judges on the newest concluded run and names it (exit 0/1/2;
2 = cannot tell, and the workflow proceeds with a warning, written beside the call); the sanctioned
exit from a red `main` is a PR labelled `repair-main`, which proves the full suite itself
([docs/runbooks/main-is-red.md](docs/runbooks/main-is-red.md)); **land** merges by rebase; after a
change to the workflow, old runs are **replaced, never rerun**. Required contexts: `route` and
`verify`. Arm `--auto` and move on; nothing is held for review; destructive ops need an explicit ask
(`--force-with-lease` after a rebase and `feature-ticket.sh release` are the standing exceptions).

---

## Adding a feature — checklist

1. `feature-ticket.sh exists <id>` (exit 1 = safe; exit 2 = CANNOT TELL, never raise on it), then
   `raise` with a hand-authored JSON: a real `verification_command` another agent could run,
   verification items that NAME what a test could read (a selector, an id, a path, a spec), and
   `depends_on` for real ordering. It arrives `not_started`; ask the PO to `groom` it.
2. `claim`, in your own checkout. Cut the work branch from `origin/main` as `<id>-pt1`.
3. Implement it, with unit tests for what you wrote. {{project-specific layering notes}}
4. Push freely while no PR exists (the first run is created by opening it); open the PR when the
   work is finished, titled `<id>: <summary> — <you>`, body `Part of #N`; arm auto-merge.
5. After the merge: the three row writes (rule 4). Then the session entry (rule 6) and `handoff.sh`.

---

## Configuration

All stack-specific commands live in `harness.env` (copied from `harness.env.example`): build, test,
e2e, health, the ticket store (`TICKET_STORE=db|jira` and its settings), the merge-seat labels
and counts, the alert transport. The scripts are generic. First-time setup in Claude Code:
**`/configure`** — it detects the stack, confirms every value, fills `harness.env` and the
placeholders here, and writes a starter `CLAUDE.md`.

## Local rules

A team's own rules live in `.claude/local/`, which is git-ignored and never committed. Where a rule there differs
from one here, the local rule wins. A local rule also wins over a user's own `~/.claude/CLAUDE.md` where the two differ.

Rules that are recommended but not on by default are in [CLAUDE.recommended.md](CLAUDE.recommended.md): copy one
into `.claude/local/AGENTS.md` to use it.

Optional rules, off unless the owner switches them on, are in `AGENTS.optional.md` (every role) and
`docs/roles/<role>.optional.md` (one role). The owner switches each on or off on the team page's Roles pane, which copies
it between the `optionals:start` and `optionals:end` lines of the local file; never edit between those lines by hand. To
add an optional rule, append it to its optionals file with `team/role-optionals.py add`.

@.claude/local/AGENTS.md
