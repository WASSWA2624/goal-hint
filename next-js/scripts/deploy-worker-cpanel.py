"""Deploy the rolling football-history retention worker to the GoalHint VPS."""

import argparse
from datetime import datetime, timezone
import hashlib
from pathlib import Path
import shlex
import subprocess
import tempfile
import zipfile

from lib.runtime import CommandError, ROOT, main_guard


HOST = "ghprod@104.207.86.22"
PORT = 21098
NODE = "/opt/node-v24.18.1-linux-x64/bin/node"
WORKER_ROOT = "/home/ghprod/goal-hint-worker"
RETENTION_FILES = (
    "src/server/football/history-retention.ts",
    "src/workers/football-history-retention.ts",
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--identity-file", type=Path, default=Path.home() / ".ssh/hypernova-ghprod")
    parser.add_argument("--known-hosts", type=Path, default=Path.home() / ".ssh/goalhint_hypernova_known_hosts")
    parser.add_argument("--apply", action="store_true", help="deploy, run the initial cleanup, and install retention schedules")
    options = parser.parse_args()
    if not options.apply:
        parser.error("--apply is required to deploy or run production cleanup")
    for path in (options.identity_file, options.known_hosts):
        if not path.is_file():
            raise CommandError(f"Required pinned SSH file is unavailable: {path}")

    sources = {name: ROOT / name for name in RETENTION_FILES}
    for name, path in sources.items():
        if not path.is_file():
            raise CommandError(f"Required retention source is unavailable: {name}")
    digest = hashlib.sha256()
    for name, path in sources.items():
        digest.update(name.encode("utf-8"))
        digest.update(path.read_bytes())
    release_id = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S") + "-" + digest.hexdigest()[:12]

    ssh_args = [
        "ssh", "-F", "none", "-T", "-p", str(PORT), "-i", str(options.identity_file),
        "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=yes",
        "-o", "ConnectTimeout=20", "-o", f'UserKnownHostsFile="{options.known_hosts.as_posix()}"',
    ]

    def remote(script, timeout=600):
        result = subprocess.run(
            [*ssh_args, "--", HOST, "bash -s"],
            input=script.replace("\r\n", "\n").encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout,
        )
        output = result.stdout.decode("utf-8", "replace")
        if output:
            print(output, end="", flush=True)
        if result.returncode:
            error = result.stderr.decode("utf-8", "replace")
            if error:
                print(error, end="", flush=True)
            raise CommandError("GoalHint worker deployment failed; inspect the target retention log before retrying.")

    remote(f'''set -euo pipefail
umask 077
test "$(id -un)" = ghprod
root={shlex.quote(WORKER_ROOT)}
profile="$root/private/worker.env"
node={shlex.quote(NODE)}
current=$(readlink -e "$root/current")
case "$current" in "$root"/releases/*) ;; *) exit 1 ;; esac
test "$(stat -c '%U:%a' "$profile")" = ghprod:600
test -x "$node"
mkdir -p "$root/incoming" "$root/retention/releases" "$root/logs"
chmod 700 "$root" "$root/incoming" "$root/retention" "$root/retention/releases" "$root/logs"
printf 'WORKER_RELEASE=%s\\n' "$current"
''')

    with tempfile.TemporaryDirectory(prefix="goalhint-retention-") as directory:
        archive = Path(directory) / "retention.zip"
        with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
            for name, path in sources.items():
                bundle.write(path, name)
        scp_args = [
            "scp", "-F", "none", "-P", str(PORT), "-i", str(options.identity_file),
            "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=yes",
            "-o", "ConnectTimeout=20", "-o", f'UserKnownHostsFile="{options.known_hosts.as_posix()}"',
            str(archive), f"{HOST}:{WORKER_ROOT}/incoming/retention-{release_id}.zip",
        ]
        uploaded = subprocess.run(scp_args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
        if uploaded.returncode:
            raise CommandError("Retention bundle upload failed; no active release or schedule was changed.")

    release = f"{WORKER_ROOT}/retention/releases/{release_id}"
    remote(f'''set -euo pipefail
umask 077
root={shlex.quote(WORKER_ROOT)}
profile="$root/private/worker.env"
node={shlex.quote(NODE)}
current=$(readlink -e "$root/current")
stage={shlex.quote(release)}
mkdir "$stage"
cp -a "$current/src" "$stage/src"
unzip -q "$root/incoming/retention-{release_id}.zip" -d "$stage"
rm -f "$root/incoming/retention-{release_id}.zip"
ln -s "$current/node_modules" "$stage/node_modules"
ln -s "$current/package.json" "$stage/package.json"
ln -s "$current/.goal-hint" "$stage/.goal-hint"
mkdir -p "$root/logs"
cd "$stage"
"$node" --conditions=react-server --env-file="$profile" --input-type=module <<'JS'
import {{ disconnectDatabase, getDatabase }} from "./src/server/database/client.ts";
let database;
try {{
  if (process.env.GOAL_HINT_HISTORY_IMPORT_ENABLED !== "false") {{
    throw new Error("Historical football import switches must remain disabled.");
  }}
  database = getDatabase();
  const [target] = await database.query(client => client.$queryRaw`
    SELECT DATABASE() AS schemaName, CURRENT_USER() AS account, UTC_TIMESTAMP(3) AS at`);
  if (target?.schemaName !== "ghprod_prod" || !String(target.account).startsWith("ghprod_live@")) {{
    throw new Error("Unexpected production database target.");
  }}
  console.log(JSON.stringify({{ event: "retention-preflight", schema: target.schemaName, account: target.account, imports: false }}));
}} finally {{
  await disconnectDatabase();
}}
JS
/usr/bin/flock -n "$root/retention/worker.lock" /usr/bin/timeout --signal=TERM --kill-after=30s 6h \\
  "$node" --conditions=react-server --env-file="$profile" src/workers/football-history-retention.ts \\
  >> "$root/logs/retention.log" 2>&1 || {{
    tail -n 40 "$root/logs/retention.log" || true
    exit 1
  }}
tail -n 40 "$root/logs/retention.log"
ln -s "$stage" "$root/retention/current.next"
mv -Tf "$root/retention/current.next" "$root/retention/current"
python3 - "$root" "$node" <<'PY'
from pathlib import Path
import shlex
import subprocess
import sys

root = Path(sys.argv[1])
node = sys.argv[2]
result = subprocess.run(["crontab", "-l"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
if result.returncode and "no crontab" not in result.stderr.lower():
    raise SystemExit("Could not read the existing production crontab.")
lines = [
    line for line in result.stdout.splitlines()
    if "# goalhint-history-retention" not in line and "# goalhint-expired-fixture-retention" not in line
]
current = root / "retention/current"
profile = root / "private/worker.env"
lock = root / "retention/worker.lock"
log = root / "logs/retention.log"
enter = "cd " + shlex.quote(str(current)) + " && "
lock_path = shlex.quote(str(lock))
worker = (
    shlex.quote(node) + " --conditions=react-server --env-file=" + shlex.quote(str(profile)) +
    " src/workers/football-history-retention.ts >> " + shlex.quote(str(log)) +
    " 2>&1 # goalhint-history-retention"
)
lines.append(
    "0 21 * * * " + enter + "/usr/bin/flock -w 300 " + lock_path +
    " /usr/bin/timeout --signal=TERM --kill-after=30s 6h " + worker
)
lines.append(
    "* * * * * " + enter + "/usr/bin/flock -n " + lock_path +
    " /usr/bin/timeout --signal=TERM --kill-after=30s 4m " +
    shlex.quote(node) + " --conditions=react-server --env-file=" + shlex.quote(str(profile)) +
    " src/workers/football-history-retention.ts --fixtures-only >> " + shlex.quote(str(log)) +
    " 2>&1 # goalhint-expired-fixture-retention"
)
subprocess.run(["crontab", "-"], input="\\n".join(lines) + "\\n", text=True, check=True)
print("DAILY_RETENTION=00:00 Africa/Kampala (21:00 UTC)")
print("FIXTURE_RETENTION=every minute (fixture-only; shared non-overlap lock)")
PY
printf 'RETENTION_RELEASE=%s\\n' "$stage"
''', timeout=21_600)


if __name__ == "__main__":
    main_guard(main)
