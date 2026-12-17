#!/usr/bin/env bash
# Tests the team page's components (see "components" in lib/agents_web.py): none named, the page is the one it ships;
# each named folder's routes, state, roster, feed, page values, css, js and themes join the page's, in order; a bare name
# resolves in team/components unless AGENT_WEB_COMPONENTS_DIR says otherwise; and the shipped win98, spectrum, xp, vista, win81 and tomb themes
# load, their css scoped to their theme, and the shipped roles, lanes and pipelines panes load. Every other component is written here and served on a free port of 127.0.0.1;
# nothing live is read.
#
#   bash team/components.test.sh
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
HOME="$T" AGENT_WEB_PORT=8999 PYTHONDONTWRITEBYTECODE=1 python3 - "$HERE" "$T" <<'EOF'
import contextlib, importlib.machinery, importlib.util, io, json, os, sys, threading, time, urllib.error, urllib.request
here, T = sys.argv[1], sys.argv[2]

fails = 0
def expect(what, got, want):
    global fails
    if got == want:
        print("ok  ", what)
    else:
        print("FAIL", what, f"\n     got {got!r}, want {want!r}")
        fails += 1

def load(components, folder=None):
    """agents_web.py as a module with AGENT_WEB_COMPONENTS set, and what it printed to stderr as it loaded. folder is
    AGENT_WEB_COMPONENTS_DIR: the test's own by default, "" for none set."""
    os.environ["AGENT_WEB_COMPONENTS"] = components
    os.environ["AGENT_WEB_COMPONENTS_DIR"] = os.path.join(T, "shipped") if folder is None else folder
    loader = importlib.machinery.SourceFileLoader("agents_web", os.path.join(here, "lib", "agents_web.py"))
    m = importlib.util.module_from_spec(importlib.util.spec_from_loader("agents_web", loader))
    sys.modules["agents_web"] = m
    err = io.StringIO()
    with contextlib.redirect_stderr(err):
        loader.exec_module(m)
    return m, err.getvalue()

def serve(w):
    s = w.ThreadingHTTPServer(("127.0.0.1", 0), w.Handler)
    w.PORT = s.server_address[1]
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s

def call(w, path, method="GET", body=None, team=True):
    url = f"http://127.0.0.1:{w.PORT}{path}"
    req = urllib.request.Request(url, data=body, method=method, headers={"X-Team-Say": "1"} if team else {})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()

def component(path, py="", js="", css=""):
    os.makedirs(path, exist_ok=True)
    for name, text in (("component.py", py), ("component.js", js), ("component.css", css)):
        if text:
            with open(os.path.join(path, name), "w") as f:
                f.write(text)

src = open(os.path.join(here, "lib", "agents_web.py"), encoding="utf-8").read()
shipped = src[src.index('PAGE = r"""') + len('PAGE = r"""'):]
shipped = shipped[:shipped.index('\n"""\n') + 1]

w, err = load("")
expect("none named: the page is the one it ships, byte for byte", w.PAGE == shipped, True)
expect("  nothing printed, no component loaded", (err, w.COMPONENTS), ("", []))
expect("  the hooks are empty", (w.COMPONENT_GET, w.COMPONENT_ROSTER([]), w.COMPONENT_FEED("Zed", [1]), w.COMPONENT_START), ({}, [], [1], []))

component(os.path.join(T, "shipped", "one"), py='''
WEB = None
def init(web):
    global WEB
    WEB = web
GET = {"/api/one": lambda h: (200, b"one", "text/plain"), "/api/both": lambda h: (200, b"from one", "text/plain")}
GET_MATCH = {r"/api/one/(\\w+)": lambda h, m: (200, m.group(1).encode(), "text/plain")}
POST = {"/api/one": lambda h: (200, b"posted", "text/plain")}
POST_MATCH = {r"/api/agent/(\\w+)/poke": lambda h, m: (200, ("poked " + m.group(1)).encode(), "text/plain"),
              r"/api/agent/(\\w+)/say": lambda h, m: None}
def passed(h):
    h.send(200, (h.command + " " + h.path).encode(), "text/plain")
PASS = {"/pass": passed}
STATE = {"one": lambda: 1}
ROSTER = lambda live: [{"name": "One", "role": "Developer"}]
FEED = lambda name, items: items + ["one"]
PAGE_VALUES = {"__ONE__": lambda: "filled"}
started = []
START = lambda: started.append("one")
''', js='COMPONENT_PANES.one = {html: () => "__ONE__"};\n', css=".one{color:red}")
component(os.path.join(T, "mine"), py='''
GET = {"/api/both": lambda h: (200, b"from mine", "text/plain")}
ROSTER = lambda live: [{"name": "Mine", "role": "Tester"}]
FEED = lambda name, items: items + ["mine"]
START = lambda: None
''', js='COMPONENT_PANES.mine = {html: () => ""};\n', css=".mine{color:blue}")
component(os.path.join(T, "shipped", "broken"), py="raise RuntimeError('no')\n", js="COMPONENT_PANES.broken = {};\n")

w, err = load(f"one {T}/mine")
one = w.COMPONENTS[0]
expect("two components, a bare name and a path, both loaded", len(w.COMPONENTS), 2)
expect("  init is given agents_web's module", one.WEB is w, True)
expect("  a later component's route wins", w.COMPONENT_GET["/api/both"](None)[1], b"from mine")
expect("  roster rows joined in order", [r["name"] for r in w.COMPONENT_ROSTER([])], ["One", "Mine"])
expect("  feed chained in order", w.COMPONENT_FEED("Zed", ["x"]), ["x", "one", "mine"])
expect("  every START kept", len(w.COMPONENT_START), 2)
a, b = w.PAGE.index(".one{color:red}"), w.PAGE.index(".mine{color:blue}")
expect("  css at the end of the style, in order", a < b and w.PAGE.index(".mine{color:blue}</style>") == b == w.PAGE.index("</style>") - len(".mine{color:blue}"), True)
a, b = w.PAGE.index("COMPONENT_PANES.one ="), w.PAGE.index("COMPONENT_PANES.mine =")
expect("  js in scripts after the page's own, in order", w.PAGE.index("const COMPONENT_PANES = {};") < a < b, True)
expect("  the page still ends as it did", w.PAGE.endswith("</script>\n</body>\n</html>\n"), True)

s = serve(w)
expect("GET: a component's path", call(w, "/api/one"), (200, "one"))
expect("GET_MATCH: a component's pattern", call(w, "/api/one/abc"), (200, "abc"))
expect("GET: the page's own routes unchanged", call(w, "/api/nothing")[0], 404)
expect("GET /: page values filled in", "filled" in call(w, "/")[1] and "__ONE__" not in call(w, "/")[1], True)
expect("POST: a component's path", call(w, "/api/one", "POST", b"{}"), (200, "posted"))
expect("  past the page's guard", call(w, "/api/one", "POST", b"{}", team=False)[0], 403)
expect("POST_MATCH: a component's pattern", call(w, "/api/agent/Zed/poke", "POST", b"{}"), (200, "poked Zed"))
expect("  None leaves the path to the page's routes, here none", call(w, "/api/agent/9/say", "POST", b"{}")[0], 404)
expect("PASS: any method on the prefix", (call(w, "/pass", "PUT", b"")[1], call(w, "/pass/x?y=1", "DELETE")[1]),
       ("PUT /pass", "DELETE /pass/x?y=1"))
expect("  and none beside it", call(w, "/passing", "PUT", b"")[0], 404)
s.shutdown()
w.COMPONENT_START[0]()
expect("START: run as given", one.started, ["one"])

w, err = load("broken nowhere one")
expect("a missing folder and a failed component.py are skipped with a warning",
       ("nowhere not found" in err, "broken not loaded: RuntimeError('no')" in err, len(w.COMPONENTS)), (True, True, 1))
expect("  a folder's js still goes in without its component.py", "COMPONENT_PANES.broken" in w.PAGE, True)
expect("  the missing one leaves nothing", w.PAGE.count("<script>"), shipped.count("<script>") + 2)
# with no AGENT_WEB_COMPONENTS_DIR, a bare name is a folder of the repository's own team/components
w, err = load("win98 spectrum", "")
expect("no folder set: bare names resolve in team/components", (err, w.COMPONENT_DIRS),
       ("", [os.path.join(here, "components", "win98"), os.path.join(here, "components", "spectrum")]))

# themes: each folder's theme.json, in order, written before the page's first script only when there are some
component(os.path.join(T, "shipped", "teal"), css=".teal{}")
with open(os.path.join(T, "shipped", "teal", "theme.json"), "w") as f:
    f.write('{"id": "teal", "name": "≈ Teal", "base": "dark"}')
component(os.path.join(T, "shipped", "pair"), css=".pair{}")
with open(os.path.join(T, "shipped", "pair", "theme.json"), "w") as f:
    f.write('[{"id": "sand", "name": "◇ Sand"}, {"id": "teal", "name": "≈ Again"}, {"id": "Bad Id", "name": "x"}]')
component(os.path.join(T, "shipped", "junk"), css=".junk{}")
with open(os.path.join(T, "shipped", "junk", "theme.json"), "w") as f:
    f.write('{not json')
w, err = load("one")
expect("no theme.json: no themes script", "<script>const COMPONENT_THEMES" in w.PAGE, False)
w, err = load("teal pair junk")
expect("themes in order, base light unless dark, a repeated id skipped",
       w.component_themes(), [{"id": "teal", "name": "≈ Teal", "base": "dark"}, {"id": "sand", "name": "◇ Sand", "base": "light"}])
expect("  the repeat, a bad id and a malformed file warned of",
       ("theme teal is already" in err, "bad theme" in err, "junk theme not loaded" in err), (True, True, True))
at = w.PAGE.index("<script>const COMPONENT_THEMES = ")
expect("  written before the page's first script", at == w.PAGE.index("<script"), True)
expect("  and the page reads it into its list", "...MORE_THEMES.map(t => t.id)" in w.PAGE, True)
with open(os.path.join(T, "shipped", "teal", "theme.json"), "w") as f:
    f.write('{"id": "x", "name": "</script><b>"}')
w, err = load("teal")
expect("  a name cannot close the script", "</script><b>" in w.PAGE, False)
# the repository's own win98 theme
w, err = load("win98", os.path.join(here, "components"))
expect("the shipped win98 component loads its theme", (err, w.component_themes()), ("", [{"id": "win98", "name": "⊞ Windows 98", "base": "light"}]))
css = open(os.path.join(here, "components", "win98", "component.css"), encoding="utf-8").read()
import re as _re
rules = [r.strip() for r in _re.findall(r"([^{}]+)\{", _re.sub(r"/\*.*?\*/", "", css, flags=_re.S)) if not r.strip().startswith("@") and not _re.fullmatch(r"[\d%,\s]+", r.strip())]
def parts(sel):   # a selector list split at its own commas, not those inside :is() or :not()
    out, depth, cur = [], 0, ""
    for ch in sel:
        depth += (ch == "(") - (ch == ")")
        if ch == "," and depth == 0:
            out.append(cur)
            cur = ""
        else:
            cur += ch
    return out + [cur]
loose = [p for r in rules for p in parts(r) if not p.strip().startswith('html[data-theme="win98"]')]
expect("  every rule of its css applies only under its theme", loose, [])
# the repository's Spectrum theme, the same way
w, err = load("spectrum", os.path.join(here, "components"))
expect("the shipped spectrum component loads its theme", (err, w.component_themes()), ("", [{"id": "spectrum", "name": "▙ Spectrum", "base": "dark"}]))
css = open(os.path.join(here, "components", "spectrum", "component.css"), encoding="utf-8").read()
rules = [r.strip() for r in _re.findall(r"([^{}]+)\{", _re.sub(r"/\*.*?\*/", "", css, flags=_re.S)) if not r.strip().startswith("@") and not _re.fullmatch(r"[\d%,\s]+", r.strip())]
loose = [p for r in rules for p in parts(r) if not p.strip().startswith('html[data-theme="spectrum"]')]
expect("  every rule of its css applies only under its theme", loose, [])
# the repo's Windows XP theme, the same way
w, err = load("xp", os.path.join(here, "components"))
expect("the shipped xp component loads its theme", (err, w.component_themes()), ("", [{"id": "xp", "name": "⊞ Windows XP", "base": "light"}]))
css = open(os.path.join(here, "components", "xp", "component.css"), encoding="utf-8").read()
rules = [r.strip() for r in _re.findall(r"([^{}]+)\{", _re.sub(r"/\*.*?\*/", "", css, flags=_re.S)) if not r.strip().startswith("@") and not _re.fullmatch(r"[\d%,\s]+", r.strip())]
loose = [p for r in rules for p in parts(r) if not p.strip().startswith('html[data-theme="xp"]')]
expect("  every rule of its css applies only under its theme", loose, [])
# the repo's Tomb theme, the same way
w, err = load("tomb", os.path.join(here, "components"))
expect("the shipped tomb component loads its theme", (err, w.component_themes()), ("", [{"id": "tomb", "name": "☥ Tomb", "base": "dark"}]))
css = open(os.path.join(here, "components", "tomb", "component.css"), encoding="utf-8").read()
rules = [r.strip() for r in _re.findall(r"([^{}]+)\{", _re.sub(r"/\*.*?\*/", "", css, flags=_re.S)) if not r.strip().startswith("@") and not _re.fullmatch(r"[\d%,\s]+", r.strip())]
loose = [p for r in rules for p in parts(r) if not p.strip().startswith('html[data-theme="tomb"]')]
expect("  every rule of its css applies only under its theme", loose, [])
# the repo's Windows Vista theme, the same way
w, err = load("vista", os.path.join(here, "components"))
expect("the shipped vista component loads its theme", (err, w.component_themes()), ("", [{"id": "vista", "name": "⊞ Windows Vista", "base": "light"}]))
css = open(os.path.join(here, "components", "vista", "component.css"), encoding="utf-8").read()
rules = [r.strip() for r in _re.findall(r"([^{}]+)\{", _re.sub(r"/\*.*?\*/", "", css, flags=_re.S)) if not r.strip().startswith("@") and not _re.fullmatch(r"[\d%,\s]+", r.strip())]
loose = [p for r in rules for p in parts(r) if not p.strip().startswith('html[data-theme="vista"]')]
expect("  every rule of its css applies only under its theme", loose, [])
# the repo's Windows 8.1 theme, the same way
w, err = load("win81", os.path.join(here, "components"))
expect("the shipped win81 component loads its theme", (err, w.component_themes()), ("", [{"id": "win81", "name": "⊞ Windows 8.1", "base": "light"}]))
css = open(os.path.join(here, "components", "win81", "component.css"), encoding="utf-8").read()
rules = [r.strip() for r in _re.findall(r"([^{}]+)\{", _re.sub(r"/\*.*?\*/", "", css, flags=_re.S)) if not r.strip().startswith("@") and not _re.fullmatch(r"[\d%,\s]+", r.strip())]
loose = [p for r in rules for p in parts(r) if not p.strip().startswith('html[data-theme="win81"]')]
expect("  every rule of its css applies only under its theme", loose, [])
# the repo's Roles pane: it loads, adds the roles field of the state and its route, and its pane is on the page
w, err = load("roles", os.path.join(here, "components"))
expect("the shipped roles component loads with its state, its route and its pane",
       (err, "roles" in w.COMPONENT_STATE, "/api/roles" in w.COMPONENT_POST, "COMPONENT_PANES.roles" in w.PAGE), ("", True, True, True))
# the repo's Lanes pane: it loads, adds the worklanes field and its routes; off, it says so; on, an edit from the pane is
# one work-queue.py lane command on the queue, and the By day view reads it back
os.environ.update(AGENT_WORK_QUEUE=os.path.join(T, "lanes-wq.json"), AGENT_LANE_NEXT_CMD="true", AGENT_REVIEW_QUEUE=os.path.join(T, "none.json"))
os.environ.pop("AGENT_LANES", None)
w, err = load("lanes", os.path.join(here, "components"))
w.ROOT = T   # no delivery lead's local file here: lanes are off
expect("the shipped lanes component loads with its state, its routes and its pane",
       (err, "worklanes" in w.COMPONENT_STATE, "/api/worklanes" in w.COMPONENT_POST, "/api/worklanes/days" in w.COMPONENT_GET,
        "COMPONENT_PANES.worklanes" in w.PAGE), ("", True, True, True, True))
expect("  off, its state says so", w.COMPONENT_STATE["worklanes"](), {"off": True, "lanes": []})
os.environ["AGENT_LANES"] = "1"
w.ROOT = os.path.dirname(here)   # team/work-queue.py
s = serve(w)
code, said = call(w, "/api/worklanes", "POST", json.dumps({"do": "new", "args": ["Mail"]}).encode())
code2, _ = call(w, "/api/worklanes", "POST", json.dumps({"do": "add", "args": ["Mail", "feat_one", "the first"]}).encode())
lanes = {l["name"]: l for l in w.COMPONENT_STATE["worklanes"]()["lanes"]}
expect("  on, an edit is a lane command on the queue", (code, code2, [i["key"] for i in lanes["Mail"]["items"]]), (200, 200, ["feat_one"]))
code, said = call(w, "/api/worklanes", "POST", json.dumps({"do": "frob", "args": []}).encode())
expect("  a command it does not take is refused", code, 400)
code, said = call(w, "/api/worklanes", "POST", json.dumps({"do": "add", "args": ["Nope", "feat_two"]}).encode())
expect("  and a refusal is said back", (code, "no lane 'Nope'" in said), (400, True))
code, body = call(w, "/api/worklanes/days?days=2")
expect("  By day reads the queue", (code, json.loads(body)), (200, {"events": []}))
# a spawn's UTC stamp read as UTC, whatever the box's zone and its summer time (Sydney is on summer time in December)
at = int(time.time()) - 7200
open(os.path.join(T, "spawns.tsv"), "w").write(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(at)) + "\tTim\tdeveloper\tfeat_one\n")
os.environ.update(AGENT_SPAWN_LOG=os.path.join(T, "spawns.tsv"), TZ="Australia/Sydney")
time.tzset()
code, body = call(w, "/api/worklanes/days?days=2")
os.environ.pop("TZ"); os.environ.pop("AGENT_SPAWN_LOG")
time.tzset()
expect("  and a start from the spawn log at its UTC time, in summer time too",
       [e["at"] for e in json.loads(body)["events"] if e["kind"] == "started"], [at])
s.shutdown()
os.environ.pop("AGENT_LANES", None)
# the Lanes pane's Now view: what it reads from the review queue beside each ticket's step
def component_py(name):
    spec = importlib.util.spec_from_file_location(f"component_{name.replace('-', '_')}", os.path.join(here, "components", name, "component.py"))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); m.init(w)
    return m
ln, now, gh = component_py("lanes"), 2_000_000_000, lambda n: f"https://github.com/own/app/pull/{n}"
items = [{"kind": "code", "key": "T1", "pr": gh(5), "state": "taken", "taken_by": "Rev", "added": now - 600},
         {"kind": "code", "key": "T2", "pr": gh(6), "by": "Dev", "state": "done", "verdict": "findings", "grades": {"breaks": 1, "tidy": 0}, "added": now - 900, "closed": now - 300, "passed": now - 200},
         {"kind": "code", "key": "T2", "pr": gh(7), "state": "lead", "verdict": "findings", "added": now - 400, "closed": now - 100},
         *({"kind": "code", "key": "T3", "pr": gh(8), "state": "done", "verdict": "clean", "added": now - 9000, "closed": now - 9000 + 60 * i} for i in range(1, 6))]
f = ln.queue_facts(items, now)
expect("Now: each ticket's open steps, a pull request's repository and number read from its address",
       [(k, [(o["step"], o["repo"], o["pr"], o["by"], o["taken"], o["since"]) for o in v]) for k, v in sorted(f["open"].items())],
       [("T1", [("code review", "app", 5, "Rev", True, now - 600)]), ("T2", [("the lead", "app", 7, "", False, now - 100)])])
expect("  findings passed on hold the rest of the ticket up, back with whoever asked", f["blocks"], {"T2": [{"step": "code review", "repo": "app", "pr": 6, "back": "Dev", "grades": {"breaks": 1}, "since": now - 300}]})
expect("  but not while a step is still open on that pull request", ln.queue_facts([
           {"kind": "test", "key": "T4", "pr": gh(9), "by": "Tess", "state": "waiting", "added": now - 900},
           {"kind": "code", "key": "T4", "pr": gh(9), "by": "Dev", "state": "done", "verdict": "findings", "added": now - 500, "closed": now - 300, "passed": now - 200}], now)["blocks"], {})
expect("  a step's usual time once five have closed in the week, and the reviewers' queues", (f["norms"], f["queues"]),
       ({"code review": [240, 600]}, {"code": {"n": 1, "oldest": now - 600}, "test": {"n": 0, "oldest": None}}))
expect("  and the rounds of each pull request", (f["rounds"][f"T3|{gh(8)}"], f["rounds"][f"T2|{gh(6)}"]), ({"code": 5}, {"code": 1}))
expect("  its view is on the pane", ('["now", "Now: who is on what", WL_ICON.ticket]' in w.PAGE, "function wlByNow(d, lanes)" in w.PAGE), (True, True))
# the repo's Pipelines pane: the gh stand-in answers for one repository, and refuses any other
os.makedirs(os.path.join(T, "plbin"))
t0 = int(time.time())
stamp = lambda s: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t0 - s))
def ghrun(ident, status, conclusion, began, ended, branch="b", event="pull_request"):
    return {"id": ident, "workflow_id": 7, "event": event, "name": "ci", "display_title": f"run {ident}", "head_branch": branch, "status": status,
            "conclusion": conclusion, "created_at": stamp(began), "run_started_at": stamp(began), "updated_at": stamp(ended),
            "html_url": f"https://example.test/{ident}", "head_commit": {"author": {"name": "Dev"}}, "pull_requests": [{"number": 5}], "actor": {"login": "Own" if ident == 1 else "other"}}
ghruns = [ghrun(1, "in_progress", None, 60, 0), ghrun(2, "completed", "failure", 300, 200), ghrun(3, "completed", "skipped", 300, 299, "s"),
          ghrun(4, "queued", None, 30, 0, "q"), ghrun(5, "completed", "failure", 900, 800, "c"), ghrun(6, "completed", "success", 9000, 8900, "c"),
          ghrun(7, "completed", "success", 9900, 9700, "old"), ghrun(8, "completed", "success", 9990, 9690, "old2")]
json.dump({"workflow_runs": ghruns}, open(os.path.join(T, "plbin", "runs"), "w"))
json.dump({"jobs": [{"name": "route", "status": "completed", "conclusion": "success", "steps": []},
                    {"name": "unused", "status": "completed", "conclusion": "skipped", "steps": []},
                    {"name": "verify", "status": "in_progress", "conclusion": None,
                     "steps": [{"name": "build", "status": "completed"}, {"name": "test", "status": "in_progress"}, {"name": "tidy", "status": "queued"}]}]},
          open(os.path.join(T, "plbin", "jobs"), "w"))
with open(os.path.join(T, "plbin", "gh"), "w") as f:
    f.write('#!/bin/sh\ncase "$2" in\n  repos/me/good/*/jobs*) cat %s/plbin/jobs;;\n  repos/me/good/*) cat %s/plbin/runs;;\n  *) echo "gh: Not Found (HTTP 404)" >&2; exit 1;;\nesac\n' % (T, T))
os.chmod(os.path.join(T, "plbin", "gh"), 0o755)
path0 = os.environ["PATH"]
os.environ.update(AGENT_OWNER_GITHUB="own", AGENT_OWNER_BITBUCKET_UUID="{me}", PATH=os.path.join(T, "plbin") + ":" + path0, AGENT_PIPELINES="github:me/good github:me/gone gitlab:me/x")
w, err = load("pipelines", os.path.join(here, "components"))
expect("the shipped pipelines component loads with its state and its pane", (err, "pipelines" in w.COMPONENT_STATE, "COMPONENT_PANES.pipelines" in w.PAGE), ("", True, True))
expect("  the phone Dashboard can hold its tile, which the desktop bar is not offered", [x in w.PAGE for x in ("PH_DASH_OWN.push(\"pipelines\")", "phDashOwn = k => k === \"pipelines\" ? plTile() : plDashOwn(k)", "Object.defineProperty(BAR_ITEMS, \"pipelines\"")], [True] * 3)
pl = w.COMPONENTS[0]
pl.WEB.setting = lambda k: os.environ.get(k, "")
w.COMPONENT_STATE["pipelines"](); time.sleep(0.3)
expect("  with no pane on a screen nothing is read", (pl._last, pl._data["at"]), (0.0, None))
pl._looked = time.time()
expect("  its state never waits: nothing is read yet", w.COMPONENT_STATE["pipelines"]()["at"], None)
expect("  it is read once a minute until the owner says otherwise", w.COMPONENT_STATE["pipelines"]()["every"], 60)
for _ in range(100):
    if pl._data["at"]: break
    time.sleep(0.05)
got = {r["id"]: r for r in w.COMPONENT_STATE["pipelines"]()["runs"]}
expect("  the active runs show, and the last finished on each branch lately: no skipped one, none a newer run has replaced, none from long ago",
       {k: r["state"] for k, r in got.items()}, {"1": "running", "4": "queued", "5": "failed"})
expect("  an active run says what it is doing, and how long its kind usually takes",
       ([j for j in got["1"]["jobs"] if j["state"] == "running"], got["1"]["usual"], got["1"]["longest"], got["1"]["place"], got["1"]["provider"]),
       ([{"name": "verify", "state": "running", "step": "test", "done": 1, "steps": 3}], 200, 300, "me/good", "GitHub"))
expect("  a place that cannot be read, or has no provider, is said and stops no other", pl._data["errors"],
       [{"place": "github:me/gone", "text": "gh: Not Found (HTTP 404)"}, {"place": "gitlab:me/x", "text": "no provider 'gitlab'"}])
os.makedirs(os.path.join(T, "pl", "providers"))
open(os.path.join(T, "pl", "providers", "gitlab.py"), "w").write(
    'NAME = "GitLab"\ndef runs(place):\n    return [{"id": "9", "kind": "k", "name": "n", "title": "t", "branch": "b", "pr": None, "by": "", "url": "", "state": "running", "started": 1, "ended": None}]\n')
pl.HERE = os.path.join(T, "pl")
os.environ["AGENT_PIPELINES"] = "gitlab:me/x"
pl.read()
expect("  another provider is one file", ([(r["id"], r["provider"]) for r in pl._data["runs"]], pl._data["errors"]), ([("9", "GitLab")], []))
os.remove(os.path.join(T, "pl", "providers", "gitlab.py"))
pl.read()
expect("  one that stops answering keeps the runs it last gave", (len(pl._data["runs"]), len(pl._data["errors"])), (1, 1))
expect("  a run the owner's account started is the team's", {k: r["mine"] for k, r in got.items()}, {"1": True, "4": False, "5": False})
pl.HERE = os.path.join(here, "components", "pipelines")
iso = lambda s: stamp(s)[:-1] + ".123456Z"
def bbrun(n, state, inner=None, pr=None, began=600, ended=None, ref="main", who="{me}"):
    return {"uuid": f"{{{n}}}", "build_number": n, "created_on": iso(began), **({"completed_on": iso(ended)} if ended else {}), "creator": {"uuid": who},
            "state": {"name": state, **({"result": {"name": inner}} if state == "COMPLETED" else {"stage": {"name": inner}} if inner else {})},
            "target": {"type": "x", "selector": {"type": "pull-requests" if pr else "branches", "pattern": "**"}, "commit": {"message": "Say it\n\nmore"},
                       **({"source": ref, "pullrequest": {"id": pr, "title": f"PR {pr}"}} if pr else {"ref_type": "branch", "ref_name": ref})}}
asked, bbruns = [], [bbrun(1, "IN_PROGRESS", "RUNNING", pr=3, ref="a"), bbrun(2, "IN_PROGRESS", "PAUSED", pr=4, ref="b", who="{you}"), bbrun(3, "IN_PROGRESS", "PAUSED", ref="rel"),
                     bbrun(4, "IN_PROGRESS", "PAUSED", ref="rel", began=700), bbrun(5, "COMPLETED", "FAILED", began=900, ended=800)]
def bbget(url, user, token):
    asked.append(url.split("/repositories/")[1].split("?")[0]); p = asked[-1]
    if p == "acme": return {"values": [{"slug": "shop", "updated_on": iso(300)}, {"slug": "old", "updated_on": iso(90000)}]}
    if p == "acme/shop/pipelines": return {"values": bbruns}
    return {"values": [{"name": "build", "state": {"name": "COMPLETED"}, "completed_on": iso(120)}, {"name": "test", "state": {"name": "IN_PROGRESS"}}, {"name": "ship", "state": {"name": "PENDING"}}]}
os.environ.update(AGENT_BITBUCKET_EMAIL="e", AGENT_BITBUCKET_TOKEN="t")
pl.provider("bitbucket").ask = bbget
os.environ["AGENT_PIPELINES"] = "bitbucket:acme"
pl.read()
bb = {r["id"]: r for r in pl._data["runs"]}
expect("Bitbucket: a workspace's repositories pushed to lately, their runs as any other", (pl._data["errors"], {k: (r["state"], r["pr"], r["title"], r["name"], r["place"], r["mine"]) for k, r in bb.items()}),
       ([], {"{1}": ("running", 3, "PR 3", "", "acme/shop", True), "{2}": ("passed", 4, "PR 4", "", "acme/shop", False), "{3}": ("waiting", None, "Say it", "branch rel", "acme/shop", True), "{5}": ("failed", None, "Say it", "branch main", "acme/shop", True)}))
expect("  a run says which step it is on, of how many", [j for j in bb["{1}"]["jobs"] if j["state"] == "running"], [{"name": "test", "state": "running", "step": "", "done": 1, "steps": 3}])
first = len(asked); pl.read()
expect("  read again at once, Bitbucket is asked nothing", len(asked) - first, 0)
bbmod = pl.provider("bitbucket"); bbmod._lists.clear()
import urllib.error
def limited(*a): asked.append("no"); raise urllib.error.HTTPError("u", 429, "", {}, None)
bbmod.ask = limited; pl.read(); pl.read()
expect("  told it has asked too much, it keeps what it had and asks no more for a while", (len(asked) - first, len(pl._data["runs"]), "too many requests" in pl._data["errors"][0]["text"]), (1, 4, True))
s = serve(w)
reads, pl._last = [], 0.0
def one_read():
    reads.append(pl._now); pl._now = pl._reading = False
pl.read = one_read
setp = lambda q: (call(w, "/api/pipelines", "POST", json.dumps(q).encode())[0], time.sleep(0.2))[0]
expect("how often it is read: a minute at least, or not at all, and kept", (setp({"every": 30}), setp({"every": 300}), pl.state()["every"], setp({"every": 0}), pl.state()["every"]), (400, 200, 300, 200, 0))
pl._last, reads[:] = 0.0, []
pl.state(); time.sleep(0.2); off = len(reads); setp({"now": True}); setp({"now": True})
expect("  off, it is read only when asked, and not twice in ten seconds", (off, reads), (0, [True]))
s.shutdown()
for k in ("AGENT_PIPELINES", "AGENT_OWNER_GITHUB", "AGENT_OWNER_BITBUCKET_UUID", "AGENT_BITBUCKET_EMAIL", "AGENT_BITBUCKET_TOKEN"): os.environ.pop(k)
os.environ["AGENTS_PR_REPO"] = "me/good"
expect("  with none named it is the project's repository on GitHub", pl.watched(), ["github:me/good"])
os.environ.pop("AGENTS_PR_REPO")
os.environ["PATH"] = path0
bar = os.path.join(T, "bar"); os.makedirs(bar)
for f in ("one.sh", "one.sh.bak", "two.bak-2026-10-20", "bakery"):
    open(os.path.join(bar, f), "w").write("#!/bin/sh\n"); os.chmod(os.path.join(bar, f), 0o755)
w.SHIPPED_BAR, w.bar_dir, w.run_plugin = bar, lambda: os.path.join(T, "none"), lambda *a: None
expect("a bar plug-in's backup beside it is not run as another", [p["key"] for p in w.plugins({})], ["bakery", "one"])
# the repo's Pulse pane: it loads with its state and its pane; the summary team-summary.py wrote, with each step's
# waiting taken from the review queue now; with none yet, why
summ = os.path.join(T, "summary.json")
os.environ.update(AGENT_TEAM_SUMMARY=summ, AGENT_REVIEW_QUEUE=os.path.join(T, "pulse-queue.json"))
w, err = load("daily-summary", os.path.join(here, "components"))
expect("the shipped daily-summary component loads with its state and its pane",
       (err, "dailysummary" in w.COMPONENT_STATE, "COMPONENT_PANES.dailysummary" in w.PAGE, "not yet readable</span>" in w.PAGE), ("", True, True, True))
got = w.COMPONENT_STATE["dailysummary"]()
expect("  with no summary yet it says what writes it", (got["summary"], "team/team-summary.py writes it" in got["why"]), (None, True))
json.dump({"flow": {"steps": [{"step": "code review", "kind": "code", "waiting": 9}, {"step": "lead", "kind": "lead", "waiting": 9}]}, "fail": []}, open(summ, "w"))
json.dump({"items": [{"kind": "code", "state": "waiting", "added": time.time() - 60}, {"kind": "code", "state": "done"},
                     {"kind": "test", "state": "lead", "closed": time.time() - 120}]}, open(os.path.join(T, "pulse-queue.json"), "w"))
got = w.COMPONENT_STATE["dailysummary"]()["summary"]["flow"]["steps"]
expect("  each step's waiting is the queue's now: a review waiting or taken, findings with the lead",
       [(st["step"], st["waiting"], round(st["oldest"] / 60)) for st in got], [("code review", 1, 1), ("lead", 1, 2)])
for k in ("AGENT_TEAM_SUMMARY", "AGENT_REVIEW_QUEUE"): os.environ.pop(k)
sys.exit(1 if fails else 0)
EOF
