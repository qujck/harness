#!/usr/bin/env bash
# Tests the team page's threads (agents_web.py's threadItems): words said after a compaction stay in the thread the turn was
# in, and any other event ends it. Transcript lines written here are read by parse_into and threaded in node by the
# page's own code; nothing live is read.
#
#   bash team/threads.test.sh
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
command -v node >/dev/null || { echo "skip  threads (no node)"; exit 0; }
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
HOME="$T" python3 - "$HERE" "$T" <<'EOP'
import importlib.machinery, importlib.util, json, os, subprocess, sys
here, T = sys.argv[1], sys.argv[2]
loader = importlib.machinery.SourceFileLoader("agents_web", os.path.join(here, "lib", "agents_web.py"))
spec = importlib.util.spec_from_loader("agents_web", loader)
aw = importlib.util.module_from_spec(spec); loader.exec_module(aw)

# the page's own code: what threadItems needs, with no agent on the roster and nothing marked dealt with
page = next(v for v in vars(aw).values() if isinstance(v, str) and "function threadItems(" in v)
def part(start, end):
    i = page.index(start)
    return page[i:page.index(end, i) + len(end)]
js = "\n".join(["const S = {owner: 'Ann', joins: JSON.parse(process.env.JOINS || '{}')}, ppAgent = () => null, earlier = {}, thCleared = JSON.parse(process.env.CLEARED || '{}');", part("function thDealtAt(", "}\n"),
                part("const THREAD_TAG =", "\n  return out;\n}\n"),
                part("const THREAD_WITHDRAWN =", "\n"), part("function thWaitsOnOwner(", "\n}\n"), part("function thAskLine(", "\n}\n"),
                'console.log(JSON.stringify(threadItems(JSON.parse(require("fs").readFileSync(0, "utf8")), "Lead")))'])
with open(os.path.join(T, "t.js"), "w") as f:
    f.write(js)

n = 0
def line(**e):
    global n
    n += 1
    return json.dumps({"timestamp": f"2026-11-15T10:00:{n:02d}Z", **e}, separators=(",", ":")).encode()
owner = lambda text: line(type="user", message={"content": text})
said = lambda text: line(type="assistant", message={"content": [{"type": "text", "text": text}]})
summary = lambda text: line(type="user", isCompactSummary=True, message={"content": text})
PLAIN, TAGGED = "This session is being continued from a previous conversation.", "<artifact-content-authored-by-others/>\nThis session is being continued"
COMMAND = "<command-name>/compact</command-name><command-args></command-args>"

def threaded(*lines, cleared={}):
    items = []
    aw.parse_into(list(lines), items, [])
    r = subprocess.run(["node", os.path.join(T, "t.js")], input=json.dumps(items), capture_output=True, text=True,
                       env={**os.environ, "JOINS": json.dumps(aw.joined()), "CLEARED": json.dumps(cleared)})
    if r.returncode:
        sys.exit("node failed: " + r.stderr)
    return json.loads(r.stdout)
def threads(*lines):
    return [(it["kind"] if it["kind"] != "event" else it["who"], it.get("_thread", "")) for it in threaded(*lines)]

fails = 0
def expect(what, got, want):
    global fails
    if got == want:
        print("ok  ", what)
    else:
        print("FAIL", what, f"\n     got {got!r}, want {want!r}")
        fails += 1

START = [("owner", "Budget"), ("said", "Budget")]
for what, text in (("a compaction", PLAIN), ("a tagged compaction", TAGGED)):
    expect(f"words after {what} stay in the turn's thread",
           threads(owner("Re Budget: go"), said("on it"), summary(text), said("carrying on")), START + [("compacted", ""), ("said", "Budget")])
expect("  so do those after a second compaction in the same turn",
       threads(owner("Re Budget: go"), said("on it"), summary(PLAIN), said("a"), summary(PLAIN), said("b")),
       START + [("compacted", ""), ("said", "Budget"), ("compacted", ""), ("said", "Budget")])
expect("  and those naming one ticket, which is not taken for their thread",
       threads(owner("Re Budget: go"), said("on it"), summary(PLAIN), said("as AB-12 does")), START + [("compacted", ""), ("said", "Budget")])
expect("  a thread the agent's own tag opened is kept too",
       threads(said("[AB-12] starting"), summary(PLAIN), said("carrying on")), [("said", "AB-12"), ("compacted", ""), ("said", "AB-12")])
expect("a first answer after a compaction is in the thread it answers",
       threads(owner("Re Budget: go"), summary(PLAIN), said("on it")), [("owner", "Budget"), ("compacted", ""), ("said", "Budget")])
expect("the owner's message after a compaction starts its own thread",
       threads(owner("Re Budget: go"), said("on it"), summary(PLAIN), owner("Re Other: go"), said("yes")),
       START + [("compacted", ""), ("owner", "Other"), ("said", "Other")])
expect("any other event ends the turn's thread",
       threads(owner("Re Budget: go"), said("on it"), owner(COMMAND), said("carrying on")), START + [("command", ""), ("said", "")])
expect("  one after a compaction too",
       threads(owner("Re Budget: go"), said("on it"), summary(PLAIN), owner(COMMAND), said("carrying on")),
       START + [("compacted", ""), ("command", ""), ("said", "")])
expect("an answer to a message in General that opens a new thread puts the message in that thread too",
       threads(owner("can the view switch?"), said("[Thread switch] yes")), [("owner", ""), ("owner", "Thread switch"), ("said", "Thread switch")])
expect("  not when it answers in a thread it already had",
       threads(said("[Budget] started"), owner("anything else?"), said("[Budget] no")), [("said", "Budget"), ("owner", ""), ("said", "Budget")])
expect("  nor when its first answer is in General",
       threads(owner("hello"), said("hi"), said("[New] by the way")), [("owner", ""), ("said", ""), ("said", "New")])
expect("  nor for a message that names its thread",
       threads(owner("Re Budget: go"), said("[Other] done")), [("owner", "Budget"), ("said", "Other")])
expect("a message's paragraphs each in the thread its tag names",
       threads(said("[AB-1] first\n\n[AB-2] second")), [("said", "AB-1"), ("said", "AB-2")])
expect("  but never one inside a code block",
       threads(said("[AB-1] first\n```\n[AB-2] in the block\n```")), [("said", "AB-1")])
expect("  nor one lines down a code block",
       threads(said("[AB-1] first\n```\nline one\n[AB-2] in the block\n```")), [("said", "AB-1")])
expect("  nor one in a code block never closed",
       threads(said("[AB-1] first\n```\nline one\n[AB-2] in the block")), [("said", "AB-1")])
expect("  and a tag after the block still opens its thread",
       threads(said("[AB-1] first\n```\nline one\n```\n\n[AB-2] after")), [("said", "AB-1"), ("said", "AB-2")])
# joined threads: a conversation that became a ticket is the ticket's thread from its first line
talk = [owner("Re Billing block: why?"), said("[Billing block] looking"), said("[Billing block · ask] Shall I raise it?"), owner("Re Billing block: yes"),
        said("[AB-7 · was Billing block · ask] Raised. Start it?"), owner("Re billing block: go"), said("[AB-7] started")]
got = threaded(*talk)
expect("a ticket's message naming the thread it was joins the two, from the first line", [it.get("_thread") for it in got], ["AB-7"] * 7)
expect("  its tag is not shown, and its ask is an ask", (got[4]["text"], got[4].get("_ask")), ("Raised. Start it?", True))
expect("  each line keeps the name it was written under", [it.get("_was") for it in got],
       ["Billing block"] * 4 + [None, "billing block", None])
expect("  in a message's later paragraph too", (threads(said("[Other] done\n\n[AB-8 · was Second thing] raised"), said("[Second thing] more")), aw.joined()["second thing"]["to"]),
       ([("said", "Other"), ("said", "AB-8"), ("said", "AB-8")], "AB-8"))
ask = said("[Billing block · ask] Pay it?")
at = json.loads(ask)["timestamp"]
expect("an ask dealt with under the old name stays dealt with: asked after that, it is a new one",
       [len(it["_asked"]) for it in threaded(ask, said("[Billing block · ask] Pay it?"), cleared={"Lead": {"Billing block": at}})], [1, 1])
aw.join_threads("Billing block", "", "2026-11-16T00:00:00Z")
expect("one the owner took out again stays out when the transcript is read again", [it.get("_thread") for it in threaded(*talk)],
       ["Billing block"] * 4 + ["AB-7", "billing block", "AB-7"])
aw.join_threads("Billing block", "AB-9", "2026-11-17T00:00:00Z")
expect("  and can be joined to another ticket", aw.joined()["billing block"], {"from": "Billing block", "to": "AB-9"})
threaded(said("[#12 · was Ledger talk] raised"))
expect("  or to a ledger ticket's number", aw.joined()["ledger talk"]["to"], "#12")
for what, text in (("in a code block", "```\n[AB-7 · was Fenced] x\n```"), ("mid-line", "write [AB-7 · was Inline] first"),
                   ("of General", "[AB-7 · was General] x"), ("of another ticket", "[AB-7 · was AB-6] x"), ("to no ticket", "[Budget · was Plain] x")):
    had = aw.joined(); threaded(said(text))
    expect(f"no join is made {what}", aw.joined(), had)

# a Work card's conversation (wkCardThread): the lines naming its ticket, but not those filed under another ticket's thread
card_js = "\n".join(["const S = {owner: 'Ann', agents: [{name: 'Bruce'}]}, ppAgent = n => n === 'Dan' ? {role: 'dev', ticket: 'AB-2', tickets: [['2026-11-15T09:00:00Z', 'AB-2']]} : null,",
                      "  earlier = {}, thCleared = {}, paneConv = {}, wkData = () => ({tickets: [], history: []}), wkTicketPrs = () => [];",
                      part("const THREAD_TAG =", "\n  return out;\n}\n"),
                      part("const THREAD_WITHDRAWN =", "\n"), part("function thWaitsOnOwner(", "\n}\n"), part("function thAskLine(", "\n}\n"),
                      part("function wkCardRe(", "\n}\n"), part("function wkCardThread(", "\n}\n"),
                      "S.agents[0].feed = JSON.parse(require('fs').readFileSync(0, 'utf8'));",
                      "console.log(JSON.stringify(wkCardThread('AB-1', ['Bruce']).map(x => x.text)))"])
with open(os.path.join(T, "card.js"), "w") as f:
    f.write(card_js)
feed = [{"kind": "peer", "who": "Dan", "ts": "2026-11-15T10:00:01Z", "text": "Dan, AB-2: the plan is ready. AB-1 still comes first."},
        {"kind": "peer", "who": "Dan", "ts": "2026-11-15T10:00:02Z", "text": "AB-1: started on the retirement"},
        {"kind": "said", "ts": "2026-11-15T10:00:03Z", "text": "[AB-2] its plan names AB-1 in passing"},
        {"kind": "said", "ts": "2026-11-15T10:00:04Z", "text": "[AB-1] the host goes on Friday"},
        {"kind": "peer", "who": "Dan", "ts": "2026-11-15T10:00:05Z", "text": "Dan, CD-3: live and Done, after AB-1 and AB-2"}]
r = subprocess.run(["node", os.path.join(T, "card.js")], input=json.dumps(feed), capture_output=True, text=True)
expect("a ticket's card leaves out lines of another ticket's thread that mention it, and keeps its own",
       json.loads(r.stdout or "null") if r.returncode == 0 else r.stderr[:300],
       ["AB-1: started on the retirement", "the host goes on Friday"])   # its tag shown as the card is that thread

expect("a tag written as code is the same tag, its ask too", threads(said("`[New panels · ask]` **Shall I?** words")), [("said", "New panels")])
expect("  and in a later paragraph", threads(said("intro\n\n`[Budget]` done")), [("said", ""), ("said", "Budget")])
# whom a message from a Combined pane's thread goes to before the owner has written in it
with open(os.path.join(T, "to.js"), "w") as f:
    f.write("\n".join(["const S = {lead: 'Lead', agents: ['Lead', 'Ann', 'Ben'].map(name => ({name, live: true}))}, combPick = {}, combSent = {}, LINES = JSON.parse(process.argv[2]), combinedLines = () => LINES;",
        part("const TICKET_TH =", "\n"), part("function combTo(", "\n}\n"),
        "console.log(combTo('pane', JSON.parse(process.argv[3]), {}, ['Lead', 'Ann', 'Ben']))"]))
def to(thread, lines=[]):
    r = subprocess.run(["node", os.path.join(T, "to.js"), json.dumps(lines), json.dumps({"asks": [], "agents": [], **thread})], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else r.stderr[:300]
expect("a conversation goes to the agent asking in it, not the lead", to({"name": "New panels", "asks": [{"agent": "Ann"}], "agents": ["Lead", "Ann"]}), "Ann")
expect("with nothing asked, to the last of its agents to speak", to({"name": "New panels", "agents": ["Ben", "Ann"]}), "Ben")
expect("a ticket's thread goes to the lead", to({"name": "AB-1", "asks": [{"agent": "Ann"}], "agents": ["Ann"]}), "Lead")
expect("either goes to whom the owner last wrote to in it", to({"name": "AB-1", "agents": ["Ann"]}, [{"kind": "owner", "_thread": "AB-1", "_agent": "Ben", "ts": "2026-11-15T10:00:01Z"}]), "Ben")

# the threads a Combined pane's box finds as a name is typed in it
with open(os.path.join(T, "found.js"), "w") as f:
    f.write("\n".join([part("const TICKET_TH =", "\n"), part("function thFound(", "\n}\n"),
        "const list = [['AB-422', 'A bigger volume', 5], ['CD-1422', 'Unused limit', 9], ['AB-421', 'Runs out of disk', 7], ['New panels', '', 8]].map(([name, title, at]) => ({name, title, at, said: name !== 'CD-1422'}));",
        "console.log(thFound(list, process.argv[2]).map(t => t.name).join())"]))
def found(q):
    r = subprocess.run(["node", os.path.join(T, "found.js"), q], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else r.stderr[:300]
expect("a number alone finds its ticket first", found("422"), "AB-422,CD-1422")
expect("the start of a key finds each, the latest first, and the key as typed last", found("ab-42"), "AB-421,AB-422,AB-42")
expect("words of a title find it", found("disk out"), "AB-421")
expect("a conversation is found by its name", found("new p"), "New panels")
expect("nothing typed lists what was said, the latest first", found(""), "New panels,AB-421,AB-422")
sys.exit(1 if fails else 0)
EOP
