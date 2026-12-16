#!/usr/bin/env bash
# Tests the example context publisher (team/statusline-publish.sh): that a session's row carries the advisor model its
# claude was started with (--advisor MODEL or --advisor=MODEL, read from the nearest ancestor claude process's
# arguments), and null without one, for a value that is not a model name, or from a parent not named claude. The
# fake claude below is a bash script named claude, so its process name is claude; it runs the publisher as a child.
#
#   bash team/statusline-publish.test.sh
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
export HOME="$T" CONTEXT_DIR="$T/context" ACTIVITY_DIR="$T/activity" CLAUDE_CONFIG_DIR="$T/.claude"
unset AGENT_LOGIN

fails=0
ok() { echo "ok    $1"; }
fail() { echo "FAIL  $1: $2"; fails=$((fails + 1)); }
payload() { printf '{"session_id":"%s","model":{"display_name":"Opus"},"effort":{"level":"high"},"context_window":{"remaining_percentage":42}}' "$1"; }
row_advisor() { jq -r 'if has("advisor") then (.advisor // "null") else "absent" end' "$CONTEXT_DIR/$1.json" 2>/dev/null; }
check() { # <what> <session id> <want>
  local got; got=$(row_advisor "$2")
  [ "$got" = "$3" ] && ok "$1" || fail "$1" "advisor = '$got', want '$3'"
}

mkdir -p "$T/bin"
# `; true` keeps bash from exec'ing the publisher in place of the fake claude, so the publisher's parent is claude
printf '#!/bin/bash\nbash "%s/statusline-publish.sh" >/dev/null 2>&1; true\n' "$HERE" > "$T/bin/claude"; chmod +x "$T/bin/claude"

payload sid-adv | "$T/bin/claude" --model sonnet --advisor opus --effort high
check "the row carries the advisor its claude was started with" sid-adv opus
[ "$(jq -r '.effort' "$CONTEXT_DIR/sid-adv.json" 2>/dev/null)" = high ] && ok "  with the fields beside it in their places" \
  || fail "  with the fields beside it in their places" "$(cat "$CONTEXT_DIR/sid-adv.json" 2>/dev/null)"

payload sid-adv2 | "$T/bin/claude" --advisor=fable
check "--advisor=MODEL is read too" sid-adv2 fable

payload sid-noadv | "$T/bin/claude" --model opus
check "the row's advisor is null without one" sid-noadv null

payload sid-badadv | "$T/bin/claude" --advisor 'x","week":{"used_pct":1}'
check "an advisor that is not a model name is not written" sid-badadv null

cp "$T/bin/claude" "$T/bin/notclaude"
payload sid-noclaude | "$T/bin/notclaude" --advisor opus
check "a parent not named claude is not read for an advisor" sid-noclaude null

[ "$fails" -eq 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
