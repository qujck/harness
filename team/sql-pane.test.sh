#!/usr/bin/env bash
# Tests the SQL pane's server side: the component's routes over a
# stand-in program, and its page script's syntax. No database is read.
#
#   bash team/sql-pane.test.sh
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
if command -v node >/dev/null; then
  node --check "$HERE/components/sql/component.js" && echo "ok   the page script parses" || exit 1
  node - "$HERE/components/sql/component.js" <<'EOJ' || exit 1
// what is suggested at | in a statement: the first few, each led by its kind's first letter
const s = require("fs").readFileSync(process.argv[2], "utf8"), a = s.indexOf("const sqlKnown = {}"), b = s.indexOf("// where the caret is on the screen");
const m = new Function(s.slice(a, b) + ";return {sqlOffers, sqlKnown}")(), put = (db, got) => { m.sqlKnown["c\n" + db] = {got, at: Date.now()}; };
put("", {databases: ["app", "other_db"]}); put("other_db", {tables: {things: [["thing_id", "int"]]}});
put("app", {tables: {users: [["id", "int"], ["user_name", "text"], ["created_at", "datetime"]], user_roles: [["user_id", "int"], ["role", "text"]]}});
let bad = 0;
for (const [t, want] of [["sel|", "w:select"], ["select * from us|", "t:users t:user_roles"], ["select u.| from users u", "c:id c:user_name c:created_at"], ["select u.cre| from users as u where 1", "c:created_at"],
  ["select user_| from users u join user_roles r on r.user_id = u.id", "c:user_name c:user_id"], ["select * from other_db.|", "t:things"], ["select t.th| from other_db.things t", "c:thing_id"], ["select * from oth|", "d:other_db"],
  ["select | from users", null], ["select 'us|'", null], ["-- us|", null], ["select 1 /* us| */", null], ["select ';'; select * from user_r|", "t:user_roles"], ["select * from users, us|", "t:users t:user_roles"],
  ["SELECT COU|", "c:count"], ["select * from users where name| = 1", "c:user_name"], ["select * from users ord|", "w:order"], ["select 12|", null], ["select * from users s|", ""], ["select * from users wh|", "w:where"], ["select * from users u, user_roles l|", "w:left w:limit"], ["select id as us|", null]]) {
  const at = t.indexOf("|"), r = m.sqlOffers(t.replace("|", ""), at, "c", "app", false), got = r && r.hits.slice(0, 3).map(h => h.kind[0] + ":" + h.text).join(" ");
  if (got !== want) { bad = 1; console.log("FAIL suggested at " + t + "\n     got " + got + ", want " + want); }
}
const c = s.indexOf("const sqlLabel ="), d = s.indexOf("// a menu of the page's own:"), box = {value: "", selectionStart: 0, selectionEnd: 0, setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }, focus() {}};
const r = new Function("S", "document", "getComputedStyle", "sqlSuggestOff", "sqlDb", "sqlTaken", "sqlDbOf", "sqlFill", s.slice(c, d) + ";sqlShow = () => {};return {sqlAdd, sqlPut, sqlToRun, sqlStatements, sqlFollow}")({agents: [{name: "Ann"}]}, {activeElement: null, body: null}, () => ({}), () => {}, () => ({}), () => {}, p => p.dbs[p.conn] || "", () => {});
const p = {el: {querySelector: () => box, contains: () => false}, dbs: {}, put: {}, save() {}}, is = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) { bad = 1; console.log("FAIL " + what + "\n     got " + JSON.stringify(got) + ", want " + JSON.stringify(want)); } else console.log("ok   " + what); };
box.value = "select 1 -- mine"; r.sqlPut(p, "Ann", {connection: "srv", database: "app", thread: "AB-1", text: "select 'a;b'", n: 1});
is("an agent's statement goes under what is there", box.value, "select 1 -- mine\n;\n\n-- Ann · AB-1 · srv/app\nselect 'a;b';");
is("selected, to be run alone, as that agent's", r.sqlToRun(p), {sql: "select 'a;b'", part: true, from: {agent: "Ann", thread: "AB-1"}, label: "-- Ann · AB-1 · srv/app", at: [box.selectionStart, box.selectionEnd]}); is("on its server and database", [p.conn, p.dbs], ["srv", {srv: "app"}]);
r.sqlAdd(p, "select 3"); is("another accumulates", r.sqlStatements(box.value).length, 3);
box.setSelectionRange(3, 3); is("with nothing selected, the one the caret is in", r.sqlToRun(p), {sql: "select 1 -- mine", part: false, from: null, label: "", at: [0, 17]});
const in2 = box.value.indexOf("'a;b'"); box.setSelectionRange(in2, in2); is("an agent's is still known by the line over it", r.sqlToRun(p).from, {agent: "Ann", thread: "AB-1"});
p.conn = "other"; r.sqlFollow(p); is("and its server and database are picked again", [p.conn, p.dbs.srv], ["srv", "app"]); p.conn = "other"; r.sqlFollow(p); is("once: another can be picked for it", p.conn, "other");
box.setSelectionRange(box.value.length, box.value.length); is("after the last one, the last", r.sqlToRun(p).sql, "select 3");
const was = box.value; r.sqlAdd(p, "select 3"); is("one already there is selected, not added again", [box.value === was, r.sqlToRun(p).part], [true, true]);
box.value = ""; p.put = {}; r.sqlPut(p, "Ann", {connection: "srv", database: "app", text: "select 1", n: 2}); r.sqlAdd(p, "select 'mine'");
r.sqlPut(p, "Ann", {connection: "srv", database: "two", text: "select 11;", n: 3, update: true});
is("an agent's change to its statement takes its place", [box.value, r.sqlToRun(p).sql], ["-- Ann · srv/two\nselect 11;\n\nselect 'mine';", "select 11"]);
box.value = box.value.replace("11", "12"); r.sqlPut(p, "Ann", {connection: "srv", database: "two", text: "select 13", n: 4, update: true});
is("not of one the owner has changed: it goes under it", box.value, "-- Ann · srv/two\nselect 12;\n\nselect 'mine';\n\n-- Ann · srv/two\nselect 13;");
if (!bad) console.log("ok   what is suggested as a statement is typed");
process.exit(bad);
EOJ
fi
PYTHONDONTWRITEBYTECODE=1 python3 - "$HERE" "$T" <<'EOP'
import importlib.machinery, importlib.util, io, json, os, sys, types
here, T = sys.argv[1], sys.argv[2]
def load(name, path):
    loader = importlib.machinery.SourceFileLoader(name, path)
    mod = importlib.util.module_from_spec(importlib.util.spec_from_loader(name, loader)); loader.exec_module(mod)
    return mod
pane = load("pane", os.path.join(here, "components", "sql", "component.py"))
fails = 0
def expect(what, got, want):
    global fails
    print("ok  " if got == want else "FAIL", what, "" if got == want else f"\n     got {got!r}, want {want!r}")
    fails += got != want

program = os.path.join(T, "program")
with open(program, "w") as f:
    f.write("#!/usr/bin/env python3\nimport json, sys\nprint(json.dumps([{'id': 'db', 'name': 'db'}]) if sys.argv[1] == 'connections' else json.dumps({'asked': json.load(sys.stdin)}))\n")
os.chmod(program, 0o755)
os.environ["AGENT_SQL_PROGRAM"] = program
told, cleared = [], []
os.makedirs(os.path.join(T, "state"))
pane.init(types.SimpleNamespace(STATE_DIR=os.path.join(T, "state"), setting=lambda k: "", roster=lambda: [{"name": "Ann"}], live_sessions=lambda: {"Ann": {}, "Bob": {}}, panes=lambda: {"Ann": {}, "Bob": {}},
    joined=lambda: {}, now_iso=lambda: "now", seen_merge=lambda d: cleared.append(d), term_tell=lambda name, text, still, thread="": told.append((name, text, thread))))
def send(fn, body, origin="http://here"):
    raw = json.dumps(body).encode()
    code, out, _ = fn(types.SimpleNamespace(headers={"Content-Length": str(len(raw)), **({"Origin": origin} if origin else {})}, rfile=io.BytesIO(raw)))
    return code, json.loads(out) if out[:1] == b"{" else out.decode().strip()
expect("the databases are the program's", pane.state(), {"on": [{"id": "db", "name": "db"}], "error": "", "offers": {}, "attached": {}})
expect("the owner's query goes to the program", send(pane.run, {"connection": "db", "sql": "select 1", "limit": 5, "x": 1}), (200, {"asked": {"connection": "db", "sql": "select 1", "limit": 5}}))
expect("with the database picked", send(pane.run, {"connection": "db", "database": "app", "sql": "select 1"})[1], {"asked": {"connection": "db", "sql": "select 1", "database": "app"}})
expect("what a server holds is the owner's to ask", (send(pane.schema, {"connection": "db"}, None)[0], send(pane.schema, {"connection": "db", "database": "app"})), (403, (200, {"asked": {"connection": "db", "database": "app"}})))
expect("a command, which names no page, runs nothing", send(pane.run, {"connection": "db", "sql": "select 1"}, None)[0], 403)
expect("an agent shows a statement", send(pane.offer, {"as": "Ann", "connection": "db", "text": " select 2 ", "thread": "AB-1"}, None)[0], 200)
got = pane.state()["offers"]["Ann"]
expect("it waits in the pane", (got["text"], got["connection"], got["thread"]), ("select 2", "db", "AB-1"))
pane._offers["of"] = None
expect("a restart keeps it", list(pane.state()["offers"]), ["Ann"])
expect("no one else can show one", send(pane.offer, {"as": "Eve", "connection": "db", "text": "select 3"}, None)[0], 403)
expect("nor for a database not listed", send(pane.offer, {"as": "Ann", "connection": "no", "text": "select 3"}, None)[0], 400)
send(pane.taken, {"agent": "Ann", "n": got["n"] - 1})
expect("an older one taken leaves the newer", list(pane.state()["offers"]), ["Ann"])
send(pane.taken, {"agent": "Ann", "n": got["n"]})
expect("taken, it is gone", pane.state()["offers"], {})

with open(program, "w") as f:
    f.write("#!/usr/bin/env python3\nimport json, sys\nq = sys.argv[1] == 'run' and json.load(sys.stdin)\nprint(json.dumps([{'id': 'db', 'name': 'db'}] if not q else {'error': 'no table'} if 'bad' in q['sql'] else {'columns': [{'name': 'n'}, {'name': 'who'}], 'rows': [[str(i), None] for i in range(600)], 'more': True, 'ms': 4}))\n")
go = lambda sql, **k: send(pane.run, {"connection": "db", "sql": sql, "pane": "p1", **k})
expect("with no agent attached, none can read", (go("select 0")[0], send(pane.read, {"as": "Ann"}, None)[0], told), (200, 409, []))
expect("only the owner attaches", (send(pane.attach, {"pane": "p1", "agent": "Ann"}, None)[0], send(pane.attach, {"pane": "p1", "agent": "Eve"})[0]), (403, 409))
send(pane.attach, {"pane": "p1", "agent": "Ann"})
expect("the agent attached is told, and what ran before is not there", (told[-1][0], "attached you" in told[-1][1], send(pane.read, {"as": "Ann"}, None)[1]), ("Ann", True, {"text": ""}))
told.clear(); go("select 1"); send(pane.run, {"connection": "db", "sql": "select 9", "pane": "p2"})
text = send(pane.read, {"as": "Ann"}, None)[1]["text"]
expect("it reads what ran there and no other pane's, up to 500 rows", ("select 1" in text, "select 9" in text, "n\twho\n0\tnull" in text, "499\tnull\n… 100 more rows" in text), (True, False, True, True))
expect("once", (send(pane.read, {"as": "Ann"}, None)[1], told), ({"text": ""}, []))
go("select bad", **{"from": {"agent": "Ann", "thread": "AB-1"}})
expect("it is told how its own statement went, in its thread, whose ask is dealt with", (told[-1][0], "It failed: no table" in told[-1][1], told[-1][2], cleared), ("Ann", True, "AB-1", [{"thclear": {"Ann": {"AB-1": "now"}}}]))
with open(program, "a") as f:
    f.write("# the list is read again when the program changes\n")
with open(program) as f:
    was = f.read()
with open(program, "w") as f:
    f.write(was.replace("[{'id': 'db', 'name': 'db'}]", "[{'id': 'db', 'name': 'db'}, {'id': 'live', 'name': 'live', 'live': True, 'private': True}]"))
send(pane.read, {"as": "Ann"}, None); told.clear()
hush = lambda **k: send(pane.run, {"connection": "live", "sql": "select secret", "pane": "p1", **k})
expect("a private database's rows are the owner's, and no attached agent's", (len(hush()[1]["rows"]), send(pane.read, {"as": "Ann"}, None)[1], told), (600, {"text": ""}, []))
expect("nor can the owner pass them on by mistake", (send(pane.told, {"pane": "p1"})[0], told), (409, []))
hush(**{"from": {"agent": "Ann", "thread": "AB-1"}})
expect("an agent's own statement there: told it ran, and nothing it brought back", (len(told), "the owner's alone" in told[0][1], "select" in told[0][1]), (1, True, False))
send(pane.run, {"connection": "unlisted", "sql": "select secret", "pane": "p1"})
expect("one that is not listed is taken to be private", send(pane.read, {"as": "Ann"}, None)[1], {"text": ""})
go("select 5")
expect("the others are read as before", ("select 5" in send(pane.read, {"as": "Ann"}, None)[1]["text"], send(pane.told, {"pane": "p1"})[0]), (True, 200))
pane._att["of"] = None
expect("a restart keeps who is attached, and no rows", (pane.state()["attached"], send(pane.read, {"as": "Ann"}, None)[1]), ({"p1": "Ann"}, {"text": ""}))
expect("no rows are written to disk", any("null" in open(os.path.join(d, f)).read() for d, _, fs in os.walk(os.path.join(T, "state")) for f in fs), False)
send(pane.attach, {"pane": "p1", "agent": "Bob"})
expect("another takes its place", (pane.state()["attached"], send(pane.read, {"as": "Ann"}, None)[0], [t[0] for t in told[-2:]]), ({"p1": "Bob"}, 409, ["Ann", "Bob"]))
send(pane.attach, {"pane": "p1", "agent": ""})
expect("detached", pane.state()["attached"], {})
os.environ["AGENT_SQL_PROGRAM"] = os.path.join(T, "none")
expect("with no program the pane says so", (pane.state()["on"], "is not there" in pane.state()["error"]), ([], True))
os.environ.pop("AGENT_SQL_PROGRAM")
expect("with none named it says what to set", "AGENT_SQL_PROGRAM is not set" in pane.state()["error"], True)
sys.exit(1 if fails else 0)
EOP
