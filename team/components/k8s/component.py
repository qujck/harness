"""The K8s component: the K8s pane's clusters, their pods and deployments, and a pod's log, all from
AGENT_K8S_PROGRAM, a program of the project's own; none ships, as it is what holds the way to the clusters. The page
holds no cluster login. Name the component in AGENT_WEB_COMPONENTS (`k8s`) to have the pane. The program is run as

  clusters   prints the clusters, [{"id", "name"}]
  list       prints {cluster id: {"pods": [...], "deployments": [...]} or {"error"}}. Each has "ns", "name", "status",
             "bad" (not as it should be), "moving" (starting, stopping or being rolled out), "ready" ("1/1"), "started"
             (epoch seconds or null), "image", "cpu" (millicores) and "mem" (MiB), null where not measured. A pod also
             has "restarts", "restarted", "containers", "node", "deployment" (its name, or "") and "owned" (false for
             one nothing would start again); a deployment "rolled", when its last rollout ended, "scaled" (an
             autoscaler sets its pods) and "argo" (Argo CD keeps it as its repository says)
  log        reads {"cluster", "ns", "pod", "container", "previous", "lines"} on stdin
  events     reads {"cluster", "ns", "kind": "pod" or "deployment", "name"}
  versions   reads {"cluster", "ns", "name"}: what a deployment has run, newest first, in "list" too, as
             [{"revision", "image", "now"}]
  act        reads {"do", "cluster", "ns", "name"}: "restart", "rollback" (with "revision") or "scale" (with
             "replicas") a deployment, or "delete" a pod. It is the program that must refuse anything else
             each prints {"text"} or {"error"}. Print none of a pod's environment: it may hold secrets

The routes:

  POST /api/k8s/list   {"at", "clusters": [...], "of": {cluster id: {"pods": [...], "deployments": [...]} or {"error"},
                        or, when it has answered before, all of them, with "from", when they were read}}
  POST /api/k8s/log, /api/k8s/events, /api/k8s/versions   as the program reads them -> {"text"} or {"error"}
  POST /api/k8s/act     {"do", "cluster", "ns", "name", ...}: one change the owner has confirmed on the page, as the
                        program's act has it; each is logged, with how it went, in k8s-actions.log in the state directory

All are the owner's alone, from the page. The clusters are asked only while a K8s pane is on a screen, and at most once
every FRESH seconds however many show one."""
import json
import os
import subprocess
import threading
import time

WEB = None
FRESH = 10
_lock = threading.Lock()
_got = {"at": 0, "data": None}


def init(web):
    global WEB
    WEB = web


def program():
    return os.path.expanduser(os.environ.get("AGENT_K8S_PROGRAM") or WEB.setting("AGENT_K8S_PROGRAM") or "")


def ask(what, body=None):
    """The program's answer, or None."""
    try:
        r = subprocess.run([program(), what], input=json.dumps(body) if body is not None else "", capture_output=True, text=True, timeout=90)
        return json.loads(r.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def log_path():
    return os.path.join(WEB.STATE_DIR, "k8s-actions.log")


def say(code, what):
    return (code, json.dumps(what).encode(), "application/json") if isinstance(what, dict) else (code, (what + "\n").encode(), "text/plain")


def mine(h):   # a browser names an Origin on a send: a command does not
    return None if h.headers.get("Origin") else say(403, "only the owner reads the clusters, on the team page")


def listed(h):
    if no := mine(h):
        return no
    with _lock:
        if time.time() - _got["at"] > FRESH:
            clusters, of = ask("clusters"), ask("list")
            if not isinstance(clusters, list) or not isinstance(of, dict):
                return say(502, f"{program()} gave no answer" if program() else "AGENT_K8S_PROGRAM is not set: it names the program that reads the clusters")
            was = (_got["data"] or {}).get("of") or {}   # a cluster that does not answer keeps the pods last read, beside why
            of = {c: {**v, "pods": was[c]["pods"], "deployments": was[c].get("deployments") or [], "from": was[c].get("from") or _got["data"]["at"]} if "error" in v and was.get(c, {}).get("pods") else v for c, v in of.items()}
            _got.update(at=time.time(), data={"at": int(time.time()), "clusters": clusters, "of": of})
        return say(200, _got["data"])


def read(what, h):
    """One thing read about a pod or a deployment: its log, its events or its versions."""
    if no := mine(h):
        return no
    try:
        q = json.loads(h.rfile.read(max(0, min(int(h.headers.get("Content-Length") or 0), 10_000))) or b"{}")
    except ValueError:
        q = None
    if not isinstance(q, dict):
        return say(400, "not an object")
    got = ask(what, q)
    if what == "act":
        _got["at"] = 0   # the list is read again at once
        os.makedirs(os.path.dirname(log_path()), exist_ok=True)
        with open(log_path(), "a") as f:
            f.write(json.dumps({"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), **{k: q.get(k) for k in ("do", "cluster", "ns", "name", "revision", "replicas") if k in q}, "went": got}) + "\n")
    return say(200, got) if isinstance(got, dict) else say(502, f"{program()} gave no answer" if program() else "AGENT_K8S_PROGRAM is not set: it names the program that reads the clusters")


POST = {"/api/k8s/list": listed, **{f"/api/k8s/{w}": (lambda h, w=w: read(w, h)) for w in ("log", "events", "versions", "act")}}
