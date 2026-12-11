#!/usr/bin/env bash
# Tests the K8s pane's server side: the component's routes over a stand-in program, and its page script's syntax. No cluster is read.
#
#   bash team/k8s-pane.test.sh
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
if command -v node >/dev/null; then node --check "$HERE/components/k8s/component.js" && echo "ok   the page script parses" || exit 1; fi
PYTHONDONTWRITEBYTECODE=1 python3 - "$HERE" "$T" <<'EOP'
import importlib.machinery, importlib.util, io, json, os, sys, types
here, T = sys.argv[1], sys.argv[2]
def load(name, path):
    loader = importlib.machinery.SourceFileLoader(name, path)
    mod = importlib.util.module_from_spec(importlib.util.spec_from_loader(name, loader)); loader.exec_module(mod)
    return mod
pane = load("pane", os.path.join(here, "components", "k8s", "component.py"))
fails = 0
def expect(what, got, want):
    global fails
    print("ok  " if got == want else "FAIL", what, "" if got == want else f"\n     got {got!r}, want {want!r}")
    fails += got != want

on = {"cluster": "dev", "ns": "n", "name": "web"}
program = os.path.join(T, "program")
with open(program, "w") as f:
    f.write("#!/usr/bin/env python3\nimport json, sys\nopen(sys.argv[0] + '.ran', 'a').write(sys.argv[1] + ' ')\nprint(json.dumps({'clusters': [{'id': 'dev', 'name': 'Dev'}], 'list': {'dev': {'pods': []}}, 'log': {'text': 'a line'}}[sys.argv[1]]))\n")
os.chmod(program, 0o755)
os.environ["AGENT_K8S_PROGRAM"] = program
pane.init(types.SimpleNamespace(STATE_DIR=T, setting=lambda k: ""))
read_log = pane.POST["/api/k8s/log"]
def send(fn, body, origin="http://here"):
    raw = json.dumps(body).encode()
    code, out, _ = fn(types.SimpleNamespace(headers={"Content-Length": str(len(raw)), **({"Origin": origin} if origin else {})}, rfile=io.BytesIO(raw)))
    return code, json.loads(out) if out[:1] == b"{" else out.decode().strip()
act = pane.POST["/api/k8s/act"]
expect("a command changes none", (send(act, {**on, "do": "restart"}, None)[0], os.path.exists(program + ".ran")), (403, False))
expect("a command, which names no page, reads no cluster", (send(pane.listed, {}, None)[0], send(read_log, {}, None)[0], os.path.exists(program + ".ran")), (403, 403, False))
code, got = send(pane.listed, {})
expect("the owner's page gets the pods", (code, got["clusters"], got["of"]), (200, [{"id": "dev", "name": "Dev"}], {"dev": {"pods": []}}))
send(pane.listed, {})
expect("asked again at once, the clusters are not", open(program + ".ran").read().split(), ["clusters", "list"])
with open(program, "w") as f:
    f.write("#!/usr/bin/env python3\nimport json, sys\nprint(json.dumps([{'id': 'dev', 'name': 'Dev'}] if sys.argv[1] == 'clusters' else {'dev': {'error': 'no answer'}}))\n")
for _ in range(2):
    pane._got["data"]["of"]["dev"]["pods"], pane._got["at"], was = [{"name": "a"}], 0, pane._got["data"]["of"]["dev"].get("from") or pane._got["data"]["at"]
    got = send(pane.listed, {})[1]["of"]["dev"]
    expect("a cluster that does not answer keeps its last pods, and says why and since when", got, {"error": "no answer", "pods": [{"name": "a"}], "deployments": [], "from": was})
with open(program, "w") as f:
    f.write("#!/usr/bin/env python3\nprint('{\"text\": \"a line\"}')\n")
expect("a pod's log", send(read_log, {"cluster": "dev", "ns": "n", "pod": "a"}), (200, {"text": "a line"}))
pane._got["at"] = 9e9
expect("the owner's change is made and logged, and the list is read again", (send(act, {**on, "do": "scale", "replicas": 3})[0], pane._got["at"], [{k: v for k, v in json.loads(l).items() if k != "at"} for l in open(pane.log_path())]),
       (200, 0, [{"do": "scale", "cluster": "dev", "ns": "n", "name": "web", "replicas": 3, "went": {"text": "a line"}}]))
os.environ.pop("AGENT_K8S_PROGRAM"); pane._got["at"] = 0
expect("with no program named it says what to set", "AGENT_K8S_PROGRAM is not set" in send(pane.listed, {})[1], True)
sys.exit(1 if fails else 0)
EOP
