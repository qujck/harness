"""The SQL component: the SQL pane's databases, the queries the owner runs there, and the statements agents show in it.
The page holds no database login: AGENT_SQL_PROGRAM, a program of the project's own, lists the databases and
runs each query; none ships, as it is what holds the way to the databases. Give it read-only logins: the page passes on
whatever is typed. Name the component in AGENT_WEB_COMPONENTS (`sql`) to have the pane. The program is run as

  connections   prints the databases, [{"id", "name", "kind": "mysql", "clickhouse" or "postgres", "group", "note", "user",
                "live": true on one the pane asks about before it is used, "private": true on one whose rows
                are the owner's alone: no agent attached to the pane reads what is run there}]
  schema        reads {"connection", "database"} on stdin and prints what is there: with no database, the server's,
                {"databases": [names]}; with one, {"tables": {table: [[column, type]]}}; or {"error"}
  run           reads {"connection", "database", "sql", "limit", "timeout"} on stdin and prints
                {"columns": [{"name", "num"}], "rows": [[text or null]], "more": true when cut at the limit, "ms"}, or
                {"error"}. One may take "app*" as a database, every one named app and a number: it then adds
                "databases", how many answered, and "failed", {database: why}

The routes:

  GET  /api/state's "sql"   {"on": [databases], "error", "offers": {agent: {"n", "connection", "database", "text", "thread", "at"}},
                             "attached": {pane: agent}}
  POST /api/sql/run         {"connection", "database", "sql", "limit", "timeout", "pane", "from"}: the owner's alone;
                            from: {"agent", "thread"}, whose statement it is
  POST /api/sql/schema      {"connection", "database"}: the server's databases, or one's tables and columns, as the
                            program's schema has them, kept SCHEMA_KEPT seconds; the owner's alone
  POST /api/sql/attach      {"pane", "agent"}: the owner attaches an agent to a pane, or with "" detaches it
  POST /api/sql/tell        {"pane"}: the owner tells the attached agent how the last query there went
  POST /api/sql/read        {"as", "wait"}: agent-sql's; the queries run in its pane since it last read, with their rows
  POST /api/sql/taken       {"agent", "n"}: the owner has taken an agent's statement into the box, or put it aside
  POST /api/sql/offer       {"as", "connection", "database", "text", "thread"}: agent-sql's; an empty text takes the statement back

An agent's statement waits in the pane for the owner to run, change or put aside: nothing runs until the owner presses
Run. The rows go to the owner's browser, and to the agent the owner has attached to that pane, as a terminal's output
does: it can read what is run there from then on, and is told when a statement of its own has run. Offers and
attachments are kept across a restart of the page; rows are held in memory alone, the last RUNS of a pane with an agent."""
import json
import os
import subprocess
import threading
import time

WEB = None
TEXT_MAX, AT_ONCE = 100_000, 4
RUNS, READ_ROWS, READ_MAX, TOLD_ROWS = 20, 500, 60_000, 20   # runs held; rows of one read, characters of a read, rows told
_lock, _slots = threading.Lock(), threading.Semaphore(AT_ONCE)
_list = {"at": 0, "stamp": None, "on": [], "error": ""}
_offers = {"of": None}
SCHEMA_KEPT, _schema = 600, {}   # (connection, database) -> (when, what is there)
_att = {"of": None}   # pane -> {"agent", "runs": [...], "read": how many of all its runs the agent has read, "n": how many there have been}
_ran = threading.Condition(_lock)


def init(web):
    global WEB
    WEB = web


def program():
    return os.path.expanduser(os.environ.get("AGENT_SQL_PROGRAM") or WEB.setting("AGENT_SQL_PROGRAM") or "")


def offers_path():
    return os.path.join(WEB.STATE_DIR, "sql-offers.json")


def offers():
    if _offers["of"] is None:
        try:
            got = json.load(open(offers_path()))
        except (OSError, ValueError):
            got = {}
        _offers["of"] = got if isinstance(got, dict) else {}
    return _offers["of"]


def keep(of):
    _offers["of"] = of
    os.makedirs(os.path.dirname(offers_path()), exist_ok=True)
    tmp = offers_path() + ".tmp"
    with open(tmp, "w") as f:
        json.dump(of, f)
    os.replace(tmp, offers_path())


def attached():
    if _att["of"] is None:
        try:
            got = json.load(open(offers_path() + ".attached"))
        except (OSError, ValueError):
            got = {}
        _att["of"] = {p: {"agent": a, "runs": [], "read": 0, "n": 0} for p, a in got.items() if isinstance(a, str)} if isinstance(got, dict) else {}
    return _att["of"]


def keep_attached():
    os.makedirs(os.path.dirname(offers_path()), exist_ok=True)
    with open(offers_path() + ".attached", "w") as f:
        json.dump({p: t["agent"] for p, t in attached().items()}, f)


def cells(row, longest):
    return "\t".join("null" if v is None else " ".join(v.split())[:longest] + ("…" if len(v) > longest else "") for v in row)


def run_words(r, most, longest=2000):
    """One query and what came of it, as an agent reads it: up to `most` of its rows, tab-separated under their names."""
    got = r["got"]
    if got.get("error"):
        return f"It failed: {got['error']}"
    rows = got.get("rows") or []
    failed = [f"{d} did not answer: {why}" for d, why in (got.get("failed") or {}).items()]
    out = [*failed, f"{len(rows)}{' (and there are more)' if got.get('more') else ''} row{'' if len(rows) == 1 else 's'} in {got.get('ms', 0)} ms"]
    if rows:
        out += [cells([c["name"] for c in got["columns"]], 200), *(cells(x, longest) for x in rows[:most])]
        if len(rows) > most:
            out.append(f"… {len(rows) - most} more rows")
    return "\n".join(out)


def tell(pane, t, r):
    """Tells a pane's agent how a query there went, in the thread its statement was for."""
    few = "" if r["got"].get("error") else f" The first {TOLD_ROWS} rows at most are here; team/agent-sql read has them all."
    WEB.term_tell(t["agent"], f"A query in the owner's SQL pane has run on {r['connection']}.{few}\n```\n{r['sql'][:2000]}\n```\n```\n{run_words(r, TOLD_ROWS, 200)}\n```",
                  lambda: attached().get(pane) is t, r["thread"])


def databases():
    """The databases the program lists, asked again when the program changes, or a minute after it failed."""
    path = program()
    if not path:
        return {"on": [], "error": "AGENT_SQL_PROGRAM is not set: it names the program that lists the databases and runs each query"}
    try:
        stamp = (path, os.stat(path).st_mtime_ns)
    except OSError:
        return {"on": [], "error": f"{path} is not there: it lists the databases and runs each query"}
    if _list["stamp"] != stamp or _list["error"] and time.time() - _list["at"] > 60:
        _list.update(at=time.time(), stamp=stamp, on=[], error="")
        try:
            r = subprocess.run([path, "connections"], capture_output=True, text=True, timeout=10)
            _list["on"] = [c for c in json.loads(r.stdout) if isinstance(c, dict) and c.get("id") and c.get("name")]
        except (OSError, ValueError, TypeError, subprocess.SubprocessError) as e:
            _list["error"] = f"{path} did not list its databases: {type(e).__name__}"
    return {"on": _list["on"], "error": _list["error"]}


def state():
    with _lock:
        return {**databases(), "offers": dict(offers()), "attached": {p: t["agent"] for p, t in attached().items()}}


def body(h):
    try:
        got = json.loads(h.rfile.read(max(0, min(int(h.headers.get("Content-Length") or 0), 4 * TEXT_MAX))) or b"{}")
    except ValueError:
        return {}
    return got if isinstance(got, dict) else {}


def say(code, what):
    return (code, json.dumps(what).encode(), "application/json") if isinstance(what, dict) else (code, (what + "\n").encode(), "text/plain")


def run(h):
    if not h.headers.get("Origin"):   # a browser names one on a send: a command does not
        return say(403, "only the owner runs a query, on the team page")
    q = body(h)
    if not isinstance(q.get("sql"), str) or len(q["sql"]) > TEXT_MAX:
        return say(400, f"no statement, or one over {TEXT_MAX} characters")
    ask = {"connection": str(q.get("connection") or ""), "sql": q["sql"], **({"database": q["database"][:64]} if isinstance(q.get("database"), str) and q["database"] else {}),
           **{k: q[k] for k in ("limit", "timeout") if isinstance(q.get(k), int)}}
    if not _slots.acquire(blocking=False):
        return say(409, f"{AT_ONCE} queries are already running: try again when one ends")
    try:
        r = subprocess.run([program(), "run"], input=json.dumps(ask), capture_output=True, text=True, timeout=180)
        got = json.loads(r.stdout)
    except subprocess.TimeoutExpired:
        got = {"error": "no answer in three minutes"}
    except (OSError, ValueError):
        got = {"error": f"{program()} gave no answer"}
    finally:
        _slots.release()
    got = got if isinstance(got, dict) else {"error": "an answer that is not one"}
    by = q.get("from") if isinstance(q.get("from"), dict) else {}
    agent, thread = str(by.get("agent") or ""), str(by.get("thread") or "")[:80]
    if agent and thread:   # running the statement it asked for answers the agent's ask in that thread
        WEB.seen_merge({"thclear": {agent: {WEB.joined().get(thread.lower(), {}).get("to") or thread: WEB.now_iso()}}})
    with _lock:
        t = attached().get(str(q.get("pane") or ""))
        alone = private(ask["connection"])
        if t:
            t["alone"] = alone
        if t and not alone:
            r = {"sql": ask["sql"].strip(), "connection": ask["connection"] + (f", database {ask['database']}" if ask.get("database") else ""), "at": time.strftime("%H:%M"), "got": got, "thread": thread if agent == t["agent"] else ""}
            t["runs"], t["n"] = (t["runs"] + [r])[-RUNS:], t["n"] + 1
            _ran.notify_all()
    if t and alone and agent == t["agent"]:
        WEB.term_tell(agent, f"The owner has run your statement on {ask['connection']}. What came back is the owner's alone: you cannot read it.", lambda: attached().get(q["pane"]) is t, thread)
    elif t and agent == t["agent"]:
        tell(q["pane"], t, r)
    return say(200, got)


def schema(h):
    if not h.headers.get("Origin"):
        return say(403, "only the owner can do that, on the team page")
    q = body(h)
    key = str(q.get("connection") or ""), str(q.get("database") or "")
    at, got = _schema.get(key, (0, None))
    if time.time() - at > SCHEMA_KEPT:
        try:
            r = subprocess.run([program(), "schema"], input=json.dumps({"connection": key[0], "database": key[1]}), capture_output=True, text=True, timeout=90)
            got = json.loads(r.stdout)
        except (OSError, ValueError, subprocess.SubprocessError):
            got = {"error": f"{program()} did not say what is there"}
        if "error" not in got:
            _schema[key] = time.time(), got
    return say(200, got)


def attach(h):
    if not h.headers.get("Origin"):
        return say(403, "only the owner can do that, on the team page")
    q = body(h)
    pane, name = str(q.get("pane") or "")[:40], str(q.get("agent") or "")
    if not pane:
        return say(400, "no pane named")
    if name and (name not in WEB.live_sessions() or name not in WEB.panes()):
        return say(409, "that agent is not running in a pane")
    with _lock:
        of = attached()
        was = of.get(pane)
        if was and was["agent"] == name:
            return say(200, {"ok": True})
        gone = [was["agent"]] if was else []
        for p in [p for p, t in of.items() if p == pane or t["agent"] == name]:
            del of[p]
        if name:
            of[pane] = {"agent": name, "runs": [], "read": 0, "n": 0}
        keep_attached()
        _ran.notify_all()
        t = of.get(pane)
    for a in gone:
        WEB.term_tell(a, "You are no longer attached to the owner's SQL pane: " + ("the owner attached another agent to it." if name else "the owner detached you."), lambda: True)
    if t:
        WEB.term_tell(name, "The owner has attached you to their SQL pane on the team page. You can read the queries run there from now on and their rows (nothing from before), and show "
                      "the owner a statement to run; only the owner can run it. team/agent-sql read: what has run since you last read. agent-sql read --wait: the same, once a "
                      "query has run (run it in the background to be woken by it). agent-sql offer --on DATABASE-ID --thread '#123' 'select …': puts a statement in the box for the owner to run, for the ticket "
                      "or thread it is for; you are told when it has run. With --update it takes the place of your last one there: use that when the owner asks you to change a query. agent-sql databases: the ids --on takes. Rows can hold real people's details: use them only for what the owner has asked, and put "
                      "none in a ticket, a pull request, a record or a message to another agent. If the owner has asked nothing yet, wait for them.", lambda: attached().get(pane) is t)
    return say(200, {"ok": True})


def private(connection):
    """Are a connection's rows the owner's alone? One that is not listed is taken to be."""
    return next((bool(c.get("private")) for c in databases()["on"] if c["id"] == connection), True)


def told(h):
    if not h.headers.get("Origin"):
        return say(403, "only the owner can do that, on the team page")
    pane = str(body(h).get("pane") or "")
    with _lock:
        t = attached().get(pane)
    if t and t.get("alone"):
        return say(409, "the last query ran on a database whose rows are yours alone")
    if not t or not t["runs"]:
        return say(409, "nothing has run there since the agent was attached" if t else "no agent is attached to that pane")
    tell(pane, t, t["runs"][-1])
    return say(200, {"ok": True})


def read(h):
    q = body(h)
    wait = q.get("wait") if isinstance(q.get("wait"), (int, float)) else 0
    with _lock:
        mine = lambda: next((t for t in attached().values() if t["agent"] == q.get("as")), None)
        t = mine()
        if not t:
            return say(409, "you are not attached to a SQL pane: the owner attaches you on the team page")
        if t["n"] == t["read"] and wait > 0:
            _ran.wait_for(lambda: mine() is not t or t["n"] > t["read"], min(50, wait))
        if mine() is not t:
            return say(409, "you are no longer attached to the SQL pane")
        new, t["read"] = t["runs"][-(t["n"] - t["read"]):] if t["n"] > t["read"] else [], t["n"]
    text = "\n\n".join(f"At {r['at']}, on {r['connection']}:\n{r['sql']}\n\n{run_words(r, READ_ROWS)}" for r in new)
    return say(200, {"text": text if len(text) <= READ_MAX else text[:READ_MAX] + "\n… cut here: ask the owner to run a narrower query"})


def taken(h):
    if not h.headers.get("Origin"):
        return say(403, "only the owner can do that, on the team page")
    q = body(h)
    with _lock:
        of = dict(offers())
        if of.get(q.get("agent"), {}).get("n") == q.get("n"):
            del of[q["agent"]]
            keep(of)
    return say(200, {"ok": True})


def offer(h):
    q = body(h)
    name, text, thread = q.get("as"), q.get("text"), q.get("thread") or ""
    if name not in {r["name"] for r in WEB.roster()}:
        return say(403, "no agent of that name is on the roster")
    if not isinstance(text, str) or len(text) > TEXT_MAX or not isinstance(thread, str):
        return say(400, f"no statement, or one over {TEXT_MAX} characters")
    with _lock:
        on, of = databases()["on"], dict(offers())
        if not text.strip():
            of.pop(name, None)
        elif q.get("connection") not in [c["id"] for c in on]:
            return say(400, "no such database: one of " + ", ".join(c["id"] for c in on))
        else:
            of[name] = {"n": time.time_ns() // 1_000_000, "connection": q["connection"], "database": str(q.get("database") or "")[:64], "text": text.strip(), "thread": thread[:80], "at": int(time.time()),
                        **({"update": True} if q.get("update") is True else {})}
        keep(of)
    return say(200, {"ok": True})


STATE = {"sql": state}
POST = {"/api/sql/run": run, "/api/sql/taken": taken, "/api/sql/offer": offer, "/api/sql/schema": schema, "/api/sql/attach": attach,
        "/api/sql/tell": told, "/api/sql/read": read}
