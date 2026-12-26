import { spawnSync } from "node:child_process";
import { closeSync, constants, fchownSync, fstatSync, fsyncSync, lstatSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, parseEnv } from "node:util";

const { basename, dirname, join } = posix;
const address = "104.207.86.22";
const sshPort = "21098";
const node = "/opt/node-v24.18.1-linux-x64/bin/node";
const targets = {
  staging: { account: "ghprod", application: "goal-hint-test", database: "ghprod_test", file: ".env.test", host: "test.goalhint.com" },
  production: { account: "ghprod", application: "goal-hint", database: "ghprod_prod", file: ".env.production", host: "goalhint.com" },
};
const flutterwaveWebhookPath = "/api/payments/flutterwave/webhook";
const flutterwaveWebhookSecretKey = "GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET";
const shulekeeperWebhookPath = "/api/payments/shulekeeper/webhook";
const shulekeeperEnabledKey = "GOAL_HINT_SHULEKEEPER_ENABLED";
const shulekeeperWebhookUrlKey = "GOAL_HINT_SHULEKEEPER_WEBHOOK_URL";
const shulekeeperApiKey = "GOAL_HINT_SHULEKEEPER_API_KEY";
const shulekeeperWebhookSecretKey = "GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET";
const webKeys = new Set([
  "YOOLA_SMS_API_KEY", "YOOLA_SMS_SENDER",
  "GOAL_HINT_MANAGE_BET_CODES_API_KEY", "GOAL_HINT_BOOKING_DAILY_CREDITS",
  "GOAL_HINT_BOOKING_MONTHLY_CREDITS", "GOAL_HINT_BOOKING_RESERVE_CREDITS",
  "GOAL_HINT_ADMIN_PHONES", "GOAL_HINT_ADMIN_PASSWORD",
  "GOAL_HINT_ANALYTICS_ENABLED", "GOAL_HINT_ANALYTICS_SECRET", "GOAL_HINT_ANALYTICS_RETENTION_DAYS",
  "GOAL_HINT_ANALYTICS_GEO_SOURCE",
]);
const flutterwaveKeys = new Set([
  "GOAL_HINT_FLUTTERWAVE_ACCOUNT_ID",
  "GOAL_HINT_FLUTTERWAVE_PUBLIC_KEY", "GOAL_HINT_FLUTTERWAVE_SECRET_KEY", "GOAL_HINT_FLUTTERWAVE_ENCRYPTION_KEY",
  flutterwaveWebhookSecretKey, "GOAL_HINT_FLUTTERWAVE_WEBHOOK_URL",
]);
const shulekeeperCredentials = [shulekeeperApiKey, shulekeeperWebhookSecretKey];
const shulekeeperRequiredKeys = [...shulekeeperCredentials, shulekeeperWebhookUrlKey];
const shulekeeperKeys = new Set([shulekeeperEnabledKey, ...shulekeeperRequiredKeys]);
const separateHostedCredentials = new Set([flutterwaveWebhookSecretKey, shulekeeperApiKey, shulekeeperWebhookSecretKey]);
const keyName = /^[A-Z][A-Z0-9_]*$/u;
const maxBytes = 256 * 1024;
const wait = new Int32Array(new SharedArrayBuffer(4));

class SyncError extends Error {}

function ensure(condition, message) {
  if (!condition) throw new SyncError(message);
}

function envText(bytes) {
  ensure(bytes.length <= maxBytes, "An environment file exceeds the supported size.");
  const text = bytes.toString("utf8");
  ensure(Buffer.from(text).equals(bytes) && !text.includes("\0"), "An environment file must contain valid UTF-8 dotenv text.");
  return text;
}

// Offsets retain unknown settings, comments, whitespace and newline style when
// replacing an assignment. Node's parser remains the authority on its value.
function assignments(text) {
  const records = new Map();
  for (let start = 0; start < text.length;) {
    let end = text.indexOf("\n", start);
    if (end === -1) end = text.length;
    const line = text.slice(start, end);
    const match = /^[\uFEFF \t]*(?:export[ \t]+)?([^#=\s]+)[ \t]*=[ \t]*/u.exec(line);
    if (match) {
      const valueStart = start + match[0].length;
      const quote = text[valueStart];
      if (quote === '"' || quote === "'" || quote === "`") {
        const quoteEnd = text.indexOf(quote, valueStart + 1);
        if (quoteEnd >= end) {
          const lineEnd = text.indexOf("\n", quoteEnd + 1);
          end = lineEnd === -1 ? text.length : lineEnd;
        }
      }
      const entries = records.get(match[1]) ?? [];
      entries.push({ start, end: Math.min(end + 1, text.length) });
      records.set(match[1], entries);
    }
    start = end + 1;
  }
  return records;
}

function requireUnique(records, key) {
  const entries = records.get(key) ?? [];
  ensure(entries.length <= 1, `${key} appears more than once in an environment file.`);
  return entries[0];
}

function validateSelection(target, key, action) {
  ensure(keyName.test(key), "Select environment keys by their exact uppercase names.");
  ensure(webKeys.has(key) || flutterwaveKeys.has(key) || shulekeeperKeys.has(key), `${key} cannot be changed by this command for ${target}.`);
  ensure(action !== "clear" || key !== "GOAL_HINT_ANALYTICS_SECRET", `${key} cannot be cleared by this command.`);
}

function validateValue(target, key, value) {
  const token = /^\S+$/u;
  const keySuffix = target === "staging" ? "_TEST-" : "-";
  const flutterwaveKey = (kind) => value.startsWith(kind + keySuffix) && value.length > kind.length + keySuffix.length && token.test(value);
  const rules = {
    YOOLA_SMS_API_KEY: token.test(value),
    YOOLA_SMS_SENDER: /^[a-z\d]+$/iu.test(value),
    GOAL_HINT_MANAGE_BET_CODES_API_KEY: value.length >= 16 && token.test(value),
    GOAL_HINT_BOOKING_DAILY_CREDITS: /^(?:0|[1-9]\d{0,3})$/u.test(value) && Number(value) <= 3000,
    GOAL_HINT_BOOKING_MONTHLY_CREDITS: /^(?:0|[1-9]\d{0,3})$/u.test(value) && Number(value) <= 3000,
    GOAL_HINT_BOOKING_RESERVE_CREDITS: /^[1-9]\d{0,3}$/u.test(value) && Number(value) <= 3000,
    GOAL_HINT_ADMIN_PASSWORD: value.length >= 8 && value.length <= 128,
    GOAL_HINT_ANALYTICS_SECRET: value.length >= 32 && token.test(value),
    GOAL_HINT_ANALYTICS_ENABLED: /^(?:true|false)$/u.test(value),
    GOAL_HINT_ANALYTICS_RETENTION_DAYS: /^[1-9]\d*$/u.test(value) && Number(value) <= 1095,
    GOAL_HINT_ANALYTICS_GEO_SOURCE: /^(?:timezone|cloudflare|vercel)$/u.test(value),
    GOAL_HINT_FLUTTERWAVE_ACCOUNT_ID: /^[1-9]\d{0,19}$/u.test(value),
      GOAL_HINT_FLUTTERWAVE_PUBLIC_KEY: flutterwaveKey("FLWPUBK"),
    GOAL_HINT_FLUTTERWAVE_SECRET_KEY: flutterwaveKey("FLWSECK"),
    GOAL_HINT_FLUTTERWAVE_ENCRYPTION_KEY: token.test(value),
    [flutterwaveWebhookSecretKey]: token.test(value),
    GOAL_HINT_FLUTTERWAVE_WEBHOOK_URL: value === `https://${targets[target].host}${flutterwaveWebhookPath}`,
    [shulekeeperEnabledKey]: value === "false" || value === "true",
    [shulekeeperApiKey]: /^skp_[A-Za-z0-9_-]{64}$/u.test(value),
    [shulekeeperWebhookSecretKey]: value.length >= 16 && token.test(value),
    [shulekeeperWebhookUrlKey]: value === `https://${targets[target].host}${shulekeeperWebhookPath}`,
  };
  ensure(!/[\x00-\x1f\x7f]/u.test(value) && value.length <= 4096 && rules[key] !== false, `${key} has an invalid value.`);
  if (key === "GOAL_HINT_ADMIN_PHONES") {
    let phones;
    try { phones = JSON.parse(value); } catch { /* Report only the key. */ }
    ensure(Array.isArray(phones) && phones.length <= 100 && phones.every((phone) =>
      typeof phone === "string" && /^[1-9]\d{9,14}$/u.test(phone) &&
      (!phone.startsWith("256") || /^2567\d{8}$/u.test(phone))), `${key} must be a JSON array of canonical phone strings.`);
  }
}

export function localChanges(text, target, setKeys, clearKeys) {
  ensure(Object.hasOwn(targets, target), "Select staging or production explicitly.");
  ensure(setKeys.length + clearKeys.length > 0, "Select at least one --key or --clear.");
  const records = assignments(text);
  const settings = parseEnv(text);
  requireUnique(records, "GOAL_HINT_DEPLOYMENT_ENVIRONMENT");
  ensure(settings.GOAL_HINT_DEPLOYMENT_ENVIRONMENT === target, `The local environment file does not identify ${target}.`);
  const names = new Set();
  return [...setKeys.map((key) => ({ key, action: "set" })), ...clearKeys.map((key) => ({ key, action: "clear" }))]
    .map(({ key, action }) => {
      validateSelection(target, key, action);
      ensure(!names.has(key), `Select ${key} only once.`);
      names.add(key);
      if (action === "clear") return { key, action };
      requireUnique(records, key);
      const value = settings[key];
      if (!value?.trim()) return { key, action: "skip" };
      validateValue(target, key, value);
      return { key, action, value };
    });
}

function assignment(key, value) {
  for (const quote of ["'", '"', "`", ""]) {
    const line = `${key}=${quote}${value}${quote}`;
    if (parseEnv(line)[key] === value) return line;
  }
  throw new SyncError(`${key} cannot be represented safely in a single dotenv assignment.`);
}

export function patchSettings(text, changes) {
  const settings = parseEnv(text);
  const expected = { ...settings };
  const records = assignments(text);
  const patches = [];
  const appended = [];
  const summary = [];
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  for (const { key, action, value } of changes) {
    if (action === "skip") {
      summary.push(`${key}: skipped (blank or absent locally)`);
      continue;
    }
    const entry = requireUnique(records, key);
    const current = settings[key];
    ensure(Boolean(entry) === (current !== undefined), `${key} has an unsupported assignment layout in the hosted file.`);
    if (action === "set" ? current === value : current === undefined) {
      summary.push(`${key}: unchanged`);
      continue;
    }
    if (action === "clear") {
      delete expected[key];
      patches.push({ ...entry, replacement: "" });
      summary.push(`${key}: clear`);
    } else {
      expected[key] = value;
      const line = assignment(key, value);
      if (entry) {
        const ending = /\r?\n$/u.exec(text.slice(entry.start, entry.end))?.[0] ?? "";
        patches.push({ ...entry, replacement: line + ending });
      } else appended.push(line);
      summary.push(`${key}: ${entry ? "update" : "add"}`);
    }
  }
  let updated = text;
  for (const { start, end, replacement } of patches.sort((a, b) => b.start - a.start)) {
    updated = updated.slice(0, start) + replacement + updated.slice(end);
  }
  if (appended.length) {
    const separator = updated && !updated.endsWith("\n") ? newline : "";
    updated += separator + appended.join(newline) + newline;
  }
  const result = parseEnv(updated);
  ensure(Object.keys(result).length === Object.keys(expected).length && Object.entries(expected).every(([key, value]) => result[key] === value),
    "The change would alter another dotenv setting. Correct the hosted file layout before retrying.");
  return { updated, summary };
}

function readFile(path, { uid, gid, mode, privateFile = false } = {}) {
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(file);
    ensure(info.isFile() && info.size <= maxBytes && (uid === undefined || info.uid === uid) &&
      (gid === undefined || info.gid === gid) && (mode === undefined || (info.mode & 0o777) === mode) &&
      (!privateFile || info.nlink === 1), `Unexpected hosted file permissions or type for ${basename(path)}.`);
    return readFileSync(file);
  } finally { closeSync(file); }
}

function run(executable, args, options = {}) {
  return spawnSync(executable, args, { encoding: "utf8", timeout: 10_000, maxBuffer: 64 * 1024,
    stdio: ["ignore", "pipe", "pipe"], ...options });
}

function identity(settings, environment, database) {
  let url, databaseName;
  try {
    url = new URL(settings.DATABASE_URL);
    databaseName = decodeURIComponent(url.pathname.slice(1));
  } catch { /* Report only the target identity check. */ }
  ensure(settings.GOAL_HINT_DEPLOYMENT_ENVIRONMENT === environment && settings.GOAL_HINT_DATABASE_ENABLED === "true" &&
    settings.GOAL_HINT_DATABASE_CONNECTION_MODE === "direct" && settings.GOAL_HINT_DATABASE_TLS_MODE === "required" &&
    url?.protocol === "mysql:" && url.hostname === "127.0.0.1" && (!url.port || url.port === "3306") && url.username &&
    url.password && !url.search && !url.hash && databaseName === database, "The hosted settings do not match the pinned environment and database.");
}

function targetPaths({ account, application }) {
  const home = `/home/${account}`;
  return { home, privateDir: join(home, `${application}-private`), active: join(home, application), releaseRoot: join(home, `${application}-releases`) };
}

function hostedFiles(environment, target) {
  const { account, database, file } = target;
  const { home, privateDir, active, releaseRoot } = targetPaths(target);
  const release = realpathSync(active);
  ensure(lstatSync(active).isSymbolicLink() && dirname(release) === releaseRoot && realpathSync(releaseRoot) === releaseRoot &&
    lstatSync(join(release, "app.js")).isFile(), "The active release is outside the pinned account's release directory.");
  const accountInfo = run("/usr/bin/getent", ["passwd", account]);
  const fields = accountInfo.stdout?.trim().split(":");
  ensure(accountInfo.status === 0 && fields?.[0] === account && fields[5] === home &&
    /^\d+$/u.test(fields[2]) && /^\d+$/u.test(fields[3]), "The hosted account does not match the pinned target.");
  const owner = { uid: Number(fields[2]), gid: Number(fields[3]), mode: 0o600, privateFile: true };
  const standalone = join(release, "standalone");
  const privateInfo = lstatSync(privateDir);
  ensure(privateInfo.isDirectory() && privateInfo.uid === owner.uid && (privateInfo.mode & 0o777) === 0o700 &&
    lstatSync(standalone).isDirectory() && lstatSync(join(release, "tmp")).isDirectory() &&
    lstatSync(join(standalone, "server.js")).isFile(), "The hosted private or active runtime directory is invalid.");
  const alternate = join(standalone, environment === "staging" ? ".env.production" : ".env.test");
  ensure(!lstatSync(alternate, { throwIfNoEntry: false }), "The active runtime has more than one hosted environment file.");
  const build = JSON.parse(readFile(join(release, "BUILD_INFO.json")));
  const marker = JSON.parse(readFile(join(release, ".goal-hint-migrations.json")));
  ensure(build.uncommittedChanges === false && /^[0-9a-f]{40}$/u.test(build.commit) && /^[0-9a-f]{64}$/u.test(build.migrations) &&
    marker.environment === environment && marker.database === database && marker.migrations === build.migrations,
    "The active release build and migration marker do not match the pinned target.");
  const canonical = join(privateDir, file);
  const effective = join(standalone, file);
  const restart = join(release, "tmp", "restart.txt");
  const restartInfo = lstatSync(restart);
  ensure(restartInfo.isFile() && restartInfo.uid === owner.uid && restartInfo.nlink === 1, "The active Passenger restart marker is invalid.");
  const originals = [canonical, effective].map((path) => readFile(path, owner));
  ensure(originals[0].equals(originals[1]), "The canonical and effective hosted settings differ. Reconcile them before syncing.");
  const settings = envText(originals[0]);
  identity(parseEnv(settings), environment, database);
  const migrationOptions = join(privateDir, `mariadb-migrate-${environment}.cnf`);
  const options = readFile(migrationOptions, owner).toString("utf8");
  const unsupportedOption = /^(?:force|init-command|init-command-add|skip-ssl|skip-ssl-verify-server-cert)(?:[=\s]|$)|^!include/u;
  ensure(options.split("\n").every((line) => !unsupportedOption.test(line.trim().toLowerCase().replace(/^-+/u, "").replaceAll("_", "-"))),
    "The target's MariaDB options contain an unsupported client setting.");
  const databaseResult = run("/usr/bin/mariadb", [`--defaults-file=${migrationOptions}`, "--host=127.0.0.1", "--port=3306", "--protocol=tcp",
    "--ssl", "--ssl-verify-server-cert", "--batch", "--raw", "--skip-column-names", "--local-infile=0", "--skip-reconnect", "--connect-timeout=5",
    `--database=${database}`, "--execute=SELECT DATABASE(); SHOW SESSION STATUS LIKE 'Ssl_cipher';"]);
  const [connectedDatabase, cipher] = databaseResult.stdout?.trim().split("\n") ?? [];
  ensure(databaseResult.status === 0 && connectedDatabase === database && /^Ssl_cipher\t\S+$/u.test(cipher ?? ""),
    "The pinned hosted database could not be verified over TLS.");
  return { active, release, canonical, effective, restart, originals, owner, settings, commit: build.commit };
}

function writePrivate(file, bytes, owner) {
  const fd = openSync(file, "wx", 0o600);
  try {
    if (owner) fchownSync(fd, owner.uid, owner.gid);
    writeFileSync(fd, bytes);
    fsyncSync(fd);
  } finally { closeSync(fd); }
}

function atomicWrite(path, bytes, owner) {
  const temporary = mkdtempSync(join(dirname(path), ".env-sync-"));
  const staged = join(temporary, "settings");
  try {
    writePrivate(staged, bytes, owner);
    renameSync(staged, path);
  } finally {
    if (lstatSync(staged, { throwIfNoEntry: false })) unlinkSync(staged);
    rmdirSync(temporary);
  }
}

function smoke(target, environment) {
  for (const path of ["/en/matches", "/api/matches?when=today&pageSize=1", "/api/account/session"]) {
    const budgetSeconds = path === "/en/matches" ? 40 : 15;
    const result = run("/usr/bin/curl", ["--silent", "--fail", "--noproxy", "*", "--max-time", String(budgetSeconds),
      "--resolve", `${target.host}:443:${address}`, "--header", "Cache-Control: no-cache, no-store",
      "--dump-header", "-", "--output", "/dev/null", "--write-out", "%{http_code}",
      `https://${target.host}${path}`], { timeout: (budgetSeconds + 1) * 1_000 });
    if (result.status !== 0 || !result.stdout.endsWith("200")) return false;
    if (path === "/en/matches" && environment === "staging" && !/^x-robots-tag:[^\r\n]*\bnoindex\b/imu.test(result.stdout)) return false;
    if (path.startsWith("/api/") && !/^content-type:[ \t]*application\/json\b/imu.test(result.stdout)) return false;
  }
  return true;
}

function smokeAfterRestart(target, environment) {
  for (let attempt = 0; attempt < 4; attempt++) {
    Atomics.wait(wait, 0, 0, attempt === 0 ? 1_000 : 2_000);
    if (smoke(target, environment)) return true;
  }
  return false;
}

export function applyConfig({ paths, originals, updated, verify, write, restart, smoke }) {
  verify();
  ensure(smoke(false), "Hosted HTTPS smoke failed before changes. No config was written.");
  verify();
  try {
    for (const path of paths) write(path, updated);
    restart();
    ensure(smoke(true), "Hosted HTTPS smoke failed after restart.");
  } catch {
    let recovered = true;
    for (const [index, path] of paths.entries()) {
      try { write(path, originals[index]); } catch { recovered = false; }
    }
    if (recovered) {
      try { restart(); recovered = smoke(true); } catch { recovered = false; }
    }
    ensure(recovered, "Config sync failed. Reconcile the canonical and effective settings and verify HTTPS before retrying.");
    throw new SyncError("Config sync failed. Both settings files were restored and HTTPS recovered.");
  }
}

const isCredentialUpdate = ({ key, action }) => action === "set" && separateHostedCredentials.has(key);
const isShulekeeperChange = ({ key, action }) => action !== "skip" && shulekeeperKeys.has(key);

// The effective flag is only known after reading the target under its release lock.
export function requiresOtherHostedLock(changes) {
  if (changes.some(isCredentialUpdate)) return true;
  const disablesShulekeeper = changes.some(({ key, action, value }) => key === shulekeeperEnabledKey
    && (action === "clear" || (action === "set" && value === "false")));
  return !disablesShulekeeper && changes.some(isShulekeeperChange);
}

function otherHostedSettings(environment) {
  const otherEnvironment = environment === "staging" ? "production" : "staging";
  const other = targets[otherEnvironment];
  const path = join(targetPaths(other).privateDir, other.file);
  return parseEnv(envText(readFile(path, { mode: 0o600, privateFile: true })));
}

export function verifyHostedCredentials(environment, changes, updated, readOtherSettings) {
  const credentials = new Map(changes.filter(isCredentialUpdate).map(({ key, value }) => [key, value]));
  if (changes.some(isShulekeeperChange)) {
    const records = assignments(updated);
    const effective = parseEnv(updated);
    requireUnique(records, shulekeeperEnabledKey);
    if (effective[shulekeeperEnabledKey] === "true") {
      for (const key of shulekeeperRequiredKeys) {
        requireUnique(records, key);
        const value = effective[key];
        ensure(value?.trim(), `${key} is required to enable ShuleKeeper.`);
        validateValue(environment, key, value);
      }
      for (const key of shulekeeperCredentials) credentials.set(key, effective[key]);
    }
  }
  if (!credentials.size) return;
  const other = readOtherSettings();
  for (const [key, value] of credentials) {
    ensure(value !== other[key], `${key} must differ across hosted environments.`);
  }
}

export function remoteMain(request) {
  process.umask(0o077);
  try {
    const { environment, changes, apply } = request;
    ensure(Object.hasOwn(targets, environment) && typeof apply === "boolean" && Array.isArray(changes) && changes.length > 0,
      "Invalid hosted config request.");
    const target = targets[environment];
    const keys = new Set();
    for (const { key, action, value } of changes) {
      ensure(["set", "clear", "skip"].includes(action) && !keys.has(key), "Invalid hosted config request.");
      keys.add(key);
      validateSelection(environment, key, action);
      if (action === "set") {
        ensure(typeof value === "string" && value.trim(), "Invalid hosted config request.");
        validateValue(environment, key, value);
      }
    }
    const state = hostedFiles(environment, target);
    const patch = patchSettings(state.settings, changes);
    verifyHostedCredentials(environment, changes, patch.updated, () => otherHostedSettings(environment));
    const updated = Buffer.from(patch.updated);
    const details = [`Verified ${environment} / ${target.database} / ${state.commit.slice(0, 12)}.`, ...patch.summary];
    if (apply && !updated.equals(state.originals[0])) {
      const paths = [state.canonical, state.effective];
      const verify = () => {
        ensure(realpathSync(state.active) === state.release, "The active release changed during config verification.");
        ensure(paths.every((path, index) => readFile(path, state.owner).equals(state.originals[index])),
          "Hosted settings changed during config verification. Retry after checking the active target.");
      };
      applyConfig({
        paths, originals: state.originals, updated, verify,
        write: (path, bytes) => atomicWrite(path, bytes, state.owner),
        restart: () => {
          ensure(realpathSync(state.active) === state.release, "The active release changed before Passenger restart.");
          const now = new Date();
          utimesSync(state.restart, now, now);
        },
        smoke: (restarted) => restarted ? smokeAfterRestart(target, environment) : smoke(target, environment),
      });
      details.push("Settings applied. Passenger restart requested and HTTPS smoke passed.");
    } else {
      details.push(apply ? "No changes needed. Passenger was not restarted." : "Dry-run. No hosted files changed.");
    }
    process.stdout.write(JSON.stringify({ ok: true, details }));
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, error: error instanceof SyncError ? error.message : "Hosted config verification failed. Private diagnostics are withheld." }));
  }
}

function sshRequest(request, identityFile) {
  const target = targets[request.environment];
  // Lock both targets in one order when comparing credentials. Read-only descriptors keep dry runs from creating files.
  const lockTargets = requiresOtherHostedLock(request.changes) ? Object.values(targets) : [target];
  const locks = lockTargets.map((entry) => join(targetPaths(entry).privateDir, ".release.lock"));
  const verifyLocks = locks.map(lock => `test -f ${lock} && test ! -L ${lock}`).join(" && ");
  const holdLocks = locks.map((_, index) => `/usr/bin/flock --exclusive --wait 20 ${9 - index}`).join(" && ");
  const descriptors = locks.map((lock, index) => `${9 - index}<${lock}`).join(" ");
  const remote = `${verifyLocks} && { ${holdLocks} && exec /usr/bin/env -i PATH=/usr/bin:/bin ${node} --input-type=module -; } ${descriptors}`;
  const source = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const input = `${source}\nremoteMain(${JSON.stringify(request)});\n`;
  const options = ["-F", "none", "-T", "-p", sshPort,
    "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "UserKnownHostsFile=~/.ssh/goalhint_hypernova_known_hosts",
    "-o", "ConnectTimeout=20", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3"];
  if (identityFile) options.push("-i", identityFile, "-o", "IdentitiesOnly=yes");
  const result = spawnSync("ssh", [...options, `${target.account}@${address}`, remote], { input, encoding: "utf8", maxBuffer: 64 * 1024, windowsHide: true });
  ensure(result.status === 0, "The pinned VPS or its release lock could not be reached over strict SSH.");
  let response;
  try { response = JSON.parse(result.stdout); } catch { throw new SyncError("The VPS did not return a valid config result."); }
  if (!response.ok) {
    throw new SyncError(typeof response.error === "string" ? response.error : "The VPS declined the config sync.");
  }
  return response.details;
}

function main() {
  const { values } = parseArgs({ options: {
    target: { type: "string" }, key: { type: "string", multiple: true, default: [] },
    clear: { type: "string", multiple: true, default: [] }, identity: { type: "string" },
    apply: { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) {
    console.log("Usage: npm run env:sync -- --target staging|production --key KEY [--key KEY ...] [--clear OPTIONAL_KEY ...] [--identity PATH] [--apply]");
    console.log("Reads next-js/.env.test for staging or next-js/.env.production for production. Dry-run is the default.");
    console.log(`Web keys: ${[...webKeys].join(", ")}`);
    console.log(`Flutterwave keys (sandbox for staging, live for production): ${[...flutterwaveKeys].join(", ")}`);
    console.log(`ShuleKeeper keys (separate staging and production credentials): ${[...shulekeeperKeys].join(", ")}`);
    return;
  }
  ensure(Object.hasOwn(targets, values.target), "Use --target staging or --target production.");
  const target = targets[values.target];
  const path = new URL(`../${target.file}`, import.meta.url);
  let text;
  try { text = envText(readFileSync(path)); } catch {
    throw new SyncError(`Read the private next-js/${target.file} file before syncing.`);
  }
  const changes = localChanges(text, values.target, values.key, values.clear);
  const lines = sshRequest({ environment: values.target, changes, apply: values.apply === true }, values.identity);
  for (const line of lines) console.log(line);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error) {
    console.error(error instanceof SyncError ? error.message : "Invalid arguments or config sync failed. Use --help. Private diagnostics are withheld.");
    process.exitCode = 1;
  }
}
