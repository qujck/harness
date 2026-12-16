#!/usr/bin/env bash
# team/activity-hook.sh — records what a Claude Code session is doing, for the status line to publish.
#
#   called from the hooks in ~/.claude/settings.json (team/install-claude-code.sh wires them):
#   bash team/activity-hook.sh <Event>      # the hook's JSON on stdin
#   bash team/activity-hook.sh --self-test
#
# A prompt the owner types drops the session's team/owner-wanted.sh flag ($AGENT_WANTED_DIR/<session id>).
# Writes "<state> <epoch>" to $ACTIVITY_DIR/<session id> (default ~/.local/state/<HARNESS_PROJECT>/activity),
# where <state> is working, waiting, idle or compacting: a tool call or a prompt is working, a permission prompt or a
# question to the person is waiting, a stop is idle, a compaction is compacting until the SessionStart that follows
# it, and a session's end removes its file. The publisher
# (team/statusline-publish.sh) reads it into the row's `activity` and `idle_s` (docs/context-publisher.md),
# because a long tool call or a permission prompt writes nothing to the transcript, so the transcript
# alone makes a busy or blocked agent look idle. Best effort: it never fails the hook it runs from.
#
# Every permission prompt is also appended to permission-requests.tsv beside $ACTIVITY_DIR (mode 600: a command line
# can carry a secret, so nothing draws this file): one "asked" line when the prompt opens, and one "outcome" line
# (ran or failed) at the session's next tool result, as a session waits on one prompt at a time. Columns: kind, UTC
# time, session_id, tool_use_id, then for "asked" the transcript path, cwd, tool name and what was asked (a Bash
# command, a file path, else the tool input as compact JSON), cut to 500 characters with tabs and newlines as spaces;
# for "outcome", ran or failed.
set -uo pipefail
_here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
. "$_here/../scripts/lib/selftest-flag.sh"
. "$_here/../scripts/lib/harness-env.sh" 2>/dev/null || true

# state_of <event> <tool name> -> working | waiting | idle | gone | "" (an event this hook ignores)   (pure)
state_of() {
  case "$1" in
    PreToolUse) [[ "$2" == AskUserQuestion ]] && printf 'waiting' || printf 'working' ;;
    PermissionRequest) printf 'waiting' ;;
    PreCompact) printf 'compacting' ;;
    UserPromptSubmit|PostToolUse|PostToolUseFailure) printf 'working' ;;
    Stop|SessionStart) printf 'idle' ;;
    SessionEnd) printf 'gone' ;;
    *) printf '' ;;
  esac
}

perm_append() { ( umask 077; mkdir -p "$(dirname -- "$1")" && printf '%s\n' "$2" >> "$1" ) 2>/dev/null; }

# permission_asked <log> <open dir> <session id> <hook json>: the "asked" line, and the prompt noted as open
permission_asked() {
  local line
  line="$(jq -r --arg now "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '
    def clean: gsub("[\t\n\r]"; " ") | .[0:500];
    ["asked", $now, .session_id, (.tool_use_id // ""), (.transcript_path // ""), (.cwd // ""), (.tool_name // ""),
     ((.tool_input.command // .tool_input.file_path // .tool_input.notebook_path // (.tool_input | tojson)) | tostring | clean)]
    | map(tostring) | join("\t")' <<<"$4" 2>/dev/null)" || return 0
  [[ -n "$line" ]] || return 0
  perm_append "$1" "$line"
  ( umask 077; mkdir -p "$2" && jq -r '.tool_use_id // ""' <<<"$4" > "$2/$3" ) 2>/dev/null
  return 0
}

# permission_outcome <log> <open dir> <session id> <event> <hook json>: the open prompt's "outcome" line
permission_outcome() {
  [[ -f "$2/$3" ]] || return 0
  local id result
  id="$(jq -r '.tool_use_id // empty' <<<"$5" 2>/dev/null)"; [[ -n "$id" ]] || id="$(< "$2/$3")"
  [[ "$4" == PostToolUse ]] && result=ran || result=failed
  perm_append "$1" "$(printf 'outcome\t%s\t%s\t%s\t%s' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$3" "$id" "$result")"
  rm -f "$2/$3"
  return 0
}

# record <dir> <event> <hook json> <epoch>: writes or removes the session's file   (the real action)
record() {
  local dir="$1" ev="$2" in="$3" now="$4" sid tool st
  sid="$(jq -r '.session_id // empty' <<<"$in" 2>/dev/null)"
  [[ -n "$sid" && "$sid" != */* ]] || return 0
  # A subagent's hooks carry its parent's session_id plus an agent_id. Background side agents (a feedback
  # draft, a peer send) run after the parent's Stop, so letting them write left idle sessions "working"
  # (2026-10-29: 7 of 16 live sessions, and #108's cap read 9-11 against 1-3 busy).
  [[ -z "$(jq -r '.agent_id // empty' <<<"$in" 2>/dev/null)" ]] || return 0
  tool="$(jq -r '.tool_name // empty' <<<"$in" 2>/dev/null)"
  st="$(state_of "$ev" "$tool")"
  local plog="${PERM_LOG:-$(dirname -- "$dir")/permission-requests.tsv}" popen="${PERM_OPEN:-$(dirname -- "$dir")/permission-open}"
  case "$ev" in
    PermissionRequest) permission_asked "$plog" "$popen" "$sid" "$in" ;;
    PostToolUse|PostToolUseFailure) permission_outcome "$plog" "$popen" "$sid" "$ev" "$in" ;;
    SessionEnd) rm -f "$popen/$sid" ;;
  esac
  # A prompt the owner typed answers their owner-wanted flag (team/owner-wanted.sh). A peer's message or a mod's
  # queued prompt starts with "<" or "[" and leaves it up.
  if [[ "$ev" == UserPromptSubmit ]]; then
    case "$(jq -r '.prompt // empty' <<<"$in" 2>/dev/null)" in
      "<"*|"["*) ;;
      *) rm -f "${WANTED_DIR:-$(dirname -- "$dir")/wanted}/$sid" ;;
    esac
  fi
  case "$st" in
    '') return 0 ;;
    gone) rm -f "$dir/$sid"; return 0 ;;
  esac
  mkdir -p "$dir" 2>/dev/null || return 0
  printf '%s %s\n' "$st" "$now" > "$dir/.$sid.tmp" && mv -f "$dir/.$sid.tmp" "$dir/$sid"
  return 0
}

case "${1:-}" in
  --*) selftest_is_flag "$1" || { echo "activity-hook: unknown flag $1 (an event name, or --self-test)" >&2; exit 2; } ;;
esac
if selftest_is_flag "${1:-}"; then
  f=0; d="$(mktemp -d)"; _t() { [[ "$2" == "$3" ]] && printf '  ok    %s\n' "$1" || { printf '  FAIL  %s (want %q got %q)\n' "$1" "$2" "$3"; f=1; }; }
  _t "a tool call is working" working "$(state_of PreToolUse Bash)"
  _t "a question to the person is waiting" waiting "$(state_of PreToolUse AskUserQuestion)"
  _t "a permission prompt is waiting" waiting "$(state_of PermissionRequest '')"
  _t "a stop is idle" idle "$(state_of Stop '')"
  _t "a compaction is compacting" compacting "$(state_of PreCompact '')"
  _t "an unknown event is nothing" "" "$(state_of Notification '')"
  record "$d" PreToolUse '{"session_id":"s1","tool_name":"Bash"}' 100
  _t "the file carries the state and the time" "working 100" "$(cat "$d/s1")"
  record "$d" Stop '{"session_id":"s1"}' 160
  _t "a later event replaces it" "idle 160" "$(cat "$d/s1")"
  record "$d" PreToolUse '{"session_id":"s1","agent_id":"a1","tool_name":"SendMessage"}' 180
  _t "a subagent's tool call after the stop leaves it idle" "idle 160" "$(cat "$d/s1")"
  record "$d" Notification '{"session_id":"s1"}' 200
  _t "an ignored event leaves it" "idle 160" "$(cat "$d/s1")"
  w="$(mktemp -d)"; touch "$w/s1"
  WANTED_DIR="$w" record "$d" UserPromptSubmit '{"session_id":"s1","prompt":"<cross-session-message>hi"}' 210
  _t "a peer's message leaves the owner-wanted flag" 1 "$(ls "$w" | wc -l | tr -d ' ')"
  WANTED_DIR="$w" record "$d" UserPromptSubmit '{"session_id":"s1","prompt":"go ahead"}' 220
  _t "the owner's prompt drops it" 0 "$(ls "$w" | wc -l | tr -d ' ')"
  rm -rf "$w"
  p="$(mktemp -d)"
  PERM_LOG="$p/log.tsv" PERM_OPEN="$p/open" record "$d" PermissionRequest '{"session_id":"s1","tool_use_id":"t1","cwd":"/w","tool_name":"Bash","tool_input":{"command":"echo a\tb\nc"}}' 230
  _t "a permission prompt is logged as asked, its command on one line" "asked s1 t1 /w Bash echo a b c" "$(cut -f1,3,4,6- "$p/log.tsv" | tr '\t' ' ')"
  _t "  the log is the owner's alone" 600 "$(stat -c %a "$p/log.tsv" 2>/dev/null || stat -f %Lp "$p/log.tsv")"
  PERM_LOG="$p/log.tsv" PERM_OPEN="$p/open" record "$d" PostToolUse '{"session_id":"s1","tool_use_id":"t1","tool_name":"Bash"}' 240
  _t "  and its outcome at the next tool result" "outcome s1 t1 ran" "$(tail -1 "$p/log.tsv" | cut -f1,3- | tr '\t' ' ')"
  PERM_LOG="$p/log.tsv" PERM_OPEN="$p/open" record "$d" PostToolUseFailure '{"session_id":"s1","tool_use_id":"t2"}' 250
  _t "  once: a later tool result logs nothing" 2 "$(wc -l < "$p/log.tsv" | tr -d ' ')"
  PERM_LOG="$p/log.tsv" PERM_OPEN="$p/open" record "$d" PermissionRequest '{"session_id":"s1","tool_use_id":"t3","tool_name":"Edit","tool_input":{"file_path":"/w/f"}}' 260
  PERM_LOG="$p/log.tsv" PERM_OPEN="$p/open" record "$d" PostToolUseFailure '{"session_id":"s1","tool_use_id":"t3"}' 270
  _t "  a refused or failed one is failed, and an edit logs its path" "/w/f|failed" "$(sed -n 3p "$p/log.tsv" | cut -f8)|$(tail -1 "$p/log.tsv" | cut -f5)"
  rm -rf "$p"
  record "$d" SessionEnd '{"session_id":"s1"}' 300
  _t "the session's end removes it" 0 "$(ls "$d" | wc -l | tr -d ' ')"
  record "$d" Stop 'not json' 400; record "$d" Stop '{"session_id":"../x"}' 400
  _t "no session id, or one with a slash, writes nothing" 0 "$(ls -A "$d" | wc -l | tr -d ' ')"
  rm -rf "$d"
  (( f == 0 )) && { echo "activity-hook: self-test ok"; exit 0; } || { echo "activity-hook: self-test FAILED" >&2; exit 1; }
fi

WANTED_DIR="${AGENT_WANTED_DIR:-$HOME/.local/state/${HARNESS_PROJECT:-harness}/wanted}" \
  record "${ACTIVITY_DIR:-$HOME/.local/state/${HARNESS_PROJECT:-harness}/activity}" "${1:-}" "$(cat)" "$(date +%s)"
exit 0
