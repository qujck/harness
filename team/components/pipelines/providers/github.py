"""GitHub Actions, read with the `gh` command and its login. A place is "owner/name"."""
import json
import subprocess
from datetime import datetime

NAME = "GitHub"
STATE = {"queued": "queued", "pending": "queued", "requested": "queued", "waiting": "waiting", "in_progress": "running"}
ENDED = {"success": "passed", "failure": "failed", "timed_out": "failed", "startup_failure": "failed",
         "cancelled": "cancelled", "action_required": "waiting"}   # skipped, neutral and stale ran nothing: left out


def ask(path):
    try:
        r = subprocess.run(["gh", "api", path], capture_output=True, text=True, timeout=30)
    except subprocess.TimeoutExpired:
        raise RuntimeError("GitHub took too long to answer") from None
    if r.returncode:
        raise RuntimeError((r.stderr.strip().splitlines() or ["gh failed"])[0])
    return json.loads(r.stdout)


def at(stamp):
    return datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp() if stamp else None


def state(status, conclusion):
    return ENDED.get(conclusion) if status == "completed" else STATE.get(status, "queued")


def job(j):
    steps = j.get("steps") or []
    return {"name": j["name"], "state": state(j["status"], j.get("conclusion")),
            "step": next((s["name"] for s in steps if s["status"] == "in_progress"), ""),
            "done": sum(s["status"] == "completed" for s in steps), "steps": len(steps)}


def runs(place):
    out = []
    for r in ask(f"repos/{place}/actions/runs?per_page=100")["workflow_runs"]:
        st = state(r["status"], r.get("conclusion"))
        if not st:
            continue
        pr = next((p["number"] for p in r.get("pull_requests") or []), None)
        out.append({
            "id": str(r["id"]), "kind": f"{r['workflow_id']} {r['event']}", "name": r.get("name") or "",
            "title": r.get("display_title") or "", "branch": r.get("head_branch") or "", "pr": pr,
            "by": ((r.get("head_commit") or {}).get("author") or {}).get("name") or "", "url": r.get("html_url") or "",
            "who": (r.get("actor") or {}).get("login") or "",
            "state": st, "started": at(r.get("run_started_at") or r["created_at"]),
            "ended": at(r["updated_at"]) if r["status"] == "completed" else None})
    for r in out:
        if r["state"] in ("running", "queued"):
            try:
                r["jobs"] = [j for j in map(job, ask(f"repos/{place}/actions/runs/{r['id']}/jobs?per_page=100")["jobs"]) if j["state"]]
            except (RuntimeError, ValueError, KeyError):
                r["jobs"] = []   # the run still shows, without what it is doing
    return out
