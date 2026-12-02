# self-compact

A Claude Code mod that lets an agent compact its own session at a stopping point of its choosing, and
asks it to find one when the compaction window is nearly full. The owner's design (2026-10-16): each agent
watches its own context; when it gets low it reaches a natural stopping point, saves its durable record, and
then asks to be compacted. Auto-compact at the window stays as the backstop.

It loads in every session on the machine and acts only on the session it runs in. After every main-loop
turn (a subagent's or fork's turns are passed through) it does one of three things:

- **A request is waiting.** `<state>/self-compact/<this session's id>.json` exists and is newer than the last
  one acted on (`<state>` is `$XDG_STATE_HOME`, else `$HOME/.local/state`). Its content is `{}` or
  `{"instructions": "<what the summary must keep>"}`. The mod calls the engine's own compact, the same call
  `/compact` makes, with those instructions, and logs `self-compact: compacted at the agent's request`. A
  file that is not a JSON object compacts nothing and is named once in the log. A hook's veto is reported,
  not retried. Once the compaction has happened, one prompt marked `[self-compact mod, not the owner]` is
  queued in the session: read your durable record first, then carry on with its next action, and if that
  action is waiting on someone, say so and stop. A request written with `compact-me.sh --waiting`
  (`"waiting": true`), by an agent with nothing in hand, gets no prompt: its next wake starts its next turn. When a roster can be read (`ROSTER_FILE`, else
  `agents/roster.json` in the session's working directory), the prompt also names the team's pronouns: every
  active row that has `pronouns`, the rest left out, never guessed. A compaction is not a turn, so without that prompt the
  session would sit at an empty prompt and the standing rule to read the record first would never fire; a
  veto or a refused request compacted nothing and is followed by nothing. The agent may write the file at
  any time, not only when nudged: an early compaction after a milestone is the agent's call.
- **No request, and the count has reached the soft point.** The soft point is `COMPACT_AFTER` for this agent
  when the config file (below) gives one, else where 20% of the room remains. The room runs to the *hard
  point*: where this session actually auto-compacts, read from the engine's context breakdown each turn (its
  settled window less its auto-compact buffer, ~33k; a running session keeps the window it started with or the
  one `/autocompact` gave it, whatever the settings file says now). Without a breakdown the settings window
  less 33k stands in (measured 2026-10-16: auto-compact at 266.7k–269.3k on 300k, 217,132 on 250k). The mod submits one prompt, marked `[self-compact mod, not the owner]`, naming the
  figures and the one command to run: finish at a natural stopping point, bring the durable record up to
  date, then run `compact-me.sh "<what the summary must keep>"` and end the turn, with the instructions
  naming where the record is and the very next action standing in it, so the summary points back at the
  record. One nudge per fill: it re-arms only once the count has
  dropped, that is, after a compaction.

- **No request, and the turn ended under 10,000 tokens short of the hard point (`LAST_RESORT_ROOM`).** The
  mod compacts the session itself, with instructions that point the summary back at the durable record, logs
  `compacted by the mod: …`, and queues one prompt marked `[self-compact mod, not the owner]`: read your record
  and carry on, including work you held back for want of room. Once per fill, like the nudge; a veto is logged
  and the next turn falls back to the nudge. This is the backstop for a backstop that cannot fire: auto-compact
  waits for a turn's input to cross the hard point, so an agent that stops just short of it to wait spends
  nothing and never compacts. On 2026-12-01 the test reviewer ended a turn 3,665 tokens short, would not start a
  review it could not finish in that room, had its own `compact-me.sh` refused by a permission check, and sat
  ten hours with a red-main repair waiting on it (owner, 2026-12-02: "fix the harness"). The engine call is
  not a command, so no permission check stands between the mod and it.

**The soft point, `COMPACT_AFTER`.** One file per box, `$XDG_CONFIG_HOME/self-compact/compact-after.json`
(`~/.config/...` when unset), read at every turn end, so a change needs no restart and no typing into any
session:

```json
{ "default": 200000, "agents": { "Vera": 230000 } }
```

`default` is the token count at which every agent is nudged; `agents` overrides it by name, the name being
the launch line's `GIT_AUTHOR_NAME` (more room for an agent that runs big suites). No file, or no entry for
this agent, means the 20% rule. A malformed file changes nothing and is named once in the log. The owner sets
the numbers (2026-10-16: default 200k, `autoCompactWindow` 300k, so auto-compact at ~267k and ~67k of room).

**The guard.** Every turn the status line shows `<used> used, nudge at <soft>, auto-compact at
<hard>, room <hard − soft>`. When the room is under 40,000 (`MIN_FINISH_ROOM`) the line ends in ⚠ and one log
line says so, naming whether the hard point was read from this session or estimated, and the remedy:
`/autocompact <window>` in that session, or a lower `COMPACT_AFTER`. That is the silent miss made loud: settings
raised while a running session kept its old window, or a soft point set too close.

**Writing the request in one command.** `bash claude-code/self-compact/compact-me.sh "<what the summary must keep>"`
writes `{"instructions": …}` to this session's own request path and tells you to end your turn. The session id
is `CLAUDE_CODE_SESSION_ID`, which Claude Code sets in every Bash an agent runs; without it, or with one that
is not a plain token, or with no state directory, the script refuses (exit 2, one line) rather than guess, since
a guessed id could only name a file no session reads. The write is atomic and the text is JSON-escaped.
`--self-test` runs its pure arms; `scripts/check-mods-tests-pass.sh` runs every mod's `*.sh --self-test` on every PR.

What it cannot do, by construction rather than by rule: it never types into any pane (the engine call is
not a keystroke, so nothing it does can be mistaken for the owner's typing or answer a prompt), and it
cannot reach another session (the only id in the path is its own, and the compact call takes no target).
The compact call runs between turns only and rejects during one, so a request written mid-turn is read at
that turn's end.

Install it, with every other mod in this folder, by naming the folder in the `env` block of
`~/.claude/settings.json` (each subfolder holding `.claude-plugin/plugin.json` loads as a mod; several
folders are separated by `:`):

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/harness/claude-code" } }
```

It takes effect in sessions started after that. A running session does not reload `autoCompactWindow` from
settings either; `/autocompact 250000` in that session brings it onto the new window, and `claude --settings`
does not override it.

- `hooks/compact.ts` is the pure part: the request and config paths, the window arithmetic (soft point, hard
  point, guard), the nudge and status text, and the two parsers. `hooks/register.ts` reads and acts after each turn. `hooks/compact.test.ts` holds the
  tests, including the negative control (a garbled request compacts nothing).
- `claude plugin validate claude-code/self-compact` and `claude plugin test claude-code/self-compact` check it.
  `scripts/verify.sh` runs the tests on every PR through `scripts/check-mods-tests-pass.sh`.
  `.claude-plugin/types/`, which `tsconfig.json` extends, is written by Claude Code when it loads the mod
  and is not committed.

**After every ticket, for the reviewers.** `after-ticket.sh` is a `PostToolUse` hook on Bash (installed by
`team/install-claude-code.sh`). When an agent whose roster role is `code-reviewer` or `test-reviewer` runs
`ledger-db.sh work off` and it succeeds, the hook writes that session's request through `compact-me.sh` and tells
the agent to end its turn, so the session compacts at the end of every finished review instead of only at the
nudge. Owner, 2026-11-20: the test reviewer had made 721 calls by 08:30Z at about 120k of context each, nudged at
150k, with no finished review to stop at. Other roles, other commands and subagents' calls are left alone.
`AFTER_TICKET_ROLES` and `AFTER_TICKET_ROSTER` override the roles and the roster path.
