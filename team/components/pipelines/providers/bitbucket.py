"""Bitbucket Pipelines, read with AGENT_BITBUCKET_EMAIL and AGENT_BITBUCKET_TOKEN. A place is a workspace, "acme": its repositories
pushed to lately; or one repository, "acme/shop".

Bitbucket allows a login about 1,000 repository requests an hour, which the agents' own work shares. So a repository is
read again only when it was pushed to, has a run going, or was last read REST_S ago; and a run's steps every other read,
or once in STEPS_S. When Bitbucket says it has had too many, nothing is asked for LIMITED_S."""
import base64
import json
import os
import re
import time
import urllib.error
import urllib.request
from datetime import datetime

NAME = "Bitbucket"
WEB = None               # the page, given by the component
EVERY, FRESH = 60, False  # seconds between reads, and whether this one was asked for by hand: both given by the component
REST_S, STEPS_S, LIMITED_S = 600, 110, 600
LATELY = 4 * 3600        # a repository not pushed to for this long is not read
API = "https://api.bitbucket.org/2.0/repositories/"
FIELDS = ",".join("values." + f for f in (
    "uuid", "build_number", "created_on", "completed_on", "creator.uuid", "creator.display_name", "state.name", "state.result.name", "state.stage.name",
    "target.type", "target.ref_type", "target.ref_name", "target.source", "target.selector", "target.pullrequest.id", "target.pullrequest.title", "target.commit.message"))
ENDED = {"SUCCESSFUL": "passed", "FAILED": "failed", "ERROR": "failed", "STOPPED": "cancelled", "EXPIRED": "cancelled"}
STEP = {"PENDING": "queued", "READY": "queued", "IN_PROGRESS": "running", "PAUSED": "waiting", "HALTED": "waiting"}
_lists, _repos, _steps = {}, {}, {}   # workspace -> (when, [(repository, pushed)]); repository -> {at, pushed, runs}; run -> (when, state, steps)
_limited = 0.0


def ask(url, user, token):
    login = base64.b64encode(f"{user}:{token}".encode()).decode()
    with urllib.request.urlopen(urllib.request.Request(url, headers={"Authorization": "Basic " + login}), timeout=15) as r:
        return json.load(r)


def get(path):
    global _limited
    if time.time() < _limited:
        raise RuntimeError(f"Bitbucket has had too many requests: asked again in {max(1, round((_limited - time.time()) / 60))} minutes")
    user, token = WEB.setting("AGENT_BITBUCKET_EMAIL"), WEB.setting("AGENT_BITBUCKET_TOKEN")
    if not user or not token:
        raise RuntimeError("AGENT_BITBUCKET_EMAIL and AGENT_BITBUCKET_TOKEN are not set")
    try:
        return ask(API + path, user, token)
    except urllib.error.HTTPError as e:
        if e.code == 429:
            _limited = time.time() + LIMITED_S
            return get(path)
        raise RuntimeError(f"Bitbucket answered {e.code}") from None
    except (OSError, ValueError):
        raise RuntimeError("Bitbucket did not answer") from None


def at(stamp):
    return datetime.fromisoformat(re.sub(r"\.\d+", "", stamp).replace("Z", "+00:00")).timestamp() if stamp else None


def pushed(workspace):
    """The workspace's repositories pushed to lately, as [(name, when)]."""
    when, got = _lists.get(workspace, (0, []))
    if FRESH or time.time() - when > EVERY / 2:
        got = [(workspace + "/" + v["slug"], at(v["updated_on"])) for v in get(f"{workspace}?sort=-updated_on&pagelen=30&fields=values.slug,values.updated_on")["values"]]
        _lists[workspace] = time.time(), got
    return [(r, t) for r, t in got if time.time() - t < LATELY]


def run(repo, p):
    t, s = p["target"], p["state"]
    pr, ref, stage = t.get("pullrequest") or {}, t.get("ref_name") or t.get("source") or "", (s.get("stage") or {}).get("name")
    state = ENDED.get((s.get("result") or {}).get("name"), "cancelled") if s["name"] == "COMPLETED" else "queued" if s["name"] == "PENDING" or stage == "PENDING" else \
        "waiting" if stage in ("PAUSED", "HALTED") else "running"
    sel = t.get("selector") or {}
    first = ((t.get("commit") or {}).get("message") or "").strip().split("\n")[0]
    return {"id": p["uuid"], "kind": " ".join([repo, sel.get("type") or "", sel.get("pattern") or ""]), "name": "" if pr else f"{t.get('ref_type') or 'branch'} {ref}",
            "title": pr.get("title") or first or ref, "branch": ref, "pr": pr.get("id"), "by": "", "who": (p.get("creator") or {}).get("uuid") or "", "repo": repo,
            "url": f"https://bitbucket.org/{repo}/pipelines/results/{p['build_number']}", "state": state, "started": at(p["created_on"]), "ended": at(p.get("completed_on"))}


def steps(r):
    """A run's steps as they were read last: again after STEPS_S while it runs, once when it waits."""
    when, state, got = _steps.get(r["id"], (0, "", []))
    if state != r["state"] or r["state"] != "waiting" and time.time() - when > STEPS_S:
        got = get(f"{r['repo']}/pipelines/{r['id']}/steps/?pagelen=100&fields=values.name,values.state.name,values.completed_on")["values"]
        _steps[r["id"]] = time.time(), r["state"], got
    return got


def detail(r):
    """Adds what an active run is doing. One whose steps have all run but those started by hand is paused: a pull request's
    has then passed (what is left is a choice), and a branch's or a tag's waits for somebody."""
    got = steps(r)
    if r["state"] == "waiting" and r["pr"]:
        r.update(state="passed", ended=max((at(s["completed_on"]) for s in got if s.get("completed_on")), default=r["started"]))
        return
    done = sum(s["state"]["name"] == "COMPLETED" for s in got)
    r["jobs"] = [{"name": s.get("name") or "Step", "state": STEP.get(s["state"]["name"], "passed"), "step": "", "done": 0, "steps": 0} for s in got]
    for j in r["jobs"]:
        if j["state"] == "running":   # the run's progress, told once
            j.update(done=done, steps=len(got))
            break


def runs(place):
    out, now = [], time.time()
    for repo, when in pushed(place) if "/" not in place else [(place, 0)]:
        had = _repos.get(repo)
        busy = had and any(r["state"] in ("running", "queued") for r in had["runs"])
        if not had or had["pushed"] != when or now - had["at"] > (EVERY / 2 if busy else REST_S) or FRESH and now - had["at"] > 5:
            got = [run(repo, p) for p in get(f"{repo}/pipelines?sort=-created_on&pagelen=40&fields={FIELDS}").get("values", [])]
            had = _repos[repo] = {"at": now, "pushed": when, "runs": got}
        newest = set()
        for r in had["runs"]:
            r, key = {**r, "place": repo}, (r["kind"], r["branch"])
            if r["state"] == "waiting" and (key in newest or now - r["started"] > LATELY):
                continue   # passed over: a newer one has taken its place, or nobody is coming
            newest.add(key)
            if r["state"] in ("running", "queued", "waiting"):
                try:
                    detail(r)
                except (RuntimeError, KeyError):
                    r["jobs"] = []   # the run still shows, without what it is doing
            out.append(r)
    for k in [k for k, (when, _, _) in _steps.items() if now - when > 2 * LATELY]:
        del _steps[k]
    return out
