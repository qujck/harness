#!/usr/bin/env python3
"""Optional role rules: the rules an owner may switch on for one role, or for the whole team, on top of the primary
documents every team follows. The team page's Roles pane runs this; it works the same from a shell.

  role-optionals list [--json]          every role's optional rules: on, off or not chosen, and whether a copy is stale
  role-optionals on ROLE ID             copy the rule into the owner's local file for ROLE
  role-optionals off ROLE ID            switch it off: a one-line note in its place
  role-optionals add ROLE ID "line" [--on] < rule-text
                                        a new rule of the owner's own, at the end of ROLE's optionals file
  role-optionals refresh                copy every rule that is on again from its optionals file, saying which changed
  role-optionals recommend              switch on every rule CLAUDE.recommended.md lists that the owner has not chosen yet,
                                        saying which; a rule the owner switched on or off is never changed

ROLE is `shared` (rules for every role) or a role document's name in docs/roles without `.md` (`delivery-lead`,
`tester`, ...). The recommended rules are listed in CLAUDE.recommended.md, one `role: id` a line (`shared: thread-tags`),
by id only: `recommend` switches them on, and the pane marks them; any other line there is passed over. Under the
repository (HARNESS_ROOT, else the one holding this script):
  shared: optionals in AGENTS.optional.md, switched on in .claude/local/AGENTS.md (AGENTS.md reads it)
  ROLE:   optionals in docs/roles/ROLE.optional.md, switched on in .claude/local/ROLE.md (each role document reads it)
  (.claude/local is ROLE_LOCAL_DIR when it is set: the environment, else harness.env)
No agent reads an optionals file. Each rule in it is

  <!-- optional: ID
  line: what switching it on does, in one plain line
  -->
  the rule, as the agent will read it

and runs to the next `<!-- optional:` line. ID never changes. In a local file the rules sit between
`<!-- optionals:start` and `<!-- optionals:end -->`, in their optionals file's order: one switched on under
`<!-- optional: ID -->`, one switched off as the note `<!-- optional-off: ID -->` alone, which agents pass over. A rule
in neither form is not chosen yet, as a rule new in its optionals file is. Only that block is ever written: everything
outside it is the owner's own and stays byte for byte, and each rule's state is read from it, so there is no second
list. The switch is the rule's only control: no setting goes with it. A copy that differs from its optionals file is
stale until `refresh`. Each change to a role is timed in ~/.local/state/<project>/role-optionals.json, so
the page can tell which of the role's agents have not read it since."""
import fcntl
import json
import os
import re
import sys
import tempfile
import time

HOME = os.path.expanduser("~")
ROOT = os.environ.get("HARNESS_ROOT") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECT = os.environ.get("HARNESS_PROJECT") or os.path.basename(ROOT)
ROSTER = os.environ.get("ROSTER_FILE") or os.path.join(ROOT, "agents", "roster.json")
ROLE_DOCS = os.path.join(ROOT, "docs", "roles")


def setting(name):
    """A setting: the environment, else HARNESS_ENV_FILE, else the project's harness.env (as work-queue.py reads them)."""
    if os.environ.get(name):
        return os.environ[name]
    for path in (os.environ.get("HARNESS_ENV_FILE"), os.path.join(ROOT, "harness.env")):
        try:
            for line in open(path) if path else ():
                m = re.match(r"\s*(?:export\s+)?" + name + r"=(.*)$", line)
                if m and m.group(1).strip().strip("\"'"):
                    return m.group(1).strip().strip("\"'")
        except OSError:
            pass
    return ""


# Where the rules switched on are written: ROLE_LOCAL_DIR (a project whose agents read their local files somewhere
# else than the checkout's .claude/local), else .claude/local.
LOCAL = os.path.expanduser(setting("ROLE_LOCAL_DIR") or os.path.join(ROOT, ".claude", "local"))
STATE = os.path.join(HOME, ".local", "state", PROJECT, "role-optionals.json")
ID = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
HEAD = re.compile(r"^<!-- optional: ([a-z0-9-]+)\s*(-->)?\s*$")
OFF = re.compile(r"^<!-- optional-off: ([a-z0-9-]+) -->\s*$")
START, END = "<!-- optionals:start", "<!-- optionals:end -->"
START_LINE = START + ": the team page's Roles pane writes the rules switched on between this line and the end line; write your own outside them -->"
NOT_ROLES = {"roster", "personal-assistant"}
# the order the team page lists roles in; any other after these, A to Z
ORDER = ["delivery-lead", "developer", "tester", "code-reviewer", "test-reviewer", "head-of-testing", "head-of-operations",
         "process-improvement"]


def die(msg):
    print(f"role-optionals: {msg}", file=sys.stderr)
    sys.exit(1)


RECOMMEND = re.compile(r"^\s*([a-z0-9-]+)\s*:\s*([a-z0-9-]+)\s*$")


def recommended():
    """[(role, id)] that CLAUDE.recommended.md lists, in its order; any other line (its header, a blank) is passed over."""
    return [m.groups() for m in map(RECOMMEND.match, (read(os.path.join(ROOT, "CLAUDE.recommended.md")) or "").split("\n")) if m]


def paths(role):
    """(optionals file, local file) for a role."""
    if role == "shared":
        return os.path.join(ROOT, "AGENTS.optional.md"), os.path.join(LOCAL, "AGENTS.md")
    return os.path.join(ROLE_DOCS, role + ".optional.md"), os.path.join(LOCAL, role + ".md")


def read(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except FileNotFoundError:
        return None


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".role-optionals.")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    if os.path.exists(path):
        os.chmod(tmp, os.stat(path).st_mode & 0o777)
    else:
        os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def title(role):
    return " ".join(w if w in ("of", "and") else w.capitalize() for w in role.split("-"))


def roles():
    """[(role, name)]: shared first, then each role with a document in docs/roles and an optionals file (not the
    personal assistant's) that an active agent in the roster holds or that has a rule; with no active agent, every one."""
    try:
        with open(ROSTER, encoding="utf-8") as f:
            held = {a.get("role") for a in json.load(f).get("agents") or [] if a.get("status") == "active"}
    except (OSError, ValueError, AttributeError):
        held = set()
    try:
        docs = os.listdir(ROLE_DOCS)
    except OSError:
        docs = []
    have = {d[:-len(".optional.md")] for d in docs if d.endswith(".optional.md")} - NOT_ROLES
    shown = [r for r in have if not held or r in held or optionals(r)]
    shown.sort(key=lambda r: (ORDER.index(r) if r in ORDER else len(ORDER), r))
    return [("shared", "Shared")] + [(r, title(r)) for r in shown]


def optionals(role):
    """The role's optional rules, in file order: [{"id", "line", "text"}]."""
    text = read(paths(role)[0]) or ""
    out, cur, meta = [], None, False
    for line in text.split("\n"):
        m = HEAD.match(line)
        if m:
            cur = {"id": m.group(1), "line": "", "body": []}
            out.append(cur)
            meta = not m.group(2)
            continue
        if cur is None:
            continue
        if meta:
            if line.strip() == "-->":
                meta = False
            elif line.startswith("line:"):
                cur["line"] = line[5:].strip()
            continue
        cur["body"].append(line)
    for o in out:
        o["text"] = "\n".join(o.pop("body")).strip("\n")
    return out


def block(local):
    """(before, {id: copied text, or None for a rule switched off} in order, after, found) of a local file's text;
    before and after are everything outside the block, byte for byte. A rule in neither form is not chosen."""
    lines = local.split("\n")
    s = next((i for i, l in enumerate(lines) if l.startswith(START)), None)
    e = next((i for i, l in enumerate(lines) if s is not None and i > s and l.strip() == END), None)
    if s is None or e is None:
        return local, {}, "", False
    on, cur = {}, None
    for line in lines[s + 1:e]:
        m, off = HEAD.match(line), OFF.match(line)
        if m and m.group(2):
            cur = m.group(1)
            on[cur] = []
        elif off:
            cur = None
            on[off.group(1)] = None
        elif cur:
            on[cur].append(line)
    return "\n".join(lines[:s]), {k: None if v is None else "\n".join(v).strip("\n") for k, v in on.items()}, "\n".join(lines[e + 1:]), True


def render(before, on, order, after, found):
    """The local file with its block holding `on` ({id: text, or None for the one-line note of a rule switched off}),
    in `order` and then any others."""
    ids = [i for i in order if i in on] + [i for i in on if i not in order]
    body = "\n\n".join(f"<!-- optional-off: {i} -->" if on[i] is None else f"<!-- optional: {i} -->\n{on[i]}" for i in ids)
    blk = START_LINE + "\n" + (body + "\n" if body else "") + END
    if found:
        return before + "\n" + blk + "\n" + after
    if not before:
        return blk + "\n"
    return before + ("" if before.endswith("\n\n") else "\n" if before.endswith("\n") else "\n\n") + blk + "\n"


def touched(role):
    try:
        with open(STATE) as f:
            st = json.load(f)
    except (OSError, ValueError):
        st = {}
    st.setdefault("changed", {})[role] = int(time.time())
    write(STATE, json.dumps(st, indent=1) + "\n")


def changed_at():
    try:
        with open(STATE) as f:
            return json.load(f).get("changed", {})
    except (OSError, ValueError):
        return {}


def state(on, oid):
    """A rule's state in a local file's block: "on", "off" or "unset" (not chosen)."""
    return "unset" if oid not in on else "off" if on[oid] is None else "on"


def listing():
    at, out, rec = changed_at(), [], set(recommended())
    for role, name in roles():
        opt_path, local_path = paths(role)
        _, on, _, _ = block(read(local_path) or "")
        ops = optionals(role)
        known = {o["id"] for o in ops}
        out.append({"role": role, "name": name, "file": opt_path, "local": local_path, "changed": at.get(role),
                    "optionals": [dict(o, state=state(on, o["id"]), on=state(on, o["id"]) == "on", recommended=(role, o["id"]) in rec,
                                       stale=state(on, o["id"]) == "on" and on[o["id"]] != o["text"]) for o in ops],
                    "unchosen": sum(1 for o in ops if o["id"] not in on),
                    "gone": [i for i in on if i not in known and on[i] is not None]})
    return out


def known_role(role):
    if role not in dict(roles()):
        die(f"{role} is not a role (role-optionals list shows them)")


def switch(role, oid, want):
    known_role(role)
    ops = {o["id"]: o for o in optionals(role)}
    local_path = paths(role)[1]
    before, on, after, found = block(read(local_path) or "")
    if want:
        o = ops.get(oid) or die(f"{role} has no optional rule {oid}")
        if on.get(oid) == o["text"]:
            print(f"{oid} is already on for {role}")
            return
        on[oid] = o["text"]
    else:
        if oid in on and on[oid] is None:
            print(f"{oid} is already off for {role}")
            return
        if oid not in on and oid not in ops:
            die(f"{role} has no optional rule {oid}")
        on[oid] = None
    write(local_path, render(before, on, list(ops), after, found))
    touched(role)
    print(f"{oid} {'on' if want else 'off'} for {role}")


def add(role, oid, line, args):
    known_role(role)
    on = False
    while args:
        a = args.pop(0)
        if a == "--on":
            on = True
        else:
            die(f"unknown argument {a}")
    if not ID.match(oid):
        die("an id is lower-case words joined by hyphens: raise-pr-unasked")
    line = re.sub(r"\s+", " ", line).strip()
    if not line:
        die("the line saying what switching it on does is empty")
    text = sys.stdin.read().strip("\n")
    if not text.strip():
        die("the rule's text (on stdin) is empty")
    if any(HEAD.match(l) or l.startswith(START) or l.strip() == END for l in text.split("\n")):
        die("the rule's text holds a line the optionals files use as a marker")
    if any(o["id"] == oid for o in optionals(role)):
        die(f"{role} already has an optional rule {oid}")
    path = paths(role)[0]
    cur = read(path)
    if cur is None:
        who = "every role" if role == "shared" else dict(roles())[role]
        cur = (f"# Optional rules: {who}\n\nNo agent reads this file. Each rule here is one switch on the team page's Roles pane: "
               f"switched on, it is copied into `{os.path.relpath(paths(role)[1], ROOT)}`, which the agent reads.\n")
    sec = f"<!-- optional: {oid}\nline: {line}\n-->\n{text}\n"
    write(path, cur.rstrip("\n") + "\n\n" + sec)
    print(f"{oid} added to {path}")
    if on:
        switch(role, oid, True)


def recommend():
    """Switches on each recommended rule the owner has not chosen yet; says what it switched and what it skipped."""
    said, skipped, known = [], [], dict(roles())
    for role, oid in recommended():
        if role not in known:
            skipped.append(f"{role}: {oid} (no such role)")
            continue
        if oid not in {o["id"] for o in optionals(role)}:
            skipped.append(f"{role}: {oid} (not in its optionals file)")
            continue
        if state(block(read(paths(role)[1]) or "")[1], oid) != "unset":
            continue
        switch(role, oid, True)
        said.append(f"{role}: {oid}")
    if not said:
        print("no recommended rule left to switch on")
    for x in skipped:
        print(f"skipped {x}")


def refresh():
    said = []
    for role, _ in roles():
        ops = {o["id"]: o for o in optionals(role)}
        local_path = paths(role)[1]
        cur = read(local_path)
        if cur is None:
            continue
        before, on, after, found = block(cur)
        stale = [i for i in on if i in ops and on[i] is not None and on[i] != ops[i]["text"]]
        if not stale:
            continue
        for i in stale:
            on[i] = ops[i]["text"]
        write(local_path, render(before, on, list(ops), after, found))
        touched(role)
        said += [f"{role}: {i}" for i in stale]
    print("copied again: " + ", ".join(said) if said else "every rule switched on is current")


def main(argv):
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return
    cmd, args = argv[0], argv[1:]
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    with open(STATE + ".lock", "w") as lk:
        fcntl.flock(lk, fcntl.LOCK_EX)
        if cmd == "list":
            data = listing()
            if args == ["--json"]:
                print(json.dumps({"roles": data}))
                return
            for r in data:
                print(f"{r['name']} ({r['role']})")
                for o in r["optionals"]:
                    mark = {"on": "on ", "off": "off", "unset": " ? "}[o["state"]]
                    print(f"  [{mark}] {o['id']}{' (recommended)' if o['recommended'] else ''}{' (stale)' if o['stale'] else ''}{' (not chosen)' if o['state'] == 'unset' else ''}: {o['line']}")
                for g in r["gone"]:
                    print(f"  [on ] {g} (no longer in the optionals file)")
                if not r["optionals"] and not r["gone"]:
                    print("  none yet")
        elif cmd in ("on", "off") and len(args) == 2:
            switch(args[0], args[1], cmd == "on")
        elif cmd == "add" and len(args) >= 3:
            add(args[0], args[1], args[2], args[3:])
        elif cmd == "refresh" and not args:
            refresh()
        elif cmd == "recommend" and not args:
            recommend()
        else:
            die("usage: role-optionals list [--json] | on ROLE ID | off ROLE ID | add ROLE ID \"line\" [--on] < text | refresh | recommend")


if __name__ == "__main__":
    main(sys.argv[1:])
