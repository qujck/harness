"""The Pipelines component: the CI runs the team is waiting for, and those just finished.

  GET /api/state's "pipelines"   {"runs": [run, ...], "errors": [{"place", "text"}, ...], "at"}, `at` null until first read

AGENT_PIPELINES names what is watched, as "provider:place" words ("github:acme/shop github:acme/site"); blank, it is
AGENTS_PR_REPO on GitHub. Name the component in AGENT_WEB_COMPONENTS (`pipelines`) to have the pane.

A provider is a file here, providers/<provider>.py; `github` ships. To add Bitbucket or GitLab, add bitbucket.py or
gitlab.py: nothing else changes. It has NAME, as the pane shows it, and runs(place) -> the place's recent runs, newest
first, raising with a short reason when it cannot read them. A run that did nothing (skipped) is left out. A run is
  {"id", "name": the workflow's, "title", "branch", "pr": number or None, "by": the commit's author, "url" (https),
   "state": "queued"|"running"|"waiting" (for somebody's approval)|"passed"|"failed"|"cancelled",
   "kind": the same for runs of one workflow from one trigger, which is what its usual time is worked out over,
   "started", "ended": epoch seconds, ended None while it goes on,
   "jobs": optional, [{"name", "state", "step": the step in hand, "done", "steps": how many}]}

The runs are read in the background while the page is being looked at, so no page waits on a provider."""
import importlib.util
import os
import re
import statistics
import threading
import time

WEB = None
HERE = os.path.dirname(os.path.abspath(__file__))
ACTIVE = ("running", "queued", "waiting")
BUSY, QUIET = 20, 45     # seconds between reads, with a run going and with none
RECENT = 2 * 3600        # how long a finished run shows
_lock = threading.Lock()
_got = {}                # watched word -> its runs, as last read
_data = {"runs": [], "errors": [], "at": None}
_next = 0.0
_reading = False


def init(web):
    global WEB
    WEB = web


def watched():
    words = WEB.setting("AGENT_PIPELINES").split()
    repo = WEB.setting("AGENTS_PR_REPO")
    return words or ([f"github:{repo}"] if repo else [])


def provider(name):
    path = os.path.join(HERE, "providers", name + ".py")
    if not re.fullmatch(r"[a-z][a-z0-9_]*", name) or not os.path.isfile(path):
        raise RuntimeError(f"no provider {name!r}")
    spec = importlib.util.spec_from_file_location("pipelines_" + name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def shown(runs, now):
    """What the pane shows of a place's runs: the active ones, and the last of each workflow on each branch to finish
    lately, unless a newer one of it is active. Each active one has the usual and the longest time its kind took to pass
    lately, from three passes up."""
    took, out, seen = {}, [], set()
    for r in runs:
        if r["state"] == "passed" and r["ended"]:
            took.setdefault(r["kind"], []).append(r["ended"] - r["started"])
    for r in sorted(runs, key=lambda r: -r["started"]):
        key = (r["kind"], r["branch"])
        if r["state"] in ACTIVE:
            past = took.get(r["kind"], [])
            out.append({**r, "usual": round(statistics.median(past)), "longest": round(max(past))} if len(past) > 2 else r)
        elif key not in seen and r["ended"] and now - r["ended"] < RECENT:
            out.append(r)
        seen.add(key)
    return out


def read():
    """Reads every place; one that fails keeps the runs it last gave, beside its error."""
    global _data, _next, _reading
    try:
        errors, runs, now = [], [], time.time()
        for word in watched():
            name, _, place = word.partition(":")
            try:
                p = provider(name)
                if not place:
                    raise RuntimeError("give it as provider:place")
                _got[word] = [{**r, "place": place, "provider": p.NAME} for r in p.runs(place)]
            except Exception as e:   # a provider's fault shows in the pane, and never stops the others
                errors.append({"place": word, "text": str(e)[:200] or type(e).__name__})
            runs += shown(_got.get(word, []), now)
        _data = {"runs": runs, "errors": errors, "at": now}
    finally:
        _next = time.time() + (BUSY if any(r["state"] in ACTIVE for r in _data["runs"]) else QUIET)
        _reading = False


def state():
    global _reading
    with _lock:
        if not _reading and time.time() >= _next:
            _reading = True
            threading.Thread(target=read, daemon=True).start()
    return _data


STATE = {"pipelines": state}
