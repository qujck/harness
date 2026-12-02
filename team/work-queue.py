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

The scripts a ticket passes through keep Now and who with these, so the lead keeps Next, Later, their order, Parked
and Done. Each prints one line, and the scripts that call them warn and carry on if they fail:

  team/work-queue.py start ID --who NAME [--title "title"]   (agent-spawn.sh, for a developer's ticket: to Now with
                                                             NAME, from wherever it is; one only in Done goes back to
                                                             Now and keeps its Done entry; one not queued is added)
  team/work-queue.py reopen ID                               (review-queue.py add: one only in Done back to Now, as
                                                             start does, keeping who; anything else is left alone)
  team/work-queue.py unwho NAME                              (agent-bench.sh: NAME taken off every Now item it holds)

ID is the work's id, as the ledger names it (a ticket's slug, or a key such as ABC-123). The queue is
$AGENT_WORK_QUEUE (the environment, else HARNESS_ENV_FILE, else harness.env, as the page reads it), else
~/.local/state/<project>/work-queue.json:
  {"now": [item, ...], "next": [item, ...], "later": [item, ...], "parked": [item, ...], "done": [item, ...],
   "at": epoch seconds of the last change, "by": who made it}
where an item is {"key": ID, "title": "...", "who": "Name" or "", "note": "..." or "", "url": an http(s) link or ""},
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
KEY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.#/-]{0,254}$")
LISTS = ("now", "next", "later", "parked", "done")
DONE_DAYS = 14


def die(words):
    print(f"work-queue: {words}", file=sys.stderr)
    sys.exit(1)


def read():
    try:
        with open(QUEUE, encoding="utf-8") as f:
            q = json.load(f)
    except FileNotFoundError:
        return {name: [] for name in LISTS}
    except ValueError:
        die(f"{QUEUE} is not JSON; fix or remove it")
    if not isinstance(q, dict) or not all(isinstance(q.get(k, []), list) for k in LISTS):
        die(f"{QUEUE} is not a work queue; fix or remove it")
    return {**q, **{name: q.get(name, []) for name in LISTS}}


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


def write(q):
    now = int(time.time())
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
    item, today = stamped(item, "done"), time.strftime("%Y-%m-%d")
    same = [i for i in q["done"] if i.get("key") == item.get("key") and isinstance(i.get("done"), int)
            and time.strftime("%Y-%m-%d", time.localtime(i["done"])) == today]
    fix = item.get("fix") or next((i["fix"] for i in same if i.get("fix")), "")
    q["done"] = [i for i in q["done"] if not any(i is x for x in same)]
    q["done"].append({**item, **({"fix": fix} if fix else {})})


def where(q, key):
    """The lists holding the id, in order."""
    return [name for name in LISTS if any(i.get("key") == key for i in q[name])]


def to_now(q, key, who=None, title=None):
    """The id to Now, held by `who` (None keeps who it had), stamped `since`: moved from Next, Later or Parked, copied
    back from Done keeping the Done entry, or added. Returns what happened, in words."""
    lists = where(q, key)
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
    """start, reopen and unwho: the commands the scripts run. Returns the line to print, or None for nothing changed."""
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
                o = options(args[1:], ("who", "title"))
                if not o.get("who"):
                    die("start needs --who NAME")
                line = f"{key}: {to_now(q, key, o['who'], o.get('title'))}, {o['who']}'s"
            else:
                line = f"{key}: {to_now(q, key)}" if where(q, key) == ["done"] else None
        if line:
            write(q)
        return line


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
    if cmd in ("start", "reopen", "unwho"):
        line = scripted(cmd, args)
        if line:
            print(line)
        return
    if cmd == "list":
        show(read())
        return
    if not args or not KEY.match(args[0]):
        die(f"{cmd} needs the work's id, as the ledger names it")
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
                q[args[1]].append(stamped(q[name].pop(i), args[1]))
        elif cmd == "done":
            name, i = find(q, key)
            into_done(q, {**q[name].pop(i), **options(args[1:], ("note", "fix"))})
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
