#!/usr/bin/env bash
# team/agent-bench.sh — stop a developer's or tester's session once its ticket has merged, or a lead's once it has
# handed over: onto the bench.
#
#   bash team/agent-bench.sh [bench] <Name> [--lane | --stay "<reason>"] [--ticket <id>] [--dry-run] [--by-hand]
#   bash team/agent-bench.sh --self-test
#
# The delivery lead's way to shrink the team (docs/roles/delivery-lead.md, "The size of the team"); the
# partner of team/agent-spawn.sh. Benching stops the SESSION and nothing else: the roster row, the name,
# its identity and its worktree all stay, and agent-spawn.sh can start the same agent for its next ticket.
# It never writes agents/roster.json (retiring a name for good is a different, permanent act).
#
# THE LEADS HAND OVER BY BENCHING EACH OTHER (owner, 2026-10-31). The delivery lead and the head of testing take
# turns: at the end of a development day the delivery lead spawns the head of testing, hands over, and is benched by
# them; at the end of a verification day the reverse. So a lead (delivery-lead or head-of-testing) is benched like
# anyone else, with one more refusal: while no OTHER active lead has a running session. The team is never left with
# no lead up, and a lead cannot bench the other while it is alone. Its session entry since the start is the handover.
#
# It refuses, and says what is still open, while the agent:
#   - is not an active developer, tester or lead on the roster;
#   - is a lead, and no other lead is up;
#   - holds a claim (`ledger-db.sh board` shows a ticket claimed_by it): the ticket's row writes come first,
#     ending with `feature-ticket.sh release <id>`, or the bench would leave an orphaned claim. A claim the board marks
#     PARKED does not count: a park is finished work waiting on someone else, and it keeps its lock (Carl, 2026-10-25);
#   - is mid-turn (its Claude Code record says busy, waiting or shell);
#   - has uncommitted changes in its worktree `<project>-<name>` (exactly that name, not a substring);
#   - has written no session entry since its session started (`ledger-db.sh session-entries`), which is
#     what handoff.sh asks of any session before it ends.
# A board or entry list it cannot read is a refusal too: "cannot tell" never reads as "nothing open".
#
# Then it stops the session: its tmux session `<project>-<name>` (the one agent-spawn.sh starts), or, for a
# session started by hand from the launch line, its process, and removes its Docker containers with their volumes
# (team/agent-containers.sh: those labelled agents.owner=<Name>). An agent with no running session is already on
# the bench, and that is said and exits 0. --dry-run runs every check and stops nothing.
#
# THE NEXT TICKET. With --lane, a developer benched (or already on the bench) is then handed to team/lane-next.py, which
# starts it again under the same name on its lanes' next ticket while lanes are on (the delivery lead's `lanes` rule;
# work-queue.py --help). --stay "<reason>" benches a developer and starts nothing: the reason, words on one line, is
# logged with the time, the name and the ticket its lanes had ready (else -) in ~/.local/state/<project>/bench-stays.tsv
# (AGENT_BENCH_STAYS), and a ready ticket is named first, so the caller sees what is left waiting. --stay is refused for
# anyone but a developer. With the delivery lead's optional rule `bench-needs-reason` switched on (its
# `<!-- optional: bench-needs-reason -->` line between the optionals lines of .claude/local/delivery-lead.md), a
# developer is never benched without one or the other: with lanes on it is handed to lane-next, --lane or not, and
# with lanes off it is refused without --stay.
#
# A leading `bench` is accepted and changes nothing (`agent-spawn.sh bench <Name>` runs this with it dropped).
#
# PROJECT SETTINGS (harness.env, HARNESS_ENV_FILE, or the environment). Unset, each is the behaviour above.
#   AGENT_BENCH_SPAWNED_ONLY=1   refuse a session agent-spawn.sh did not start: one with no tmux session
#        <project>-<name> carrying HARNESS_SPAWNED=1 (the spawn's marker). --by-hand says it was started by hand and
#        benches it all the same. Unset or 0 = any running session is benched, and --by-hand changes nothing.
#   AGENT_BENCH_PRECHECK_CMD   a command asked after the roster and lead checks, a dry run too, run by bash in
#        HARNESS_ROOT with the name as its argument and AGENT_BENCH_NAME, AGENT_BENCH_ROLE, AGENT_BENCH_SESSION,
#        AGENT_BENCH_SPAWNED (1 = the session carries HARNESS_SPAWNED=1), AGENT_BENCH_TICKET (the session's
#        HARNESS_TICKET, or empty) and AGENT_BENCH_TREE (the agent's worktree, or empty) in its environment. It failing
#        refuses the bench, with what it printed: the project's own "is this agent's work done" (its stack is down, its
#        ticket's row is merged, a tester's sign-off is in). Unset = not asked.
#        --ticket <id> names the ticket the check is asked about, in place of the session's HARNESS_TICKET: a session
#        that went on to another ticket after its spawn (before the one-ticket rule) carries the first one. The check
#        still runs, on the ticket named, and the bench says which it asked.
#   LDB (else AGENT_SPAWN_LEDGER, else scripts/ledger-db.sh beside this section)   the ledger script asked for the
#        board and the session entries.
#
# Exit: 0 benched (or already benched, or a dry run passed) · 1 refused · 2 a usage error.
set -uo pipefail
_here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SELF="$_here/$(basename -- "${BASH_SOURCE[0]}")"
# shellcheck source=lib/selftest-flag.sh
. "$_here/../scripts/lib/selftest-flag.sh"
# shellcheck source=lib/harness-env.sh
. "$_here/../scripts/lib/harness-env.sh"
export ROSTER_FILE="${ROSTER_FILE:-$HARNESS_ROOT/agents/roster.json}"
# shellcheck source=lib/roster.sh
. "$_here/../scripts/lib/roster.sh"
# shellcheck source=lib/agent-session.sh
. "$_here/lib/agent-session.sh"
# The ledger: LDB, else the spawn's AGENT_SPAWN_LEDGER, else the harness's own (scripts/, beside this section: there
# was never a team/ledger-db.sh, so the old default could not run). Overridable so the self-test can stand in for it.
bench_default_ldb() { printf 'bash %s' "$_here/../scripts/ledger-db.sh"; }
LDB="${LDB:-${AGENT_SPAWN_LEDGER:-$(bench_default_ldb)}}"
SPAWNED_ONLY="${AGENT_BENCH_SPAWNED_ONLY:-0}"
PRECHECK_CMD="${AGENT_BENCH_PRECHECK_CMD:-}"

USAGE='usage: agent-bench.sh [bench] <Name> [--lane | --stay "<reason>"] [--ticket <id>] [--dry-run] [--by-hand]'
STAYS="${AGENT_BENCH_STAYS:-$HOME/.local/state/${HARNESS_PROJECT}/bench-stays.tsv}"
LANE_NEXT="${AGENT_LANE_NEXT:-python3 $_here/lane-next.py}"

# Is the delivery lead's optional rule <id> switched on (between the optionals lines of its local file)? $1 -> 0 | 1
# A local file that is not there is said, once, naming the path tried: not the same as the rule being off (qujck/streak#111).
BENCH_LOCAL_SAID=0
bench_rule_on() { # <id>
  local f="${ROLE_LOCAL_DIR:-$HARNESS_ROOT/.claude/local}/delivery-lead.md"
  if [[ ! -r "$f" ]]; then
    local unset=""; [[ -n "${ROLE_LOCAL_DIR:-}" ]] || unset="; ROLE_LOCAL_DIR is not set (the environment or harness.env)"
    (( BENCH_LOCAL_SAID )) || echo "agent-bench: no delivery lead's local file at $f$unset, so its rules (lanes, bench-needs-reason) read as off" >&2
    BENCH_LOCAL_SAID=1
    return 1
  fi
  awk -v want="<!-- optional: $1 -->" '/^<!-- optionals:start/ { b = 1; next } /^<!-- optionals:end -->/ { b = 0 }
    b && $0 == want { f = 1 } END { exit !f }' "$f"
}
# Lanes are on: AGENT_LANES from the environment, else the delivery lead's `lanes` rule (as work-queue.py reads them).
bench_lanes_on() { if [[ -n "${AGENT_LANES+x}" ]]; then [[ "$AGENT_LANES" == 1 ]]; else bench_rule_on lanes; fi; }

# A tmux session's own environment value (agent-spawn.sh's tmux set-environment), or nothing.
bench_tmux_env() { # <session> <key>
  local v; v="$(tmux show-environment -t "=$1" "$2" 2>/dev/null)" || return 0
  [[ "$v" == "$2="* ]] && printf '%s\n' "${v#*=}"
  return 0
}

# PURE: board lines (id|area|claimed_by[  <= note]) on stdin -> the ids claimed by <name> and not marked PARKED, one per
# line. A board that marks none leaves them all in, so it refuses.
bench_claims_of() { # <name>
  awk -F'|' -v n="${1,,}" '{ split($3, a, " "); if (tolower(a[1]) == n && $3 !~ /<= PARKED$/) print $1 }'
}

# The worktrees of this repository whose directory is exactly <session name>, one path per line.
bench_worktrees_of() { # <name>
  local want; want="$(agent_session_name "$1")"
  git -C "$HARNESS_ROOT" worktree list --porcelain | sed -n 's/^worktree //p' |
    while IFS= read -r p; do [[ "${p##*/}" == "$want" ]] && printf '%s\n' "$p"; done
  return "${PIPESTATUS[0]}"
}

bench_self_test() {
  local fails=0 T out rc child="" since
  _t() { if [[ "$2" == "$3" ]]; then printf '  ok   %s\n' "$1"
         else printf '  FAIL %s\n       want %q\n       got  %q\n' "$1" "$3" "$2"; fails=$((fails+1)); fi; }
  _has() { if grep -qF -- "$3" <<<"$2"; then printf '  ok   %s\n' "$1"
           else printf '  FAIL %s\n       no %q in:\n%s\n' "$1" "$3" "$2"; fails=$((fails+1)); fi; }
  T="$(mktemp -d)" || return 2
  trap '[[ -n "$child" ]] && kill "$child" 2>/dev/null; rm -rf "$T"' RETURN
  export AGENT_WORK_QUEUE="$T/work-queue.json"   # the queue the runs below write, never the real one

  _t "board: the claimant's ids" "$(printf 'feat_a|ci|Ada\nfeat_b|ci|Adam\nfeat_c|ci|ada  <= DEPARTED, NOBODY IS COMING BACK\n' | bench_claims_of Ada)" \
     $'feat_a\nfeat_c'
  _t "board: only the park is left out" \
     "$(printf 'feat_a|ci|Ada  <= PARKED\nfeat_b|ci|Ada\nfeat_c|ci|Ada  <= DEPARTED, NOBODY IS COMING BACK\n' | bench_claims_of Ada)" \
     $'feat_b\nfeat_c'

  # FIXTURES: a git repository with Ada's worktree and a near-namesake's, a roster, Claude Code records in a
  # throwaway config dir, and stand-ins for tmux and the ledger. The only tmux on PATH is the stand-in.
  mkdir -p "$T/repo/agents" "$T/bin" "$T/claude/sessions" "$T/wt"
  git init -q "$T/repo" && git -C "$T/repo" -c user.name=t -c user.email=t@t commit -q --allow-empty -m init
  git -C "$T/repo" worktree add -q "$T/wt/proj-ada" 2>/dev/null
  git -C "$T/repo" worktree add -q "$T/wt/proj-adam" 2>/dev/null
  cat > "$T/repo/agents/roster.json" <<'JSON'
{"agents":[
 {"name":"Lea","email":"lea@proj.local","role":"delivery-lead","status":"active"},
 {"name":"Vi","email":"vi@proj.local","role":"head-of-testing","status":"active"},
 {"name":"Rex","email":"rex@proj.local","role":"code-reviewer","status":"active"},
 {"name":"Ada","email":"ada@proj.local","role":"developer","status":"active"},
 {"name":"Ben","email":"ben@proj.local","role":"developer","status":"active"},
 {"name":"Cy","email":"cy@proj.local","role":"tester","status":"retired"}]}
JSON
  cat > "$T/bin/tmux" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$T/tmux.log"
case "\$1" in
  has-session)  grep -qxF -- "\${3#=}" "$T/tmux.sessions" 2>/dev/null ;;
  kill-session) grep -vxF -- "\${3#=}" "$T/tmux.sessions" > "$T/tmux.tmp"; mv "$T/tmux.tmp" "$T/tmux.sessions" ;;
  display-message) echo 1792156000 ;;
  show-environment) grep -m1 "^\$4=" "$T/tmux.env.\${3#=}" 2>/dev/null || { echo "unknown variable: \$4" >&2; exit 1; } ;;
esac
EOF
  cat > "$T/bin/ledger-db.sh" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$T/ledger.log"
[ -e "$T/ledger.down" ] && { echo "ledger-db: cannot connect" >&2; exit 3; }
[ -e "$T/ledger.warn" ] && cat "$T/ledger.warn" >&2
case "\$1" in board) cat "$T/board" ;; session-entries) cat "$T/entries" ;; esac
EOF
  cat > "$T/bin/docker" <<EOF
#!/usr/bin/env bash
case "\$1" in ps) echo 'ada-feat_a-mysql|Ada|running' ;; rm) printf '%s\n' "\$*" >> "$T/rm.log" ;; esac
EOF
  chmod +x "$T/bin/tmux" "$T/bin/ledger-db.sh" "$T/bin/docker"
  local sum0; sum0="$(cksum < "$T/repo/agents/roster.json")"
  run() { HARNESS_ROOT="$T/repo" HARNESS_PROJECT=proj ROSTER_DOMAIN=proj.local ROSTER_FILE="$T/repo/agents/roster.json" \
            CLAUDE_CONFIG_DIR="$T/claude" PATH="$T/bin:$PATH" LDB="${LDBV-ledger-db.sh}" AGENTS_DOCKER="$T/bin/docker" bash "$SELF" "$@" 2>&1; }
  # Ada: running in agent-spawn's tmux session AND a live record (idle, started at a known ms), finished.
  reset() {
    printf 'Ada\n' > "$T/tmux.sessions"; : > "$T/tmux.log"; : > "$T/ledger.log"; rm -f "$T/ledger.down"
    printf 'feat_other|ci|Ben\n' > "$T/board"; printf '[{"agent":"Ada","title":"done"}]\n' > "$T/entries"
    [[ -n "$child" ]] && kill -0 "$child" 2>/dev/null || { GIT_AUTHOR_EMAIL=ada@proj.local sleep 60 & child=$!; }
    printf '{"pid":%s,"sessionId":"s1","status":"idle","startedAt":%s}\n' "$child" "$started" > "$T/claude/sessions/$child.json"
  }
  local started; started=$(( $(date +%s) * 1000 ))
  since="$(jq -nr --argjson s "$(( started / 1000 ))" '$s | todate')"

  reset
  out="$(run Nobody)"; rc=$?;   _t "a name not on the roster is refused" "$rc" 1
  out="$(run Rex)"; rc=$?;      _t "a role that is not a developer, tester or lead is never benched" "$rc" 1
  _has "  and says who is" "$out" "only a developer, a tester or a lead is benched"
  # the leads hand over by benching each other: never while the other lead is down
  printf 'Ada\nLea\n' > "$T/tmux.sessions"
  out="$(run Lea --dry-run)"; rc=$?; _t "a lead with no other lead up is refused" "$rc" 1
  _has "  and says to hand over first" "$out" "no other lead is up"
  printf 'Ada\nLea\nVi\n' > "$T/tmux.sessions"
  out="$(run Lea --dry-run)"; rc=$?; _t "a lead with the other lead up is benched" "$rc" 0
  _has "  like anyone else" "$out" "would bench Lea (delivery-lead): stop tmux session Lea"
  out="$(run Vi --dry-run)"; rc=$?; _t "and the head of testing likewise, the delivery lead up" "$rc" 0
  printf 'feat_park|ci|Lea  <= PARKED\n' >> "$T/board"
  out="$(run Lea --dry-run)"; rc=$?; _t "a lead holding only a parked claim is benched" "$rc" 0
  printf 'feat_mine|ci|Lea\n' >> "$T/board"
  out="$(run Lea --dry-run)"; rc=$?; _t "a lead holding an unparked claim as well is refused" "$rc" 1
  _has "  naming that claim" "$out" "Lea still holds feat_mine:"
  printf 'feat_other|ci|Ben\nfeat_park|ci|Lea\n' > "$T/board"
  out="$(run Lea --dry-run)"; rc=$?; _t "a lead's claim the board does not mark parked is refused" "$rc" 1
  printf 'feat_other|ci|Ben\n' > "$T/board"
  printf '[]\n' > "$T/entries"
  out="$(run Lea --dry-run)"; rc=$?; _t "a lead with no session entry, its handover, is refused" "$rc" 1
  out="$(run Cy)"; rc=$?;       _t "a retired agent is refused" "$rc" 1
  out="$(run Ben)"; rc=$?;      _t "an agent with no running session is already on the bench" "$rc" 0
  _has "  and says so" "$out" "Ben has no running session: already on the bench"

  printf 'feat_mine|backend|Ada\n' >> "$T/board"
  out="$(run Ada)"; rc=$?;      _t "an agent holding a claim is refused" "$rc" 1
  _has "  naming the claim and the release" "$out" "Ada still holds feat_mine"
  reset; printf 'feat_park|backend|Ada  <= PARKED\n' >> "$T/board"
  out="$(run Ada --dry-run)"; rc=$?; _t "a developer whose only claim is parked is benched" "$rc" 0
  printf 'feat_mine|backend|Ada\n' >> "$T/board"
  out="$(run Ada --dry-run)"; rc=$?; _t "a developer with an unparked claim as well is refused" "$rc" 1
  _has "  naming that claim" "$out" "Ada still holds feat_mine:"
  reset; touch "$T/ledger.down"
  out="$(run Ada)"; rc=$?;      _t "a board that cannot be read is a refusal" "$rc" 1
  _has "  said as cannot tell" "$out" "cannot read the board"
  reset; sed -i 's/"idle"/"busy"/' "$T/claude/sessions/$child.json"
  out="$(run Ada)"; rc=$?;      _t "an agent mid-turn is refused" "$rc" 1
  _has "  and says so" "$out" "Ada is mid-turn (busy)"
  reset; sed -i 's/"idle"/"waiting"/' "$T/claude/sessions/$child.json"
  out="$(run Ada)"; rc=$?;      _t "an agent at a prompt is mid-turn too" "$rc" 1
  reset; touch "$T/wt/proj-ada/wip.txt"
  out="$(run Ada)"; rc=$?;      _t "a dirty worktree is refused" "$rc" 1
  _has "  naming it" "$out" "uncommitted changes in $T/wt/proj-ada"
  rm -f "$T/wt/proj-ada/wip.txt"; touch "$T/wt/proj-adam/wip.txt"
  reset; out="$(run Ada --dry-run)"; rc=$?
  _t "a near-namesake's dirty worktree is not Ada's" "$rc" 0
  rm -f "$T/wt/proj-adam/wip.txt"
  reset; printf '[]\n' > "$T/entries"
  out="$(run Ada)"; rc=$?;      _t "no session entry since the session started is refused" "$rc" 1
  _has "  and asks for one" "$out" "no session entry since its session started"
  _has "  asking the ledger from the record's start time" "$(cat "$T/ledger.log")" "session-entries --agent Ada --since $since --limit 1"
  reset; echo "ledger-db: WARNING: this checkout is a DIFFERENT revision from main" > "$T/ledger.warn"
  out="$(run Ada --dry-run)"; rc=$?; rm -f "$T/ledger.warn"
  _t "a ledger warning on stderr does not spoil the session entries" "$rc" 0
  reset; printf 'not json\n' > "$T/entries"; echo "ledger-db: something odd" > "$T/ledger.warn"
  out="$(run Ada)"; rc=$?; rm -f "$T/ledger.warn"
  _t "entries that are not a list are refused" "$rc" 1
  _has "  saying what the ledger said" "$out" "not a JSON list (ledger-db.sh said: ledger-db: something odd)"
  reset; printf '{"a":1}\n' > "$T/entries"
  out="$(run Ada)"; rc=$?
  _t "  as is a JSON object, which has a length too" "$rc" 1

  reset; out="$(run Ada --dry-run)"; rc=$?
  _t "a dry run of a finished agent passes" "$rc" 0
  _has "  and says what it would stop" "$out" "would bench Ada (developer): stop tmux session Ada"
  _has "  and which containers it would remove" "$out" "remove its containers (ada-feat_a-mysql)"
  _t "  and stops nothing" "$(grep -c '^kill-session' "$T/tmux.log")" 0
  _t "  and removes nothing" "$(cat "$T/rm.log" 2>/dev/null)" ""

  printf '{"now": [{"key": "feat_a", "title": "t", "who": "Ada", "note": ""}], "next": [], "later": [], "parked": [], "done": []}\n' > "$AGENT_WORK_QUEUE"
  reset; out="$(run Ada)"; rc=$?
  _t "a bench exits 0" "$rc" 0
  _has "  and takes its name off what it holds in the work queue's Now" "$out" "queue   Ada taken off feat_a in Now"
  _has "  and stops the agent's tmux session, exactly" "$(cat "$T/tmux.log")" "kill-session -t =Ada"
  _has "  and says what stays" "$out" "benched Ada"
  _has "  and removes its containers" "$out" "removed ada-feat_a-mysql"
  _t "  with their volumes" "$(cat "$T/rm.log")" "rm -f -v ada-feat_a-mysql"
  _t "  and writes no roster" "$(cksum < "$T/repo/agents/roster.json")" "$sum0"
  _t "  and keeps the worktree" "$(git -C "$T/repo" worktree list | grep -c '/proj-ada ')" 1

  # a crashed session's record left behind, its pid now another process's (started after it): never stopped
  reset; : > "$T/tmux.sessions"
  sed -i "s/\"startedAt\":$started/\"startedAt\":$(( started - 3600000 ))/" "$T/claude/sessions/$child.json"
  out="$(run Ada)"; rc=$?
  _t "a record whose pid was reused is not the agent running" "$rc" 0
  _has "  so it is already on the bench" "$out" "Ada has no running session"
  kill -0 "$child" 2>/dev/null && _t "  and the process holding the pid is left alone" alive alive \
    || _t "  and the process holding the pid is left alone" gone alive

  # Claude Code resuming Ada's conversation is hers even when its start, counted from boot, reads as after the record's
  # (a clock set after boot): mid-turn, it is refused. Another conversation's Claude on the same pid is not hers.
  printf '#!/usr/bin/env bash\nsleep 60\n' > "$T/bin/claude"; chmod +x "$T/bin/claude"
  for args in "--resume s1" "--name Ada" "--resume s9"; do
    reset; : > "$T/tmux.sessions"; kill "$child" 2>/dev/null; wait "$child" 2>/dev/null; rm -f "$T/claude/sessions/$child.json"
    GIT_AUTHOR_EMAIL=ada@proj.local "$T/bin/claude" $args >/dev/null 2>&1 & child=$!
    printf '{"pid":%s,"sessionId":"s1","status":"busy","startedAt":%s}\n' "$child" "$(( started - 3600000 ))" > "$T/claude/sessions/$child.json"
    out="$(run Ada --dry-run)"; rc=$?
    if [[ $args == *s9 ]]; then _has "claude $args is not Ada's session" "$out" "Ada has no running session"
    else _t "claude $args is Ada's session, whatever its start reads: mid-turn is refused" "$rc" 1
         _has "  and says so" "$out" "Ada is mid-turn (busy)"; fi
    pkill -P "$child" 2>/dev/null; kill "$child" 2>/dev/null; wait "$child" 2>/dev/null; rm -f "$T/claude/sessions/$child.json"; child=""
  done

  # a session started by hand from the launch line: no tmux session of ours, so the process is stopped
  reset; : > "$T/tmux.sessions"
  out="$(run Ada)"; rc=$?
  _t "a hand-started session is benched by its process" "$rc" 0
  _has "  and says which" "$out" "pid $child"
  wait "$child" 2>/dev/null
  kill -0 "$child" 2>/dev/null && _t "  and the process is gone" alive gone || _t "  and the process is gone" gone gone
  child=""

  # ── THE NEXT TICKET: --lane hands a developer to lane-next, --stay keeps it with a reason, bench-needs-reason ──
  printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> "%s/lane.log"; [[ "${2:-}" == --dry-run ]] && echo "would start $1 on feat_next (N) from Mail, its own medium lane"; [[ "${2:-}" == --dry-run ]] || echo "started $1"\n' "$T" > "$T/bin/lane-next"
  chmod +x "$T/bin/lane-next"
  lrun() { AGENT_LANE_NEXT="$T/bin/lane-next" AGENT_BENCH_STAYS="$T/stays.tsv" run "$@"; }
  reset; : > "$T/lane.log"; out="$(lrun Ada --lane)"; rc=$?
  _t "--lane benches a developer" "$rc" 0
  _has "  then hands it to lane-next" "$out" "lane    started Ada"
  reset; : > "$T/lane.log"; out="$(lrun Ada --lane --dry-run)"; rc=$?
  _has "  a dry run says it would, and runs nothing" "$out|$(cat "$T/lane.log")" "worktree stay.|"
  : > "$T/lane.log"; out="$(lrun Ben --lane)"; rc=$?
  # This fixture has no .claude/local yet: that is said, once, naming the path tried (qujck/streak#111).
  _t "  a local file that is not there is said once, with the path tried" \
    "$(command grep -c "^agent-bench: no delivery lead's local file at $T/repo/.claude/local/delivery-lead.md; ROLE_LOCAL_DIR is not set" <<<"$out")" 1
  out="$(command grep -v "^agent-bench: no delivery lead's local file" <<<"$out")"
  _has "  a developer already on the bench is handed over too" "$rc|$out" "0|Ben has no running session"
  _t "  (lane-next asked for it)" "$(cat "$T/lane.log")" "Ben"
  : > "$T/lane.log"; out="$(lrun Ben --lane --dry-run)"; rc=$?
  out="$(command grep -v "^agent-bench: no delivery lead's local file" <<<"$out")"
  _has "  and a dry run for one says what lane-next would start" "$rc|$out" "0|Ben has no running session"
  _has "  (said)" "$out" "lane    would start Ben on feat_next"
  _t "  (asked only as a dry run)" "$(cat "$T/lane.log")" "Ben --dry-run"
  reset; out="$(lrun Ada --stay "waiting on the release")"; rc=$?
  _t "--stay benches a developer and starts nothing" "$rc|$(grep -c '^Ada$' "$T/lane.log")" "0|0"
  _has "  naming the ticket left waiting" "$out" "feat_next is ready in Ada's lanes and will wait"
  _has "  and logs the reason" "$(cat "$T/stays.tsv")" $'\tAda\tfeat_next\twaiting on the release'
  out="$(lrun Ada --stay)"; rc=$?; _t "--stay with no reason is a usage error" "$rc" 2
  out="$(lrun Ada --stay "")"; rc=$?; _t "  nor empty words" "$rc" 2
  out="$(lrun Ada --lane --stay "x")"; rc=$?; _t "--lane and --stay together is a usage error" "$rc" 2
  printf 'Ada\nLea\nVi\n' > "$T/tmux.sessions"
  out="$(lrun Vi --stay "x" --dry-run)"; rc=$?; _t "--stay is refused for anyone but a developer" "$rc" 1
  mkdir -p "$T/repo/.claude/local"
  printf '<!-- optionals:start: x -->\n<!-- optional: bench-needs-reason -->\nrule\n<!-- optionals:end -->\n' > "$T/repo/.claude/local/delivery-lead.md"
  reset; out="$(AGENT_LANES=0 lrun Ada --dry-run)"; rc=$?
  _t "bench-needs-reason on, lanes off: a developer with no --stay is refused" "$rc" 1
  _has "  saying what to give" "$out" "--stay"
  reset; out="$(AGENT_LANES=0 lrun Ada --stay "no work" --dry-run)"; rc=$?; _t "  and benched with one" "$rc" 0
  reset; out="$(AGENT_LANES=1 lrun Ada --dry-run)"; rc=$?
  _has "bench-needs-reason on, lanes on: a developer is handed to lane-next without --lane" "$rc|$out" "0|would bench Ada"
  _has "  (said)" "$out" ", then lane-next.py Ada"
  printf 'Ada\nLea\nVi\n' > "$T/tmux.sessions"
  out="$(AGENT_LANES=0 lrun Vi --dry-run)"; rc=$?; _t "  a lead is benched as before" "$rc" 0
  rm -rf "$T/repo/.claude"

  # ── PROJECT SETTINGS: unset, each is the behaviour above; set, each is shown to bite ──
  _t "the default ledger is a script that exists (it named a team/ledger-db.sh there never was)" \
     "$([[ -r "$(bench_default_ldb | sed 's/^bash //')" ]] && echo exists || echo "missing: $(bench_default_ldb)")" exists
  reset; out="$(LDBV='' AGENT_SPAWN_LEDGER=ledger-db.sh run Ada --dry-run)"; rc=$?
  _t "with no LDB the spawn's AGENT_SPAWN_LEDGER is asked" "$rc" 0
  _has "  for the board" "$(cat "$T/ledger.log")" "board"
  reset; out="$(run bench Ada --dry-run)"; rc=$?
  _t "a leading 'bench' changes nothing" "$rc" 0
  _has "  the same bench" "$out" "would bench Ada (developer): stop tmux session Ada"
  reset; rm -f "$T/tmux.env.Ada"
  out="$(run Ada --dry-run)"; rc=$?
  _t "unset AGENT_BENCH_SPAWNED_ONLY: a session with no spawn marker is benched" "$rc" 0
  out="$(AGENT_BENCH_SPAWNED_ONLY=1 run Ada --dry-run)"; rc=$?
  _t "AGENT_BENCH_SPAWNED_ONLY=1: a session with no spawn marker is refused" "$rc" 1
  _has "  saying how to bench it" "$out" "not started by agent-spawn.sh (no tmux session Ada carrying HARNESS_SPAWNED=1)"
  out="$(AGENT_BENCH_SPAWNED_ONLY=1 run Ada --dry-run --by-hand)"; rc=$?
  _t "  --by-hand benches it" "$rc" 0
  printf 'HARNESS_SPAWNED=1\nHARNESS_TICKET=HAR-12\n' > "$T/tmux.env.Ada"
  out="$(AGENT_BENCH_SPAWNED_ONLY=1 run Ada --dry-run)"; rc=$?
  _t "  a session agent-spawn.sh marked is benched" "$rc" 0
  reset; : > "$T/tmux.sessions"
  out="$(AGENT_BENCH_SPAWNED_ONLY=1 run Ada --dry-run)"; rc=$?
  _t "  a hand-started session (no tmux session) is refused" "$rc" 1
  out="$(AGENT_BENCH_SPAWNED_ONLY=1 run Ada --dry-run --by-hand)"; rc=$?
  _t "  and benched with --by-hand" "$rc" 0
  reset
  out="$(AGENT_BENCH_PRECHECK_CMD='echo "ada-feat_a stack is still up"; exit 1' run Ada --dry-run)"; rc=$?
  _t "AGENT_BENCH_PRECHECK_CMD failing refuses the bench, a dry run too" "$rc" 1
  _has "  with what it said" "$out" "not ready to bench (AGENT_BENCH_PRECHECK_CMD): ada-feat_a stack is still up"
  out="$(AGENT_BENCH_PRECHECK_CMD='echo "$1|$AGENT_BENCH_NAME|$AGENT_BENCH_ROLE|$AGENT_BENCH_SESSION|$AGENT_BENCH_SPAWNED|$AGENT_BENCH_TICKET|$AGENT_BENCH_TREE|$PWD"; exit 1' run Ada --dry-run)"
  _has "  given the name, role, session, marker, ticket, tree, in the project root" "$out" "Ada|Ada|developer|Ada|1|HAR-12|$T/wt/proj-ada|$T/repo"
  out="$(AGENT_BENCH_PRECHECK_CMD='true' run Ada)"; rc=$?
  _t "  passing, the bench goes on" "$rc" 0
  _has "  and stops the session" "$(cat "$T/tmux.log")" "kill-session -t =Ada"
  rm -f "$T/tmux.env.Ada"

  reset; printf 'HARNESS_SPAWNED=1\nHARNESS_TICKET=HAR-12\n' > "$T/tmux.env.Ada"
  out="$(AGENT_BENCH_PRECHECK_CMD='echo "asked:$AGENT_BENCH_TICKET"; [[ $AGENT_BENCH_TICKET == HAR-34 ]]; exit $?;' run Ada --dry-run)"; rc=$?
  _t "the session's own HARNESS_TICKET is what the check is asked about" "$rc" 1
  _has "  and the refusal names it" "$out" "asked:HAR-12"
  out="$(AGENT_BENCH_PRECHECK_CMD='echo "asked:$AGENT_BENCH_TICKET"; [[ $AGENT_BENCH_TICKET == HAR-34 ]]; exit $?;' run Ada --ticket HAR-34 --dry-run)"; rc=$?
  _t "--ticket names the ticket the check is asked about instead" "$rc" 0
  _has "  and says so, naming the one it replaced" "$out" "asking AGENT_BENCH_PRECHECK_CMD about HAR-34 (--ticket), not the session's HAR-12 HARNESS_TICKET"
  out="$(AGENT_BENCH_PRECHECK_CMD='echo "asked:$AGENT_BENCH_TICKET"; exit 1' run Ada --ticket HAR-34 --dry-run)"; rc=$?
  _t "  the check still runs on it, and can still refuse" "$rc|$(grep -c 'asked:HAR-34' <<<"$out")" "1|1"
  out="$(run Ada --ticket)"; rc=$?; _t "--ticket with no id is a usage error" "$rc" 2
  out="$(run Ada --ticket --dry-run)"; rc=$?; _t "  nor is a flag taken as its id" "$rc" 2
  out="$(run Ada --ticket 'x y' --dry-run)"; rc=$?; _t "  nor an id with a space" "$rc" 2
  out="$(run Ada --ticket HAR-1 --ticket HAR-2 --dry-run)"; rc=$?; _t "  nor two of them" "$rc" 2
  rm -f "$T/tmux.env.Ada"

  out="$(run --slef-test)"; rc=$?; _t "a mistyped self-test flag exits 2, never runs" "$rc" 2
  out="$(run Ada --frobnicate)"; rc=$?; _t "an unknown argument is refused" "$rc" 2

  if (( fails == 0 )); then echo "agent-bench --self-test: PASS"; return 0; fi
  echo "agent-bench --self-test: FAIL ($fails)"; return 1
}

selftest_reject_typo "${1:-}"
if selftest_is_flag "${1:-}"; then
  [[ $# -eq 1 ]] || { printf 'unknown argument: %s\n' "$2" >&2; exit 2; }
  bench_self_test; exit $?
fi

[[ "${1:-}" == bench ]] && shift   # a leading verb (header)
NAME="" DRY=0 BYHAND=0 TICKET_GIVEN=0 TICKET="" LANE=0 STAY="" GAVE_STAY=0
while (( $# )); do
  a=$1; shift
  case "$a" in
    --dry-run) DRY=1 ;;
    --lane) LANE=1 ;;
    --stay) (( $# )) && [[ "$1" =~ [[:alnum:]] && "$1" != *$'\n'* && "$1" != -* ]] && (( ! GAVE_STAY )) \
              || { printf 'agent-bench: --stay needs the reason it stays on the bench, in words on one line\n%s\n' "$USAGE" >&2; exit 2; }
            GAVE_STAY=1; STAY=$1; shift ;;
    --by-hand) BYHAND=1 ;;
    --ticket) (( $# )) && [[ "$1" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]] && (( ! TICKET_GIVEN )) \
                || { printf 'agent-bench: --ticket takes one ticket id\n%s\n' "$USAGE" >&2; exit 2; }
              TICKET_GIVEN=1; TICKET=$1; shift ;;
    -*|'') printf 'agent-bench: unknown argument: %s\n%s\n' "$a" "$USAGE" >&2; exit 2 ;;
    *) [[ -z "$NAME" ]] || { echo "$USAGE" >&2; exit 2; }; NAME=$a ;;
  esac
done
[[ -n "$NAME" ]] || { echo "$USAGE" >&2; exit 2; }
(( LANE && GAVE_STAY )) && { printf 'agent-bench: --lane or --stay, not both\n%s\n' "$USAGE" >&2; exit 2; }
refuse() { printf 'agent-bench: %s\n' "$*" >&2; exit 1; }

# ── who it is ─────────────────────────────────────────────────────────────────────────────────────────
[[ -r "$ROSTER_FILE" ]] || refuse "no roster at $ROSTER_FILE"
ROLE="$(roster_lookup_role "$NAME")"
[[ -n "$ROLE" ]] || refuse "$NAME is not on the roster"
[[ "$(roster_lookup_status "$NAME")" == active ]] || refuse "$NAME is retired; a retired name is never started, so there is nothing to bench"
case "$ROLE" in developer|tester|delivery-lead|head-of-testing) ;;
  *) refuse "$NAME is the $ROLE; only a developer, a tester or a lead is benched" ;; esac
# --stay is a developer's; with bench-needs-reason on, a developer goes on to its next ticket or says why it stays.
if (( GAVE_STAY )); then
  [[ "$ROLE" == developer ]] || refuse "--stay is for a developer; $NAME is the $ROLE, benched without it"
elif [[ "$ROLE" == developer ]] && bench_rule_on bench-needs-reason; then
  bench_lanes_on || refuse "$NAME is a developer, and the rule bench-needs-reason is on: start it on its next ticket, or say why it stays with agent-bench.sh $NAME --stay \"<reason>\""
  LANE=1
fi

# After the bench (or with nobody to stop): a developer on --lane starts its lanes' next ticket; one on --stay stays,
# with the reason logged and the ticket its lanes had ready named.
bench_after() {
  local ready=""
  [[ "$ROLE" == developer ]] || return 0
  if (( LANE )); then
    $LANE_NEXT "$NAME" 2>&1 | sed 's/^/lane    /'
  elif (( GAVE_STAY )); then
    ready="$($LANE_NEXT "$NAME" --dry-run 2>/dev/null | sed -nE "s/^would start $NAME on ([^ ]+) .*/\1/p" | head -1)"
    [[ -z "$ready" ]] || echo "agent-bench: $ready is ready in $NAME's lanes and will wait; without --stay, $NAME would start on it" >&2
    mkdir -p "$(dirname "$STAYS")" 2>/dev/null
    printf '%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$NAME" "${ready:--}" "$STAY" >> "$STAYS" \
      || echo "agent-bench: could not log the reason in $STAYS" >&2
    echo "stays   $NAME stays on the bench: $STAY${ready:+ ($ready left waiting)}"
  fi
}

SESSION="$(agent_tmux_session "$NAME")"
TMUX_UP=0; agent_session_tmux_up "$NAME" && TMUX_UP=1
REC="$(agent_session_record "$NAME")"
PID="" STATUS="" STARTED=""
[[ -n "$REC" ]] && IFS=$'\t' read -r PID STATUS STARTED <<<"$REC"
if (( ! TMUX_UP )) && [[ -z "$PID" ]]; then
  printf '%s has no running session: already on the bench. Nothing was stopped.\n' "$NAME"
  if (( ! DRY )); then
    bench_after
  elif [[ "$ROLE" == developer ]]; then   # say what the real run would do after, as the dry run of a running session does
    if (( LANE )); then
      $LANE_NEXT "$NAME" --dry-run 2>&1 | sed 's/^/lane    /'
    elif (( GAVE_STAY )); then
      echo "would stay on the bench: $STAY"
    fi
  fi
  exit 0
fi

# ── a lead: the other lead is up (header) ─────────────────────────────────────────────────────────────
if [[ "$ROLE" == delivery-lead || "$ROLE" == head-of-testing ]]; then
  OTHER=""
  while IFS=$'\t' read -r n r; do
    [[ "$n" != "$NAME" && ( "$r" == delivery-lead || "$r" == head-of-testing ) ]] || continue
    if agent_session_tmux_up "$n" || [[ -n "$(agent_session_record "$n")" ]]; then OTHER=$n; break; fi
  done < <(roster_list_active)
  [[ -n "$OTHER" ]] || refuse "$NAME is the $ROLE and no other lead is up: spawn the other lead and hand over first, so the team is never left without one"
fi

# ── started by agent-spawn.sh, or said to be by hand (AGENT_BENCH_SPAWNED_ONLY) ───────────────────────────
SPAWNED=0
(( TMUX_UP )) && [[ "$(bench_tmux_env "$SESSION" HARNESS_SPAWNED)" == 1 ]] && SPAWNED=1
[[ "$SPAWNED_ONLY" != 1 ]] || (( SPAWNED || BYHAND )) \
  || refuse "$NAME's session was not started by agent-spawn.sh (no tmux session $SESSION carrying HARNESS_SPAWNED=1). A session started by hand is benched with --by-hand, after its handoff"

# ── the project's own check (AGENT_BENCH_PRECHECK_CMD) ──────────────────────────────────────────────────
WTS="$(bench_worktrees_of "$NAME")" || refuse "cannot list the worktrees of $HARNESS_ROOT"
if [[ -n "$PRECHECK_CMD" ]]; then
  PRE_TICKET=""; (( SPAWNED )) && PRE_TICKET="$(bench_tmux_env "$SESSION" HARNESS_TICKET)"
  if (( TICKET_GIVEN )); then
    echo "agent-bench: asking AGENT_BENCH_PRECHECK_CMD about $TICKET (--ticket), not the session's ${PRE_TICKET:-empty} HARNESS_TICKET"
    PRE_TICKET=$TICKET
  fi
  PRE_OUT="$(cd -- "$HARNESS_ROOT" && AGENT_BENCH_NAME="$NAME" AGENT_BENCH_ROLE="$ROLE" AGENT_BENCH_SESSION="$SESSION" \
             AGENT_BENCH_SPAWNED="$SPAWNED" AGENT_BENCH_TICKET="$PRE_TICKET" AGENT_BENCH_TREE="$(head -1 <<<"$WTS")" \
             bash -c "$PRECHECK_CMD"' "$@"' agent-bench "$NAME" </dev/null 2>&1)" \
    || refuse "$NAME is not ready to bench (AGENT_BENCH_PRECHECK_CMD): ${PRE_OUT:-it said nothing}"
fi

# ── what is still open ────────────────────────────────────────────────────────────────────────────────
BOARD="$($LDB board 2>&1)" || refuse "cannot read the board (ledger-db.sh board), so cannot tell whether $NAME holds a claim: $BOARD"
CLAIMS="$(bench_claims_of "$NAME" <<<"$BOARD" | paste -sd' ' -)"
[[ -z "$CLAIMS" ]] || refuse "$NAME still holds $CLAIMS: once the PR has merged, its row writes end with \`bash scripts/feature-ticket.sh release <id>\` (developer.md), then bench it"

case "$STATUS" in
  busy|waiting|shell) refuse "$NAME is mid-turn ($STATUS); bench it once it is idle" ;;
esac

DIRTY=()
while IFS= read -r w; do
  [[ -n "$w" ]] || continue
  [[ -z "$(git -C "$w" status --porcelain 2>/dev/null)" ]] || DIRTY+=("$w")
done <<<"$WTS"
(( ${#DIRTY[@]} == 0 )) || refuse "uncommitted changes in ${DIRTY[*]}: $NAME commits, pushes or discards them first"

# When the session started: the record's own start (ms), else the tmux session's creation (s).
START_S=""
[[ "${STARTED:-0}" =~ ^[0-9]+$ ]] && (( STARTED > 0 )) && START_S=$(( STARTED / 1000 ))
if [[ -z "$START_S" ]] && (( TMUX_UP )); then
  START_S="$(tmux display-message -p -t "=$SESSION" '#{session_created}' 2>/dev/null)"
fi
[[ "$START_S" =~ ^[0-9]+$ ]] || refuse "cannot tell when $NAME's session started, so cannot check for its session entry"
SINCE="$(jq -nr --argjson s "$START_S" '$s | todate')"
# The list is read from stdout alone: ledger-db.sh warns on stderr (a checkout behind main gets "DIFFERENT
# revision"), and a warning mixed in made the list unreadable with no reason given. What it said goes in a refusal.
LDB_ERR="$(mktemp)" || refuse "cannot make a temporary file"
ENTRIES="$($LDB session-entries --agent "$NAME" --since "$SINCE" --limit 1 2>"$LDB_ERR")"; LDB_RC=$?
LDB_SAID="$(tr '\n' ' ' < "$LDB_ERR" | sed 's/ *$//')"; rm -f "$LDB_ERR"
(( LDB_RC == 0 )) || refuse "cannot read $NAME's session entries (ledger-db.sh session-entries): ${LDB_SAID:-$ENTRIES}"
N="$(jq -r 'if type == "array" then length else empty end' <<<"$ENTRIES" 2>/dev/null)"
[[ "$N" =~ ^[0-9]+$ ]] || refuse "cannot read $NAME's session entries: not a JSON list${LDB_SAID:+ (ledger-db.sh said: $LDB_SAID)}"
(( N > 0 )) || refuse "$NAME has written no session entry since its session started ($SINCE): it writes one (bash scripts/progress.sh new) before it is benched"

# ── the bench ────────────────────────────────────────────────────────────────────────────────────────
if (( TMUX_UP )); then WHAT="stop tmux session $SESSION"; else WHAT="stop its session, pid $PID"; fi
CONTS="$(bash "$_here/agent-containers.sh" "$NAME" | cut -f1 | paste -sd' ' -)"
[[ -z "$CONTS" ]] || WHAT+=", remove its containers ($CONTS)"
if (( DRY )); then
  printf 'would bench %s (%s): %s%s. Roster row, name, identity and worktree stay.\n' "$NAME" "$ROLE" "$WHAT" \
    "$( [[ "$ROLE" == developer ]] && { (( LANE )) && echo ", then lane-next.py $NAME"; (( GAVE_STAY )) && echo ", then it stays on the bench: $STAY"; } )"
  exit 0
fi
if (( TMUX_UP )); then
  tmux kill-session -t "=$SESSION" || refuse "tmux could not stop session $SESSION"
else
  kill -TERM "$PID" 2>/dev/null || refuse "could not stop pid $PID"
fi
[[ -z "$CONTS" ]] || bash "$_here/agent-containers.sh" "$NAME" --remove
# Its name comes off any work queue item in Now it still holds, so the work shows nobody on it.
_wq="$(python3 "$_here/work-queue.py" unwho "$NAME" 2>&1)" || echo "agent-bench: the work queue was not updated; take $NAME off its Now items by hand" >&2
[[ -z "$_wq" ]] || printf 'queue   %s\n' "$_wq"
printf 'benched %s (%s): %s. Roster row, name, identity and worktree%s stay; agent-spawn.sh starts it again for its next ticket.\n' \
  "$NAME" "$ROLE" "$WHAT" "${WTS:+ ($(paste -sd' ' - <<<"$WTS"))}"
bench_after
