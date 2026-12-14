#!/usr/bin/env bash
# Tests team/assess-change.py, the shadow assessor, and that review-queue.py starts it on `add code` only while it is on.
# Runs against a throwaway repository with stand-in gh and claude; nothing live is read and no model is called.
#
#   bash team/assess-change.test.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pass=0; failn=0
ok() { echo "ok   $1"; pass=$((pass + 1)); }
fail() { echo "FAIL $1"; echo "     $2"; failn=$((failn + 1)); }
expect() { [ "$2" = "$3" ] && ok "$1" || fail "$1" "got '$2', want '$3'"; }
mkdir -p "$T/bin"
# a repository with a base, and a change of 3 code lines in one file and 5 test lines in another
R="$T/shop"; git init -q -b main "$R"; git -C "$R" config user.email t@t; git -C "$R" config user.name t
mkdir -p "$R/src" "$R/tests"; printf 'a\nb\n' > "$R/src/x.py"; printf 't\n' > "$R/tests/test_x.py"
git -C "$R" add -A; git -C "$R" commit -qm base
git -C "$R" checkout -qb feature/fix-it; printf 'a\nB\nc\n' > "$R/src/x.py"; printf 't\n1\n2\n3\n4\n5\n' > "$R/tests/test_x.py"
git -C "$R" commit -qam change; HEADSHA=$(git -C "$R" rev-parse HEAD)
cat > "$T/bin/gh" <<'B'
#!/bin/sh
[ "$1 $2" = "pr view" ] && echo '{"baseRefName": "main", "title": "Fix the thing", "body": "It is broken."}'
B
# claude: keeps its folder's listing and arguments, then answers as $T/claude.out says (exit 1 with $T/claude.err)
cat > "$T/bin/claude" <<B
#!/bin/sh
{ ls -A; printf '%s\n' "\$@"; } > "$T/claude.seen"; cp .assess-change.diff "$T/claude.diff" 2>/dev/null
cat "$T/claude.out"; [ -s "$T/claude.err" ] && { cat "$T/claude.err" >&2; exit 1; }; exit 0
B
chmod +x "$T/bin/"*
PR="https://github.com/acme/shop/pull/7"; LOG="$T/log.tsv"
answer() { printf '%s' "{\"result\": $(python3 -c 'import json,sys; print(json.dumps(sys.argv[1]))' "$1"), \"total_cost_usd\": 0.21}" > "$T/claude.out"; : > "$T/claude.err"; }
run() { PATH="$T/bin:$PATH" HOME="$T" HARNESS_ROOT="$R" AGENT_ASSESSOR_LOG="$LOG" AGENT_ASSESSOR_MODEL=opus AGENT_ASSESSOR_EFFORT=high "$@" python3 "$HERE/assess-change.py" AB-1 "$PR" "${SHA:-$HEADSHA}" Dev1; }
row() { tail -1 "$LOG" | cut -f"$1"; }

rm -f "$LOG"; run env AGENT_ASSESSOR=0; rc=$?
expect "off, it does nothing and exits 0" "$rc $( [ -e "$LOG" ] && echo logged || echo none)" "0 none"

answer '{"level": "Medium", "why": "touches a query", "risk_pct": 30, "sensitive": true, "checks": []}'
run env AGENT_ASSESSOR=1; rc=$?
expect "on, it exits 0" "$rc" 0
expect "  the log starts with its header" "$(head -1 "$LOG")" "$(printf 'time\trepo\tpr\thead\tdeveloper\tticket\tlevel\trisk_pct\tsensitive\tmodel\teffort\tcost_usd\tcode_lines\tfiles\twhy')"
expect "  one line with the repo, PR, head, developer, ticket, level, risk, sensitive, model, effort and cost" "$(row 2-12)" "$(printf 'shop\t7\t%s\tDev1\tAB-1\tMedium\t30\tyes\topus\thigh\t0.21' "$HEADSHA")"
expect "  the code lines changed outside tests/ and the files changed" "$(row 13-14)" "$(printf '3\t2')"
expect "  and the run's reason" "$(row 15)" "touches a query"
seen=$(cat "$T/claude.seen")
grep -qx -- '--' <<<"$seen" && grep -qx 'Read,Grep,Glob' <<<"$seen" && grep -qx 'opus' <<<"$seen" && grep -qx 'high' <<<"$seen" \
  && ok "  claude ran read-only (Read, Grep, Glob) on the setting's model and effort, the prompt after --" || fail "  claude's arguments" "$seen"
grep -qx '.assess-change.diff' <<<"$seen" && grep -qx 'src' <<<"$seen" && ! grep -qx '.git' <<<"$seen" \
  && ok "  from a copy of the repository at the head, no .git, with the diff beside it" || fail "  the run's folder" "$seen"
grep -q '^+B$' "$T/claude.diff" && grep -q '^+5$' "$T/claude.diff" && ok "  the diff has the code and the tests" || fail "  the diff" "$(cat "$T/claude.diff")"
grep -q 'Pull request: Fix the thing' <<<"$seen" && grep -q 'It is broken.' <<<"$seen" && ok "  and the prompt has the pull request's title and description" || fail "  the pull request's text" "$seen"

printf '{"result": "", "total_cost_usd": 0}' > "$T/claude.out"; printf 'Error: overloaded\nmore\n' > "$T/claude.err"
run env AGENT_ASSESSOR=1; rc=$?
expect "a failed run still exits 0" "$rc" 0
expect "  and logs no level, with the exit and the first error line" "$(row 7) | $(row 15)" "- | the run failed (exit 1: Error: overloaded)"
answer 'I think it is fine'
run env AGENT_ASSESSOR=1
expect "an answer with no level is logged as such" "$(row 7) | $(row 15)" "- | the run gave no usable answer"
answer '{"level": "Low", "why": "x", "risk_pct": 1, "sensitive": false}'
SHA=0123456789abcdef0123456789abcdef01234567 run env AGENT_ASSESSOR=1; rc=$?
expect "a head the repository does not have is logged, and still exits 0" "$rc | $(row 7) | $(row 15)" "0 | - | not assessed: 0123456789abcdef0123456789abcdef01234567 is not in $R"
PR="https://example.com/acme/shop/merge/7" run env AGENT_ASSESSOR=1
expect "a link that is not a GitHub pull request is logged as such" "$(row 15)" "not assessed: the link is not a GitHub pull request"

# review-queue.py starts it on `add code`, detached, only while AGENT_ASSESSOR is 1
mkdir -p "$R/agents"; echo '{"agents": [{"name": "Dev1", "role": "developer", "status": "active"}]}' > "$R/agents/roster.json"
rq() { PATH="$T/bin:$PATH" HOME="$T" HARNESS_ROOT="$R" AGENT_NAME=Dev1 AGENT_REVIEW_QUEUE="$T/rq.json" LEDGER_DB="$T/bin/none" \
  AGENT_ASSESSOR_LOG="$LOG" "$@" python3 "$HERE/review-queue.py" add code AB-1 --pr "https://github.com/acme/shop/pull/7" --head "$HEADSHA" --changed "x" --read-for "y" >/dev/null 2>&1; }
answer '{"level": "Low", "why": "small", "risk_pct": 5, "sensitive": false}'; rm -f "$LOG" "$T/claude.seen"
rq env AGENT_ASSESSOR=0; sleep 1
expect "review-queue add code with the assessor off starts none" "$( [ -e "$T/claude.seen" ] && echo started || echo none)" none
rm -f "$T/rq.json"; rq env AGENT_ASSESSOR=1
for _ in $(seq 50); do [ -s "$LOG" ] && [ "$(wc -l < "$LOG")" -ge 2 ] && break; sleep 0.2; done
expect "with it on, add code starts it, and it logs its suggestion" "$(row 7) | $(row 15)" "Low | small"

echo "$pass passed, $failn failed"; [ "$failn" -eq 0 ]
