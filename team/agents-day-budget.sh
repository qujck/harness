#!/usr/bin/env bash
# team/agents-day-budget.sh — a day's fixed share of the account's week, counted from the week's reading when the
# day starts. The owner, 2026-10-31: "I think we need a dedicated agent budget script that dev day calls with the
# starting quota."
#
#   bash team/agents-day-budget.sh start <quota>   # opens today's day: the week reading now, plus <quota> points
#   bash team/agents-day-budget.sh [status]        # the day's line; the exit says what it means (below)
#   bash team/agents-day-budget.sh end             # closes the day: agents-budget.sh's even pacing applies again
#   bash team/agents-day-budget.sh history [days]  # what each day, and each stretch between days, spent (default 14 days)
#   bash team/agents-day-budget.sh --self-test
#
# WHY NOT agents-budget.sh. That paces the week evenly across its working hours ("45% used of 60% planned so far").
# A project that works in development days and verification days spends a fixed share on a development day, from
# wherever the week stands when the day starts, and stops when that share is spent. Under day-based spending the
# even line gives the wrong answer, so this one replaces it for the day: agent-spawn.sh reads this status first and
# falls back to agents-budget.sh only when no day is open (exit 3).
#
# THE DAY is one line in ~/.local/state/<project>/agents-day-budget (beside agents-budget.env; AGENT_DAY_BUDGET
# names it outright): the epoch it started, the week reading then, and the quota. `start` with no reading writes
# nothing (exit 2): a day counted from a guess is no day. `start` again on the same day KEEPS the first reading and
# sets the new quota, so a rerun never hands out a fresh allowance, and the owner raising the day's share is one
# command. THE DATE DOES NOT CLOSE A DAY: only `end` or the week's reset does. A development day that runs past
# midnight is still the same day ("15% of the week, pause at +16"), and a date that closed it would let `start` hand
# out a second 15 from the new reading (Cara, via Carl, 2026-10-31). A day left open by a missed `end` makes the
# next `start` count from the old reading, so it fails towards pausing early, and the line names the day it began.
#
# THE READING is team/lib/week-usage.sh's, the one the panel and agents-budget.sh show. The day has spent the
# reading less the reading at the start. It is OVER once it has spent MORE than the quota: with a quota of 15, at
# 15 points spent it is still on, and the reading that shows 16 stops it. A reading lower than the start by more
# than a few points means the week has reset since the day started, and the day is closed.
#
# A VERIFICATION DAY NEVER READS OVER (owner, 2026-11-07: "Verification day is meant to start with 5%"; he has decided no
# stop). strength's dev-day.sh opens that day's 5% with `start 5` and records the kind in dev-day.json beside the day's
# file. While that says verification, `status` is `day  on` and exit 0 past the share too, ending VERIFICATION_MARK, so a
# reader that only knows on and over carries on, and the mod and the page read the mark. It is `day  on` and not a word of
# its own because strength's agent-spawn.sh takes only `day  on:` and `day  over:` for an answer. No file is a
# development day: this script's other projects have no such record. A file whose kind cannot be read (not JSON, no
# kind, or a kind that is neither) is `day  cannot tell … ask the owner`, exit 2: it may be a verification day, and a
# guess either way is wrong one day in two.
#
# THE HISTORY. Each new day and each `end` appends a line to the file beside the day's, <file>.log: the epoch, the verb,
# the week reading then ("?" with none) and the quota. `history` reads it back as stretches: a day (start to end) and
# the time between days (end to the next start). The status line between days gives that stretch a share all the same: what the week's plan (team/agents-budget.sh, the owner's adjustments included) has
# grown by since it began (owner, 2026-11-02: "the day usage should be 3 of 5% not 3 of 16%"). A stretch's spend is the reading at its end
# less the reading at its start; one still open ends at now's reading; one across a week reset, or with a reading
# missing at either end, has no figure ("?"). A rerun of `start` on an open day is not a new day and is not logged,
# except as "raise" when it changes the quota.
#
# THE DAILY LINE (owner, 2026-12-17: "each development day should start at 7am, with 10% of the weekly allowance, then
# verification day starts with 4% … and the team stop at 14%", seven days a week, "98 per week - with a little emergency
# left"). With AGENT_DAY_LINE_PCT set, the week may have spent that many points for each AGENT_DAY_STARTS (default 07:00)
# since the week reset (AGENT_WEEK_RESET, e.g. "Thu 05:00"): 14 after the first morning, 28 after the second, 98 after the
# seventh. Past the line EVERY kind of day is over, a verification day included. The line counts from the reset, not from
# today's start, so a day run on another subscription (which spends none of this account's week) is caught up by the
# days after it. A third kind of day, OVERTIME (dev-day.json kind "overtime": what is left once verification is green),
# has no share of its own and runs to the line. Each setting comes from the environment, else from the project's
# ~/.local/state/<project>/agents-budget.env (HARNESS_ENV_FILE names another), NAME=value lines only. No line set, or
# one that cannot be read: no line, as before.
#
# EXITS (status): 0 on · 1 over (write your durable record and pause) · 2 cannot tell (no week reading) · 3 no day
# open (none started, ended, or the week has reset). start: 0 started, 2 refused, nothing
# written. end: 0.
#
# A verb that writes needs HARNESS_PROJECT in the environment (or AGENT_DAY_BUDGET), as agents-budget.sh's do: run
# from the harness checkout the project would default to "harness", and a day opened there is read by nobody.
# AGENT_BUDGET_NOW (epoch seconds) pins the clock, AGENT_DAY_BUDGET_READING ("<used %>") the reading and AGENTS_BUDGET
# the plan's script, for the self-test.
set -uo pipefail
_here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../scripts/lib/selftest-flag.sh
. "$_here/../scripts/lib/selftest-flag.sh"
# shellcheck source=lib/week-usage.sh
. "$_here/lib/week-usage.sh"

# How far below the day's start a reading may fall before it means the week has reset, not that one session's
# figure lags another's.
RESET_DROP=5

day_selftest() {
  local fails=0 T out rc D0 run
  T=$(mktemp -d); trap 'rm -rf "$T"' RETURN
  check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got '$2', want '$3'"; fails=$((fails + 1)); fi; }
  has() { case "$2" in *"$3"*) echo "ok   $1" ;; *) echo "FAIL $1: '$2' lacks '$3'"; fails=$((fails + 1)) ;; esac; }
  D0=$(date -d '2026-10-30 08:00' +%s)
  # run <now offset s> <reading or -> <args…>: the script with the clock and the reading pinned
  run() { local at=$1 rd=$2; shift 2
    if [ "$rd" = - ]; then rd=; fi
    env -u CONTEXT_DIR -u AGENT_DAY_LINE_PCT -u AGENT_DAY_STARTS -u AGENT_WEEK_RESET -u HARNESS_ENV_FILE -u AGENT_DAY_LOGIN -u AGENT_DAY_LOGIN_STOP -u AGENT_DAY_LOGIN_READING HOME="$T" HARNESS_PROJECT=p AGENT_BUDGET_NOW=$((D0 + at)) AGENT_DAY_BUDGET_READING="$rd" \
      bash "$_here/agents-day-budget.sh" "$@" 2>&1; }

  out=$(run 0 45); rc=$?; check "no day open is exit 3" "$rc" 3; has "  and says so" "$out" "no day open"
  out=$(run 0 - start 15); rc=$?; check "start with no reading is refused" "$rc" 2
  check "  and writes nothing" "$(ls "$T/.local/state/p" 2>/dev/null)" ""
  out=$(run 0 45 start 15); rc=$?; check "start records the reading" "$rc" 0; has "  and says where it stops" "$out" "stops past 60%"
  out=$(run 600 52); rc=$?; check "7 of 15 spent is on" "$rc" 0; has "  and says how much" "$out" "7% of the day's 15% used"
  out=$(run 900 60); rc=$?; check "exactly the quota spent is still on" "$rc" 0
  out=$(run 1200 61); rc=$?; check "past the quota is over" "$rc" 1; has "  and says to pause" "$out" "write your durable record and pause"
  out=$(run 1200 -); rc=$?; check "no reading is cannot tell" "$rc" 2
  out=$(run 1300 70 start 15); check "start again the same day keeps the first reading" "$(run 1300 70 >/dev/null; echo $?)" 1
  out=$(run 1300 70 start 30); has "start again with a new quota raises the share" "$out" "stops past 75%"
  check "  and the day is on again" "$(run 1300 70 >/dev/null; echo $?)" 0
  out=$(run 1400 42); rc=$?; check "a small dip below the start is a lagging figure, still on" "$rc" 0
  out=$(run 1400 3); rc=$?; check "a reading far below the start means the week reset: no day" "$rc" 3; has "  and says so" "$out" "reset"
  out=$(run 86400 50); rc=$?; check "a day past midnight is still open" "$rc" 0
  has "  and names the day it began" "$out" "from 45% at Fri 08:00"
  out=$(run 86400 50 start 15); has "start the next morning on an open day keeps its first reading" "$out" "stops past 60%"
  out=$(run 90000 2 start 15); has "start after the week reset opens a fresh day from the new reading" "$out" "stops past 17%"
  out=$(run 1500 50 end); rc=$?; check "end exits 0" "$rc" 0
  out=$(run 1500 50); rc=$?; check "  and leaves no day open" "$rc" 3
  out=$(run 1800 53); has "  and counts what the stretch after it spends" "$out" "between days since 08:25: 3% used (week 53%, from 50%)"
  out=$(run 1800 2); has "  but not across a week reset" "$out" "day  none: no day open"
  printf '#!/usr/bin/env bash\necho "budget  on: week 1%% used of $(( (AGENT_BUDGET_NOW - %s) / 600 ))%% planned so far"\n' "$D0" > "$T/plan"
  out=$(AGENTS_BUDGET="$T/plan" run 3600 53); has "  its share is what the plan has grown by since it began" "$out" \
    "between days since 08:25: 3% of the plan's 4% used (week 53%, from 50%)"
  printf '#!/usr/bin/env bash\necho "budget  none set"\n' > "$T/plan"
  out=$(AGENTS_BUDGET="$T/plan" run 3600 53); has "  and with no plan, no share" "$out" "between days since 08:25: 3% used (week 53%, from 50%)"
  # a verification day: the kind in dev-day.json beside the day's file, past its share too, and only while it says so
  T4=$(mktemp -d); T1="$T"; T="$T4"; mkdir -p "$T/.local/state/p"; K="$T/.local/state/p/dev-day.json"
  run 0 40 start 5 >/dev/null; echo '{"kind":"verification"}' > "$K"
  out=$(run 60 43); rc=$?; check "a verification day within its share is on" "$rc" 0
  check "  and says what kind it is" "$out" "day  on: 3% of the day's 5% used (week 43%, from 40% at 08:00): verification day, nothing stops at it"
  out=$(run 60 46); rc=$?; check "a verification day past its share is still on" "$rc" 0
  has "  and reads how far past" "$out" "day  on: 6% of the day's 5% used"
  case "$out" in *pause*) check "  and never says to pause" "$out" "" ;; *) echo "ok     and never says to pause" ;; esac
  echo '{"kind":"development"}' > "$K"
  out=$(run 60 46); rc=$?; check "the same reading on a development day is over" "$rc" 1; has "  and says to pause" "$out" "write your durable record and pause"
  out=$(run 60 45); rc=$?; check "  within its share it carries no mark" "$out" "day  on: 5% of the day's 5% used (week 45%, from 40% at 08:00)"
  for junk in 'not json {{{' '{"started_at":"x"}' '{"kind":"weekend"}' ''; do
    printf '%s\n' "$junk" > "$K"; out=$(run 60 46); rc=$?
    check "a kind record that cannot be read ($junk) is cannot tell, not a development day" "$rc" 2
    has "  and says to ask" "$out" "cannot be read, so this may be a verification day: ask the owner"
  done
  printf 'x\n' > "$K"; run 60 43 >/dev/null; check "  within its share too (it never guesses the kind)" "$?" 2
  rm -f "$K"; run 60 46 >/dev/null; check "no record of the kind is a development day (as before): over" "$?" 1
  run 60 43 >/dev/null; check "  and within its share, on" "$?" 0
  echo '{"kind":"verification"}' > "$K"; run 70 46 end >/dev/null
  out=$(run 80 46); rc=$?; check "a verification day with no share open is no day" "$rc" 3
  T="$T1"; rm -rf "$T4"
  # the daily line (owner, 2026-12-17): 14 a day for each 07:00 since the reset, every kind of day over past it
  T5=$(mktemp -d); T1="$T"; T="$T5"; mkdir -p "$T/.local/state/p"; K="$T/.local/state/p/dev-day.json"
  printf 'AGENT_DAY_LINE_PCT=14\nAGENT_WEEK_RESET="Thu 05:00"\n' > "$T/.local/state/p/agents-budget.env"
  run 0 20 start 10 >/dev/null
  out=$(run 0 25); rc=$?; check "Fri 08:00, reset Thu 05:00: two mornings, a line of 28, 25 is on" "$rc" 0
  check "  and the line is said inside the brackets" "$out" "day  on: 5% of the day's 10% used (week 25%, from 20% at 08:00, the week's line 28%: 14% a day since Thu 05:00)"
  out=$(run 0 29); rc=$?; check "a development day within its 10 but past the line is over" "$rc" 1
  has "  and says why" "$out" ": the week is past its line, development day: write your durable record and pause"
  out=$(run 0 28); rc=$?; check "exactly at the line is still on" "$rc" 0
  echo '{"kind":"verification"}' > "$K"
  out=$(run 0 27); rc=$?; check "a verification day past its share but under the line is on" "$rc" 0
  case "$out" in *": verification day, nothing stops at it") echo "ok     and still ends with its mark, which the page and the mod read" ;;
    *) check "  and still ends with its mark" "$out" "…: verification day, nothing stops at it" ;; esac
  out=$(run 0 29); rc=$?; check "a verification day past the line is over (it used to run on)" "$rc" 1
  echo '{"kind":"overtime"}' > "$K"
  out=$(run 0 27); rc=$?; check "overtime under the line is on" "$rc" 0; has "  and says so" "$out" ": overtime, to the line"
  out=$(run 0 29); rc=$?; check "overtime past the line is over" "$rc" 1; has "  and names the kind" "$out" "overtime day"
  rm -f "$K"
  out=$(run $((86400 - 7200)) 22); has "Sat 06:00, before the morning: the line is still 28" "$out" "the week's line 28%"
  out=$(run 86400 22); has "Sat 08:00: 42, so a day that spent nothing here is caught up after" "$out" "the week's line 42%"
  out=$(run $((5 * 86400)) 22); has "Wed 08:00, the seventh morning: 98, a little left for emergencies" "$out" "the week's line 98%"
  out=$(env -u CONTEXT_DIR -u AGENT_DAY_STARTS -u AGENT_WEEK_RESET -u HARNESS_ENV_FILE HOME="$T" HARNESS_PROJECT=p AGENT_DAY_LINE_PCT=10 \
    AGENT_BUDGET_NOW=$D0 AGENT_DAY_BUDGET_READING=22 bash "$_here/agents-day-budget.sh" 2>&1); has "the environment wins over the file" "$out" "the week's line 20%"
  printf 'AGENT_DAY_LINE_PCT=14\nAGENT_WEEK_RESET="Thursday"\n' > "$T/.local/state/p/agents-budget.env"
  out=$(run 0 29); rc=$?; check "a reset that cannot be read is no line: as before, 9 of 10 is on" "$rc" 0
  case "$out" in *line*) check "  and says no line" "$out" "(no line)" ;; *) echo "ok     and says no line" ;; esac
  printf 'AGENT_DAY_LINE_PCT=14\nAGENT_DAY_STARTS=09:00\nAGENT_WEEK_RESET="Thu 05:00"\n' > "$T/.local/state/p/agents-budget.env"
  out=$(run 0 22); has "the morning moves with AGENT_DAY_STARTS: Fri 08:00 before a 09:00 start is one morning" "$out" "the week's line 14%"
  # the team on another login (owner, 2026-12-20, #618): its own week decides, read from its sessions' rows
  C="$T/.local/state/p/context"; mkdir -p "$C"; TS=$(date -u -d "@$D0" +%FT%TZ)
  row() { printf '{"ts":"%s","resp_at":%s,"week":{"used_pct":%s}%s}\n' "$TS" "$D0" "$2" "${3:+,\"login\":\"$3\"}" > "$C/$1.json"; }
  printf 'AGENT_DAY_LINE_PCT=14\nAGENT_WEEK_RESET="Thu 05:00"\nAGENT_DAY_LOGIN=other\n' > "$T/.local/state/p/agents-budget.env"
  row shared 80; row dev 5 other
  out=$(run 0 29); rc=$?; check "on another login, past this account's line and share, under 99 there: on" "$rc" 0
  has "  and says which login and how far" "$out" "the team is on the login other, 5% of its week used (stops at 99%)"
  has "  and keeps the figures the page parses" "$out" "day  on: 9% of the day's 10% used (week 29%, from 20% at 08:00"
  row dev 98 other; out=$(run 0 29); rc=$?; check "  98 there is still on" "$rc" 0
  row dev 99 other; out=$(run 0 29); rc=$?; check "  used up (99), this account's line decides: over" "$rc" 1
  has "  and says why" "$out" "the login other is used up (99% of its week, stops at 99%), so this account's day decides: the week is past its line"
  out=$(run 0 25); rc=$?; check "  used up, under this account's line: on" "$rc" 0
  row dev 5 other; out=$(run 1801 29); rc=$?; check "  a reading older than half an hour: this account's line decides" "$rc" 1
  has "  and says so" "$out" "the login other has no fresh reading"
  rm -f "$C/dev.json"; out=$(run 0 29); rc=$?; check "  no row of that login: this account's line decides" "$rc" 1
  row dev 60 other; printf 'AGENT_DAY_LOGIN_STOP=50\n' >> "$T/.local/state/p/agents-budget.env"
  out=$(run 0 29); rc=$?; check "  AGENT_DAY_LOGIN_STOP moves the stop" "$rc" 1; has "  and says where" "$out" "stops at 50%"
  row dev 5 other; echo '{"kind":"verification"}' > "$K"
  out=$(run 0 29); rc=$?; check "  a verification day is never turned on by it" "$rc" 1; rm -f "$K"
  printf 'AGENT_DAY_LINE_PCT=14\nAGENT_WEEK_RESET="Thu 05:00"\n' > "$T/.local/state/p/agents-budget.env"
  out=$(run 0 29); rc=$?; check "  unset, the line decides again: over" "$rc" 1
  check "week_used leaves a named login's rows out" "$(CONTEXT_DIR="$C" week_used | cut -d' ' -f1)" 80
  check "week_used <login> reads only that login's rows" "$(CONTEXT_DIR="$C" week_used other | cut -d' ' -f1)" 5
  rm -rf "$C"
  T="$T1"; rm -rf "$T5"
  out=$(run 0 45 start 0); rc=$?; check "a zero quota is refused" "$rc" 2
  out=$(run 0 45 start ten); rc=$?; check "a quota that is not a number is refused" "$rc" 2
  out=$(env -u HARNESS_PROJECT -u AGENT_DAY_BUDGET HOME="$T" AGENT_DAY_BUDGET_READING=40 bash "$_here/agents-day-budget.sh" start 15 2>&1); rc=$?
  check "start with no project is refused" "$rc" 2
  out=$(run 0 45 stat 2>&1); rc=$?; check "an unknown verb is a usage error" "$rc" 2
  # the history, in a fresh home: a day, the stretch after it, a raise, a stretch across a reset, one still open
  T2=$(mktemp -d); T="$T2"
  run 0 40 start 15 >/dev/null; run 600 41 start 15 >/dev/null; run 900 42 start 20 >/dev/null
  run 3600 56 end >/dev/null; run 7200 63 start 15 >/dev/null; run 9000 - end >/dev/null
  run 10800 70 start 15 >/dev/null; run 12600 74 end >/dev/null
  check "the log has a line per new day, raise and end, a rerun left out" "$(cut -d' ' -f2- "$T/.local/state/p/agents-day-budget.log" | tr '\n' '|')" \
    "start 40 15|raise 42 20|end 56 0|start 63 15|end ? 0|start 70 15|end 74 0|"
  out=$(run 14400 79 history 1)
  has "a day: from its start to its end, with its quota" "$out" "day 20%     40%  → 56%      16   1h00m"
  has "the stretch after it: to the next start" "$out" "between     56%  → 63%       7   1h00m"
  has "a reading missing at one end has no figure" "$out" "day 15%     63%  → ?         ?"
  has "one still open runs to now" "$out" "between     74%  → 79%       5   0h30m open"
  out=$(run 14500 3 history 1); has "a stretch across a week reset has no figure" "$out" "74%  → 3%        ?   0h31m open (the week reset)"
  T3=$(mktemp -d); printf '%s 58 15\n' "$D0" > "$T3/day"
  AGENT_DAY_BUDGET="$T3/day" AGENT_BUDGET_NOW=$((D0 + 60)) AGENT_DAY_BUDGET_READING=61 bash "$_here/agents-day-budget.sh" end >/dev/null 2>&1
  check "an end with no log yet records the open day's start first" "$(cut -d' ' -f2- "$T3/day.log" | tr '\n' '|')" "start 58 15|end 61 0|"
  rm -rf "$T2" "$T3"
  [ "$fails" -eq 0 ] && echo "all passed" || { echo "$fails failed"; return 1; }
}
# selftest_is_flag, not selftest_requested: the latter exits on any further argument, and this script takes verbs.
if selftest_is_flag "${1:-}"; then day_selftest; exit $?; fi
selftest_reject_typo "$@"

FILE="${AGENT_DAY_BUDGET:-$HOME/.local/state/${HARNESS_PROJECT:-harness}/agents-day-budget}"
LOG="$FILE.log"
NOW="${AGENT_BUDGET_NOW:-$(date +%s)}"
TODAY=$(date -d "@$NOW" +%F)

# The week's reading now, as a whole number of percent, or nothing.
reading() {
  if [ -n "${AGENT_DAY_BUDGET_READING+set}" ]; then printf '%s' "$AGENT_DAY_BUDGET_READING"; return; fi
  local used _at; read -r used _at <<<"$(week_used)"
  [ "${used:--1}" -ge 0 ] 2>/dev/null && printf '%s' "$used"
}

# The open day as "<start epoch> <start reading> <quota>", or nothing when none is open.
open_day() {
  local at start quota
  [ -r "$FILE" ] || return 1
  read -r at start quota < "$FILE" || return 1
  [[ "$at" =~ ^[0-9]+$ && "$start" =~ ^[0-9]+$ && "$quota" =~ ^[0-9]+$ ]] || return 1
  printf '%s %s %s' "$at" "$start" "$quota"
}

VERIFICATION_MARK=": verification day, nothing stops at it"
KIND_FILE() { printf '%s/dev-day.json' "$(dirname "$FILE")"; }
# The kind of day: development when there is no record (this script's other projects keep none), the record's kind
# when it says development or verification, and unknown when a record is there but says neither: that is not read as
# a development day, because it may be a verification day, and the status says it cannot tell (ask).
day_kind() {
  local k; [ -e "$(KIND_FILE)" ] || { echo development; return; }
  k=$(jq -r '.kind // empty' "$(KIND_FILE)" 2>/dev/null)
  case "$k" in development|verification|overtime) echo "$k" ;; *) echo unknown ;; esac
}

# When the day began: the time, with the weekday once it is not today.
# Append "<epoch> <verb> <reading or ?> <quota>" to the history; the first line, with a day open, is that day's start.
note() {
  mkdir -p "$(dirname "$LOG")" || return 0
  if [ ! -s "$LOG" ] && [ "$1" != start ] && day=$(open_day); then
    read -r a0 s0 q0 <<<"$day"; printf '%s start %s %s\n' "$a0" "$s0" "$q0" >> "$LOG"
  fi
  printf '%s %s %s %s\n' "$NOW" "$1" "${2:-?}" "$3" >> "$LOG"
}

# A setting from the environment, else the last NAME=value line for it in the project's budget file (never sourced).
setting() {
  local v="${!1:-}" f="${HARNESS_ENV_FILE:-$HOME/.local/state/${HARNESS_PROJECT:-harness}/agents-budget.env}"
  [ -z "$v" ] && [ -r "$f" ] && v=$(sed -n "s/^$1=//p" "$f" | tail -n 1 | tr -d "\"'")
  printf '%s' "$v"
}
# The daily line now as "<line %> <reset epoch> <points a day>", or nothing when none is set or a setting cannot be read.
day_line() {
  local pct at rd rt r="" k d t n=0
  pct=$(setting AGENT_DAY_LINE_PCT); [[ "$pct" =~ ^[0-9]+$ && "$pct" -gt 0 ]] || return 1
  at=$(setting AGENT_DAY_STARTS); at=${at:-07:00}; [[ "$at" =~ ^[0-9]{1,2}:[0-9]{2}$ ]] || return 1
  read -r rd rt <<<"$(setting AGENT_WEEK_RESET)"
  [[ "${rd:-}" =~ ^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)$ && "${rt:-}" =~ ^[0-9]{1,2}:[0-9]{2}$ ]] || return 1
  for k in 0 1 2 3 4 5 6 7; do
    d=$(date -d "@$((NOW - k * 86400))" +%F); t=$(date -d "$d $rt" +%s)
    if [ "$(LC_ALL=C date -d "$d" +%a)" = "$rd" ] && [ "$t" -le "$NOW" ]; then r=$t; break; fi
  done
  [ -n "$r" ] || return 1
  for k in 0 1 2 3 4 5 6 7; do
    d=$(date -d "@$((r + k * 86400))" +%F); t=$(date -d "$d $at" +%s)
    [ "$t" -ge "$r" ] && [ "$t" -le "$NOW" ] && n=$((n + 1))
  done
  [ "$n" -gt 7 ] && n=7
  printf '%s %s %s' "$((n * pct))" "$r" "$pct"
}
began() { if [ "$(date -d "@$1" +%F)" = "$TODAY" ]; then date -d "@$1" +%H:%M; else date -d "@$1" '+%a %H:%M'; fi; }

# The week's plan at an epoch (team/agents-budget.sh's "of N% planned"), or nothing.
plan_at() { AGENT_BUDGET_NOW=$1 bash "${AGENTS_BUDGET:-$_here/agents-budget.sh}" 2>/dev/null | sed -n 's/.* of \([0-9]*\)% planned.*/\1/p'; }

# With no day open: the stretch since the last `end` (in strength, the verification day), as what it has spent, so the
# team page keeps a counter (owner, 2026-11-01: "The day counter disappeared"), against its share when the plan can
# be read at both ends. Plain "no day open" with no end logged, no reading at either end, or a week reset since.
between() {
  local at verb rd now_used p0 p1 share=""
  read -r at verb rd _ < <(tail -n 1 "$LOG" 2>/dev/null)
  now_used=$(reading)
  if [ "${verb:-}" = end ] && [[ "$rd" =~ ^[0-9]+$ ]] && [ -n "$now_used" ] && [ "$now_used" -ge $((rd - RESET_DROP)) ]; then
    p0=$(plan_at "$at"); p1=$(plan_at "$NOW")
    if [ -n "$p0" ] && [ -n "$p1" ]; then share=" of the plan's $((p1 > p0 ? p1 - p0 : 0))%"; fi
    printf 'day  none: between days since %s: %s%%%s used (week %s%%, from %s%%)\n' \
      "$(began "$at")" "$((now_used > rd ? now_used - rd : 0))" "$share" "$now_used" "$rd"
  else
    echo "day  none: no day open"
  fi
}

need_project() {
  [ -n "${HARNESS_PROJECT:-}${AGENT_DAY_BUDGET:-}" ] && return 0
  echo "day  refused: set HARNESS_PROJECT so the day lands where the project's spawn and pause read it" >&2; exit 2
}

case "${1:-status}" in
  start)
    need_project
    [[ "${2:-}" =~ ^[0-9]+$ && "${2:-0}" -gt 0 && "${2:-0}" -le 100 ]] \
      || { echo "day  refused: the quota is whole points of the week, 1 to 100 (start 15)" >&2; exit 2; }
    now_used=$(reading)
    [ -n "$now_used" ] || { echo "day  refused: no week reading to count from (team/lib/week-usage.sh); nothing written" >&2; exit 2; }
    # an open day keeps its first reading, unless the week has reset since: that day is over
    if day=$(open_day) && read -r at start _old <<<"$day" && [ "$now_used" -ge $((start - RESET_DROP)) ]; then
      [ "$_old" = "$2" ] || note raise "$now_used" "$2"
    else at=$NOW; start=$now_used; note start "$now_used" "$2"; fi
    mkdir -p "$(dirname "$FILE")" && printf '%s %s %s\n' "$at" "$start" "$2" > "$FILE"
    printf 'day  started %s: %s%% of the week from %s%% (stops past %s%%)\n' \
      "$(began "$at")" "$2" "$start" "$((start + $2))"
    ;;
  status)
    day=$(open_day) || { between; exit 3; }
    read -r at start quota <<<"$day"
    now_used=$(reading)
    [ -n "$now_used" ] || { echo "day  cannot tell: no week reading (team/lib/week-usage.sh)"; exit 2; }
    if [ "$now_used" -lt $((start - RESET_DROP)) ]; then
      echo "day  none: the week has reset since the day started at $(began "$at") (week ${now_used}%)"; exit 3
    fi
    spent=$((now_used > start ? now_used - start : 0))
    kind=$(day_kind)
    # "<spent>% of the day's <quota>% used (week <now>%, from <start>% at <time>[, the week's line …])": the page and the
    # bar parse up to "from <start>%", and a verification day's line ends with its mark, so the line goes inside.
    line=""; line_note=""
    if read -r line l_reset l_pct <<<"$(day_line)" && [ -n "${line:-}" ]; then
      line_note=", the week's line ${line}%: ${l_pct}% a day since $(LC_ALL=C date -d "@$l_reset" '+%a %H:%M')"
    fi
    said=$(printf '%s%% of the day'"'"'s %s%% used (week %s%%, from %s%% at %s%s)' "$spent" "$quota" "$now_used" "$start" "$(began "$at")" "$line_note")
    if [ "$kind" = unknown ]; then
      echo "day  cannot tell: $said, but the kind of day in $(KIND_FILE) cannot be read, so this may be a verification day: ask the owner"; exit 2
    fi
    # THE TEAM ON ANOTHER LOGIN (owner, 2026-12-20, #618: "stay in development day until it's used up"). With
    # AGENT_DAY_LOGIN naming a login (team/claude-as.sh) the team's workers run on, they spend that login's week, not
    # this account's, so the day's share and the line below say nothing about them. While that login has a reading
    # under AGENT_DAY_LOGIN_STOP (default 99) from a session within AGENT_DAY_LOGIN_FRESH seconds (default 1800), the
    # day is on. Used up, or with no fresh reading (nobody on it: the switch has moved the team back, or its weeks are
    # over), this account's rules below decide as before, so the setting is safe to leave in place. A verification
    # or unknown day is never turned on by it. AGENT_DAY_LOGIN_READING ("<used %> <epoch>") pins that reading for the
    # self-test.
    if [ "$kind" = development ] || [ "$kind" = overtime ]; then dl=$(setting AGENT_DAY_LOGIN); else dl=; fi
    if [ -n "$dl" ]; then
      stop=$(setting AGENT_DAY_LOGIN_STOP); [[ "$stop" =~ ^[0-9]+$ && "$stop" -gt 0 && "$stop" -le 100 ]] || stop=99
      fresh=$(setting AGENT_DAY_LOGIN_FRESH); [[ "$fresh" =~ ^[0-9]+$ ]] || fresh=1800
      if [ -n "${AGENT_DAY_LOGIN_READING+set}" ]; then read -r lu lat <<<"$AGENT_DAY_LOGIN_READING"; else read -r lu lat <<<"$(week_used "$dl")"; fi
      if ! [[ "${lu:-}" =~ ^[0-9]+$ && "${lat:-}" =~ ^[0-9]+$ ]] || [ $((NOW - lat)) -gt "$fresh" ]; then
        said="$said; the login $dl has no fresh reading, so this account's day decides"
      elif [ "$lu" -ge "$stop" ]; then
        said="$said; the login $dl is used up (${lu}% of its week, stops at ${stop}%), so this account's day decides"
      else
        echo "day  on: $said; the team is on the login $dl, ${lu}% of its week used (stops at ${stop}%)"; exit 0
      fi
    fi
    if [ -n "$line" ] && [ "$now_used" -gt "$line" ]; then
      echo "day  over: $said: the week is past its line, $kind day: write your durable record and pause"; exit 1
    fi
    case "$kind" in
      verification) echo "day  on: $said$VERIFICATION_MARK"; exit 0 ;;
      overtime) echo "day  on: $said: overtime, to the line"; exit 0 ;;
    esac
    if [ "$spent" -gt "$quota" ]; then echo "day  over: $said: write your durable record and pause"; exit 1; fi
    echo "day  on: $said"
    ;;
  end) need_project; note end "$(reading)" 0; rm -f "$FILE"; echo "day  ended: agents-budget.sh's even pacing applies" ;;
  history)
    days="${2:-14}"; [[ "$days" =~ ^[0-9]+$ ]] || { echo "usage: agents-day-budget.sh history [days]" >&2; exit 2; }
    [ -s "$LOG" ] || { echo "day  no history yet ($LOG)"; exit 0; }
    printf '%-12s %-11s %-13s %4s   %s\n' "began" "stretch" "week" "used" "length"
    { cat "$LOG"; printf '%s now %s 0\n' "$NOW" "$(reading)"; } | while read -r at verb rd q; do
      printf '%s %s %s %s %s\n' "$at" "$verb" "${rd:-?}" "$q" "$(date -d "@$at" '+%a_%d_%H:%M')"; done |
    awk -v since=$((NOW - days * 86400)) -v drop="$RESET_DROP" '
      { at[NR] = $1; verb[NR] = $2; rd[NR] = $3; q[NR] = $4; when[NR] = $5 }
      END {
        for (i = 1; i < NR; i++) {
          if (verb[i] == "raise") continue
          j = i + 1; quota = q[i]
          while (verb[j] == "raise") { quota = q[j]; j++ }   # a raise is the same day, with its new quota
          if (at[j] < since) continue
          kind = verb[i] == "start" ? "day " quota "%" : "between"
          from = rd[i] == "?" ? "?" : rd[i] "%"; to = rd[j] == "?" ? "?" : rd[j] "%"
          reset = rd[i] != "?" && rd[j] != "?" && rd[j] + drop < rd[i]
          used = rd[i] == "?" || rd[j] == "?" || reset ? "?" : rd[j] - rd[i]
          m = int((at[j] - at[i]) / 60); gsub("_", " ", when[i])
          printf "%-12s %-11s %-4s → %-6s %4s   %dh%02dm%s%s\n", when[i], kind, from, to, used, int(m / 60), m % 60,
            verb[j] == "now" ? " open" : "", reset ? " (the week reset)" : ""
        }
      }'
    ;;
  *) echo "usage: agents-day-budget.sh [start <quota> | status | end | history [days] | --self-test]" >&2; exit 2 ;;
esac
