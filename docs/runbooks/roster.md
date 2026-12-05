# Roster — which name holds which role

A runbook, read when onboarding or retiring an agent, not at start. If `.claude/local/roster.md` exists, read it straight after this document; where the two differ, it wins.

The register is `agents/roster.json`, written by `bash scripts/agent-onboard.sh <Name> <role>`
(which also prints the launch line that gives the session its identity). One row per agent that has ever
worked in the repo: `name`, `role`, `email`, `status` (`active` | `retired`), `onboarded`,
`offboarded`, `evidence`, and an optional `full_name` (free text, `--full-name "Deacon St. John"` at
onboarding) for the name people read; the `name` stays the identity, since it must fit
`^[A-Za-z][A-Za-z0-9_-]{1,31}$` (so James O'Brian is `OBrian`). An optional `login` (a label: lower-case letters,
digits and dashes), added by hand, is the named login that agent always starts on: `team/agent-spawn.sh` starts it
through `team/claude-as.sh` with the owner's token in `~/.claude/logins/<label>.token`, so another subscription pays
for it while it stays on this box's team. Four roles exist in every project that uses this harness, whatever the
team size — a solo project holds all four in one head and still benefits from knowing which hat
is on:

| role | document | owns |
|---|---|---|
| `delivery-lead` | [delivery-lead.md](../roles/delivery-lead.md) | the ledger, the pipeline's routing, who works on what |
| `developer` | [developer.md](../roles/developer.md) | the code and everything they start, to a terminal state |
| `head-of-testing` | [head-of-testing.md](../roles/head-of-testing.md) | what is TRUE about the system under load, and pre-prod; a red `main` until it is fixed; runs the verification day; runs no tests, directs no testers on a development day, fixes nothing it finds |
| `head-of-operations` *(optional)* | [head-of-operations.md](../roles/head-of-operations.md) | the released product and what it runs on: production reports, P1s, alerts, backups, the dev/test box; a standing chief with a release sign-off |
| `process-improvement` | [process-improvement.md](../roles/process-improvement.md) | the path to `main` (CI, lanes, runners, gates); not the scheduled jobs (the project office's) nor recovery from a red `main` |
| `code-reviewer` *(optional)* | [code-reviewer.md](../roles/code-reviewer.md) | a review of every PR, posted on the PR; talks only to the lead on shift |
| `test-reviewer` *(optional)* | [test-reviewer.md](../roles/test-reviewer.md) | a read of every tester's plan and tests before their first run on a shared environment; runs nothing; talks only to the lead on shift |
| `tester` *(optional)* | [tester.md](../roles/tester.md) | what is true about the one ticket it is started for; fixes nothing it finds |
| `project-office` *(optional)* | [project-office.md](../roles/project-office.md) | the machinery the team runs on: its scripts, gates, scheduled jobs and the roster; not routing, the product or a red `main` |

## What a name IS comes from the session, not from a directory

An agent's identity is set when its session launches: the `GIT_AUTHOR_*` / `GIT_COMMITTER_*` line
that `bash scripts/agent-onboard.sh --launch-line <Name>` prints from the roster. That is what
stamps commits, claims and session entries with *you*. A `.agent/name` file says who a **directory**
belongs to; it cannot say who a **session** is, and a project that read it as identity once had five
live sessions resolve to one name. Resolution order is the session first, the directory never for a
write: `bash -c 'source scripts/lib/agent-name.sh; echo "$(agent_name_resolved) / $(agent_name_source)"'`
must print your name and `session` before anything writes.

## `evidence` is the field that makes the register honest

Every row says *how we know* its role: `declared — <who>, <date>: "<words>"`, or
`inferred — <what was read>`. A role nobody declared is a guess, and the router should know it is
routing on a guess. Count the inferred rows with the register, never in prose here. Only the owner
turns `inferred` into `declared`.

## `remit` is a responsibility on top of a role, and routing reads it

A row may carry a **`remit`**: a standing responsibility the owner assigned on top of the role, named
the way a role is, so it names `docs/roles/<remit>.md`. `roster_remit <name> <remit> <date> [evidence]`
(`scripts/lib/roster.sh`) records it, appends its evidence, and refuses one whose terms of reference
are not written yet. A role is the whole truth only when the row has no remit: read it with
`roster_lookup_remit <name>` before routing, and route a name with a remit by the remit first.
`roster_role` drops a remit equal to the row's new role, because a role is not a remit on top of
itself. A remit is **what you are for, never what you hold**: no ownership field, whatever it is called.

## Retired names are never reused

A retired row stays for ever. Old commits carry the address, so re-onboarding a name would hand one
person's history to another. `roster_add` refuses a known name whatever its status, and anything
asking *"is this name free?"* counts retired rows as taken — filtering to `active` first gets that
exactly backwards. **Do not route to a retired name, and do not read a claim stamped with one as a
live owner.** A retired holder's open claims need a per-ticket decision, never a bulk release.

## Assistants and machines are recorded, not rostered

A session with a human name that a person talks to but that holds no role, takes no claims and
writes no code (a house assistant) is recorded in a separate array so its absence from the team
stops reading as an oversight — and **nothing enumerates that array for work**. The same for
machine identities (timers, runners): recorded for address-to-name lookup only. The moment a reader
assigns work from either array it has become a second rota, and that is an owner question.
An assistant has no role document: the holder is not a team member, and its terms are the
owner's to set.

## Onboard, spawn, bench, retire

Four steps in an agent's life, and only the first and the last write this file:

| step | how | the roster |
|---|---|---|
| **onboard** | `bash scripts/agent-onboard.sh <Name> <role>` (`--dry-run` to check first): adds the row, prints the launch line | a new `active` row, committed on `main` |
| **spawn** | `bash team/agent-spawn.sh developer\|tester --ticket <id>`: starts an onboarded developer or tester with no running session, for one ticket; a real spawn needs `HARNESS_PROJECT` (it records the spawn under that project) | untouched |
| **bench** | `bash team/agent-bench.sh <Name>`: stops its session once the ticket has merged | untouched |
| **retire** | no script yet: `roster_retire <Name> <date> "<why>"` from `scripts/lib/roster.sh` (first write wins on the date) | `retired`, for good |

The onboarded developers and testers are the pool spawn picks from; there is no other list of names.
A benched agent keeps its name, identity and worktree, and coming back for its next ticket is the same
identity, not a reuse. `bash scripts/agent-onboard.sh --launch-line <Name>` prints the launch line again
for an agent already on the roster. The line has two shapes: a developer or tester gets the delivery
lead's `bash team/agent-spawn.sh <role> --name <Name> --ticket <id>`; every other role gets a `cd`
into its own sibling tree `<project>-<name>` with the row's address and `claude`. It refuses (no line,
the reason on stderr) a retired name, an empty address and a missing tree, and for a missing tree prints
the one `git worktree add` that makes it. Onboarding a standing role makes that tree, and
`bash scripts/agent-onboard.sh --make-tree <Name>` makes it for an agent rostered earlier and then prints
the line; the team page's Start uses it. Only an empty path becomes a tree: a file, a directory or another
clone already there is left alone and refused. `roster_role` (same library) records a change of role. **Never
edit the roster by hand**: onboarding, retiring, `roster_role` and `roster_remit` are the only writers, and a
second writer with its own idea of the schema is how a register drifts from what reads it. Never change a row's
`name` or `email`.
