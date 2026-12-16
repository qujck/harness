#!/usr/bin/env bash
# Tests role-optionals: the owner's optional rules switched on and off in the local files, the owner's own text
# outside the block kept byte for byte, no setting touched, rules added, stale copies found and copied again,
# the shipped optionals files read as they are (a header each, no rules), and the Roles pane's component. Every input
# is written here; nothing live is read.
#
#   bash team/role-optionals.test.sh
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
HOME="$T" python3 - "$HERE" "$T" <<'EOF'
import json, os, shutil, subprocess, sys
here, T = sys.argv[1], sys.argv[2]
ROOT = os.path.join(T, "repo")
DOCS = os.path.join(ROOT, "docs", "roles")
L = os.path.join(ROOT, ".claude", "local")
os.makedirs(DOCS); os.makedirs(L); os.makedirs(os.path.join(ROOT, "agents"))

fails = 0
def expect(what, got, want):
    global fails
    if got == want:
        print("ok  ", what)
    else:
        print("FAIL", what, f"\n     got {got!r}, want {want!r}")
        fails += 1

def ro(*args, stdin=""):
    return subprocess.run([os.path.join(here, "role-optionals.py"), *args], input=stdin, capture_output=True, text=True,
                          env={**os.environ, "HOME": T, "HARNESS_ROOT": ROOT, "HARNESS_PROJECT": "proj", "ROSTER_FILE": os.path.join(ROOT, "agents", "roster.json")})
def rd(p):
    with open(p) as f: return f.read()
def wr(p, s):
    with open(p, "w") as f: f.write(s)
def roles():
    return {r["role"]: r for r in json.loads(ro("list", "--json").stdout)["roles"]}

wr(os.path.join(ROOT, "agents", "roster.json"), json.dumps({"agents": [
    {"name": "Lead", "role": "delivery-lead", "status": "active"}, {"name": "Dev", "role": "developer", "status": "active"},
    {"name": "Dev2", "role": "developer", "status": "active"}, {"name": "Old", "role": "tester", "status": "retired"},
    {"name": "Al", "role": "personal-assistant", "status": "active"}]}))
for r in ("delivery-lead", "developer", "tester", "personal-assistant", "roster"):
    wr(os.path.join(DOCS, r + ".md"), "# Role\n")
for r in ("developer", "tester", "personal-assistant"):
    wr(os.path.join(DOCS, r + ".optional.md"), "# Optional rules\n")
wr(os.path.join(ROOT, "AGENTS.optional.md"), """# Optional rules: every role

Preamble an agent never reads.

<!-- optional: thread-tags
line: Messages to the owner open with their thread
-->
# Threads

Tag every message.

<!-- optional: raise-pr-unasked
line: Developers raise the PR unasked
-->
# Raising pull requests

Raise it.
""")
wr(os.path.join(DOCS, "delivery-lead.optional.md"), """# Optional rules: delivery lead

<!-- optional: spawn-over-budget
line: Starts a developer over budget
-->
## Starting developers over budget

Start them.
""")
OWN = "# My rules\n\nDeploy button rule.\n"
wr(os.path.join(L, "AGENTS.md"), OWN)

r = roles()
expect("with no local file every rule is not chosen, and counted", ([o["state"] for o in r["shared"]["optionals"]], r["shared"]["unchosen"]), (["unset", "unset"], 2))
expect("the roles are Shared, then each with an optionals file an active agent holds, in the page's order, never the personal assistant's",
       [(k, v["name"]) for k, v in r.items()], [("shared", "Shared"), ("delivery-lead", "Delivery Lead"), ("developer", "Developer")])
expect("an optionals file is read rule by rule: id, line and text",
       [(o["id"], o["line"], o["text"], o["on"]) for o in r["shared"]["optionals"]],
       [("thread-tags", "Messages to the owner open with their thread", "# Threads\n\nTag every message.", False),
        ("raise-pr-unasked", "Developers raise the PR unasked", "# Raising pull requests\n\nRaise it.", False)])
expect("a role whose optionals file is a header alone has none", r["developer"]["optionals"], [])
expect("a role no active agent holds is left out while its file has no rule", "tester" in r, False)

x = ro("on", "shared", "raise-pr-unasked")
local = rd(os.path.join(L, "AGENTS.md"))
expect("switching one on copies it into the local file", (x.returncode, "<!-- optional: raise-pr-unasked -->\n# Raising pull requests\n\nRaise it." in local), (0, True))
expect("  after the owner's own text, which is kept byte for byte", local.startswith(OWN + "\n<!-- optionals:start"), True)
ro("on", "shared", "thread-tags")
local = rd(os.path.join(L, "AGENTS.md"))
expect("rules sit in their optionals file's order", local.index("optional: thread-tags") < local.index("optional: raise-pr-unasked"), True)
expect("a switch touches no setting: harness.env is never written", os.path.exists(os.path.join(ROOT, "harness.env")), False)
expect("which are on is read from the local file", [o["on"] for o in roles()["shared"]["optionals"]], [True, True])

# the owner writes after the block, and changes a rule by hand inside it
wr(os.path.join(L, "AGENTS.md"), local + "\n# Later rule of mine\n")
ro("off", "shared", "raise-pr-unasked")
local = rd(os.path.join(L, "AGENTS.md"))
expect("switching one off leaves only its one-line note, keeping what the owner wrote before and after",
       ("<!-- optional-off: raise-pr-unasked -->" in local, "Raise it." in local, "optional: thread-tags" in local, local.startswith(OWN), local.endswith("\n# Later rule of mine\n")),
       (True, False, True, True, True))
expect("  and it reads as off, not as not chosen", ([o["state"] for o in roles()["shared"]["optionals"]], roles()["shared"]["unchosen"]), (["on", "off"], 0))
ro("off", "shared", "thread-tags")
ro("on", "shared", "thread-tags"); ro("off", "shared", "thread-tags")
local = rd(os.path.join(L, "AGENTS.md"))
expect("with every rule off the block holds only their notes and the owner's text is as it was",
       local, OWN + "\n<!-- optionals:start" + local.split("<!-- optionals:start", 1)[1].split("\n", 1)[0]
       + "\n<!-- optional-off: thread-tags -->\n\n<!-- optional-off: raise-pr-unasked -->\n<!-- optionals:end -->\n\n# Later rule of mine\n")
ro("on", "shared", "raise-pr-unasked")
local = rd(os.path.join(L, "AGENTS.md"))
expect("switching one back on puts its rule where its note was", ("optional-off: raise-pr-unasked" in local, "<!-- optional: raise-pr-unasked -->\n# Raising pull requests" in local), (False, True))
ro("off", "shared", "raise-pr-unasked")
x = ro("list")
expect("list shows each rule's state", [l.split("]")[0].strip(" [") for l in x.stdout.split("\n") if l.startswith("  [")][:2], ["off", "off"])
expect("switching on one that is not there is refused", ro("on", "shared", "nope").returncode, 1)
expect("so is a role that is not one", ro("on", "barista", "x").returncode, 1)
expect("switching off one that is off says so", ro("off", "shared", "thread-tags").stdout.strip(), "thread-tags is already off for shared")
expect("switching off one the file does not have is refused", ro("off", "shared", "nope").returncode, 1)
wr(os.path.join(L, "AGENTS.md"), OWN)
ro("off", "shared", "thread-tags")
expect("switching off a rule never chosen writes its note",
       "<!-- optional-off: thread-tags -->" in rd(os.path.join(L, "AGENTS.md")), True)
x = ro("list")
expect("list names a rule not chosen", any("raise-pr-unasked (not chosen)" in l and l.startswith("  [ ? ]") for l in x.stdout.split("\n")), True)

# a role's own local file, created when it does not exist
ro("on", "delivery-lead", "spawn-over-budget")
expect("a role's rule goes to its own local file, made if missing",
       rd(os.path.join(L, "delivery-lead.md")).split("\n")[1:4], ["<!-- optional: spawn-over-budget -->", "## Starting developers over budget", ""])

# stale copies
p = os.path.join(DOCS, "delivery-lead.optional.md")
wr(p, rd(p).replace("Start them.", "Start them, and say so."))
expect("a copy that differs from its optionals file is stale", roles()["delivery-lead"]["optionals"][0]["stale"], True)
x = ro("refresh")
expect("refresh copies it again and says which", (x.stdout.strip(), "Start them, and say so." in rd(os.path.join(L, "delivery-lead.md"))),
       ("copied again: delivery-lead: spawn-over-budget", True))
expect("  and then it is current", (roles()["delivery-lead"]["optionals"][0]["stale"], ro("refresh").stdout.strip()), (False, "every rule switched on is current"))
before = rd(os.path.join(L, "AGENTS.md"))
expect("refresh leaves a rule switched off as its note", (ro("refresh").returncode, rd(os.path.join(L, "AGENTS.md"))), (0, before))
# a local file written before rules could be switched off: what is in it stays on, the rest is not chosen
wr(os.path.join(L, "delivery-lead.md"), "Mine.\n\n<!-- optionals:start: old words -->\n<!-- optional: spawn-over-budget -->\n## Starting developers over budget\n\nStart them, and say so.\n<!-- optionals:end -->\n")
wr(p, rd(p) + "\n<!-- optional: new-one\nline: A rule new in an update\n-->\nNew.\n")
d = roles()["delivery-lead"]
expect("an older local file keeps its rules on, and a rule new in an update is not chosen",
       ([(o["id"], o["state"]) for o in d["optionals"]], d["unchosen"]), ([("spawn-over-budget", "on"), ("new-one", "unset")], 1))
st = json.loads(rd(os.path.join(T, ".local", "state", "proj", "role-optionals.json")))
expect("each change to a role is timed for the page", sorted(st["changed"]), ["delivery-lead", "shared"])

# the owner's own rule
x = ro("add", "developer", "ask-before-big-refactor", "Developers ask before a refactor  over a day", "--on", stdin="## Big refactors\n\nAsk the lead first.\n")
opt = rd(os.path.join(DOCS, "developer.optional.md"))
expect("adding a rule writes it at the end of that role's optionals file",
       (x.returncode, "<!-- optional: ask-before-big-refactor\nline: Developers ask before a refactor over a day\n-->\n## Big refactors\n\nAsk the lead first.\n" in opt), (0, True))
expect("  and --on switches it on", roles()["developer"]["optionals"][0]["on"], True)
expect("an id already there is refused", ro("add", "developer", "ask-before-big-refactor", "x", stdin="y").returncode, 1)
expect("an id that is not lower-case words is refused", ro("add", "developer", "Bad Id", "x", stdin="y").returncode, 1)
expect("an empty rule is refused", ro("add", "developer", "empty-one", "x", stdin="\n").returncode, 1)
expect("a rule holding a marker line is refused", ro("add", "developer", "marker-one", "x", stdin="<!-- optionals:end -->").returncode, 1)
expect("a rule takes no setting", ro("add", "shared", "with-setting", "Sets a thing", "--setting", "AGENTS_X=1", stdin="Rule.").returncode, 1)

# a rule switched on whose id left its optionals file
wr(p, "# Optional rules: delivery lead\n")
expect("a rule on that its file no longer has is listed, so it can be switched off", roles()["delivery-lead"]["gone"], ["spawn-over-budget"])
x = ro("off", "delivery-lead", "spawn-over-budget")
expect("  and switching it off leaves its note and no longer lists it", (x.returncode, "<!-- optional-off: spawn-over-budget -->" in rd(os.path.join(L, "delivery-lead.md")), roles()["delivery-lead"]["gone"]), (0, True, []))

# the recommended list: switched on where not chosen, never over the owner's choice
wr(os.path.join(L, "AGENTS.md"), OWN + "\n<!-- optionals:start: x -->\n<!-- optional-off: raise-pr-unasked -->\n<!-- optionals:end -->\n")
wr(os.path.join(ROOT, "CLAUDE.recommended.md"), "# Recommended\n\nWords about the list: not an entry.\n\nshared: thread-tags\nshared: raise-pr-unasked\nshared: nope\nbarista: x\ndeveloper: ask-before-big-refactor\n")
x = ro("recommend")
expect("recommend switches on a listed rule not chosen, and reports what it skipped",
       (x.returncode, x.stdout.strip().split("\n")),
       (0, ["thread-tags on for shared", "skipped shared: nope (not in its optionals file)", "skipped barista: x (no such role)"]))
st = {o["id"]: o["state"] for o in roles()["shared"]["optionals"]}
expect("  never changing one the owner switched off, nor one already on",
       (st["thread-tags"], st["raise-pr-unasked"], roles()["developer"]["optionals"][0]["state"]), ("on", "off", "on"))
expect("  and the owner's own text is kept", rd(os.path.join(L, "AGENTS.md")).startswith(OWN), True)
expect("run again, it has nothing to switch", ro("recommend").stdout.split("\n")[0], "no recommended rule left to switch on")
expect("list --json marks the recommended rules", [(o["id"], o["recommended"]) for o in roles()["shared"]["optionals"]][:2],
       [("thread-tags", True), ("raise-pr-unasked", True)])
expect("  and list says so", any(l.startswith("  [on ] thread-tags (recommended)") for l in ro("list").stdout.split("\n")), True)
os.remove(os.path.join(ROOT, "CLAUDE.recommended.md"))
expect("with no list nothing is recommended", (ro("recommend").stdout.strip(), any(o["recommended"] for o in roles()["shared"]["optionals"])),
       ("no recommended rule left to switch on", False))

# the shipped optionals files: a header each and no rules, one beside AGENTS.md and one for every role document but the
# roster and the personal assistant's
src = os.path.dirname(here)
shutil.rmtree(ROOT); os.makedirs(os.path.join(ROOT, "agents"))
shutil.copytree(os.path.join(src, "docs", "roles"), DOCS)
for f in ("AGENTS.optional.md", "CLAUDE.recommended.md"):
    shutil.copy(os.path.join(src, f), ROOT)
wr(os.path.join(ROOT, "agents", "roster.json"), json.dumps({"agents": []}))
got = roles()
expect("the shipped files give Shared and every role, with rules only the delivery lead's and the code reviewer's",
       ([k for k in got], {k: [o["id"] for o in v["optionals"]] for k, v in got.items() if v["optionals"]}),
       (["shared", "delivery-lead", "developer", "tester", "code-reviewer", "test-reviewer", "head-of-testing", "head-of-operations",
         "process-improvement"], {"delivery-lead": ["bench-needs-reason", "lanes"], "code-reviewer": ["nothing-to-test"]}))
expect("  and the shipped recommended list names no rule, so recommend switches nothing on",
       (ro("recommend").stdout.strip(), os.path.exists(L)), ("no recommended rule left to switch on", False))

# the Roles pane's component: who has not read a role's rules since it changed
import importlib.util, time as _t
sys.dont_write_bytecode = True   # nothing left in the shipped component folder
spec = importlib.util.spec_from_file_location("roles_component", os.path.join(here, "components", "roles", "component.py"))
C = importlib.util.module_from_spec(spec); spec.loader.exec_module(C)
def tr(name, lines):
    p = os.path.join(T, name + ".jsonl"); wr(p, "\n".join(json.dumps(l, separators=(",", ":")) for l in lines) + "\n"); return p
iso = lambda t: _t.strftime("%Y-%m-%dT%H:%M:%SZ", _t.gmtime(t))
ch = 2_000_000_000
local = T + "/repo/.claude/local/delivery-lead.md"
paths = {"s1": tr("s1", [{"timestamp": iso(ch - 60), "type": "user"}]),
         "s2": tr("s2", [{"timestamp": iso(ch + 60), "type": "system", "subtype": "compact_boundary"}]),
         "s3": tr("s3", [{"timestamp": iso(ch + 60), "type": "assistant", "message": {"content": [{"type": "tool_use", "name": "Read", "input": {"file_path": local}}]}}]),
         "s4": tr("s4", [{"timestamp": iso(ch - 60), "type": "system", "subtype": "compact_boundary"}]),
         "s5": tr("s5", [{"timestamp": iso(ch + 60), "type": "assistant", "message": {"content": [{"type": "tool_use", "name": "Bash", "input": {"command": "cat ~/repo/.claude/local/delivery-lead.md"}}]}}])}
class Web:
    HOME = T
    live_sessions = staticmethod(lambda: {"A": {"sessionId": "s1", "startedAt": (ch - 999) * 1000}, "B": {"sessionId": "s2", "startedAt": (ch - 999) * 1000},
                                          "C": {"sessionId": "s3", "startedAt": (ch - 999) * 1000}, "D": {"sessionId": "s4", "startedAt": (ch - 999) * 1000},
                                          "E": {"sessionId": "s1", "startedAt": (ch + 5) * 1000}, "F": {"sessionId": "s5", "startedAt": (ch - 999) * 1000}})
    transcript = staticmethod(lambda sid: paths.get(sid))
C.init(Web)
team = [{"name": n, "role": "delivery-lead"} for n in "ABCDEF"] + [{"name": "G", "role": "tester"}]
expect("not yet read by: live agents of the role that neither started, compacted nor opened its local file since the change",
       C.unread({"role": "delivery-lead", "name": "Delivery Lead"}, ch, local, team), ["A", "D"])
expect("  a shell command that reads it by its ~ path counts as reading it", "F" in C.unread({"role": "delivery-lead", "name": "Delivery Lead"}, ch, local, team), False)
expect("  and every live team agent of any role for the shared rules", C.unread({"role": "shared", "name": "Shared"}, ch, "/h/repo/.claude/local/AGENTS.md", team), ["A", "C", "D", "F"])
expect("  nobody for a role never changed", C.unread({"role": "delivery-lead", "name": "Delivery Lead"}, None, local, team), [])

# the send button: one message to each agent with a change unread, naming each file it has to read again
said = []
Web.type_into = staticmethod(lambda n, text: said.append((n, text)) or True)
C.state = lambda: {"roles": [{"role": "shared", "local": T + "/repo/.claude/local/AGENTS.md", "unread": ["A", "G"]},
                             {"role": "tester", "local": T + "/repo/.claude/local/tester.md", "unread": ["G"]}]}
class H:
    headers = {"Content-Length": "13"}
    rfile = __import__("io").BytesIO(b'{"do":"tell"}')
code, body, _ = C.post(H)
expect("tell sends one message to each agent behind, naming the shared file and its role's file",
       (code, json.loads(body)["told"], [n for n, _ in said], "~/repo/.claude/local/AGENTS.md" in said[1][1] and "~/repo/.claude/local/tester.md" in said[1][1], "tester.md" in said[0][1]),
       (200, ["A", "G"], ["A", "G"], True, False))

# ROLE_LOCAL_DIR: the rules switched on go to the folder the agents read, not the checkout's .claude/local
AWAY = os.path.join(T, "away")
os.makedirs(AWAY)
def ro_at(*args, **more):
    return subprocess.run([os.path.join(here, "role-optionals.py"), *args], capture_output=True, text=True,
                          env={**os.environ, "HOME": T, "HARNESS_ROOT": ROOT, "HARNESS_PROJECT": "proj",
                               "ROSTER_FILE": os.path.join(ROOT, "agents", "roster.json"), **more})
before = rd(os.path.join(L, "delivery-lead.md")) if os.path.exists(os.path.join(L, "delivery-lead.md")) else None
r = ro_at("on", "delivery-lead", "lanes", ROLE_LOCAL_DIR=AWAY)
expect("ROLE_LOCAL_DIR: on writes the rule there", (r.returncode, "<!-- optional: lanes -->" in (rd(os.path.join(AWAY, "delivery-lead.md")) if os.path.exists(os.path.join(AWAY, "delivery-lead.md")) else "")), (0, True))
expect("  and leaves .claude/local as it was", rd(os.path.join(L, "delivery-lead.md")) if os.path.exists(os.path.join(L, "delivery-lead.md")) else None, before)
lead = [x for x in json.loads(ro_at("list", "--json", ROLE_LOCAL_DIR=AWAY).stdout)["roles"] if x["role"] == "delivery-lead"][0]
expect("  list reads it there and names that file", (lead["local"], {o["id"]: o["state"] for o in lead["optionals"]}.get("lanes")), (os.path.join(AWAY, "delivery-lead.md"), "on"))
wr(os.path.join(ROOT, "harness.env"), "ROLE_LOCAL_DIR=" + AWAY + "\n")
lead = [x for x in json.loads(ro_at("list", "--json").stdout)["roles"] if x["role"] == "delivery-lead"][0]
expect("  harness.env sets it too", lead["local"], os.path.join(AWAY, "delivery-lead.md"))
os.remove(os.path.join(ROOT, "harness.env"))

sys.exit(1 if fails else 0)
EOF
