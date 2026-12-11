#!/usr/bin/env bash
# team/wsl-interop-keeper.sh — keeps Windows programs runnable from WSL. Installs and starts a small root service.
# The kernel's list of program types (binfmt_misc) is shared by every container on the machine, and a privileged
# container running systemd clears it, so no Windows program starts until WSL restarts: the team page's PowerShell
# terminals close as they open. Every 10 seconds the service looks for the WSLInterop entry and puts it
# back when it is missing, saying so in the journal, whose times point at what cleared it.
#
#   sudo bash team/wsl-interop-keeper.sh               # install and start it
#   sudo bash team/wsl-interop-keeper.sh --remove      # stop it and take it away
#   bash team/wsl-interop-keeper.sh --self-test
#   journalctl -u wslinterop-keeper                    # each time it put the entry back
#
# Exits 1, printing why on stderr, when not root, not on WSL or without systemd; 2 for any other argument.
set -uo pipefail
_here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../scripts/lib/selftest-flag.sh
. "$_here/../scripts/lib/selftest-flag.sh"
UNIT=/etc/systemd/system/wslinterop-keeper.service
CONF=/etc/binfmt.d/WSLInterop.conf
ENTRY=':WSLInterop:M::MZ::/init:PF'

# watch_loop <binfmt_misc folder> <conf> <seconds> -> the service's shell loop
watch_loop() {
  echo "while :; do [ -e $1/WSLInterop ] || { cat $2 > $1/register && echo \"WSLInterop was missing: put back\"; }; sleep $3; done"
}

selftest() {
  local fails=0 T pid
  T=$(mktemp -d); trap 'rm -rf "$T"' RETURN
  check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; fails=$((fails + 1)); fi; }
  echo "$ENTRY" > "$T/conf"; touch "$T/WSLInterop"
  sh -c "$(watch_loop "$T" "$T/conf" 0.1)" > "$T/out" 2>&1 & pid=$!
  sleep 0.5
  check "an entry that is there is left alone" '[ ! -e "$T/register" ] && [ ! -s "$T/out" ]'
  rm "$T/WSLInterop"
  for _ in $(seq 50); do [ -s "$T/out" ] && break; sleep 0.1; done
  touch "$T/WSLInterop"; kill "$pid"; wait "$pid" 2>/dev/null
  check "a missing one is registered again" '[ "$(cat "$T/register" 2>/dev/null)" = "$ENTRY" ]'
  check "  and the journal told" 'grep -q "put back" "$T/out"'
  check "the loop holds no quote that would end ExecStart's" '[[ "$(watch_loop a b 1)" != *"'"'"'"* ]]'
  bash "$_here/wsl-interop-keeper.sh" --now >/dev/null 2>&1; check "an unknown argument is refused" "[ $? -eq 2 ]"
  [ "$fails" -eq 0 ] && echo "all passed" || { echo "$fails failed"; return 1; }
}
if [ "${1:-}" != --remove ] && selftest_requested "$@"; then selftest; exit $?; fi
die() { echo "wsl-interop-keeper: $*" >&2; exit 1; }
[ $# -eq 0 ] || { [ $# -eq 1 ] && [ "$1" = --remove ]; } || { echo "wsl-interop-keeper: the only argument is --remove" >&2; exit 2; }
[ "$(id -u)" = 0 ] || die "run it with sudo"
[ -d /run/systemd/system ] || die "systemd is not running ([boot] systemd=true in /etc/wsl.conf)"

if [ "${1:-}" = --remove ]; then
  systemctl disable --now wslinterop-keeper
  rm -f "$UNIT" && systemctl daemon-reload
  exit
fi
grep -qi microsoft /proc/version || die "this is not WSL"
[ -s "$CONF" ] || echo "$ENTRY" > "$CONF" || die "cannot write $CONF"
cat > "$UNIT" <<U || die "cannot write $UNIT"
[Unit]
Description=Keep Windows programs runnable from WSL

[Service]
ExecStart=/bin/sh -c '$(watch_loop /proc/sys/fs/binfmt_misc "$CONF" 10)'
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
U
systemctl daemon-reload && systemctl enable wslinterop-keeper && systemctl restart wslinterop-keeper || die "the service did not start"
sleep 1
systemctl is-active wslinterop-keeper
