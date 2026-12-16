# agent-harness

A drop-in workflow harness for AI coding agents. It makes the correct workflow
the path of least resistance and makes self-grading impossible:

- **`init.sh`** clocks in — boots the stack, installs the git hook, marks the session.
- **`verify.sh`** is the *only* Definition of Done — static → unit → e2e, exit 0 or it isn't done.
- **`handoff.sh`** clocks out — refuses a dirty/undocumented/self-graded session.
- **`feature-ticket.sh`** claims work so two agents cannot take the same ticket — the pushed
  branch is the lock, because it is the only operation that is atomic across machines.
- **`METHOD.md`** is the other half of the harness: the workflow rules stop you skipping a
  step, and METHOD stops you believing a broken measurement. A broken test fails; a broken
  measurement passes, and you act on it.
- **Three enforcement tiers** so nothing slips: a soft nudge, a per-turn warning, and a hard pre-commit block.

**Stack-agnostic** — you point it at your project's commands in one config file.
**Largely agent-agnostic too:** the scripts, the ledger, and the git pre-commit
gate work with *any* agent (or a human); the `.claude/` hooks and `/configure`
skill are the first-class **Claude Code** integration. Other agents use the
manual path and still get hard enforcement via the git hook.

## What's in the box

```
harness.env.example      # ← the only thing you edit per project
AGENTS.md                # routing file: the rules + the loop, for any agent — names the four roles
docs/roles/              # the four role prompts + the roster doc: PO · developer · head of testing · process improvement
docs/runbooks/           # main-is-red: one owner, repair over revert, the repair lane
docs/landed-children.txt # which template-epic children have landed (governs the "arrives with" markers)
METHOD.md                # how to know your MEASUREMENT is sound — read before trusting a result
PROGRESS.md              # FROZEN history — read it, never append
DECISIONS.md             # append-only architecture log
OBSERVABILITY.md         # L11 — optional observability next step (not yet wired)
infra/ledger-db/         # the ticket store: ONE Postgres per box (compose, baseline schema, migrations)
.github/workflows/       # ci.yml (route -> verify -> land, + repair) and hourly-full-suite.yml; docs/runbooks/ci-lanes.md
agents/roster.json       # who may write to the ledger: GIT_AUTHOR_EMAIL -> name -> role (agents · machines · assistants)
PROGRESS.md              # FROZEN history: a session entry is a ledger row (scripts/progress.sh new), never a file
.gitattributes           # ⚠ sets NO merge driver, deliberately — see the file
scripts/                 # THE PROCESS: the harness proper. Every other section depends on it; it depends on none of them
  init.sh                # clock in
  verify.sh              # Definition of Done
  handoff.sh             # clock out gate
  ledger-db.sh           # the ticket verbs: raise · groom · claim · park · amend · flip-passing · archive · release · frontier …
  agent-onboard.sh       # register an agent in the roster and PRINT THE LAUNCH LINE that gives its session an identity
  full-suite-gate.sh     # is main's hourly full suite red? judges on the newest concluded run, names it; exit 0/1/2
  ui-relevant-specs.sh   # changed paths -> the browser subset (scripts/ui-map.txt), or __ALL__
  ci-stack-project.sh    # the CI compose project, keyed on the RUNNER NAME (never a label two runners can share)
  check-merge-seat-count.sh  # the registry carries MERGE_SEAT_RUNNERS runners with the seat label, as declared
  check-workflow-shape.sh    # ci.yml keeps route -> verify -> land, the gate's 0/1/2 policy beside the call, the hourly's own group
  agent-stacks.sh        # who is live on this box; --check refuses a stack past AGENT_STACK_LIMIT (names the holders, stops nothing)
  selftest-tiers.txt     # WHERE each self-test runs (verify | stack | nowhere + reason); verify.sh runs the verify tier
  check-selftests-are-invoked.sh   # every self-test is invoked by something or says why not (--list feeds verify.sh)
  check-selftest-flag-contract.sh  # every self-test flag goes through lib/selftest-flag.sh (a typo exits 2)
  check-steps-invoke-their-scripts.sh  # a verify step that names a gate runs it for real, not only its arms
  progress.sh            # session entries as ledger rows: new · tail · list
  ledger-migrate.sh      # apply infra/ledger-db/*.sql to the running ledger, recorded in ledger.schema_migration
  ledger-db-deploy.sh    # sync infra/ledger-db/ to the deploy dir outside every checkout, write pgpass once
  progress.sh            # write this session's own entry under progress/
  feature-ticket.sh      # claim/park/release — the PUSHED BRANCH is the lock
  lib/agent-name.sh      # who this session is (sourced; parses no arguments)
  lib/ticket-store.sh    # the store adapter: TICKET_STORE=db|jira behind the one verb set (sourced)
  lib/harness-env.sh     # reads harness.env; HARNESS_PROJECT names the ledger container/network (sourced)
  _stack.sh              # optional per-stream docker helpers (sourced)
  git-hooks/pre-commit   # hard enforcement (installed by init.sh)
team/                    # several agents on one box (optional: tmux, a Claude subscription's usage reading, Remote Control)
  agent-spawn.sh         # start an onboarded developer or tester with no running session, for ONE ticket (its own tmux session and worktree, Remote Control on); the budget gates developers only, --owner-ok "<words>" records the owner's yes off budget, and every real spawn says why its model with --why "<reason>", and --advisor (or AGENT_ADVISOR_DEV / _TESTER) starts it with an advisor model
  claude-as.sh           # start claude on a named login the owner keeps in ~/.claude/logins/<label>.token (the token by environment only), so another subscription pays and the agent stays on this box's team; a roster row's "login" makes agent-spawn.sh start it so, without Remote Control
  agent-bench.sh         # stop that session once the ticket has merged; refuses while a claim, a turn, a dirty worktree or a missing session entry is open
  agents-budget.sh       # is the account's week inside the owner's budget so far? on (start the developer and tell the owner), over or cannot tell (ask first); testers are not gated; `approve <pct>` / `adjust ±N` are the owner's moves on the plan, cleared by the reset
  agent-context.sh       # every live agent's remaining context and weekly usage (docs/context-publisher.md)
  agents-dash.sh         # the team panel for a pane beside the delivery lead: state, context, ticket, token burn, model and effort per agent (benched ones hidden); the account's week on top, marked against the budget
  agents-web.sh          # the team as a web page on 127.0.0.1 (python3): a card per running agent in sections by role, its conversation, a message box that types into its tmux pane; the week amber while it spends the contingency
  agent-terminal         # for an agent the owner has attached to a terminal on the page: read what it prints (--wait: once the command has finished), suggest a command only the owner can send
  agents-web.service     # a reference systemd user unit for the page (KillMode=process keeps the agents it started through a restart)
  agents-tunnel.service  # a reference systemd user unit for the Cloudflare tunnel that carries the page to a phone, behind an Access login
  statusline-publish.sh  # an example status-line command that publishes the row the panel and agent-context.sh read
  activity-hook.sh       # from the hooks: working, waiting (a permission prompt or a question) or idle per session, which the row carries
  work-marker-hook.sh    # from the hooks: marks which ticket an agent is on (claim, branch, release, sign-off, handoff) through the tree's ledger-db.sh
  install-claude-code.sh # once per box: adds the status line, the mods folder and the activity hooks to ~/.claude/settings.json, asking first
  lib/agent-session.sh   # is an agent's session running, and is it mid-turn (sourced by spawn and bench)
  lib/agents_web.py      # the page's server and the page itself (run through agents-web.sh)
  lib/week-usage.sh      # the account's week so far, from the published rows (sourced by the budget and the panel)
  components/            # the page's shipped components (win98, xp, vista, win81, spectrum, tomb, roles, lanes): themes and panes AGENT_WEB_COMPONENTS adds to it
ops/                     # alerts and timers on the box that runs the stack (optional: systemd user units, mail)
  lib/ops-alert.sh       # alerts are CONDITIONS: one email on failing, one on recovery, [FLAPPING] when it flaps (sourced)
  lib/ops_alert_machine.py  # the same state machine for Python callers; both run ops/testdata/ops-alert-conditions.json
  ops-alerts.sh          # read / ack the durable alert queue;  ops-alerts-settle.sh: the settle tick (a timer)
  ops-alert-unit-failure.sh  # the OnFailure= hook every timer-driven unit names
  install-units.sh       # render ops/systemd/*.in for this project and install them, user scope
box/                     # NOT generic: streak's own team wiring (byobu restore, Delivery sync, panel/web launchers, status line, activity hook); see box/README.md
claude-code/             # Claude Code mods (optional: Claude Code only): one line in ~/.claude/settings.json loads every subfolder, in EVERY session on the box
  self-compact/            # an agent compacts itself at a stopping point of its choosing (compact-me.sh), nudged when the window is nearly full
  waiting-agents/          # tells the delivery lead when a team agent sits at a permission prompt or the team has gone idle; shows nothing in any other session
  read-guard/              # refuses a repeat Read of an image already in the context, and a whole-file Read of a large text file with no offset/limit
.claude/                 # Claude Code reads hooks and skills from THIS path, so it stays at the root
  settings.json          # Claude Code hook wiring
  hooks/stop-check.sh        # per-turn lenient handoff warning
  hooks/user-prompt-check.sh # nudge to run init.sh
  skills/configure/SKILL.md  # /configure — fills every placeholder for you (Claude Code)
```

**The three scripts are the harness.** They map onto a session's lifecycle:

- **`scripts/init.sh` — clock in.** Idempotent bootstrap: checks required tools,
  copies `.env` from `.env.example`, brings your stack up (`UP_CMD`), waits on the
  health endpoint, installs the git pre-commit hook, writes the
  `.agent/session.active` marker, and prints the next ready feature (highest
  priority whose dependencies are met). Initialization is its own phase, kept
  separate from implementation.
- **`scripts/verify.sh` — the Definition of Done.** The *only* thing that decides
  whether a feature is "passing": static → unit → e2e, run in order, stop on first
  failure (each layer skipped if its `harness.env` command is blank). Exit 0 or it
  isn't done — an agent can't self-grade.
- **`scripts/handoff.sh` — clock out.** Refuses to end a session that isn't clean:
  re-runs verify, then checks the tree is clean (or committed), `PROGRESS.md` was
  touched, no debug artifacts were added, and nudges on ledger WIP. Fix the gap
  rather than work around it — that's the whole point. (With `PER_STREAM_STACKS=1`
  a strict pass also tears this worktree's stack down.)

**Three enforcement tiers** make sure none of that is skippable. Tiers 1–2 are
the Claude Code integration; tier 3 is agent-agnostic (plain git):

1. **`.claude/hooks/user-prompt-check.sh`** *(Claude Code)* — a soft nudge to run
   `init.sh` when the session marker is missing (fires on each prompt).
2. **`.claude/hooks/stop-check.sh`** *(Claude Code)* — a per-turn *lenient* handoff
   check that warns about gaps without blocking (fires only when the tree is dirty).
3. **`scripts/git-hooks/pre-commit`** *(any agent)* — the hard stop: runs verify's
   static+unit layers on commit and won't let you commit past a failure
   (`--no-verify` overrides in emergencies).

**The documents & the ledger** carry state between sessions:

- **`AGENTS.md`** — the single entry point any agent reads first: the hard rules and
  the session loop. Short by design; points to a per-project `CLAUDE.md` for detail.
- **`docs/roles/`** — four roles exist in every project using this harness, however small
  the team: delivery lead (the ledger and the routing), developer (the code, to a terminal
  state), head of testing (what is true; fixes nothing it finds), process improvement (the
  path to `main`, the gates, the scheduled jobs). Two optional roles join them where wanted: a code
  reviewer (every PR, reviewed on the PR) and a tester (started for one ticket, and owns what is true about it). Each prompt says what the role owns and what it
  must not touch; the roster says who holds which, from the session's identity, never a directory.
- **Mechanisms that arrive with later children of the template epic are marked "(arrives with
  `<child-id>`)"** in the docs, and `scripts/check-docs-markers-match-landed-children.sh` fails the
  build if a marker outlives its child (`docs/landed-children.txt`).
- **`PROGRESS.md`** — mutable "what's happening right now"; `handoff.sh` won't pass
  unless it was touched this session.
- **`DECISIONS.md`** — append-only log of architectural choices, binding until
  superseded, so the next agent doesn't re-litigate them.
- **The ledger** (`infra/ledger-db/`, `scripts/ledger-db.sh`) — the work queue is a **database**,
  one Postgres per box that every worktree reads: a row per ticket, five statuses (`not_started` →
  `selected` → `in_progress` → `passing` → `archived`, plus `wont_do`), every requirement change
  attributed (`amend`), every claim a row AND a pushed lock branch (`feature-ticket.sh claim`).
  Definition: [docs/ledger-spec.md](docs/ledger-spec.md). Bring it up once per box:
  `bash scripts/ledger-db-deploy.sh && docker compose -f ~/.local/state/<project>/ledger-db/docker-compose.yml up -d`.
  Store choice: `TICKET_STORE=db|jira` in `harness.env`; Jira (Cloud, REST v3, the issue key as the
  ticket id) is [docs/ticket-store-jira.md](docs/ticket-store-jira.md).
- **`feature_list.archive.jsonl`** — completed tickets, one compact entry per line;
  `scripts/archive-passing.sh` moves `passing` tickets here to keep the queue lean.
- **`.gitattributes`** — `merge=union` on `PROGRESS.md` / `DECISIONS.md` / the
  archive so concurrent branches that each append don't conflict.

**Configuration & setup:**

- **`harness.env.example`** — the only per-project file you edit; copy to
  `harness.env` and point the generic scripts at your build / test / e2e / health
  commands (leave any line blank to skip that step).
- **`scripts/_stack.sh`** — sourced helper for **local** parallel (several
  worktrees on one machine): a per-worktree compose project, port discovery, and
  `.agent/env`. Inert unless `PER_STREAM_STACKS=1`.
- **`.claude/settings.json`** — wires the two hooks into Claude Code.
- **`.claude/skills/configure/SKILL.md`** — the `/configure` skill: detects your
  stack and fills every placeholder for you (Claude Code only).
- **`claude-code/`** — three Claude Code mods, installed per *box* rather than per repo: `self-compact`
  ([claude-code/self-compact/README.md](claude-code/self-compact/README.md)) nudges an agent whose compaction
  window is nearly full to reach a stopping point, bring its durable record up to date and ask to
  be compacted (`bash claude-code/self-compact/compact-me.sh "<what the summary must keep>"`); auto-compact at
  the window stays as the backstop. `waiting-agents` ([claude-code/waiting-agents/README.md](claude-code/waiting-agents/README.md))
  tells the delivery lead's session when a team agent has sat at a permission prompt for 25 seconds, so
  nobody watches every pane, and nudges it when team agents have been idle for fifteen minutes, so the
  team stays active. `read-guard` ([claude-code/read-guard/README.md](claude-code/read-guard/README.md)) refuses a
  repeat `Read` of an image already in the context and a whole-file `Read` of a large text file with no
  offset and limit, the two reads that were half of one measured hour's context (2026-10-23). All three
  load in every session the box starts and act only where they belong; none types into a pane.
  `scripts/check-mods-tests-pass.sh` runs their tests on every PR.

## Setup

### The fast path — `/configure` (Claude Code)

1. **Copy the kit into your repo root** (everything except this README):
   ```bash
   cp -r agent-harness/{scripts,.claude,mods,infra,agents,docs,AGENTS.md,PROGRESS.md,DECISIONS.md,OBSERVABILITY.md,feature_list.archive.jsonl,.gitattributes,harness.env.example} /path/to/your-repo/
   ```

2. **Open the repo in Claude Code and run `/configure`.** The skill detects your
   stack, then **asks you to confirm or override every value** (it never assumes a
   command, path, or convention) and writes all of it for you: `harness.env`, the
   `AGENTS.md` / `DECISIONS.md` placeholders, `harness.env` (incl. `HARNESS_PROJECT` / `TICKET_STORE`), and a
   starter project-specific `CLAUDE.md`. This replaces steps 2–3 of the manual
   path below.

3. **Clock in** when it's done (`/configure` will offer to run this):
   ```bash
   bash scripts/init.sh   # also installs the git pre-commit hook
   ```

4. **Wire Claude Code, once per box** (`/configure` offers this too):
   ```bash
   bash team/install-claude-code.sh   # shows what it adds, asks, keeps the old file as settings.json.bak
   mkdir -p ~/.config/self-compact && echo '{ "default": 200000, "agents": {} }' > ~/.config/self-compact/compact-after.json
   ```
   It adds three things to `~/.claude/settings.json`, the user file rather than the repo's, because all
   three act per session on the box: the status line `team/statusline-publish.sh`, which publishes each
   session's row; `CLAUDE_CODE_PLUGIN_DIRS` naming the `claude-code` folder, so the three mods load; and
   hooks calling `team/activity-hook.sh` on prompts, tool calls, permission requests, stops and compactions, so the row
   says whether a session is working, waiting or idle; and `team/work-marker-hook.sh` on Bash calls and session starts, so
   each session's usage is counted against the ticket it is on. Nothing the person already set is replaced. The
   `compact-after.json` line sets the self-compact soft point: `default` is the token count at which an agent
   is nudged to compact itself (200k against a 300k `autoCompactWindow`); `agents` overrides it by launch-line
   name. Each mod's README has the rest.
   ⚠ `autoCompactWindow` in `settings.json` reaches only sessions started afterwards. A running
   session keeps the window it started with until `/autocompact <n>` is typed into it (the argument
   form applies at once, no picker), and auto-compact fires about 33k short of whatever window the
   session holds. Measured 2026-10-16: after the file went 300k→250k every running agent still
   compacted at ~267k; the soft point above assumes the 300k window.

5. **Restart Claude Code once** so it picks up `.claude/settings.json` and loads the mods:
   `CLAUDE_CODE_PLUGIN_DIRS` is read at start, so the FIRST load needs a restart. After that a loaded mod
   hot-reloads when its files change: a `git pull` that brings a mod fix shows
   `● waiting-agents: reloaded (1 hook: session.start)` in the running session and the mod runs
   its next check at once (seen 2026-10-16 in the delivery lead's session, which had been started
   before the fix existed). Deploying a mod fix is a pull, not a restart.

6. **Put the team panel beside the delivery lead** (optional, tmux). `team/agents-dash.sh` draws
   every rostered agent's ticket, state, context used against its window, token burn, model and effort,
   with the account's week on top:
   ```bash
   tmux split-window -h -l 32 -t <lead's tmux session> "bash /path/to/your-repo/team/agents-dash.sh"
   ```
   Run from outside the project checkout it needs `ROSTER_FILE=/path/to/your-repo/agents/roster.json`
   and `CONTEXT_DIR` (where the status line publishes; see step 7) in its environment. The frame fits the
   pane's height on its own: three lines and a rule per agent while that fits, then no rule, then the
   sparkline folded onto the state line, then one line per agent as the team grows
   (`AGENTS_DASH_LINES` overrides the measured height). A restore script
   that re-creates the panes should add the panel only when the lead's session has ONE pane, or a re-run
   stacks a second panel beside the first.

   **Or watch the team in a browser** (optional, python3). `bash team/agents-web.sh` serves
   `http://127.0.0.1:8787` (`AGENT_WEB_PORT`) until stopped: the same readings as a card per running agent,
   in sections by role, with each agent's conversation, and a message box on each that
   types into the agent's tmux pane as `agent-spawn.sh` types a first prompt. Only the page itself can send,
   and it listens on this machine only. To keep it running, make it a `systemd --user` service: `team/agents-web.service` is one to start from, with `KillMode=process` so a restart of the page does not end the agents it started. A line written to a conversation reaches the page as it is written, over a WebSocket, the kernel (inotify) telling the server of it; the panes' screens are read once a second while a page is open, or every five while every agent is at rest. macOS has no inotify and keeps the once-a-second look: the same could be done there with `select.kqueue` behind `FileWatch`, opening and watching each running agent's transcript and session record, as a folder's watch there does not tell of files written. Components add their own routes, panes and views to the page: folders of `component.py`, `component.js`, `component.css` and `theme.json` that `AGENT_WEB_COMPONENTS` in `harness.env` names (see "components" in `team/lib/agents_web.py`), a bare name being a folder of `team/components` (`AGENT_WEB_COMPONENTS_DIR` to look elsewhere). A component's `theme.json` adds its themes to the page's theme menu, and its css applies only while one is picked (scoped to the root's `data-theme`). The repository ships `win98`, on in `harness.env.example`: a Windows 98 theme, styling only, which changes nothing until it is picked; and `spectrum`, added by naming it there: an 8-bit ZX Spectrum theme, the machine's colours on black with anything waiting flashing, styling only too; `xp`, a Windows XP theme, cream windows under blue title bars and a blue taskbar with a green Start button; `vista`, a Windows Vista theme, grey windows framed in see-through teal glass on a teal and green desktop, with a round Start orb; `win81`, a Windows 8.1 theme, flat square white windows in a purple frame on the Start screen's purple; and `tomb`, a lamp-lit tomb of carved sandstone, gold and bronze, with anything waiting flickering like a torch; styling only, both. `roles`, on in `harness.env.example`, adds the Roles pane: a tab for the rules every role shares and one per role, each optional rule with what switching it on does, its whole text and its switch, a count of rules not chosen yet, and a strip naming the live agents that have not read a change since, with a button that tells each once. The rules come from `AGENTS.optional.md` and `docs/roles/<role>.optional.md`, which ship with the delivery lead's `bench-needs-reason` and `lanes` rules and no others: an agent adds one with `team/role-optionals.py add`, and a switch copies it between the optionals markers of the team's `.claude/local/` file for that role. `lanes`, added by naming it there, adds the Lanes pane: the work queue's lanes (`team/work-queue.py lane`) side by side, each with its developers, what is done, doing and due, edited in place, with By agent and By day views, drawn while the delivery lead's `lanes` rule is on.

7. **A custom status line must publish the panel's fields.** The panel, `agent-context.sh` and the
   nudger read the rows the status line writes ([docs/context-publisher.md](docs/context-publisher.md)).
   A team with its own status line, instead of the kit's `statusline-publish.sh`, shows `no reading yet`
   and a blank burn column until it writes `context.used`, `context.window` (the `/autocompact` cap when
   one applies), `tokens.output_total` (a running total, kept with its last pair in `.<session_id>.tokens`
   beside the row) and `five_hour.used_pct`, and it reads `activity` and `idle_s` from the file
   `team/activity-hook.sh` keeps, or the nudger never sees an idle agent. The field table and the example publisher in that document
   are the reference.

### The manual path (other agents, or no Claude Code)

After step 1 above:

2. **Create your config** and fill in your project's commands:
   ```bash
   cd /path/to/your-repo
   cp harness.env.example harness.env
   ```
   Set `VERIFY_STATIC` / `VERIFY_UNIT` / `VERIFY_E2E` to your build/test/e2e
   commands, `UP_CMD` + `HEALTH_URL` to start & probe your stack, and
   `VERIFY_PATH_FILTER` to the paths that should trigger a pre-commit verify.
   **Leave any line blank to skip that step.**

3. **Fill the `{{placeholders}}`** in `AGENTS.md` and `DECISIONS.md`, replace
   the roster's example row with your first real agent (`agents/roster.json`), raise your first
   ticket (`bash scripts/ledger-db.sh raise <json>`), and write a project-specific `CLAUDE.md`
   with your data model / runbook.

4. **Clock in** (installs the pre-commit hook): `bash scripts/init.sh`.

5. **Restart your agent** so it picks up `.claude/settings.json`. (The `claude-code/` folder is Claude
   Code only; another agent ignores it.)

### Integrate into an existing project

The paths above assume a fresh adoption. For a repo that already has code, CI,
docs, and maybe its own agent instructions, adopt **incrementally and
non-destructively** — merge into what's there, don't overwrite it.

1. **Copy only the non-colliding files first.** `scripts/`, `team/`, `ops/`, `claude-code/`, `infra/ledger-db/`, `agents/`, `docs/`,
   `feature_list.archive.jsonl`, `OBSERVABILITY.md`, and `harness.env.example` are
   almost always new. Copy them in. Hold back the four that commonly collide —
   `AGENTS.md`, `CLAUDE.md`, `.gitattributes`, `.gitignore` — and merge them by
   hand (below).

2. **Point `harness.env` at commands you already have.** You're not inventing a
   build/test pipeline — you're naming it. Set `VERIFY_STATIC` / `VERIFY_UNIT` /
   `VERIFY_E2E` to your existing lint/test/e2e commands, `UP_CMD` + `HEALTH_URL`
   to however you already start the app, and `VERIFY_PATH_FILTER` to your source
   paths. Leave any layer blank if you don't have it yet.

3. **Merge, don't replace, the colliding files:**
   - **`AGENTS.md`** — if one exists, keep your project content and fold in the
     harness's hard rules + the clock-in/clock-out loop. If not, use the kit's.
   - **`CLAUDE.md`** — keep yours; add a pointer to `AGENTS.md` and that
     `verify.sh` exit 0 is the Definition of Done. (`/configure` will offer to
     merge rather than overwrite.)
   - **`.gitattributes`** — *append* the three `merge=union` lines; don't clobber
     your existing attributes.
   - **`.gitignore`** — add `.agent/`, `harness.env`, `.claude/settings.local.json`.

4. **Handle an existing pre-commit hook.** `init.sh` will **not** overwrite a
   foreign `.git/hooks/pre-commit` — it warns and leaves yours in place. To get
   the harness's verify-on-commit gate, chain them: rename yours (e.g. to
   `pre-commit.local`), install the harness hook, and add a line to it that calls
   your saved hook. (It only manages a hook it recognises as its own.)

5. **Seed the ledger from work already in flight — or start clean.** You do *not*
   need to backfill history. Bring the ledger up (one per box), then either `raise` a row for each
   open piece of work, or leave it empty and raise going forward. The example roster row is retired
   and cannot claim: add your real agents.

6. **Existing tests already red?** That's fine — `verify.sh` will report it. Adopt
   the rule *"a ticket is `passing` only when verify is green"* from the next
   ticket onward; you don't have to make the whole suite pass on day one.

7. **Clock in, load the mods, and restart your agent** — steps 3–5 of the paths above. In Claude
   Code, `/configure` automates most of this: it detects your stack, asks before
   reconfiguring an existing `harness.env`, and prefers merging `CLAUDE.md`.

### Either way — gitignore the runtime bits

The kit's `.gitignore` already lists these; confirm they're in your repo's:
```
.agent/
harness.env
.claude/settings.local.json
claude-code/*/.claude-plugin/types/
```

## The loop, once configured

```
bash scripts/init.sh            # start of session
# … raise a row and claim it (ledger-db.sh raise <json>; feature-ticket.sh claim <id>) BEFORE coding …
bash scripts/verify.sh          # exit 0 == done; then mark the ticket "passing"
bash scripts/ledger-db.sh flip-passing <id> <pr> && bash scripts/ledger-db.sh archive <id> "<why>" && bash scripts/feature-ticket.sh release <id>   # after the merge
bash scripts/handoff.sh         # end of session — must be green to clock out
```

## Config reference

| Variable | Used by | Meaning |
|---|---|---|
| `UP_CMD` | init | Idempotent command to start the stack. Blank = none. |
| `HEALTH_URL` / `HEALTH_TIMEOUT` | init, verify | Endpoint polled until 2xx. Blank = skip. |
| `REQUIRED_TOOLS` | init | Space-separated tools that must be on PATH. |
| `VERIFY_STATIC` | verify | Lint / typecheck / compile. Blank = skip layer. |
| `VERIFY_UNIT` | verify | Unit tests. Blank = skip layer. |
| `VERIFY_E2E` | verify | End-to-end suite. Blank or `SKIP_E2E=1` = skip. |
| `VERIFY_UI` | verify | Opt-in browser suite, gated by `RUN_UI=1`. |
| `VERIFY_PATH_FILTER` | pre-commit | Regex of staged paths that trigger verify. Blank = always. |
| `DEBUG_PATTERNS` | handoff | Space-separated regexes; an added line matching any blocks handoff. |
| `PER_STREAM_STACKS` | init, verify, handoff | `1` = **local** parallel: per-worktree docker stack with discovered ports. Default `0`. |
| `STACK_HEALTH_SERVICE` / `STACK_HEALTH_CONTAINER_PORT` / `STACK_HEALTH_PATH` | init | Per-stream health probe (`PER_STREAM_STACKS=1`): which compose service/container-port/path to poll (host port discovered). |

The **distributed** parallel-safe workflow (per-ticket ledger, ready-frontier,
union-merge, WIP nudge) is the default and has no config switch — see below.

## Parallel development

When more than one agent (or person) works the repo at once, two things break:
they fight over the same containers, and every PR conflicts on the same hot-spot
in the shared logs/ledger. The harness splits the fix into two halves.

### Distributed — the default (no config)

For agents on **separate clones or machines**. On by default; nothing to switch
on. It removes every git-level conflict source:

- **Per-ticket ledger.** The work queue is a database row per ticket, so two agents raising/flipping different
  tickets never touch the same file. (A single shared JSON array was the conflict
  source — arrays can't union-merge.) `passing` tickets move to
  the row's status (`archive` is a verb, not a file move).
- **`depends_on` + ready frontier.** A ticket may list `depends_on: [ids]`;
  `init.sh` offers the next ticket from the **ready frontier** (deps all
  `passing`). Add `solo: true` to a ticket that must run alone. Pick work from the
  frontier, preferring a different `area` from the other agent.
- **WIP is a nudge.** `handoff.sh` warns — never fails — on multiple `in_progress`.
  Isolation, not a count, is the safety.
- **Union-merge logs.** `.gitattributes` sets `merge=union` on `PROGRESS.md`,
  `DECISIONS.md`, and the JSONL archive, so concurrent appends auto-merge.
- **Isolation rule.** `AGENTS.md` rule 0: never share a checkout.

### Local — optional (`PER_STREAM_STACKS=1`)

For several git worktrees on **one machine** — only where it can run **several
stacks at once** (and `UP_CMD` is docker-compose based). Each worktree gets its
**own compose project** (named from the worktree dir) with **kernel-assigned host
ports**. `init.sh` discovers the ports into `.agent/env`; the other scripts read
it, so each stream reaches its own stack. Strict `handoff.sh` tears the stack
down (`down -v`); the per-turn Stop-hook never does (`KEEP_STACK=1` keeps it after
a clean handoff). Set `STACK_HEALTH_SERVICE` / `STACK_HEALTH_CONTAINER_PORT` /
`STACK_HEALTH_PATH` so init can find and probe the health endpoint. *If your
machine can't run multiple stacks, leave this `0` — you still get the distributed
workflow across separate clones.*

### Complementary patterns (adopt as they fit — not shipped as code)

These are GitHub/CI/project-specific, so the kit documents rather than ships them:

- **Merge queue.** Enable GitHub's merge queue and add a `merge_group:` trigger to
  your CI workflow so PRs build+test the *combined* result and land **serially** —
  this is what actually kills the rebase treadmill when concurrent PRs race `main`.
- **Ticket → issue mirror.** A small `gh`-based script can open a tracking issue
  when a ticket goes `in_progress` and print a `Part of #N` line for the PR body
  (the ledger row stays the source of truth; the PR says `Part of #N`, never `Closes`, so the issue
  never closes over a live row on merge; `scripts/check-tooling-hints-never-say-closes.sh` refuses a
  printed closing hint).
- **Verify fast-lane.** Short-circuit `verify.sh` to the cheap relevant checks when
  a diff touches only frontend/docs/ledger paths that can't affect the backend
  layers — minutes saved per parallel PR.

## Design notes — the framework it implements

This kit is a concrete implementation of **[Learn Harness Engineering](https://walkinglabs.github.io/learn-harness-engineering/)**
(WalkingLabs), a 12-lecture framework. A *harness* is everything outside the model
weights — its five subsystems are **instructions, tools, environment, state, and
feedback** (L02) — and the guiding rule is to **make the correct path the path of
least resistance**: constrain the agent with executable rules rather than
enumerating instructions it can ignore. The `L0N` references in the script
headers point back to these lectures.

Each part maps to a lecture's driver:

| Part | Lecture | Driver it embodies |
|---|---|---|
| `AGENTS.md` — a short router to `CLAUDE.md` / docs | **L04** | One giant instruction file fails — keep the entry file small; link, don't inline. |
| `PROGRESS.md`, `.agent/session.active` | **L05** | Long-running tasks lose continuity — carry state across sessions in files, not chat. |
| `DECISIONS.md`; "the repo *is* the spec" | **L03** | The repo is the single source of record. |
| `scripts/init.sh` — the bootstrap contract | **L06** | Initialization is its own phase: can start, verify, see progress, pick up next — *before* coding. |
| the ledger (`infra/ledger-db/` + `ledger-db.sh` + `feature-ticket.sh`) | **L08** | Feature lists are harness *primitives* — "documents can be ignored; primitives can't be bypassed." Each ticket carries the triple (behaviour, verification command, state). |
| WIP nudge + `depends_on` ready-frontier | **L07** | Agents overreach and under-finish — bound work so finite attention isn't split `C/k` across tasks. |
| `scripts/verify.sh` exit 0 = Definition of Done | **L09** | Agents declare victory too early — only the verifier (not judgement) advances a ticket to `passing`. |
| `verify.sh` static → unit → **e2e** | **L10** | End-to-end testing changes results — component-boundary defects only surface end-to-end. |
| per-stream stacks / `_stack.sh` (the Environment subsystem) | **L02** | Reproducible, isolated environments — and the substrate that lets multiple agents run at once. |
| `handoff.sh` + per-stream teardown | **L12** | Every session must leave a clean state, or the next pays a 30–50% handoff penalty re-diagnosing. |
| Enforcement: pre-commit + Stop / UserPromptSubmit hooks | **L02 / L08** | A primitive, not a document — the correct path is *enforced*, not merely advised. |

**Where we extend the framework for parallel work.** L07's WIP=1 is the safest
*default*, but it assumes a single attention context. Once each agent runs in an
isolated checkout (own worktree or clone), WIP=1 relaxes to a per-checkout
*nudge* — finite attention is still one task per agent while the fleet runs many.
The per-ticket ledger rows, union-merge logs, and the `depends_on` frontier
are what make that safe: they remove the shared-file conflicts a single JSON
array created.

**What we deliberately defer.** **L11** — observability inside the harness (task
traces / OpenTelemetry, sprint contracts, evaluator rubrics, the
Planner→Generator→Evaluator split) — is not implemented. It's the highest-ceiling
lecture but the heaviest; revisit it as the agent fleet and eval needs grow.
[OBSERVABILITY.md](OBSERVABILITY.md) is the concrete adoption path (and there's a
commented `OBSERVABILITY` stub in `harness.env.example`).

The mechanism is the point — adjust freely.
