#!/usr/bin/env python3
"""Says whether a change alters no behaviour: every file it touches is documentation, or reads the same once its
comments and whitespace are taken out. The code reviewer's nothing-to-test optional rule rests on it
(team/review-queue.py close --nothing-to-test runs it).

  team/no-behaviour-change.py BASE HEAD      the change from where HEAD left BASE (their merge base) to HEAD, in the
                                             repository here
  team/no-behaviour-change.py --pr OWNER/NAME N [--head SHA]
                                             a GitHub pull request's change; with --head, refused unless the pull
                                             request's head is that commit (either sha a prefix of the other)
  team/no-behaviour-change.py --rule         exits 0 when the code reviewer's optional rule nothing-to-test is switched
                                             on: its line between the optionals markers of the project's
                                             .claude/local/code-reviewer.md (ROLE_LOCAL_DIR's, when set), as
                                             role-optionals.py writes it

Exits 0 when nothing changes behaviour, 1 when something may (each such file named with why), 2 when it cannot say.

A file passes when it is documentation (*.md, *.txt, but not requirements*.txt, constraints*.txt, CMakeLists.txt or
robots.txt), whatever happened to it; or when it is a code file of a kind named in LANGS, kept at the same path and
mode, whose old and new text are equal once comments are removed and whitespace evened out. Everything else fails: a
code file added, deleted or renamed, a mode or type change, a symlink or submodule, a file that is not UTF-8 text, a
file of any other kind, and a file whose comments or strings cannot be read to their end. String literals, heredocs and
YAML block scalars are compared exactly, so a docstring change fails. Whitespace is evened out only where the
language ignores it: a line break counts in JavaScript, TypeScript, Go, shell and YAML, and indentation in Python and
YAML. Test and spec files are code like any other.

--pr reads the pull request's head and destination with `gh api`, and the commits from the project's own clone (HARNESS_ROOT,
else the checkout holding this script), whose origin must be that repository, through a throwaway repository that
borrows its objects and ignores its refs, config and attributes; commits it lacks are fetched into the throwaway one,
under `timeout` or `gtimeout`, else not at all."""
import os
import re
import shutil
import subprocess
import sys
import tempfile

EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"


class Unreadable(Exception):
    """A file whose comments or strings cannot be read to their end."""


# ── the scanners: text -> (code with each literal as \0, [literals]) ─────────────────────────────────────────────────
class Out:
    def __init__(self):
        self.code, self.lits = [], []

    def c(self, s):
        self.code.append(s)

    def lit(self, s):
        self.code.append("\0")
        self.lits.append(s)

    def tail(self, n=12):
        return "".join(self.code[-n:])


def quoted_end(t, i, q, esc="\\", doubled=False, opener=None):
    """The index just past the string opening at i with opener (else q) and closing with q: esc escapes the next
    character, and with doubled a repeated q stands for itself."""
    j, n = i + len(opener or q), len(t)
    while j < n:
        if esc and t[j] == esc:
            j += 2
        elif t.startswith(q, j):
            if doubled and t.startswith(q, j + len(q)):
                j += 2 * len(q)
                continue
            return j + len(q)
        else:
            j += 1
    raise Unreadable(f"a string opened with {q} is not closed")


REGEX_BEFORE = re.compile(r"(?:[(,=:\[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|do|else|in|of|void|yield|await|delete|throw|new))$")


def regex_here(out):
    """Whether a / where the scan stands opens a JavaScript regex literal rather than a division: it does at the
    start, or after an operator, an opening bracket or a keyword."""
    before = out.tail(40).replace("\0", '"').rstrip()
    if not before:
        return not "".join(out.code).strip()
    return bool(REGEX_BEFORE.search(before))


def clike(t, o):
    """Brace languages, PHP's code, CSS, SQL and JSON. o: line (line-comment openers), block ((open, close) pairs), keep
    (openers of a block that is code, MySQL's /*! for one), quotes ([(opener, escape, doubled)], longest first), regex
    (JavaScript's regex literals), template (JavaScript's backtick strings with ${...}), url (CSS's unquoted url(...)),
    php (PHP: # opens a comment but #[ an attribute, ?> ends the code, <<< a heredoc)."""
    out = Out()
    scan_code(t, 0, o, out, None)
    return out


def scan_code(t, i, o, out, until):
    """Scans code from i into out up to the end, or with until "}" to the } closing a ${, or with until "?>" to PHP's
    closing tag; returns where it stopped."""
    n, depth = len(t), 0
    while i < n:
        ch = t[i]
        if until == "?>" and t.startswith("?>", i):
            return i
        if until == "}" and ch == "{":
            depth += 1
        elif until == "}" and ch == "}":
            if depth == 0:
                return i
            depth -= 1
        b = next((b for b in o.get("block", ()) if t.startswith(b[0], i)), None)
        if b and not any(t.startswith(k, i) for k in o.get("keep", ())):
            j = t.find(b[1], i + len(b[0]))
            if j < 0:
                raise Unreadable("a comment is not closed")
            out.c("\n" if "\n" in t[i:j] else " ")
            i = j + len(b[1])
            continue
        lc = next((l for l in o.get("line", ()) if t.startswith(l, i)), None)
        if lc == "//" and i and t[i - 1] == ":":
            lc = None   # a URL's scheme (http://), never a comment
        if lc == "#" and o.get("php") and t.startswith("#[", i):
            lc = None   # a PHP attribute
        if lc:
            j = i
            while j < n and t[j] != "\n" and not (o.get("php") and t.startswith("?>", j)):
                j += 1
            i = j
            continue
        if o.get("php") and t.startswith("<<<", i):
            m = re.compile(r"<<<[ \t]*(['\"]?)([A-Za-z_]\w*)\1\r?\n").match(t, i)
            if m:
                end = re.compile(r"^[ \t]*" + re.escape(m.group(2)) + r"\b", re.M).search(t, m.end())
                if not end:
                    raise Unreadable("a heredoc is not closed")
                out.lit(t[i:end.end()])
                i = end.end()
                continue
        if o.get("template") and ch == "`":
            i = template(t, i, o, out)
            continue
        q = next((q for q in o.get("quotes", ()) if t.startswith(q[0], i)), None)
        if q:
            j = quoted_end(t, i, q[0][-1] if q[0][0] in "@$" else q[0], q[1], q[2], q[0])
            out.lit(t[i:j])
            i = j
            continue
        if o.get("url") and re.compile(r"url\(\s*[^'\"\s)]", re.I).match(t, i):
            j = t.find(")", i)
            if j < 0:
                raise Unreadable("a url( is not closed")
            out.lit(t[i:j + 1])
            i = j + 1
            continue
        if o.get("regex") and ch == "/" and regex_here(out):
            j, cls = i + 1, False
            while j < n and t[j] != "\n":
                if t[j] == "\\":
                    j += 2
                    continue
                if t[j] == "[":
                    cls = True
                elif t[j] == "]":
                    cls = False
                elif t[j] == "/" and not cls:
                    break
                j += 1
            if j >= n or t[j] != "/":
                raise Unreadable("a regex literal is not closed")
            out.lit(t[i:j + 1])
            i = j + 1
            continue
        out.c(ch)
        i += 1
    return i


def template(t, i, o, out):
    """A JavaScript template literal from the backtick at i: its text is a literal, each ${...} code."""
    j, n, start = i + 1, len(t), i
    while j < n:
        if t[j] == "\\":
            j += 2
        elif t[j] == "`":
            out.lit(t[start:j + 1])
            return j + 1
        elif t.startswith("${", j):
            out.lit(t[start:j + 2])
            j = scan_code(t, j + 2, o, out, "}")
            if j >= n:
                raise Unreadable("a ${ in a template is not closed")
            start = j
            j += 1
        else:
            j += 1
    raise Unreadable("a template literal is not closed")


def php(t):
    """PHP: outside <?php ... ?> the text goes out as it is, a literal; inside, code."""
    out, i, n = Out(), 0, len(t)
    o = {"line": ("//", "#"), "block": (("/*", "*/"),), "php": True,
         "quotes": (("'", "\\", False), ('"', "\\", False), ("`", "\\", False))}
    while i < n:
        m = re.compile(r"<\?(?:php\b|=)").search(t, i)
        if not m:
            out.lit(t[i:])
            break
        out.lit(t[i:m.end()])
        i = scan_code(t, m.end(), o, out, "?>")
        if i < n:
            out.lit("?>")
            i += 2
    return out


def python(t):
    out, i, n = Out(), 0, len(t)
    while i < n:
        ch = t[i]
        if ch == "#":
            while i < n and t[i] != "\n":
                i += 1
            continue
        if ch in "'\"":
            q = t[i:i + 3] if t[i:i + 3] in ("'''", '"""') else ch
            prefix = re.search(r"\w*$", out.tail(6).replace("\0", " ")).group(0).lower()
            raw = prefix in ("r", "rb", "br", "rf", "fr")
            j = quoted_end(t, i, q, None if raw else "\\")
            out.lit(t[i:j])
            i = j
            continue
        if ch == "\\" and i + 1 < n:
            out.c(t[i:i + 2])
            i += 2
            continue
        out.c(ch)
        i += 1
    return out


HEREDOC = re.compile(r"<<(-?)[ \t]*(?:'([^'\n]+)'|\"([^\"\n]+)\"|\\?([A-Za-z_]\w*))")


def shell(t):
    """sh and bash: # opens a comment only where a word starts; heredoc bodies are literals."""
    out, i, n, pending = Out(), 0, len(t), []
    while i < n:
        ch = t[i]
        if ch == "\n" and pending:
            out.c("\n")
            i += 1
            for strip, word in pending:
                start = i
                while True:
                    if i >= n:
                        raise Unreadable(f"a heredoc ending {word} is not closed")
                    e = t.find("\n", i)
                    e = n if e < 0 else e
                    line = t[i:e]
                    i = min(e + 1, n)
                    if (line.lstrip("\t") if strip else line) == word:
                        break
                out.lit(t[start:i])
            pending = []
            continue
        if ch == "#" and (i == 0 or t[i - 1] in " \t\n;&|()"):
            while i < n and t[i] != "\n":
                i += 1
            continue
        if ch == "\\" and i + 1 < n:
            out.c(t[i:i + 2])
            i += 2
            continue
        if ch == "'" or t.startswith("$'", i) or ch == '"':
            q = "'" if ch in "'$" else '"'
            k = i + (1 if ch == "$" else 0)
            j = quoted_end(t, k, q, None if ch == "'" else "\\")
            out.lit(t[i:j])
            i = j
            continue
        if t.startswith("<<", i) and not t.startswith("<<<", i):
            m = HEREDOC.match(t, i)
            if m:
                pending.append((m.group(1) == "-", m.group(2) or m.group(3) or m.group(4)))
                out.c(m.group(0))
                i = m.end()
                continue
        out.c(ch)
        i += 1
    if pending:
        raise Unreadable("a heredoc has no body")
    return out


BLOCK_SCALAR = re.compile(r"(?:^|[\s:\-?])[|>](?:[+-]?[1-9]?|[1-9][+-])\s*$")


def yaml(t):
    """YAML: # opens a comment at a line's start or after a space; a quote opens a string except straight after a
    letter or digit; the lines of a block scalar (| or >) are literals."""
    out, i, n, line_start, block = Out(), 0, len(t), 0, None
    while i < n:
        if i == line_start and block is not None:
            e = t.find("\n", i)
            e = n if e < 0 else e
            line = t[i:e]
            if not line.strip() or len(line) - len(line.lstrip(" ")) > block:
                out.lit(t[i:min(e + 1, n)])
                i = line_start = min(e + 1, n)
                continue
            block = None
        ch = t[i]
        if ch == "\n":
            cur = t[line_start:i]
            code = strip_yaml_comment(cur)
            if BLOCK_SCALAR.search(code):
                block = len(cur) - len(cur.lstrip(" "))
            out.c("\n")
            i = line_start = i + 1
            continue
        if ch == "#" and (i == line_start or t[i - 1] in " \t"):
            while i < n and t[i] != "\n":
                i += 1
            continue
        if ch in "'\"" and not (i > line_start and t[i - 1].isalnum()):
            j = quoted_end(t, i, ch, "\\" if ch == '"' else None, ch == "'")
            out.lit(t[i:j])
            if "\n" in t[i:j]:
                line_start = t.rfind("\n", i, j) + 1
            i = j
            continue
        out.c(ch)
        i += 1
    return out


def strip_yaml_comment(line):
    """A YAML line without its comment, for the block scalar test (quotes taken as yaml() takes them)."""
    i, q = 0, None
    while i < len(line):
        ch = line[i]
        if q:
            if ch == q:
                q = None
        elif ch in "'\"" and not (i and line[i - 1].isalnum()):
            q = ch
        elif ch == "#" and (i == 0 or line[i - 1] in " \t"):
            return line[:i]
        i += 1
    return line


C_QUOTES = (('"', "\\", False), ("'", "\\", False))
JS = {"line": ("//",), "block": (("/*", "*/"),), "quotes": C_QUOTES, "regex": True, "template": True}
# Each kind: the scanner, and how its whitespace is evened out: "flat" (every run one space), "lines" (line breaks
# count, each line's runs one space and its ends trimmed, blank lines dropped) or "indent" (lines, keeping each
# line's indentation).
LANGS = {
    "js": (lambda t: clike(t, JS), "lines"),
    "cs": (lambda t: clike(t, {"line": ("//",), "block": (("/*", "*/"),), "quotes": (('"""', None, False), ('@$"', None, True),
                                                                                     ('@"', None, True), *C_QUOTES)}), "flat"),
    "java": (lambda t: clike(t, {"line": ("//",), "block": (("/*", "*/"),), "quotes": (('"""', "\\", False), *C_QUOTES)}), "flat"),
    "go": (lambda t: clike(t, {"line": ("//",), "block": (("/*", "*/"),), "quotes": (("`", None, False), *C_QUOTES)}), "lines"),
    "php": (php, "flat"),
    "css": (lambda t: clike(t, {"block": (("/*", "*/"),), "quotes": C_QUOTES, "url": True}), "flat"),
    "scss": (lambda t: clike(t, {"line": ("//",), "block": (("/*", "*/"),), "quotes": C_QUOTES, "url": True}), "flat"),
    "sql": (lambda t: clike(t, {"line": ("--",), "block": (("/*", "*/"),), "keep": ("/*!", "/*+"),
                                "quotes": (("'", "\\", True), ('"', "\\", True), ("`", None, True))}), "flat"),
    "json": (lambda t: clike(t, {"quotes": (('"', "\\", False),)}), "flat"),
    "py": (python, "indent"),
    "sh": (shell, "lines"),
    "yaml": (yaml, "indent"),
}
EXT = {".js": "js", ".jsx": "js", ".mjs": "js", ".cjs": "js", ".ts": "js", ".tsx": "js", ".mts": "js", ".cts": "js",
       ".cs": "cs", ".java": "java", ".go": "go", ".php": "php", ".css": "css", ".scss": "scss", ".less": "scss",
       ".sql": "sql", ".json": "json", ".py": "py", ".sh": "sh", ".bash": "sh", ".yml": "yaml", ".yaml": "yaml"}
DOCS = (".md", ".txt")
NOT_DOCS = re.compile(r"^(?:requirements.*|constraints.*|CMakeLists|robots)\.txt$", re.I)


def kind_of(path):
    name = os.path.basename(path)
    if name.lower().endswith(DOCS) and not NOT_DOCS.match(name):
        return "doc"
    return EXT.get(os.path.splitext(name)[1].lower())


def even(code, how):
    if how == "flat":
        return re.sub(r"\s+", " ", code).strip()
    lines = []
    for line in code.split("\n"):
        body = re.sub(r"[ \t\r\f\v]+", " ", line.strip())
        if body:
            lines.append((line[:len(line) - len(line.lstrip(" \t"))] if how == "indent" else "") + body)
    return "\n".join(lines)


def normal(text, kind):
    """The text as compared: (its code evened out, its literals)."""
    if "\0" in text:
        raise Unreadable("it holds a NUL byte")
    scan, how = LANGS[kind]
    out = scan(text)
    return even("".join(out.code), how), out.lits


def same(old, new, kind):
    return normal(old, kind) == normal(new, kind)


# ── the change ───────────────────────────────────────────────────────────────────────────────────────────────────────
def git(gitdir, *args, binary=False):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    if gitdir:
        env["GIT_DIR"] = gitdir
    env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_ATTR_NOSYSTEM="1", GIT_NO_REPLACE_OBJECTS="1",
               GIT_TERMINAL_PROMPT="0")
    r = subprocess.run(["git", "-c", "core.attributesFile=" + os.devnull, "-c", "core.commitGraph=false", *args],
                       capture_output=True, env=env)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode(errors="replace").strip() or f"git {args[0]} failed")
    return r.stdout if binary else r.stdout.decode()


def verdicts(gitdir, base, head):
    """[(path, why, ok)] for each file the change from merge-base(base, head) to head touches."""
    mb = git(gitdir, "merge-base", base, head).strip()
    raw = git(gitdir, "diff-tree", "-r", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", mb, head, binary=True)
    parts, out, i = raw.split(b"\0"), [], 0
    while i + 1 < len(parts) and parts[i]:
        meta, path = parts[i].decode(), parts[i + 1].decode(errors="replace")
        i += 2
        om, nm, osha, nsha, st = meta.lstrip(":").split(" ")
        k = kind_of(path)
        if k == "doc":
            out.append((path, "documentation", True))
        elif st[0] == "A":
            out.append((path, "a file added", False))
        elif st[0] == "D":
            out.append((path, "a file deleted", False))
        elif st[0] != "M" or om != nm:
            out.append((path, "its type or mode changed", False))
        elif nm not in ("100644", "100755"):
            out.append((path, "a symlink or submodule", False))
        elif k is None:
            out.append((path, "a kind of file whose comments it cannot strip", False))
        else:
            try:
                old, new = (git(gitdir, "cat-file", "blob", s, binary=True).decode("utf-8") for s in (osha, nsha))
                ok = same(old, new, k)
                out.append((path, "comments or whitespace only" if ok else "code changed", ok))
            except UnicodeDecodeError:
                out.append((path, "not UTF-8 text", False))
            except Unreadable as e:
                out.append((path, f"cannot be read: {e}", False))
    return mb, out


def report(base, head, rows):
    bad = [r for r in rows if not r[2]]
    if bad:
        print(f"behaviour may change ({base[:12]}..{head[:12]}): {len(bad)} of {len(rows)} files")
        for p, why, _ in bad:
            print(f"  {p}: {why}")
        return 1
    print(f"no behaviour change ({base[:12]}..{head[:12]}): " +
          (", ".join(f"{p} ({why})" for p, why, _ in rows) if rows else "no files changed"))
    return 0


# ── the project, its optional rule and a pull request's commits ──────────────────────────────────────────────────────
# The project is HARNESS_ROOT, else the checkout holding this script by the path it was run by (a project's team/ is a
# symlink to the harness's), as role-optionals.py finds it, so the rule is read where the Roles pane writes it.
ROOT = os.environ.get("HARNESS_ROOT") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def setting(name):
    """A setting: the environment, else HARNESS_ENV_FILE, else the project's harness.env (as role-optionals.py reads them)."""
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


def rule_on():
    local = os.path.expanduser(setting("ROLE_LOCAL_DIR") or os.path.join(ROOT, ".claude", "local"))
    try:
        with open(os.path.join(local, "code-reviewer.md"), encoding="utf-8") as f:
            lines = f.read().split("\n")
    except OSError:
        return False
    inside = False
    for line in lines:
        if line.startswith("<!-- optionals:start"):
            inside = True
        elif line.strip() == "<!-- optionals:end -->":
            inside = False
        elif inside and line == "<!-- optional: nothing-to-test -->":
            return True
    return False


def pr_read(repo, n):
    """(head, destination tip, [refs to fetch]) of GitHub pull request repo#n."""
    import json
    r = subprocess.run(["gh", "api", f"repos/{repo}/pulls/{n}"], capture_output=True, text=True, timeout=60)
    if r.returncode != 0:
        raise RuntimeError(f"could not read {repo}#{n}: {r.stderr.strip()[:200]}")
    p = json.loads(r.stdout)
    return p["head"]["sha"], p["base"]["sha"], [f"refs/pull/{n}/head", f"refs/heads/{p['base']['ref']}"]


def origin_is(url, want):
    u, w = url.strip().lower(), re.escape(want.lower())
    return bool(re.match(rf"^(?:(?:https|ssh)://(?:[a-z0-9._-]+@)?github\.com/|[a-z0-9._-]+@github\.com:){w}(?:\.git)?/?$", u))


def pr_check(repo, n, want_head):
    head, tip, refs = pr_read(repo, n)
    if want_head and not (head.startswith(want_head) or want_head.startswith(head)):
        print(f"no-behaviour-change: {repo}#{n} is at {head[:12]} now, not {want_head[:12]}", file=sys.stderr)
        return 2
    try:
        common = git(None, "-C", ROOT, "rev-parse", "--path-format=absolute", "--git-common-dir").strip()
        url = git(None, "config", "--file", os.path.join(common, "config"), "--get", "remote.origin.url").strip()
    except RuntimeError:
        common, url = "", ""
    if not origin_is(url, repo):
        print(f"no-behaviour-change: the project at {ROOT} does not have github.com/{repo} as its origin", file=sys.stderr)
        return 2
    gd = tempfile.mkdtemp(prefix="no-behaviour-change.")
    try:
        git(None, "init", "-q", "--bare", "--template=", gd)
        os.makedirs(os.path.join(gd, "objects", "info"), exist_ok=True)
        with open(os.path.join(gd, "objects", "info", "alternates"), "w") as f:
            f.write(os.path.realpath(os.path.join(common, "objects")) + "\n")

        def have():
            try:
                return [git(gd, "rev-parse", "--verify", "-q", f"{c}^{{commit}}").strip() for c in (head, tip)]
            except RuntimeError:
                return None

        got = have()
        if not got:
            tmo = shutil.which("timeout") or shutil.which("gtimeout")
            if tmo:
                env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
                subprocess.run([tmo, "60", "git", "--git-dir", gd, "fetch", "--quiet", "--no-tags", "--no-write-fetch-head",
                                "--no-recurse-submodules", "--", url, *refs], capture_output=True, env={**env, "GIT_TERMINAL_PROMPT": "0"})
            got = have()
        if not got:
            print(f"no-behaviour-change: the commits of {repo}#{n} ({head[:12]}, {tip[:12]}) are not in the project's clone and could not be fetched", file=sys.stderr)
            return 2
        mb, rows = verdicts(gd, got[1], got[0])
        return report(mb, got[0], rows)
    finally:
        shutil.rmtree(gd, ignore_errors=True)


def main(argv):
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    try:
        if argv == ["--rule"]:
            return 0 if rule_on() else 1
        if argv[0] == "--pr" and len(argv) in (3, 5) and (len(argv) == 3 or argv[3] == "--head"):
            return pr_check(argv[1], argv[2], argv[4] if len(argv) == 5 else "")
        if len(argv) == 2 and not argv[0].startswith("-"):
            gd = git(None, "rev-parse", "--absolute-git-dir").strip()
            base, head = (git(gd, "rev-parse", "--verify", "-q", f"{a}^{{commit}}").strip() for a in argv)
            mb, rows = verdicts(gd, base, head)
            return report(mb, head, rows)
    except (RuntimeError, OSError, ValueError, KeyError, subprocess.TimeoutExpired) as e:
        print(f"no-behaviour-change: {e}", file=sys.stderr)
        return 2
    print("usage: team/no-behaviour-change.py BASE HEAD | --pr OWNER/NAME N [--head SHA] | --rule", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
