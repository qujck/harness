#!/usr/bin/env python3
"""The team's daily summary: flow, quality, cost and the fail lines of the changes still being watched, read from what
the team already writes and drawn by the team page's Pulse pane (team/components/daily-summary). No agent runs to make
it: team/team-summary.timer (systemd) runs it at 06:00 UTC, after `team/agents-web.sh --refresh-tokens`, and anyone
may run it by hand.

  team/team-summary.py                    read everything and write the summary
  team/team-summary.py trip ROW "why"     mark a fail line tripped by hand (a line no script can read, or one seen by eye)
  team/team-summary.py clear ROW "why"    clear a tripped fail line, with the reason; it trips again if it is still over
                                          its line

The project is HARNESS_ROOT, else the checkout holding this script; its state directory is
~/.local/state/<HARNESS_PROJECT, else the project directory's name>, as the team page has it.

What it reads, never writes:
  the review queue        AGENT_REVIEW_QUEUE, else review-queue.json in the state directory (team/review-queue.py's file)
  the token cache         AGENT_TOKEN_CACHE, else token-usage-cache.json in the state directory: the Token usage pane's
                          transcript cache, each conversation's tokens by UTC day under its name (the team page writes it
                          while it runs, and `team/agents-web.sh --refresh-tokens` before each daily run)
  the merged PRs          `gh pr list --state merged` for each repository in AGENT_SUMMARY_REPOS (owner/name, spaces or
                          commas between), else the project's origin on GitHub: each PR's number, title, head branch,
                          labels, address and when it merged. A PR's ticket is its head branch, which is the ticket's
                          id (the claim's lock). The pipeline merges on green, so no agent's session merges: a PR is
                          put to the developer who last took its ticket up before it merged (below). AGENT_SUMMARY_GH
                          names a stand-in for gh.
  the tickets held        each developer's and tester's own transcript (the token cache names them): every
                          `feature-ticket.sh claim|release ID` and `ledger-db.sh work on|switch ID` that did not fail;
                          and the spawn log (AGENT_SPAWN_LOG, else agent-spawns.tsv in the state directory), each spawn
                          for a ticket
  the roster              ROSTER_FILE, else agents/roster.json: each name's role; its assistants, and the assistant and
                          project-office roles, are not the team's
  the fail lines          AGENT_TEAM_FAIL_LINES, else team-fail-lines.json in the state directory, which process
                          improvement keeps (team/team-fail-lines.example.json shows its shape)

What it writes: AGENT_TEAM_SUMMARY, else team-summary.json in the state directory, and a copy of it for each day in the
team-summary folder beside it, kept KEEP_DAYS days so the pane can draw a trend; the marks `trip` and `clear` make go in
team-summary-marks.jsonl beside it, one JSON line each, never rewritten.

Every figure is for the last 7 whole UTC days (the 7 days before today's 00:00 UTC). Beside it is last week's: the same
figure in this script's own copy for the day 7 days before, as it was read then, so it does not move as the review queue
drops old requests; until that copy exists it is not yet readable. Waiting counts and ages are as at the read.

  Flow      merges (yesterday; 7 days); for each step of the queue (code review, plan review, and the lead passing
            findings on) how many wait now, the oldest one's age, and the median minutes it took: a review from asked
            (added) to its verdict (closed), of those closed clean or with findings; the lead's from the findings
            verdict to passed on
  Quality   breaks + wrong per pull request at code review (code requests closed clean or with findings, their grades
            over the distinct pull requests); plan-review rounds per ticket (test requests closed clean or with
            findings, over the distinct requester and ticket pairs); the hotfix pull requests merged (head branch
            hotfix/..., or labelled repair-main), each named. Testing is not a step on this queue (a tester's verdict is
            a ledger row), so there is no figure for it
  Cost      weighted tokens (fresh input + cache writes x1.25 + cache reads x0.1 + output x5) of the team's own
            conversations, not their subagents', per merged pull request, for the team and by role; each role's share
            on each model is not in the token cache, so it is said to be unreadable; and for developers, testers and the
            two together, the tokens of each pull request merged in the 7 days: their median and the figure 9 in 10 are
            at or under, the three most expensive named, and the share that could not be put to a ticket (below)

Developer and tester cost per pull request. Each call (an API response, read from the transcripts the token cache names,
with its own time) by a developer or a tester goes to the ticket that agent held at that time: the last claim, release or
work marker move that did not fail in its conversation, or a spawn for a ticket in the spawn log, whichever came last. A
ticket's cost runs from its first call in the 7 days to its last merge in them; a ticket with several merged pull
requests divides its cost equally among them. A call made holding no ticket, holding a ticket with no merge in the 7
days, or after its ticket's last merge, is unattributed: counted as that share, never spread over the others. Over
UNATTRIBUTED_MAX of a group's tokens unattributed, its per-PR figures are not yet readable, as they would mislead. The
calls read must add up to the role's tokens in the token cache within 1%, or the figures are not readable.

A fail line is a row of the fail-lines file. A computed row names a measure, a threshold and how it trips: "above" (the
value is over the threshold) or "at_least" (the value is the threshold or over). Its cases are those after the row's
`since` within the 7 days, so a change younger than a week is read over its own days; a token measure, kept by UTC day,
starts at the first whole day after `since`. A row with "week": true reads a whole week, so it is not yet readable until
the change is 7 whole days old; one with "min": N is not yet readable with fewer than N cases. The fail-lines file is read
afresh at every run and every mark; nothing of it is kept between runs.

  code_faults_per_pr       breaks + wrong per pull request at code review, of requests by the row's role (requester)
  tokens_per_merged_pr     the role's weighted tokens over the pull requests merged (all of them: none is merged by a role)
  tokens_per_working_day   the role's weighted tokens over the Monday-to-Friday days read
  lead_step_median_min     findings verdicts the lead passed on: median minutes, verdict to passed on
  plan_findings_lead_wakes test requests closed with findings that went to the delivery lead ("told": "lead")
  plan_rounds_per_ticket   test requests closed clean or with findings, over the distinct requester and ticket pairs
  nothing_to_test_fails    code requests closed --nothing-to-test whose pull request merged: how many
                           team/no-behaviour-change.py finds a behaviour change in at the request's head; one it cannot
                           say for leaves the row not yet readable

A row with "hand": true is marked only by `trip`. Any row is TRIPPED while it has a trip newer than its last clear: a
computed row trips on the first read over its line and stays tripped, read after read, until it is cleared; a later
read over the line trips it again. team/team-summary.test.sh tests it."""
import datetime
import glob
import json
import math
import os
import re
import statistics
import subprocess
import sys
import time

HOME = os.path.expanduser("~")
HERE = os.path.dirname(os.path.realpath(__file__))
ROOT = os.environ.get("HARNESS_ROOT") or os.path.dirname(HERE)
PROJECT = os.environ.get("HARNESS_PROJECT") or os.path.basename(ROOT)
STATE_DIR = os.path.join(HOME, ".local", "state", PROJECT)
DAY = 86400
KEEP_DAYS = 60
QUEUE_KEEPS_DAYS = 14   # team/review-queue.py's DONE_DAYS: how long it keeps a closed request
STEPS = [("code review", "code"), ("plan review", "test"), ("lead", "lead")]
DONE = ("clean", "findings")
DEV_TEST = ("Developer", "Tester")
UNATTRIBUTED_MAX = 0.25
NOT_TEAM = ("assistant", "project-office")
ROLE_NAMES = {"delivery-lead": "Delivery Lead", "developer": "Developer", "tester": "Tester", "head-of-testing": "Head of Testing",
              "code-reviewer": "Code Reviewer", "test-reviewer": "Test Reviewer", "production-support": "Head of Operations",
              "head-of-operations": "Head of Operations", "process-improvement": "Process Improvement"}
# a command that claims or releases a ticket, or moves the ledger's work marker onto one (as the team page reads them)
SET_TICKET = re.compile(r"(?:^|[\n;&|])\s*(?:bash\s+)?(?:[~\w./${}\"-]*/)?feature-ticket\.sh\s+(claim|release)\s+([A-Za-z0-9][\w-]*)")
WORK_TICKET = re.compile(r"(?:^|[\n;&|])\s*(?:bash\s+)?(?:[~\w./${}\"-]*/)?ledger-db\.sh\s+work\s+(on|switch)\s+#?([A-Za-z0-9][\w-]*)")
GITHUB_PR = re.compile(r"github\.com/([^/]+/[^/]+)/pull/(\d+)")
GITHUB_REMOTE = re.compile(r"github\.com[:/]([^/]+/[^/]+?)(?:\.git)?/?$")


def env_path(key, *default):
    return os.path.expanduser(os.environ.get(key) or os.path.join(*default))


def summary_path():
    return env_path("AGENT_TEAM_SUMMARY", STATE_DIR, "team-summary.json")


def days_dir():
    return os.path.join(os.path.dirname(summary_path()), "team-summary")


def marks_path():
    return os.path.join(os.path.dirname(summary_path()), "team-summary-marks.jsonl")


def fail_lines_path():
    return env_path("AGENT_TEAM_FAIL_LINES", STATE_DIR, "team-fail-lines.json")


def roster_path():
    return os.environ.get("ROSTER_FILE") or os.path.join(ROOT, "agents", "roster.json")


def die(words):
    print(f"team-summary: {words}", file=sys.stderr)
    sys.exit(1)


def iso(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if t else None


def epoch(s):
    """An ISO time (a trailing Z or offset, else UTC) as epoch seconds; None when it is not one."""
    try:
        d = datetime.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        return None
    return (d if d.tzinfo else d.replace(tzinfo=datetime.timezone.utc)).timestamp()


def day_of(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).date().isoformat()


def unreadable(why):
    return {"unreadable": why}


# ── what is read ─────────────────────────────────────────────────────────────────────────────────────────────────────
def roles():
    """{name: role as the page names it} for the team: every agent row of the roster, retired ones too (their tokens of
    the days read still count), its assistants and the assistant roles left out. The roster's people may live in the
    file its `_people_file` names."""
    try:
        with open(roster_path(), encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and data.get("_people_file"):
            with open(data["_people_file"], encoding="utf-8") as f:
                data = json.load(f)
    except (OSError, ValueError):
        return {}
    out = {}
    for a in (data.get("agents") if isinstance(data, dict) else None) or []:
        role = (a.get("role") or "") if isinstance(a, dict) else ""
        if role and role not in NOT_TEAM and a.get("name"):
            out[a["name"]] = ROLE_NAMES.get(role, role.replace("-", " ").title())
    return out


def role_of(name, team):
    return team.get(name, "")


def read_queue():
    """(items, None) or (None, why)."""
    path = env_path("AGENT_REVIEW_QUEUE", STATE_DIR, "review-queue.json")
    try:
        with open(path) as f:
            items = json.load(f).get("items")
        return [i for i in items if isinstance(i, dict)], None
    except (OSError, ValueError, AttributeError, TypeError) as e:
        return None, f"the review queue ({path}) could not be read: {e.__class__.__name__}"


def read_tokens(end):
    """({(name, day): weighted}, None, {transcript: name}) of the conversations' own transcripts, not their subagents', or
    (None, why, {}). A cache last written before `end` would leave out tokens of the days read, so it is unreadable then."""
    path = env_path("AGENT_TOKEN_CACHE", STATE_DIR, "token-usage-cache.json")
    try:
        written = os.stat(path).st_mtime
        with open(path) as f:
            files = json.load(f)["files"]
    except (OSError, ValueError, KeyError, TypeError) as e:
        return None, f"the Token usage cache ({path}) could not be read: {e.__class__.__name__}", {}
    if written < end:
        return None, f"the Token usage cache was last written {iso(written)}, before the end of the days read; `team/agents-web.sh --refresh-tokens` brings it up to date", {}
    out, names = {}, {}
    for p, k in files.items():
        if os.path.basename(os.path.dirname(p)) == "subagents" or not isinstance(k, dict):
            continue
        names[p] = k.get("title") or ""
        for d, v in (k.get("days") or {}).items():
            w = v[0] + 1.25 * v[1] + 0.1 * v[2] + 5 * v[3]
            out[k.get("title") or "", d] = out.get((k.get("title") or "", d), 0) + w
    return out, None, names


def weighted(u):
    return (u.get("input_tokens") or 0) + 1.25 * (u.get("cache_creation_input_tokens") or 0) + 0.1 * (u.get("cache_read_input_tokens") or 0) + 5 * (u.get("output_tokens") or 0)


def took(command):
    """The ticket a shell command takes up, None where it puts it down, False where it does neither."""
    if not isinstance(command, str) or ("feature-ticket.sh" not in command and "ledger-db.sh" not in command):
        return False
    hits = sorted([(m.start(), m[1], m[2]) for r in (SET_TICKET, WORK_TICKET) for m in r.finditer(command)])
    return False if not hits else None if hits[-1][1] == "release" else hits[-1][2]


def read_calls(names, days):
    """([(name, at, weighted)], [(name, at, ticket or None)]) of the transcripts `names` ({path: name}): each API response
    once (by its request id, as the token cache counts them) on the UTC `days`, and each change of the ticket held, at
    the time of its command's result, when the command did not fail."""
    calls, held = [], []
    for path, name in names.items():
        try:
            f = open(path, "rb")
        except OSError:
            continue
        pend, seen = {}, set()
        with f:
            for line in f:
                if b'"assistant"' in line:
                    try:
                        e = json.loads(line)
                    except ValueError:
                        continue
                    msg = e.get("message") or {}
                    if e.get("type") != "assistant" or not isinstance(msg, dict):
                        continue
                    for c in msg.get("content") or []:
                        if isinstance(c, dict) and c.get("type") == "tool_use" and c.get("name") == "Bash":
                            k = took(str((c.get("input") or {}).get("command") or ""))
                            if k is not False:
                                pend[c.get("id")] = k
                    u, key = msg.get("usage"), e.get("requestId") or msg.get("id")
                    if u and key not in seen:
                        seen.add(key)
                        if (e.get("timestamp") or "")[:10] in days and (at := epoch((e.get("timestamp") or "")[:19])):
                            calls.append((name, at, weighted(u)))
                elif pend and b'"tool_result"' in line:
                    try:
                        e = json.loads(line)
                    except ValueError:
                        continue
                    at = epoch((e.get("timestamp") or "")[:19])
                    for c in (e.get("message") or {}).get("content") or [] if at else []:
                        if isinstance(c, dict) and c.get("type") == "tool_result" and c.get("tool_use_id") in pend:
                            k = pend.pop(c["tool_use_id"])
                            if not c.get("is_error"):
                                held.append((name, at, k))
    return calls, held


def read_spawns():
    """[(name, at, ticket or None)]: each spawn in the spawn log (time, name, role, ticket or job:<words>, ...), with
    the ticket it was started for."""
    out = []
    try:
        with open(env_path("AGENT_SPAWN_LOG", STATE_DIR, "agent-spawns.tsv"), encoding="utf-8") as f:
            for line in f:
                c = line.rstrip("\n").split("\t")
                if len(c) > 3 and (at := epoch(c[0][:19])):
                    t = c[3].strip()
                    out.append((c[1], at, t if t and t != "-" and not t.startswith("job:") else None))
    except OSError:
        pass
    return out


def repos():
    """The repositories whose merged pull requests count: AGENT_SUMMARY_REPOS, else the project's origin on GitHub."""
    if os.environ.get("AGENT_SUMMARY_REPOS"):
        return [r for r in re.split(r"[\s,]+", os.environ["AGENT_SUMMARY_REPOS"]) if r]
    try:
        url = subprocess.run(["git", "-C", ROOT, "remote", "get-url", "origin"], capture_output=True, text=True, timeout=10).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return []
    m = GITHUB_REMOTE.search(url)
    return [m[1]] if m else []


def read_merges(since):
    """([{"repo", "n", "at", "branch", "title", "href", "labels"}], None) of the pull requests merged since `since`, or
    ([], why) when a repository's could not be read."""
    gh = os.environ.get("AGENT_SUMMARY_GH") or "gh"
    rs = repos()
    if not rs:
        return [], "no repository to read merges from: set AGENT_SUMMARY_REPOS, or give the project an origin on GitHub"
    out = []
    for repo in rs:
        try:
            r = subprocess.run([gh, "pr", "list", "-R", repo, "--state", "merged", "--limit", "500", "--search", f"merged:>={day_of(since)}",
                                "--json", "number,title,headRefName,url,mergedAt,labels"], capture_output=True, text=True, timeout=120)
            got = json.loads(r.stdout) if r.returncode == 0 else None
        except (OSError, subprocess.TimeoutExpired, ValueError):
            got = None
        if not isinstance(got, list):
            return [], f"the merged pull requests of {repo} could not be read with gh"
        for p in got:
            at = epoch(p.get("mergedAt")) if isinstance(p, dict) else None
            if at and at >= since and isinstance(p.get("number"), int):
                out.append({"repo": repo, "n": p["number"], "at": at, "branch": p.get("headRefName") or "", "title": p.get("title") or "",
                            "href": p.get("url") or "", "labels": [x.get("name") for x in p.get("labels") or [] if isinstance(x, dict)]})
    return sorted(out, key=lambda m: m["at"]), None


def holders(held, team):
    """{name: [(at, ticket or None)]} by time, of the developers and testers."""
    times = {}
    for name, at, k in held:
        if role_of(name, team) in DEV_TEST:
            times.setdefault(name, []).append((at, k))
    for v in times.values():
        v.sort(key=lambda x: x[0])
    return times


def ticket_of(branch):
    """The ticket a head branch is for: the branch, less a part number ("7906-pt1" -> "7906"), as a project that
    splits a ticket over several pull requests names them."""
    return re.sub(r"-pt\d+$", "", branch)


def developer_of(m, times, team):
    """The developer who last took the merged pull request's ticket up before it merged, or ""."""
    best = ("", 0)
    for name, v in times.items():
        if role_of(name, team) == "Developer":
            for at, k in v:
                if k == ticket_of(m["branch"]) and best[1] < at <= m["at"]:
                    best = (name, at)
    return best[0]


def pr_of(url):
    """(owner/name, number) of a GitHub pull request's address, or None."""
    m = GITHUB_PR.search(url or "")
    return (m[1], int(m[2])) if m else None


# ── the measures: each (items or data, a, b, ...) -> {"value", "cases"} or {"unreadable"} ──────────────────────────────
def closed(items, kinds, a, b, verdicts=DONE):
    return [i for i in items if i.get("kind") in kinds and i.get("verdict") in verdicts and isinstance(i.get("closed"), (int, float)) and a <= i["closed"] < b]


def passed(items, a, b):
    """Findings verdicts the lead passed on in [a, b)."""
    return [i for i in items if i.get("verdict") == "findings" and isinstance(i.get("passed"), (int, float))
            and isinstance(i.get("closed"), (int, float)) and a <= i["passed"] < b]


def faults_per_pr(items, kind, a, b, who=None):
    """breaks + wrong per distinct pull request, of `kind` closed in [a, b); `who` keeps only some. Findings closed
    with no grades leave it unreadable."""
    got = [i for i in closed(items, (kind,), a, b) if i.get("pr") and (who is None or who(i))]
    if ungraded := sum(1 for i in got if i["verdict"] == "findings" and not isinstance(i.get("grades"), dict)):
        return unreadable(f"{ungraded} findings in these days carry no grades")
    prs = {i["pr"] for i in got}
    n = sum((i.get("grades") or {}).get("breaks", 0) + (i.get("grades") or {}).get("wrong", 0) for i in got)
    return {"value": n / len(prs) if prs else None, "cases": len(prs), "faults": n}


def from_queue(src, fn, a, b, *args):
    """fn(items, *args, a, b) over [a, b), or why it cannot be read: the queue unread, or the days reaching back past
    what the queue still keeps."""
    if src["queue_why"]:
        return unreadable(src["queue_why"])
    if a < src["queue_from"]:
        return unreadable(f"the review queue keeps closed requests {QUEUE_KEEPS_DAYS} days, so these days are not all there")
    return fn(src["items"], *args, a, b) if args else fn(src["items"], a, b)


def median_minutes(got, start, end=lambda i: i["closed"]):
    times = [(end(i) - start(i)) / 60 for i in got]
    return {"value": statistics.median(times) if times else None, "cases": len(times)}


def lead_step_median(items, a, b):
    return median_minutes(passed(items, a, b), lambda i: i["closed"], lambda i: i["passed"])


def plan_rounds(items, a, b):
    got = closed(items, ("test",), a, b)
    tickets = {(i.get("by"), i.get("key")) for i in got}
    return {"value": len(got) / len(tickets) if tickets else None, "cases": len(tickets)}


def plan_wakes(items, a, b):
    got = [i for i in closed(items, ("test",), a, b, ("findings",)) if i.get("told") == "lead"]
    return {"value": len(got), "cases": len(got)}


def step_flow(items, kind, a, b):
    if kind == "lead":
        return lead_step_median(items, a, b)
    return median_minutes(closed(items, (kind,), a, b), lambda i: i.get("added", i["closed"]))


def waiting_at(items, kind, now):
    """(how many wait at the step now, the oldest one's age in seconds or None): a review waiting or taken, from when it
    was asked; findings with the lead, from their verdict."""
    if kind == "lead":
        open_ = [i.get("closed", now) for i in items if i.get("state") == "lead"]
    else:
        open_ = [i.get("added", now) for i in items if i.get("kind") == kind and i.get("state") in ("waiting", "taken")]
    return len(open_), (now - min(open_) if open_ else None)


def day_list(a, b):
    return [day_of(t) for t in range(int(a), int(b), DAY)]


def role_tokens(tok, team, days, role=None):
    return sum(w for (n, d), w in tok.items() if d in days and role_of(n, team) and (role is None or role_of(n, team) == role))


def nth_up(values, share):
    """The value `share` of `values` are at or under (nearest rank), or None for none."""
    v = sorted(values)
    return v[max(0, math.ceil(len(v) * share) - 1)] if v else None


def dev_test_cost(calls, times, merges, team, cache_tokens):
    """Developer and tester tokens per merged pull request (see "Developer and tester cost per pull request"):
    {"prs", "groups": {"Developer"|"Tester"|"both": {"tokens", "attributed", "unattributed", "share", "why_unattributed",
    "mean" (all the group's tokens over every merge, as Cost's roles), "median", "p90"} or with "unreadable"}, "top": the
    three dearest pull requests, "no_ticket": merged pull requests with no head branch read}."""
    prs, no_ticket, last = [], [], {}
    for m in merges:
        if m["branch"]:
            k = ticket_of(m["branch"])
            prs.append({**m, "ticket": k})
            last[k] = max(last.get(k, 0), m["at"])
        else:
            no_ticket.append(f"{m['repo']} #{m['n']}")
    count = {k: sum(1 for p in prs if p["ticket"] == k) for k in last}
    spent = {r: {} for r in DEV_TEST}                      # role -> ticket -> tokens
    by_tester = {}                                         # ticket -> tester -> tokens
    out = {r: {"tokens": 0.0, "no ticket": 0.0, "no merge in the 7 days": 0.0, "after its last merge": 0.0} for r in DEV_TEST}
    for name, at, w in calls:
        role = role_of(name, team)
        if role not in DEV_TEST:
            continue
        out[role]["tokens"] += w
        k = None
        for t, held_k in times.get(name, []):
            if t > at:
                break
            k = held_k
        why = "no ticket" if not k else "no merge in the 7 days" if k not in last else "after its last merge" if at > last[k] else ""
        if why:
            out[role][why] += w
            continue
        spent[role][k] = spent[role].get(k, 0) + w
        if role == "Tester":
            by_tester.setdefault(k, {})[name] = by_tester.setdefault(k, {}).get(name, 0) + w
    per = {r: [spent[r].get(p["ticket"], 0) / count[p["ticket"]] for p in prs] for r in DEV_TEST}
    per["both"] = [d + t for d, t in zip(per["Developer"], per["Tester"])]
    out["both"] = {f: out["Developer"][f] + out["Tester"][f] for f in out["Developer"]}
    groups = {}
    for g, o in out.items():
        whys = {f: v for f, v in o.items() if f != "tokens"}
        un = sum(whys.values())
        cached = sum(cache_tokens[r] for r in (DEV_TEST if g == "both" else (g,)))
        fig = {"tokens": o["tokens"], "attributed": o["tokens"] - un, "unattributed": un, "share": un / o["tokens"] if o["tokens"] else None,
               "why_unattributed": whys, "cases": len(prs), "mean": o["tokens"] / len(merges) if merges else None}
        if abs(o["tokens"] - cached) > 0.01 * max(cached, 1):
            fig["unreadable"] = f"the calls read add up to {o['tokens'] / 1e6:.1f}M, not the token cache's {cached / 1e6:.1f}M"
        elif not prs:
            fig["unreadable"] = "no pull request with a ticket merged in these days"
        elif fig["share"] is not None and fig["share"] > UNATTRIBUTED_MAX:
            fig["unreadable"] = f"{fig['share']:.0%} could not be put to a ticket, over the {UNATTRIBUTED_MAX:.0%} at which the figures mislead"
        else:
            fig.update(median=statistics.median(per[g]), p90=nth_up(per[g], 0.9))
        groups[g] = fig
    order = sorted(range(len(prs)), key=lambda i: (-per["both"][i], prs[i]["at"]))[:3]
    top = [{"ticket": prs[i]["ticket"], "repo": prs[i]["repo"], "n": prs[i]["n"], "developer": prs[i].get("by") or "",
            "tester": max(by_tester.get(prs[i]["ticket"], {"": 0}).items(), key=lambda x: x[1])[0],
            "dev": per["Developer"][i], "test": per["Tester"][i], **({"href": prs[i]["href"]} if prs[i].get("href") else {})}
           for i in order if per["both"][i] > 0] if all("unreadable" not in groups[g] for g in groups) else []
    return {"prs": len(prs), "groups": groups, "top": top, **({"no_ticket": no_ticket} if no_ticket else {})}


def nothing_to_test_fails(items, merges, a, b):
    """How many flagged, merged changes team/no-behaviour-change.py finds a behaviour change in at the flagged head."""
    merged = {(m["repo"], m["n"]) for m in merges if a <= m["at"] < b}
    nbc = os.environ.get("AGENT_NO_BEHAVIOUR_CHANGE")
    cmd = [os.path.expanduser(nbc)] if nbc else [sys.executable, os.path.join(HERE, "no-behaviour-change.py")]
    fails, unsure = [], []
    for i in items:
        pr = pr_of(i.get("pr")) if i.get("kind") == "code" and i.get("nothing_to_test") else None
        if not pr or pr not in merged:
            continue
        try:
            code = subprocess.run([*cmd, "--pr", pr[0], str(pr[1]), "--head", str(i.get("head") or "")], capture_output=True, text=True, timeout=300).returncode
        except (OSError, subprocess.TimeoutExpired):
            code = 2
        (fails if code == 1 else unsure if code != 0 else []).append(f"{pr[0]} #{pr[1]}")
    if unsure and not fails:
        return unreadable("no-behaviour-change could not say for " + ", ".join(unsure))
    return {"value": len(fails), "cases": len(merged), "named": fails}


# ── the fail lines ───────────────────────────────────────────────────────────────────────────────────────────────────
MEASURES = {"code_faults_per_pr", "tokens_per_merged_pr", "tokens_per_working_day", "lead_step_median_min",
            "plan_findings_lead_wakes", "plan_rounds_per_ticket", "nothing_to_test_fails"}
TOKEN_MEASURES = {"tokens_per_merged_pr", "tokens_per_working_day"}


def measure(row, src, a, b):
    """The row's measure over [a, b), from what was read."""
    name, role, team = row.get("measure"), row.get("role"), src["team"]
    if name not in MEASURES:
        return unreadable(f"no measure named {name!r}")
    if name in TOKEN_MEASURES:
        if src["tokens_why"]:
            return unreadable(src["tokens_why"])
        days = day_list(a, b)
        if name == "tokens_per_working_day":
            work = [d for d in days if datetime.date.fromisoformat(d).weekday() < 5]
            w = role_tokens(src["tokens"], team, set(work), role)
            return {"value": w / len(work) if work else None, "cases": len(work), "tokens": w}
        if src["merges_why"]:
            return unreadable(src["merges_why"])
        n = sum(1 for m in src["merges"] if a <= m["at"] < b)
        w = role_tokens(src["tokens"], team, set(days), role)
        return {"value": w / n if n else None, "cases": n, "tokens": w}
    if name == "code_faults_per_pr":
        mine = (lambda i: role_of(i.get("by"), team) == role) if role else None
        return from_queue(src, lambda items, a, b: faults_per_pr(items, "code", a, b, mine), a, b)
    if name == "nothing_to_test_fails":
        if src["merges_why"]:
            return unreadable(src["merges_why"])
        return from_queue(src, lambda items, a, b: nothing_to_test_fails(items, src["merges"], a, b), a, b)
    return from_queue(src, {"lead_step_median_min": lead_step_median, "plan_findings_lead_wakes": plan_wakes,
                            "plan_rounds_per_ticket": plan_rounds}[name], a, b)


def over(value, row):
    t = row.get("threshold")
    return value > t if row.get("trip") == "above" else value >= t


def compute_row(row, src, cur):
    """A fail line's reading, before the marks: value, last week's, cases, and either over (true or false) or why it
    cannot be read yet."""
    out = {k: row.get(k) for k in ("id", "change", "since", "line", "measure", "role", "trip", "threshold", "min", "week")}
    out["kind"] = "hand" if row.get("hand") else "computed"
    if row.get("hand"):
        return out
    since = epoch(row.get("since"))
    if since is None:
        return {**out, "why": f"its since, {row.get('since')!r}, is not a time"}
    if row.get("trip") not in ("above", "at_least") or not isinstance(row.get("threshold"), (int, float)):
        return {**out, "why": "it needs a trip (above or at_least) and a numeric threshold"}
    start = since
    if row.get("measure") in TOKEN_MEASURES:   # kept by whole UTC day: from the first whole day after the change
        start = -(-since // DAY) * DAY
    a = max(cur[0], start)
    if a >= cur[1]:
        return {**out, "why": f"the change is newer than the days read, which end {iso(cur[1])}"}
    if row.get("week") and a > cur[0]:
        return {**out, "why": f"this line reads a whole week; the change has {int((cur[1] - a) // DAY)} whole days so far"}
    got = measure(row, src, a, cur[1])
    if "unreadable" in got:
        return {**out, "why": got["unreadable"]}
    out.update(value=got["value"], cases=got["cases"], since_read=iso(a), **({"named": got["named"]} if got.get("named") else {}))
    if got["cases"] < (row.get("min") or 0) or got["value"] is None:
        return {**out, "value": got["value"], "why": f"too few cases: {got['cases']} of the {row.get('min') or 1} needed"}
    out["over"] = over(got["value"], row)
    return out


def read_marks():
    marks = []
    try:
        with open(marks_path()) as f:
            for line in f:
                try:
                    m = json.loads(line)
                except ValueError:
                    continue
                if isinstance(m, dict) and isinstance(m.get("at"), (int, float)):
                    marks.append(m)
    except OSError:
        pass
    return marks


def apply_marks(row, marks):
    """The row's status from its reading and its marks: TRIPPED while a trip (the first read over its line, or one
    marked by hand) is newer than its last clear; else not yet readable when it could not be read; else OK."""
    mine = [m for m in marks if m.get("row") == row["id"]]
    clear = max((m for m in mine if m.get("mark") == "clear"), key=lambda m: m["at"], default=None)
    after = clear["at"] if clear else 0
    trips = [m for m in mine if m.get("mark") == "trip" and m["at"] > after]
    when = [t for t in [row.get("over_since")] + [m["at"] for m in trips] if t and t > after]
    row["status"] = "TRIPPED" if when else "UNREADABLE" if row.get("why") else "OK"
    row["tripped_at"] = min(when) if when else None
    row["marked"] = [{"at": m["at"], "why": m.get("why", ""), "by": m.get("by", "")} for m in trips]
    row["cleared"] = {"at": clear["at"], "why": clear.get("why", ""), "by": clear.get("by", "")} if clear else None
    return row


def fail_rows(src, cur, now, before):
    """Each fail line read and marked; a computed trip carried from the summary before (`before`) until it is cleared."""
    try:
        with open(fail_lines_path()) as f:
            rows = json.load(f).get("rows")
        rows = [r for r in rows if isinstance(r, dict) and r.get("id")]
    except (OSError, ValueError, AttributeError, TypeError) as e:
        return [], f"the fail lines ({fail_lines_path()}) could not be read: {e.__class__.__name__}"
    last = {r.get("id"): r for r in (before or {}).get("fail") or [] if isinstance(r, dict)}
    marks, out = read_marks(), []
    for row in rows:
        r = compute_row(row, src, cur)
        was = last.get(r["id"]) or {}
        carried = was.get("over_since") if was.get("status") == "TRIPPED" else None
        r["over_since"] = carried or (now if r.get("over") else None)
        out.append(apply_marks(r, marks))
    return out, None


# ── the summary ──────────────────────────────────────────────────────────────────────────────────────────────────────
def is_hotfix(m):
    return m["branch"].startswith("hotfix/") or "repair-main" in m.get("labels", [])


def summarise(now=None):
    now = time.time() if now is None else now
    end = now // DAY * DAY
    cur, yday = (end - 7 * DAY, end), (end - DAY, end)
    items, queue_why = read_queue()
    tokens, tokens_why, token_names = read_tokens(end)
    merges, merges_why = read_merges(cur[0])
    team = roles()
    if not team:
        tokens_why = tokens_why or f"the roster ({roster_path()}) names nobody"
    dc = set(day_list(*cur))
    calls, held = read_calls({p: n for p, n in token_names.items() if role_of(n, team) in DEV_TEST}, dc)
    times = holders(held + read_spawns(), team)
    for m in merges:
        m["by"] = developer_of(m, times, team)
    src = {"items": items or [], "queue_why": queue_why, "queue_from": now - QUEUE_KEEPS_DAYS * DAY,
           "tokens": tokens or {}, "tokens_why": tokens_why, "merges": merges, "merges_why": merges_why, "team": team}
    within = lambda a, b: [m for m in merges if a <= m["at"] < b]
    named = lambda m: {**{k: v for k, v in m.items() if k != "labels"}, "at": iso(m["at"]), "role": role_of(m["by"], team)}

    flow = {"merged": ({"yesterday": len(within(*yday)), "value": len(within(*cur)),
                        "by_day": {d: sum(1 for m in within(*cur) if day_of(m["at"]) == d) for d in day_list(*cur)}}
                       if not merges_why else {"yesterday": None, **unreadable(merges_why)}),
            "steps": []}
    for name, kind in STEPS:
        if queue_why:
            flow["steps"].append({"step": name, **unreadable(queue_why)})
            continue
        n, oldest = waiting_at(items, kind, now)
        flow["steps"].append({"step": name, "kind": kind, "waiting": n, "oldest": oldest, **from_queue(src, step_flow, *cur, kind)})

    quality = {"code": from_queue(src, faults_per_pr, *cur, "code"), "plan_rounds": from_queue(src, plan_rounds, *cur)}
    hotfixes = [named(m) for m in within(*cur) if is_hotfix(m)]
    quality["hotfixes"] = {"value": len(hotfixes), "list": hotfixes} if not merges_why else unreadable(merges_why)

    if tokens_why or merges_why:
        why = tokens_why or merges_why
        cost = {"team": unreadable(why), "roles": [], "models": unreadable(why)}
    else:
        mc = len(within(*cur))
        per = lambda w: w / mc if mc else None
        cost = {"team": {"value": per(role_tokens(tokens, team, dc)), "tokens": role_tokens(tokens, team, dc), "cases": mc},
                "roles": [{"role": r, "value": per(role_tokens(tokens, team, dc, r)), "tokens": role_tokens(tokens, team, dc, r)}
                          for r in dict.fromkeys(team.values())],
                "models": unreadable("the Token usage cache keeps each conversation's tokens by day, not by model")}
        cost["dev_test"] = dev_test_cost(calls, times, within(*cur), team, {r: role_tokens(tokens, team, dc, r) for r in DEV_TEST})

    try:
        with open(summary_path()) as f:
            before = json.load(f)
    except (OSError, ValueError):
        before = None
    fail, fail_why = fail_rows(src, cur, now, before)
    return beside({"read": now, "read_at": iso(now), "days": {"from": iso(cur[0]), "to": iso(cur[1])},
                   "sources": {"queue": queue_why or "read", "tokens": tokens_why or "read", "merges": merges_why or "read",
                               "fail_lines": fail_why or fail_lines_path()},
                   "flow": flow, "quality": quality, "cost": cost, "fail": fail, "fail_why": fail_why,
                   "tripped": sum(1 for r in fail if r["status"] == "TRIPPED"),
                   "merges": [named(m) for m in within(*cur)]}, *last_week(now))


def last_week(now):
    """(the summary this script kept for the day 7 days before `now`'s, or None, that day)."""
    day = day_of(now - 7 * DAY)
    try:
        with open(os.path.join(days_dir(), day + ".json")) as f:
            got = json.load(f)
        return (got if isinstance(got, dict) else None), day
    except (OSError, ValueError):
        return None, day


def beside(s, old, day):
    """Each figure's "prev": the same figure in the summary kept for `day`, 7 days earlier, as it was read then; with none
    kept, or the figure not readable that day, "prev" is None and "prev_why" says why."""
    def put(fig, was):
        if not isinstance(fig, dict):
            return
        if old is None:
            fig.update(prev=None, prev_why=f"no summary was kept for {day}; last week's figure is the one read that day")
        elif isinstance(was, dict) and was.get("value") is not None:
            fig["prev"] = was["value"]
        else:
            fig.update(prev=None, prev_why=(was or {}).get("unreadable") or (was or {}).get("why") or f"not readable on {day}")
    o = old or {}
    by = lambda rows, key: {r.get(key): r for r in rows or [] if isinstance(r, dict)}
    put(s["flow"]["merged"], (o.get("flow") or {}).get("merged"))
    steps = by((o.get("flow") or {}).get("steps"), "step")
    for st in s["flow"]["steps"]:
        put(st, steps.get(st["step"]))
    for k in ("code", "plan_rounds", "hotfixes"):
        put(s["quality"].get(k), (o.get("quality") or {}).get(k))
    put(s["cost"]["team"], (o.get("cost") or {}).get("team"))
    roles_then = by((o.get("cost") or {}).get("roles"), "role")
    for r in s["cost"]["roles"]:
        put(r, roles_then.get(r["role"]))
    rows_then = by(o.get("fail"), "id")
    for r in s["fail"]:
        if r["kind"] == "computed":
            put(r, rows_then.get(r["id"]))
    return s


def write(summary):
    """The summary to its file, and the day's copy; copies older than KEEP_DAYS go."""
    path = summary_path()
    os.makedirs(days_dir(), exist_ok=True)
    for target in (path, os.path.join(days_dir(), day_of(summary["read"]) + ".json")):
        tmp = f"{target}.{os.getpid()}.tmp"
        with open(tmp, "w") as f:
            json.dump(summary, f, indent=1)
        os.replace(tmp, target)
    oldest = day_of(summary["read"] - KEEP_DAYS * DAY)
    for p in glob.glob(os.path.join(days_dir(), "????-??-??.json")):
        if os.path.basename(p)[:10] < oldest:
            os.remove(p)


def who():
    """AGENT_NAME, else the name of the Claude session this runs in, else ""."""
    if os.environ.get("AGENT_NAME"):
        return os.environ["AGENT_NAME"]
    sid = os.environ.get("CLAUDE_CODE_SESSION_ID")
    for f in glob.glob(os.path.join(os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(HOME, ".claude"), "sessions", "*.json")) if sid else []:
        try:
            with open(f) as fh:
                s = json.load(fh)
        except (OSError, ValueError):
            continue
        if isinstance(s, dict) and s.get("sessionId") == sid and isinstance(s.get("name"), str):
            return s["name"].lstrip("/")
    return ""


def mark(kind, row, why):
    """Records a trip or a clear, then shows it in the summary as it stands, with no new read."""
    try:
        with open(fail_lines_path()) as f:
            ids = [r.get("id") for r in json.load(f).get("rows") or [] if isinstance(r, dict)]
    except (OSError, ValueError, AttributeError) as e:
        die(f"the fail lines ({fail_lines_path()}) could not be read: {e.__class__.__name__}")
    if row not in ids:
        die(f"no fail line {row!r}; the rows are {', '.join(map(str, ids))}")
    if not why.strip():
        die(f"{kind} needs the reason, in words")
    os.makedirs(os.path.dirname(marks_path()), exist_ok=True)
    with open(marks_path(), "a") as f:
        f.write(json.dumps({"at": time.time(), "row": row, "mark": kind, "why": why.strip(), "by": who()}) + "\n")
    try:
        with open(summary_path()) as f:
            s = json.load(f)
    except (OSError, ValueError):
        print(f"{kind}: {row} marked; no summary yet to show it in")
        return
    marks = read_marks()
    s["fail"] = [apply_marks(r, marks) for r in s.get("fail") or []]
    s["tripped"] = sum(1 for r in s["fail"] if r["status"] == "TRIPPED")
    write(s)
    r = next((r for r in s["fail"] if r["id"] == row), None)
    print(f"{kind}: {row} is {r['status'] if r else 'not in the summary until the next read'}")


def show(s):
    fmt = lambda v: "-" if v is None else f"{v / 1e6:.1f}M" if abs(v) >= 1e5 else f"{v:.2f}" if isinstance(v, float) else str(v)
    m = s["flow"]["merged"]
    print(f"read {s['read_at']}, days {s['days']['from'][:10]} to {s['days']['to'][:10]}; {s['tripped']} tripped")
    print(f"  merged: {m.get('yesterday')} yesterday, {m.get('value')} in 7 days (a week ago: {fmt(m.get('prev'))})" + (f"  [{m['unreadable']}]" if m.get("unreadable") else ""))
    for r in s["fail"]:
        print(f"  {r['status']:10} {r['id']}: {fmt(r.get('value'))} (last week {fmt(r.get('prev'))})" + (f"  [{r['why']}]" if r.get("why") else ""))
    if s.get("fail_why"):
        print("  " + s["fail_why"])


def main(argv):
    if argv[:1] in (["trip"], ["clear"]):
        if len(argv) != 3:
            die(f'usage: team-summary.py {argv[0]} ROW "why"')
        return mark(argv[0], argv[1], argv[2])
    if argv:
        die('usage: team-summary.py | team-summary.py trip ROW "why" | team-summary.py clear ROW "why"')
    s = summarise()
    write(s)
    show(s)


if __name__ == "__main__":
    main(sys.argv[1:])
