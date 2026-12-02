# Optional rules: process improvement

No agent reads this file. Each rule here is one switch on the Process Improvement tab of the team page's Roles pane (or
`team/role-optionals.py on process-improvement ID`): switched on, it is copied into `.claude/local/process-improvement.md`, which `process-improvement.md` reads straight after itself.
Each rule opens with `<!-- optional: ID`, its `line:` and `-->`, and runs to the next one. An agent adds one with
`team/role-optionals.py add`, so other teams can take it up too.
