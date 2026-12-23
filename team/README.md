# team/ — several agents on one box

The scripts that run a team of agent sessions side by side on one machine: start a developer or tester for one
ticket (`agent-spawn.sh`), stop it when the ticket has merged (`agent-bench.sh`, which also removes its Docker containers, `agent-containers.sh`), decide whether the week's usage
allows another start (`agents-budget.sh`), and watch the team (`agents-dash.sh`, `agent-context.sh`, or in a browser `agents-web.sh`, all fed by the
status-line row `statusline-publish.sh` publishes; the row's contract is `docs/context-publisher.md`). An agent whose
roster row has a `"login"` always starts on that named login through `claude-as.sh` (the token
the owner keeps in `~/.claude/logins/<label>.token`), so another subscription pays for it while it stays on this box's team;
its row carries the label, the budget, the panel and the page leave its usage out of this box's, and the page's agent
menu reads `Subscription: seconded (<label>)`, else `Subscription: default`. The row's
`activity` comes from `activity-hook.sh`, which the hooks call on every prompt, tool call, permission request and
stop, so a session blocked on a prompt or busy in a long tool call is not taken for idle; a compaction marks the
session compacting, which the page shows, until the session starts again. An agent that needs the owner but is
not blocked on a prompt runs `owner-wanted.sh "<one line>"`, and the page pulses it amber with that line until the
owner next types in its session. The delivery lead keeps the work the team means to start, as Now, Next and
Later, what is Parked, and what is Done, with `work-queue.py` (its file `$AGENT_WORK_QUEUE` from the environment, else
`HARNESS_ENV_FILE`, else `harness.env`, as the page reads it; `work-queue.test.sh` tests that). `agent-spawn.sh` puts a developer's ticket in Now with its name, `review-queue.py add` puts work only in Done back in Now with its Done entry kept, `agent-bench.sh` takes a benched agent's name off Now, and `work-marker-hook.sh` keeps Now as the ledger moves, once the ledger agrees it has: a developer's claim starts its ticket (doing in its lane), a release or park takes it out of Now, a hand-over makes it the new holder's, and an archive, merge or wont-do moves it to Done (`work-queue.py start`, `reopen`, `unwho`, `stop`, `done`). With the delivery lead's `lanes` optional rule on, the queue keeps lanes as well (`work-queue.py lane ...`, `lanes.test.sh` tests them): a developer's ticket is in a lane before `agent-spawn.sh` starts it, and `agent-bench.sh --lane` (which `agent-bench-due.sh` passes) hands a benched developer to `lane-next.py`, which starts it again on its lanes' next ticket. The page's Work queue pane draws it on two tabs,
Doing and Done; Done splits at the stand-ups a stand-up log (`$AGENT_STANDUPS`) marks FINAL. An agent the owner has attached to
a Terminal pane's tab reads what the terminal prints, and shows a command only the owner's Send puts there, with
`agent-terminal` (`terminal.test.sh` tests it). A prompt open in an agent's pane is answered from the page (`ask.test.sh` tests how one with no footer is read). The page adds the themes, panes and routes of the components `AGENT_WEB_COMPONENTS` names, a bare name being a folder of
`components/` (`win98`, `xp`, `vista`, `win81`, `spectrum` and `tomb` ship there, six themes, `roles`, the Roles pane, `lanes`, the Lanes pane, `pipelines`, the Pipelines pane, the CI runs in hand (`AGENT_PIPELINES`; a provider a file; read only while a pane is on an open page), `sql`, the SQL pane, where the owner runs reads on the databases `AGENT_SQL_PROGRAM` lists and an agent shows a statement, or reads the rows once the owner attaches it, with `agent-sql`, and `k8s`, the K8s pane, the pods and deployments `AGENT_K8S_PROGRAM` lists, each change behind a warning; `daily-summary`, the Pulse pane, the team's last 7 days of flow, quality, cost per merged pull request and the fail lines, from the file `team-summary.py` writes once a day (`team-summary.timer` runs it at 06:00 UTC, after `agents-web.sh --refresh-tokens` brings the Token usage cache up to date; `team-summary.test.sh` tests it); `components.test.sh` tests them and the loader, `lanes-now.test.sh` the lanes' Now view, `sql-pane.test.sh` and `k8s-pane.test.sh` those two; what the two programs must print is at the top of each `component.py`). `role-optionals.py` (`role-optionals.test.sh` tests it) lists the optional rules in `AGENTS.optional.md` and `docs/roles/<role>.optional.md` and switches each on (copied between the `optionals:start` and `optionals:end` lines of `.claude/local/AGENTS.md` or `.claude/local/<role>.md`), off (a one-line note) or leaves it not chosen; `add` appends a new rule, `refresh` copies changed ones again, and `recommend` switches on the ids `CLAUDE.recommended.md` lists as `role: id` lines that the owner has not chosen. A developer's handover and a tester's check name the same change by
its fingerprint, `diff-fingerprint.sh <base> [<head>]` (`diff-fingerprint.test.sh` tests it). Requests for the code reviewer and the test reviewer wait in
`review-queue.py` (`$AGENT_REVIEW_QUEUE`, else `review-queue.json` in the state directory; `review-queue.test.sh` tests it): a developer or
tester adds one in a fixed short form, the reviewer takes the next and closes it with its verdict, a clean one goes
straight to whoever is next and one with findings to the delivery lead (on a verification day, when `dev-day.json` beside the queue says so, the head of testing, who then has all the lead's say in it), and the waiting-agents mod delivers each
notice once in the session it names. With the code reviewer's `nothing-to-test` optional rule on, a clean code verdict on a GitHub pull request may carry `--nothing-to-test`: `no-behaviour-change.py` (`no-behaviour-change.test.sh` tests it) checks that every file the change touches is documentation or reads the same once comments and whitespace are taken out, and if it agrees the delivery lead is told the pull request is ready to arm with no tester; otherwise the close is refused. With `AGENT_ASSESSOR=1`, each `add code` also starts `assess-change.py` (`assess-change.test.sh` tests it), a read-only run that logs how much checking the change needs, and does nothing else. The Work pane
brings the pipeline, the work queue, the review queue (its Reviews tab) and the Day log together, by what each ticket needs. `install-claude-code.sh`
wires all three into `~/.claude/settings.json` once per box, asking first. The page's team button starts the team
through `team-start.sh`, a placeholder to wire up on the workstation that runs the team. Its wind-down ends with
each agent running `agent-stopped.sh`, which puts it in the stop file: the page closes its pane once that turn ends,
the lead's last, and the next start brings back those in the file. The page asks a running assistant to stop itself,
and its pane closes the same way without holding up the lead; once every other team agent has gone, the page tells the
lead so in its pane. Asked in words for a shutdown, the lead presses Stop
itself with `team-stop.sh`, before asking anyone to stop. Before the team starts, and on the page's
Repositories button, `repos-update.sh` fast-forwards develop, main and master of the local repositories (`AGENT_REPOS_ROOT`,
else this one) where that is safe; the button shows how many are behind, checked every 15 minutes.

**On WSL**, `sudo bash team/wsl-interop-keeper.sh`, once, keeps Windows programs runnable, the page's PowerShell terminals
among them. A privileged container that runs systemd clears the kernel's list of program types, which every container
shares, and from then on each PowerShell terminal closes as it opens. The service it installs looks every 10 seconds and puts
WSL's entry back; `journalctl -u wslinterop-keeper` says when, and `--remove` takes it away.

**Needs.** The process section (`scripts/`: the roster, `harness.env`, the ledger's claims board), tmux, and a
Claude subscription whose usage the status line can read. Nothing in `scripts/` depends on this section.

**Optional.** A project whose agents each run on their own machine, or that watches its team another way, leaves
this directory out. `agent-onboard.sh` still prints the launch line; only the spawn, bench, budget and panel go.

**A project's own way.** A project whose agents work in their own sibling worktrees, read the budget from a file
outside the checkout, need more environment, a stack check, more first-prompt text, a ticket lookup or its own
"is the work done" check before a bench sets the `AGENT_TREE_MODE`, `HARNESS_ENV_FILE`, `AGENT_LAUNCH_ENV`,
`AGENT_SPAWN_*` and `AGENT_BENCH_*` settings (`harness.env.example`, and the headers of `agent-spawn.sh` and
`agent-bench.sh`) instead of wrapping the two scripts. `agent-bench-due.sh <id>` benches a finished ticket's developer
and tester once each is idle; with `AGENT_BENCH_ON_MERGE=1`, `feature-ticket.sh release` starts it. Unset, each is the harness's own behaviour. `agent-spawn.sh
spawn …` and `agent-spawn.sh bench …` (or `agent-bench.sh bench …`) are accepted, so one command can spawn and bench.

Each script carries `--self-test` through `scripts/lib/selftest-flag.sh` and has a row in
`scripts/selftest-tiers.txt`.
