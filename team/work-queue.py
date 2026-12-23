#!/usr/bin/env python3
"""The work queue's Now, Next and Later: the work the team means to start, soonest first, each list in order;
Parked: work set aside, not planned for now; and Done: work delivered, each stamped with when, kept DONE_DAYS days.
Work stays in Now while it is worked and moves to Done when it is delivered. The delivery lead keeps it with this
command and the page's Work queue pane draws it, on two tabs: Doing (Now to Parked) and Done. Nothing fills it from
the ledger: it holds what the lead has put in it.

  team/work-queue.py add ID "title" [--now | --next | --later | --parked | --done] [--who NAME] [--note "words"] [--url URL] [--fix "words"]   (Next unless said)
  team/work-queue.py edit ID [--title "title"] [--who NAME] [--note "words"] [--url URL] [--fix "words"]   (an empty value clears it)
  team/work-queue.py move ID now|next|later|parked|done                                    (to the end of that list)
  team/work-queue.py done ID [--fix "words"] [--note "words"]                 (delivered: to Done, stamped with when; --fix says in a
                                                                             few words what the fix did, drawn under the title)
  team/work-queue.py up ID | down ID                                                       (one place, in its list)
  team/work-queue.py drop ID                                                                (no longer planned)
  team/work-queue.py list
  team/work-queue.py settle                                                                 (every ticket the ledger has finished out of Now
                                                                             and into Done: list, lane list and pick do it too)

The scripts a ticket passes through keep Now and who with these, so the lead keeps Next, Later, their order, Parked
and Done. Each prints one line, and the scripts that call them warn and carry on if they fail:

  team/work-queue.py start ID --who NAME [--title "title"] [--lane NAME]
                                                             (agent-spawn.sh, for a developer's ticket: to Now with
                                                             NAME, from wherever it is; one only in Done goes back to
                                                             Now and keeps its Done entry; one not queued is added)
  team/work-queue.py reopen ID                               (review-queue.py add: one only in Done back to Now, as
                                                             start does, keeping who; anything else is left alone)
  team/work-queue.py unwho NAME                              (agent-bench.sh: NAME taken off every Now item it holds)
  team/work-queue.py stop ID [--who NAME]                    (team/work-marker-hook.sh, on a release or a park: out of
                                                             Now, so its lane shows it ready again; with --who, only
                                                             while NAME, or nobody, holds it there)

With lanes on, a developer's ticket is in a lane before it starts: start refuses one in none (exit 2) unless --lane
NAME puts it in that lane first. Once lanes-migrate has run, Next, Later and Parked are lanes, and the commands above
for them do the lane command that does the same: add (--next, the default, or --later) into the Next or Later lane,
--parked into Next and held with its note; move ID next|later to that lane, move ID parked held where it is; up, down
and drop of a lane's ticket its reorder and remove.

LANES are the work the team means to do next, each a named, ordered list of tickets with the developers on it. A
developer whose ticket is done takes the next ticket its lanes give it (`lane pick`, which team/lane-next.py acts on),
so nobody hands it out. Only the lane command and the team page's Lanes pane (team/components/lanes) change them:

  team/work-queue.py lane list [--json]
  team/work-queue.py lane of ID                        (the lane ID is in; exit 2 when it is in none and not in Now. In Now
                                                       with no lane, or lanes off: nothing, exit 0. agent-spawn.sh asks
                                                       it before a developer's ticket starts)
  team/work-queue.py lane new NAME [--icon ICON] [--priority high|medium|low] [--min N] [--max N] [--model M] [--effort E]
                       [--advisor A]
  team/work-queue.py lane edit NAME [--name NEW] [--icon ICON] [--priority P] [--min N] [--max N] [--model M] [--effort E]
                       [--advisor A] [--lead ROLE|NAME] [--colour C] [--line L]   (an empty --min, --max, --model,
                                                       --effort, --advisor or --lead clears it; --colour none, or empty,
                                                       clears its colour; --line is solid, dashed, dotted or double, how
                                                       its colour is drawn)
  team/work-queue.py lane drop NAME                    (its open tickets go to the end of Next; Ops, Next and Later stay)
  team/work-queue.py lane assign NAME DEV | unassign NAME DEV   (a developer, by name, on or off the lane)
  team/work-queue.py lane add NAME ID ["title"] [--at N] [--note N]  (into the lane's order, at the end unless --at says; 1 is first)
  team/work-queue.py lane move ID --to NAME [--at N | --before K | --after K]   (to another lane; at the end unless said)
  team/work-queue.py lane reorder ID --at N | --before K | --after K            (its place within its lane)
  team/work-queue.py lane order NAME --before L | --after L   (the lane's place among the lanes of its priority: the
                                                       order the page shows and a free developer takes them in; Next
                                                       and Later keep theirs)
  team/work-queue.py lane remove ID                    (out of its lane)
  team/work-queue.py lane restore ID                   (one taken out put back where it was, with all that was said of it;
                                                       the last 20 taken out are kept)
  team/work-queue.py lane hold ID "reason" | release ID        (held, which is parked: skipped until released, never
                                                       chased; park and unpark say the same)
  team/work-queue.py lane wait-owner ID "what" | unwait ID     (waiting on the owner: skipped, and the developer who
                                                       reaches it says so, for the lane's lead to chase the owner)
  team/work-queue.py lane after ID OTHER | after ID --none     (skipped until OTHER is delivered)
  team/work-queue.py lane live ID                      (a delivered ticket is live: out of its lane, kept as released)
  team/work-queue.py lane pick DEV [--json]            (what DEV, free, would start next and why; changes nothing)
  team/work-queue.py lanes-migrate [--dry-run]         (today's Next and Later become the Next and Later lanes, and each
                                                       Parked item a hold in its lane, else in Next)

A lane is {"name", "icon" (a name from the team page's icon set), "colour" (one of amber, teal, violet, rose, blue,
green, orange or slate, or "none" once cleared: a lane without one is given one at the next change, amber for a high
lane and otherwise the first of the rest no lane has), "line" (dashed, dotted or double; absent is solid), "priority":
"high" | "medium" | "low", "agents": [names], "min", "max", "model", "effort", "advisor" (each null unless set), "lead",
"fallback": "next" | "later" | null, "items": [{"id" as "key", "title", and only when set: "note", "hold", "after",
"wait", "delivered", "released"}]}, in the file's "lanes". A ticket is in one lane at most, and stays in it while it
is worked and once it is delivered ("delivered" is when it went to Done), so a lane's progress is counted from its own
items, until `lane live` takes it out ("released", kept in the file). The Ops lane, high, is always there; until
lanes-migrate has run, Next and Later stand in as the two fallback lanes. Each lane has a lead (`lane edit NAME --lead
ROLE|NAME`): a role as its document is named, or an agent by name: head-of-operations for the Ops lane and
delivery-lead for every other lane unless set. A lane's own messages (nothing to start in it, a ticket in it waiting on
the owner, the lane below its minimum) go to its lead; starting and benching developers stay the delivery lead's.

A free developer's next ticket, from the first of these that has one ready ("high trumps any medium"):
  1. for each priority, high, then medium, then low: its own lane (several of its own with one ready at the same
     priority: the first in the lanes' order, as the page shows them), then a lane below its minimum and not at its
     maximum, then, for high only, any lane not at its maximum;
  2. the Next lane, then the Later lane;
  3. none: it stays benched and tells the lead.
A ticket is ready when it is the first in its lane's order that is not in Now or Done, not held, not after a ticket not
yet delivered and not waiting on the owner. A lane is at its maximum when its developers, and those working its
tickets, other than the one picking, number its maximum; below its minimum likewise.

Lanes are on while the delivery lead's optional rule `lanes` is switched on (its `<!-- optional: lanes -->` line
between the optionals lines of .claude/local/delivery-lead.md, which the Roles pane writes), or with AGENT_LANES=1 in
the environment (AGENT_LANES=0 turns them off whatever the rule says). Off, `lane list`, `lane of` and `lane pick`
still read, and every other lane command and lanes-migrate refuse.

THE LEDGER drives the lanes while AGENT_TICKET_LOOKUP_CMD is set (the environment, else HARNESS_ENV_FILE, else
harness.env): a command run under bash with ids as its arguments, printing one line per id, in order,
ID<tab>LEDGER ID<tab>NUMBER<tab>STATUS<tab>TITLE (the ledger id empty for no such ticket), exit 2 when it cannot tell.
Read live on every list and pick: each ticket shows its number and the ledger's title; one whose status is in
AGENT_TICKET_FINISHED (default archived,wont_do), unless the lane delivered it, is gone from its lane and never picked;
one with no row is "not in the ledger" and never picked. `lane add` refuses a ticket the ledger has not got, or has
finished, and takes its number (lane add Next 7693); the lane commands take the number too. A ledger that cannot be read
leaves the lanes as the queue holds them, and says so on stderr. Unset: the queue's own keys and titles, as before.
Now is read the same way: a ticket in Now whose status is finished moves into Done on the next list, lane list, pick or
settle, whoever archived it, and the page runs settle as it draws the Work queue pane (harness#612). One nobody is on,
whose status is in AGENT_TICKET_UNSTARTED (default not_started,selected), was stood down: it leaves Now as `stop` does.

ID is the work's id, as the ledger names it (a ticket's slug, or a key such as ABC-123). The queue is
$AGENT_WORK_QUEUE (the environment, else HARNESS_ENV_FILE, else harness.env, as the page reads it), else
~/.local/state/<project>/work-queue.json:
  {"now": [item, ...], "next": [item, ...], "later": [item, ...], "parked": [item, ...], "done": [item, ...],
   "at": epoch seconds of the last change, "by": who made it}
where an item is {"key": ID, "title": "...", "who": "Name" or "", "note": "..." or "", "url": an http(s) link or ""},
and "lanes" is the lanes above,
the title and note in Markdown (`code`, **bold**, web addresses; the page draws them so), and one in Done also has
"done": epoch seconds of when it got there; one in Now has "since", when it went there. Work back in Now after more
work keeps its Done entry, so the id is in both.
A change is made under a lock and written whole, so two agents changing it at once both land. Who made it is
AGENT_NAME, else the name of the Claude session running the command, else the user."""
import fcntl
import glob
import getpass
import json
import os
import re
import subprocess
import sys
import tempfile
import time

HOME = os.path.expanduser("~")
ROOT = os.environ.get("HARNESS_ROOT") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def setting(name):
    """A setting as the page has it: the environment, else HARNESS_ENV_FILE, else the project's harness.env (the files
    team/agents-web.sh exports before the page starts), so a change made from a shell without them lands in the file
    the Work queue pane reads."""
    if os.environ.get(name):
        return os.environ[name]
    for path in (os.environ.get("HARNESS_ENV_FILE"), os.path.join(ROOT, "harness.env")):
        try:
            for line in open(path) if path else ():
                m = re.match(r"\s*(?:export\s+)?" + name + r"=(.*)$", line)
                if m and m.group(1).strip().strip("\"'"):
                    return m.group(1).strip().strip("\"'")
        except OSError:
            pass
    return None


PROJECT = setting("HARNESS_PROJECT") or os.path.basename(ROOT)
QUEUE = os.path.expanduser(setting("AGENT_WORK_QUEUE") or os.path.join(HOME, ".local/state", PROJECT, "work-queue.json"))
KEY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.#/-]{0,254}\Z")
LOOKUP = setting("AGENT_TICKET_LOOKUP_CMD")
FINISHED = {s.strip() for s in (setting("AGENT_TICKET_FINISHED") or "archived,wont_do").split(",") if s.strip()}
UNSTARTED = {s.strip() for s in (setting("AGENT_TICKET_UNSTARTED") or "not_started,selected").split(",") if s.strip()}
_ledger = {}
_unread = []


def ledger(keys):
    """What the ledger says of each key, read live: {key: {"id", "ref", "status", "title"}}, {} for a key with no row.
    None while AGENT_TICKET_LOOKUP_CMD is unset, False when the ledger cannot be read (said once, on stderr). The command
    runs under bash with the keys as its arguments and HARNESS_ROOT set, printing one line per key, in order:
    KEY<tab>ID<tab>NUMBER<tab>STATUS<tab>TITLE, the ID empty when there is no such ticket; exit 2 when it cannot tell.
    Read once per run, for every key asked."""
    if not LOOKUP:
        return None
    if _unread:
        return False
    want = [k for k in dict.fromkeys(keys) if k and k not in _ledger]
    if want:
        why = None
        try:
            r = subprocess.run(["bash", "-c", LOOKUP + ' "$@"', "ticket-lookup", *want], capture_output=True, text=True,
                               timeout=20, env={**os.environ, "HARNESS_ROOT": ROOT})
            rows = [line.split("\t", 4) for line in r.stdout.splitlines() if line]
            if r.returncode not in (0, 1):
                why = (r.stderr.strip().splitlines() or [f"exit {r.returncode}"])[-1]
            elif len(rows) != len(want) or any(len(c) < 5 or c[0] != k for c, k in zip(rows, want)):
                why = "its answer did not match the keys asked"
        except (OSError, subprocess.TimeoutExpired) as e:
            why = str(e)
        if why:
            _unread.append(why)
            print(f"work-queue: the ledger could not be read, so the lanes are as the queue holds them: {why}", file=sys.stderr)
            return False
        for c in rows:
            _ledger[c[0]] = {"id": c[1], "ref": c[2], "status": c[3], "title": c[4]} if c[1] else {}
    return _ledger


def row(key):
    """The ledger's row for one key (as ledger()); None when the ledger is not asked or cannot tell."""
    got = ledger([key])
    return got.get(key) if got else None


LISTS = ("now", "next", "later", "parked", "done")
DONE_DAYS = 14


def die(words, code=1):
    print(f"work-queue: {words}", file=sys.stderr)
    sys.exit(code)


def lanes_off_why():
    """Why lanes are off, or "" while they are on: AGENT_LANES from the environment, else the delivery lead's optional
    rule `lanes` switched on in .claude/local/delivery-lead.md (between the optionals lines the Roles pane writes), read
    on each call. A local file that is not there says so and names the path tried: an agent whose shell has no
    ROLE_LOCAL_DIR reads the default <root>/.claude/local, which a project keeping its local files elsewhere has not got,
    and that is not the same as the rule being off (qujck/streak#111)."""
    v = os.environ.get("AGENT_LANES")
    if v is not None:
        return "" if v == "1" else f"AGENT_LANES={v} in the environment"
    own = setting("ROLE_LOCAL_DIR")
    path = os.path.join(os.path.expanduser(own or os.path.join(ROOT, ".claude", "local")), "delivery-lead.md")
    inside = False
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                if line.startswith("<!-- optionals:start"):
                    inside = True
                elif line.strip() == "<!-- optionals:end -->":
                    inside = False
                elif inside and line.rstrip("\n") == "<!-- optional: lanes -->":
                    return ""
    except OSError:
        return (f"no delivery lead's local file at {path}"
                + ("" if own else "; ROLE_LOCAL_DIR is not set (the environment or harness.env), so that default was tried"))
    return f"the delivery lead's lanes rule is not switched on in {path}"


def lanes_on():
    return not lanes_off_why()


def lanes_off():
    """The refusal a lanes-only verb gives while lanes are off, with the reason."""
    return f"lanes are off: {lanes_off_why()} (the delivery lead's lanes rule, on the team page's Roles pane, turns them on)"


def no_lane(key):
    """A ticket in no lane is not started: exit 2, saying who places it."""
    die(f"{key} is in no lane, and a ticket is in a lane before it starts. The delivery lead puts it in one "
        f"(work-queue.py lane add LANE {key}), or the owner from the Lanes pane", 2)


def read():
    try:
        with open(QUEUE, encoding="utf-8") as f:
            q = json.load(f)
    except FileNotFoundError:
        return {**{name: [] for name in LISTS}, "lanes": with_ops([])}
    except ValueError:
        die(f"{QUEUE} is not JSON; fix or remove it")
    if not isinstance(q, dict) or not all(isinstance(q.get(k, []), list) for k in LISTS):
        die(f"{QUEUE} is not a work queue; fix or remove it")
    if not isinstance(q.get("lanes", []), list):
        die(f"{QUEUE} has lanes that are not a list; fix or remove it")
    return {**q, **{name: q.get(name, []) for name in LISTS}, "lanes": with_ops(q.get("lanes") or [])}


def session_name():
    """The name of the Claude session this runs in: its ~/.claude/sessions/<pid>.json with this CLAUDE_CODE_SESSION_ID."""
    sid = os.environ.get("CLAUDE_CODE_SESSION_ID")
    if sid:
        for f in glob.glob(os.path.join(os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(HOME, ".claude"), "sessions", "*.json")):
            try:
                with open(f) as fh:
                    s = json.load(fh)
            except (OSError, ValueError):
                continue
            if isinstance(s, dict) and s.get("sessionId") == sid and isinstance(s.get("name"), str):
                return s["name"]
    return ""


COLOURS = ("amber", "teal", "violet", "rose", "blue", "green", "orange", "slate")
LINES = ("solid", "dashed", "dotted", "double")   # how a lane's colour is drawn; solid unless set


def fill_colours(lanes):
    """A colour for each lane without one, in order: amber for a high lane, else the first of the rest no lane has (the
    least used once all are taken). A colour once given stays, so adding or removing a lane moves no other's."""
    for l in lanes:
        if l.get("colour") and l["colour"] not in (*COLOURS, "none"):
            del l["colour"]
    used = [l.get("colour") for l in lanes if l.get("colour")]
    for l in lanes:
        if l.get("colour"):
            continue
        rest = COLOURS[1:]
        l["colour"] = "amber" if l.get("priority") == "high" else min(rest, key=lambda c: (used.count(c), rest.index(c)))
        used.append(l["colour"])
    return lanes


def write(q):
    now = int(time.time())
    fill_colours(q.get("lanes") or [])
    q.update(at=now, by=os.environ.get("AGENT_NAME") or session_name() or getpass.getuser(),
             done=[i for i in q["done"] if not isinstance(i.get("done"), int) or now - i["done"] < DONE_DAYS * 86400])
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(QUEUE), prefix=".work-queue.")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(q, f, indent=1, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, QUEUE)


def find(q, key):
    for name in LISTS:
        for i, item in enumerate(q[name]):
            if item.get("key") == key:
                return name, i
    die(f"{key} is not in the queue")


def stamped(item, to):
    """The item as it goes into list `to`: Done stamps when it got there, Now when it went there ("since"); any other
    list takes the stamps off."""
    item = {k: v for k, v in item.items() if k not in ("done", "since")}
    return {**item, "done": int(time.time())} if to == "done" else {**item, "since": int(time.time())} if to == "now" else item


def options(args, allowed):
    """--name value pairs (and a bare list: --now, --next, --later, --parked, --done), checked against what the command
    takes."""
    out, i = {}, 0
    while i < len(args):
        a = args[i]
        if a[2:] in LISTS and a.startswith("--") and "list" in allowed:
            out["list"] = a[2:]
            i += 1
        elif a.startswith("--") and a[2:] in allowed and i + 1 < len(args):
            out[a[2:]] = args[i + 1].strip()
            i += 2
        else:
            die(f"unexpected {a!r}")
    return out


def into_done(q, item):
    """The item into Done, stamped now. Its Done entry from earlier the same day gives way to it, lending its fix line
    if the new one has none; earlier days' stay, so a ticket reopened and finished again shows on each day."""
    for it in lane_items(q, item.get("key")):
        it["delivered"] = int(time.time())
    item, today = stamped(item, "done"), time.strftime("%Y-%m-%d")
    same = [i for i in q["done"] if i.get("key") == item.get("key") and isinstance(i.get("done"), int)
            and time.strftime("%Y-%m-%d", time.localtime(i["done"])) == today]
    fix = item.get("fix") or next((i["fix"] for i in same if i.get("fix")), "")
    q["done"] = [i for i in q["done"] if not any(i is x for x in same)]
    q["done"].append({**item, **({"fix": fix} if fix else {})})


def settle(q):
    """Every ticket in Now that the ledger has finished (a status in AGENT_TICKET_FINISHED) moved into Done, with the
    ledger's title, whoever archived it and however: from the project office, inside a script or another verb, or after
    its developer was benched (harness#612); and every one nobody is on that the ledger says is not started (a status in
    AGENT_TICKET_UNSTARTED) taken out of Now, ready again in its lane: a claim given up by a road the hook does not see.
    One with a name on it stays, as work begun by hand without a claim. Returns the keys finished and those stood down;
    none while the ledger is not asked or cannot be read. team/work-marker-hook.sh's `done` and `stop` on an agent's own
    commands are the fallback for a queue nothing lists."""
    rows = ledger([i.get("key") for i in q["now"]])
    if not rows:
        return [], []
    status = lambda i: (rows.get(i.get("key")) or {}).get("status")
    moved, idle = [], [i["key"] for i in q["now"] if not i.get("who") and status(i) in UNSTARTED]
    q["now"] = [i for i in q["now"] if i.get("key") not in idle]
    for it in [i for i in q["now"] if status(i) in FINISHED]:
        q["now"] = [i for i in q["now"] if i is not it]
        into_done(q, {**it, "title": rows[it["key"]]["title"] or it.get("title", "")})
        moved.append(it["key"])
    return moved, idle


def settled():
    """The queue, read under the lock with every finished or stood-down ticket out of Now (settle), and written only when
    one moved."""
    if not LOOKUP:
        return read()
    os.makedirs(os.path.dirname(QUEUE), exist_ok=True)
    with open(QUEUE + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        q = read()
        moved, idle = settle(q)
        if moved or idle:
            write(q)
        if idle:
            print(f"work-queue: nobody is on {', '.join(idle)} and the ledger has not started it, so out of Now", file=sys.stderr)
        if moved:
            print(f"work-queue: the ledger has finished {', '.join(moved)}, so out of Now and into Done", file=sys.stderr)
        return q


def where(q, key):
    """The lists holding the id, in order."""
    return [name for name in LISTS if any(i.get("key") == key for i in q[name])]


def to_now(q, key, who=None, title=None):
    """The id to Now, held by `who` (None keeps who it had), stamped `since`: moved from Next, Later or Parked, copied
    back from Done keeping the Done entry, or added. Returns what happened, in words."""
    lists = where(q, key)
    for it in lane_items(q, key):
        for k in ("delivered", "released"):
            it.pop(k, None)
    if "now" in lists:
        if who is not None:
            next(i for i in q["now"] if i.get("key") == key)["who"] = who
        return "already in Now"
    for name in ("next", "later", "parked"):
        if name in lists:
            i = next(n for n, it in enumerate(q[name]) if it.get("key") == key)
            q["now"].append(stamped({**q[name].pop(i), **({"who": who} if who is not None else {})}, "now"))
            return f"moved from {name.capitalize()} to Now"
    if "done" in lists:
        last = max((i for i in q["done"] if i.get("key") == key), key=lambda i: i.get("done") or 0)
        q["now"].append(stamped({**{k: v for k, v in last.items() if k != "fix"}, **({"who": who} if who is not None else {})}, "now"))
        return "back in Now (its Done entry kept)"
    q["now"].append(stamped({"key": key, "title": title or key, "who": who or "", "note": "", "url": ""}, "now"))
    return "added to Now"


def scripted(cmd, args):
    """start, reopen, unwho and stop: the commands the scripts run. Returns the line to print, or None for nothing changed."""
    os.makedirs(os.path.dirname(QUEUE), exist_ok=True)
    with open(QUEUE + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        q = read()
        if cmd == "unwho":
            if len(args) != 1 or not args[0].strip():
                die("unwho needs a name: work-queue.py unwho NAME")
            held = [i for i in q["now"] if i.get("who") == args[0]]
            for i in held:
                i["who"] = ""
            line = f"{args[0]} taken off {', '.join(i['key'] for i in held)} in Now" if held else None
        else:
            if not args or not KEY.match(args[0]):
                die(f"{cmd} needs the work's id, as the ledger names it")
            key = args[0]
            if cmd == "start":
                o = options(args[1:], ("who", "title", "lane"))
                if not o.get("who"):
                    die("start needs --who NAME")
                if lanes_on() and not laned(q, key) and (o.get("lane") or not in_now(q, key)):   # in Now: already started
                    if not o.get("lane"):
                        no_lane(key)
                    lane_change(q, "add", [o["lane"], key, *([o["title"]] if o.get("title") else [])])
                line = f"{key}: {to_now(q, key, o['who'], o.get('title'))}, {o['who']}'s"
            elif cmd == "stop":
                o = options(args[1:], ("who",))
                mine = [i for i in q["now"] if i.get("key") == key and (not o.get("who") or i.get("who") in ("", o["who"]))]
                q["now"] = [i for i in q["now"] if not any(i is m for m in mine)]
                line = f"{key}: out of Now" if mine else None
            else:
                line = f"{key}: {to_now(q, key)}" if where(q, key) == ["done"] else None
        if line:
            write(q)
        return line


PRIORITIES = ("high", "medium", "low")
OPS = "Ops"   # the operations lane: always there, high, led by the head of operations
RESERVED = ("ops", "next", "later")   # the queue's own lanes' names: Next and Later stand in before lanes-migrate makes them
ICON = re.compile(r"^[a-z][a-z0-9-]*$")
LEAD_ROLE = re.compile(r"^[a-z][a-z-]*[a-z]$")
LEAD_NAME = re.compile(r"^[A-Z][A-Za-z0-9_-]*$")   # an agent, as the roster names it


def lane_lead(l):
    """Whom a lane's own messages go to: its lead, a role as its document is named or an agent's name, else
    head-of-operations for the Ops lane and delivery-lead for every other lane."""
    return l.get("lead") or ("head-of-operations" if l.get("name") == OPS else "delivery-lead")


def new_lane(name, **kw):
    return {"name": name, "icon": kw.get("icon"), "priority": kw.get("priority") or "medium", "agents": [], "min": None,
            "max": None, "model": None, "effort": None, "advisor": None, "fallback": kw.get("fallback"), "items": []}


def with_ops(lanes):
    """The lanes, with the Ops lane (high, always there) added when the file has none."""
    lanes = [l for l in lanes if isinstance(l, dict) and isinstance(l.get("name"), str)]
    if not any(l["name"] == OPS for l in lanes):
        lanes.insert(0, {**new_lane(OPS, icon="star", priority="high"), "fixed": True})
    return lanes


def lane_items(q, key):
    return [it for l in q.get("lanes") or [] for it in l.get("items") or [] if it.get("key") == key]


def lane_of(q, key):
    return next((l for l in q.get("lanes") or [] if any(it.get("key") == key for it in l.get("items") or [])), None)


def laned(q, key):
    """The lane a ticket is in, counting Next and Later as they stand in from their lists before lanes-migrate; else None."""
    return lane_of(q, key) or next((l for l in fallback_lanes(q) if l.get("standin")
                                    and any(it.get("key") == key for it in l["items"])), None)


def lane_named(q, name):
    l = next((l for l in q["lanes"] if l["name"].lower() == name.lower()), None)
    if l is None:
        die(f"no lane {name!r}; the lanes are {', '.join(x['name'] for x in q['lanes'])} (work-queue.py lane new NAME makes one)")
    return l


def fallback_lanes(q):
    """The Next and Later lanes: the lanes so marked, else, before lanes-migrate, today's Next and Later lists standing
    in for them (read only)."""
    out, laned_ = [], {it.get("key") for l in q["lanes"] for it in l.get("items") or []}   # a ticket is in one lane only
    for fb, prio in (("next", "medium"), ("later", "low")):
        l = next((l for l in q["lanes"] if l.get("fallback") == fb), None)
        out.append(l or {**new_lane(fb.capitalize(), priority=prio, fallback=fb), "standin": True,
                         "items": [{"key": i.get("key"), "title": i.get("title", "")} for i in q[fb] if i.get("key") not in laned_]})
    return out


def delivered(q, key):
    return any(it.get("delivered") for it in lane_items(q, key)) or (
        any(i.get("key") == key for i in q["done"]) and not any(i.get("key") == key for i in q["now"]))


def known(q, key):
    """Whether the queue still has the id: in a list (Done for DONE_DAYS days) or a lane (released ones kept)."""
    return bool(where(q, key) or lane_items(q, key))


def in_now(q, key):
    return any(i.get("key") == key for i in q["now"])


def ticket_state(q, it):
    """Why a lane ticket can or cannot start: "ready", or the reason it is skipped."""
    key = it.get("key")
    if delivered(q, key):
        return "done"
    if in_now(q, key):
        return "doing"
    r = row(key)
    if r == {}:
        return "not in the ledger"
    if r and r["status"] in FINISHED:
        return "finished"
    if it.get("hold"):
        return f"held: {it['hold']}"
    if it.get("after") and not delivered(q, it["after"]) and known(q, it["after"]):   # one the queue no longer has was delivered
        return f"after {it['after']}"
    if it.get("wait"):
        return f"waiting on the owner: {it['wait']}"
    return "ready"


def ticket_facts(q, it):
    """What the lanes' list shows of a ticket beside its marks: its state, and from Now who has it and since when, from
    Done its fix line and when it was delivered."""
    key, out = it.get("key"), {"state": ticket_state(q, it)}
    now = next((i for i in q["now"] if i.get("key") == key), None)
    if now:
        out.update(who=now.get("who") or "", since=now.get("since") or 0)
    done = max((i for i in q["done"] if i.get("key") == key), key=lambda i: i.get("done") or 0, default=None)
    if done:
        out.update(fix=done.get("fix") or "", done_at=done.get("done") or 0)
    if it.get("delivered"):
        out["done_at"] = out.get("done_at") or it["delivered"]
    return out


def staff(q, lane, dev=None):
    """The developers on the lane: those assigned and those working its tickets in Now, other than `dev`."""
    keys = {it.get("key") for it in lane.get("items") or []}
    working = {i.get("who") for i in q["now"] if i.get("key") in keys and i.get("who")}
    return (set(lane.get("agents") or []) | working) - {dev, None, ""}


def at_max(q, lane, dev):
    return lane.get("max") is not None and len(staff(q, lane, dev)) >= lane["max"]


def below_min(q, lane, dev):
    return lane.get("min") is not None and len(staff(q, lane, dev)) < lane["min"]


def first_ready(q, lane, chase):
    """The lane's first ready ticket, or None; every ticket waiting on the owner passed on the way is added to `chase`."""
    for it in lane.get("items") or []:
        if it.get("released"):
            continue
        st = ticket_state(q, it)
        if st == "ready":
            return it
        if st.startswith("waiting on the owner") and not any(c["key"] == it["key"] for c in chase):
            chase.append({"key": it["key"], "lane": lane["name"], "what": it["wait"]})
    return None


def pick(q, dev):
    """What `dev`, free, would start next: {"key", "title", "lane", "why", "chase"}, "key" None when nothing."""
    chase = []
    lanes = [l for l in q["lanes"] if not l.get("fallback")]
    own = [l for l in lanes if dev in (l.get("agents") or [])]
    ledger([it.get("key") for l in q["lanes"] + fallback_lanes(q) for it in l.get("items") or []])   # one read for all

    def found(l, it, why):
        return {"key": it["key"], "title": (row(it["key"]) or {}).get("title") or it.get("title", ""), "lane": l["name"],
                "why": why, "chase": chase}
    for prio in PRIORITIES:
        mine = [(l, it) for l in own if l["priority"] == prio for it in [first_ready(q, l, chase)] if it]
        if mine:   # the first in the lanes' order, the order the page shows them in: that is their running order
            l, it = mine[0]
            return found(l, it, f"its own {prio} lane" + (f", the first of {len(mine)} with one ready in the lanes' order" if len(mine) > 1 else ""))
        for l in lanes:
            if l["priority"] == prio and l not in own and below_min(q, l, dev) and not at_max(q, l, dev):
                it = first_ready(q, l, chase)
                if it:
                    return found(l, it, f"a {prio} lane below its minimum")
        if prio == "high":
            for l in lanes:
                if l["priority"] == "high" and l not in own and not at_max(q, l, dev):
                    it = first_ready(q, l, chase)
                    if it:
                        return found(l, it, "a high lane, which comes before any medium")
    for l in fallback_lanes(q):
        it = first_ready(q, l, chase)
        if it:
            return found(l, it, f"the {l['name']} lane")
    return {"key": None, "lane": None, "chase": chase, "why": "nothing ready in any lane: it stays benched and tells the lead"}


def takes_anyone(l):
    """Whether any free developer may start this lane's tickets (pick): the Next and Later lanes, and every high lane."""
    return bool(l.get("fallback")) or l.get("priority") == "high"


def lane_summary(q, l):
    states = [s for it in l.get("items") or [] if not it.get("released")   # released: live, shown apart
              for s in [ticket_state(q, it)] if s != "finished"]                  # finished in the ledger: gone from it
    st = staff(q, l)
    if l.get("min") is not None and len(st) < l["min"]:
        state = "below its minimum"
    elif states and all(s == "done" for s in states):
        state = "finished"
    elif "doing" in states:
        state = "flowing"   # something in it is being worked on: staffed or not, it moves
    elif st and "ready" in states:
        state = "idle"      # developers on it and a ticket ready, but nobody has started one: not flowing
    elif st:
        state = "starved"   # developers on it, and nothing in it being worked on or ready to start
    else:
        state = ""
    return {"done": states.count("done"), "doing": states.count("doing"), "due": len(states) - states.count("done") - states.count("doing"),
            "total": len(states), "state": state,
            "anyone": takes_anyone(l) and (l.get("max") is None or len(st) < l["max"]), "lead": lane_lead(l)}   # a full lane takes nobody else


def parse_n(v, what):
    if v == "":
        return None
    if not v.isdigit():
        die(f"{what} must be a whole number, or empty to clear it: --{what} 1")
    return int(v)


def lane_set(l, o):
    if "icon" in o:
        if o["icon"] and not ICON.match(o["icon"]):
            die(f"--icon takes an icon's name from the team page's set, such as star or flag, not {o['icon']!r}")
        l["icon"] = o["icon"] or None
    if "colour" in o:
        if o["colour"] not in (*COLOURS, "none", ""):
            die(f"--colour takes one of {', '.join(COLOURS)}, or none to clear it; not {o['colour']!r}")
        l["colour"] = o["colour"] or "none"
    if "line" in o:
        if o["line"] not in (*LINES, ""):
            die(f"--line takes one of {', '.join(LINES)}; not {o['line']!r}")
        l["line"] = o["line"] if o["line"] not in ("", "solid") else None
    if "priority" in o:
        if o["priority"] not in PRIORITIES:
            die("--priority takes high, medium or low")
        l["priority"] = o["priority"]
    for n in ("min", "max"):
        if n in o:
            l[n] = parse_n(o[n], n)
    if l.get("min") is not None and l.get("max") is not None and l["min"] > l["max"]:
        die(f"--min {l['min']} is more than --max {l['max']}; give a minimum no larger than the maximum")
    for n in ("model", "effort", "advisor"):
        if n in o:
            l[n] = o[n] or None


def lane_place(l, item, at, before=None, after=None):
    """`item` into lane `l`: just before or after the ticket named, else at place `at` (from 1), else at the end."""
    items = l["items"]
    if before or after:
        k = before or after
        i = next((n for n, it in enumerate(items) if it.get("key") == k), None)
        if i is None:
            die(f"{k} is not in the {l['name']} lane")
        items.insert(i if before else i + 1, item)
    elif at is None:
        items.append(item)
    else:
        n = parse_n(at, "at")
        if n is None or n < 1:
            die("--at takes a place from 1 (first)")
        items.insert(min(n, len(items) + 1) - 1, item)


def by_number(q, key):
    """The key a ticket is queued under, given its ledger number (7693 or #7693) while the ledger is asked; else as given."""
    if re.fullmatch(r"#?\d{1,9}", key) and not lane_of(q, key) and not where(q, key):
        r = row(key)
        if r:
            return r["id"]
    return key


def lane_ticket(q, key):
    key = by_number(q, key)
    l = lane_of(q, key)
    if l is None:
        die(f"{key} is in no lane; put it in one with work-queue.py lane add NAME {key}")
    return l, next(it for it in l["items"] if it.get("key") == key)


def lane_list(q):
    """Every lane as `lane list --json` gives it: highest priority first, the fallbacks last, each with its summary,
    its tickets' facts, and its released tickets apart, newest first."""
    out = []
    standins = [l for l in fallback_lanes(q) if l.get("standin")]
    fill_colours([*q["lanes"], *standins])   # as the next change gives them
    lanes = sorted(q["lanes"], key=lambda l: (bool(l.get("fallback")), PRIORITIES.index(l["priority"]))) + standins
    ledger([it.get("key") for l in lanes for it in l.get("items") or []] + [i.get("key") for i in q["now"] + q["done"]])

    def shown(it):   # the ledger's number and title, when it has the ticket
        r = row(it.get("key")) or {}
        return {**it, **ticket_facts(q, it), **({"ref": r["ref"], "title": r["title"] or it.get("title", "")} if r else {})}
    for l in lanes:
        gone = sorted((it for it in l.get("items") or [] if it.get("released")), key=lambda it: -it["released"])
        summary = lane_summary(q, l)
        items = [x for x in map(shown, (it for it in l.get("items") or [] if not it.get("released"))) if x["state"] != "finished"]
        out.append({**l, **summary, "items": items, "released": list(map(shown, gone))})
    return out


def lane_cmd(args):
    if not args:
        die("lane needs a command: work-queue.py lane list (see work-queue.py --help)")
    sub, args = args[0], args[1:]
    if sub == "of":
        if len(args) != 1 or not KEY.match(args[0]):
            die("of needs the work's id: work-queue.py lane of ID")
        if not lanes_on():
            return
        q = read()
        l = laned(q, args[0])
        if l:
            print(l["name"])
        elif not in_now(q, args[0]):   # a ticket already in Now, laned or not, is started again where it was
            no_lane(args[0])
        return
    if sub not in ("list", "pick") and not lanes_on():
        die(lanes_off())
    if sub == "list":
        out = lane_list(settled())
        if args == ["--json"]:
            print(json.dumps(out, indent=1, ensure_ascii=False))
            return
        for l in out:
            limits = ", ".join(f"{n} {l[n]}" for n in ("min", "max") if l.get(n) is not None)
            src = "fallback" if l.get("fallback") else "list"
            print(f"{l['name']}  ({l['priority']}, {src}{', ' + limits if limits else ''}{', stand-in' if l.get('standin') else ''})"
                  f"  {', '.join(filter(None, ['all developers' if l['anyone'] else '', *(l.get('agents') or [])])) or 'nobody'}"
                  f"  {l['done']} of {l['total']} done{', ' + l['state'] if l['state'] else ''}  (lead: {l['lead']})")
            for it in l["items"]:
                print(f"  {'#' + it['ref'] if it.get('ref') else it['key']}  {it.get('title', '')}  [{it['state']}]")
        return
    if sub == "pick":
        if not args or args[0].startswith("--"):
            die("pick needs a developer's name: work-queue.py lane pick NAME")
        r = pick(settled(), args[0])
        if args[1:] == ["--json"]:
            print(json.dumps(r, ensure_ascii=False))
            return
        print(f"{args[0]}: {r['key'] + ' (' + r['title'] + ')' + ' from ' + r['lane'] + ', ' + r['why'] if r['key'] else r['why']}")
        for c in r["chase"]:
            print(f"  {c['key']} in {c['lane']} waits on the owner: {c['what']}")
        return
    os.makedirs(os.path.dirname(QUEUE), exist_ok=True)
    with open(QUEUE + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        q = read()
        line = lane_change(q, sub, args)
        write(q)
    print(line)


def lane_change(q, sub, args):
    """One change to the lanes, made in `q`; returns the line to print."""
    def need(n, usage):
        if len(args) < n or any(a.startswith("--") for a in args[:n]):
            die(f"{sub} needs: work-queue.py lane {usage}")
    if sub == "new":
        need(1, "new NAME [--icon ICON] [--priority P] [--min N] [--max N] [--model M] [--effort E] [--advisor A]")
        name = args[0].strip()
        if not name or any(l["name"].lower() == name.lower() for l in q["lanes"]):
            die(f"there is already a lane {name!r}; give another name or use work-queue.py lane edit {name!r}")
        if name.lower() in RESERVED:
            die(f"{name} is kept for the queue's own lane; give another name")
        o = options([a for a in args[1:] if a != "--list"], ("icon", "priority", "min", "max", "model", "effort", "advisor"))
        l = new_lane(name)
        lane_set(l, o)
        q["lanes"].append(l)
        return f"lane {name} made ({l['priority']})"
    if sub == "edit":
        need(1, "edit NAME [--name NEW] [--icon ICON] [--priority P] [--min N] [--max N] [--model M] [--effort E] [--advisor A] [--lead ROLE|NAME] [--colour C] [--line L]")
        l = lane_named(q, args[0])
        o = options(args[1:], ("name", "icon", "priority", "min", "max", "model", "effort", "advisor", "lead", "colour", "line"))
        if "lead" in o:
            if o["lead"] and not (LEAD_ROLE.match(o["lead"]) or LEAD_NAME.match(o["lead"])):
                die(f"--lead takes a role as its document is named, such as delivery-lead, or an agent's name; not {o['lead']!r}")
            l["lead"] = o.pop("lead") or None
        if "name" in o:
            if l.get("fixed") or l.get("fallback"):
                die(f"the {l['name']} lane keeps its name; change its other settings")
            if not o["name"] or o["name"].lower() in RESERVED or any(x is not l and x["name"].lower() == o["name"].lower() for x in q["lanes"]):
                die(f"give a new name no other lane has, not {o['name']!r} (Ops, Next and Later are the queue's own)")
            l["name"] = o.pop("name")
        lane_set(l, o)
        return f"lane {l['name']}: {l['priority']}, min {l['min'] if l['min'] is not None else '-'}, max {l['max'] if l['max'] is not None else '-'}"
    if sub == "drop":
        need(1, "drop NAME")
        l = lane_named(q, args[0])
        if l.get("fixed") or l.get("fallback"):
            die(f"the {l['name']} lane is always there; empty it instead")
        # its open tickets go to the end of Next, so dropping a lane drops no planned work; its delivered ones go with it
        moved = [{k: v for k, v in it.items() if k not in ("hold", "after", "wait")} for it in l["items"]
                 if not delivered(q, it["key"]) and not in_now(q, it["key"])]
        nxt = next((x for x in q["lanes"] if x.get("fallback") == "next"), None)
        q["lanes"].remove(l)
        if nxt is not None:
            nxt.setdefault("items", []).extend(moved)
        else:
            q["next"].extend({"key": it["key"], "title": it.get("title", ""), "who": "", "note": it.get("note", ""), "url": ""} for it in moved)
        return f"lane {l['name']} dropped" + (f"; its open tickets moved to Next: {', '.join(it['key'] for it in moved)}" if moved else "")
    if sub in ("assign", "unassign"):
        need(2, f"{sub} NAME DEV")
        l, dev = lane_named(q, args[0]), args[1].strip()
        if sub == "assign":
            if l.get("fallback"):
                die(f"the {l['name']} lane is a fallback and has no developers of its own; assign {dev} to a lane of work")
            if dev in l["agents"]:
                return f"{dev} is already on {l['name']}"
            if l.get("max") is not None and len(set(l["agents"])) >= l["max"]:
                die(f"{l['name']} already has its maximum of {l['max']}: raise it with work-queue.py lane edit {l['name']!r} --max N, or unassign someone")
            l["agents"].append(dev)
            return f"{dev} on {l['name']}"
        if dev not in l["agents"]:
            die(f"{dev} is not on {l['name']}; it has {', '.join(l['agents']) or 'nobody'}")
        l["agents"].remove(dev)
        return f"{dev} off {l['name']}"
    if sub == "add":
        need(2, 'add NAME ID ["title"] [--at N] [--note N]')
        l, key = lane_named(q, args[0]), args[1].lstrip("#") if re.fullmatch(r"#\d{1,9}", args[1]) else args[1]
        if not KEY.match(key):
            die(f"add needs the work's id, as the ledger names it, not {key!r}")
        r = row(key)
        if r == {}:
            die(f"the ledger has no ticket {key}: a lane holds the ledger's tickets (raise it first)")
        if r:
            if r["status"] in FINISHED:
                die(f"#{r['ref'] or r['id']} is {r['status']} in the ledger: nothing to do in a lane")
            key = r["id"]
        other = lane_of(q, key)
        if other:
            die(f"{key} is already in the {other['name']} lane; a ticket is in one lane: work-queue.py lane move {key} --to {l['name']!r}")
        rest = args[2:]
        title = rest.pop(0) if rest and not rest[0].startswith("--") else None
        o = options(rest, ("at", "note"))
        legacy = next((i for name in ("next", "later", "parked") for i in q[name] if i.get("key") == key), None)
        if legacy:
            for name in ("next", "later", "parked"):
                q[name] = [i for i in q[name] if i.get("key") != key]
        lane_place(l, {"key": key, "title": ((r or {}).get("title") or title or (legacy or {}).get("title")
                                             or next((i.get("title") for i in q["now"] + q["done"] if i.get("key") == key), None) or key),
                       "added": int(time.time()), **({"note": o["note"]} if o.get("note") else {})}, o.get("at"))
        return f"{'#' + r['ref'] if r and r['ref'] else key} into {l['name']}" + (" (taken out of the queue's own lists)" if legacy else "")
    if sub == "move":
        need(1, "move ID --to NAME [--at N | --before K | --after K]")
        key = args[0]
        o = options(args[1:], ("to", "at", "before", "after"))
        if not o.get("to"):
            die(f"move needs the lane: work-queue.py lane move {key} --to NAME")
        src, it = lane_ticket(q, key)
        dst = lane_named(q, o["to"])
        src["items"].remove(it)
        lane_place(dst, it, o.get("at"), o.get("before"), o.get("after"))
        return f"{key} from {src['name']} to {dst['name']}"
    if sub == "reorder":
        need(1, "reorder ID --at N | --before K | --after K")
        o = options(args[1:], ("at", "before", "after"))
        if not (o.get("at") or o.get("before") or o.get("after")):
            die(f"reorder needs the place: work-queue.py lane reorder {args[0]} --at 1, or --before or --after a ticket")
        l, it = lane_ticket(q, args[0])
        if args[0] in (o.get("before"), o.get("after")):
            die(f"{args[0]} cannot go before or after itself")
        l["items"].remove(it)
        lane_place(l, it, o.get("at"), o.get("before"), o.get("after"))
        return f"{args[0]} at {l['items'].index(it) + 1} in {l['name']}"
    if sub == "order":
        need(1, "order NAME --before L | --after L")
        o = options(args[1:], ("before", "after"))
        if bool(o.get("before")) == bool(o.get("after")):
            die(f"order needs one place: work-queue.py lane order {args[0]!r} --before or --after another lane")
        l, other = lane_named(q, args[0]), lane_named(q, o.get("before") or o.get("after"))
        if l is other:
            die(f"{l['name']} cannot go before or after itself")
        if l.get("fallback") or other.get("fallback"):
            die(f"{(l if l.get('fallback') else other)['name']} keeps its place, after the other lanes")
        if l["priority"] != other["priority"]:
            die(f"{l['name']} is {l['priority']} priority and {other['name']} {other['priority']}: lanes go by priority first, so change {l['name']}'s priority to put it there")
        q["lanes"].remove(l)
        q["lanes"].insert(q["lanes"].index(other) + (1 if o.get("after") else 0), l)
        return f"lane {l['name']} {'after' if o.get('after') else 'before'} {other['name']}"
    if sub == "remove":
        need(1, "remove ID")
        l, it = lane_ticket(q, args[0])
        q["taken"] = [*(t for t in q.get("taken") or [] if t["item"].get("key") != args[0]), {"item": it, "lane": l["name"], "at": l["items"].index(it) + 1}][-20:]
        l["items"].remove(it)
        return f"{args[0]} out of {l['name']}"
    if sub == "restore":
        need(1, "restore ID")
        t = next((t for t in q.get("taken") or [] if t["item"].get("key") == args[0]), None)
        if t is None:
            die(f"{args[0]} was not taken out of a lane lately")
        if lane_of(q, args[0]):
            die(f"{args[0]} is already in the {lane_of(q, args[0])['name']} lane")
        l = lane_named(q, t["lane"])
        lane_place(l, t["item"], str(t["at"]))
        q["taken"].remove(t)
        return f"{args[0]} back in {l['name']}"
    if sub in ("park", "unpark"):
        sub = "hold" if sub == "park" else "release"
    if sub in ("hold", "wait-owner"):
        need(2, f'{sub} ID "{"reason" if sub == "hold" else "what it waits for"}"')
        if not args[1].strip():
            die(f'{sub} needs words: work-queue.py lane {sub} {args[0]} "{"why it is held" if sub == "hold" else "what the owner must do"}"')
        l, it = lane_ticket(q, args[0])
        it["hold" if sub == "hold" else "wait"] = args[1].strip()
        return f"{args[0]} in {l['name']}: {'held' if sub == 'hold' else 'waiting on the owner'}: {args[1].strip()}"
    if sub in ("release", "unwait"):
        need(1, f"{sub} ID")
        l, it = lane_ticket(q, args[0])
        if not it.pop("hold" if sub == "release" else "wait", None):
            return f"{args[0]} was not {'held' if sub == 'release' else 'waiting on the owner'}"
        return f"{args[0]} in {l['name']}: {'released' if sub == 'release' else 'no longer waiting on the owner'}"
    if sub == "live":
        need(1, "live ID")
        l, it = lane_ticket(q, args[0])
        if not delivered(q, args[0]):
            die(f"{args[0]} is not delivered yet: it goes live after it is done")
        it["released"] = int(time.time())
        return f"{args[0]} is live: out of the {l['name']} lane"
    if sub == "after":
        need(1, "after ID OTHER | after ID --none")
        l, it = lane_ticket(q, args[0])
        if args[1:] == ["--none"]:
            it.pop("after", None)
            return f"{args[0]} waits on no other ticket"
        if len(args) != 2 or not KEY.match(args[1]) or args[1] == args[0]:
            die(f"after needs the other ticket's id: work-queue.py lane after {args[0]} OTHER, or --none")
        if not known(q, args[1]):
            die(f"{args[1]} is in no list and no lane, so nothing would say when it is delivered: put it in a lane first")
        it["after"] = args[1]
        return f"{args[0]} in {l['name']}: after {args[1]}"
    die(f"no lane command {sub!r}; see work-queue.py --help")


def lanes_migrate(args):
    """Today's Next and Later lists into the Next and Later lanes, in order; tickets already in a lane stay there."""
    dry = args == ["--dry-run"]
    if args and not dry:
        die("lanes-migrate takes only --dry-run")
    os.makedirs(os.path.dirname(QUEUE), exist_ok=True)
    with open(QUEUE + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        q = read()
        lines = []
        for fb, prio in (("next", "medium"), ("later", "low")):
            l = next((l for l in q["lanes"] if l.get("fallback") == fb), None)
            if l is None:
                l = new_lane(fb.capitalize(), priority=prio, fallback=fb)
                q["lanes"].append(l)
                lines.append(f"lane {l['name']} made ({prio}, fallback)")
            for i in list(q[fb]):
                other = lane_of(q, i.get("key"))
                if other:
                    lines.append(f"  {i['key']} stays in {other['name']} (taken out of {fb.capitalize()})")
                else:
                    l["items"].append({k: v for k, v in i.items() if k in ("key", "title", "note") and v})
                    lines.append(f"  {i['key']}  {i.get('title', '')}  into {l['name']}" + (f"  (its note kept: {i['note']})" if i.get("note") else ""))
            q[fb] = []
        nxt = next(l for l in q["lanes"] if l.get("fallback") == "next")
        for i in list(q["parked"]):
            l = lane_of(q, i.get("key"))
            if l is None:
                l = nxt
                l["items"].append({k: v for k, v in i.items() if k in ("key", "title") and v})
            it = next(x for x in l["items"] if x.get("key") == i.get("key"))
            it["hold"] = it.get("hold") or i.get("note") or "parked"
            lines.append(f"  {i['key']}  {i.get('title', '')}  held (parked) in {l['name']}: {it['hold']}")
        q["parked"] = []
        if not dry:
            write(q)
    print(("would do (nothing written):\n" if dry else "") + "\n".join(lines or ["nothing to move"]))


def as_lanes(q, cmd, args):
    """Once lanes-migrate has run, Next, Later and Parked are lanes: the queue's own commands for them become the lane
    command that does the same (add to the Next or Later lane; parked, held in it; move, up, down and drop of a lane's
    ticket), or None for a command that is not about them."""
    if not lanes_on() or not any(l.get("fallback") for l in q["lanes"]) or not args or not KEY.match(args[0]):
        return None
    key, lane = args[0], lane_of(q, args[0])
    fb = {l["fallback"]: l["name"] for l in q["lanes"] if l.get("fallback")}
    if cmd == "add" and len(args) >= 2 and not args[1].startswith("--"):
        o = options(args[2:], ("list", "who", "note", "url", "fix"))
        to = o.get("list", "next")
        if to not in ("next", "later", "parked"):
            return None
        kept = [f"--{k}" for k in ("who", "url", "fix") if o.get(k)]
        if kept:   # a lane ticket keeps its title and note only: refused, not dropped
            die(f"Next, Later and Parked are lanes now, and a lane ticket keeps no {', '.join(kept)}; add it without them")
        if to == "parked":   # the note is why it is parked
            return [["add", fb["next"], key, args[1]], ["hold", key, o.get("note") or "parked"]]
        return [["add", fb["later" if to == "later" else "next"], key, args[1], *(["--note", o["note"]] if o.get("note") else [])]]
    if cmd == "move" and len(args) == 2 and args[1] in ("next", "later", "parked"):
        now = next((i for i in q["now"] if i.get("key") == key), None)
        if not lane and now:   # in Now with no lane (started before lanes): into the fallback lane, as it once went to the list
            return [["add", fb["later" if args[1] == "later" else "next"], key, now.get("title") or key]] + (
                [["hold", key, "parked"]] if args[1] == "parked" else [])
        if not lane:
            die(f"{key} is in no lane; Next, Later and Parked are lanes: work-queue.py lane add {fb['next' if args[1] != 'later' else 'later']!r} {key}")
        if args[1] == "parked":
            return [["hold", key, "parked"]]
        return [["move", key, "--to", fb[args[1]]]]
    if lane and not any(i.get("key") == key for name in LISTS for i in q[name]):
        if cmd in ("up", "down"):
            at = [i.get("key") for i in lane["items"]].index(key) + (0 if cmd == "up" else 2)
            return [["reorder", key, "--at", str(max(1, at))]]
        if cmd == "drop":
            return [["remove", key]]
    return None


def show(q):
    for name in LISTS:
        print(name.capitalize())
        for item in q[name]:
            extra = "".join(f"  ({x})" for x in (item.get("who"), item.get("note")) if x)
            print(f"  {item['key']}  {item.get('title', '')}{extra}")
            if item.get("fix"):
                print(f"      fix: {item['fix']}")
        if not q[name]:
            print("  (empty)")


def main(argv):
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return
    cmd, args = argv[0], argv[1:]
    if cmd in ("start", "reopen", "unwho", "stop"):
        line = scripted(cmd, args)
        if line:
            print(line)
        return
    if cmd == "list":
        show(settled())
        return
    if cmd == "settle":
        settled()
        return
    if cmd == "lane":
        return lane_cmd(args)
    if cmd == "lanes-migrate":
        if not lanes_on():
            die(lanes_off())
        return lanes_migrate(args)
    if not args or not KEY.match(args[0]):
        die(f"{cmd} needs the work's id, as the ledger names it")
    subs = as_lanes(read(), cmd, args)
    if subs is not None:
        for sub in subs:
            lane_cmd(sub)
        if cmd == "move":   # as before lanes: moved back to Next, Later or Parked, it is no longer being worked on
            with open(QUEUE + ".lock", "w") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                q = read()
                if in_now(q, args[0]):
                    q["now"] = [i for i in q["now"] if i.get("key") != args[0]]
                    write(q)
                    print(f"{args[0]} out of Now")
        return
    key = args[0]
    os.makedirs(os.path.dirname(QUEUE), exist_ok=True)
    with open(QUEUE + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        q = read()
        if cmd == "add":
            if len(args) < 2 or args[1].startswith("--"):
                die('add needs a title: work-queue.py add ID "title"')
            if any(item.get("key") == key for name in LISTS for item in q[name]):
                die(f"{key} is already in the queue; use edit or move")
            o = options(args[2:], ("list", "who", "note", "url", "fix"))
            if o.get("list", "next") in ("next", "later", "parked") and lane_of(q, key):
                die(f"{key} is in the {lane_of(q, key)['name']} lane; use work-queue.py lane move {key} --to NAME")
            q[o.get("list", "next")].append(stamped({"key": key, "title": args[1].strip(), "who": o.get("who", ""), "note": o.get("note", ""),
                                                     "url": o.get("url", ""), **({"fix": o["fix"]} if o.get("fix") else {})}, o.get("list", "next")))
        elif cmd == "edit":
            name, i = find(q, key)
            q[name][i].update(options(args[1:], ("title", "who", "note", "url", "fix")))
        elif cmd == "move":
            if len(args) != 2 or args[1] not in LISTS:
                die("move needs now, next, later, parked or done: work-queue.py move ID now")
            name, i = find(q, key)
            if args[1] == "done":
                into_done(q, q[name].pop(i))
            else:
                for it in lane_items(q, key):
                    it.pop("delivered", None)
                q[args[1]].append(stamped(q[name].pop(i), args[1]))
        elif cmd == "done":
            o, it = options(args[1:], ("note", "fix")), next(iter(lane_items(q, key)), None)
            if it and not where(q, key):   # out of Now already (released before it was archived): its lane still has it
                into_done(q, {"key": key, "title": it.get("title") or key, "who": "", "note": "", "url": "", **o})
            else:
                name, i = find(q, key)
                into_done(q, {**q[name].pop(i), **o})
        elif cmd in ("up", "down"):
            name, i = find(q, key)
            j = i - 1 if cmd == "up" else i + 1
            if 0 <= j < len(q[name]):
                q[name][i], q[name][j] = q[name][j], q[name][i]
        elif cmd == "drop":
            name, i = find(q, key)
            q[name].pop(i)
        else:
            die(f"no command {cmd!r}; see work-queue.py --help")
        write(q)
    show(q)


if __name__ == "__main__":
    main(sys.argv[1:])
