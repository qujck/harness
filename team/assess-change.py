#!/usr/bin/env python3
"""A shadow assessment of a change put up for code review: how much independent checking it needs, logged and nothing else.

  team/assess-change.py KEY PR_URL HEAD DEVELOPER     run by review-queue.py, in the background, on every `add code`

With AGENT_ASSESSOR=1 (the environment, else harness.env), one read-only claude run (AGENT_ASSESSOR_MODEL, default opus,
at AGENT_ASSESSOR_EFFORT, default high) reads the pull request's title and description and the change against its base,
from a copy of the project's repository at HEAD in a folder of its own, and writes one line to AGENT_ASSESSOR_LOG, else
assessor-suggestions.tsv in the state directory beside the review queue:

  time, repository, pull request, head, developer, ticket, level (Low, Medium or High, or - when the run failed), risk
  percent, sensitive (yes or no), model, effort, cost in dollars, code lines changed outside tests/, files changed,
  and the run's reason (or why it failed)

It posts nothing on the pull request, tells no agent and never holds up the request: whatever fails, the line says so
and it exits 0. The pull request is a GitHub one, read with `gh`."""
import importlib.machinery
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.realpath(__file__))
PR_REF = re.compile(r"github\.com/([^/]+/([^/]+))/pull/(\d+)")
FIELDS = ("time", "repo", "pr", "head", "developer", "ticket", "level", "risk_pct", "sensitive", "model", "effort",
          "cost_usd", "code_lines", "files", "why")

RULES = ("Levels:\n- Low: simple. Safe to merge on the developer's own checks, with no independent code review and no independent test.\n"
         "- Medium: needs an independent code review and an independent test.\n"
         "- High: needs an independent code review, an independent test, and checks on a running system named in advance.\n"
         "Pick the right level for the work, never the light one for its own sake; when unsure, not Low.\n\n"
         'Answer with JSON only, no other text: {"level": "Low|Medium|High", "why": "one or two sentences", "risk_pct": 0, "sensitive": false, "sensitive_why": "", "checks": ["up to 5 named checks this change should pass before merge"]}\n'
         "risk_pct is your estimate, 0 to 100, of the chance that an independent code review or an independent test would find a real fault in this change (wrong behaviour, a bug, a security or data problem), not style. "
         "sensitive is true when the change touches who may see or do something, personal data, money, sending messages to people, a schema migration, SQL, a queue or sync path, sign-in, or an interface another service calls.\n\n")
ASK = ("A developer has finished the change for this pull request and is about to ask for review. The repository in the current directory is at the developer's commit. "
       "The change against the base branch is in the file .assess-change.diff in the current directory: read it first (it may take several reads), then read any surrounding code you need with Read, Grep and Glob, and decide how much independent checking the change needs.\n\n")


def load(name, path):
    spec = importlib.util.spec_from_loader(name, importlib.machinery.SourceFileLoader(name, path))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


RQ = load("review_queue", os.path.join(HERE, "review-queue.py"))


def setting(name, default=""):
    """The environment, else the project's harness.env, else the default."""
    return (os.environ.get(name) or RQ.env_file_value(RQ.ROOT, name) or "").strip() or default


def run(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)


def assess(key, pr, head, line):
    m = PR_REF.search(pr)
    if not m:
        raise ValueError("the link is not a GitHub pull request")
    full, repo, n = m.groups()
    line.update(repo=repo, pr=n)
    r = run(["gh", "pr", "view", n, "-R", full, "--json", "baseRefName,title,body"], timeout=60)
    try:
        about = json.loads(r.stdout) if r.returncode == 0 else {}
    except ValueError:
        about = {}
    base = about.get("baseRefName")
    if not base:
        raise ValueError(f"could not read the base branch of {full}#{n}")
    folder = RQ.ROOT
    git = lambda *a: run(["git", "-C", folder, *a], timeout=300)
    if git("cat-file", "-e", head + "^{commit}").returncode != 0:
        raise ValueError(f"{head} is not in {folder}")
    mb = next((r.stdout.strip() for b in (f"origin/{base}", base) if (r := git("merge-base", b, head)).returncode == 0), "")
    if not mb:
        raise ValueError(f"no common ancestor of {head} and {base}")
    prod = git("diff", mb, head, "--", ":(exclude)tests").stdout
    tests = git("diff", mb, head, "--", "tests").stdout
    stat = [l.split("\t") for l in git("diff", "--numstat", mb, head).stdout.splitlines() if l.count("\t") >= 2]
    line["files"] = len(stat)
    line["code_lines"] = sum(int(a) + int(d) for a, d, f in stat if a.isdigit() and d.isdigit() and not f.startswith("tests/"))
    model, effort = setting("AGENT_ASSESSOR_MODEL", "opus"), setting("AGENT_ASSESSOR_EFFORT", "high")
    line.update(model=model, effort=effort)
    context = f"Ticket {key}. Pull request: {about.get('title', '')}\n\n{about.get('body') or ''}"
    with tempfile.TemporaryDirectory(prefix="assess-change-") as at:
        tree = run(["sh", "-c", 'git -C "$1" archive "$2" | tar -x -C "$3"', "-", folder, head, at], timeout=600)
        if tree.returncode != 0:
            raise ValueError(f"could not copy {repo} at {head}: {tree.stderr.strip()[:120]}")
        with open(os.path.join(at, ".assess-change.diff"), "w") as f:
            f.write(prod + tests)
        # the prompt follows "--", as Claude Code reads a word after an option such as --tools as its value
        r = run(["claude", "-p", "--model", model, "--output-format", "json", "--no-session-persistence", "--disable-slash-commands",
                 "--strict-mcp-config", "--effort", effort, "--tools", "Read,Grep,Glob", "--", ASK + RULES + context], cwd=at, timeout=1200)
    out = {}
    for l in reversed(r.stdout.strip().splitlines()):
        if l.startswith("{"):
            try:
                out = json.loads(l)
                break
            except ValueError:
                pass
    line["cost_usd"] = out.get("total_cost_usd", "")
    if r.returncode != 0:
        said = next((l.strip() for l in (r.stderr + "\n" + r.stdout).splitlines() if l.strip()), "")
        raise ValueError(f"the run failed (exit {r.returncode}{': ' + said[:160] if said else ''})")
    m = re.search(r"\{.*\}", out.get("result") or "", re.S)
    try:
        a = json.loads(m.group(0)) if m else {}
    except ValueError:
        a = {}
    if not isinstance(a, dict) or a.get("level") not in ("Low", "Medium", "High"):
        raise ValueError("the run gave no usable answer")
    line.update(level=a["level"], risk_pct=a.get("risk_pct", ""), sensitive="yes" if a.get("sensitive") else "no", why=str(a.get("why", "")))


def main(argv):
    if len(argv) != 4:
        print(__doc__.split("\n\n")[1], file=sys.stderr)
        return 2
    if setting("AGENT_ASSESSOR") != "1":
        return 0
    key, pr, head, dev = argv
    line = dict.fromkeys(FIELDS, "-")
    line.update(time=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), pr=pr, head=head, developer=dev, ticket=key)
    try:
        assess(key, pr, head, line)
    except Exception as e:   # the shadow step never fails the request: what went wrong is the line's reason
        line["why"] = str(e) if str(e).startswith("the run") else f"not assessed: {e}"
    log = os.path.expanduser(setting("AGENT_ASSESSOR_LOG", os.path.join(os.path.dirname(RQ.QUEUE), "assessor-suggestions.tsv")))
    os.makedirs(os.path.dirname(log), exist_ok=True)
    new = not os.path.exists(log)
    with open(log, "a", encoding="utf-8") as f:
        if new:
            f.write("\t".join(FIELDS) + "\n")
        f.write("\t".join(" ".join(str(line[k] if line[k] != "" else "-").split()) for k in FIELDS) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
