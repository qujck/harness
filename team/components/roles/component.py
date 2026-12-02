"""The Roles component: the Roles pane's data and its switches. Each role's optional rules come from role-optionals
(list --json), with, for each role, its live agents that have not read their rules since the role's last change.

  GET  /api/state's "roles"   {"roles": [{role, name, optionals: [...], gone: [...], changed, unread: [names]}], "error"}
  POST /api/roles             {"do": "on"|"off", "role", "id"}   switch a rule on or off (role-optionals on|off)
                              {"do": "tell"}                     tell each agent with a change unread, in one message, which files to read
                                                                 their rules again, typed into each one's pane

An agent has read its role's rules since a change when its session started after it, it compacted after it (its
rules are read again as it starts over), or it opened the role's local file after it. role-optionals is
ROLE_OPTIONALS (harness.env), else this repository's team/role-optionals.py."""
import json
import os
import subprocess
import threading
import time
from datetime import datetime

WEB = None
_cache = {"at": 0, "data": None}
_seen = {}   # transcript path -> (size, mtime, change time, read?)
_lock = threading.Lock()
TTL = 10
TAIL = 8 << 20   # the end of a transcript read for reads since a change; a change further back than this is long read


def init(web):
    global WEB
    WEB = web


def tool():
    return os.path.expanduser(WEB.setting("ROLE_OPTIONALS") or os.path.join(WEB.ROOT, "team", "role-optionals.py"))


def run(*args):
    try:
        r = subprocess.run([tool(), *args], capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.TimeoutExpired) as e:
        return 1, "", str(e)
    return r.returncode, r.stdout, r.stderr


def iso_ts(s):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    except (AttributeError, ValueError):
        return None


def read_since(path, since, local):
    """Whether the transcript shows the rules read since `since`: a compaction, or the local file opened by a tool."""
    try:
        st = os.stat(path)
    except OSError:
        return False
    key = (st.st_size, st.st_mtime, since, local)
    hit = _seen.get(path)
    if hit and hit[0] == key:
        return hit[1]
    found = False
    try:
        with open(path, "rb") as f:
            f.seek(max(0, st.st_size - TAIL))
            tail = f.read()
    except OSError:
        tail = b""
    # the file opened by any tool, the Read tool's file_path or a shell command's cat, by its full path or from ~
    names = (local.encode(), ("~" + local[len(WEB.HOME):]).encode() if local.startswith(WEB.HOME + "/") else local.encode())
    for line in tail.split(b"\n"):
        if b'"subtype":"compact_boundary"' not in line and not (b'"tool_use"' in line and any(n in line for n in names)):
            continue
        try:
            e = json.loads(line)
        except ValueError:
            continue
        at = iso_ts(e.get("timestamp"))
        if at is not None and at >= since:
            found = True
            break
    _seen[path] = (key, found)
    return found


def unread(role, changed, local, team):
    """The role's live agents that have not read its rules since `changed`."""
    if not changed:
        return []
    live, out = WEB.live_sessions(), []
    for r in team:
        if role["role"] != "shared" and r["role"] != role["role"]:
            continue
        rec = live.get(r["name"])
        if not rec:
            continue
        if (rec.get("startedAt") or 0) / 1000 >= changed:
            continue
        path = WEB.transcript(rec.get("sessionId") or "")
        if path and read_since(path, changed, local):
            continue
        out.append(r["name"])
    return out


def listing():
    code, out, err = run("list", "--json")
    if code:
        return {"roles": [], "error": (err or out).strip() or "role-optionals did not answer"}
    try:
        roles = json.loads(out)["roles"]
    except (ValueError, KeyError):
        return {"roles": [], "error": "role-optionals gave no list"}
    ids = {r["role"] for r in roles}
    team = [r for r in WEB.roster() if r.get("role") in ids]
    for r in roles:
        r["agents"] = [t["name"] for t in team if r["role"] == "shared" or t["role"] == r["role"]]
        r["unread"] = unread(r, r.get("changed"), r["local"], team)
    return {"roles": roles}


def state():
    with _lock:
        if not _cache["data"] or time.time() - _cache["at"] > TTL:
            _cache["data"], _cache["at"] = listing(), time.time()
        return _cache["data"]


def fresh():
    with _lock:
        _cache["at"] = 0
    WEB._state["at"] = 0


TELL = ("The owner changed the optional rules on the team page. Open these again now with the Read tool (not a shell "
        "command, which asks the owner for permission); each wins where it differs: {files}.")
TELL_SHARED = "{local}, over AGENTS.md"
TELL_ROLE = "{local}, over your role document"


def post(h):
    try:
        body = json.loads(h.rfile.read(min(int(h.headers.get("Content-Length") or 0), 100_000)) or b"{}")
    except ValueError:
        return 400, b"not JSON\n", "text/plain"
    do, role, oid = body.get("do"), str(body.get("role") or ""), str(body.get("id") or "")
    if do in ("on", "off"):
        code, out, err = run(do, role, oid)
        fresh()
        return (200, json.dumps({"said": out.strip()}).encode(), "application/json") if not code else (400, (err or out).encode(), "text/plain")
    if do == "tell":
        # one message to each agent with a change unread, naming every file it has to read again: Shared's first
        files = {}
        for r in state()["roles"]:
            local = r["local"].replace(WEB.HOME, "~", 1)
            for n in r["unread"]:
                files.setdefault(n, []).append((TELL_SHARED if r["role"] == "shared" else TELL_ROLE).format(local=local))
        told = [n for n, fs in files.items() if WEB.type_into(n, TELL.format(files="; ".join(fs)))]
        return 200, json.dumps({"told": told}).encode(), "application/json"
    return 400, b"do is on, off or tell\n", "text/plain"


STATE = {"roles": state}
POST = {"/api/roles": post}
