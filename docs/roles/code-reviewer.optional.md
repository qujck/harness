# Optional rules: code reviewer

No agent reads this file. Each rule here is one switch on the Code Reviewer tab of the team page's Roles pane (or
`team/role-optionals.py on code-reviewer ID`): switched on, it is copied into `.claude/local/code-reviewer.md`, which `code-reviewer.md` reads straight after itself.
Each rule opens with `<!-- optional: ID`, its `line:` and `-->`, and runs to the next one. An agent adds one with
`team/role-optionals.py add`, so other teams can take it up too.

<!-- optional: nothing-to-test
line: A change with nothing to test needs no tester, on the code reviewer's word
-->
## A change with nothing to test needs no tester, on the code reviewer's word

When a pull request's change alters no behaviour (comments, documentation, whitespace), review it without a tester's
sign-off at its head. Once you approve it, close the request clean with `--nothing-to-test`. The queue runs
`team/no-behaviour-change.py` on the pull request at that head; if it agrees, the lead on shift is told it is ready to
arm with no tester. If it does not, close it without the flag and send it for testing as usual. In doubt, leave the
flag out.
