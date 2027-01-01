#!/bin/bash
set -euo pipefail
umask 077

football_root="$HOME/goal-hint-worker"
root="$HOME/goal-hint-slip-publisher"
private="$root/private"
revision_pattern='^[0-9a-f]{40}$'

fail() {
  printf 'Best Slips publisher: %s\n' "$1" >&2
  exit 78
}

mode=${1:-slot}
case "$mode" in
  slot|--once|--daily-window|--rolling-slot|--audit-window) [[ $# -le 1 ]] || exit 64 ;;
  --check) [[ $# -eq 1 || ( $# -eq 2 && $2 =~ $revision_pattern ) ]] || exit 64 ;;
  --recover-day)
    if [[ ! ${2:-} =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ||
          ( $# -ne 2 && ( $# -ne 4 || $3 != --apply-plan || ! $4 =~ ^[0-9a-f]{64}$ ) ) ]]; then
      exit 64
    fi
    ;;
  *) exit 64 ;;
esac

if [[ "$mode" != --check ]]; then
  read -r eat_day hour minute second < <(TZ=Africa/Kampala date '+%F %H %M %S')
  seconds_since_midnight=$((3600 * 10#$hour + 60 * 10#$minute + 10#$second))
fi

if [[ "$mode" == --audit-window ]]; then
  ((seconds_since_midnight >= 155 * 60)) || fail 'The ordinary publication audit runs after 02:35 Kampala.'
  exec python3 - "$private/publisher.log" "$eat_day" <<'PY'
import json
import os
import sys

path, day = sys.argv[1:]
outcome = "no-terminal-result"
evaluated = {"already-published", "no-eligible-fixtures", "no-eligible-prices", "no-eligible-slip", "fixture-conflict", "eligibility-recheck"}
band_outcomes = {}
try:
    with open(path, "rb") as log:
        start = max(0, os.fstat(log.fileno()).st_size - 256 * 1024)
        log.seek(start)
        snapshot = log.read(256 * 1024)
        if start:
            snapshot = snapshot.partition(b"\n")[2]
        for line in snapshot.splitlines():
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if not isinstance(event, dict):
                continue
            # Older standalone runs can contain future-day band previews. They
            # are not evidence that this day's publication window completed.
            if event.get("day") != day:
                continue
            bands = [band for band in event.get("bandResults", []) if isinstance(band, dict) and band.get("day") == day]
            if bands:
                for band in bands:
                    key = band.get("band")
                    if key and band_outcomes.get(key) != "published":
                        band_outcomes[key] = "published" if band.get("published", 0) > 0 else band.get("reason")
                continue
            reason = event.get("unavailableReason")
            if event.get("status") == "disabled":
                outcome = "disabled"
            elif reason in ("deadline", "cancelled", "activation-failed", "process-failed", "process-expired", "partial-coverage",
                            "search-limited", "no-verified-default", "append-unavailable", "plan-missing"):
                outcome = reason
            elif isinstance(event.get("stagedBandResults"), list) and event.get("status") in (
                "published", "already-published", "no-qualifying"
            ):
                outcome = event["status"]
except FileNotFoundError:
    pass
except OSError:
    outcome = "log-unavailable"

if band_outcomes and outcome == "no-terminal-result":
    if "published" in band_outcomes.values():
        outcome = "published"
    elif len(band_outcomes) == 5 and all(reason in evaluated for reason in band_outcomes.values()):
        outcome = "no-qualifying"
    else:
        outcome = "no-terminal-result"
print(json.dumps({"event": "best-slips-window-audit", "day": day, "outcome": outcome}))
sys.exit(0 if outcome in ("published", "already-published", "no-qualifying") else 1)
PY
fi

if [[ "$mode" == --rolling-slot ]]; then
  ((seconds_since_midnight >= 180 * 60 && seconds_since_midnight % 3600 < 1800)) || exit 0
elif [[ "$mode" != --check ]] && ((seconds_since_midnight >= 150 * 60)); then
  [[ "$mode" != --recover-day ]] || fail 'Same-day recovery closes at 02:30 Kampala.'
  exit 0
fi

if [[ "$mode" == --check && $# -eq 2 ]]; then
  football_revision=$2
  football_release="$football_root/releases/$football_revision-production"
else
  football_release=$(readlink -e -- "$football_root/current") || fail 'The football release selector is unavailable.'
  football_revision=${football_release##*/}
  football_revision=${football_revision%-production}
fi
if [[ ! $football_revision =~ $revision_pattern ||
      "$football_release" != "$football_root/releases/$football_revision-production" ||
      "$(readlink -e -- "$football_release")" != "$football_release" ||
      ! -f "$football_release/src/workers/live.ts" ]]; then
  fail 'The selected football worker package is unavailable.'
fi

pairs="$private/publisher-pairs"
[[ ! -L "$pairs" && -f "$pairs" && -O "$pairs" && "$(stat -c '%a' -- "$pairs")" == 600 ]] ||
  fail 'The private publisher-pairs file is unavailable or has unexpected permissions.'
declare -A publishers=()
while read -r football publisher extra || [[ -n $football$publisher$extra ]]; do
  [[ -z "$football" || "$football" == \#* ]] && continue
  if [[ ! $football =~ $revision_pattern || ! $publisher =~ $revision_pattern ||
        -n "$extra" || -n "${publishers[$football]:-}" ]]; then
    fail 'The private publisher-pairs file contains an invalid or duplicate pair.'
  fi
  publishers[$football]=$publisher
done < "$pairs"

publisher_revision=${publishers[$football_revision]:-}
[[ -n "$publisher_revision" ]] || fail "No reviewed publisher pair for football release $football_revision."
publisher_release="$root/releases/$publisher_revision/next-js"
if [[ "$(readlink -e -- "$publisher_release")" != "$publisher_release" ||
      ! -f "$publisher_release/src/workers/slips.ts" ]]; then
  fail 'The reviewed publisher worker package is unavailable.'
fi
if [[ "$mode" == --check ]]; then
  printf 'Best Slips release pair verified: football %s, publisher %s\n' "$football_revision" "$publisher_revision"
  exit 0
fi

node=/opt/node-v24.18.1-linux-x64/bin/node
profile="$private/publisher.env"
web_profile="$HOME/goal-hint/standalone/.env.production"
[[ -x "$node" && -f "$web_profile" && -f "$profile" && ! -L "$profile" &&
   -O "$profile" && "$(stat -c '%a' -- "$profile")" == 600 ]] ||
  fail 'The private publisher runtime or profiles are unavailable.'

batch=$(/usr/bin/awk -F= '/^[[:space:]]*(export[[:space:]]+)?GOAL_HINT_PRE_MATCH_BATCH_ENABLED[[:space:]]*=/ {
  gsub(/[[:space:]"\047]/, "", $2); value=$2
} END { print (value == "true" ? "true" : "false") }' "$web_profile" "$profile")
if [[ "$mode" == --daily-window && "$batch" == false ]]; then
  printf '{"event":"best-slips-window","day":"%s","status":"disabled","reason":"pre-match-batch-disabled"}\n' "$eat_day"
  exit 0
fi
compatible_web_profile=$(mktemp "$private/.publisher-web-profile.XXXXXXXX")
trap 'rm -f -- "$compatible_web_profile"' EXIT
# The stored publisher does not consume the site's payment or ShuleKeeper settings.
sed -E '
  /^[[:space:]]*(export[[:space:]]+)?GOAL_HINT_SHULEKEEPER_(ENABLED|API_KEY|WEBHOOK_SECRET|WEBHOOK_URL)[[:space:]]*=/d
  /^[[:space:]]*(export[[:space:]]+)?GOAL_HINT_FLUTTERWAVE_ACCOUNT_ID[[:space:]]*=/d
' \
  "$web_profile" > "$compatible_web_profile"
chmod 600 "$compatible_web_profile"

cd -- "$publisher_release"
export NODE_ENV=production GOAL_HINT_PRE_MATCH_BATCH_ENABLED="$batch"
worker=("$node" --conditions=react-server "--env-file=$compatible_web_profile" "--env-file=$profile"
        src/workers/slips.ts --stored)

if [[ "$mode" == --rolling-slot ]]; then
  if /usr/bin/flock -n -E 75 "$private/publisher.lock" /usr/bin/timeout \
    --signal=TERM --kill-after=15s "$((1800 - seconds_since_midnight % 3600))s" "${worker[@]}" --rolling-slot --once; then
    exit 0
  else
    status=$?
    [[ $status == 75 || $status == 124 ]] && exit 0
    exit "$status"
  fi
fi

if [[ "$mode" == --recover-day ]]; then
  /usr/bin/flock -w 120 -E 75 "$private/publisher.lock" /usr/bin/timeout \
    --signal=TERM --kill-after=15s 420s "${worker[@]}" "$@" || exit $?
  exit 0
fi
if [[ "$batch" == false || "$mode" == --once ]]; then
  /usr/bin/flock -w 120 -E 75 "$private/publisher.lock" /usr/bin/timeout \
    --signal=TERM --kill-after=15s 1830s "${worker[@]}" --once || exit $?
  exit 0
fi

# Give the worker time to record its cutoff result before this supervisor exits.
if /usr/bin/flock -n -E 75 "$private/publisher.lock" /usr/bin/timeout \
  --signal=TERM --kill-after=15s "$((155 * 60 - seconds_since_midnight))s" "${worker[@]}"; then
  fail 'The ordinary publication supervisor exited before its timeout.'
else
  status=$?
  if [[ $status == 75 || $status == 124 ]]; then
    exit 0
  fi
  printf 'Best Slips publisher: ordinary publication supervisor exited with status %s.\n' "$status" >&2
  exit "$status"
fi
