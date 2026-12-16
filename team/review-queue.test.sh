#!/usr/bin/env bash
# Tests the review queue: requests in the fixed form, the reviewer's take and close, who each verdict wakes, the
# delivery lead's order and hold, and agents_web serving the file to its Work pane. Every input is written here;
# nothing live is read: the roster is written here and the ledger is a stand-in.
#
#   bash team/review-queue.test.sh
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
cat > "$T/roster.json" <<'JSON'
{"agents": [
 {"name": "Lead", "role": "delivery-lead", "status": "active"},
 {"name": "Dev", "role": "developer", "status": "active"},
 {"name": "Tess", "role": "tester", "status": "active"},
 {"name": "Tam", "role": "tester", "status": "active"},
 {"name": "Rev", "role": "code-reviewer", "status": "active"},
 {"name": "Tre", "role": "test-reviewer", "status": "active"},
 {"name": "Po", "role": "project-office", "status": "active"},
 {"name": "Hot", "role": "head-of-testing", "status": "active"},
 {"name": "Gone", "role": "tester", "status": "retired"}]}
JSON
# the ledger stand-in: `agent-tickets` prints the rows in $T/held, holder|id|status|park_kind; `verdicts KEY` prints
# $T/verdicts-KEY when there is one, else fails as a ledger with no such verb does
printf '#!/usr/bin/env bash\n[ "$1" = agent-tickets ] && exec cat "%s/held"\n[ "$1" = verdicts ] && exec cat "%s/verdicts-$2"\nexit 1\n' "$T" "$T" > "$T/ledger-db.sh"
: > "$T/held"
HOME="$T" python3 - "$HERE" "$T" <<'EOF'
import json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
here, T = sys.argv[1], sys.argv[2]
Q = os.path.join(T, "q", "review-queue.json")
ENV = {"HOME": T, "AGENT_REVIEW_QUEUE": Q, "ROSTER_FILE": os.path.join(T, "roster.json"), "LEDGER_DB": os.path.join(T, "ledger-db.sh")}

fails = 0
def expect(what, got, want):
    global fails
    if got == want:
        print("ok  ", what)
    else:
        print("FAIL", what, f"\n     got {got!r}, want {want!r}")
        fails += 1

def rq(*args, who="Dev"):
    return subprocess.run([os.path.join(here, "review-queue.py"), *args], capture_output=True, text=True,
                          env={**os.environ, **ENV, "AGENT_NAME": who})

def q():
    return json.load(open(Q))

def notices(to):
    return [n["text"] for n in q()["notices"] if n["to"] == to]

def add(kind, key, head, who="Dev", **more):
    args = ["add", kind, key, "--pr", f"https://x/pr/{key}", "--head", head, "--changed", "the thing", "--read-for", "the risk"]
    for k, v in more.items():
        args += [f"--{k.replace('_', '-')}", v]
    return rq(*args, who=who)

r = add("code", "AB-1", "abc1234", owner="keep it small")
expect("a developer adds a request for the code reviewer", (r.returncode, r.stdout.strip()), (0, "#1 added for the code reviewer, 0 ahead of it"))
expect("the code reviewer is woken with it", len(notices("Rev")), 1)
expect("and the notice says it is the queue's, not the owner's, and how to take it",
       notices("Rev")[0].startswith("[review-queue, not the owner] A request is waiting for you (0 ahead of it): AB-1 from Dev.")
       and "team/review-queue.py take code" in notices("Rev")[0], True)
expect("the lead is not woken by a request", notices("Lead"), [])
expect("the same pull request at the same head is refused", add("code", "AB-1", "abc1234").returncode, 1)
expect("a field over its limit is refused, naming the limit",
       ("keep it to 400" in add("code", "AB-2", "abc9999", changed="x" * 401).stderr), True)
expect("a request missing the form's fields is refused",
       "needs --head" in rq("add", "code", "AB-2", "--pr", "u", "--changed", "c", "--read-for", "r").stderr, True)
expect("a head that is not a sha is refused", add("code", "AB-2", "main").returncode, 1)
expect("a reviewer cannot add", add("code", "AB-2", "abc5678", who="Rev").returncode, 1)
expect("a retired agent cannot add", add("code", "AB-2", "abc5678", who="Gone").returncode, 1)
expect("a test request needs the plan and tests", "needs --files" in add("test", "AB-3", "def5678", who="Tess").stderr, True)
expect("a tester can add, for the test reviewer, with no pull request",
       rq("add", "test", "AB-3", "--head", "def5678", "--files", "plan.md, a.spec.ts", "--changed", "c", "--read-for", "r", who="Tess").returncode, 0)
add("code", "AB-2", "abc5678")
add("code", "AB-4", "abc4444")

expect("only the delivery lead reorders", rq("up", "3", who="Dev").returncode, 1)
rq("up", "4", who="Lead")
expect("up moves a request one place among its kind's waiting", [i["id"] for i in q()["items"] if i["kind"] == "code"], [1, 4, 3])
rq("hold", "1", who="Lead")
expect("only the code reviewer takes code requests", rq("take", "code", who="Tre").returncode, 1)
r = rq("take", "code", who="Rev")
expect("take skips a held request and prints the next in full",
       r.stdout.splitlines()[:3], ["#4 AB-4 for the code reviewer, from Dev: https://x/pr/AB-4 at abc4444", "  Changed: the thing", "  Read for: the risk"])
expect("take again gives the one in hand", rq("take", "code", who="Rev").stdout.splitlines()[0].startswith("#4 "), True)

# A clean code review with a tester holding the ticket in the ledger: the tester is told, the lead is not.
open(os.path.join(T, "held"), "w").write("Dev|AB-4|in_progress|\nTam|AB-4|in_progress|\nTess|AB-9|in_progress|\n")
r = rq("close", "4", "--clean", "approved, no findings", who="Rev")
expect("a clean close tells the tester holding the ticket", r.stdout.strip(), "#4 closed clean; Tam, as tester, is told it is their turn")
expect("in a notice to the tester", len(notices("Tam")), 1)
expect("and wakes no lead", notices("Lead"), [])
expect("a closed request cannot be closed again", rq("close", "4", "--clean", "x", who="Rev").returncode, 1)

# A clean code review with the ledger unreadable: the lead is told it needs a tester.
open(os.path.join(T, "ledger-db.sh"), "w").write("#!/usr/bin/env bash\nexit 3\n")
rq("release", "1", who="Lead")
rq("take", "code", who="Rev")
r = rq("close", "1", "--clean", "approved", who="Rev")
expect("with the ledger unreadable, the lead is told to route it, and not that no tester holds it",
       (r.returncode, len(notices("Lead")), r.stdout.strip()),
       (0, 1, "#1 closed clean; the ledger could not say who holds AB-1, so the delivery lead is told to route it"))
expect("a request that is not in the queue names the queue file it read",
       Q in rq("passed", "99", who="Lead").stderr, True)

# Findings go to the lead, who passes them on.
rq("take", "code", who="Rev")
r = rq("close", "3", "--findings", "two findings on the PR", "--grades", "breaks=1, tidy=1", who="Rev")
expect("findings wake the lead with the words and the grades", "two findings on the PR\n\nGrades: 1 breaks, 0 wrong, 1 tidy. When" in notices("Lead")[-1], True)
expect("and wait on the lead", [i["state"] for i in q()["items"] if i["id"] == 3], ["lead"])
expect("only the lead marks them passed on", rq("passed", "3", who="Rev").returncode, 1)
rq("passed", "3", who="Lead")
expect("passed closes them", [i["state"] for i in q()["items"] if i["id"] == 3], ["done"])

# A clean test review goes back to whoever asked.
rq("take", "test", who="Tre")
expect("the test reviewer's take shows the files", "  Files: plan.md, a.spec.ts" in rq("take", "test", who="Tre").stdout.splitlines(), True)
r = rq("close", "2", "--clean", "cleared, no changes", who="Tre")
expect("a clean test review tells the tester who asked", (r.stdout.strip(), len(notices("Tess"))), ("#2 closed clean; Tess is told", 1))

expect("nothing waiting says so", rq("take", "test", who="Tre").stdout.strip(), "nothing waiting")
add("code", "AB-5", "abc5555")
expect("someone else cannot drop a request", rq("drop", "5", who="Tess").returncode, 1)
expect("the requester can drop their own", rq("drop", "5", who="Dev").returncode, 0)
# A request a reviewer has taken is not dropped from under them: the drop is refused unless --taken says so,
# and then the reviewer is told to stop.
add("code", "AB-6", "abc6666")
rq("take", "code", who="Rev")
before = len(notices("Rev"))
r = rq("drop", "6", who="Lead")
expect("dropping a taken request is refused and says who has it", (r.returncode, "taken by Rev" in r.stderr + r.stdout), (1, True))
expect("and it is still taken", [i["state"] for i in q()["items"] if i["id"] == 6], ["taken"])
r = rq("drop", "6", "--taken", who="Lead")
expect("with --taken it is dropped and the taker told", (r.returncode, r.stdout.strip(), [i for i in q()["items"] if i["id"] == 6]),
       (0, "#6 dropped; Rev, who had taken it, is told to stop", []))
expect("the taker's notice says stop", len(notices("Rev")) == before + 1 and "Stop reviewing it" in notices("Rev")[-1], True)
expect("a waiting request still drops with no flag", (add("code", "AB-7", "abc7777").returncode, rq("drop", "7", who="Dev").returncode), (0, 0))
expect("drop refuses a stray flag", rq("drop", "7", "--force", who="Dev").returncode, 1)
add("code", "AB-6b", "abc6b66")
n6 = q()["items"][-1]["id"]
rq("take", "code", who="Rev")
expect("someone else cannot untake a request", rq("untake", str(n6), who="Tess").returncode, 1)
r = rq("untake", str(n6), who="Lead")
it = next(i for i in q()["items"] if i["id"] == n6)
expect("the lead untakes one taken by mistake: back to waiting, its taker told",
       (r.stdout.strip(), it["state"], "taken_by" in it, f"gave #{n6} (AB-6b) back" in notices("Rev")[-1]), (f"#{n6} back to waiting; Rev is told", "waiting", False, True))
expect("  and one not taken is refused", rq("untake", str(n6), who="Lead").returncode, 1)
rq("take", "code", who="Rev")
expect("the taker can untake its own", rq("untake", str(n6), who="Rev").stdout.strip(), f"#{n6} back to waiting")
rq("drop", str(n6), who="Dev")
expect("an unnamed session is refused", subprocess.run([os.path.join(here, "review-queue.py"), "take", "code"], capture_output=True,
       env={k: v for k, v in os.environ.items() if k not in ("AGENT_NAME", "CLAUDE_CODE_SESSION_ID")} | ENV).returncode, 1)

# A verification day (dev-day.json beside the queue): the head of testing has the lead's say and gets its notices.
DAY = os.path.join(os.path.dirname(Q), "dev-day.json")
def day(text):
    open(DAY, "w").write(text)
add("code", "AB-70", "abc7070")
add("code", "AB-71", "abc7071")
i70, i71 = [str(i["id"]) for i in q()["items"] if i["key"] in ("AB-70", "AB-71")]
def state(ident):
    return [i["state"] for i in q()["items"] if str(i["id"]) == ident]
for what, text in (("with no day recorded", None), ("on a development day", '{"kind": "development"}'),
                   ("with a day record that is not JSON", "verification"), ("with a day record that is not an object", '["verification"]')):
    if text is not None:
        day(text)
    expect(f"{what}, the head of testing is refused the lead's verbs", rq("hold", i71, who="Hot").returncode, 1)
day('{"kind": "verification"}')
lead0, hot0 = len(notices("Lead")), len(notices("Hot"))
r = rq("close", i70, "--findings", "a finding that day", "--grades", "wrong=1", who="Rev")
expect("on a verification day findings go to the head of testing, and not the delivery lead",
       (r.stdout.strip(), len(notices("Hot")) - hot0, len(notices("Lead")) - lead0),
       (f"#{i70} closed with findings; the head of testing is told", 1, 0))
expect("a developer still cannot pass them on", rq("passed", i70, who="Dev").returncode, 1)
expect("a refusal names both roles", "the head of testing or delivery lead" in rq("passed", i70, who="Dev").stderr, True)
expect("the head of testing passes them on", (rq("passed", i70, who="Hot").returncode, state(i70)), (0, ["done"]))
expect("it can hold and release", [rq(v, i71, who="Hot").returncode for v in ("hold", "release")], [0, 0])
expect("it can move a request", [rq(v, i71, who="Hot").returncode for v in ("up", "down")], [0, 0])
expect("the delivery lead still can", rq("hold", i71, who="Lead").returncode, 0)
expect("it can drop somebody else's", (rq("drop", i71, who="Hot").returncode, state(i71)), (0, []))
os.remove(DAY)

# A clean code review on a ticket a tester has already signed off at the request's head (#7155: Jezzy signed 7069 off
# ten minutes before Addy's approve, and the queue said no tester held it): the lead is told it is ready to arm.
ldb = "#!/usr/bin/env bash\n[ \"$1\" = agent-tickets ] && exec cat %s/held\n[ \"$1\" = verdicts ] && exec cat %s/verdicts-$2\nexit 1\n" % (T, T)
open(os.path.join(T, "ledger-db.sh"), "w").write(ldb)
open(os.path.join(T, "held"), "w").write("Tam|AB-8|in_progress|\n")
open(os.path.join(T, "verdicts-AB-8"), "w").write(
    "approval abc8888000000000000000000000000000000000 Rev (code-reviewer) 2026-11-26 15:45:19Z pr #8  — approve\n"
    "sign-off abc8888000000000000000000000000000000000 Tess (tester) 2026-11-26 15:43:29Z  — signed\n")
n8 = add("code", "AB-8", "abc8888").stdout.split()[0]
rq("take", "code", who="Rev")
lead0, tam0 = len(notices("Lead")), len(notices("Tam"))
r = rq("close", n8[1:], "--clean", "approved", who="Rev")
expect("a sign-off at the head: the lead is told it is ready to arm",
       (r.stdout.strip(), len(notices("Lead")) - lead0, "ready to arm" in notices("Lead")[-1]),
       (f"{n8} closed clean; Tess signed it off at abc8888, so the delivery lead is told it is ready to arm", 1, True))
expect("and the tester holding it is not told it is their turn", len(notices("Tam")), tam0)
# A sign-off at an older head is not this head's: the tester holding the ticket is told, as before.
open(os.path.join(T, "verdicts-AB-8"), "w").write(
    "sign-off 1111111000000000000000000000000000000000 Tess (tester) 2026-11-26 15:10:02Z  — older head\n")
n9 = add("code", "AB-8", "abc8889").stdout.split()[0]
rq("take", "code", who="Rev")
r = rq("close", n9[1:], "--clean", "approved", who="Rev")
expect("a sign-off at another head does not count", r.stdout.strip(), f"{n9} closed clean; Tam, as tester, is told it is their turn")

# Twelve requests added at once all land.
with ThreadPoolExecutor(12) as ex:
    list(ex.map(lambda n: add("code", f"CD-{n}", f"{n:07x}"), range(12)))
expect("requests added at once all land, each with its own id",
       len({i["id"] for i in q()["items"] if i["key"].startswith("CD-")}), 12)

# One project, whichever worktree or path it is run from: a project's team/ is a symlink to the harness's and each
# agent works in a linked worktree, and neither may split the queue or lose the roster.
def resolved(cwd, script):
    env = {k: v for k, v in os.environ.items() if k not in ("HARNESS_ROOT", "HARNESS_PROJECT", "AGENT_REVIEW_QUEUE", "ROSTER_FILE")}
    r = subprocess.run([sys.executable, "-c", "import runpy, sys; g = runpy.run_path(sys.argv[1], run_name='probe'); print(g['QUEUE'], g['ROSTER'])", script],
                       cwd=cwd, env=env | {"HOME": T}, capture_output=True, text=True)
    return r.stdout.split()
proj = os.path.join(T, "proj")
git = lambda *a: subprocess.run(["git", "-C", proj, *a], capture_output=True, text=True, check=True)
os.makedirs(os.path.join(proj, "agents"))
open(os.path.join(proj, "agents", "roster.json"), "w").write("{}")
git("init", "-q"); git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x")
wt = os.path.join(T, "proj-dev")
git("worktree", "add", "-q", "--detach", wt)
os.symlink(here, os.path.join(wt, "team"))
want = [os.path.join(T, ".local/state/proj/review-queue.json"), os.path.join(proj, "agents/roster.json")]
expect("from a worktree, by its team/ symlink: the main checkout's queue and roster",
       resolved(wt, os.path.join(wt, "team", "review-queue.py")), want)
expect("from a worktree, by the harness's own path: the same", resolved(wt, os.path.join(here, "review-queue.py")), want)
expect("from the main checkout: the same", resolved(proj, os.path.join(here, "review-queue.py")), want)
open(os.path.join(proj, "harness.env"), "w").write('HARNESS_PROJECT="named"\n')
expect("harness.env names the project", resolved(wt, os.path.join(here, "review-queue.py"))[0], os.path.join(T, ".local/state/named/review-queue.json"))

# harness#532: an active agent holding a ticket's claim queues the code review of its own PR, whatever its role
# (`ledger-db.sh ticket-owner KEY` prints "owner:NAME<TAB>stood-down-by:"); nobody else gains anything.
open(os.path.join(T, "ledger-db.sh"), "w").write(
    "#!/usr/bin/env bash\n[ \"$1\" = ticket-owner ] && [ -f %s/owner-$2 ] && exec cat %s/owner-$2\nexit 1\n" % (T, T))
for k, o in (("PO-1", "Po"), ("PO-2", "Dev"), ("PO-3", "Gone"), ("PO-5", "Pox")):
    open(os.path.join(T, f"owner-{k}"), "w").write(f"owner:{o}\tstood-down-by:\n")
r = add("code", "PO-1", "a1b2c3d", who="Po")
expect("the project office holding the claim adds its code review", (r.returncode, "added for the code reviewer" in r.stdout), (0, True))
r = add("code", "PO-2", "a1b2c3d", who="Po")
expect("…but not for a ticket somebody else holds", (r.returncode, "is not the developer or tester" in r.stderr), (1, True))
r = rq("add", "test", "PO-1", "--head", "a1b2c3d", "--files", "f", "--changed", "c", "--read-for", "r", who="Po")
expect("…and not a test review, which stays the tester's", r.returncode, 1)
r = add("code", "PO-3", "a1b2c3d", who="Gone")
expect("a retired agent left holding a claim is refused", r.returncode, 1)
r = add("code", "PO-4", "a1b2c3d", who="Po")
expect("a ledger that cannot say who holds it refuses", r.returncode, 1)
r = add("code", "PO-5", "a1b2c3d", who="Po")
expect("an owner whose name only starts with the caller's is not the caller", r.returncode, 1)

# agents_web serves the file to the Work pane.
# every finding has a grade, and what came of it is counted
QG = os.path.join(T, "graded", "review-queue.json")
def rg(*args, who="Rev"):
    return subprocess.run([sys.executable, os.path.join(here, "review-queue.py"), *args], capture_output=True, text=True,
                          env={**os.environ, **ENV, "AGENT_REVIEW_QUEUE": QG, "AGENT_NAME": who})
def gq(head, key="AB-30"):
    return rg("add", "code", key, "--pr", "https://x/pr/" + key, "--head", head, "--changed", "c", "--read-for", "r", who="Dev")
qg = lambda: json.load(open(QG))["items"]
gq("aaa1111")
for what, more in (("with no grades", []), ("with every grade at 0", ["--grades", "breaks=0,tidy=0"]), ("with a grade that is none of them", ["--grades", "major=1"]),
                   ("with a count that is no number", ["--grades", "breaks=two"])):
    r = rg("close", "1", "--findings", "two", *more)
    expect(f"findings {what} are refused, saying what each grade is", (r.returncode, "breaks fails in production" in r.stderr, qg()[0]["state"]), (1, True, "waiting"))
expect("a clean verdict takes none", (rg("close", "1", "--clean", "ok", "--grades", "tidy=1").returncode, qg()[0]["state"]), (1, "waiting"))
rg("close", "1", "--grades", "breaks=1,tidy=2", "--findings", "three")
expect("the counts are kept, a grade left out being none", qg()[0]["grades"], {"breaks": 1, "wrong": 0, "tidy": 2, "question": 0})
gq("aaa1111", "AB-31"); rg("close", "2", "--findings", "one", "--grades", "question=1")
gq("bbb2222")
expect("a new request puts its head on the ticket's findings before it, and on no other ticket's", [i.get("next_head") for i in qg()], ["bbb2222", None, None])
rg("close", "3", "--clean", "ok")
for what, no in (("more of a grade than it had", "tidy=3"), ("a grade it had none of", "wrong=1"), ("a number with no grade", "1")):
    r = rg("passed", "1", "--declined", no, who="Lead")
    expect(f"{what} cannot be declined", (r.returncode, "had 1 breaks, 0 wrong, 2 tidy" in r.stderr, qg()[0]["state"]), (1, True, "lead"))
rg("passed", "1", "--declined", "tidy=1", who="Lead")
rg("passed", "2", who="Lead")
expect("--declined left out is none declined", qg()[1]["declined"], {"breaks": 0, "wrong": 0, "tidy": 0, "question": 0})
def report(*args):
    return [l.split() for l in rg("grades", *args, who="").stdout.splitlines()[1:-1]]
WANT = [["code", "Rev", "1", "2", "1", "0", "2", "1", "0", "0", "0", "1", "0", "0", "1"]]
expect("grades counts them: clean, findings, each grade, ungraded, declined by grade, followed by a new head", report(), WANT)
old = json.load(open(QG))
for i in old["items"]:
    if i["state"] == "done" and i["id"] != 2:
        i["closed"] -= 15 * 86400
json.dump(old, open(QG, "w"))
gq("ccc3333", "AB-32")
expect("  those the queue no longer keeps are still counted", ([i["id"] for i in qg()], report()), ([2, 4], WANT))
import datetime
expect("  from a date on", report("--since", datetime.date.today().isoformat()), [["code", "Rev", "0", "1", "0", "0", "0", "1", "0", "0", "0", "0", "0", "0", "0"]])
old = json.load(open(QG)); old["items"][0]["declined"] = 1; json.dump(old, open(QG, "w"))
expect("  a declined count from before the split is of no known grade", report("--since", datetime.date.today().isoformat())[0][-6:], ["0", "0", "0", "0", "1", "0"])
expect("  and a date that is not one is refused", rg("grades", "--since", "Friday").returncode, 1)

import importlib.machinery, importlib.util
os.environ.update(HOME=T, AGENT_REVIEW_QUEUE=Q)
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("aw", os.path.join(here, "lib", "agents_web.py"))
spec = importlib.util.spec_from_loader("aw", loader)
aw = importlib.util.module_from_spec(spec)
loader.exec_module(aw)
got = aw.review_queue()
expect("agents_web serves the queue", len(got.get("items", [])), len(q()["items"]))

# Nothing to test: a clean code verdict with --nothing-to-test, which the real no-behaviour-change.py checks on a pull
# request read through a stand-in gh, from a throwaway project's clone (HARNESS_ROOT).
R9 = os.path.join(T, "proj9")
os.makedirs(R9)
def g9(*a):
    return subprocess.run(["git", "-C", R9, *a], capture_output=True, text=True, check=True,
                          env={**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"}).stdout.strip()
g9("init", "-q", "-b", "main"); g9("config", "user.name", "t"); g9("config", "user.email", "t@t")
g9("remote", "add", "origin", "https://github.com/o/r.git")
open(os.path.join(R9, "a.js"), "w").write("const a = 1; // one\n")
g9("add", "."); g9("commit", "-qm", "base")
BASE9 = g9("rev-parse", "HEAD")
open(os.path.join(R9, "a.js"), "w").write("const a = 1; // the first\n")
g9("commit", "-qam", "comment")
QUIET9 = g9("rev-parse", "HEAD")
open(os.path.join(R9, "a.js"), "w").write("const a = 2; // the first\n")
g9("commit", "-qam", "code")
LOUD9 = g9("rev-parse", "HEAD")
BIN9 = os.path.join(T, "bin9")
os.makedirs(BIN9)
HEAD9 = os.path.join(T, "head9")
open(os.path.join(BIN9, "gh"), "w").write(f'#!/usr/bin/env bash\n[ "$2" = repos/o/r/pulls/9 ] || exit 9\n'
                                         f'printf \'{{"head": {{"sha": "%s"}}, "base": {{"sha": "{BASE9}", "ref": "main"}}}}\\n\' "$(cat {HEAD9})"\n')
os.chmod(os.path.join(BIN9, "gh"), 0o755)
LOCAL9 = os.path.join(R9, ".claude", "local", "code-reviewer.md")
os.makedirs(os.path.dirname(LOCAL9))
def rule9(on):
    open(LOCAL9, "w").write("<!-- optionals:start: x -->\n" + ("<!-- optional: nothing-to-test -->\n## Rule\n" if on else "<!-- optional-off: nothing-to-test -->\n") + "<!-- optionals:end -->\n")
Q9 = os.path.join(T, "q9", "review-queue.json")
def rq9(*args, who="Dev"):
    return subprocess.run([sys.executable, os.path.join(here, "review-queue.py"), *args], capture_output=True, text=True,
                          env={**os.environ, **ENV, "AGENT_REVIEW_QUEUE": Q9, "AGENT_NAME": who, "HARNESS_ROOT": R9,
                               "PATH": BIN9 + os.pathsep + os.environ["PATH"]})
def q9():
    return json.load(open(Q9))
PR9 = "https://github.com/o/r/pull/9"
def code9(head):
    open(HEAD9, "w").write(head + "\n")
    rq9("add", "code", "AB-40", "--pr", PR9, "--head", head[:12], "--changed", "c", "--read-for", "r")
    return max(i["id"] for i in q9()["items"])
def unchanged9(i, r):
    item = next(x for x in q9()["items"] if x["id"] == i)
    return (r.returncode, item["state"], "verdict" in item, [n["to"] for n in q9()["notices"] if "approved" in n["text"]])
open(os.path.join(T, "held"), "w").write("Tess|AB-40|in_progress|\n")
rule9(False)
i = code9(QUIET9)
r = rq9("close", str(i), "--clean", "comment only", "--nothing-to-test", who="Rev")
expect("nothing to test: refused while the optional rule is off, and nothing is closed or told",
       (unchanged9(i, r), "switched on, and it is off" in r.stderr), ((1, "waiting", False, []), True))
rule9(True)
r = rq9("close", str(i), "--clean", "comment only", "--nothing-to-test", who="Tess")
expect("nothing to test: refused when the closer is not the code reviewer", unchanged9(i, r), (1, "waiting", False, []))
r = rq9("close", str(i), "--findings", "x", "--grades", "tidy=1", "--nothing-to-test", who="Rev")
expect("nothing to test: refused with findings", (unchanged9(i, r), "goes with --clean" in r.stderr), ((1, "waiting", False, []), True))
rq9("add", "test", "AB-40", "--head", "abc1234", "--files", "plan", "--changed", "c", "--read-for", "r", who="Tess")
t9 = max(x["id"] for x in q9()["items"])
r = rq9("close", str(t9), "--clean", "fine", "--nothing-to-test", who="Tre")
expect("nothing to test: refused on a test reviewer's request", (r.returncode, "for a code request on a GitHub pull request" in r.stderr,
       next(x for x in q9()["items"] if x["id"] == t9)["state"]), (1, True, "waiting"))
rq9("drop", str(t9), who="Tess")
open(HEAD9, "w").write(LOUD9 + "\n")
r = rq9("close", str(i), "--clean", "comment only", "--nothing-to-test", who="Rev")
expect("nothing to test: refused when the pull request has moved past the request's head", (unchanged9(i, r)[:3], "is at" in r.stderr), ((1, "waiting", False), True))
j = code9(LOUD9)
r = rq9("close", str(j), "--clean", "looks harmless", "--nothing-to-test", who="Rev")
expect("nothing to test: refused when the diff check finds code changed, naming the file",
       (unchanged9(j, r)[:3], "a.js: code changed" in r.stderr, "close it without --nothing-to-test" in r.stderr), ((1, "waiting", False), True, True))
open(HEAD9, "w").write(QUIET9 + "\n")
rq9("drop", str(j))
r = rq9("close", str(i), "--clean", "comment only", "--nothing-to-test", who="Rev")
item = next(x for x in q9()["items"] if x["id"] == i)
expect("nothing to test: the diff check agreeing closes it clean, marked", (r.returncode, item["state"], item["verdict"], item.get("nothing_to_test")),
       (0, "done", "clean", True))
expect("  and tells the lead it is ready to arm, not the tester holding it",
       ([n["to"] for n in q9()["notices"] if "nothing to test" in n["text"] and "ready to arm" in n["text"]],
        [n["to"] for n in q9()["notices"] if "your turn to test" in n["text"]], r.stdout.strip().startswith(f"#{i} closed clean with nothing to test")),
       (["Lead"], [], True))
os.environ["AGENT_REVIEW_QUEUE"] = Q9
expect("  and agents_web serves the Reviews pane its mark", {x["id"]: x["nothing"] for x in aw.review_queue()["items"]}, {i: True})
os.environ["AGENT_REVIEW_QUEUE"] = Q
open(os.path.join(T, "held"), "w").write("")

WQ = os.path.join(T, "wq.json")
json.dump({"now": [], "next": [], "later": [], "parked": [], "done": [{"key": "AB-9", "title": "t", "who": "Dev", "note": "", "done": int(__import__("time").time())}]}, open(WQ, "w"))
ENV["AGENT_WORK_QUEUE"] = WQ
r = add("code", "AB-9", "abc9090")
expect("a request for work the work queue has only in Done puts it back in Now, its Done entry kept",
       ("work queue: AB-9: back in Now" in r.stdout, [i["key"] for i in json.load(open(WQ))["now"]], len(json.load(open(WQ))["done"])), (True, ["AB-9"], 1))
del ENV["AGENT_WORK_QUEUE"]


# a test reviewer's findings on a plan go to the tester who asked, and to the lead only with a breaks, a question or --lead
QF = os.path.join(T, "plan", "review-queue.json")
def rf(*args, who="Tre"):
    return subprocess.run([sys.executable, os.path.join(here, "review-queue.py"), *args], capture_output=True, text=True,
                          env={**os.environ, **ENV, "AGENT_REVIEW_QUEUE": QF, "AGENT_NAME": who})
qf = lambda: json.load(open(QF))
itf = lambda n: next(i for i in qf()["items"] if i["id"] == n)
tof = lambda to: [n["text"] for n in qf()["notices"] if n["to"] == to]
def fq(head, kind="test", who="Tess"):
    more = ["--files", "plan.md, a.spec.ts"] if kind == "test" else ["--pr", "https://x/pr/AB-40"]
    return rf("add", kind, "AB-40", "--head", head, *more, "--changed", "c", "--read-for", "r", who=who)
for head in ("aaa0001", "aaa0002", "aaa0003", "aaa0004", "aaa0005"):
    fq(head)
fq("ccc0001", "code", "Dev")
r = rf("close", "1", "--findings", "a spec passes on a hidden input", "--grades", "breaks=1,tidy=1")
expect("plan findings with a breaks go to the lead, not the tester",
       (r.stdout.strip(), itf(1)["state"], itf(1)["told"], len(tof("Lead")), tof("Tess")),
       ("#1 closed with findings; the delivery lead is told", "lead", "lead", 1, []))
r = rf("close", "2", "--findings", "which client is this for?", "--grades", "question=1,wrong=1")
expect("  and with a question", (itf(2)["state"], itf(2)["told"], len(tof("Lead")), tof("Tess")), ("lead", "lead", 2, []))
r = rf("close", "3", "--findings", "the seed has no such row", "--grades", "wrong=1,tidy=2")
expect("plan findings graded wrong and tidy go to the tester who asked, passed by the queue",
       (r.stdout.strip(), itf(3)["state"], itf(3)["told"], "passed" in itf(3), "cleared_with_notes" in itf(3), len(tof("Lead"))),
       ("#3 closed with findings; Tess, who asked, is told", "done", "tester", True, False, 2))
expect("  with the words and the grade line, and asked for a new request",
       ("the seed has no such row\n\nGrades: 0 breaks, 1 wrong, 2 tidy." in tof("Tess")[-1], "send a new request" in tof("Tess")[-1]), (True, True))
expect("  and nothing waits on the lead for it", rf("passed", "3", who="Lead").returncode, 1)
r = rf("close", "4", "--findings", "rename the spec", "--grades", "tidy=1")
expect("all-tidy plan findings clear it with notes: to the tester, passed, the verdict and grades kept",
       (r.stdout.strip(), itf(4)["state"], itf(4)["told"], itf(4)["cleared_with_notes"], itf(4)["verdict"], itf(4)["grades"]["tidy"], len(tof("Lead"))),
       ("#4 closed, cleared with notes; Tess is told", "done", "tester", True, "findings", 1, 2))
expect("  telling the tester: cleared with notes, fix and run, do not send it again",
       all(w in tof("Tess")[-1] for w in ("cleared your request", "with notes", "Fix them and run", "do not send it again")), True)
r = rf("close", "6", "--findings", "a cut", "--grades", "tidy=1", "--lead", who="Rev")
expect("--lead on a code request is refused, nothing closed",
       (r.returncode, "--lead is for a test request's findings" in r.stderr, itf(6)["state"], len(tof("Lead"))), (1, True, "waiting", 2))
expect("  and on a clean test verdict", (rf("close", "5", "--clean", "ok", "--lead").returncode, itf(5)["state"]), (1, "waiting"))
r = rf("close", "5", "--findings", "this bears on the PR", "--grades", "tidy=1", "--lead")
expect("--lead sends tidy plan findings to the lead", (itf(5)["state"], itf(5)["told"], len(tof("Lead")), len(tof("Tess"))), ("lead", "lead", 3, 2))
r = rf("close", "6", "--findings", "a cut", "--grades", "tidy=1", who="Rev")
expect("code findings, all tidy, still go to the lead and wait on it",
       (r.stdout.strip(), itf(6)["state"], "told" in itf(6), len(tof("Lead"))), ("#6 closed with findings; the delivery lead is told", "lead", False, 4))
expect("  and the lead passes them on as before", (rf("passed", "6", who="Lead").returncode, itf(6)["state"]), (0, "done"))
got = [l.split() for l in rf("grades", who="").stdout.splitlines()[1:-1]]
expect("grades reads the plan findings on, whoever was told",
       [r[:8] for r in got if r[0] == "test"], [["test", "Tre", "0", "5", "1", "2", "5", "1"]])

sys.exit(1 if fails else 0)
EOF
