#!/bin/bash
set -euo pipefail

launcher="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../scripts" && pwd)/run-stored-publisher.sh"
temp_parent="$(cd -- "${TMPDIR:-/tmp}" && pwd -P)"
fixture="$(mktemp -d -- "$temp_parent/goalhint-publisher-test.XXXXXXXX")"
[[ "$fixture" == "$temp_parent"/goalhint-publisher-test.* ]]
trap 'rm -rf -- "$fixture"' EXIT

export HOME="$fixture"
football_root="$HOME/goal-hint-worker"
publisher_root="$HOME/goal-hint-slip-publisher"
football=1111111111111111111111111111111111111111
candidate=2222222222222222222222222222222222222222
publisher=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
candidate_publisher=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
pairs="$publisher_root/private/publisher-pairs"

mkdir -p "$fixture/bin" "$publisher_root/private"
for revision in "$football" "$candidate"; do
  source="$football_root/releases/$revision-production/src/workers"
  mkdir -p "$source"
  touch "$source/live.ts"
done
for revision in "$publisher" "$candidate_publisher"; do
  source="$publisher_root/releases/$revision/next-js/src/workers"
  mkdir -p "$source"
  touch "$source/slips.ts"
done
MSYS=winsymlinks:nativestrict ln -s "$football_root/releases/$football-production" "$football_root/current"
chmod 700 "$publisher_root/private"
touch "$pairs"
chmod 600 "$pairs"

# Git Bash emulates ownership but cannot represent the Linux file mode on NTFS.
if [[ "$OSTYPE" == msys || "$OSTYPE" == cygwin ]]; then
  cat > "$fixture/bin/stat" <<'STUB'
#!/bin/bash
printf '600\n'
STUB
  cat > "$fixture/bin/python3" <<'STUB'
#!/bin/bash
exec python "$@"
STUB
  chmod +x "$fixture/bin/stat" "$fixture/bin/python3"
fi
# Simulate the deadline or midnight without ever starting a real Node process.
cat > "$fixture/bin/date" <<'STUB'
#!/bin/bash
printf '2026-12-07 %s\n' "${TEST_HMS:-02 30 00}"
STUB
chmod +x "$fixture/bin/date"
export PATH="$fixture/bin:$PATH"

expect() {
  local expected_status=$1 expected_message=$2 output status=0
  shift 2
  output=$(bash "$launcher" "$@" 2>&1) || status=$?
  if [[ $status != "$expected_status" || "$output" != *"$expected_message"* ]]; then
    printf 'Unexpected launcher outcome for %s: %s (%s)\n' "$*" "$output" "$status" >&2
    exit 1
  fi
}

printf '%s %s\n' "$football" "$publisher" > "$pairs"
expect 0 "football $football, publisher $publisher" --check
expect 78 "No reviewed publisher pair for football release $candidate" --check "$candidate"
expect 0 "" slot
TEST_HMS="00 00 00" expect 78 "private publisher runtime or profiles are unavailable" slot
TEST_HMS="02 59 59" expect 0 "" --rolling-slot
TEST_HMS="03 00 00" expect 78 "private publisher runtime or profiles are unavailable" --rolling-slot
TEST_HMS="03 30 00" expect 0 "" --rolling-slot
expect 78 "Same-day recovery closes" --recover-day 2026-12-07
TEST_HMS="02 29 59" expect 78 "private publisher runtime or profiles are unavailable" --recover-day 2026-12-07
expect 64 "" --recover-day 2026-12-07 --apply-plan invalid

printf '%s %s\n' "$candidate" "$candidate_publisher" >> "$pairs"
expect 0 "football $candidate, publisher $candidate_publisher" --check "$candidate"
printf '%s %s\n' "$candidate" "$candidate_publisher" >> "$pairs"
expect 78 "invalid or duplicate pair" --check

printf '%s %s\n' "$candidate" "$candidate_publisher" > "$pairs"
TEST_HMS="01 45 00" expect 78 "No reviewed publisher pair for football release $football" slot
TEST_HMS="01 45 00" expect 78 "No reviewed publisher pair for football release $football" --daily-window
TEST_HMS="01 45 00" expect 78 "No reviewed publisher pair for football release $football" --recover-day 2026-12-07

printf '%s %s\n' "$football" "$candidate" > "$pairs"
expect 78 "reviewed publisher worker package is unavailable" --check

expect 78 "audit runs after 02:35 Kampala" --audit-window
TEST_HMS="02 36 00" expect 1 '"outcome": "no-terminal-result"' --audit-window
cat > "$publisher_root/private/publisher.log" <<'LOG'
{"day":"2026-12-06","status":"published","stagedBandResults":[]}
{"day":"2026-12-07","status":"no-qualifying","recovered":true}
{"day":"2026-12-07","status":"unavailable","unavailableReason":"process-incomplete"}
LOG
TEST_HMS="02 36 00" expect 1 '"outcome": "no-terminal-result"' --audit-window
printf '%s\n' '{"day":"2026-12-07","status":"unavailable","unavailableReason":"deadline"}' >> "$publisher_root/private/publisher.log"
TEST_HMS="02 36 00" expect 1 '"outcome": "deadline"' --audit-window
for reason in process-expired process-failed partial-coverage search-limited cancelled; do
  printf '{"day":"2026-12-07","status":"unavailable","unavailableReason":"%s"}\n' "$reason" >> "$publisher_root/private/publisher.log"
  TEST_HMS="02 36 00" expect 1 "$reason" --audit-window
done
printf '%s\n' '{"day":"2026-12-07","status":"no-qualifying","stagedBandResults":[]}' >> "$publisher_root/private/publisher.log"
TEST_HMS="02 36 00" expect 0 '"outcome": "no-qualifying"' --audit-window

printf '%s\n' '{"day":"2026-12-06","bandResults":[{"day":"2026-12-06","band":"5-10","published":0,"reason":"odds-refresh-unavailable"}]}' > "$publisher_root/private/publisher.log"
TEST_HMS="02 36 00" expect 1 '"outcome": "no-terminal-result"' --audit-window
printf '%s\n' '{"day":"2026-12-06","bandResults":[{"day":"2026-12-06","band":"5-10","published":1,"reason":"published"}]}' >> "$publisher_root/private/publisher.log"
TEST_HMS="02 36 00" expect 1 '"outcome": "no-terminal-result"' --audit-window
printf '%s\n' '{"day":"2026-12-07","bandResults":[{"day":"2026-12-07","band":"5-10","published":1,"reason":"published"}]}' >> "$publisher_root/private/publisher.log"
TEST_HMS="02 36 00" expect 0 '"day": "2026-12-07", "outcome": "published"' --audit-window

cat > "$publisher_root/private/publisher.log" <<'LOG'
{"day":"2026-12-06","status":"no-qualifying","bandResults":[{"day":"2026-12-07","band":"1.5-5","reason":"no-eligible-slip"},{"day":"2026-12-07","band":"5-10","reason":"no-eligible-slip"},{"day":"2026-12-07","band":"10-20","reason":"no-eligible-slip"},{"day":"2026-12-07","band":"20-50","reason":"no-eligible-slip"},{"day":"2026-12-07","band":"50-100","reason":"no-eligible-slip"}]}
{"day":"2026-12-07","status":"unavailable","unavailableReason":"deadline"}
LOG
TEST_HMS="02 36 00" expect 1 '"outcome": "deadline"' --audit-window
printf '%s\n' '{"day":"2026-12-07","bandResults":[{"day":"2026-12-07","band":"5-10","published":0,"reason":"no-eligible-slip"}]}' >> "$publisher_root/private/publisher.log"
TEST_HMS="02 36 00" expect 1 '"outcome": "deadline"' --audit-window
printf '%s\n' '{"day":"2026-12-07","status":"published","stagedBandResults":[]}' >> "$publisher_root/private/publisher.log"
TEST_HMS="02 36 00" expect 0 '"outcome": "published"' --audit-window

printf 'Hosted publisher launcher checks passed.\n'
