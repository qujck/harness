#!/usr/bin/env bash
# Tests where team/work-queue.py keeps the queue: the environment, else the settings files the page reads.
#   bash team/work-queue.test.sh
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
fails=0
ok() { printf 'ok    %s\n' "$1"; }
no() { printf 'FAIL  %s\n' "$1"; fails=$((fails + 1)); }
check() { if eval "$2"; then ok "$1"; else no "$1"; fi; }

mkdir -p "$T/p/team" "$T/home"
cp "$HERE/work-queue.py" "$T/p/team/"
n=0
wq() { n=$((n + 1)); env -u AGENT_WORK_QUEUE -u HARNESS_ENV_FILE -u HARNESS_PROJECT -u HARNESS_ROOT HOME="$T/home" AGENT_NAME=t "$@" python3 "$T/p/team/work-queue.py" add "X-$n" "a title" >/dev/null 2>&1 || no "work-queue.py ran"; }

wq; check "with no setting anywhere, the default in the project's state directory" '[ -f "$T/home/.local/state/p/work-queue.json" ]'
printf 'AGENT_WORK_QUEUE=%s\n' "$T/from-env-file.json" > "$T/p/harness.env"
wq; check "set only in harness.env, it lands there, as the page reads it" '[ -f "$T/from-env-file.json" ]'
printf 'AGENT_WORK_QUEUE=%s\n' "$T/from-extra.json" > "$T/extra.env"
wq HARNESS_ENV_FILE="$T/extra.env"; check "HARNESS_ENV_FILE wins over harness.env" '[ -f "$T/from-extra.json" ]'
wq AGENT_WORK_QUEUE="$T/from-shell.json"; check "the environment wins over both" '[ -f "$T/from-shell.json" ]'
printf 'HARNESS_PROJECT=named\n' > "$T/p/harness.env"
wq; check "the project's name in harness.env names the state directory" '[ -f "$T/home/.local/state/named/work-queue.json" ]'

# start, reopen, unwho and stop: the scripts' moves
Q="$T/s.json"
w() { env -u HARNESS_ENV_FILE HOME="$T/home" AGENT_NAME=t AGENT_WORK_QUEUE="$Q" python3 "$T/p/team/work-queue.py" "$@" 2>&1; }
j() { python3 -c "import json,sys; q=json.load(open('$Q')); print($1)"; }
w add A-1 "first" --next >/dev/null
out="$(w start A-1 --who Ada)"
check "start moves an id from Next to Now with who" '[ "$out" = "A-1: moved from Next to Now, Ada'"'"'s" ] && [ "$(j "[(i[\"key\"], i[\"who\"]) for i in q[\"now\"]]")" = "[('"'"'A-1'"'"', '"'"'Ada'"'"')]" ]'
check "  and stamps when it went there" '[ "$(j "isinstance(q[\"now\"][0].get(\"since\"), int)")" = True ]'
out="$(w start B-2 --who Bo --title "second")"
check "start adds an id not queued" '[ "$out" = "B-2: added to Now, Bo'"'"'s" ]'
out="$(w start B-2)"; check "start needs --who" '[[ "$out" == *"start needs --who"* ]]'
w done A-1 --fix "the fix" >/dev/null
out="$(w reopen A-1)"
check "reopen puts an id only in Done back in Now" '[ "$out" = "A-1: back in Now (its Done entry kept)" ]'
check "  keeping who and its Done entry" '[ "$(j "([i[\"who\"] for i in q[\"now\"] if i[\"key\"]==\"A-1\"], [i[\"fix\"] for i in q[\"done\"] if i[\"key\"]==\"A-1\"])")" = "(['"'"'Ada'"'"'], ['"'"'the fix'"'"'])" ]'
out="$(w reopen A-1)"; check "reopen leaves an id already in Now alone" '[ -z "$out" ]'
out="$(w reopen B-2)"; check "  and one never done" '[ -z "$out" ]'
w done A-1 >/dev/null
check "done again the same day replaces that day's entry, keeping its fix line" '[ "$(j "[i.get(\"fix\") for i in q[\"done\"] if i[\"key\"]==\"A-1\"]")" = "['"'"'the fix'"'"']" ]'
out="$(w unwho Bo)"
check "unwho takes a name off what it holds in Now" '[ "$out" = "Bo taken off B-2 in Now" ] && [ "$(j "q[\"now\"][0][\"who\"]")" = "" ]'
out="$(w unwho Bo)"; check "  and says nothing when it holds nothing" '[ -z "$out" ]'
w start C-3 --who Cy >/dev/null
out="$(w stop C-3 --who Di)"; check "stop --who leaves one another holds in Now" '[ -z "$out" ] && [ "$(j "[i[\"key\"] for i in q[\"now\"]]")" = "['"'"'B-2'"'"', '"'"'C-3'"'"']" ]'
out="$(w stop C-3 --who Cy)"; check "  and takes one its holder let go out of Now" '[ "$out" = "C-3: out of Now" ] && [ "$(j "[i[\"key\"] for i in q[\"now\"]]")" = "['"'"'B-2'"'"']" ]'
out="$(w stop B-2)"; check "stop with no --who takes it out, whoever holds it" '[ "$out" = "B-2: out of Now" ]'
out="$(w stop B-2)"; check "  and says nothing when it is not there" '[ -z "$out" ]'

[ "$fails" -eq 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
