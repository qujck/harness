#!/usr/bin/env bash
# Tests the work queue's lanes: `team/work-queue.py lane` keeps them, and `lane pick` gives a free developer its next
# ticket by the lanes' order and priority. Every input is written here; nothing live is read.
#
#   bash team/lanes.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
HOME="$T" python3 - "$HERE" "$T" <<'EOF'
import json, os, subprocess, sys, time
here, T = sys.argv[1], sys.argv[2]
Q = os.path.join(T, "q", "work-queue.json")
os.makedirs(os.path.dirname(Q))
ROOT = os.path.join(T, "root")
os.makedirs(os.path.join(ROOT, ".claude", "local"))
fails = 0


def expect(what, got, want):
    global fails
    if got == want:
        print("ok  ", what)
    else:
        print("FAIL", what, f"\n     got {got!r}, want {want!r}")
        fails += 1


def env(lanes="1"):
    e = {k: v for k, v in os.environ.items() if k not in ("AGENT_LANES", "HARNESS_ENV_FILE")}
    e.update(AGENT_WORK_QUEUE=Q, AGENT_NAME="Lead", HARNESS_ROOT=ROOT)
    if lanes is not None:
        e["AGENT_LANES"] = lanes
    return e


def wq(*args, lanes="1"):
    return subprocess.run([sys.executable, os.path.join(here, "work-queue.py"), *args], capture_output=True, text=True, env=env(lanes))


def fresh(q=None):
    json.dump({"now": [], "next": [], "later": [], "parked": [], "done": [], **(q or {})}, open(Q, "w"))


def lanes():
    return {l["name"]: l for l in json.load(open(Q))["lanes"]}


def picked(dev):
    r = wq("lane", "pick", dev, "--json")
    p = json.loads(r.stdout) if r.returncode == 0 else r.stderr
    return (p["key"], p["lane"]) if isinstance(p, dict) else p


def err(r):
    return (r.returncode, r.stderr.strip())


# --- on and off
fresh()
expect("off: a lane change is refused, naming the rule", (wq("lane", "new", "Mail", lanes=None).returncode,
       "lanes rule" in wq("lane", "new", "Mail", lanes=None).stderr), (1, True))
expect("off: lane of says nothing and passes", (wq("lane", "of", "ab-1", lanes=None).returncode, wq("lane", "of", "ab-1", lanes=None).stdout), (0, ""))
local = os.path.join(ROOT, ".claude", "local", "delivery-lead.md")
open(local, "w").write("mine\n<!-- optionals:start: ... -->\n<!-- optional: lanes -->\nthe rule\n<!-- optionals:end -->\n")
expect("the delivery lead's lanes rule switched on turns them on", wq("lane", "new", "Mail", lanes=None).returncode, 0)
open(local, "w").write("<!-- optionals:start: ... -->\n<!-- optional-off: lanes -->\n<!-- optionals:end -->\n")
expect("  switched off, they are off", wq("lane", "new", "Other", lanes=None).returncode, 1)
expect("AGENT_LANES=1 turns them on whatever the rule says", wq("lane", "new", "Other").returncode, 0)
elsewhere = os.path.join(ROOT, "elsewhere")
os.makedirs(elsewhere, exist_ok=True)
open(os.path.join(elsewhere, "delivery-lead.md"), "w").write("<!-- optionals:start: ... -->\n<!-- optional: lanes -->\nthe rule\n<!-- optionals:end -->\n")
def wq_at(*args, **more):
    return subprocess.run([sys.executable, os.path.join(here, "work-queue.py"), *args], capture_output=True, text=True, env={**env(None), **more})
expect("ROLE_LOCAL_DIR: the rule is read there, not in .claude/local", wq_at("lane", "new", "Elsewhere", ROLE_LOCAL_DIR=elsewhere).returncode, 0)
open(os.path.join(ROOT, "harness.env"), "w").write(f"ROLE_LOCAL_DIR={elsewhere}\n")
expect("  and from harness.env", wq_at("lane", "new", "Elsewhere2").returncode, 0)
os.remove(os.path.join(ROOT, "harness.env"))
expect("  unset, .claude/local again (switched off there)", wq_at("lane", "new", "Elsewhere3").returncode, 1)
r = wq_at("lane", "new", "Elsewhere3")
expect("  switched off: the refusal names the file whose rule is off", (r.returncode, f"lanes rule is not switched on in {local}" in r.stderr), (1, True))
gone = os.path.join(ROOT, "gone")
r = wq_at("lane", "new", "Gone", ROLE_LOCAL_DIR=gone)
expect("a local file that is not there is said, with the path tried, not read as the rule off (qujck/streak#111)",
       (r.returncode, f"no delivery lead's local file at {gone}/delivery-lead.md" in r.stderr, "not switched on" in r.stderr), (1, True, False))
os.rename(local, local + ".away")
r = wq_at("lane", "new", "Gone")
expect("  and with ROLE_LOCAL_DIR unset, the default tried and the setting named",
       (r.returncode, f"no delivery lead's local file at {local}" in r.stderr, "ROLE_LOCAL_DIR is not set" in r.stderr), (1, True, True))
os.rename(local + ".away", local)

# --- the lanes kept by the command
fresh()
wq("lane", "new", "Mail", "--min", "1", "--max", "1")
L = lanes()
expect("the Ops lane is always there, high, with an icon", (L["Ops"]["priority"], bool(L["Ops"]["icon"])), ("high", True))
expect("a new lane is medium unless said, with its limits", (L["Mail"]["priority"], L["Mail"]["min"], L["Mail"]["max"]), ("medium", 1, 1))
expect("  and a colour of its own; the Ops lane amber", (L["Ops"]["colour"], L["Mail"]["colour"]), ("amber", "teal"))
expect("a second lane of the same name is refused", wq("lane", "new", "mail").returncode, 1)
expect("a priority that is not high, medium or low is refused", err(wq("lane", "new", "X", "--priority", "urgent")),
       (1, "work-queue: --priority takes high, medium or low"))
expect("a minimum over the maximum is refused", wq("lane", "new", "Y", "--min", "3", "--max", "2").returncode, 1)
expect("the Ops lane cannot be dropped or renamed",
       (wq("lane", "drop", "Ops").returncode, wq("lane", "edit", "Ops", "--name", "X").returncode), (1, 1))
wq("lane", "edit", "Mail", "--icon", "mail", "--model", "opus", "--advisor", "opus", "--line", "dashed", "--colour", "rose")
expect("edit sets the advisor", lanes()["Mail"]["advisor"], "opus")
wq("lane", "edit", "Mail", "--model", "", "--advisor", "")
L = lanes()
expect("edit sets the icon, line and colour, and an empty value clears", (L["Mail"]["icon"], L["Mail"]["line"], L["Mail"]["colour"], L["Mail"]["model"], L["Mail"]["advisor"]),
       ("mail", "dashed", "rose", None, None))
expect("assign puts a developer on the lane", (wq("lane", "assign", "Mail", "Tim").returncode, lanes()["Mail"]["agents"]), (0, ["Tim"]))
expect("  and past its maximum is refused", wq("lane", "assign", "Mail", "Dick").returncode, 1)
expect("unassign of someone not on it is refused", wq("lane", "unassign", "Mail", "Dick").returncode, 1)

fresh({"next": [{"key": "ab-9", "title": "Nine", "who": "", "note": "", "url": ""}]})
wq("lane", "new", "Mail")
wq("lane", "new", "Other")
expect("add takes an id out of Next into the lane, keeping its title",
       (wq("lane", "add", "Mail", "ab-9").returncode, lanes()["Mail"]["items"][0]["title"], json.load(open(Q))["next"]), (0, "Nine", []))
expect("  one not queued is titled with its id", (wq("lane", "add", "Mail", "ab-10").returncode, lanes()["Mail"]["items"][-1]["title"]), (0, "ab-10"))
expect("an id is in one lane: a second add is refused, naming move", "lane move ab-9" in wq("lane", "add", "Other", "ab-9").stderr, True)
expect("work-queue add of a lane ticket to Next is refused", wq("add", "ab-9", "Nine", "--next").returncode, 1)
wq("lane", "add", "Mail", "ab-11", "Eleven", "--at", "1")
expect("--at puts it in its place", [i["key"] for i in lanes()["Mail"]["items"]], ["ab-11", "ab-9", "ab-10"])
wq("lane", "reorder", "ab-10", "--before", "ab-11")
expect("reorder moves it within its lane", [i["key"] for i in lanes()["Mail"]["items"]], ["ab-10", "ab-11", "ab-9"])
names = lambda: [l["name"] for l in json.load(open(Q))["lanes"]]
shown = lambda: [l["name"] for l in json.loads(wq("lane", "list", "--json").stdout)]
before = names()
expect("order puts a lane before another of its priority, as listed", (wq("lane", "order", "Other", "--before", "Mail").returncode,
       shown().index("Other") < shown().index("Mail")), (0, True))
expect("  and --after puts it back", (wq("lane", "order", "Other", "--after", "Mail").returncode, names()), (0, before))
wq("lane", "edit", "Other", "--priority", "low")
expect("  a lane of another priority is refused, saying how", "change Other's priority" in wq("lane", "order", "Other", "--before", "Mail").stderr, True)
wq("lane", "edit", "Other", "--priority", "medium")
expect("  as is no place, or two", (wq("lane", "order", "Other").returncode, wq("lane", "order", "Other", "--before", "Mail", "--after", "Mail").returncode), (1, 1))
expect("  and the order is unchanged by the refusals", names(), before)
wq("lane", "move", "ab-9", "--to", "Other")
expect("move takes it to another lane", ([i["key"] for i in lanes()["Mail"]["items"]], [i["key"] for i in lanes()["Other"]["items"]]),
       (["ab-10", "ab-11"], ["ab-9"]))
r = wq("lane", "drop", "Other")
expect("a dropped lane's open tickets go to Next", (r.returncode, "Other" in lanes(), [i["key"] for i in json.load(open(Q))["next"]]), (0, False, ["ab-9"]))
expect("hold needs a reason", wq("lane", "hold", "ab-10", "").returncode, 1)
wq("lane", "park", "ab-10", "waits for a decision")
expect("park is hold", lanes()["Mail"]["items"][0].get("hold"), "waits for a decision")
wq("lane", "unpark", "ab-10")
expect("  and unpark release", "hold" in lanes()["Mail"]["items"][0], False)
wq("lane", "remove", "ab-11")
expect("remove takes it out of its lane", [i["key"] for i in lanes()["Mail"]["items"]], ["ab-10"])

# --- start and done with lanes
fresh()
wq("lane", "new", "Mail")
expect("start of an id in no lane is refused with exit 2", wq("start", "ml-1", "--who", "Tim").returncode, 2)
r = wq("start", "ml-1", "--who", "Tim", "--lane", "Mail")
expect("  --lane puts it in that lane first", (r.returncode, [i["key"] for i in lanes()["Mail"]["items"]]), (0, ["ml-1"]))
expect("lane of names its lane", (wq("lane", "of", "ml-1").stdout.strip(), wq("lane", "of", "ml-2").returncode), ("Mail", 2))
q = json.load(open(Q))
q["now"].append({"key": "nw-1", "title": "Started before lanes", "who": "Ann"})
json.dump(q, open(Q, "w"))
expect("  a ticket in Now in no lane is placed: lane of passes, and start again (a respawn) needs no --lane",
       (wq("lane", "of", "nw-1").returncode, wq("start", "nw-1", "--who", "Ann").returncode), (0, 0))
wq("done", "ml-1", "--fix", "the fix")
expect("done marks a lane ticket delivered", bool(lanes()["Mail"]["items"][0].get("delivered")), True)
wq("start", "ml-1", "--who", "Tim")
expect("  and starting it again (more work) clears that", lanes()["Mail"]["items"][0].get("delivered"), None)
wq("done", "ml-1")
expect("live takes a delivered ticket out of its lane, kept as released",
       (wq("lane", "live", "ml-1").returncode, json.loads(wq("lane", "list", "--json").stdout)[1]["items"],
        [i["key"] for i in json.loads(wq("lane", "list", "--json").stdout)[1]["released"]]), (0, [], ["ml-1"]))
wq("lane", "add", "Mail", "ml-2")
expect("live of a ticket not delivered is refused", wq("lane", "live", "ml-2").returncode, 1)
M = next(l for l in json.loads(wq("lane", "list", "--json").stdout) if l["name"] == "Mail")
expect("  a lane's progress leaves out its released tickets", (M["done"], M["total"]), (0, 1))

fresh()
wq("lane", "new", "Mail")
for k in ("ml-1", "ml-2"):
    wq("lane", "add", "Mail", k)
wq("start", "ml-1", "--who", "Tim")
wq("stop", "ml-1")
wq("lane", "assign", "Mail", "Dick")
expect("a ticket released before it is done is still done: delivered in its lane, in Done once",
       (wq("done", "ml-1").returncode, bool(lanes()["Mail"]["items"][0].get("delivered")),
        [i["key"] for i in json.load(open(Q))["done"]]), (0, True, ["ml-1"]))
expect("  and the next developer free is not handed it", picked("Dick"), ("ml-2", "Mail"))
expect("done of an id in no list and no lane is refused still", wq("done", "zz-1").returncode, 1)

# --- the pick
fresh({"next": [{"key": "nx-1", "title": "N"}], "later": [{"key": "lt-1", "title": "L"}]})
wq("lane", "new", "Mail")
for k in ("ml-1", "ml-2", "ml-3"):
    wq("lane", "add", "Mail", k)
wq("lane", "assign", "Mail", "Tim")
expect("a free developer takes its own lane's first ticket", picked("Tim"), ("ml-1", "Mail"))
expect("one with no lane takes from Next", picked("Dick"), ("nx-1", "Next"))
wq("start", "ml-1", "--who", "Tim")
expect("  one in Now is skipped", picked("Tim"), ("ml-2", "Mail"))
wq("lane", "hold", "ml-2", "not yet")
expect("a held ticket is skipped", picked("Tim"), ("ml-3", "Mail"))
wq("lane", "release", "ml-2")
wq("lane", "after", "ml-2", "ml-1")
expect("a ticket after one not delivered is skipped", picked("Tim"), ("ml-3", "Mail"))
wq("done", "ml-1")
expect("  and is ready once that one is delivered", picked("Tim"), ("ml-2", "Mail"))
expect("after a ticket the queue does not have is refused", wq("lane", "after", "ml-3", "zz-9").returncode, 1)
q = json.load(open(Q))
q["next"].append({"key": "gone-1", "title": "G"})
json.dump(q, open(Q, "w"))
wq("lane", "after", "ml-3", "gone-1")
q = json.load(open(Q))
q["next"] = [i for i in q["next"] if i["key"] != "gone-1"]   # as a Done entry is after DONE_DAYS
json.dump(q, open(Q, "w"))
L = {l["name"]: l for l in json.loads(wq("lane", "list", "--json").stdout)}
expect("  and one after a ticket the queue no longer has is not held for ever",
       next(i["state"] for i in L["Mail"]["items"] if i["key"] == "ml-3"), "ready")
wq("lane", "after", "ml-3", "--none")
wq("lane", "wait-owner", "ml-2", "a yes on the design")
r = json.loads(wq("lane", "pick", "Tim", "--json").stdout)
expect("a ticket waiting on the owner is skipped, and reported for the lead to chase",
       (r["key"], [c["key"] for c in r["chase"]]), ("ml-3", ["ml-2"]))
wq("lane", "unwait", "ml-2")
wq("lane", "new", "Hot", "--priority", "high", "--max", "1")
wq("lane", "add", "Hot", "hi-1")
expect("a ready ticket in a high lane comes before its own medium lane", picked("Tim"), ("hi-1", "Hot"))
wq("lane", "assign", "Hot", "Kate")
expect("  unless the high lane is at its maximum", picked("Tim"), ("ml-2", "Mail"))
expect("  but its own developer still takes it", picked("Kate"), ("hi-1", "Hot"))
wq("lane", "new", "Camp", "--min", "1")
wq("lane", "add", "Camp", "ca-1")
expect("a developer with no lane takes from a lane below its minimum", picked("Dick"), ("ca-1", "Camp"))
wq("lane", "new", "Mail2")
wq("lane", "add", "Mail2", "m2-1")
wq("lane", "assign", "Mail2", "Tim")
expect("several of its own at the same priority with a ticket ready: the first in the lanes' order", picked("Tim"), ("ml-2", "Mail"))
wq("lane", "order", "Mail2", "--before", "Mail")
expect("  and the lanes' order, as the page shows it, decides which", picked("Tim"), ("m2-1", "Mail2"))
wq("lane", "order", "Mail2", "--after", "Mail")
L = {l["name"]: l for l in json.loads(wq("lane", "list", "--json").stdout)}
expect("list: before lanes-migrate, Next and Later stand in", (L["Next"].get("standin"), L["Later"]["priority"]), (True, "low"))
expect("  the high lane first, the fallbacks last", [l["name"] for l in json.loads(wq("lane", "list", "--json").stdout)][:2], ["Ops", "Hot"])
expect("  Camp is below its minimum", L["Camp"]["state"], "below its minimum")
expect("a staffed lane with a ticket ready and none started is idle, not flowing", L["Mail2"]["state"], "idle")
wq("start", "m2-1", "--who", "Tim")
expect("  and flows once one of its tickets is being worked on",
       next(l for l in json.loads(wq("lane", "list", "--json").stdout) if l["name"] == "Mail2")["state"], "flowing")
expect("the Ops lane's lead is the head of operations, every other lane's the delivery lead", (L["Ops"]["lead"], L["Mail"]["lead"]),
       ("head-of-operations", "delivery-lead"))
expect("  a lane's lead is set by role or by name, anything else refused",
       (wq("lane", "edit", "Mail", "--lead", "head-of-operations").returncode, wq("lane", "edit", "Mail", "--lead", "Bruce").returncode,
        wq("lane", "edit", "Mail", "--lead", "not a role!").returncode), (0, 0, 1))
expect("pick without a name says what to give", wq("lane", "pick").returncode, 1)
expect("the queue's own lanes' names are kept, before lanes-migrate too",
       (wq("lane", "new", "Next").returncode, wq("lane", "new", "later").returncode, wq("lane", "new", "OPS").returncode,
        wq("lane", "edit", "Camp", "--name", "Later").returncode, "Next" in [l["name"] for l in json.load(open(Q))["lanes"]]), (1, 1, 1, 1, False))
expect("off, pick still reads", wq("lane", "pick", "Kate", "--json", lanes="0").returncode, 0)

# --- lanes-migrate
fresh({"next": [{"key": "nx-1", "title": "N", "note": "kept"}], "later": [{"key": "lt-1", "title": "L"}],
       "parked": [{"key": "pk-1", "title": "P", "note": "on ice"}]})
before = open(Q).read()
r = wq("lanes-migrate", "--dry-run")
expect("lanes-migrate --dry-run says what would move and writes nothing", ("nx-1" in r.stdout, open(Q).read() == before), (True, True))
wq("lanes-migrate")
L = lanes()
expect("lanes-migrate makes the Next and Later lanes from the lists, notes kept",
       ([i["key"] for i in L["Next"]["items"]], L["Next"]["items"][0].get("note"), [i["key"] for i in L["Later"]["items"]]),
       (["nx-1", "pk-1"], "kept", ["lt-1"]))
expect("  a Parked one held in Next with its note", L["Next"]["items"][1].get("hold"), "on ice")
expect("  as fallbacks that cannot be renamed or take developers",
       (wq("lane", "edit", "Next", "--name", "X").returncode, wq("lane", "assign", "Next", "Tim").returncode), (1, 1))
expect("a second run moves nothing", wq("lanes-migrate").stdout.strip(), "nothing to move")
wq("add", "nx-2", "Two")
wq("add", "pk-2", "Parked", "--parked", "--note", "later on")
L = lanes()
expect("after lanes-migrate, add puts it in the Next lane, --parked held with its note",
       ([i["key"] for i in L["Next"]["items"]], L["Next"]["items"][-1].get("hold")), (["nx-1", "pk-1", "nx-2", "pk-2"], "later on"))
wq("move", "nx-2", "later")
wq("up", "pk-1")
wq("drop", "pk-2")
L = lanes()
expect("  and move, up and drop work on the lanes", ([i["key"] for i in L["Next"]["items"]], [i["key"] for i in L["Later"]["items"]]),
       (["pk-1", "nx-1"], ["lt-1", "nx-2"]))
wq("add", "nt-1", "Noted", "--note", "needs design first")
expect("  add keeps its note on the lane ticket", next(i.get("note") for i in lanes()["Next"]["items"] if i["key"] == "nt-1"), "needs design first")
r = wq("add", "nt-2", "Linked", "--url", "https://example.com/x")
expect("  and refuses what a lane ticket cannot keep, rather than drop it",
       (r.returncode, "--url" in r.stderr, any(i["key"] == "nt-2" for l in lanes().values() for i in l["items"])), (1, True, False))
wq("lane", "new", "Mail")
wq("start", "mv-1", "--who", "Tim", "--lane", "Mail")
r = wq("move", "mv-1", "next")
q = json.load(open(Q))
expect("  move of a lane ticket in Now puts it in the lane and takes it out of Now",
       (r.returncode, "mv-1" in [i["key"] for i in lanes()["Next"]["items"]], [i["key"] for i in q["now"]]), (0, True, []))
q["now"].append({"key": "mv-2", "title": "Old", "who": "Tim"})
json.dump(q, open(Q, "w"))
r = wq("move", "mv-2", "later")
expect("  and one in Now in no lane (started before lanes) goes into the lane, out of Now",
       (r.returncode, "mv-2" in [i["key"] for i in lanes()["Later"]["items"]], json.load(open(Q))["now"]), (0, True, []))

# --- lane-next: a benched developer started on its lanes' next ticket
RQ = os.path.join(T, "rq.json")
ROSTER = os.path.join(T, "roster.json")
json.dump({"agents": [{"name": "Lea", "role": "delivery-lead", "status": "active"}, {"name": "Otto", "role": "head-of-operations", "status": "active"},
                      {"name": "Tim", "role": "developer", "status": "active"}, {"name": "Tess", "role": "tester", "status": "active"}]}, open(ROSTER, "w"))
SPAWN = os.path.join(T, "spawn")
open(SPAWN, "w").write(f"#!/bin/sh\necho \"$*\" >> {T}/spawn.log\n[ -e {T}/spawn.refuse ] && {{ echo 'over budget: ask the owner, then --owner-ok \"<their words>\"'; exit 1; }}\nexit 0\n")
os.chmod(SPAWN, 0o755)


def ln(*args, lanes="1"):
    e = {**env(lanes), "AGENT_REVIEW_QUEUE": RQ, "ROSTER_FILE": ROSTER, "AGENT_LANE_SPAWN": SPAWN,
         "AGENT_LANE_NEXT_STATE": os.path.join(T, "ln.json")}
    return subprocess.run([sys.executable, os.path.join(here, "lane-next.py"), *args], capture_output=True, text=True, env=e, cwd=T)


def notices():
    try:
        return [(n["to"], n["text"]) for n in json.load(open(RQ))["notices"]]
    except (OSError, ValueError):
        return []


fresh()
wq("lane", "new", "Mail", "--model", "opus", "--effort", "high", "--advisor", "fable")
wq("lane", "add", "Mail", "ml-1", "the first")
wq("lane", "assign", "Mail", "Tim")
expect("off, lane-next does nothing", (ln("Tim", lanes="0").returncode, os.path.exists(os.path.join(T, "spawn.log"))), (0, False))
expect("  and says so, with the reason (qujck/streak#111)", ln("Tim", lanes="0").stdout.strip(), "Tim stays benched: lanes are off: AGENT_LANES=0 in the environment")
expect("a tester is not started from a lane", "developers only" in ln("Tess").stdout, True)
r = ln("Tim", "--dry-run")
expect("a dry run says what it would start, on the lane's model, effort and advisor, and starts nothing",
       (r.stdout.startswith("would start Tim on ml-1 (the first) from Mail"), "--model opus --effort high --advisor fable" in r.stdout, os.path.exists(os.path.join(T, "spawn.log"))), (True, True, False))
r = ln("Tim")
expect("it starts the developer on that ticket with agent-spawn.sh",
       (r.returncode, open(os.path.join(T, "spawn.log")).read().split(" --why")[0]), (0, "developer --name Tim --ticket ml-1 --model opus --effort high --advisor fable"))
wq("start", "ml-1", "--who", "Tim")
r = ln("Tim")
expect("nothing ready: it stays benched and the lead is told once", ("stays benched" in r.stdout, [t for t, _ in notices()]), (True, ["Lea"]))
ln("Tim")
expect("  not twice for the same reason", len(notices()), 1)
expect("  its notice id starts with the time, so it is not used again once old notices go",
       abs(int(json.load(open(RQ))["notices"][0]["id"].split("-")[0]) - time.time()) < 120, True)
fresh()
wq("lane", "add", "Ops", "op-1")
wq("lane", "add", "Ops", "op-2")
wq("lane", "wait-owner", "op-1", "a yes")
open(os.path.join(T, "spawn.refuse"), "w").close()
r = ln("Tim")
n = notices()
expect("a ticket waiting on the owner that is passed goes to its lane's lead (Ops: the head of operations) to chase",
       any(t == "Otto" and "op-1" in x and "chase" in x for t, x in n), True)
expect("a refused start tells the lead the command to run with the owner's words",
       any(t == "Lea" and "--owner-ok" in x and "--ticket op-2" in x for t, x in n), True)
r = ln("--added", "op-2")
expect("--added tells the lane's lead the owner put a ticket in it", any(t == "Otto" and "put op-2" in x for t, x in notices()), True)

# --- the ledger drives the lanes (AGENT_TICKET_LOOKUP_CMD)
LEDGER = os.path.join(T, "ledger.tsv")
with open(os.path.join(T, "lookup.sh"), "w") as f:
    f.write("""[ -e "$(dirname "$0")/ledger.down" ] && { echo "ledger down" >&2; exit 2; }
for a in "$@"; do
  n="${a#\\#}"
  r=$(awk -F'\\t' -v a="$a" -v n="$n" '$1 == a || $2 == n' "$(dirname "$0")/ledger.tsv" | head -1)
  if [ -n "$r" ]; then IFS=$'\\t' read -r id ref st ti <<<"$r"; printf '%s\\t%s\\t%s\\t%s\\t%s\\n' "$a" "$id" "$ref" "$st" "$ti"
  else printf '%s\\t\\t\\t\\t\\n' "$a"; fi
done
""")
with open(LEDGER, "w") as f:
    f.write("live_one\t101\topen\tThe live one, as the ledger has it\n"
            "gone_one\t102\tarchived\tLong done\n"
            "next_one\t103\topen\tReady after it\n"
            "spare_one\t104\topen\tA spare\n"
            "dead_one\t105\twont_do\tNot doing it\n")


def lwq(*args, lookup=True):
    e = env()
    if lookup:
        e["AGENT_TICKET_LOOKUP_CMD"] = "bash " + os.path.join(T, "lookup.sh")
    return subprocess.run([sys.executable, os.path.join(here, "work-queue.py"), *args], capture_output=True, text=True, env=e)


def ledger_lanes(lookup=True):
    r = lwq("lane", "list", "--json", lookup=lookup)
    return {l["name"]: l for l in json.loads(r.stdout)}, r.stderr


fresh({"later": [{"key": "gone_one", "title": "stale copy"}, {"key": "live_one", "title": "stale copy"},
                 {"key": "label-only", "title": "typed in by hand"}, {"key": "dead_one", "title": "x"}]})
ls, _ = ledger_lanes()
items = ls["Later"]["items"]
expect("a ticket the ledger has finished (archived, wont_do) is gone from its lane", [i["key"] for i in items], ["live_one", "label-only"])
expect("  each ticket shows the ledger's number and title, not the queue's copy", (items[0].get("ref"), items[0]["title"]),
       ("101", "The live one, as the ledger has it"))
expect("  a key the ledger has no row for is shown as not in the ledger", items[1]["state"], "not in the ledger")
expect("  and the lane's counts leave the finished ones out", ls["Later"]["total"], 2)
ls, _ = ledger_lanes(lookup=False)
expect("unset: the queue's own keys and titles, as before",
       ([i["key"] for i in ls["Later"]["items"]], ls["Later"]["items"][0].get("ref")), (["gone_one", "live_one", "label-only", "dead_one"], None))
fresh({"later": [{"key": "gone_one"}, {"key": "label-only"}, {"key": "live_one"}]})
r = lwq("lane", "pick", "Tim", "--json")
expect("pick passes a finished ticket and one not in the ledger", (json.loads(r.stdout)["key"], json.loads(r.stdout)["title"]),
       ("live_one", "The live one, as the ledger has it"))
open(os.path.join(T, "ledger.down"), "w").close()
ls, why = ledger_lanes()
expect("a ledger that cannot be read leaves the lanes as the queue holds them, and says so",
       ([i["key"] for i in ls["Later"]["items"]], "could not be read" in why and "ledger down" in why), (["gone_one", "label-only", "live_one"], True))
os.remove(os.path.join(T, "ledger.down"))
fresh()
wq("lane", "new", "Mail")
r = lwq("lane", "add", "Mail", "no_such_ticket")
expect("lane add refuses a ticket the ledger has not got", (r.returncode, "has no ticket no_such_ticket" in r.stderr), (1, True))
r = lwq("lane", "add", "Mail", "102")
expect("  and one it has finished", (r.returncode, "archived" in r.stderr), (1, True))
r = lwq("lane", "add", "Mail", "#103")
expect("  and takes the number, keeping the ledger's id and title", (r.returncode, r.stdout.strip(), [(i["key"], i["title"]) for i in lanes()["Mail"]["items"]]),
       (0, "#103 into Mail", [("next_one", "Ready after it")]))
r = lwq("lane", "hold", "103", "later")
expect("  the other lane commands take the number too", (r.returncode, lanes()["Mail"]["items"][0].get("hold")), (0, "later"))
r = lwq("lane", "add", "Mail", "anything_at_all", lookup=False)
expect("  unset: add takes any id, as before", r.returncode, 0)
r = wq("lane", "add", "Mail", "7695\n", "t")
expect("an id that ends in a newline is refused, and nothing is added (harness#612)",
       (r.returncode, any(i["key"].startswith("7695") for i in lanes()["Mail"]["items"])), (1, False))

# --- a ticket the ledger has finished leaves Now, whoever archived it (harness#612)
fresh({"now": [{"key": "gone_one", "title": "gone_one", "who": "Dev"}, {"key": "live_one", "title": "live_one", "who": "Ann"},
               {"key": "dead_one", "title": "dead_one", "who": ""}]})
r = lwq("list")
q = json.load(open(Q))
expect("list moves every ticket the ledger has finished out of Now, one unassigned (benched) too",
       ([i["key"] for i in q["now"]], sorted(i["key"] for i in q["done"])), (["live_one"], ["dead_one", "gone_one"]))
gone = next(i for i in q["done"] if i["key"] == "gone_one")
expect("  into Done with the ledger's title, when it was done, and who had it",
       (gone["title"], isinstance(gone.get("done"), int), gone["who"]), ("Long done", True, "Dev"))
expect("  and says which on stderr", "gone_one" in r.stderr and "dead_one" in r.stderr, True)
at = os.stat(Q).st_mtime_ns
r = lwq("settle")
expect("settle with nothing finished in Now writes nothing", (r.returncode, os.stat(Q).st_mtime_ns), (0, at))
fresh({"now": [{"key": "gone_one", "title": "gone_one", "who": "Dev"}], "later": [{"key": "gone_one"}, {"key": "live_one"}]})
ls, _ = ledger_lanes()
expect("lane list settles too, so its lane shows the ticket done, not doing",
       ([i["key"] for i in json.load(open(Q))["now"]], [i["key"] for i in json.load(open(Q))["done"]]), ([], ["gone_one"]))
fresh({"now": [{"key": "gone_one", "title": "gone_one", "who": "Dev"}]})
r = lwq("settle")
expect("settle, as the page runs it, does the same", [i["key"] for i in json.load(open(Q))["done"]], ["gone_one"])
fresh({"now": [{"key": "gone_one", "title": "gone_one", "who": "Dev"}]})
open(os.path.join(T, "ledger.down"), "w").close()
lwq("list")
expect("a ledger that cannot be read leaves Now as it is", [i["key"] for i in json.load(open(Q))["now"]], ["gone_one"])
os.remove(os.path.join(T, "ledger.down"))
lwq("list", lookup=False)
expect("  and so does an unset lookup", [i["key"] for i in json.load(open(Q))["now"]], ["gone_one"])

# --- one stood down leaves Now, by whichever road (8100 on 12-23: selected in the ledger, nobody on it, still Doing)
with open(LEDGER, "a") as f:
    f.write("idle_one\t106\tselected\tStood down\n")
fresh({"now": [{"key": "idle_one", "title": "idle_one", "who": ""}, {"key": "live_one", "title": "live_one", "who": ""}], "later": [{"key": "idle_one"}, {"key": "live_one"}]})
ls, why = ledger_lanes()
expect("a ticket nobody is on, that the ledger has not started, leaves Now and is ready in its lane; a started one stays",
       ([i["key"] for i in json.load(open(Q))["now"]], json.load(open(Q))["done"], [i["state"] for i in ls["Later"]["items"]], "idle_one" in why),
       (["live_one"], [], ["ready", "doing"], True))
fresh({"now": [{"key": "idle_one", "title": "idle_one", "who": "Mike"}]})
lwq("settle")
expect("  one with a name on it stays, claimed or not", [i["key"] for i in json.load(open(Q))["now"]], ["idle_one"])
fresh({"now": [{"key": "idle_one", "title": "idle_one", "who": ""}]})
open(os.path.join(T, "ledger.down"), "w").close(); lwq("settle"); os.remove(os.path.join(T, "ledger.down"))
expect("  and a ledger that cannot be read moves nothing", [i["key"] for i in json.load(open(Q))["now"]], ["idle_one"])

wq("lane", "new", "Undo", "--list"); [wq("lane", "add", "Undo", k, "t") for k in ("UN-1", "UN-2", "UN-3")]; wq("lane", "hold", "UN-2", "why")
undo = lanes()["Undo"]["items"]; wq("lane", "remove", "UN-2")
expect("restore puts one taken out back where it was, as it was", ([i["key"] for i in lanes()["Undo"]["items"]], wq("lane", "restore", "UN-2").returncode, lanes()["Undo"]["items"]), (["UN-1", "UN-3"], 0, undo))
expect("  once, and only one that was taken out", (wq("lane", "restore", "UN-2").returncode, wq("lane", "restore", "UN-9").returncode), (1, 1))
[wq("lane", "remove", k) for k in ("UN-1", "UN-2", "UN-3")]; wq("lane", "drop", "Undo")
sys.exit(1 if fails else 0)
EOF
rc=$?
[ "$rc" -eq 0 ] && echo "all passed" || echo "FAILED"
exit "$rc"
