#!/usr/bin/env bash
# Tests no-behaviour-change.py: each kind of file it reads, compared with a comment or whitespace changed and with code
# changed; a change in a throwaway repository, file by file; a pull request read through a stand-in `gh` from a
# throwaway project's clone (HARNESS_ROOT); and the optional rule's switch. Nothing live is read.
#
#   bash team/no-behaviour-change.test.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
unset ${!HARNESS_*} ROLE_LOCAL_DIR
export HOME="$T/home" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 PYTHONDONTWRITEBYTECODE=1
mkdir -p "$HOME"
fails=0

# ── the comparison, kind by kind ─────────────────────────────────────────────────────────────────────────────────────
python3 - "$HERE/no-behaviour-change.py" <<'EOF' || fails=$((fails + 1))
import importlib.machinery, importlib.util, sys
spec = importlib.util.spec_from_loader("nbc", importlib.machinery.SourceFileLoader("nbc", sys.argv[1]))
nbc = importlib.util.module_from_spec(spec); spec.loader.exec_module(nbc)
fails = 0
def expect(what, got, want):
    global fails
    if got == want:
        print("ok   ", what)
    else:
        print("FAIL ", what, f"\n      got {got!r}, want {want!r}")
        fails += 1
def same(kind, a, b):
    try:
        return nbc.same(a, b, kind)
    except nbc.Unreadable:
        return "unreadable"

js = "const a = 1; // one\nfunction f(x) {\n  return x + a; /* add */\n}\n"
expect("js: a line comment reworded", same("js", js, js.replace("// one", "// the first")), True)
expect("js: a block comment removed", same("js", js, js.replace(" /* add */", "")), True)
expect("js: reindented, a blank line and trailing spaces", same("js", js, js.replace("  return", "\n      return").replace(";\n", ";   \n")), True)
expect("js: code changed", same("js", js, js.replace("x + a", "x - a")), False)
expect("js: a string's text changed", same("js", 'f("a // b")', 'f("a // c")'), False)
expect("js: // in a string is not a comment", same("js", 'x = "http://a"; y()', 'x = "http://a"; z()'), False)
expect("js: a URL outside a string is not a comment", same("js", "<a>see http://a.test</a>", "<a>see http://b.test</a>") is not True, True)
expect("js: a regex holding // is not a comment", same("js", "r = /a\\//; go(1)", "r = /a\\//; go(2)"), False)
expect("js: division then a comment", same("js", "x = a / b; // n\n", "x = a / b; // m\n"), True)
expect("js: a template's text changed", same("js", "t = `a ${b /* c */} d`", "t = `a ${b} e`"), False)
expect("js: a comment inside a template's ${} changed", same("js", "t = `a ${b /* c */} d`", "t = `a ${b /* e */} d`"), True)
expect("js: a line break that ends a statement counts", same("js", "return\nx", "return x"), False)
expect("js: a comment holding a line break counts as one", same("js", "return /*\n*/ x", "return x"), False)
expect("js: an unclosed comment cannot be read", same("js", "a /* b", "a /* c"), "unreadable")
php = "<p>Visit http://a.test // here</p>\n<?php\n// note\n$a = 1; # two\n#[Attr]\n$s = <<<EOT\n# not a comment\nEOT;\n?>\n<b>x</b>\n"
expect("php: comments changed", same("php", php, php.replace("// note", "// a note").replace("# two", "")), True)
expect("php: the page outside <?php changed", same("php", php, php.replace("a.test // here", "a.test // there")), False)
expect("php: a heredoc's text changed", same("php", php, php.replace("# not a comment", "# not one")), False)
expect("php: #[ is an attribute, not a comment", same("php", php, php.replace("#[Attr]", "#[Other]")), False)
expect("php: code changed", same("php", php, php.replace("$a = 1", "$a = 2")), False)
py = 'def f(x):\n    """Doc."""\n    return x  # same\n'
expect("python: a comment changed", same("py", py, py.replace("# same", "# changed")), True)
expect("python: a docstring is a string", same("py", py, py.replace("Doc.", "Docs.")), False)
expect("python: indentation counts", same("py", "if a:\n    b()\n    c()\n", "if a:\n    b()\nc()\n"), False)
expect("python: # in a raw string is not a comment", same("py", "x = r'a#b'\n", "x = r'a#c'\n"), False)
sh = 'echo "a # b" # c\nx=${#y}\ncat <<EOF\n# kept\nEOF\n'
expect("shell: a comment changed", same("sh", sh, sh.replace("# c", "# d")), True)
expect("shell: # inside a word is not a comment", same("sh", sh, sh.replace("${#y}", "${#z}")), False)
expect("shell: a heredoc's text changed", same("sh", sh, sh.replace("# kept", "# gone")), False)
yml = "a: 1 # one\nb: 'x # y'\nc: |\n  # literal\n  z\n"
expect("yaml: a comment changed", same("yaml", yml, yml.replace("# one", "# uno")), True)
expect("yaml: # in a quoted value is not a comment", same("yaml", yml, yml.replace("x # y", "x # w")), False)
expect("yaml: a block scalar is text", same("yaml", yml, yml.replace("# literal", "# changed")), False)
expect("yaml: indentation counts", same("yaml", "a:\n  b: 1\n", "a:\nb: 1\n"), False)
expect("sql: a -- comment changed", same("sql", "SELECT 1 -- one\n", "SELECT 1 -- uno\n"), True)
expect("sql: a /*! comment is code", same("sql", "/*!40101 SET a=1 */;", "/*!40101 SET a=2 */;"), False)
expect("css: a comment changed", same("css", "a { color: red; /* x */ }", "a {\n  color: red;\n}"), True)
expect("scss: an unquoted url is not a comment", same("scss", "a { b: url(http://x/1); }", "a { b: url(http://x/2); }"), False)
expect("c#: a verbatim string ending in a backslash", same("cs", 'var p = @"C:\\"; // x\nGo();', 'var p = @"C:\\"; // y\nGo();'), True)
expect("json: reformatted", same("json", '{"a":1,\n "b":[1,2]}', '{"a": 1, "b": [1, 2]}'), False)
expect("json: whitespace between tokens only", same("json", '{"a": 1,\n  "b": 2}', '{"a": 1, "b": 2}'), True)
expect("a NUL byte cannot be read", same("js", "a\0", "a\0"), "unreadable")
for p, k in (("README.md", "doc"), ("notes/x.txt", "doc"), ("requirements.txt", None), ("CMakeLists.txt", None),
             ("a.spec.ts", "js"), ("tests/test_a.py", "py"), ("a.html", None), ("Makefile", None)):
    expect(f"kind of {p}", nbc.kind_of(p), k)
sys.exit(1 if fails else 0)
EOF

# ── a change, file by file, in a throwaway repository ────────────────────────────────────────────────────────────────
ok() { printf 'ok    %s\n' "$1"; }
no() { printf 'FAIL  %s\n      %s\n' "$1" "$2"; fails=$((fails + 1)); }
R="$T/dev/r"
mkdir -p "$R" && cd "$R" && git init -q -b main && git config user.name t && git config user.email t@t
mkdir -p src tests
printf 'const a = 1; // one\nexport function f(x) {\n  return x + a;\n}\n' > src/a.js
printf 'def test_f():\n    assert f(1) == 2  # two\n' > tests/test_a.py
printf '# Read me\n' > README.md
printf 'x\n' > src/b.js
printf '<p>x</p>\n' > a.html
printf 'all:\n' > Makefile
git add . && git commit -qm base
BASE=$(git rev-parse HEAD)
# case <name> <expected exit> <text the output holds> <commands making the change>
case_() {
  git checkout -q -B "c$RANDOM" "$BASE"
  eval "$4"
  git add -A && git commit -qm change --allow-empty
  out=$("$HERE/no-behaviour-change.py" "$BASE" HEAD 2>&1); rc=$?
  if [ "$rc" = "$2" ] && grep -qF -- "$3" <<<"$out"; then ok "$1"; else no "$1" "exit $rc: $out"; fi
}
case_ "a comment-only change passes" 0 "src/a.js (comments or whitespace only)" "sed -i 's|// one|// the first one|' src/a.js"
case_ "a whitespace-only change passes" 0 "src/a.js (comments or whitespace only)" "sed -i 's|^  return|      return|' src/a.js"
case_ "a .md-only change passes" 0 "README.md (documentation)" "printf 'More words.\n' >> README.md && printf 'new\n' > docs.md"
case_ "a test file's comment passes" 0 "tests/test_a.py (comments or whitespace only)" "sed -i 's|# two|# one more|' tests/test_a.py"
case_ "a code change fails" 1 "src/a.js: code changed" "sed -i 's|x + a|x - a|' src/a.js"
case_ "an added code file fails" 1 "src/c.js: a file added" "printf '// only a comment\n' > src/c.js"
case_ "a deleted code file fails" 1 "src/b.js: a file deleted" "git rm -q src/b.js"
case_ "a renamed code file fails" 1 "src/b.js: a file deleted" "git mv src/b.js src/d.js"
case_ "  naming the new path too" 1 "src/d.js: a file added" "git mv src/b.js src/d.js"
case_ "a test file's change fails" 1 "tests/test_a.py: code changed" "sed -i 's|== 2|== 3|' tests/test_a.py"
case_ "an unknown file type fails, even for a comment" 1 "a.html: a kind of file whose comments it cannot strip" "printf '<!-- c -->\n<p>x</p>\n' > a.html"
case_ "  as does one with no extension" 1 "Makefile: a kind of file whose comments it cannot strip" "sed -i 's/all/build/' Makefile"
case_ "a mode change fails" 1 "src/a.js: its type or mode changed" "chmod +x src/a.js"
case_ "the passing files are not named among the failing" 1 "1 of 2 files" "sed -i 's|// one|// uno|' src/a.js && sed -i 's|x|y|' src/b.js"
out=$("$HERE/no-behaviour-change.py" "$BASE" nosuchref 2>&1); rc=$?
[ "$rc" = 2 ] && ok "a name that is no commit cannot be checked" || no "a name that is no commit cannot be checked" "exit $rc: $out"

# ── a pull request, through a stand-in gh, from the project's clone ──────────────────────────────────────────────────
git checkout -q -B pr "$BASE" && sed -i 's|// one|// uno|' src/a.js && git commit -qam pr && PRHEAD=$(git rev-parse HEAD)
git remote add origin https://github.com/o/r.git
mkdir -p "$T/bin"
cat > "$T/bin/gh" <<GH
#!/usr/bin/env bash
[ "\$2" = repos/o/r/pulls/7 ] || exit 9
printf '{"head": {"sha": "%s"}, "base": {"sha": "%s", "ref": "main"}}\n' "\$(cat "$T/head")" "$BASE"
GH
chmod +x "$T/bin/gh"
echo "$PRHEAD" > "$T/head"
cd "$T"
export HARNESS_ROOT="$R"
pr() { out=$(PATH="$T/bin:$PATH" "$HERE/no-behaviour-change.py" --pr o/r 7 "$@" 2>&1); rc=$?; }
pr; [ "$rc" = 0 ] && grep -qF "src/a.js (comments or whitespace only)" <<<"$out" && ok "--pr reads the pull request from the clone" || no "--pr reads the pull request from the clone" "exit $rc: $out"
pr --head "${PRHEAD:0:12}"; [ "$rc" = 0 ] && ok "--pr with --head at the head passes" || no "--pr with --head at the head passes" "exit $rc: $out"
pr --head "$BASE"; [ "$rc" = 2 ] && grep -qF "not ${BASE:0:12}" <<<"$out" && ok "--pr with --head at another commit cannot be checked" || no "--pr with --head at another commit cannot be checked" "exit $rc: $out"
(cd "$R" && git checkout -q -B pr2 "$BASE" && sed -i 's|x + a|x * a|' src/a.js && git commit -qam pr2 && git rev-parse HEAD > "$T/head")
pr; [ "$rc" = 1 ] && grep -qF "src/a.js: code changed" <<<"$out" && ok "--pr fails a pull request that changes code" || no "--pr fails a pull request that changes code" "exit $rc: $out"
(cd "$R" && git remote set-url origin https://github.com/o/other.git)
pr; [ "$rc" = 2 ] && grep -qF "does not have github.com/o/r as its origin" <<<"$out" && ok "--pr on a project whose origin is another repository cannot be checked" || no "--pr on a project whose origin is another repository cannot be checked" "exit $rc: $out"

# ── the optional rule's switch ───────────────────────────────────────────────────────────────────────────────────────
L="$R/.claude/local/code-reviewer.md"; mkdir -p "$(dirname "$L")"
rule() { "$HERE/no-behaviour-change.py" --rule; echo $?; }
[ "$(rule)" = 1 ] && ok "--rule: no local file is off" || no "--rule: no local file is off" "on"
printf '<!-- optional: nothing-to-test -->\n<!-- optionals:start: x -->\n<!-- optional-off: nothing-to-test -->\n<!-- optionals:end -->\n' > "$L"
[ "$(rule)" = 1 ] && ok "--rule: switched off, and its line outside the markers, is off" || no "--rule: switched off is off" "on"
printf 'Mine.\n<!-- optionals:start: x -->\n<!-- optional: nothing-to-test -->\n## Rule\n<!-- optionals:end -->\n' > "$L"
[ "$(rule)" = 0 ] && ok "--rule: switched on is on" || no "--rule: switched on is on" "off"
mkdir -p "$T/elsewhere" && mv "$L" "$T/elsewhere/code-reviewer.md"
[ "$(ROLE_LOCAL_DIR="$T/elsewhere" rule)" = 0 ] && ok "--rule: ROLE_LOCAL_DIR's file is read in place of the project's" || no "--rule: ROLE_LOCAL_DIR's file is read" "off"

[ "$fails" = 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
