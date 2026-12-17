"""The Pulse component: the Pulse pane, drawn from the file team/team-summary.py writes once a day (flow, quality, cost
and the fail lines), and the phone Dashboard's "Pulse: N tripped" tile. Name it in AGENT_WEB_COMPONENTS
(`daily-summary`) to have the pane.

  GET /api/state's "dailysummary"   {"summary": the file as team-summary.py wrote it, or null, "why": why it cannot be
                                     read, "trend": [{"day", "merged", "fail": {row: value}}, ...] oldest first}

Each Flow step's "waiting" and "oldest" are the review queue's as it is now, not as team-summary.py read them: the queue
file (AGENT_REVIEW_QUEUE, else review-queue.json in the page's state directory) is read again whenever it changes, and
the ages are worked out at every call. The file is AGENT_TEAM_SUMMARY, else team-summary.json in the page's state
directory, and the trend comes from each day's copy in the team-summary folder beside it; each is read again only when
it changes. Nothing here writes."""
import glob
import json
import os
import time

WEB = None
_read = {"stamp": None, "data": None}
_queue = {"stamp": None, "items": None}


def init(web):
    global WEB
    WEB = web


def summary_path():
    return os.path.expanduser(os.environ.get("AGENT_TEAM_SUMMARY") or os.path.join(WEB.STATE_DIR, "team-summary.json"))


def day_files():
    return sorted(glob.glob(os.path.join(os.path.dirname(summary_path()), "team-summary", "????-??-??.json")))[-60:]


def trend(files):
    out = []
    for p in files:
        try:
            with open(p) as f:
                s = json.load(f)
            out.append({"day": os.path.basename(p)[:10], "merged": (s.get("flow") or {}).get("merged", {}).get("value"),
                        "fail": {r["id"]: r.get("value") for r in s.get("fail") or [] if isinstance(r, dict) and "id" in r}})
        except (OSError, ValueError, AttributeError, TypeError):
            continue
    return out


def state():
    path, files = summary_path(), day_files()
    try:
        stamp = (os.stat(path).st_mtime_ns, tuple((p, os.stat(p).st_mtime_ns) for p in files))
    except OSError:
        return {"summary": None, "why": f"no summary yet at {path}: team/team-summary.py writes it (team/team-summary.timer runs it at 06:00 UTC)", "trend": []}
    if _read["stamp"] != stamp:
        try:
            with open(path) as f:
                data = {"summary": json.load(f), "why": "", "trend": trend(files)}
        except (OSError, ValueError) as e:
            data = {"summary": None, "why": f"the summary at {path} could not be read: {e.__class__.__name__}", "trend": []}
        _read.update(stamp=stamp, data=data)
    return live(_read["data"])


def queue_items():
    """The review queue's items as the file holds them now, or None when it cannot be read."""
    path = os.path.expanduser(os.environ.get("AGENT_REVIEW_QUEUE") or os.path.join(WEB.STATE_DIR, "review-queue.json"))
    try:
        stamp = os.stat(path).st_mtime_ns
        if _queue["stamp"] != stamp:
            with open(path) as f:
                items = json.load(f).get("items")
            _queue.update(stamp=stamp, items=[i for i in items if isinstance(i, dict)])
    except (OSError, ValueError, AttributeError, TypeError):
        return None
    return _queue["items"]


def waiting_at(items, kind, now):
    """As team-summary.py counts a step's waiting: a review waiting or taken, from when it was asked; findings with the
    lead (kind "lead"), from their verdict."""
    if kind == "lead":
        open_ = [i.get("closed", now) for i in items if i.get("state") == "lead"]
    else:
        open_ = [i.get("added", now) for i in items if i.get("kind") == kind and i.get("state") in ("waiting", "taken")]
    return len(open_), (now - min(open_) if open_ else None)


def live(data):
    """data with each Flow step's waiting count and oldest age (seconds) taken from the review queue now."""
    s = data.get("summary")
    steps = ((s or {}).get("flow") or {}).get("steps") if isinstance(s, dict) else None
    items = queue_items() if isinstance(steps, list) else None
    if items is None:
        return data
    now, out = time.time(), []
    for st in steps:
        if isinstance(st, dict) and st.get("kind"):
            n, oldest = waiting_at(items, st["kind"], now)
            st = {**st, "waiting": n, "oldest": oldest}
        out.append(st)
    return {**data, "summary": {**s, "flow": {**s["flow"], "steps": out}}}


STATE = {"dailysummary": state}
