import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import test from "node:test";
import { parseEnv } from "node:util";
import { applyConfig, hostedConfigProgram, localChanges, patchSettings } from "../scripts/sync-hosted-env.mjs";
import { validBusinessReceiptEmail } from "../src/domain/business-receipt-email.mjs";
import { parseContactPageEmail } from "../src/domain/contact-page-email.ts";
import { flutterwaveCustomerEmail } from "../src/domain/flutterwave-checkout.ts";

const staging = "GOAL_HINT_DEPLOYMENT_ENVIRONMENT=staging\n";
const production = "GOAL_HINT_DEPLOYMENT_ENVIRONMENT=production\n";

test("only explicitly selected nonblank keys are set and clearing is explicit", () => {
  const local = staging + "YOOLA_SMS_API_KEY='synthetic-token'\nYOOLA_SMS_SENDER= # blank\nDATABASE_URL=mysql://ignored\n";
  const changes = localChanges(local, "staging", ["YOOLA_SMS_API_KEY", "YOOLA_SMS_SENDER"], ["GOAL_HINT_ADMIN_PHONES"]);
  assert.deepEqual(changes, [
    { key: "YOOLA_SMS_API_KEY", action: "set", value: "synthetic-token" },
    { key: "YOOLA_SMS_SENDER", action: "skip" },
    { key: "GOAL_HINT_ADMIN_PHONES", action: "clear" },
  ]);
  const hosted = staging + "YOOLA_SMS_SENDER=Existing\nGOAL_HINT_ADMIN_PHONES='[]'\n";
  const { updated, summary } = patchSettings(hosted, changes);
  assert.deepEqual(parseEnv(updated), { GOAL_HINT_DEPLOYMENT_ENVIRONMENT: "staging", YOOLA_SMS_SENDER: "Existing", YOOLA_SMS_API_KEY: "synthetic-token" });
  assert.deepEqual(summary, ["YOOLA_SMS_API_KEY: add", "YOOLA_SMS_SENDER: skipped (blank or absent locally)", "GOAL_HINT_ADMIN_PHONES: clear"]);
});

test("hosted changes preserve other assignments and multiline unknown values byte for byte", () => {
  const before = "# private hosted file\r\nDATABASE_URL=synthetic\r\nexport UNKNOWN='line one\r\nYOOLA_SMS_API_KEY=inside quote\r\nline three'\r\n";
  const after = "UNKNOWN_OTHER= retained # keep this comment\r\nGOAL_HINT_FOOTBALL_ENABLED=false\r\n";
  const hosted = before + "export YOOLA_SMS_API_KEY = 'previous-key' # old\r\n" + after;
  const { updated, summary } = patchSettings(hosted, [{ key: "YOOLA_SMS_API_KEY", action: "set", value: "synthetic-key" }]);
  assert.equal(updated, before + "YOOLA_SMS_API_KEY='synthetic-key'\r\n" + after);
  assert.deepEqual(summary, ["YOOLA_SMS_API_KEY: update"]);
  assert.equal(parseEnv(updated).UNKNOWN, parseEnv(hosted).UNKNOWN);
  assert.equal(patchSettings(updated, [{ key: "YOOLA_SMS_API_KEY", action: "set", value: "synthetic-key" }]).updated, updated);
});

test("same values, absent clears and local blank values do not rewrite hosted files", () => {
  const hosted = "YOOLA_SMS_API_KEY=old\nYOOLA_SMS_SENDER=Existing";
  const changes = [
    { key: "YOOLA_SMS_API_KEY", action: "set", value: "old" },
    { key: "YOOLA_SMS_SENDER", action: "skip" },
    { key: "GOAL_HINT_ADMIN_PHONES", action: "clear" },
  ];
  assert.deepEqual(patchSettings(hosted, changes), {
    updated: hosted,
    summary: ["YOOLA_SMS_API_KEY: unchanged", "YOOLA_SMS_SENDER: skipped (blank or absent locally)", "GOAL_HINT_ADMIN_PHONES: unchanged"],
  });
});

test("invalid targets, sensitive policy keys, duplicate assignments and wrong Flutterwave modes are refused without values", () => {
  assert.throws(() => localChanges(staging, "production", ["YOOLA_SMS_SENDER"], []), /does not identify production/u);
  for (const key of ["DATABASE_URL", "GOAL_HINT_OPERATION_SCOPE", "GOAL_HINT_BUDGET_APPROVAL_REF", "API_FOOTBALL_KEY", "UNKNOWN_KEY"]) {
    assert.throws(() => localChanges(staging, "staging", [key], []), /cannot be changed/u);
  }
  assert.throws(() => localChanges(staging + "GOAL_HINT_FLUTTERWAVE_SECRET_KEY=synthetic-live\n", "staging", ["GOAL_HINT_FLUTTERWAVE_SECRET_KEY"], []),
    (error) => error.message === "GOAL_HINT_FLUTTERWAVE_SECRET_KEY has an invalid value.");
  assert.throws(() => localChanges(staging, "staging", ["YOOLA_SMS_SENDER"], ["YOOLA_SMS_SENDER"]), /only once/u);
  assert.throws(() => localChanges(staging + "YOOLA_SMS_SENDER=One\nYOOLA_SMS_SENDER=Two\n", "staging", ["YOOLA_SMS_SENDER"], []), /more than once/u);
  assert.throws(() => patchSettings("YOOLA_SMS_SENDER=One\nYOOLA_SMS_SENDER=Two\n", [{ key: "YOOLA_SMS_SENDER", action: "clear" }]), /more than once/u);
  assert.throws(() => localChanges(staging, "staging", [], ["GOAL_HINT_ANALYTICS_SECRET"]), /cannot be cleared/u);
});

test("Flutterwave sync accepts only credentials and the webhook URL for the selected environment", () => {
  const [publicKey, secretKey, encryptionKey, webhookSecret, webhookUrl] = ["PUBLIC_KEY", "SECRET_KEY", "ENCRYPTION_KEY", "WEBHOOK_SECRET", "WEBHOOK_URL"]
    .map(key => `GOAL_HINT_FLUTTERWAVE_${key}`);
  const keys = [publicKey, secretKey, encryptionKey, webhookSecret, webhookUrl];
  const path = "/api/payments/flutterwave/webhook";
  for (const [profile, target, host, suffix, otherHost, otherSuffix] of [
    [staging, "staging", "test.goalhint.com", "_TEST", "goalhint.com", ""],
    [production, "production", "goalhint.com", "", "test.goalhint.com", "_TEST"],
  ]) {
    const values = [`FLWPUBK${suffix}-synthetic`, `FLWSECK${suffix}-synthetic`, "synthetic-encryption", "synthetic-webhook", `https://${host}${path}`];
    const valid = profile + keys.map((key, index) => `${key}=${values[index]}\n`).join("");
    assert.deepEqual(localChanges(valid, target, keys, []).map(({ action }) => action), keys.map(() => "set"));
    assert.deepEqual(localChanges(profile, target, keys, []).map(({ action }) => action), keys.map(() => "skip"));
    for (const [key, invalid] of [
      [publicKey, `FLWPUBK${otherSuffix}-synthetic`], [secretKey, `FLWSECK${otherSuffix}-synthetic`],
      [encryptionKey, "'synthetic with space'"], [webhookSecret, "'synthetic with space'"],
      [webhookUrl, `https://${otherHost}${path}`], [webhookUrl, `https://${host}${path}?extra=1`],
    ]) {
      const select = () => localChanges(profile + `${key}=${invalid}\n`, target, [key], []);
      assert.throws(select, error => error.message === key + " has an invalid value.");
    }
  }
});

test("optional receipt email sync normalizes the selected mailbox without printing it", () => {
  const key = "GOAL_HINT_BUSINESS_RECEIPT_EMAIL", address = "test+receipts@example.test";
  for (const [target, profile] of [["staging", staging], ["production", production]]) {
    const selected = localChanges(profile + `${key}='  ${address}  '\n`, target, [key], []);
    assert.deepEqual(selected, [{ key, action: "set", value: address }]);
    const added = patchSettings(profile, selected);
    assert.equal(parseEnv(added.updated)[key], address);
    assert.deepEqual(added.summary, [`${key}: add`]);
    const blank = localChanges(profile + `${key}='  '\n`, target, [key], []);
    assert.deepEqual(patchSettings(added.updated, blank), { updated: added.updated, summary: [`${key}: skipped (blank or absent locally)`] });
    assert.deepEqual(patchSettings(added.updated, localChanges(profile, target, [], [key])), { updated: profile, summary: [`${key}: clear`] });
    assert.throws(() => localChanges(profile + `${key}=${address}\n${key}=${address}\n`, target, [key], []), /more than once/u);
  }
});

test("shared receipt email validation keeps the existing contact and Flutterwave constraints", () => {
  const maxEmail = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`;
  const key = "GOAL_HINT_BUSINESS_RECEIPT_EMAIL";
  const invalidMailboxes = ["private-invalid-value", "Person <receipt@example.test>", "a..b@example.test", "a'@example.test",
    "a/b@example.test", "a@example-.test", "a@b.c", `${"a".repeat(65)}@example.test`, `${maxEmail}d`];
  for (const input of [null, false, "", "   ", " Test.Receipt+UGX@example.test ", "o'neill@example.test", maxEmail, ...invalidMailboxes]) {
    const parsed = parseContactPageEmail(input);
    const previous = parsed.ok && flutterwaveCustomerEmail.safeParse(parsed.email).success ? parsed.email : null;
    assert.equal(validBusinessReceiptEmail(input), previous);
  }
  for (const input of invalidMailboxes) {
    assert.throws(() => localChanges(production + `${key}="${input}"\n`, "production", [key], []),
      error => error.message === `${key} has an invalid value.`);
  }
});

test("the streamed receiver validates the optional receipt key without hosted source or emitting its value", () => {
  const key = "GOAL_HINT_BUSINESS_RECEIPT_EMAIL";
  const input = hostedConfigProgram({ environment: "production", apply: true,
    changes: [{ key, action: "set", value: "synthetic-invalid-receipt" }] });
  const run = spawnSync(process.execPath, ["--input-type=module", "-"], { cwd: tmpdir(), input, encoding: "utf8", timeout: 15_000 });
  assert.equal(run.status, 0);
  assert.equal(run.stderr, "");
  assert.deepEqual(JSON.parse(run.stdout), { ok: false, error: `${key} has an invalid value.` });
});

test("the actual Node dotenv parse protects an unselected value from an ambiguous assignment", () => {
  const hosted = "UNSELECTED= \nYOOLA_SMS_SENDER=Existing\n";
  assert.throws(() => patchSettings(hosted, [{ key: "YOOLA_SMS_SENDER", action: "clear" }]), /unsupported assignment|alter another/u);
});

test("shared administrator sync accepts the password and preserves retired hash settings", () => {
  const old = "GOAL_HINT_ADMIN_PASSWORD_HASH=retired-hash\nGOAL_HINT_ANALYTICS_ADMIN_PASSWORD_HASH=legacy-analytics-hash\n";
  const text = production + old + "GOAL_HINT_ADMIN_PASSWORD='synthetic admin password'\n";
  const changes = localChanges(text, "production", ["GOAL_HINT_ADMIN_PASSWORD"], []);
  const { updated } = patchSettings(production + old, changes);
  assert.equal(updated, text);
  for (const key of ["GOAL_HINT_ADMIN_PASSWORD_HASH", "GOAL_HINT_ANALYTICS_ADMIN_PASSWORD_HASH"]) {
    assert.throws(() => localChanges(text, "production", [key], []), /cannot be changed/u);
    assert.throws(() => localChanges(text, "production", [], [key]), /cannot be changed/u);
  }
});

test("analytics retention accepts canonical whole days only", () => {
  const key = "GOAL_HINT_ANALYTICS_RETENTION_DAYS";
  const select = (value) => localChanges(production + `${key}=${value}\n`, "production", [key], []);
  for (const value of ["1", "395", "1095"]) assert.equal(select(value)[0].value, value);
  for (const value of ["0001", "0", "1096", "1.0", "-1"]) {
    assert.throws(() => select(value), (error) => error.message === `${key} has an invalid value.`);
  }
});

function transaction({ healthy = () => true, failWrite } = {}) {
  const paths = ["canonical", "effective"];
  const originals = ["canonical-original", "effective-original"];
  const files = new Map(paths.map((path, index) => [path, originals[index]]));
  const calls = [];
  const args = {
    paths, originals, updated: "changed",
    verify: () => calls.push("verify"),
    write: (path, value) => {
      calls.push(`write ${path} ${value}`);
      if (failWrite?.(path, value)) throw new Error("private write failure");
      files.set(path, value);
    },
    restart: () => calls.push("restart"),
    smoke: (restarted) => { calls.push(restarted ? "smoke after restart" : "smoke before changes"); return healthy(restarted); },
  };
  return { files, calls, args };
}

test("apply verifies a healthy baseline before atomically updating both settings files", () => {
  const unhealthy = transaction({ healthy: () => false });
  assert.throws(() => applyConfig(unhealthy.args), /before changes/u);
  assert.deepEqual(unhealthy.calls, ["verify", "smoke before changes"]);

  const healthy = transaction();
  applyConfig(healthy.args);
  assert.deepEqual(healthy.calls, ["verify", "smoke before changes", "verify", "write canonical changed", "write effective changed", "restart", "smoke after restart"]);
  assert.deepEqual([...healthy.files.values()], ["changed", "changed"]);
});

test("smoke and partial write failures restore both originals and restart again", () => {
  let restarted = 0;
  const unhealthy = transaction({ healthy: (after) => !after || ++restarted > 1 });
  assert.throws(() => applyConfig(unhealthy.args), /Both settings files were restored and HTTPS recovered/u);
  assert.deepEqual([...unhealthy.files.values()], unhealthy.args.originals);
  assert.deepEqual(unhealthy.calls.slice(-4), ["write canonical canonical-original", "write effective effective-original", "restart", "smoke after restart"]);

  const partial = transaction({ failWrite: (path, value) => path === "effective" && value === "changed" });
  assert.throws(() => applyConfig(partial.args), /Both settings files were restored/u);
  assert.deepEqual([...partial.files.values()], partial.args.originals);
});

test("rollback attempts both originals and reports the needed reconciliation if recovery fails", () => {
  const failed = transaction({
    healthy: (after) => !after,
    failWrite: (path, value) => path === "canonical" && value === "canonical-original",
  });
  assert.throws(() => applyConfig(failed.args), (error) =>
    error.message === "Config sync failed. Reconcile the canonical and effective settings and verify HTTPS before retrying.");
  assert.deepEqual([...failed.files.values()], ["changed", "effective-original"]);
  assert.deepEqual(failed.calls.slice(-2), ["write canonical canonical-original", "write effective effective-original"]);
});
