"""The Pipelines component: the CI runs the team is waiting for, and those just finished.

  GET /api/state's "pipelines"   {"runs": [run, ...], "errors": [{"place", "text"}, ...], "at", "every", "reading"}, `at`
                                 null until first read
  POST /api/pipelines            {"every": seconds between reads, LEAST or more, or 0 for none}, kept in
                                 pipelines.json in the state directory; or {"now": true}, one read at once; or
                                 {"looking": true}, a pane is on an open page

AGENT_PIPELINES names what is watched, as "provider:place" words ("github:acme/shop bitbucket:acme", a workspace); blank, it is
AGENTS_PR_REPO on GitHub. Name the component in AGENT_WEB_COMPONENTS (`pipelines`) to have the pane.

A provider is a file here, providers/<provider>.py; `github` and `bitbucket` ship. To add GitLab, add gitlab.py: nothing
else changes. One with a WEB is given the page there. It has NAME, as the pane shows it, and runs(place) -> the place's recent runs, newest
first, raising with a short reason when it cannot read them. A run that did nothing (skipped) is left out. A run is
  {"id", "name": the workflow's, "title", "branch", "pr": number or None, "by": the commit's author, "url" (https),
   "who": the account that started it (GitHub's login, Bitbucket's uuid), "place": optional, its own repository,
   "state": "queued"|"running"|"waiting" (for somebody's approval)|"passed"|"failed"|"cancelled",
   "kind": the same for runs of one workflow from one trigger, which is what its usual time is worked out over,
   "started", "ended": epoch seconds, ended None while it goes on,
   "mine" is added here: started by the owner's account, which the team works under (AGENT_OWNER_GITHUB,
   AGENT_OWNER_BITBUCKET_UUID); the pane shows those, or everyone's,
   "jobs": optional, [{"name", "state", "step": the step in hand, "done", "steps": how many}]}

A provider with an EVERY is given the seconds between reads, and one with a FRESH is told when the owner has asked for a
read now, so what it keeps between reads is not shown for new.

The runs are read in the background, so no page waits on a provider, and only while a pane showing them is on an open page (it
says so every few seconds): with none there, nothing is asked of any provider."""
import importlib.util
import json
import os
import re
import statistics
import threading
import time

WEB = None
HERE = os.path.dirname(os.path.abspath(__file__))
ACTIVE = ("running", "queued", "waiting")
LEAST = 60               # seconds between reads, at least and unless the owner says otherwise
AGAIN = 10               # and between reads asked for by hand
RECENT = 2 * 3600        # how long a finished run shows
_lock = threading.Lock()
_mods = {}               # provider -> ((its file, when changed), the module)
_got = {}                # watched word -> its runs, as last read
_data = {"runs": [], "errors": [], "at": None}
_last = 0.0              # when a read last began
_now = False             # the owner has asked for one
LOOKING = 40             # seconds one word that a pane is on an open page lasts
_looked = 0.0
_reading = False


def init(web):
    global WEB
    WEB = web


def kept():
    return os.path.join(WEB.STATE_DIR, "pipelines.json")


def every():
    """Seconds between reads, 0 for none."""
    try:
        with open(kept()) as f:
            n = json.load(f)["every"]
        return n if n == 0 else max(LEAST, int(n))
    except (OSError, ValueError, KeyError, TypeError):
        return LEAST


def watched():
    words, repo = WEB.setting("AGENT_PIPELINES").split(), WEB.setting("AGENTS_PR_REPO")
    return words or ([f"github:{repo}"] if repo else [])


def provider(name):
    path = os.path.join(HERE, "providers", name + ".py")
    if not re.fullmatch(r"[a-z][a-z0-9_]*", name) or not os.path.isfile(path):
        raise RuntimeError(f"no provider {name!r}")
    stamp = os.stat(path).st_mtime_ns
    if name in _mods and _mods[name][0] == (path, stamp):   # kept between reads, so a provider can keep what it knows
        return _mods[name][1]
    spec = importlib.util.spec_from_file_location("pipelines_" + name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    if hasattr(mod, "WEB"):
        mod.WEB = WEB
    _mods[name] = (path, stamp), mod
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
    global _data, _now, _reading
    fresh, _now = _now, False
    try:
        errors, runs, now = [], [], time.time()
        owner = {WEB.setting(k).lower() for k in ("AGENT_OWNER_GITHUB", "AGENT_OWNER_BITBUCKET_UUID")} - {""}
        for word in watched():
            name, _, place = word.partition(":")
            try:
                p = provider(name)
                if hasattr(p, "EVERY"):
                    p.EVERY = every() or LEAST
                if hasattr(p, "FRESH"):
                    p.FRESH = fresh
                if not place:
                    raise RuntimeError("give it as provider:place")
                _got[word] = [{"place": place, **r, "provider": p.NAME, "mine": not owner or (r.get("who") or "").lower() in owner} for r in p.runs(place)]
            except Exception as e:   # a provider's fault shows in the pane, and never stops the others
                errors.append({"place": word, "text": str(e)[:200] or type(e).__name__})
            runs += shown(_got.get(word, []), now)
        _data = {"runs": runs, "errors": errors, "at": now}
    finally:
        _reading = False


def state():
    global _reading, _last
    with _lock:
        n, since = every(), time.time() - _last
        if not _reading and (_now and since >= AGAIN or n and since >= n and time.time() - _looked < LOOKING):
            _reading, _last = True, time.time()
            threading.Thread(target=read, daemon=True).start()
        return {**_data, "every": n, "reading": _reading or _now}


def post(h):
    global _now, _looked
    try:
        q = json.loads(h.rfile.read(min(int(h.headers.get("Content-Length") or 0), 1000)) or b"{}")
    except ValueError:
        q = None
    if not isinstance(q, dict):
        return 400, b"not JSON\n", "text/plain"
    if q.get("now") is True:
        _now = True
    elif q.get("looking") is True:
        _looked = time.time()
    elif type(q.get("every")) is int and (q["every"] == 0 or LEAST <= q["every"] <= 86400):
        os.makedirs(os.path.dirname(kept()), exist_ok=True)
        with open(kept(), "w") as f:
            json.dump({"every": q["every"]}, f)
    else:
        return 400, f"every is 0, or {LEAST} seconds to a day\n".encode(), "text/plain"
    return 200, json.dumps(state()).encode(), "application/json"


STATE = {"pipelines": state}
POST = {"/api/pipelines": post}
