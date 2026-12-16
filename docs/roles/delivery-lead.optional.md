# Optional rules: delivery lead

No agent reads this file. Each rule here is one switch on the Delivery Lead tab of the team page's Roles pane (or
`team/role-optionals.py on delivery-lead ID`): switched on, it is copied into `.claude/local/delivery-lead.md`, which `delivery-lead.md` reads straight after itself.
Each rule opens with `<!-- optional: ID`, its `line:` and `-->`, and runs to the next one. An agent adds one with
`team/role-optionals.py add`, so other teams can take it up too.

<!-- optional: bench-needs-reason
line: A developer is never left on the bench without a reason
-->
## A developer is never left on the bench without a reason

A developer you bench goes straight on to its next ticket, or you say why it stays: `team/agent-bench.sh <Name>
--stay "<reason>"`. With lanes on, `agent-bench.sh` starts its lanes' next ticket by itself, with or without `--lane`;
with lanes off, it refuses a developer's bench without `--stay`: give the reason, or the ticket you start it on next.
`--stay` names any ticket its lanes had ready, left waiting, and logs the reason.

<!-- optional: lanes
line: Work is kept in lanes, and a developer starts its lane's next ticket when its ticket ends
-->
## Lanes

The work the team means to do next is in lanes, each a lane of work generally in order, kept with
`team/work-queue.py lane ...` and drawn by the team page's Lanes pane (the `lanes` component). Switched on, this rule
turns lanes on for every script and the page. Replaces: keeping Next, Later and Parked by hand. Run
`team/work-queue.py lanes-migrate` once, and today's Next and Later become the Next and Later lanes.

- **The lanes.** A lane is a named list with a priority, high, medium or low (a high lane's ticket comes before any
  medium's), developers by name, and a minimum and a maximum. The Ops lane is always there, high; Next and Later are
  the fallback lanes. Yours are the lanes' order, their staffing (`lane assign|unassign`, `--min`, `--max`), their
  priority and their holds: put a ticket where it belongs (`lane add|move|reorder`), park one with its reason (`lane
  hold ID "reason"`), mark one waiting on the owner (`lane wait-owner ID "what"`), and one that must wait for
  another (`lane after ID OTHER`). Before a ticket can be reached, check its file overlap with the work in flight. A
  ticket stays in its lane whoever holds it, shows as done there once delivered, and leaves it with `lane live ID`.
  Each lane has a lead, a role or an agent: the head of operations for Ops, and you for every other lane unless set
  (`lane edit NAME --lead ROLE`). A lane's own messages go to its lead: nothing to start in it, a ticket in it waiting
  on the owner, and the lane below its minimum. Starting and benching developers, a developer with several lanes or
  none, and anything for the reviewers stay yours, whatever the lane.
- **The hand-out.** When a developer's ticket ends, it is benched and started again under the same name on its lanes'
  next ticket, with nobody asked (`team/agent-bench.sh <Name> --lane`, which `agent-bench-due.sh` passes, and
  `team/lane-next.py`). It takes from its own lane, then a lane below its minimum, then Next, then Later; a high lane's
  ticket comes before any medium. Its model, effort and advisor are its lane's when set, else the spawn's defaults. A
  developer's ticket in no lane is not started (`agent-spawn.sh` refuses it): put it in one first. You (or, for a
  lane's own messages, that lane's lead) are woken only when it cannot start: nothing ready (fill a lane, then
  `team/lane-next.py <Name>`, or leave it benched), several of its own lanes tied (choose), the budget needs the
  owner's word (ask, then run the command it gives), or a ticket waiting on the owner was passed: chase the owner
  every time, and end it with `lane unwait ID` once they have sorted it, or park it.
