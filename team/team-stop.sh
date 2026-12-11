#!/usr/bin/env bash
# team/team-stop.sh — presses the team page's Stop, for whoever leads the team when the owner asks in words for a
# shutdown. The page notes who is running, so its next Start brings them all back, and types its wind-down message
# into the lead's pane as a press of the button does. Run it before asking anyone to stop: the page notes only those
# still up.
#
#   bash team/team-stop.sh                # the name is $AGENT_NAME, else the Claude session this runs under
#   bash team/team-stop.sh --self-test
#
# Refused for anyone who never leads the team. Exits 1, printing why on stderr, when refused or when the page does not
# answer or turns it down; 2 for any argument.
set -uo pipefail
_here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../scripts/lib/selftest-flag.sh
. "$_here/../scripts/lib/selftest-flag.sh"

selftest() {
  local fails=0 T srv P rc
  T=$(mktemp -d)
  check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; fails=$((fails + 1)); fi; }
  echo '{"agents":[{"name":"Ada","role":"delivery-lead","status":"active"},{"name":"Bea","role":"developer","status":"active"}]}' > "$T/roster.json"
  echo 200 > "$T/code"
  python3 -I - "$T" <<'P' &
import http.server, os, sys
T = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        open(T + "/hits", "a").write(f"{self.path} {self.headers.get('X-Team-Say')}\n")
        self.send_response(int(open(T + "/code").read())); self.end_headers(); self.wfile.write(b"Ada is not running\n")
    def log_message(self, *a): pass
s = http.server.HTTPServer(("127.0.0.1", 0), H)
open(T + "/port.tmp", "w").write(str(s.server_port)); os.rename(T + "/port.tmp", T + "/port")
s.serve_forever()
P
  srv=$!
  for _ in $(seq 100); do [ -s "$T/port" ] && break; sleep 0.1; done
  P=$(cat "$T/port")
  run() { AGENT_NAME=$1 ROSTER_FILE="$T/roster.json" AGENT_WEB_PORT="$2" bash "$_here/team-stop.sh" > "$T/out" 2>&1; }
  run Bea "$P"; rc=$?; check "a developer is refused and the page is not called" '[ $rc -eq 1 ] && grep -q "only whoever leads" "$T/out" && [ ! -e "$T/hits" ]'
  run Ada "$P"; rc=$?; check "the lead's press reaches Stop once, with the header" '[ $rc -eq 0 ] && [ "$(cat "$T/hits")" = "/api/team/stop 1" ]'
  echo 409 > "$T/code"; run Ada "$P"; rc=$?; check "the page's refusal is an error, its words shown" '[ $rc -eq 1 ] && grep -q "refused: Ada is not running" "$T/out"'
  kill "$srv"; wait "$srv" 2>/dev/null
  run Ada "$P"; rc=$?; check "a page that is down is an error" '[ $rc -eq 1 ] && grep -q "did not answer on port $P" "$T/out"'
  bash "$_here/team-stop.sh" --now >/dev/null 2>&1; rc=$?; check "an argument is refused" '[ $rc -eq 2 ]'
  rm -rf "$T"
  [ "$fails" -eq 0 ] && echo "all passed" || { echo "$fails failed"; return 1; }
}
if selftest_requested "$@"; then selftest; exit $?; fi
die() { echo "team-stop: $*" >&2; exit 1; }

# shellcheck source=../scripts/lib/harness-env.sh
. "$_here/../scripts/lib/harness-env.sh" 2>/dev/null || true
HARNESS_ROOT="${HARNESS_ROOT:-$(cd "$_here/.." && pwd)}"
export ROSTER_FILE="${ROSTER_FILE:-$HARNESS_ROOT/agents/roster.json}"
# shellcheck source=../scripts/lib/roster.sh
. "$_here/../scripts/lib/roster.sh"

name=${AGENT_NAME:-}
if [ -z "$name" ]; then   # the name of the nearest ancestor that is a named Claude session
  pid=$$
  while [ -z "$name" ] && [ -n "$pid" ] && [ "$pid" -gt 1 ] 2>/dev/null; do
    f="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/sessions/$pid.json"
    [ -r "$f" ] && name=$(jq -r '.name // empty' "$f" 2>/dev/null) && name=${name#/}
    pid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')
  done
fi
[ -n "$name" ] || die "this is not a named Claude session"
case "$(roster_lookup_role "$name")" in
  delivery-lead|head-of-testing|head-of-operations) ;;
  *) die "only whoever leads the team may stop it" ;;
esac
port=${AGENT_WEB_PORT:-8787}
out=$(curl -sS -m 30 -w '\n%{http_code}' -X POST -H 'X-Team-Say: 1' "http://127.0.0.1:$port/api/team/stop" 2>&1) \
  || die "the team page did not answer on port $port: $out"
[ "${out##*$'\n'}" = 200 ] || die "the team page refused: ${out%$'\n'*}"
echo "Stop pressed: the page's wind-down message comes into the lead's pane once this turn ends. Act on it then."
