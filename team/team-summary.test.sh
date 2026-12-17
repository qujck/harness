#!/usr/bin/env bash
# Tests team/team-summary.py, the daily summary the Pulse pane draws, and the Token usage cache's refresh it waits on
# (team/agents-web.sh --refresh-tokens): the merged pull requests (from a gh stand-in), the review queue's steps and
# grades, the cost per merged pull request by role and for developers and testers by the tickets they held, and the
# fail lines with their trips and clears. Every input is written here; nothing live is read.
#
#   bash team/team-summary.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
HOME="$T" PYTHONDONTWRITEBYTECODE=1 python3 - "$HERE" "$T" <<'EOF'
import datetime, json, os, subprocess, sys, time
here, T = sys.argv[1], sys.argv[2]
ROOT = os.path.join(T, "root")
STATE = os.path.join(T, ".local", "state", "proj")
os.makedirs(os.path.join(ROOT, "agents"))
os.makedirs(STATE)
fails = 0


def expect(what, got, want):
    global fails
    if got == want:
        print("ok  ", what)
    else:
        print("FAIL", what, f"\n     got {got!r}, want {want!r}")
        fails += 1


DAY = 86400
end = time.time() // DAY * DAY          # today's 00:00 UTC: the days read end here
yday, early = end - DAY + 12 * 3600, end - 5 * DAY + 9 * 3600
stamp = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
json.dump({"agents": [{"name": n, "role": r, "status": "active", "email": f"{n.lower()}@x"} for n, r in
                      (("Lead", "delivery-lead"), ("Dan", "developer"), ("Tess", "tester"), ("Rev", "code-reviewer"))]
          + [{"name": "Old", "role": "developer", "status": "retired"}, {"name": "Boz", "role": "project-office", "status": "active"}],
           "assistants": [{"name": "Pa"}]}, open(os.path.join(ROOT, "agents", "roster.json"), "w"))

# PR 7 is on feat_a-pt1, part 1 of feat_a: its ticket is feat_a (#599)
# the conversations: Dan claims feat_a, works, then feat_b; Tess is spawned for feat_a; Lead and Boz just talk
n = 0
def call(t, out=1000, claim=None, fail=False):
    global n
    n += 1
    lines = [{"type": "assistant", "timestamp": stamp(t), "requestId": f"r{n}", "message": {"id": f"m{n}", "usage": {"input_tokens": 0, "output_tokens": out},
              "content": [{"type": "tool_use", "id": f"t{n}", "name": "Bash", "input": {"command": claim}}] if claim else []}}]
    if claim:
        lines.append({"type": "user", "timestamp": stamp(t + 1), "message": {"content": [{"type": "tool_result", "tool_use_id": f"t{n}", "is_error": fail, "content": "x"}]}})
    return lines
def transcript(name, lines):
    d = os.path.join(T, ".claude", "projects", "p")
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, f"{name}.jsonl"), "w") as f:
        for e in [{"type": "custom-title", "customTitle": name}] + lines:
            f.write(json.dumps(e, separators=(",", ":")) + "\n")
transcript("Dan", call(early, 100, "bash scripts/feature-ticket.sh claim feat_a") + call(early + 60, 2000) + call(early + 120, 100, "bash scripts/feature-ticket.sh claim feat_x", fail=True)
           + call(yday - 3600, 1000) + call(yday + 600, 300)          # the last after feat_a's merge: unattributed
           + call(yday + 700, 100, "cd w && bash scripts/feature-ticket.sh claim feat_b") + call(yday + 800, 1000))
transcript("Tess", call(early + 300, 400) + call(early + 400, 600))
transcript("Lead", call(early, 4000))
transcript("Boz", call(early, 9000))
open(os.path.join(STATE, "agent-spawns.tsv"), "w").write(f"{stamp(early + 200)[:19]}Z\tTess\ttester\tfeat_a\tsonnet\ton\t-\n")

env = {**os.environ, "HOME": T, "HARNESS_ROOT": ROOT, "HARNESS_PROJECT": "proj", "AGENT_SUMMARY_REPOS": "own/app", "AGENT_SUMMARY_GH": os.path.join(T, "gh")}
for k in ("AGENT_REVIEW_QUEUE", "AGENT_TOKEN_CACHE", "AGENT_SPAWN_LOG", "AGENT_TEAM_SUMMARY", "AGENT_TEAM_FAIL_LINES", "ROSTER_FILE", "AGENT_NAME", "CLAUDE_CONFIG_DIR"):
    env.pop(k, None)

# the Token usage cache, as the page writes it, brought up to date
r = subprocess.run(["bash", os.path.join(here, "agents-web.sh"), "--refresh-tokens"], capture_output=True, text=True, env=env, timeout=120)
cache = os.path.join(STATE, "token-usage-cache.json")
got = json.load(open(cache))["files"] if os.path.exists(cache) else {}
expect("--refresh-tokens writes the Token usage cache, each conversation under its name, and exits",
       (r.returncode, sorted(k["title"] for k in got.values())), (0, ["Boz", "Dan", "Lead", "Tess"]))
os.utime(cache, (end - 10, end - 10))
r = subprocess.run(["bash", os.path.join(here, "agents-web.sh"), "--refresh-tokens"], capture_output=True, text=True, env=env, timeout=120)
expect("  and writes it again when nothing has grown, so its time is now", (r.returncode, os.stat(cache).st_mtime > end), (0, True))
r = subprocess.run(["bash", os.path.join(here, "agents-web.sh"), "--refresh-tokens", "x"], capture_output=True, text=True, env=env, timeout=30)
expect("  and refuses anything after it", r.returncode, 2)

# the merged pull requests, as gh lists them
prs = [{"number": 7, "title": "feat a", "headRefName": "feat_a-pt1", "url": "https://github.com/own/app/pull/7", "mergedAt": stamp(yday)[:19] + "Z", "labels": []},
       {"number": 8, "title": "fix main", "headRefName": "fix_main", "url": "https://github.com/own/app/pull/8", "mergedAt": stamp(early + 3600)[:19] + "Z", "labels": [{"name": "repair-main"}]},
       {"number": 2, "title": "too old", "headRefName": "old", "url": "https://github.com/own/app/pull/2", "mergedAt": stamp(end - 9 * DAY)[:19] + "Z", "labels": []}]
json.dump(prs, open(os.path.join(T, "prs.json"), "w"))
open(os.path.join(T, "gh"), "w").write(f'#!/bin/sh\necho "$@" >> {T}/gh.log\n[ "$4" = own/app ] && [ ! -e {T}/gh.down ] && cat {T}/prs.json || exit 1\n')
os.chmod(os.path.join(T, "gh"), 0o755)

# the review queue: two code reviews (one with findings, passed on by the lead), one waiting; three plan reviews by Tess,
# one with findings told to the lead; one with findings still with the lead
pr = lambda k: f"https://github.com/own/app/pull/{k}"
items = [{"id": 1, "kind": "code", "key": "feat_a", "pr": pr(7), "by": "Dan", "added": early, "closed": early + 1200, "state": "done", "verdict": "findings",
          "grades": {"breaks": 1, "wrong": 1, "tidy": 2, "question": 0}, "passed": early + 1800},
         {"id": 2, "kind": "code", "key": "feat_a", "pr": pr(7), "by": "Dan", "added": early + 3600, "closed": early + 4200, "state": "done", "verdict": "clean"},
         {"id": 3, "kind": "code", "key": "fix_main", "pr": pr(8), "by": "Dan", "added": early + 600, "closed": early + 1200, "state": "done", "verdict": "clean"},
         {"id": 4, "kind": "code", "key": "feat_b", "pr": pr(9), "by": "Dan", "added": time.time() - 7200, "state": "waiting"},
         *({"id": 5 + i, "kind": "test", "key": "feat_a", "by": "Tess", "added": early + i * 600, "closed": early + i * 600 + 300, "state": "done",
            "verdict": "findings" if i < 2 else "clean", **({"grades": {"tidy": 1}, "told": "lead" if i == 0 else "tester"} if i < 2 else {})} for i in range(3)),
         {"id": 9, "kind": "code", "key": "feat_c", "pr": pr(10), "by": "Dan", "added": time.time() - 9000, "closed": time.time() - 3600, "state": "lead",
          "verdict": "findings", "grades": {"wrong": 1}}]
json.dump({"items": items, "notices": [], "next": 10}, open(os.path.join(STATE, "review-queue.json"), "w"))
rows = [{"id": "plan-rounds", "change": "Plan findings", "since": stamp(end - 20 * DAY), "line": "rounds 2 or above", "measure": "plan_rounds_per_ticket", "trip": "at_least", "threshold": 2},
        {"id": "dev-tokens", "change": "Devs", "since": stamp(end - 20 * DAY), "line": "dev tokens per PR above 1M", "measure": "tokens_per_merged_pr", "role": "Developer", "trip": "above", "threshold": 1e6},
        {"id": "lead-step", "change": "Lead", "since": stamp(end - 20 * DAY), "line": "lead median above 5 min", "measure": "lead_step_median_min", "trip": "above", "threshold": 5, "min": 2},
        {"id": "young", "change": "New", "since": stamp(end - 2 * DAY), "line": "a week's wakes", "measure": "plan_findings_lead_wakes", "trip": "above", "threshold": 1, "week": True},
        {"id": "gone", "change": "Old", "since": stamp(end - 20 * DAY), "line": "a retired measure", "measure": "retest_median_min", "trip": "above", "threshold": 1},
        {"id": "by-hand", "change": "Devs", "since": stamp(end - 20 * DAY), "line": "a fault needs a hotfix", "hand": True}]
json.dump({"rows": rows}, open(os.path.join(STATE, "team-fail-lines.json"), "w"))


def summary(*args):
    r = subprocess.run([sys.executable, os.path.join(here, "team-summary.py"), *args], capture_output=True, text=True, env=env, timeout=120)
    s = json.load(open(os.path.join(STATE, "team-summary.json"))) if os.path.exists(os.path.join(STATE, "team-summary.json")) else None
    return r, s


r, s = summary()
expect("it runs and writes the summary, and a copy for the day", (r.returncode, r.stderr, len(os.listdir(os.path.join(STATE, "team-summary")))), (0, "", 1))
m = s["flow"]["merged"]
expect("merges: the pull requests gh lists merged in the 7 days, yesterday's apart", (m["value"], m["yesterday"]), (2, 1))
expect("  each put to the developer who last took its ticket (its branch) up before it merged", [(x["n"], x["by"], x["role"]) for x in s["merges"]], [(8, "", ""), (7, "Dan", "Developer")])
expect("  read for the repositories AGENT_SUMMARY_REPOS names", "pr list -R own/app --state merged" in open(os.path.join(T, "gh.log")).read(), True)
steps = {st["step"]: st for st in s["flow"]["steps"]}
expect("flow: the queue's three steps, each with what waits now",
       {k: (v["waiting"], v["oldest"] is not None) for k, v in steps.items()}, {"code review": (1, True), "plan review": (0, False), "lead": (1, True)})
expect("  a review's median from asked to its verdict, the lead's from the findings to passed on",
       (steps["code review"]["value"], steps["plan review"]["value"], steps["lead"]["value"]), (10.0, 5.0, 10.0))
q = s["quality"]
expect("quality: breaks + wrong per pull request at code review, plan rounds per ticket", (q["code"]["value"], q["plan_rounds"]["value"]), (1.0, 3.0))
expect("  no testing figure: testing is not a step on the queue", "testing" in q, False)
expect("  a pull request labelled repair-main is a hotfix", [(h["n"], h["branch"]) for h in q["hotfixes"]["list"]], [(8, "fix_main")])
c = s["cost"]
tok = {"Dan": 4600 * 5, "Tess": 1000 * 5, "Lead": 4000 * 5}
expect("cost: the team's weighted tokens per merged pull request, the project office and the assistant left out", c["team"]["value"], sum(tok.values()) / 2)
expect("  and by role", {r["role"]: r["value"] for r in c["roles"]}, {"Delivery Lead": 10000.0, "Developer": 11500.0, "Tester": 2500.0, "Code Reviewer": 0.0})
dt = c["dev_test"]["groups"]
expect("dev and test: a call goes to the ticket held at its time (a claim that failed does not count), after its merge unattributed",
       (dt["Developer"]["why_unattributed"], dt["Developer"]["unattributed"]), ({"no ticket": 500.0, "no merge in the 7 days": 5000.0, "after its last merge": 2000.0}, 7500.0))
expect("  so the developers' share untied is over a quarter, and their figures are not yet readable",
       ("could not be put to a ticket" in dt["Developer"].get("unreadable", ""), dt["Tester"]["median"]), (True, 2500.0))
expect("  the tester's spawn for a ticket counts as holding it", dt["Tester"]["unattributed"], 0.0)
fl = {r["id"]: r for r in s["fail"]}
expect("fail lines: one over its line trips", (fl["plan-rounds"]["status"], fl["plan-rounds"]["value"]), ("TRIPPED", 3.0))
expect("  one under it is OK, as is a hand line nobody marked", (fl["dev-tokens"]["status"], fl["by-hand"]["status"]), ("OK", "OK"))
expect("  too few cases is not yet readable", (fl["lead-step"]["status"], fl["lead-step"]["why"]), ("UNREADABLE", "too few cases: 1 of the 2 needed"))
expect("  a whole-week line on a younger change waits, and a measure the harness lacks says so",
       (fl["young"]["status"], fl["gone"]["why"]), ("UNREADABLE", "no measure named 'retest_median_min'"))
expect("  each figure says why last week's cannot be compared yet", m["prev"] is None and "no summary was kept" in m["prev_why"], True)

r, s = summary("clear", "plan-rounds", "looked at: fine")
expect("a clear shows at once, with no new read", (r.returncode, {x["id"]: x["status"] for x in s["fail"]}["plan-rounds"]), (0, "OK"))
r, s = summary()
expect("  and a later read over the line trips it again", {x["id"]: x["status"] for x in s["fail"]}["plan-rounds"], "TRIPPED")
r, s = summary("trip", "by-hand", "seen by eye")
expect("a hand line is tripped by hand", {x["id"]: x["status"] for x in s["fail"]}["by-hand"], "TRIPPED")
r, _ = summary("trip", "nope", "x")
expect("  a row that is not there is refused", (r.returncode, "no fail line 'nope'" in r.stderr), (1, True))
r, _ = summary("trip", "by-hand", " ")
expect("  and so is a mark with no reason", r.returncode, 1)

# what cannot be read is said, never guessed
os.utime(cache, (end - 10, end - 10))
open(os.path.join(T, "gh.down"), "w").close()
r, s = summary()
expect("a stale token cache leaves cost not yet readable, saying how to refresh it",
       (s["cost"]["team"].get("value"), "--refresh-tokens" in s["cost"]["team"].get("unreadable", "")), (None, True))
expect("  and merges gh cannot read are said so, not counted as none",
       (s["flow"]["merged"].get("value"), "could not be read with gh" in s["flow"]["merged"].get("unreadable", ""), "unreadable" in s["quality"]["hotfixes"]), (None, True, True))
sys.exit(1 if fails else 0)
EOF
