import assert from "node:assert/strict";
import test from "node:test";
import { parseEnv } from "node:util";
import { applyConfig, localChanges, patchSettings, requiresOtherHostedLock, verifyHostedCredentials } from "../scripts/sync-hosted-env.mjs";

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

test("Manage Bet Codes settings can be synced privately within the Scale package ceiling", () => {
  const key = "GOAL_HINT_MANAGE_BET_CODES_API_KEY";
  const keys = [key, "GOAL_HINT_BOOKING_DAILY_CREDITS", "GOAL_HINT_BOOKING_MONTHLY_CREDITS", "GOAL_HINT_BOOKING_RESERVE_CREDITS"];
  const values = ["synthetic-scale-api-key-0123456789", "80", "2400", "20"];
  const local = production + keys.map((name, index) => `${name}=${values[index]}\n`).join("");
  assert.deepEqual(localChanges(local, "production", keys, []), keys.map((name, index) => ({ key: name, action: "set", value: values[index] })));
  for (const [name, value] of [[key, "short"], [key, "bad key value"],
    ["GOAL_HINT_BOOKING_DAILY_CREDITS", "3001"], ["GOAL_HINT_BOOKING_MONTHLY_CREDITS", "-1"],
    ["GOAL_HINT_BOOKING_RESERVE_CREDITS", "0"]]) {
    assert.throws(() => localChanges(production + `${name}=${value}\n`, "production", [name], []),
      error => error.message === `${name} has an invalid value.`);
  }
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

test("ShuleKeeper sync validates generated keys and binds the webhook to the selected host", () => {
  const [apiKey, webhookSecret, webhookUrl] = ["API_KEY", "WEBHOOK_SECRET", "WEBHOOK_URL"]
    .map(key => `GOAL_HINT_SHULEKEEPER_${key}`);
  const keys = [apiKey, webhookSecret, webhookUrl];
  const path = "/api/payments/shulekeeper/webhook";
  const syntheticKey = `skp_${"Ab0_-234".repeat(8)}`;
  for (const [profile, target, host, otherHost] of [
    [staging, "staging", "test.goalhint.com", "goalhint.com"],
    [production, "production", "goalhint.com", "test.goalhint.com"],
  ]) {
    const values = [syntheticKey, "synthetic-secret", `https://${host}${path}`];
    const valid = profile + keys.map((key, index) => `${key}=${values[index]}\n`).join("");
    assert.deepEqual(localChanges(valid, target, keys, []), keys.map((key, index) => ({ key, action: "set", value: values[index] })));
    assert.deepEqual(localChanges(profile, target, keys, []).map(({ action }) => action), ["skip", "skip", "skip"]);
    const enable = "GOAL_HINT_SHULEKEEPER_ENABLED";
    assert.doesNotThrow(() => localChanges(profile + `${enable}=false\n`, target, [enable], []));
    const activate = () => localChanges(profile + `${enable}=true\n`, target, [enable], []);
    assert.deepEqual(activate(), [{ key: enable, action: "set", value: "true" }]);
    assert.throws(() => localChanges(profile + `${enable}=yes\n`, target, [enable], []), { message: `${enable} has an invalid value.` });
    for (const [key, invalid] of [
      [apiKey, syntheticKey.slice(0, -1)], [apiKey, `${syntheticKey.slice(0, -1)}/`], [apiKey, `other_${syntheticKey.slice(4)}`],
      [webhookSecret, "a".repeat(15)], [webhookSecret, "'synthetic with space'"], [webhookSecret, "a".repeat(4097)],
      [webhookUrl, `https://${otherHost}${path}`], [webhookUrl, `https://${host}${path}?extra=1`],
      [webhookUrl, `http://${host}${path}`], [webhookUrl, `https://${host}/api/payments/flutterwave/webhook`],
    ]) {
      const select = () => localChanges(profile + `${key}=${invalid}\n`, target, [key], []);
      assert.throws(select, error => error.message === `${key} has an invalid value.`);
    }
  }
});

test("hosted ShuleKeeper credentials and legacy webhook secrets stay separate across environments", () => {
  const changes = [
    { key: "GOAL_HINT_SHULEKEEPER_API_KEY", action: "set", value: `skp_${"a".repeat(64)}` },
    { key: "GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET", action: "set", value: "synthetic-callback-key" },
    { key: "GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET", action: "set", value: "synthetic-flutterwave-secret" },
  ];
  for (const { key, value } of changes) {
    assert.throws(() => verifyHostedCredentials("staging", changes, staging, () => ({ [key]: value })),
      error => error.message === `${key} must differ across hosted environments.`);
  }
  assert.doesNotThrow(() => verifyHostedCredentials("staging", changes, staging, () => ({ GOAL_HINT_SHULEKEEPER_API_KEY: `skp_${"b".repeat(64)}` })));
  const changesWithoutCredentialUpdates = [
    { key: "GOAL_HINT_SHULEKEEPER_API_KEY", action: "clear" },
    { key: "GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET", action: "skip" },
    { key: "GOAL_HINT_SHULEKEEPER_WEBHOOK_URL", action: "set", value: "https://test.goalhint.com/api/payments/shulekeeper/webhook" },
  ];
  assert.equal(requiresOtherHostedLock(changes), true);
  assert.equal(requiresOtherHostedLock(changesWithoutCredentialUpdates), true);
  verifyHostedCredentials("staging", changesWithoutCredentialUpdates, staging, () => assert.fail("No other hosted settings are needed"));
});

test("flag-only activation validates the effective settings and compares both retained credentials", () => {
  const enabled = "GOAL_HINT_SHULEKEEPER_ENABLED";
  const apiKey = "GOAL_HINT_SHULEKEEPER_API_KEY";
  const webhookSecret = "GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET";
  const webhookUrl = "GOAL_HINT_SHULEKEEPER_WEBHOOK_URL";
  const activation = [{ key: enabled, action: "set", value: "true" }];
  assert.equal(requiresOtherHostedLock(activation), true);
  for (const [profile, target, host] of [[staging, "staging", "test.goalhint.com"], [production, "production", "goalhint.com"]]) {
    const credentials = {
      [apiKey]: `skp_${"A".repeat(64)}`,
      [webhookSecret]: "synthetic-signing-key",
      [webhookUrl]: `https://${host}/api/payments/shulekeeper/webhook`,
    };
    const hosted = Object.entries(credentials).reduce((text, [key, value]) => text + `${key}=${value}\n`, profile);
    const active = patchSettings(hosted, activation).updated;
    let reads = 0;
    verifyHostedCredentials(target, activation, active, () => { reads++; return {}; });
    assert.equal(reads, 1);
    for (const key of [apiKey, webhookSecret]) {
      assert.throws(() => verifyHostedCredentials(target, activation, active, () => ({ [key]: credentials[key] })),
        { message: `${key} must differ across hosted environments.` });
    }
    for (const key of Object.keys(credentials)) {
      const clearing = [{ key, action: "clear" }];
      const incomplete = patchSettings(active, clearing).updated;
      assert.throws(() => verifyHostedCredentials(target, clearing, incomplete, () => assert.fail("Incomplete config should be rejected first")),
        { message: `${key} is required to enable ShuleKeeper.` });
    }
    const wrongHost = host === "goalhint.com" ? "test.goalhint.com" : "goalhint.com";
    assert.throws(() => verifyHostedCredentials(target, activation, active.replace(credentials[webhookUrl], `https://${wrongHost}/api/payments/shulekeeper/webhook`),
      () => assert.fail("Invalid config should be rejected first")), { message: `${webhookUrl} has an invalid value.` });
  }
});

test("unrelated settings and skipped ShuleKeeper keys do not read or lock the other profile", () => {
  const changes = [
    { key: "YOOLA_SMS_SENDER", action: "set", value: "Synthetic" },
    { key: "GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET", action: "skip" },
  ];
  const enabledProfile = production + "GOAL_HINT_SHULEKEEPER_ENABLED=true\n";
  const noRead = () => assert.fail("No credentials need cross-environment verification");
  assert.equal(requiresOtherHostedLock(changes), false);
  verifyHostedCredentials("production", changes, enabledProfile, noRead);
  for (const disable of [{ action: "set", value: "false" }, { action: "clear" }]) {
    const disabling = [{ key: "GOAL_HINT_SHULEKEEPER_ENABLED", ...disable },
      { key: "GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET", action: "clear" }];
    assert.equal(requiresOtherHostedLock(disabling), false);
    verifyHostedCredentials("production", disabling, patchSettings(enabledProfile, disabling).updated, noRead);
  }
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
