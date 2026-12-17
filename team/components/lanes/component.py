"""The Lanes component: the Lanes pane's data and its edits. Each lane comes from the work queue
(`team/work-queue.py lane list --json`), with what is in hand on each ticket in Doing from the review queue's open
requests: building until one is open, then the code review or the test review, and since when. With
AGENT_TICKET_LOOKUP_CMD set, work-queue.py reads the ledger on each list: each ticket has its number ("ref") and the
ledger's title, and a ticket the ledger has finished is gone from its lane (work-queue.py --help).

  GET  /api/state's "worklanes"  {"lanes": [lane, ...], "site": "", "error", and the Now view's "norms", "rounds",
                                 "open", "queues" and "blocks" (queue_facts)}; {"off": true, "lanes": []} while lanes are
                                 off (the delivery lead's `lanes` optional rule, or AGENT_LANES)
  POST /api/worklanes            {"do": <lane command>, "args": [...]}: one `work-queue.py lane` command, for the pane's
                                 edits (new, edit, assign, unassign, add, move, reorder, hold, release, wait-owner,
                                 unwait, after, remove, drop). A ticket added, or moved into another lane, is the
                                 owner's doing: `team/lane-next.py --added ID [--from LANE]` tells that lane's lead,
                                 to weigh how urgent it is
  GET  /api/worklanes/days       the By day view's events (below)

work-queue.py is AGENT_WORK_QUEUE_CMD, else this repository's team/work-queue.py; lane-next is AGENT_LANE_NEXT_CMD,
else team/lane-next.py. Name the component in AGENT_WEB_COMPONENTS (`lanes`) to have the pane."""
import calendar
import json
import os
import re
import subprocess
import sys
import threading
import time

WEB = None
_cache = {"at": 0, "data": None}
_lock = threading.Lock()
TTL = 10
EDITS = ("new", "edit", "assign", "unassign", "add", "move", "reorder", "hold", "release", "wait-owner", "unwait", "after",
         "remove", "restore", "drop", "order")
STEP = {"code": "code review", "test": "test review"}


def review_file():
    return os.path.expanduser(os.environ.get("AGENT_REVIEW_QUEUE") or os.path.join(WEB.STATE_DIR, "review-queue.json"))


def init(web):
    global WEB
    WEB = web


def tool():
    own = os.environ.get("AGENT_WORK_QUEUE_CMD")
    return [os.path.expanduser(own)] if own else [sys.executable, os.path.join(WEB.ROOT, "team", "work-queue.py")]


def run(*args):
    try:
        r = subprocess.run([*tool(), *args], capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired) as e:
        return 1, "", str(e)
    return r.returncode, r.stdout, r.stderr


def queue_items():
    """The review queue's requests, [] when it cannot be read."""
    try:
        with open(review_file(), encoding="utf-8") as f:
            items = json.load(f).get("items") or []
        return [i for i in items if isinstance(i, dict)]
    except (OSError, ValueError, AttributeError):
        return []


def steps(items):
    """{ticket: (step words, since)}: each ticket's latest open step in the review queue."""
    out = {}
    for i in items:
        if i.get("state") != "done" and i.get("kind") in STEP and i.get("key"):
            if i["key"] not in out or (i.get("added") or 0) >= out[i["key"]][1]:
                out[i["key"]] = (STEP[i["kind"]], i.get("added") or 0)
    return out


NORM_DAYS = 7   # the days a step's usual time is read over
PR_URL = re.compile(r"/([^/]+)/pulls?(?:-requests)?/(\d+)")


def pr_ref(url):
    """(repository name, number) of a pull request's address, else ("", "")."""
    m = PR_URL.search(url or "")
    return (m[1], int(m[2])) if m else ("", "")


def queue_facts(items, now=None):
    """What the Now view reads from the review queue, beside each ticket's step:
    norms   {step words: [median, p90]}, in seconds, of each step's requests closed in the last NORM_DAYS days (a review
            from asked to its verdict; "the lead" from a findings verdict to passed on); a step with fewer than five is
            left out;
    rounds  {"ticket|pull request link": {kind: requests}}, every request of each kind for each pull request of each
            ticket (a test plan's, with none, under "ticket|");
    open    {ticket: [{"step", "since", "repo", "pr", "url", "by", "taken", "held"}]}, every step still open on each
            ticket, one per request (a ticket with two pull requests can be at two), the oldest first; "by" is who has
            taken it; findings not yet passed on are at "the lead", since their verdict;
    queues  {"code"|"test": {"n": open requests, "oldest": when the oldest was asked}}, the two reviewers' queues;
    blocks  {ticket: [{"step", "repo", "pr", "back", "grades", "since"}]}, each pull request of a ticket with nothing
            open whose last request closed with findings that were passed on: what holds the rest of the ticket up until
            it is fixed; "back" is who must answer them, the one who asked for the request."""
    now = now or time.time()
    took, rounds, opened, queues = {}, {}, {}, {k: {"n": 0, "oldest": None} for k in STEP}
    for i in items:
        k, key = i.get("kind"), i.get("key")
        if k not in STEP:
            continue
        if key:
            r = rounds.setdefault(f"{key}|{i.get('pr') or ''}", {})
            r[k] = r.get(k, 0) + 1
        recent = lambda t: (t or 0) >= now - NORM_DAYS * 86400
        if i.get("closed") and i.get("added") and recent(i["closed"]):
            took.setdefault(STEP[k], []).append(i["closed"] - i["added"])
        if i.get("passed") and i.get("closed") and recent(i["passed"]):
            took.setdefault("the lead", []).append(i["passed"] - i["closed"])
        if i.get("state") == "done":
            continue
        repo, n = pr_ref(i.get("pr"))
        lead = i.get("state") == "lead"
        if key:
            opened.setdefault(key, []).append({"step": "the lead" if lead else STEP[k], "since": (i.get("closed") if lead else i.get("added")) or 0,
                                               "repo": repo, "pr": n, "url": i.get("pr") or "",
                                               "by": "" if lead else i.get("taken_by") or "", "taken": i.get("state") == "taken",
                                               "held": bool(i.get("held"))})
        if not lead:
            q = queues[k]
            q["n"] += 1
            if i.get("added") and (q["oldest"] is None or i["added"] < q["oldest"]):
                q["oldest"] = i["added"]
    norms = {}
    for step, v in took.items():
        if len(v) >= 5:
            v.sort()
            norms[step] = [v[len(v) // 2], v[min(len(v) - 1, int(len(v) * 0.9))]]
    for v in opened.values():
        v.sort(key=lambda o: o["since"])
    last = {}   # each pull request's latest request, by ticket and link
    for i in items:
        if i.get("kind") in STEP and i.get("key") and i.get("pr"):
            k = (i["key"], i["pr"])
            if k not in last or (i.get("added") or 0) >= (last[k].get("added") or 0):
                last[k] = i
    blocks = {}
    for (key, url), i in last.items():
        if i.get("state") == "done" and i.get("verdict") == "findings" and not any(o["url"] == url for o in opened.get(key, [])):
            repo, n = pr_ref(url)
            blocks.setdefault(key, []).append({"step": STEP[i["kind"]], "repo": repo, "pr": n, "back": i.get("by") or "",
                                               "grades": {g: c for g, c in (i.get("grades") or {}).items() if c}, "since": i.get("closed") or 0})
    return {"norms": norms, "rounds": rounds, "queues": queues, "open": opened, "blocks": blocks}


def lanes_on():
    """Lanes are on: AGENT_LANES from the environment, else the delivery lead's optional rule `lanes` switched on (the
    Roles pane writes it between the optionals lines of .claude/local/delivery-lead.md), read on each call so a switch
    shows at once."""
    v = os.environ.get("AGENT_LANES")
    if v is not None:
        return v == "1"
    inside = False
    try:
        local = os.path.expanduser(WEB.setting("ROLE_LOCAL_DIR") or os.path.join(WEB.ROOT, ".claude", "local"))
        with open(os.path.join(local, "delivery-lead.md"), encoding="utf-8") as f:
            for line in f:
                if line.startswith("<!-- optionals:start"):
                    inside = True
                elif line.strip() == "<!-- optionals:end -->":
                    inside = False
                elif inside and line.rstrip("\n") == "<!-- optional: lanes -->":
                    return True
    except OSError:
        pass
    return False


def listing():
    if not lanes_on():
        return {"off": True, "lanes": []}
    code, out, err = run("lane", "list", "--json")
    if code:
        return {"lanes": [], "error": (err or out).strip() or "work-queue did not answer"}
    try:
        lanes = json.loads(out)
    except ValueError:
        return {"lanes": [], "error": "work-queue gave no lanes"}
    items = queue_items()
    st = steps(items)
    for l in lanes:
        for it in l.get("items") or []:
            if it.get("state") == "doing":
                step, since = st.get(it["key"], ("building", it.get("since") or 0))
                it.update(step=step, step_since=since)
    return {"lanes": lanes, "site": "", **queue_facts(items)}


def state():
    with _lock:
        if not _cache["data"] or time.time() - _cache["at"] > TTL:
            _cache["data"], _cache["at"] = listing(), time.time()
        return _cache["data"]


def fresh():
    with _lock:
        _cache["at"] = 0
    WEB._state["at"] = 0


def post(h):
    try:
        body = json.loads(h.rfile.read(min(int(h.headers.get("Content-Length") or 0), 100_000)) or b"{}")
    except ValueError:
        return 400, b"not JSON\n", "text/plain"
    do, args = body.get("do"), body.get("args") or []
    if do not in EDITS or not isinstance(args, list) or not all(isinstance(a, str) for a in args):
        return 400, f"do is one of {', '.join(EDITS)}, with args a list of strings\n".encode(), "text/plain"
    src = next((l.get("name") for l in (_cache["data"] or {}).get("lanes") or []
                for it in l.get("items") or [] if it.get("key") == args[0]), "") if do == "move" and args else ""
    code, out, err = run("lane", do, *args)
    fresh()
    if code:
        return 400, (err or out).replace("work-queue: ", "").encode(), "text/plain"
    to = args[args.index("--to") + 1] if do == "move" and "--to" in args[:-1] else ""
    if (do == "add" and len(args) >= 2) or (to and to != src):
        own = os.environ.get("AGENT_LANE_NEXT_CMD")
        told = [os.path.expanduser(own)] if own else [sys.executable, os.path.join(WEB.ROOT, "team", "lane-next.py")]
        key = args[1] if do == "add" else args[0]
        try:   # in the background: the page's answer does not wait on the lead being told
            subprocess.Popen([*told, "--added", key, *(["--from", src] if src else [])], stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        except OSError:
            pass
    return 200, json.dumps({"said": out.strip()}).encode(), "application/json"


STATE = {"worklanes": state}
POST = {"/api/worklanes": post}


# ── by day ───────────────────────────────────────────────────────────────────────────────────────────────────────────
# GET /api/worklanes/days?days=N (1 to 31, else 7): what happened to the team's tickets on each of the last N days, for
# the Lanes pane's By day view, the owner's stand-up. {"events": [{"at", "key", "kind", "who", "text", "url"}, ...]},
# newest first; the page splits them by its own days. Read from what the scripts already keep:
#   started   the spawn log (AGENT_SPAWN_LOG): a developer or tester started on the ticket
#   pr        the review queue: a code review asked for, the pull request raised (its first) or a new head
#   review, plan   the review queue's closed requests: the code review and the test review, each with its verdict
#   merged    the work queue: a lane ticket's delivered time, else a Done ticket's, with its fix line
#   released  the work queue: a lane ticket said live (`lane live`)
DAY_SECS = 86400
VERDICT = {"code": ("review", {"clean": "Code review approved", "findings": "Code review findings"}),
           "test": ("plan", {"clean": "Test review cleared", "findings": "Test review findings"})}


def _json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def day_events(since):
    out = []
    add = lambda at, key, kind, who, text, url="": at and at >= since and key and out.append(
        {"at": int(at), "key": key, "kind": kind, "who": who or "", "text": text, "url": url})
    spawns = os.path.expanduser(os.environ.get("AGENT_SPAWN_LOG") or os.path.join(WEB.STATE_DIR, "agent-spawns.tsv"))
    try:
        with open(spawns, encoding="utf-8") as f:
            for line in f:
                c = line.rstrip("\n").split("\t")
                if len(c) > 3 and c[2] in ("developer", "tester") and c[3] not in ("", "-", "none"):
                    try:
                        at = calendar.timegm(time.strptime(c[0], "%Y-%m-%dT%H:%M:%SZ"))
                    except ValueError:
                        continue
                    add(at, c[3], "started", c[1], f"Started as {c[2]}")
    except OSError:
        pass
    items = [i for i in (_json(review_file(), {}).get("items") or []) if isinstance(i, dict)]
    seen, dev = set(), {}
    for i in sorted(items, key=lambda i: i.get("added") or 0):
        dev[i.get("key")] = i.get("by") or dev.get(i.get("key"))
        key, pr = i.get("key"), i.get("pr") or ""
        num = i.get("n") or (re.search(r"/(\d+)/?$", pr) or [None, ""])[1]
        n = f"#{num}" if num else "pull request"
        if i.get("kind") == "code":
            first = (key, pr) not in seen
            seen.add((key, pr))
            add(i.get("added"), key, "pr", dev.get(key), f"{(i.get('repo') or (re.search(r'/([^/]+)/pull(?:-requests)?/', pr) or [None, ''])[1]).split('/')[-1]} {n} raised".strip() if first else f"{n}: new head for review", pr)
        kind, words = VERDICT.get(i.get("kind"), (None, {}))
        if kind and i.get("verdict") in words:
            who = i.get("taken_by") or ""
            add(i.get("closed"), key, kind, who, f"{words[i['verdict']]} ({n})", pr)
    wq = WEB.WORK_QUEUE
    q, merged = _json(wq, {}), set()
    for l in q.get("lanes") or []:
        for it in [*(l.get("items") or []), *(l.get("released") or [])]:
            if it.get("delivered") and it["key"] not in merged:
                merged.add(it["key"])
                add(it["delivered"], it["key"], "merged", dev.get(it["key"]), "Merged")
            if it.get("released"):
                add(it["released"], it["key"], "released", "", "Live")
    for it in q.get("done") or []:
        if it.get("key") not in merged:
            add(it.get("done"), it.get("key"), "merged", it.get("who") or dev.get(it.get("key")), it.get("fix") or "Done")
    return sorted(out, key=lambda e: -e["at"])


def days(h):
    try:
        n = int((dict(x.split("=", 1) for x in (h.path.split("?", 1)[1:] or [""])[0].split("&") if "=" in x)).get("days", 7))
    except ValueError:
        n = 7
    n = max(1, min(31, n))
    return 200, json.dumps({"events": day_events(time.time() - n * DAY_SECS)}).encode(), "application/json"


GET = {"/api/worklanes/days": days}
