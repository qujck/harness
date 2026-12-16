#!/usr/bin/env bash
# team/statusline-publish.sh — AN EXAMPLE of the context publisher, for the project owner to adapt.
# (feat_harness_a_machine_wide_agent_stack_cap_and_each_agents_context_published_for_the_others)
#
# Claude Code calls a status-line command every few seconds with a JSON payload on stdin. This example
# turns that payload into ONE file per session under the context directory, in the shape
# team/agent-context.sh reads (docs/context-publisher.md states the contract). The real status-line
# script is the owner's, outside the repo; this is the shape it must write, not the file to install.
#
#   bash team/statusline-publish.sh < <(printf '{"session_id":"abc","model":{"display_name":"Opus"},"cwd":"/w","context_window":{"remaining_percentage":42},"rate_limits":{"seven_day":{"used_percentage":18}}}')
set -uo pipefail
. "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../scripts/lib" && pwd)/harness-env.sh" 2>/dev/null || true
DIR="${CONTEXT_DIR:-$HOME/.local/state/${HARNESS_PROJECT:-harness}/context}"
ACT="${ACTIVITY_DIR:-$HOME/.local/state/${HARNESS_PROJECT:-harness}/activity}"
payload="$(cat)"
sid="$(jq -r '.session_id // "unknown"' <<<"$payload")"
# What the session is doing, from the file team/activity-hook.sh keeps ("<state> <epoch>"): working,
# waiting or idle, and for idle how long. Without the hooks the row says working, as the payload
# itself cannot tell.
activity="${CLAUDE_ACTIVITY:-working}"; idle_s=null
if [ -r "$ACT/$sid" ]; then
  read -r _st _at < "$ACT/$sid" 2>/dev/null
  case "$_st" in working|waiting|idle) activity=$_st ;; esac
  if [ "$activity" = idle ] && [ -n "${_at:-}" ] && [ "$_at" -le "$(date +%s)" ] 2>/dev/null; then idle_s=$(( $(date +%s) - _at )); fi
fi
# the agent's NAME comes from the session (GIT_AUTHOR_EMAIL -> roster), the same source every write uses
name="$(cd "$(dirname -- "${BASH_SOURCE[0]}")/.." && source scripts/lib/agent-name.sh 2>/dev/null && agent_name_resolved 2>/dev/null || true)"
mkdir -p "$DIR"
# A running total of output tokens, for the panel's burn sparkline (team/agents-dash.sh). The payload
# gives only the LAST response's output, so each refresh whose (used, output) pair differs from the
# previous refresh's is taken as a new response and added; two responses between refreshes count as one.
used="$(jq -r '.context_window.total_input_tokens // empty' <<<"$payload")"
last_out="$(jq -r '.context_window.total_output_tokens // empty' <<<"$payload")"
tok="$DIR/.$sid.tokens"; prev_used=""; prev_out=""; out_total=0
[ -r "$tok" ] && read -r prev_used prev_out out_total < "$tok"
if [ -n "$used" ] && [ -n "$last_out" ] && { [ "$used" != "$prev_used" ] || [ "$last_out" != "$prev_out" ]; }; then
  out_total=$(( ${out_total:-0} + ${last_out%.*} ))
  printf '%s %s %s\n' "$used" "$last_out" "$out_total" > "$tok.tmp" && mv -f "$tok.tmp" "$tok"
fi
# When this session last answered: the tokens file changes only on a new response. A session waking from idle
# goes working before its first response, still carrying its old week figure; the reader judges rows by this.
resp_at=$(stat -c %Y "$tok" 2>/dev/null)
# The window the gauge is measured against. The payload's context_window_size is always the model's
# full window, but /autocompact caps where compaction fires, saved per model in settings.json
# (modelSettings.<model id>.autoCompactWindow, else autoCompactWindow). When that cap is positive and
# below the model's window it IS the window: 257k of a 500k cap is 51% full, not 25% of 1M.
model_id="$(jq -r '.model.id // empty' <<<"$payload")"; model_id=${model_id%%\[*}
cw="$(jq -r '.context_window.context_window_size // empty' <<<"$payload")"
cap="$(jq -r --arg m "$model_id" '.modelSettings[$m].autoCompactWindow // .autoCompactWindow // empty' \
        "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json" 2>/dev/null)"
window="${cw:-null}"
if [ -n "$cap" ] && [ "$cap" -gt 0 ] 2>/dev/null && [ -n "$cw" ] && [ "$cap" -lt "$cw" ] 2>/dev/null; then window=$cap; fi
# The session's claude process: the nearest ancestor named claude (/proc, else ps on macOS), or none.
cpid=""; p=$PPID
for _ in 1 2 3 4 5 6 7 8; do
  case "$OSTYPE" in
    darwin*)
      IFS=' ' read -r _pp _comm < <(ps -o ppid=,ucomm= -p "$p" 2>/dev/null)
      [ -n "${_comm:-}" ] || break ;;
    *)
      [ -r "/proc/$p/comm" ] || break
      read -r _comm < "/proc/$p/comm"
      read -r _ _ _ _pp _ < "/proc/$p/stat" ;;
  esac
  [ "$_comm" = claude ] && { cpid=$p; break; }
  p=$_pp
  case "$p" in ""|0|1) break ;; esac
done
# The advisor model the session was started with (claude --advisor MODEL or --advisor=MODEL), read from that
# process's arguments; empty without one, and the row's check below turns anything not a model name into null.
advisor=""
if [ -n "$cpid" ]; then
  args=()
  if [ -r "/proc/$cpid/cmdline" ]; then mapfile -d '' args < "/proc/$cpid/cmdline"
  else read -ra args < <(ps -o args= -p "$cpid" 2>/dev/null); fi
  for i in "${!args[@]}"; do
    case "${args[i]}" in
      --advisor) advisor=${args[i+1]:-}; break ;;
      --advisor=*) advisor=${args[i]#--advisor=}; break ;;
    esac
  done
fi
# The named login the session runs on (team/claude-as.sh sets AGENT_LOGIN), null on the box's own: its usage figures
# are that login's subscription's, not this box's.
jq -c --arg agent "${name:-unnamed}" --arg sid "$sid" --arg ts "$(date -u +%FT%TZ)" --arg cwd "$(pwd)" \
   --arg wt "$(git rev-parse --show-toplevel 2>/dev/null | xargs -r basename)" \
   --arg activity "$activity" --argjson idle_s "$idle_s" --arg resp_at "${resp_at:-}" --argjson total "${out_total:-0}" --arg has_tokens "${last_out:+1}" \
   --arg login "${AGENT_LOGIN:-}" --arg advisor "$advisor" --argjson window "$window" '
  { agent: $agent, session_id: $sid, ts: $ts, cwd: $cwd, worktree: ($wt | if . == "" then null else . end),
    model: (.model.display_name // .model.id // "?"),
    effort: ((.effort | objects | .level) // null),
    login: ($login | if test("^[a-z0-9][a-z0-9-]*$") then . else null end),
    advisor: ($advisor | if test("^[A-Za-z0-9][A-Za-z0-9._-]*$") then . else null end),
    context: { remaining_pct: (.context_window.remaining_percentage // null),
               window: $window,
               used: (.context_window.total_input_tokens // null) },
    tokens:  { output_total: (if $has_tokens == "1" then $total else null end) },
    week:    { used_pct: (.rate_limits.seven_day.used_percentage // null) },
    five_hour: { used_pct: (.rate_limits.five_hour.used_percentage // null) },
    activity: $activity, idle_s: $idle_s, resp_at: ($resp_at|tonumber? // null) }' <<<"$payload" > "$DIR/$sid.json.tmp" && mv -f "$DIR/$sid.json.tmp" "$DIR/$sid.json"
# the status line itself: what the person sees
printf '%s · ctx %s%% left · week %s%%\n' "${name:-unnamed}" "$(jq -r '.context_window.remaining_percentage // "?"' <<<"$payload")" "$(jq -r '.rate_limits.seven_day.used_percentage // "?"' <<<"$payload")"
