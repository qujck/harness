#!/usr/bin/env python3
"""lane-next: starts a benched developer on its lanes' next ticket, so nobody hands it out.

  team/lane-next.py NAME [--dry-run]
  team/lane-next.py --added ID [--from LANE]   (the team page, as the owner puts a ticket in a lane: tells that lane's lead)

team/agent-bench.sh runs it (with --lane) for a developer it benches, and agent-bench-due.sh benches with --lane at a
ticket's release while lanes are on; the delivery lead may run it by hand after putting work in a lane. A developer
with lanes of its own takes from them; one with none takes from a lane below its minimum, then Next, then Later
(`team/work-queue.py lane pick`, whose --help gives the order):

  - The ticket is `lane pick NAME`'s. The developer starts again under the same name with team/agent-spawn.sh
    (developer --name NAME --ticket ID), on its lane's model and effort when the lane sets them, else the spawn's own
    defaults (AGENT_MODEL_DEV), and the lead is not told.
  - Nothing to start: it stays benched and the lead is told why, once for the same reason: its lane's lead when it has
    one lane of its own, else the delivery lead.
  - A ticket waiting on the owner that the pick passed: that lane's lead is told to chase the owner, on every start that
    passes it, until the wait is cleared (`lane unwait`) or the ticket is parked (`lane hold`), which is never chased.
  - A start agent-spawn.sh refuses (the budget needs the owner's word, the cap, no such free name) leaves it benched
    and tells the lead why, with the command to run once the owner has said yes.

When the owner puts a ticket in a lane from the team page (pasted in, or dragged from another lane), the page runs
`lane-next --added ID`, and the lane's lead is told, to weigh how urgent it is against the rest of the lane.

It does nothing unless lanes are on (see work-queue.py --help). One runs at a time (a lock beside the work queue), so
two developers freed at once never get the same ticket. Every message to a lead is a notice in the review queue's
file, delivered as a prompt by the waiting-agents mod. State: ~/.local/state/<project>/lane-next.json
(AGENT_LANE_NEXT_STATE). AGENT_LANE_SPAWN names a stand-in for agent-spawn.sh (the tests' own)."""
import fcntl
import importlib.machinery
import importlib.util
import json
import os
import shlex
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.realpath(__file__))
TAG = "[lanes, not the owner]"


def load(name, path):
    spec = importlib.util.spec_from_loader(name, importlib.machinery.SourceFileLoader(name, path))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


RQ = load("review_queue", os.path.join(HERE, "review-queue.py"))
WQ = load("work_queue", os.path.join(HERE, "work-queue.py"))
SPAWN = shlex.split(os.environ.get("AGENT_LANE_SPAWN") or "") or ["bash", os.path.join(HERE, "agent-spawn.sh")]
STATE = os.path.expanduser(os.environ.get("AGENT_LANE_NEXT_STATE")
                           or os.path.join(os.path.dirname(WQ.QUEUE), "lane-next.json"))


def die(words):
    print(f"lane-next: {words}", file=sys.stderr)
    sys.exit(1)


def read_state():
    try:
        with open(STATE, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def save_state(d):
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(STATE), prefix=".lane-next.")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(d, f, indent=1, ensure_ascii=False)
    os.replace(tmp, STATE)


def holder_of(lead):
    """The agent a lane's lead names: an agent by name while it is on the roster, else the first in the role named,
    else the delivery lead, so a lane whose lead has nobody in the role still reaches someone."""
    if (lead or "")[:1].isupper():
        return lead if any(n == lead for n, _ in RQ.roster()) else RQ.holder(RQ.LEAD)
    return (RQ.holder(lead) if lead else "") or RQ.holder(RQ.LEAD)


def tell(texts):
    """Notices in the review queue's file, printed as well: each text a line for the delivery lead, or (lead, line) for
    a lane's own lead."""
    sent = []
    for t in texts:
        lead, t = t if isinstance(t, tuple) else (RQ.LEAD, t)
        to = holder_of(lead)
        print(f"{'lead' if lead == RQ.LEAD else lead}    {t}" if to else f"lead    (nobody in the {lead} role on the roster) {t}")
        if to:
            sent.append((to, t))
    if not sent:
        return
    os.makedirs(os.path.dirname(RQ.QUEUE), exist_ok=True)
    with open(RQ.QUEUE + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        q = RQ.read()
        for to, t in sent:
            q["notices"].append({"id": f"{int(time.time())}-{len(q['notices'])}-{to}-{os.getpid()}", "to": to, "text": f"{TAG} {t}",
                                 "at": int(time.time())})
        RQ.write(q, "lane-next")


def chase(q, items, name):
    """A line to the lane's lead for each ticket waiting on the owner that the pick passed: every failed start chases."""
    lead = {l["name"]: WQ.lane_lead(l) for l in q["lanes"] + WQ.fallback_lanes(q)}
    return [(lead.get(c["lane"], RQ.LEAD),
             f"{c['key']} in the {c['lane']} lane waits on the owner ({c['what']}), and {name} could not start it: chase "
             f"the owner. Once they have sorted it, clear the wait (team/work-queue.py lane unwait {c['key']}); or park "
             f"it (team/work-queue.py lane hold {c['key']} \"reason\"), and it is chased no more.") for c in items]


def added(key, src=""):
    """Tells the lane's lead that the owner put `key` in its lane, to weigh how urgent it is."""
    q = WQ.read()
    lane = WQ.lane_of(q, key)
    if lane is None:
        die(f"{key} is in no lane")
    it = next(it for it in lane["items"] if it.get("key") == key)
    lead = WQ.lane_lead(lane)
    staff = "put a developer on it now" if lead == RQ.LEAD else "tell the delivery lead now, so it puts a developer on it"
    title = f" ({it['title']})" if it.get("title") and it["title"] != key else ""
    tell([(lead, f"The owner put {key}{title} in the {lane['name']} lane{f', from {src}' if src else ''}, at the end of "
                 f"its Due. Weigh its priority and urgency against the rest of the lane: move it up if it should go sooner "
                 f"(team/work-queue.py lane reorder {key} --at N), and if it cannot wait for the next developer to come "
                 f"free, {staff}.")])
    return 0


def main(argv):
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    if argv[0] == "--added":
        if len(argv) not in (2, 4) or (len(argv) == 4 and argv[2] != "--from"):
            die("usage: lane-next.py --added ID [--from LANE]")
        return added(argv[1], argv[3] if len(argv) == 4 else "") if WQ.lanes_on() else 0
    name, dry = argv[0], argv[1:] == ["--dry-run"]
    if argv[1:] and not dry:
        die("usage: lane-next.py NAME [--dry-run]")
    why = WQ.lanes_off_why()
    if why:   # lanes off: the bench is all there is, and it is said (qujck/streak#111)
        print(f"{name} stays benched: lanes are off: {why}")
        return 0
    role = RQ.role_of(name)
    if not role:
        die(f"{name} is not an active agent on the roster")
    if role != "developer":
        print(f"{name} is the {RQ.said(role)}; lanes start developers only")
        return 0
    os.makedirs(os.path.dirname(WQ.QUEUE), exist_ok=True)
    with open(WQ.QUEUE + ".lane-next.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        q = WQ.read()
        p = WQ.pick(q, name)
        state = read_state()
        lines = chase(q, p["chase"], name)
        if p["key"] is None:
            told = state.setdefault("idle", {})
            if told.get(name) != p["why"]:
                told[name] = p["why"]
                own = [l for l in q["lanes"] if name in (l.get("agents") or [])]
                line = (f"{name} is benched with nothing to start: {p['why']}. Put a ticket in its lane "
                        f"(team/work-queue.py lane add NAME ID), then run team/lane-next.py {name}; or leave it benched.")
                # nothing to start in its one lane is that lane's lead's; several lanes or none stay the delivery lead's
                lines.append((WQ.lane_lead(own[0]), line) if len(own) == 1 else line)
            print(f"{name} stays benched: {p['why']}")
            if not dry:
                tell(lines)
                save_state(state)
            return 0
        lane = next(l for l in q["lanes"] + WQ.fallback_lanes(q) if l["name"] == p["lane"])
        how = [*(["--model", lane["model"]] if lane.get("model") else []), *(["--effort", lane["effort"]] if lane.get("effort") else [])]
        if dry:
            print(f"would start {name} on {p['key']} ({p['title']}) from {p['lane']}, {p['why']}"
                  + (f"; {' '.join(how)}" if how else ""))
            for t in lines:
                lead, t = t if isinstance(t, tuple) else (RQ.LEAD, t)
                print(f"would tell the {RQ.said(lead)}: {t}")
            return 0
        cmd = [*SPAWN, "developer", "--name", name, "--ticket", p["key"], *how, "--why", f"lane {p['lane']}: {p['why']}"]
        r = subprocess.run(cmd, capture_output=True, text=True)
        out = (r.stdout + r.stderr).strip()
        if r.returncode == 0:
            state.get("idle", {}).pop(name, None)
            print(f"started {name} on {p['key']} from {p['lane']} ({p['why']})")
        else:
            last = out.splitlines()[-1] if out else "agent-spawn.sh failed"
            ask = "--owner-ok" in out
            lines.append(f"{name} was benched and not started on {p['key']} ({p['lane']}): "
                         + (f"the budget needs the owner's word. Ask them, then run: {shlex.join(cmd)} --owner-ok \"<their words>\""
                            if ask else last))
            print(f"{name} not started on {p['key']}: {last}")
        tell(lines)
        save_state(state)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
