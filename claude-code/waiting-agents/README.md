# waiting-agents

A Claude Code mod that tells the delivery lead when a team agent is stuck waiting for input, such as a
permission prompt, so nobody has to watch every pane, and nudges the delivery lead when team agents have been
idle for fifteen minutes, so the team stays active.

It loads in every session on the machine and acts only in the one whose identity the roster gives the
`delivery-lead` role. A session whose root holds no `agents/roster.json` (the house assistant's, or one started
outside a checkout), or whose identity is not the delivery lead's, has nothing to watch: it shows no status
line at all and logs nothing. The line exists only in the session that watches. Every ten seconds it reads each live session's `~/.claude/sessions/<pid>.json`. Where `/proc`
exists, a file whose process has gone, or whose pid now belongs to another process, is skipped, and each
session is named by the `GIT_AUTHOR_EMAIL` its launch line set, looked up in `agents/roster.json`, or failing
that by its session name. Where `/proc` cannot be read (macOS, or a Claude Code that refuses it to a mod) a session
counts as live while the socket its own record names (`messagingSocketPath`) exists and `ps` still shows its
process, and goes by its session name. An active agent of any other role that has been waiting for 25 seconds is reported once, e.g.
`Wren waiting: permission prompt (proj:@1.%2)`, in a message marked as coming from the mod and not the owner;
it is reported again only after it has moved on and starts waiting afresh. Nothing is sent while the
delivery lead is mid-turn, so a wait that ends meanwhile is never reported. The delivery lead's status bar
shows `watching N, M waiting` (the engine prefixes every mod's line with the mod's name).

It is also the nudger. Every five minutes, in the delivery lead's session, it reads the rows the context
publisher writes (docs/context-publisher.md: `CONTEXT_DIR`, else `~/.local/state/<HARNESS_PROJECT>/context`,
resolved from the environment and `harness.env` as `scripts/lib/harness-env.sh` does, the project defaulting
to the name of the MAIN checkout even when the lead's session root is a linked worktree such as
`acme-carl`; ignoring any row older than two minutes). When that directory does not exist the status
bar says `context dir missing: <path>` beside the watch count and the debug log names the two settings
to check, because a silent hold on a wrong path looks exactly like a quiet team. When active agents of any other role have been idle for fifteen minutes or more
(`LEAD_NUDGE_THRESHOLD_S` in `harness.env` or the environment), and are not waiting on anyone, it queues one prompt
into the delivery lead's session, e.g. `[Automated nudge from the waiting-agents mod, not from the owner; it assigns
nothing.] Team agents idle for 15 minutes or more, not waiting on anyone: Wren, Ash. As delivery lead, check each one
and keep the team active.` (the names only: each agent's role, ticket and idle time go to the log) A queued prompt
runs as a turn of its own once the session is idle and never touches the prompt box, so nothing the owner is typing
there is disturbed. What each agent holds comes from the ticket store (`scripts/ledger-db.sh agent-tickets`), asked
only when someone has been idle long enough: an agent whose tickets are all parked waits on the owner or on someone
else and is left out; one on an in-progress ticket, or holding nothing (a routing question), counts. A store that
cannot be read counts every idle agent and the log says so. Each idle spell (an agent with its ticket, for the
target told) is nudged about once: the spells told survive a restart through the mod's store and are dropped as they
end, so an agent that works and idles again is nudged afresh, and the same spell is told again to the other target
(the head of testing in testing time). It never
prods the idle agents and assigns nothing. Only developers, testers, the code reviewer and process improvement
are nudged (`NUDGE_ROLES` in `hooks/nudge.ts`): the head of testing defines what is true rather than working a
ticket, and assistants are not on the team. Every verdict, holds included, is appended to
`lead-nudge.log` beside the context directory.

**Stalled agents.** The same look reports stalled team agents in the same message. An agent idle thirty minutes or
more while a shell its Bash tool started is still running (a direct child of its session's claude process that sources
a shell snapshot, found with one `ps`) is stalled on that shell, ticket or not: `Dev (idle 47m with a background shell
running 1h32m)`. An agent with a live session, on an in-progress ticket, whose context row's `cwd` is a linked worktree
(its own, by AGENTS.md rule 0) whose HEAD has not moved for an hour (`git reflog`: no commit, no checkout) is stalled,
busy or not: `Tam (no commit for 1h05m)`. An agent in a main checkout, or whose tickets the store cannot show, is not
reported as quiet. Each stall is told once, on the same terms as an idle spell: one shell while it runs, one ticket until
its HEAD moves. The log gives each one's role and ticket (`stalled: Dev, developer (t-1) idle 47m with ...`).

**Who it nudges.** One word in the file `nudge-target` beside the log (`~/.local/state/<HARNESS_PROJECT>/nudge-target`
by default) says: `lead` nudges the delivery lead, as above; `testing` nudges the head of testing instead, in
their own session, whose status bar then says `nudging for testing`; `off` nudges nobody. No file, or an empty
one, is `lead`. Any other word nudges nobody and the delivery lead's status bar says `nudge target '<word>'?`;
while the word is `testing` or `off` it says `nudges: testing` or `nudges: off`. The mod reads the file on every
poll, so a change needs no restart. Set it with `HARNESS_PROJECT=<project> bash team/nudge-target.sh
lead|testing|off`; with no word it prints the setting. The waiting alerts stay with the delivery lead whatever
the file says.

A project that records its running day (`~/.local/state/<HARNESS_PROJECT>/dev-day.json`, whatever `CONTEXT_DIR` says, as strength's `scripts/dev-day.sh` writes it)
has the record decide between the two leads, whatever the word says: `development` and `overtime` nudge the delivery
lead, `verification` the head of testing. With or without a record, a lead with no running session is never the target
while the other one runs. `off` still nudges nobody. On 2026-12-20 the word said `testing` on a development morning, no
head of testing was running, and an idle team sat for two hours with nobody told.

The owner, 2026-10-31: "I'd like the nudger changed to either be nudging you or Vera or be off.
No one else."

**The development day's trip.** Once a minute the delivery lead's session runs the harness's
`team/agents-day-budget.sh status` for the project. The first time a development day reads `day  over`, it queues
one prompt telling the delivery lead to pause the team (the project's runbook), count the pause by session entries
and hand the shift to the head of testing without asking the owner, and switches `nudge-target` from
`lead` to `testing`. When the next development day opens, it switches it back. A target of `off`, or a word set by
hand, is left alone. Each day trips once, a restart included (the mod's store keeps the day's start). Every
send is logged as `sent day trip: …`. The owner, 2026-11-01: the team developed on past the day's share, "We're
missing the signal".

**The day opens.** A morning start (`started_by` is `dev-day-morning` in that record) starts a lead only when none
runs. A lead already running gets one prompt, in its own session, that the day is open and to resume the team: once a
morning, the first time it is not mid-turn, within two hours of the start, and not while the pause file exists. It is
logged as `told <name>: the … day of … is open`.

**The lead itself.** Every prompt above answers an event, so a lead that ends a turn with nothing running in the
background is woken by nothing. On the nudger's five-minute look, while no team agent is at work, the session being
nudged (the delivery lead's, or the head of testing's in testing time) checks its own record: `idle` (not `shell`,
waiting on its own background work) for the threshold or more queues `[Automated nudge 1 of 2 …] You have been idle
for N minutes with nothing running in the background. As delivery lead, check whether the team or the day needs you.
If nothing needs doing, end your turn without writing anything.` At most two, a threshold apart, for one stretch; it
ends when the lead is seen waiting on a shell or a prompt, or a team agent is at work again. Logged as `sent
self-nudge …`. A record without `statusUpdatedAt` is left alone.

**When the lead is the one waiting.** Nobody reported the lead's own permission prompt. Once it has waited 25
seconds, the lead's session writes `lead-waiting` beside the log, `{ to, line, since }`, naming the roster's
`assistants`, and empties it when the lead moves on. A mod cannot message another session, so in every session
outside a checkout the mod reads `~/.local/state/*/lead-waiting` each poll, and a file naming that session queues,
once per wait and never mid-turn, `[waiting-agents mod, not the owner] The <project> lead is waiting for input:
Vera waiting: permission prompt (strength-vera:@243.%327)`. The owner, 2026-11-01: "What else ensures the lead and
team don't just stop?"

**Pausing it.** While the file `waiting-agents.paused` exists beside that log (one level above the context
directory: `~/.local/state/<HARNESS_PROJECT>/waiting-agents.paused` by default), the mod sends nothing at all,
neither waiting alerts nor nudges, and the status bar says `paused`. Touch it before an evening or a weekend;
remove it to resume. A wait that ends during the pause is forgotten, so one that starts during the pause and
outlasts it is reported once the file is gone.

It also carries the review queue's wakes (`team/review-queue.py`), in every session the roster names, not only the
lead's. Every thirty seconds it reads the queue (`$AGENT_REVIEW_QUEUE`, else `review-queue.json` in the state
directory beside the nudger's log) and delivers each notice addressed to this session once, as one queued prompt,
never while the session waits on a prompt of its own; the delivered ids are kept in the mod's store, so a restart
does not deliver them again. A code or test reviewer idle fifteen minutes with requests waiting and none in hand is
reminded, at most every fifteen minutes, and not while the pause file exists.

Install it for every session on the machine by naming the `mods` folder in the `env` block of
`~/.claude/settings.json` (each subfolder holding `.claude-plugin/plugin.json` loads as a mod, so every
mod in this repo installs with the one line; naming this mod's own folder still works):

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/harness/claude-code" } }
```

It takes effect in sessions started after that. The session files are read from Claude Code's config
directory, `$CLAUDE_CONFIG_DIR` when set and `~/.claude` otherwise, so the mod's folder can live anywhere;
a poll that cannot find them logs the error once per poll in the delivery lead's session and sends
nothing.

- `hooks/watch.ts` reads the roster and the session files and decides who is due a report; `hooks/nudge.ts`
  decides who is idle or stalled and whether a nudge may go; `hooks/review.ts` decides which review-queue notices are due and
  whether a reviewer is due a reminder; `hooks/register.ts` polls and sends; `hooks/waiting.test.ts`,
  `hooks/nudge.test.ts` and `hooks/review.test.ts` hold the tests.
- `claude plugin validate claude-code/waiting-agents` and `claude plugin test claude-code/waiting-agents` check it.
  `scripts/verify.sh` runs the tests on every PR through `scripts/check-mods-tests-pass.sh`.
  `.claude-plugin/types/`, which `tsconfig.json` extends, is written by Claude Code when it loads the mod
  and is not committed.
