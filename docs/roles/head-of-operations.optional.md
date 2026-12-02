# Optional rules: head of operations

No agent reads this file. Each rule here is one switch on the Head of Operations tab of the team page's Roles pane (or
`team/role-optionals.py on head-of-operations ID`): switched on, it is copied into `.claude/local/head-of-operations.md`, which `head-of-operations.md` reads straight after itself.
Each rule opens with `<!-- optional: ID`, its `line:` and `-->`, and runs to the next one. An agent adds one with
`team/role-optionals.py add`, so other teams can take it up too.
