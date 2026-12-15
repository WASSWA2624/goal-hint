"""Deploy the cPanel bundle to the GoalHint production VPS over pinned key-only SSH.

Usage:
  python scripts/deploy-cpanel.py [--build] [--zip PATH]   upload, activate, restart, verify
  python scripts/deploy-cpanel.py --status                  deployed build, app state, log tail
  python scripts/deploy-cpanel.py --logs [N]                last N lines of the app log
  python scripts/deploy-cpanel.py --rollback                reactivate the previously active release
  python scripts/deploy-cpanel.py --restart                 reapply private files, then restart
  python scripts/deploy-cpanel.py --config-pull             server settings -> ../deploy/.private/nextjs/.env.production.local
                                                            and ../deploy/.private/nextjs/.goal-hint/owner-approvals.json
  python scripts/deploy-cpanel.py --config-push             check those files, upload them, restart
  python scripts/deploy-cpanel.py --check-database-config  validate local private production database settings
  python scripts/deploy-cpanel.py --repair                  restore the domain's .htaccess routing, restart

Each release is extracted to ~/goal-hint-releases/<stamp>/ and activated by
repointing the ~/goal-hint/standalone symlink, so rollback is a single swap.
Private files live once in ~/goal-hint-private/ (.env.production.local and
.goal-hint/) and are copied into every release. --config-pull/--config-push edit
them through git-ignored local copies; the files never pass through command lines.
Authentication uses only the SSH key: password prompts are disabled.
The host, account and port are fixed to GoalHint production. Override only the
identity file, application root, or domain when explicitly required.
"""
from __future__ import annotations

import argparse
import base64
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import socket
import subprocess
import sys
import tempfile
import zipfile

from lib.runtime import CommandError, ROOT, main_guard
from lib.deployment import PRIVATE_ROOT, web_archive
from lib.app_downloads import prepare_app_downloads

HOST = "server2.goalhint.com"
PORT = "21098"
USER = "ghprod"
KEY = Path(os.environ.get("CPANEL_SSH_KEY", Path.home() / ".ssh" / "hypernova-ghprod"))
KNOWN_HOSTS = Path.home() / ".ssh" / "goalhint_hypernova_known_hosts"
APP_ROOT = os.environ.get("CPANEL_APP_ROOT", "goal-hint")
DOMAIN = os.environ.get("CPANEL_DOMAIN", "goalhint.com")
ZIP = web_archive()
# Git-ignored local copies of ~/<app>-private (.gitignore: .env*, .goal-hint/).
LOCAL_CONFIG = {".env.production.local": PRIVATE_ROOT / ".env.production.local",
                ".goal-hint/owner-approvals.json": PRIVATE_ROOT / ".goal-hint/owner-approvals.json"}
KEEP_RELEASES = 3
# Created once with the app; later deploys never touch cPanel environment variables.
# Database settings belong in ~/goal-hint-private/.env.production.local: cPanel writes
# these into the domain's .htaccess, and they would override the private file.
INITIAL_ENV = {"GOAL_HINT_DEPLOYMENT_ENVIRONMENT": "production"}
# Existing shared-host files can still contain settings that new profiles omit.
LEGACY_CONFIG_KEYS = {
    "GOAL_HINT_ADS_ENABLED", "GOAL_HINT_DARK_MODE_ENABLED", "GOAL_HINT_EXACT_SCORES_ENABLED", "GOAL_HINT_LOCALES",
    "GOAL_HINT_PROBABILITY_SUM_TOLERANCE", "GOAL_HINT_CONSISTENCY_TOLERANCE", "GOAL_HINT_AI_PROMOTION_REF",
    "GOAL_HINT_ANALYTICS_ADMIN_USERNAME", "GOAL_HINT_ANALYTICS_ADMIN_PASSWORD_HASH",
}

SSH_OPTIONS = ["-F", "none", "-i", str(KEY), "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "PasswordAuthentication=no",
               "-o", "KbdInteractiveAuthentication=no", "-o", "ConnectTimeout=20", "-o", "StrictHostKeyChecking=yes",
               "-o", f"UserKnownHostsFile={KNOWN_HOSTS}", "-o", "LogLevel=ERROR"]

# Runs on the server as `bash -s -- <command> <args>`. Release paths are all under $HOME.
REMOTE = r"""
set -euo pipefail
command="$1"; app_root="$2"; app="$HOME/$app_root"
releases="$HOME/$app_root-releases"; private="$HOME/$app_root-private"
selector() { cloudlinux-selector "$@" --json --interpreter nodejs; }
app_exists() { selector get | python3 -c 'import json,sys; d=json.load(sys.stdin); print(any(sys.argv[1] in (u.get("applications") or {}) for v in d.get("available_versions",{}).values() for u in (v.get("users") or {}).values()))' "$app_root" | grep -q True; }
current() { readlink "$app/standalone" 2>/dev/null | sed -E 's#^.*/([^/]+)/goal-hint/standalone$#\1#'; }
complete() { [ -f "$releases/$1/goal-hint/app.js" ] && [ -f "$releases/$1/goal-hint/package.json" ] && [ -f "$releases/$1/goal-hint/standalone/server.js" ]; }

sync_private() {  # Mirror ~/<app>-private into a release. A file missing there leaves the release
  local dir="$1" name  # (a withdrawn approval must take effect) but is moved aside, never deleted.
  for name in .env.production.local .goal-hint; do
    if [ -e "$private/$name" ]; then
      rm -rf "${dir:?}/$name"; cp -a "$private/$name" "$dir/$name"; chmod -R go-rwx "$dir/$name"
    elif [ -e "$dir/$name" ]; then
      mv "$dir/$name" "$private/$name.removed-$(date +%Y%m%d%H%M%S)"
      echo "Moved $name out of the release into $private, because $private has no $name." >&2
    fi
  done
}

restart() {
  if [ -L "$app/standalone" ]; then sync_private "$(readlink -f "$app/standalone")"
  elif [ -e "$app/standalone" ]; then echo "$app/standalone is not a release link; deploy once with this script first." >&2; exit 3; fi
  if app_exists; then selector restart --app-root "$app_root" >/dev/null; else mkdir -p "$app/tmp"; touch "$app/tmp/restart.txt"; fi
}

badge_runtime() {
  local target="$1" codec
  local -a convert
  codec="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("badgeCodec") or "")' "$target/BUILD_INFO.json")"
  [ -n "$codec" ] || return 0  # Earlier releases have no cached badges.
  if [ "$codec" = system-webp ] && [ -x /usr/bin/gm ]; then
    convert=(/usr/bin/gm convert -limit threads 1)
  elif { [ "$codec" = system-webp ] || [ "$codec" = imagemagick ]; } && [ -x /usr/bin/convert ]; then
    convert=(/usr/bin/convert -limit time 3)
  else
    echo "Badge codec is unavailable." >&2; return 3
  fi
  printf 'P3\n1 1\n255\n0 0 0\n' | timeout 5s "${convert[@]}" -limit memory 16MiB -limit map 32MiB -limit disk 0 ppm:- -strip webp:- >/dev/null
  echo "Hosted WebP badge codec verified."
}

activate() {  # $1 = release stamp. Touching the release keeps `ls -t` in activation order for rollback.
  local target="$releases/$1/goal-hint" f
  complete "$1" || { echo "Release $1 is incomplete." >&2; exit 3; }
  badge_runtime "$target"
  sync_private "$target/standalone"
  mkdir -p "$HOME/$app_root-downloads"
  ln -sfn "$HOME/$app_root-downloads" "$target/standalone/.app-downloads"
  for f in app.js package.json BUILD_INFO.json DEPLOY.md .env.example; do [ ! -e "$target/$f" ] || cp -p "$target/$f" "$app/$f"; done
  ln -sfn "$target/standalone" "$app/standalone.next" && mv -Tf "$app/standalone.next" "$app/standalone"
  touch "$releases/$1"
}

case "$command" in
  downloads-install)
    python3 - "$HOME/$3" "$HOME/$app_root-downloads" <<'PY'
import hashlib, json, os, pathlib, re, shutil, sys, tempfile, zipfile
archive, root = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
root.mkdir(parents=True, exist_ok=True)
extensions = {'android': '.apk', 'windows': '.exe', 'macos': '.dmg', 'linux': '.deb'}
existing = root / 'catalog.json'
active = {}
if existing.is_file():
    previous = json.loads(existing.read_text(encoding='utf-8'))
    assert previous['schema'] == 1 and previous['channel'] == 'production'
    active = {release['platform']: release for release in previous['releases']}
with zipfile.ZipFile(archive) as bundle:
    catalog = json.loads(bundle.read('catalog.json'))
    assert catalog['schema'] == 1 and catalog['channel'] == 'production'
    assert 1 <= len(catalog['releases']) <= len(extensions)
    assert len({release['platform'] for release in catalog['releases']}) == len(catalog['releases'])
    for release in catalog['releases']:
        platform = release['platform']
        assert platform in extensions
        assert re.fullmatch(r'\d+\.\d+\.\d+', release['version'])
        assert isinstance(release['build'], int) and release['build'] > 0
        assert re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]+' + re.escape(extensions[platform]), release['fileName'])
        relative = pathlib.Path('files', platform, release['version'] + '-' + str(release['build']), release['fileName'])
        target = root / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=target.parent, suffix='.pending', delete=False) as temporary:
            pending = pathlib.Path(temporary.name)
        try:
            with bundle.open(relative.as_posix()) as source, pending.open('wb') as destination:
                shutil.copyfileobj(source, destination)
            with pending.open('rb') as source:
                digest = hashlib.sha256()
                for block in iter(lambda: source.read(1024 * 1024), b''): digest.update(block)
            assert pending.stat().st_size == release['size'] and digest.hexdigest() == release['sha256']
            if target.exists():
                digest = hashlib.sha256()
                with target.open('rb') as source:
                    for block in iter(lambda: source.read(1024 * 1024), b''): digest.update(block)
                assert digest.hexdigest() == release['sha256'], 'Published installers are immutable; increment the build number.'
            os.replace(pending, target)
        finally:
            pending.unlink(missing_ok=True)
        active[platform] = release
    catalog['releases'] = list(active.values())
    pending_catalog = root / 'catalog.json.pending'
    pending_catalog.write_text(json.dumps(catalog) + '\n', encoding='utf-8')
    os.replace(pending_catalog, root / 'catalog.json')
archive.unlink()
print('Verified native installers and activated download catalog.')
PY
    ;;
  deploy)
    zip="$HOME/$3"; stamp="$4"; env_json="$5"; domain="$6"; keep="$7"
    trap 'rm -f "$zip"' EXIT
    mkdir -p "$releases" "$private" "$app"; chmod 700 "$releases" "$private"
    unzip -q "$zip" -d "$releases/$stamp" && complete "$stamp" || { rm -rf "${releases:?}/$stamp"; echo "Uploaded bundle is incomplete." >&2; exit 3; }
    # A manually extracted standalone/ directory becomes a normal, restorable release.
    if [ -d "$app/standalone" ] && [ ! -L "$app/standalone" ]; then
      legacy="$releases/legacy-$stamp/goal-hint"; mkdir -p "$legacy"
      for f in .env.production.local .goal-hint; do
        [ -e "$app/standalone/$f" ] && [ ! -e "$private/$f" ] && cp -a "$app/standalone/$f" "$private/$f"
      done
      mv "$app/standalone" "$legacy/standalone"
      for f in app.js package.json BUILD_INFO.json DEPLOY.md .env.example; do [ -e "$app/$f" ] && cp -p "$app/$f" "$legacy/$f"; done
    fi
    previous="$(current || true)"
    activate "$stamp"
    if ! app_exists; then
      selector create --app-root "$app_root" --domain "$domain" --app-uri "" --version 24 --app-mode production \
        --startup-file app.js --env-vars "$env_json" >/dev/null
      echo "Created the Node.js application for $domain."
    fi
    restart
    # Keep the newest releases, plus whatever was active before this deploy.
    ls -1t "$releases" | tail -n +$(( keep + 1 )) | while read -r old; do
      [ "$old" = "$previous" ] || [ "$old" = "$stamp" ] || rm -rf -- "${releases:?}/$old"
    done
    echo "Activated $stamp (previous: ${previous:-none})."
    ;;
  rollback)
    now="$(current || true)"; [ -n "$now" ] || { echo "No active release." >&2; exit 3; }
    previous=""
    for r in $(ls -1t "$releases"); do [ "$r" != "$now" ] && complete "$r" && { previous="$r"; break; }; done
    [ -n "$previous" ] || { echo "No earlier release to roll back to." >&2; exit 3; }
    activate "$previous"; restart; echo "Rolled back from $now to $previous."
    ;;
  status)
    echo "Active release: $(current || echo none)"; cat "$app/BUILD_INFO.json" 2>/dev/null || true
    echo "Releases: $(ls -1t "$releases" 2>/dev/null | tr '\n' ' ')"
    app_exists && echo "Node.js application: configured" || echo "Node.js application: missing"
    echo "cPanel environment variables: $(selector get | python3 -c 'import json,sys; d=json.load(sys.stdin); print(" ".join(sorted(k for v in d.get("available_versions",{}).values() for u in (v.get("users") or {}).values() for a,c in (u.get("applications") or {}).items() if a==sys.argv[1] for k in (c.get("env_vars") or {}))) or "none")' "$app_root")"
    echo "Private files: $(cd "$private" 2>/dev/null && ls -1d .env.production.local .goal-hint/owner-approvals.json 2>/dev/null | tr '\n' ' ' || true)"
    if [ -f "$app/stderr.log" ]; then tail -n 20 "$app/stderr.log"; else echo "(no stderr.log yet)"; fi
    ;;
  logs) if [ -f "$app/stderr.log" ]; then tail -n "$3" "$app/stderr.log"; else echo "(no stderr.log yet)"; fi ;;
  restart) restart; echo "Restarted with the current private files." ;;
  repair)  # Recreate the Passenger block that routes the domain to the app (lost if ~/<domain>/.htaccess is deleted).
    root="$(uapi --output=json DomainInfo single_domain_data domain="$3" | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["data"]["documentroot"])')"
    node="$HOME/nodevenv/$app_root/24/bin/node"
    [ -x "$node" ] || { echo "No Node.js 24 environment for $app_root; deploy first." >&2; exit 3; }
    if grep -qF "PassengerAppRoot \"$app\"" "$root/.htaccess" 2>/dev/null; then
      echo "$root/.htaccess already routes to $app."
    else
      { printf '# DO NOT REMOVE. CLOUDLINUX PASSENGER CONFIGURATION BEGIN\nPassengerAppRoot "%s"\nPassengerBaseURI "/"\nPassengerNodejs "%s"\nPassengerAppType node\nPassengerStartupFile app.js\n# DO NOT REMOVE. CLOUDLINUX PASSENGER CONFIGURATION END\n' "$app" "$node"
        cat "$root/.htaccess" 2>/dev/null || true; } > "$root/.htaccess.new"
      chmod 644 "$root/.htaccess.new"; mv -f "$root/.htaccess.new" "$root/.htaccess"
      echo "Restored the Passenger routing in $root/.htaccess."
    fi
    selector set --app-root "$app_root" --env-vars "$4" >/dev/null  # rewrites the environment section
    restart; echo "Restarted." ;;
  config-get)  # name<TAB>base64 per existing private file.
    for f in .env.production.local .goal-hint/owner-approvals.json; do
      [ ! -f "$private/$f" ] || printf '%s\t%s\n' "$f" "$(base64 -w0 "$private/$f")"
    done ;;
  config-install)  # Uploaded as *.new by scp; installed with owner-only permissions.
    mkdir -p "$private/.goal-hint"; chmod 700 "$private" "$private/.goal-hint"
    for f in .env.production.local .goal-hint/owner-approvals.json; do
      [ ! -f "$private/$f.new" ] || { chmod 600 "$private/$f.new"; mv -f "$private/$f.new" "$private/$f"; echo "Installed $f."; }
    done
    restart ;;
  verify)  # Through the web server on this host, so it works before public DNS does.
    for i in $(seq 1 10); do
      code="$(curl -sk -L -o /dev/null -w '%{http_code}' --max-time 15 --resolve "$3:443:$4" "https://$3/" || true)"
      if [ "$code" = 200 ]; then
        api="$(curl -sk -o /dev/null -w '%{http_code}' --max-time 15 --resolve "$3:443:$4" "https://$3/api/matches" || true)"
        echo "Verified https://$3/ on the server -> HTTP 200 (/api/matches -> HTTP $api; 503 = database off or refused)"; exit 0
      fi
      echo "  waiting for the app (HTTP $code), attempt $i/10" >&2; sleep 5
    done
    [ "$code" != 404 ] || echo "A 404 from LiteSpeed means the domain no longer routes to the app; run --repair." >&2
    echo "https://$3/ did not return HTTP 200; run --logs, or --rollback." >&2; exit 4 ;;
  *) echo "Unknown command $command" >&2; exit 2 ;;
esac
"""


def tool(name: str) -> str:
    found = shutil.which(name)
    if not found:
        raise CommandError(f"OpenSSH `{name}` was not found on PATH.")
    return found


def remote(command: str, *args: str, timeout: int = 300) -> str:
    if not KEY.exists():
        raise CommandError(f"SSH key {KEY} is missing. Authorize its .pub in cPanel > SSH Access first.")
    try:
        result = subprocess.run([tool("ssh"), *SSH_OPTIONS, "-p", PORT, f"{USER}@{HOST}", "bash -s -- " + shlex.join([command, APP_ROOT, *args])],
                                input=REMOTE.encode(), capture_output=True, timeout=timeout)  # bytes: no CRLF on Windows
    except subprocess.TimeoutExpired:
        raise CommandError(f"Remote {command} timed out after {timeout}s; run --logs.") from None
    stdout, stderr = result.stdout.decode("utf-8", "replace").strip(), result.stderr.decode("utf-8", "replace").strip()
    if result.returncode:
        raise CommandError(f"Remote {command} failed:\n{stderr or stdout}")
    return stdout


def scp(local: Path, destination: str) -> None:
    # Budget for a slow uplink (8 KB/s): a 14 MB bundle takes over ten minutes at 20 KB/s.
    timeout = max(600, local.stat().st_size // 8_000)
    try:
        result = subprocess.run([tool("scp"), *SSH_OPTIONS, "-P", PORT, "-q", str(local), f"{USER}@{HOST}:{destination}"],
                                capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise CommandError(f"Upload timed out after {timeout}s; nothing was activated.") from None
    if result.returncode:
        raise CommandError(f"Upload failed:\n{result.stderr.strip()}")


def config_pull() -> None:
    files = dict(line.split("\t", 1) for line in remote("config-get").splitlines() if "\t" in line)
    for name, local in LOCAL_CONFIG.items():
        if name in files:
            local.parent.mkdir(parents=True, exist_ok=True)
            local.write_bytes(base64.b64decode(files[name]))
            print(f"Pulled {name} -> {local.relative_to(ROOT)}")
        else:
            print(f"The server has no {name} yet.")


def check_config(env_text: str | None, approvals_text: str | None, *, require_production_database: bool = False) -> list[str]:
    """Catch the mistakes that otherwise surface only as an unlogged 503 or a 500. Names only, never values."""
    problems, env = [], {}
    known = LEGACY_CONFIG_KEYS | set(re.findall(r"^[A-Z][A-Z0-9_]*(?==)", (ROOT / ".env.example").read_text(encoding="utf-8"), re.M))
    for number, line in enumerate((env_text or "").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        key, separator, value = line.partition("=")
        if not separator or not re.fullmatch(r"[A-Z][A-Z0-9_]*", key.strip()):
            problems.append(f".env.production.local line {number} is not NAME=value")
            continue
        key = key.strip()
        if require_production_database and key in env:
            problems.append(f"{key} is set more than once")
        env[key] = value.strip().strip("\"'")
    for key in env:
        if key.startswith("NEXT_PUBLIC_") or key in ("PORT", "HOSTNAME", "DEBUG", "NODE_ENV"):
            problems.append(f"{key} must not be set in production")
        elif key.startswith("GOAL_HINT_") and key not in known:
            problems.append(f"{key} is not a known setting (see .env.example)")
    if require_production_database:
        if env.get("GOAL_HINT_DEPLOYMENT_ENVIRONMENT", INITIAL_ENV["GOAL_HINT_DEPLOYMENT_ENVIRONMENT"]) != "production":
            problems.append("Set GOAL_HINT_DEPLOYMENT_ENVIRONMENT=production")
        if env.get("GOAL_HINT_DATABASE_ENABLED") != "true":
            problems.append("Set GOAL_HINT_DATABASE_ENABLED=true")
        if approvals_text is None:
            problems.append("The private owner approval register is required")
    if env.get("GOAL_HINT_DATABASE_ENABLED") == "true":
        for key in ("DATABASE_URL", "GOAL_HINT_DATABASE_ACCESS_REF", "GOAL_HINT_BUDGET_APPROVAL_REF", "GOAL_HINT_COMPETITION_IDS"):
            if not env.get(key):
                problems.append(f"{key} is required when the database is enabled")
        expected = {"GOAL_HINT_DATABASE_CONNECTION_MODE": "direct", "GOAL_HINT_DATABASE_TLS_MODE": "required"}
        problems += [f"{key} must be {value}" for key, value in expected.items() if env.get(key) != value]
        if not re.fullmatch(r"[1-9][0-9]*", env.get("GOAL_HINT_DATABASE_POOL_LIMIT", "")):
            problems.append("GOAL_HINT_DATABASE_POOL_LIMIT must be a positive integer")
        if not re.fullmatch(r"0|[1-9][0-9]*", env.get("GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS", "")):
            problems.append("GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS must be a whole number of cents")
        url = env.get("DATABASE_URL", "")
        if "<" in url or ">" in url:
            problems.append("DATABASE_URL still contains a <placeholder>")
        elif url and (not url.startswith("mysql://") or "?" in url or "#" in url):
            problems.append("DATABASE_URL must be mysql://user:percent-encoded-password@host:port/database with no ? or #")
    if approvals_text is not None:
        try:
            register = json.loads(approvals_text)
            records = register["approvals"]
            valid = (set(register) == {"version", "owner", "approvals"} and register["version"] == 1 and str(register["owner"]).strip()
                     and isinstance(records, list) and records
                     and all(isinstance(item, dict) and set(item) == {"requirement", "reference", "approvedAt", "decision"}
                             and re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(item["approvedAt"])) and str(item["decision"]).strip() for item in records))
            pairs = [(item["requirement"], item["reference"]) for item in records] if valid else []
        except (ValueError, KeyError, TypeError):
            valid, pairs = False, []
        if not valid or len(pairs) != len(set(pairs)):
            problems.append("owner-approvals.json must be {version: 1, owner, approvals: [{requirement, reference, approvedAt: YYYY-MM-DD, decision}]} without duplicates")
        elif env.get("GOAL_HINT_DATABASE_ENABLED") == "true":
            for requirement, key in (("database-access", "GOAL_HINT_DATABASE_ACCESS_REF"), ("budget-approval", "GOAL_HINT_BUDGET_APPROVAL_REF")):
                if env.get(key) and (requirement, env[key]) not in pairs:
                    problems.append(f"{key} has no matching {requirement} record in owner-approvals.json")
    return problems


def config_push() -> None:
    texts = {name: local.read_bytes().decode("utf-8-sig").replace("\r\n", "\n") for name, local in LOCAL_CONFIG.items() if local.exists()}
    if not texts:
        raise CommandError("Nothing to push. Run --config-pull first, or create ../deploy/.private/nextjs/.env.production.local.")
    problems = check_config(texts.get(".env.production.local"), texts.get(".goal-hint/owner-approvals.json"))
    if problems:
        raise CommandError("Configuration not pushed:\n- " + "\n- ".join(problems))
    with tempfile.TemporaryDirectory() as directory:
        for name, text in texts.items():
            staged = Path(directory) / Path(name).name
            staged.write_text(text, encoding="utf-8", newline="\n")
            scp(staged, f"{APP_ROOT}-private/{name}.new")
    print(remote("config-install"))
    verify()


def check_database_config() -> None:
    """Validate the local production handoff files without connecting to a database or host."""
    env_file = LOCAL_CONFIG[".env.production.local"]
    approvals_file = LOCAL_CONFIG[".goal-hint/owner-approvals.json"]
    if not env_file.is_file() or not approvals_file.is_file():
        raise CommandError("The private production environment and owner approvals files are required.")
    problems = check_config(env_file.read_text(encoding="utf-8-sig"), approvals_file.read_text(encoding="utf-8-sig"),
                            require_production_database=True)
    if problems:
        raise CommandError("Production database settings failed validation:\n- " + "\n- ".join(problems))
    print("Production database settings and matching owner approval references passed local validation.")


def build() -> None:
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    npm = "npm.cmd" if os.name == "nt" else "npm"
    command = [npm, "run", "package:cpanel"]
    if shutil.which("fnm"):
        command = ["fnm", "exec", f"--using={package['engines']['node']}", *command]
    print("> " + " ".join(command), flush=True)
    if subprocess.run(command, cwd=ROOT).returncode:
        raise CommandError("Build failed; see the output above.")


def inspect_bundle(archive: Path) -> dict:
    if not archive.is_file():
        raise CommandError(f"{archive} does not exist; run with --build.")
    with zipfile.ZipFile(archive) as bundle:
        names = set(bundle.namelist())
        for required in ("goal-hint/app.js", "goal-hint/standalone/server.js", "goal-hint/BUILD_INFO.json"):
            if required not in names:
                raise CommandError(f"{archive.name} is missing {required}.")
        if any(name.startswith("goal-hint/node_modules/") for name in names):
            raise CommandError("The bundle has a root node_modules, which the CloudLinux selector rejects.")
        return json.loads(bundle.read("goal-hint/BUILD_INFO.json"))


def verify() -> None:
    server = socket.gethostbyname(HOST)
    print(remote("verify", DOMAIN, server))
    try:
        public = socket.gethostbyname(DOMAIN)
    except OSError:
        public = "nothing"
    if public != server:
        print(f"Warning: public DNS for {DOMAIN} points to {public}, not {server}; visitors won't reach this deployment yet.")


def deploy(archive: Path) -> None:
    info = inspect_bundle(archive)
    publish_app_downloads()
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S") + "-" + info["commit"][:7]
    print(f"Deploying {archive.name}: commit {info['commit'][:7]}{' (uncommitted changes)' if info.get('uncommittedChanges') else ''}, built {info['builtAt']}")
    upload = f"{APP_ROOT}-upload-{stamp}.zip"
    scp(archive, upload)
    check = subprocess.run([tool("ssh"), *SSH_OPTIONS, "-p", PORT, f"{USER}@{HOST}", "sha256sum " + shlex.quote(upload)],
                           capture_output=True, text=True, timeout=120)
    if check.returncode:
        raise CommandError(f"Could not checksum the upload:\n{check.stderr.strip()}")
    if check.stdout.split(" ")[0] != digest:
        subprocess.run([tool("ssh"), *SSH_OPTIONS, "-p", PORT, f"{USER}@{HOST}", "rm -f " + shlex.quote(upload)], capture_output=True, timeout=60)
        raise CommandError("Uploaded file checksum does not match; nothing was activated.")
    print(remote("deploy", upload, stamp, json.dumps(INITIAL_ENV), DOMAIN, str(KEEP_RELEASES)))
    verify()


def publish_app_downloads() -> None:
    """Publish available production native packages independently of web rollback."""
    with tempfile.TemporaryDirectory(prefix="goal-hint-downloads-") as temporary:
        directory = Path(temporary)
        root = prepare_app_downloads("production", directory / "downloads")
        catalog = json.loads((root / "catalog.json").read_text(encoding="utf-8"))
        if not catalog["releases"]:
            print("No production native installers packaged; preserving hosted downloads.")
            return
        archive = directory / "downloads.zip"
        with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
            for file in root.rglob("*"):
                if file.is_file():
                    bundle.write(file, file.relative_to(root).as_posix())
        with archive.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        upload = f"{APP_ROOT}-downloads-{digest[:16]}.zip"
        scp(archive, upload)
        check = subprocess.run([tool("ssh"), *SSH_OPTIONS, "-p", PORT, f"{USER}@{HOST}", "sha256sum " + shlex.quote(upload)],
                               capture_output=True, text=True, timeout=120)
        if check.returncode or check.stdout.split(" ")[0] != digest:
            raise CommandError("Download upload checksum mismatch; hosted catalog was not changed.")
        print(remote("downloads-install", upload))


def main():
    parser = argparse.ArgumentParser(description="Deploy Goal Hint to cPanel over key-only SSH.")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--status", action="store_true", help="show the deployed build, app state and log tail")
    action.add_argument("--logs", nargs="?", type=int, const=100, metavar="N", help="show the last N log lines")
    action.add_argument("--rollback", action="store_true", help="reactivate the previously active release")
    action.add_argument("--restart", action="store_true", help="reapply ~/goal-hint-private files and restart")
    action.add_argument("--config-pull", action="store_true", help="download settings into ../deploy/.private/nextjs/ (git-ignored)")
    action.add_argument("--check-database-config", action="store_true", help="validate local private production database settings without a network connection")
    action.add_argument("--config-push", action="store_true", help="check private deployment settings, upload them and restart")
    action.add_argument("--repair", action="store_true", help="restore the domain's .htaccess routing and restart")
    parser.add_argument("--build", action="store_true", help="rebuild the zip with the pinned Node.js first")
    parser.add_argument("--zip", type=Path, default=ZIP, help=f"bundle to deploy (default: {ZIP})")
    options = parser.parse_args()
    for stream in (sys.stdout, sys.stderr):  # Next's log symbols are not cp1252.
        stream.reconfigure(encoding="utf-8", errors="replace")
    if options.status:
        print(remote("status"))
    elif options.logs is not None:
        print(remote("logs", str(max(options.logs, 1))))
    elif options.config_pull:
        config_pull()
    elif options.check_database_config:
        check_database_config()
    elif options.config_push:
        config_push()
    elif options.repair:
        print(remote("repair", DOMAIN, json.dumps(INITIAL_ENV)))
        verify()
    elif options.rollback or options.restart:
        print(remote("rollback" if options.rollback else "restart"))
        verify()
    else:
        if options.build:
            build()
        deploy(options.zip.resolve())


if __name__ == "__main__":
    main_guard(main, "Deployment failed unexpectedly; rerun with --status or --logs.")
