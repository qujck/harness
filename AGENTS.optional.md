# Optional rules: every role

No agent reads this file. Each rule here is one switch on the Shared tab of the team page's Roles pane (or
`team/role-optionals.py on shared ID`): switched on, it is copied into `.claude/local/AGENTS.md`, which `AGENTS.md` reads.
Each rule opens with `<!-- optional: ID`, its `line:` and `-->`, and runs to the next one. An agent adds one with
`team/role-optionals.py add`, so other teams can take it up too.
