#!/usr/bin/env python3
"""The review queue: what waits on the code reviewer and the test reviewer, in order. A developer or tester adds a
request in a fixed short form instead of asking the delivery lead to pass it on; the reviewer takes the next one and
closes it with a verdict. A clean verdict goes straight to whoever is next and wakes no lead (pr-gate shows the
approval); a verdict with a finding, a cut or a question goes to the delivery lead, who decides and passes it on, as
before, but for a test reviewer's findings on a plan (below). The team page's Work pane draws it.

  team/review-queue.py add code KEY --pr URL --head SHA --changed "words" --read-for "words" [--owner "words"]
                                       (developer or tester, or any active agent holding KEY's claim in the
                                        ledger, for the code reviewer: a pull request at its head)
  team/review-queue.py add test KEY --head SHA --files "plan, specs, worktree" --changed "words" --read-for "words"
                       [--pr URL] [--owner "words"]   (tester, for the test reviewer: the plan and tests at that head)
                                       (a new request goes at the end; a new head is a new request; work the
                                        work queue has only in Done goes back to Now, work-queue.py reopen)
  team/review-queue.py take code|test          (the reviewer: the request it has in hand, else the first waiting, not held)
  team/review-queue.py close ID --clean "words"      (the reviewer: approved or cleared, nothing to decide)
  team/review-queue.py close ID --clean "words" --nothing-to-test
                                       (the code reviewer, on a GitHub pull request's code request, with the optional
                                        rule nothing-to-test switched on: a change that alters no behaviour needs no tester)
  team/review-queue.py close ID --findings "words" --grades breaks=N,wrong=N,tidy=N,question=N
                                       (the reviewer: a finding, a cut or a question, for the delivery lead; how many of
                                        each grade, a grade left out being none. A test request's go to the tester who
                                        asked, and to the lead only with a breaks or a question; all tidy, it is cleared
                                        with notes)
  team/review-queue.py close ID --findings "words" --grades ... --lead
                                       (the test reviewer, on a test request: the findings bear on the pull request,
                                        the ticket or another agent, so they go to the delivery lead whatever the grades)
  team/review-queue.py up ID | down ID | hold ID | release ID    (the delivery lead: order among the waiting; held is skipped)
  team/review-queue.py passed ID [--declined breaks=N,wrong=N,tidy=N,question=N]
                                       (the delivery lead: a findings verdict decided and passed on, and how many of each
                                        grade were not passed on for a change; left out, none)
  team/review-queue.py grades [--since YYYY-MM-DD]   (what each reviewer's verdicts came to: read-only)
  team/review-queue.py drop ID [--taken]      (the requester or the delivery lead: no longer wanted; a request a
                                              reviewer has taken needs --taken, and the reviewer is told to stop)
  team/review-queue.py untake ID           (whoever took it, or the delivery lead: a request taken by mistake goes back
                                              to waiting, where it was in the order; the taker is told)
  team/review-queue.py list [code|test]

A test reviewer's findings on a plan go to the tester who asked, with the words and the grade line, and the queue
marks them passed itself (no `passed` owed); they go to the delivery lead instead, as a code reviewer's do, when one is
graded breaks or question, or the test reviewer adds --lead (refused on anything but a test request's findings).
Findings that are all tidy are a clearance with notes: the tester is told to fix them and run, and not to send it
again. The item records who was told ("told": "tester"|"lead") and, for a clearance with notes,
"cleared_with_notes": true; its verdict stays "findings" and its grades are counted as any others.

Each finding has a grade, by what reaches production if it is ignored: breaks (it fails there, or loses or exposes
data), wrong (a user sees wrong behaviour, and nothing breaks) or tidy (the user loses nothing). A test reviewer's is what
the plan or test would let through. A question is one not graded until it is answered. Findings are refused without the
counts, and the counts go with the words. The next request of the same kind for the ticket puts its head on the findings
before it ("next_head"): another head means a change followed them.

Who is next after a clean verdict: after the code reviewer's, the delivery lead to arm it when a tester has signed the
ticket off at the request's head (`scripts/ledger-db.sh verdicts KEY`), else a tester (or the head of testing) holding
the ticket in the ledger (`scripts/ledger-db.sh agent-tickets`), else the delivery lead, to route one; after the test
reviewer's, whoever asked. Every wake is a notice in the file,
which the waiting-agents mod delivers once, as a queued prompt, in the session it names; it also reminds a reviewer
that sits idle with requests waiting.

With the code reviewer's optional rule nothing-to-test switched on (`team/no-behaviour-change.py --rule`), a clean code
verdict on a GitHub pull request may carry --nothing-to-test. The queue then runs team/no-behaviour-change.py on the
pull request at the request's head; when it agrees, the delivery lead is told the pull request is ready to arm with
nothing to test, and no tester is woken. When it does not, or the rule is off, or the closer or the request is not
that, the close is refused with the reason and nothing is closed.

The queue is $AGENT_REVIEW_QUEUE, else ~/.local/state/<project>/review-queue.json, the project being the main checkout
of the directory it is run in (project_root), whichever worktree or path it is run from:
  {"items": [item, ...], "notices": [{"id", "to", "text", "at"}, ...], "next": the next id, "at", "by"}
where an item is {"id", "kind": "code"|"test", "key", "pr", "head", "files", "changed", "read_for", "owner", "by", "added",
"state": "waiting"|"taken"|"lead"|"done", "held", "taken_by", "taken", "verdict": "clean"|"findings", "words", "closed",
"grades": {grade: count}, "declined": {grade: count}, "next_head", "nothing_to_test": true when closed with --nothing-to-test,
"told", "cleared_with_notes"}.
A change is made under a lock and written whole, and a closed request is kept DONE_DAYS days; what `grades`
counts of it is then kept in GRADES_LOG, beside the queue. Who runs a command is
AGENT_NAME, else the name of the Claude session it runs in; the roles come from agents/roster.json ($ROSTER_FILE).

With AGENT_ASSESSOR=1, each `add code` also starts team/assess-change.py in the background: a shadow assessment of
how much checking the change needs, written to its own log and nowhere else.

On a verification day (dev-day.json beside the queue says so) the head of testing runs the day: it has all the delivery
lead's say above and gets its notices, and the delivery lead can still act."""
import fcntl
import functools
import glob
import json
import os
import re
import subprocess
import sys
import tempfile
import time

HOME = os.path.expanduser("~")


def main_checkout(path):
    """The main checkout of the git repository holding path, so every linked worktree of a project answers the same."""
    try:
        r = subprocess.run(["git", "-C", path, "rev-parse", "--path-format=absolute", "--git-common-dir"],
                           capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    common = r.stdout.strip()
    return os.path.dirname(common) if r.returncode == 0 and common.endswith("/.git") else None


def project_root():
    """$HARNESS_ROOT, else the main checkout of the directory it is run in, else of the script's own path, the first of
    those with a roster. A project's team/ is a symlink to the harness's, and each agent works in its own worktree, so
    neither the script's path nor the worktree names the project: run from any worktree of a project, or as the
    harness's own copy from inside one, it is that project's queue and roster."""
    if os.environ.get("HARNESS_ROOT"):
        return os.environ["HARNESS_ROOT"]
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    for start in (os.getcwd(), here):
        root = main_checkout(start)
        if root and os.path.isfile(os.path.join(root, "agents/roster.json")):
            return root
    return main_checkout(here) or here


def env_file_value(root, name):
    """A NAME=value line from the project's harness.env, as the waiting-agents mod reads it."""
    try:
        for line in open(os.path.join(root, "harness.env")):
            m = re.match(r"\s*(?:export\s+)?" + name + r"=(.*)$", line)
            if m:
                return m.group(1).strip().strip("\"'") or None
    except OSError:
        pass
    return None


ROOT = project_root()
PROJECT = os.environ.get("HARNESS_PROJECT") or env_file_value(ROOT, "HARNESS_PROJECT") or os.path.basename(ROOT)
QUEUE = os.path.expanduser(os.environ.get("AGENT_REVIEW_QUEUE") or os.path.join(HOME, ".local/state", PROJECT, "review-queue.json"))
ROSTER = os.environ.get("ROSTER_FILE") or os.path.join(ROOT, "agents/roster.json")


def load_roster(path):
    """The roster at `path`, its people read from the file its `_people_file` names when it names one
    (strength keeps its people outside git, #7164; the rules and machines stay in the git file). A pointer
    to a file that cannot be read gives no people, never the git file's stale ones."""
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    people = data.pop("_people_file", None) if isinstance(data, dict) else None
    if people:
        for k in ("agents", "humans", "assistants"):
            data.pop(k, None)
        try:
            with open(people, encoding="utf-8") as f:
                data.update(json.load(f))
        except (OSError, ValueError):
            data["agents"] = []
    return data
LEDGER_DB = os.environ.get("LEDGER_DB") or os.path.join(ROOT, "scripts/ledger-db.sh")
KEY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.#/-]{0,254}\Z")   # the ledger's id: a ticket's slug, or a key such as ABC-123
SHA = re.compile(r"^[0-9a-f]{7,40}$")
KINDS = {"code": "code-reviewer", "test": "test-reviewer"}
LEAD = "delivery-lead"
TESTERS = ("tester", "head-of-testing")
DONE_DAYS = 14
# The fixed form's limits: the request is the reviewer's whole brief, so it says what changed and what to read for,
# and the pull request says the rest.
LIMITS = {"changed": 400, "read_for": 400, "files": 400, "owner": 300, "words": 600, "clean": 600, "findings": 600}
NOTICE_DAYS = 1
GRADES = ("breaks", "wrong", "tidy", "question")
GRADES_HELP = ("close --findings needs --grades breaks=N,wrong=N,tidy=N,question=N, at least one of them above 0: breaks fails in "
               "production, or loses or exposes data; wrong shows a user wrong behaviour, and nothing breaks; tidy loses the user "
               "nothing; question needs an answer before it can be graded")
GRADES_LOG = os.path.join(os.path.dirname(QUEUE), "review-grades.jsonl")   # what `grades` counts of the items the queue no longer keeps
TAG = "[review-queue, not the owner]"


def die(words):
    print(f"review-queue: {words}", file=sys.stderr)
    sys.exit(1)


@functools.lru_cache(maxsize=1)
def roster():
    """[(name, role id)] for the roster's active agents, in its order."""
    try:
        data = load_roster(ROSTER)
    except (OSError, ValueError):
        return []
    return [(a["name"], a.get("role", "")) for a in data.get("agents") or [] if a.get("status") == "active" and a.get("name")]


def said(role):
    """A role id as a sentence says it: "code-reviewer" -> "code reviewer"."""
    return role.replace("-", " ")


def role_of(name):
    return next((r for n, r in roster() if n == name), "")


def holder(role):
    """The first agent on the roster in that role ("" for none)."""
    return next((n for n, r in roster() if r == role), "")


def lead_roles():
    """The roles with the lead's say, whoever is running the day first: the delivery lead, and on a verification day the
    head of testing before it, the day's kind being dev-day.json's beside the queue (agents-day-budget.sh reads it
    too). A project with no such record, or one that cannot be read, has the delivery lead alone."""
    try:
        with open(os.path.join(os.path.dirname(QUEUE), "dev-day.json"), encoding="utf-8") as f:
            day = json.load(f)
    except (OSError, ValueError):
        day = None
    return ("head-of-testing", LEAD) if isinstance(day, dict) and day.get("kind") == "verification" else (LEAD,)


def lead():
    """(name, role) of the lead running the day: the first of lead_roles() someone on the roster holds."""
    return next(((holder(r), r) for r in lead_roles() if holder(r)), ("", LEAD))


def ledger(*args):
    """The ledger's output for `ledger-db.sh ARGS`, or None when it cannot be read (no such verb in this project's copy,
    or no ledger)."""
    try:
        out = subprocess.run(["bash", LEDGER_DB, *args], capture_output=True, text=True, timeout=30,
                             env={**os.environ, "HARNESS_PROJECT": PROJECT})
    except (OSError, subprocess.TimeoutExpired):
        return None
    return None if out.returncode else out.stdout


def holders(key):
    """Who holds ticket `key` in the ledger (`ledger-db.sh agent-tickets`: holder|id|status|park_kind rows); None when the
    ledger cannot say."""
    out = ledger("agent-tickets")
    if out is None:
        return None
    return [p[0] for p in (line.split("|") for line in out.splitlines()) if len(p) >= 2 and p[1] == key]


def signed_off(key, head):
    """The tester who signed ticket `key` off at `head`, from `ledger-db.sh verdicts KEY` ("sign-off SHA NAME (ROLE) ..."
    rows), else "". A project whose ledger has no verdicts verb has none."""
    for line in (ledger("verdicts", key) or "").splitlines():
        p = line.split()
        if len(p) >= 4 and p[0] == "sign-off" and SHA.match(p[1]) and (p[1].startswith(head) or head.startswith(p[1])) \
                and p[3].strip("()") in TESTERS:
            return p[2]
    return ""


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
                return s["name"].lstrip("/")
    return ""


def me():
    return os.environ.get("AGENT_NAME") or session_name()


def read():
    try:
        with open(QUEUE, encoding="utf-8") as f:
            q = json.load(f)
    except FileNotFoundError:
        return {"items": [], "notices": [], "next": 1}
    except ValueError:
        die(f"{QUEUE} is not JSON; fix or remove it")
    if not isinstance(q, dict) or not isinstance(q.get("items", []), list) or not isinstance(q.get("notices", []), list):
        die(f"{QUEUE} is not a review queue; fix or remove it")
    return {"next": 1, **q, "items": q.get("items", []), "notices": q.get("notices", [])}


def write(q, who):
    now = int(time.time())
    keep = DONE_DAYS * 86400
    old = [i for i in q["items"] if i.get("state") == "done" and now - i.get("closed", now) >= keep]
    if counted := [i for i in old if i.get("verdict") in ("clean", "findings")]:
        with open(GRADES_LOG, "a", encoding="utf-8") as f:
            f.writelines(json.dumps({k: i[k] for k in ("id", "kind", "key", "head", "taken_by", "closed", "verdict", "grades", "declined", "next_head") if k in i}) + "\n"
                         for i in counted)
    q.update(at=now, by=who,
             items=[i for i in q["items"] if i not in old],
             notices=[n for n in q["notices"] if now - n.get("at", now) < NOTICE_DAYS * 86400])
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(QUEUE), prefix=".review-queue.")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(q, f, indent=1, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, QUEUE)


def notify(q, to, text):
    if to:
        q["notices"].append({"id": f"{int(time.time())}-{len(q['notices'])}-{to}", "to": to, "text": f"{TAG} {text}", "at": int(time.time())})


def same_head(a, b):
    """One commit, however many characters of its sha each side keeps."""
    return bool(a and b) and (a.startswith(b) or b.startswith(a))


def graded(text, wrong=GRADES_HELP):
    """--grades' counts, {grade: count} with every grade in it, or an end with what they should be (wrong)."""
    out = dict.fromkeys(GRADES, 0)
    for part in (text or "").replace(" ", "").split(","):
        m = re.fullmatch(r"(\w+)=(\d{1,3})", part)
        if not m or m[1] not in out:
            die(wrong)
        out[m[1]] = int(m[2])
    return out if any(out.values()) else die(wrong)


def verdict_of(args):
    """(verdict, words, grades or None) from close's --clean "words", or --findings "words" --grades ...: the grades are
    needed with findings, and have no place in a clean verdict."""
    o = options(args, ("clean", "findings", "grades"))
    if ("clean" in o) == ("findings" in o):
        die('close needs an id and --clean "words" or --findings "words" --grades breaks=N,wrong=N,tidy=N,question=N')
    if "clean" in o:
        return ("clean", o["clean"], None) if "grades" not in o else die("a clean verdict has no findings to grade")
    return "findings", o["findings"], graded(o.get("grades"))


def grade_line(grades):
    """The line of counts that goes with a findings verdict's words."""
    return "Grades: " + ", ".join(f"{n} {g}" for g, n in grades.items() if n or g != "question") + "."


def followed(q, item):
    """A new request: the findings of its kind for its ticket (and pull request) that came before it are followed
    by its head."""
    for i in q["items"]:
        if i is not item and i["kind"] == item["kind"] and i["key"] == item["key"] and i.get("verdict") == "findings" and "next_head" not in i \
                and (not i.get("pr") or not item.get("pr") or i["pr"] == item["pr"]):
            i["next_head"] = item["head"]


def grades_report(since):
    """Each reviewer's closes since a time, with what their findings came to."""
    items = read()["items"]
    try:
        with open(GRADES_LOG, encoding="utf-8") as f:
            items = [json.loads(line) for line in f if line.strip()] + items
    except OSError:
        pass
    rows = {}
    for i in items:
        if i.get("verdict") in ("clean", "findings") and i.get("closed", 0) >= since and i.get("taken_by"):
            rows.setdefault((i["kind"], i["taken_by"]), []).append(i)
    # a declined count of one number, from before they were split by grade, is of no known grade
    no = lambda f, g: sum(i["declined"].get(g, 0) for i in f if isinstance(i.get("declined"), dict))
    heads = ["kind", "who", "clean", "findings", *GRADES, "ungraded", *(f"-{g}" for g in GRADES), "-unknown", "new head"]
    out = [heads]
    for (kind, who), its in sorted(rows.items(), key=lambda r: ([*KINDS].index(r[0][0]), r[0][1])):
        f = [i for i in its if i["verdict"] == "findings"]
        out.append([kind, who, len(its) - len(f), len(f), *(sum((i.get("grades") or {}).get(g, 0) for i in f) for g in GRADES),
                    sum(not i.get("grades") for i in f), *(no(f, g) for g in GRADES),
                    sum(i["declined"] for i in f if isinstance(i.get("declined"), int)),
                    sum(bool(i.get("next_head")) and not same_head(i["next_head"], i["head"]) for i in f)])
    wide = [max(len(str(r[c])) for r in out) for c in range(len(heads))]
    for r in out:
        print("  ".join(str(x).ljust(w) if c < 2 else str(x).rjust(w) for c, (x, w) in enumerate(zip(r, wide))).rstrip())
    print("findings to new head: findings verdicts, each grade's findings, verdicts with no grades, findings of each grade "
          "the lead declined (-unknown: grade not recorded), and verdicts a new head followed")


def find(q, ident):
    for item in q["items"]:
        if str(item.get("id")) == ident:
            return item
    die(f"no request {ident} in the queue ({QUEUE}, project {PROJECT}: run it from that project's checkout)")


def options(args, allowed):
    out, i = {}, 0
    while i < len(args):
        a = args[i]
        name = a[2:].replace("-", "_")
        if a.startswith("--") and name in allowed and i + 1 < len(args):
            out[name] = " ".join(args[i + 1].split())
            i += 2
        else:
            die(f"unexpected {a!r}")
    for k, v in out.items():
        if len(v) > LIMITS.get(k, 10_000):
            die(f"--{k.replace('_', '-')} is {len(v)} characters; keep it to {LIMITS[k]}: the pull request says the rest")
    return out


def brief(i):
    """The request as the reviewer reads it."""
    lines = [f"#{i['id']} {i['key']} for the {said(KINDS[i['kind']])}, from {i['by']}: {i.get('pr') or 'no pull request'} at {i['head']}",
             *([f"  Files: {i['files']}"] if i.get("files") else []), f"  Changed: {i['changed']}", f"  Read for: {i['read_for']}"]
    if i.get("owner"):
        lines.append(f"  The owner said: {i['owner']}")
    return "\n".join(lines)


def shadow_assess(item, who):
    """Starts assess-change.py on a code request, detached: it logs a suggestion and nothing else, and its failing never
    touches the request. It is started only while AGENT_ASSESSOR is 1."""
    if (os.environ.get("AGENT_ASSESSOR") or env_file_value(ROOT, "AGENT_ASSESSOR") or "").strip() != "1":
        return
    try:
        subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.realpath(__file__)), "assess-change.py"),
                          item["key"], item["pr"], item["head"], who], stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    except OSError:
        pass


GITHUB_PR = re.compile(r"github\.com/([^/]+/[^/]+)/pull/(\d+)")


def no_behaviour_change(*args):
    """(exit code, what it said) from team/no-behaviour-change.py beside this script, for this queue's project; 2 when
    it cannot run."""
    try:
        r = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.realpath(__file__)), "no-behaviour-change.py"), *args],
                           capture_output=True, text=True, timeout=180, env={**os.environ, "HARNESS_ROOT": ROOT})
    except (OSError, subprocess.TimeoutExpired) as e:
        return 2, str(e)
    return r.returncode, (r.stdout + r.stderr).strip()


def nothing_to_test(item, verdict):
    """Dies, changing nothing, unless a clean close of this code request may skip testing: a GitHub pull request's, the
    rule switched on, and the diff check agreeing at the request's head."""
    m = item["kind"] == "code" and GITHUB_PR.search(item.get("pr") or "")
    if not m:
        die(f"--nothing-to-test is for a code request on a GitHub pull request; #{item['id']} is unchanged")
    if verdict != "clean":
        die(f"--nothing-to-test goes with --clean; #{item['id']} is unchanged")
    if no_behaviour_change("--rule")[0] != 0:
        die(f"--nothing-to-test needs the code reviewer's optional rule nothing-to-test switched on, and it is off; "
            f"#{item['id']} is unchanged: close it without the flag, and testing runs")
    rc, words = no_behaviour_change("--pr", m.group(1), m.group(2), "--head", item["head"])
    if rc != 0:
        die(f"the diff check does not agree, so #{item['id']} is unchanged: close it without --nothing-to-test, and "
            f"testing runs.\n{words[:1500]}")


def where(i):
    """The request's pull request and head, as a notice names them."""
    return f"{i['pr']} at {i['head']}" if i.get("pr") else f"at {i['head']}"


def waited(i, now):
    m = (now - i.get("added", now)) // 60
    return f"{m // 60}h{m % 60:02d}m" if m >= 60 else f"{m}m"


def show(q, kind=None):
    now = int(time.time())
    for k in ([kind] if kind else list(KINDS)):
        items = [i for i in q["items"] if i["kind"] == k and i["state"] != "done"]
        print(f"{said(KINDS[k]).capitalize()} ({holder(KINDS[k]) or 'nobody'})")
        for i in items:
            state = {"waiting": "held" if i.get("held") else "waiting", "taken": f"taken by {i.get('taken_by', '')}",
                     "lead": "findings, with the lead"}[i["state"]]
            print(f"  #{i['id']}  {i['key']}  from {i['by']}, {waited(i, now)}  ({state})")
        if not items:
            print("  (empty)")


def waiting(q, kind):
    return [i for i in q["items"] if i["kind"] == kind and i["state"] == "waiting"]


def claim_holder(key):
    """Who holds ticket `key`'s claim, from `ledger-db.sh ticket-owner KEY` ("owner:NAME<TAB>..."), else "" (no owner,
    or a ledger that cannot say)."""
    out = ledger("ticket-owner", key) or ""
    first = out.split("\t", 1)[0].strip()
    return first[len("owner:"):] if first.startswith("owner:") else ""


def need(who, *roles, key=None):
    """Refuse `who` unless it holds one of `roles`; with `key`, an active agent holding that ticket's claim passes too
    (harness#532: the project office queues the review of its own PR)."""
    if key and role_of(who) and claim_holder(key) == who:
        return
    if role_of(who) not in roles:
        die(f"{who or 'this session'} is not the {' or '.join(said(r) for r in roles)} (agents/roster.json)")


def main(argv):
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return
    cmd, args = argv[0], argv[1:]
    if cmd == "list":
        if args and args[0] not in KINDS:
            die("list takes code or test")
        show(read(), args[0] if args else None)
        return
    if cmd == "grades":
        day = options(args, ("since",)).get("since", "1970-01-01")
        try:
            since = time.mktime(time.strptime(day, "%Y-%m-%d"))
        except ValueError:
            die(f"--since {day!r} is not a date like 2026-12-11")
        grades_report(since)
        return
    who = me()
    if not who:
        die("this is not a named Claude session (or set AGENT_NAME)")
    os.makedirs(os.path.dirname(QUEUE), exist_ok=True)
    with open(QUEUE + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        q = read()
        now = int(time.time())
        out = None
        if cmd == "add":
            if len(args) < 2 or args[0] not in KINDS or not KEY.match(args[1]):
                die("add needs code or test and a ticket id: team/review-queue.py add code ABC-123 --pr URL --head SHA ...")
            need(who, "developer", *TESTERS, key=args[1] if args[0] == "code" else None)
            o = options(args[2:], ("pr", "head", "changed", "read_for", "files", "owner"))
            needed = ("pr", "head", "changed", "read_for") if args[0] == "code" else ("head", "files", "changed", "read_for")
            missing = [f"--{k.replace('_', '-')}" for k in needed if not o.get(k)]
            if missing:
                die(f"add needs {', '.join(missing)}")
            if not SHA.match(o["head"]):
                die(f"--head {o['head']!r} is not a commit sha")
            if any(i["kind"] == args[0] and i["key"] == args[1] and i.get("pr", "") == o.get("pr", "") and i["head"] == o["head"]
                   and i["state"] != "done" for i in q["items"]):
                die(f"{args[1]} at {o['head']} is already in the queue for the {said(KINDS[args[0]])}")
            item = {"id": q["next"], "kind": args[0], "key": args[1], "pr": o.get("pr", ""), "head": o["head"], "files": o.get("files", ""), "changed": o["changed"],
                    "read_for": o["read_for"], "owner": o.get("owner", ""), "by": who, "added": now, "state": "waiting", "held": False}
            q["next"] += 1
            q["items"].append(item)
            followed(q, item)
            ahead = len(waiting(q, args[0])) - 1
            notify(q, holder(KINDS[args[0]]), f"A request is waiting for you ({ahead} ahead of it): {item['key']} from {who}. "
                                              f"Run `team/review-queue.py take {args[0]}` when you are free.")
            out = f"#{item['id']} added for the {said(KINDS[args[0]])}, {ahead} ahead of it"
            if args[0] == "code":
                shadow_assess(item, who)
        elif cmd == "take":
            if len(args) != 1 or args[0] not in KINDS:
                die("take needs code or test")
            need(who, KINDS[args[0]])
            item = next((i for i in q["items"] if i["kind"] == args[0] and i["state"] == "taken" and i.get("taken_by") == who), None)
            if not item:
                item = next((i for i in waiting(q, args[0]) if not i.get("held")), None)
                if not item:
                    print("nothing waiting")
                    return
                item.update(state="taken", taken_by=who, taken=now)
            out = brief(item) + f"\nClose it with: team/review-queue.py close {item['id']} --clean \"...\"  or  --findings \"...\" --grades breaks=N,wrong=N,tidy=N,question=N"
        elif cmd == "close":
            if not args:
                die("close needs a request id")
            item = find(q, args[0])
            need(who, KINDS[item["kind"]])
            if item["state"] not in ("taken", "waiting"):
                die(f"#{item['id']} is already closed")
            skip, to_lead = "--nothing-to-test" in args, "--lead" in args
            verdict, words, grades = verdict_of([a for a in args[1:] if a not in ("--nothing-to-test", "--lead")])
            if to_lead and (item["kind"] != "test" or verdict != "findings"):
                die(f"--lead is for a test request's findings, which go to the delivery lead with it; #{item['id']} is unchanged")
            if skip:
                nothing_to_test(item, verdict)
                item["nothing_to_test"] = True
            if grades:
                item["grades"] = grades
                words = f"{words}\n\n{grade_line(grades)}"
            # a test request's findings go to the tester who asked, unless one is breaks or a question, or --lead
            tester = verdict == "findings" and item["kind"] == "test" and not (to_lead or grades["breaks"] or grades["question"])
            item.update(verdict=verdict, words=words, closed=now, taken_by=item.get("taken_by") or who,
                        state="done" if verdict == "clean" or tester else "lead")
            to, role = lead()
            if tester:
                item.update(told="tester", passed=now, declined=dict.fromkeys(GRADES, 0))
                if not grades["wrong"]:
                    item["cleared_with_notes"] = True
                    notify(q, item["by"], f"{who}, as test reviewer, cleared your request on {item['key']} ({where(item)}) with "
                                          f"notes: {words} Fix them and run; do not send it again.")
                    out = f"#{item['id']} closed, cleared with notes; {item['by']} is told"
                else:
                    notify(q, item["by"], f"{who}, as test reviewer, has findings on your request on {item['key']} ({where(item)}): "
                                          f"{words} Fix them and send a new request (`team/review-queue.py add test`).")
                    out = f"#{item['id']} closed with findings; {item['by']}, who asked, is told"
            elif verdict == "findings":
                if item["kind"] == "test":
                    item["told"] = "lead"
                notify(q, to, f"{who}, as {said(KINDS[item['kind']])}, has findings on {item['key']} ({where(item)}): "
                                f"{words} When you have decided and passed them on, run `team/review-queue.py passed {item['id']}`, with --declined breaks=N,wrong=N,tidy=N,question=N for any you did not pass on for a change.")
                out = f"#{item['id']} closed with findings; the {said(role)} is told"
            elif skip:
                notify(q, to, f"{who}, as code reviewer, approved {item['key']} ({where(item)}) with nothing to test: the "
                                f"diff check agrees it changes no behaviour, so it needs no tester's sign-off and is ready "
                                f"to arm. {words}")
                out = f"#{item['id']} closed clean with nothing to test; the {said(role)} is told it is ready to arm"
            elif item["kind"] == "code":
                signer = signed_off(item["key"], item["head"])
                held = holders(item["key"]) if not signer else []
                tester = next((n for n, r in roster() if r in TESTERS and n in (held or [])), "")
                if signer:
                    notify(q, to, f"{who}, as code reviewer, approved {item['key']} ({where(item)}) with nothing to "
                                    f"decide, and {signer} has signed it off at that head: it is ready to arm.")
                    out = (f"#{item['id']} closed clean; {signer} signed it off at {item['head'][:9]}, so the {said(role)} "
                           f"is told it is ready to arm")
                elif tester:
                    notify(q, tester, f"{who}, as code reviewer, approved {item['key']} ({where(item)}) with nothing to "
                                      f"decide: {words} It is your turn to test it.")
                    out = f"#{item['id']} closed clean; {tester}, as tester, is told it is their turn"
                elif held is None:
                    notify(q, to, f"{who}, as code reviewer, approved {item['key']} ({where(item)}) with nothing to "
                                    f"decide. The ledger could not say who holds it or whether a tester signed it off: "
                                    f"route it.")
                    out = (f"#{item['id']} closed clean; the ledger could not say who holds {item['key']}, so the "
                           f"{said(role)} is told to route it")
                else:
                    notify(q, to, f"{who}, as code reviewer, approved {item['key']} ({where(item)}) and no tester holds "
                                    f"the ticket: it is ready for one.")
                    out = f"#{item['id']} closed clean; no tester holds {item['key']}, so the {said(role)} is told it needs one"
            else:
                notify(q, item["by"], f"{who}, as test reviewer, cleared your request on {item['key']} with nothing to change: {words} "
                                      f"Carry on.")
                out = f"#{item['id']} closed clean; {item['by']} is told"
        elif cmd == "untake":
            if len(args) != 1:
                die("untake needs a request id")
            item = find(q, args[0])
            if who != item.get("taken_by"):
                need(who, *lead_roles())
            if item["state"] != "taken":
                die(f"#{item['id']} is not taken")
            was = item.get("taken_by", "")
            for k in ("taken_by", "taken"):
                item.pop(k, None)
            item["state"] = "waiting"
            if was and was != who:
                notify(q, was, f"{who} gave #{item['id']} ({item['key']}) back to the queue: it is not yours. Leave it.")
            out = f"#{item['id']} back to waiting" + (f"; {was} is told" if was and was != who else "")
        elif cmd in ("up", "down", "hold", "release", "passed"):
            if not args or len(args) != 1 and cmd != "passed":
                die(f"{cmd} needs a request id")
            item = find(q, args[0])
            need(who, *lead_roles())
            if cmd == "passed":
                if item["state"] != "lead":
                    die(f"#{item['id']} has no findings waiting on the lead")
                had, no = item.get("grades"), options(args[1:], ("declined",)).get("declined")
                if no is not None:
                    why = "--declined is how many of each grade were not passed on, as breaks=N,wrong=N,tidy=N,question=N" + \
                          (f"; #{item['id']} had {grade_line(had)[8:-1]}" if had else "") + ". Leave it out when all went on"
                    no = graded(no, why)
                    if had and any(no[g] > had[g] for g in GRADES):
                        die(why)
                item.update(state="done", passed=now, declined=no or dict.fromkeys(GRADES, 0))
            elif cmd in ("hold", "release"):
                item["held"] = cmd == "hold"
            else:
                if item["state"] != "waiting":
                    die(f"#{item['id']} is not waiting")
                same = waiting(q, item["kind"])
                j = same.index(item) + (-1 if cmd == "up" else 1)
                if 0 <= j < len(same):
                    a, b = q["items"].index(item), q["items"].index(same[j])
                    q["items"][a], q["items"][b] = q["items"][b], q["items"][a]
        elif cmd == "drop":
            if len(args) not in (1, 2) or args[1:] not in ([], ["--taken"]):
                die("drop needs a request id, and --taken for one a reviewer has taken")
            item = find(q, args[0])
            if who != item["by"]:
                need(who, *lead_roles())
            if item["state"] == "done":
                die(f"#{item['id']} is already closed")
            if item["state"] == "taken" and args[1:] != ["--taken"]:
                die(f"#{item['id']} is taken by {item.get('taken_by', '')}, who may be reviewing it now: ask them, or run "
                    f"`team/review-queue.py drop {item['id']} --taken`, which tells them to stop")
            q["items"].remove(item)
            if item["state"] == "taken":
                notify(q, item.get("taken_by"), f"{who} dropped #{item['id']}, on {item['key']} ({where(item)}), while you had it: "
                                                f"it is no longer wanted. Stop reviewing it and do not close it.")
                out = f"#{item['id']} dropped; {item.get('taken_by', '')}, who had taken it, is told to stop"
        else:
            die(f"no command {cmd!r}; see team/review-queue.py --help")
        write(q, who)
    if out:
        print(out)
    else:
        show(q)
    if cmd == "add":
        reopen(args[1])


def reopen(key):
    """A request for work the work queue has in Done, and nowhere else, puts it back in Now (work-queue.py reopen):
    more work is being done on it. A queue that cannot be written is warned of; the request stands."""
    try:
        r = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.realpath(__file__)), "work-queue.py"), "reopen", key],
                           capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        r = None
    if r is None or r.returncode != 0:
        print(f"review-queue: the work queue was not updated; if {key} is in Done, put it back in Now", file=sys.stderr)
    elif r.stdout.strip():
        print(f"work queue: {r.stdout.strip()}")


if __name__ == "__main__":
    main(sys.argv[1:])
