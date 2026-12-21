"""Qualify or pin an already staged production worker package for read-only retention inspection."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

from lib.runtime import CommandError, ROOT, main_guard

HOST = "ghprod@104.207.86.22"
PORT = 21098
NODE = "/opt/node-v24.18.1-linux-x64/bin/node"
WORKER_ROOT = "/home/ghprod/goal-hint-worker"
ENTRY = "src/workers/football-history-retention.ts"
REQUIRED = (
    ENTRY, "src/server/football/retention-inspection.ts", "src/server/football/history-retention.ts",
    "src/server/config/runtime-policy.ts", "src/server/database/client.ts", "src/server/database/inspection.ts",
    "prisma/schema.prisma", "package-lock.json", "package.json",
)


def inspection_script(commit, action, schedule):
    if not re.fullmatch("[a-f0-9]{40}", commit) or action not in {"install-preview", "preflight", "preview"}:
        raise CommandError("Choose an exact staged worker commit and an inspection action.")
    if schedule not in {"minute", "daily"}:
        raise CommandError("Unknown inspection schedule.")
    # Never run a legacy entry point, including for a preflight. Compare the reviewed
    # launcher, policy and contract before invoking Node. The package is never overlaid.
    checks = []
    for name in REQUIRED:
        digest = hashlib.sha256((ROOT / name).read_bytes().replace(b"\r\n", b"\n")).hexdigest()
        checks.append(f"test \"$(sed 's/\\r$//' {name} | sha256sum | cut -d' ' -f1)\" = {digest}")
    mode = "preview" if action == "preview" else "preflight"
    return f"""set -euo pipefail
umask 077
test "$(id -un)" = ghprod
root={WORKER_ROOT}
release="$root/releases/{commit}-production"
profile="$root/private/worker.env"
pins="$root/retention/previews"
pin="$pins/{commit}.sha256"
test "$(readlink -e "$release")" = "$release"
test "$(readlink -e "$root/retention")" = "$root/retention"
test ! -L "$pins" && test ! -L "$pin" || exit 1
test "$(stat -c '%U:%a' "$profile")" = ghprod:600
exec 8< /home/ghprod/goal-hint-private/.release.lock
/usr/bin/flock -n 8 || exit 75
exec 9< "$root/retention/worker.lock"
/usr/bin/flock -n 9 || exit 75
cd "$release"
test -f src/server/generated/prisma/client.ts
test -f node_modules/.package-lock.json
test -f .goal-hint/owner-approvals.json
test -z "$(find src prisma -type l -print -quit)"
test ! -L node_modules
{chr(10).join(checks)}
fingerprint() {{
  {{ find src prisma -type f -print0
     printf '%s\\0' package.json package-lock.json node_modules/.package-lock.json
  }} | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1
}}
before=$(fingerprint)
if test "{action}" = preview || test -e "$pin"; then
  test "$(cat "$pin")" = "$before"
fi
/usr/bin/timeout --signal=TERM --kill-after=5s 30s {NODE} --conditions=react-server --env-file="$profile" {ENTRY} --{mode} production {schedule}
if test "{action}" = install-preview; then
  test "$(fingerprint)" = "$before"
  mkdir -p "$pins"
  if ! test -e "$pin"; then
    ( set -C; printf '%s\\n' "$before" > "$pin" )
  fi
fi
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--identity-file", type=Path, default=Path.home() / ".ssh/hypernova-ghprod")
    parser.add_argument("--known-hosts", type=Path, default=Path.home() / ".ssh/goalhint_hypernova_known_hosts")
    parser.add_argument("--release", required=True, help="Full commit of the complete, prebuilt football release.")
    parser.add_argument("--schedule", required=True, choices=("minute", "daily"))
    actions = parser.add_mutually_exclusive_group(required=True)
    for name in ("preflight", "install-preview", "preview"):
        actions.add_argument("--" + name, action="store_const", dest="action", const=name)
    options = parser.parse_args()
    script = inspection_script(options.release, options.action, options.schedule)
    for path in (options.identity_file, options.known_hosts):
        if not path.is_file():
            raise CommandError("Required pinned SSH identity or host record is unavailable.")
    result = subprocess.run([
        "ssh", "-F", "none", "-T", "-p", str(PORT), "-i", str(options.identity_file),
        "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=yes",
        "-o", "ConnectTimeout=20", "-o", f'UserKnownHostsFile="{options.known_hosts.as_posix()}"',
        "--", HOST, "bash -s",
    ], input=script.encode("utf-8"), capture_output=True, timeout=120)
    if result.returncode == 75:
        raise CommandError("Release or retention lock busy. Inspection skipped.")
    if result.returncode:
        raise CommandError("Retention qualification failed. Check the package, profile and inspection permissions.")
    report = json.loads(result.stdout)
    if report.get("event") != "retention-inspection" or report.get("writesEnabled") is not False or (
        report.get("release") != options.release + "-production" or report.get("schedule") != options.schedule
        or report.get("mode") != ("preview" if options.action == "preview" else "preflight")
    ):
        raise CommandError("Unexpected retention inspection response.")
    print(json.dumps(report))


if __name__ == "__main__":
    main_guard(main)
