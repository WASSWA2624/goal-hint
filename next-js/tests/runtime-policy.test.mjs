import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { inspect, parseEnv, promisify } from "node:util";
import { marketRules } from "../src/domain/markets.ts";
import * as publicExports from "../src/domain/public-policy.ts";
import {
  assertOperationAllowed,
  operatingRules,
  parseRuntimePolicy,
  RuntimePolicyError,
} from "../src/server/config/runtime-policy.ts";

const { publicPolicy } = publicExports;
const execFileAsync = promisify(execFile);
const operations = ["football", "research", "ai", "private-shadow", "publication"];
const verifySyntheticEvidence = () => true;

// These invented references and tokens exercise contracts only. No fixture is
// an approval, provider account, real credential, database, or quality evidence.
const syntheticTrial = {
  NODE_ENV: "production",
  GOAL_HINT_OPERATION_SCOPE: "trial",
  GOAL_HINT_FOOTBALL_ENABLED: "true",
  API_FOOTBALL_KEY: "synthetic-football-token",
  API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS: "3900",
  GOAL_HINT_BUDGET_APPROVAL_REF: "synthetic-budget-approval",
  GOAL_HINT_FOOTBALL_PRIVATE_USE_REF: "synthetic-private-use-evidence",
  GOAL_HINT_FOOTBALL_TRIAL_REQUEST_LIMIT: "10",
};

const syntheticShadow = {
  ...syntheticTrial,
  GOAL_HINT_OPERATION_SCOPE: "shadow",
  GOAL_HINT_FOOTBALL_ACCOUNT_EVIDENCE_REF: "synthetic-account-evidence",
  GOAL_HINT_COMPETITION_IDS: "100001,100002",
  GOAL_HINT_AI_ENABLED: "true",
  AI_API_KEY: "synthetic-ai-token",
  GOAL_HINT_AI_PROVIDER: "synthetic-ai-provider",
  GOAL_HINT_AI_MODEL: "synthetic-ai-model",
  GOAL_HINT_AI_MONTHLY_BUDGET_USD_CENTS: "2000",
  GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS: "0",
  GOAL_HINT_CALIBRATION_REF: "synthetic-calibration-configuration",
  GOAL_HINT_EVIDENCE_POLICY_REF: "synthetic-evidence-policy",
  GOAL_HINT_FRESHNESS_POLICY_REF: "synthetic-freshness-policy",
  GOAL_HINT_PROBABILITY_SUM_TOLERANCE: "0.001",
  GOAL_HINT_CONSISTENCY_TOLERANCE: "0.002",
  GOAL_HINT_JOB_REQUEST_LIMIT: "5",
  GOAL_HINT_JOB_TOKEN_LIMIT: "1000",
  GOAL_HINT_JOB_TIMEOUT_SECONDS: "60",
  GOAL_HINT_SHADOW_MAX_JOBS: "3",
  GOAL_HINT_SHADOW_BUDGET_USD_CENTS: "100",
  GOAL_HINT_SHADOW_PROTOCOL_REF: "synthetic-private-shadow-protocol",
  GOAL_HINT_PIPELINE_INTEGRITY_REF: "synthetic-pipeline-integrity-evidence",
};

const syntheticProduction = {
  ...syntheticShadow,
  GOAL_HINT_OPERATION_SCOPE: "production",
  GOAL_HINT_FOOTBALL_PUBLIC_RIGHTS_REF: "synthetic-display-rights-evidence",
  GOAL_HINT_QUALITY_QUALIFICATION_REF: "synthetic-quality-qualification",
  GOAL_HINT_RELEASE_APPROVAL_REF: "synthetic-release-approval",
};

const syntheticResearch = {
  GOAL_HINT_RESEARCH_ENABLED: "true",
  RESEARCH_API_KEY: "synthetic-research-token",
  GOAL_HINT_RESEARCH_PROVIDER: "synthetic-research-provider",
  GOAL_HINT_RESEARCH_LICENSE_REF: "synthetic-research-license",
  GOAL_HINT_RESEARCH_MONTHLY_BUDGET_USD_CENTS: "500",
};

function policyError(action, fields = []) {
  let caught;
  assert.throws(action, (error) => {
    assert.ok(error instanceof RuntimePolicyError);
    assert.equal(error.name, "RuntimePolicyError");
    assert.ok(error.issues.length > 0);
    for (const issue of error.issues) {
      assert.ok(issue.field.length > 0);
      assert.ok(issue.reason.length > 0);
      assert.ok(error.message.includes(issue.field));
      assert.ok(error.message.includes(issue.reason));
    }
    for (const field of fields) {
      assert.ok(error.issues.some((issue) => issue.field === field), `${field}: ${error.message}`);
    }
    caught = error;
    return true;
  });
  return caught;
}

function assertDeepFrozen(value) {
  if (value === null || typeof value !== "object") return;
  assert.ok(Object.isFrozen(value));
  for (const child of Object.values(value)) assertDeepFrozen(child);
}

test("the pre-match batch is opt-in for the production deployment, including its stored-only publisher", () => {
  const config = { GOAL_HINT_PRE_MATCH_BATCH_ENABLED: "true", GOAL_HINT_PRE_MATCH_BATCH_EXCEPTION_DATE: "2026-12-05",
    GOAL_HINT_PRE_MATCH_BATCH_PROCESS_RESERVE_MINUTES: "60" };
  const production = { ...syntheticProduction, ...config, GOAL_HINT_DEPLOYMENT_ENVIRONMENT: "production" };
  assert.deepEqual(parseRuntimePolicy(production).choices.preMatchBatch,
    { enabled: true, exceptionDate: "2026-12-05", processReserveMinutes: 60 });
  assert.equal(parseRuntimePolicy({ ...production, GOAL_HINT_DEPLOYMENT_ENVIRONMENT: "staging" }).choices.preMatchBatch.enabled, false);
  const storedPublisher = { ...config, NODE_ENV: "production", GOAL_HINT_DEPLOYMENT_ENVIRONMENT: "production",
    GOAL_HINT_OPERATION_SCOPE: "disabled" };
  assert.equal(parseRuntimePolicy(storedPublisher).choices.preMatchBatch.enabled, true);
  assert.equal(parseRuntimePolicy({ ...config, GOAL_HINT_DEPLOYMENT_ENVIRONMENT: "production" }).choices.preMatchBatch.enabled, false);
  assert.equal(parseRuntimePolicy({ ...production, GOAL_HINT_PRE_MATCH_BATCH_ENABLED: "false" }).choices.preMatchBatch.enabled, false);
  policyError(() => parseRuntimePolicy({ ...production, GOAL_HINT_PRE_MATCH_BATCH_EXCEPTION_DATE: "2026-02-29" }),
    ["GOAL_HINT_PRE_MATCH_BATCH_EXCEPTION_DATE"]);
  policyError(() => parseRuntimePolicy({ ...production, GOAL_HINT_PRE_MATCH_BATCH_PROCESS_RESERVE_MINUTES: "0" }),
    ["GOAL_HINT_PRE_MATCH_BATCH_PROCESS_RESERVE_MINUTES"]);
});

test("legacy receiving wallet variables are ignored and optional support numbers still normalize independently", () => {
  const identity = parseRuntimePolicy({
    GOAL_HINT_MTN_MOMO_NUMBER: "obsolete value", GOAL_HINT_AIRTEL_MONEY_NAME: "OLD PAYEE",
    GOAL_HINT_CUSTOMER_SUPPORT_NUMBER: "+44 7946 001234", GOAL_HINT_CUSTOMER_SUPPORT_WHATSAPP_NUMBER: "254712345678",
  }).choices.subscriptionIdentity;
  assert.deepEqual(identity, { contactPhone: "447946001234", whatsappPhone: "254712345678" });
  assertDeepFrozen(identity);
  const supportOnly = parseRuntimePolicy({ GOAL_HINT_CUSTOMER_SUPPORT_NUMBER: "0700000902" }).choices.subscriptionIdentity;
  assert.equal(supportOnly.contactPhone, "256700000902");
  assert.equal(supportOnly.whatsappPhone, null);
});

test("invalid support configuration is rejected without echoing the value", () => {
  const field = "GOAL_HINT_CUSTOMER_SUPPORT_WHATSAPP_NUMBER", value = "invalid-private-number";
  const error = policyError(() => parseRuntimePolicy({ [field]: value }), [field]);
  assert.ok(!error.message.includes(value));
});

test("shadow feature switches are recognized and strictly boolean", () => {
  const flags = {
    GOAL_HINT_CROSS_MARKET_CANDIDATE_ENABLED: "false",
    GOAL_HINT_DIXON_COLES_ENABLED: "false",
    GOAL_HINT_HIGH_PRICE_SHADOW_ENABLED: "false",
  };
  assert.doesNotThrow(() => parseRuntimePolicy(flags));
  policyError(() => parseRuntimePolicy({ ...flags, GOAL_HINT_DIXON_COLES_ENABLED: "yes" }),
    ["GOAL_HINT_DIXON_COLES_ENABLED"]);
});

test("public exports expose only the immutable browser-safe product projection", () => {
  assert.deepEqual(Object.keys(publicExports), ["publicPolicy"]);
  assert.deepEqual(Object.keys(publicPolicy).sort(), [
    "access", "defaultLocale", "features", "locales", "markets", "matchPeriod", "name", "origin",
    "predictionWindowDays", "reportingTimeZone", "theme", "totalGoalsLine",
  ].sort());
  assertDeepFrozen(publicPolicy);
  assert.throws(() => { publicPolicy.features.exactScores = true; }, TypeError);
  assert.throws(() => { publicPolicy.locales.push("fr"); }, TypeError);
});

test("consumers cannot mutate shared limits or enable request-triggered predictions", () => {
  const first = parseRuntimePolicy({});
  const second = parseRuntimePolicy({});
  assert.equal(first.rules, operatingRules);
  assert.equal(second.rules, operatingRules);
  assertDeepFrozen(operatingRules);
  const approvedCeiling = operatingRules.football.monthlyPayableCeilingUsdCents;
  assert.throws(() => { first.rules.football.monthlyPayableCeilingUsdCents = approvedCeiling + 1; }, TypeError);
  assert.throws(() => { first.rules.forecasts.visitorRequestsTriggerPredictions = true; }, TypeError);
  assert.equal(second.rules.football.monthlyPayableCeilingUsdCents, approvedCeiling);
  assert.equal(second.rules.forecasts.visitorRequestsTriggerPredictions, false);
  policyError(() => parseRuntimePolicy({ API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS: String(approvedCeiling + 1) }), ["API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS"]);
});

test("the complete documented environment example parses safely without approvals or credentials", async () => {
  const source = await readFile(new URL("../.env.example", import.meta.url), "utf8");
  const env = parseEnv(source);
  const documentedKeys = new Set([
    ...Object.keys(syntheticProduction), ...Object.keys(syntheticResearch),
    "DATABASE_URL", "TEST_DATABASE_URL", "MIGRATION_DATABASE_URL", "GOAL_HINT_DATABASE_ENABLED",
    "GOAL_HINT_DATABASE_CONNECTION_MODE", "GOAL_HINT_DATABASE_POOL_LIMIT", "GOAL_HINT_DATABASE_CONNECT_TIMEOUT_MS",
    "GOAL_HINT_DATABASE_ACQUIRE_TIMEOUT_MS", "GOAL_HINT_DATABASE_IDLE_TIMEOUT_SECONDS", "GOAL_HINT_DATABASE_TLS_MODE", "GOAL_HINT_DATABASE_TLS_CA_FILE",
    "GOAL_HINT_DATABASE_ACCESS_REF",
    "GOAL_HINT_CUSTOMER_SUPPORT_NUMBER", "GOAL_HINT_CUSTOMER_SUPPORT_WHATSAPP_NUMBER",
    "GOAL_HINT_DEPLOYMENT_ENVIRONMENT", "GOAL_HINT_TRUSTED_PROXY_CIDRS",
    "GOAL_HINT_ANDROID_APP_LINK_SHA256", "GOAL_HINT_IOS_APP_LINK_TEAM_ID",
    "GOAL_HINT_APP_DOWNLOADS_ROOT", "GOAL_HINT_ANDROID_PLAY_STORE_URL", "GOAL_HINT_ANDROID_PLAY_STORE_VERSION", "GOAL_HINT_ANDROID_PLAY_STORE_BUILD",
    "GOAL_HINT_BOOKING_DAILY_CREDITS", "GOAL_HINT_BOOKING_MONTHLY_CREDITS", "GOAL_HINT_BOOKING_RESERVE_CREDITS",
    "GOAL_HINT_IOS_DISTRIBUTION_URL", "GOAL_HINT_IOS_DISTRIBUTION_VERSION", "GOAL_HINT_IOS_DISTRIBUTION_BUILD",
    "GOAL_HINT_FOOTBALL_EXISTING_PREPAID", "GOAL_HINT_ODDS_IMPORT_ENABLED", "GOAL_HINT_ODDS_BOOKMAKER_ID",
    "GOAL_HINT_ODDS_BOOKMAKER_FALLBACK_IDS", "GOAL_HINT_ODDS_BOOKMAKER_SCOPE", "GOAL_HINT_FOOTBALL_ODDS_RIGHTS_REF",
    "GOAL_HINT_TEAM_CODES_IMPORT_ENABLED", "GOAL_HINT_LIVE_DETAILS_ENABLED", "GOAL_HINT_HISTORY_IMPORT_ENABLED",
    "GOAL_HINT_FOOTBALL_RESPONSE_ARCHIVE_ENABLED", "GOAL_HINT_COORDINATED_FOOTBALL_ENABLED", "GOAL_HINT_FOOTBALL_FORECAST_CONCURRENCY", "GOAL_HINT_AI_BILLING_MODE",
    "GOAL_HINT_MANAGE_BET_CODES_API_KEY",
    "GOAL_HINT_FIXTURE_UNION", "GOAL_HINT_CATALOGUE_APPROVALS", "GOAL_HINT_ADMIN_BOOKING", "GOAL_HINT_EARLY_PREPARATION",
    "GOAL_HINT_ROLLING_PUBLICATION_HOURS", "GOAL_HINT_SLIP_AI_SHADOW", "GOAL_HINT_SLIP_AI_ASSIST",
    "GOAL_HINT_SLIP_AI_KEY", "GOAL_HINT_CONTEXT_RISK", "GOAL_HINT_COUNTRY_PRICING", "GOAL_HINT_WORKER_SETTINGS",
    "GOAL_HINT_PRE_MATCH_BATCH_ENABLED", "GOAL_HINT_PRE_MATCH_BATCH_EXCEPTION_DATE", "GOAL_HINT_PRE_MATCH_BATCH_PROCESS_RESERVE_MINUTES",
    "GOAL_HINT_FOOTBALL_REQUESTS_PER_SECOND", "GOAL_HINT_FOOTBALL_REQUESTS_PER_MINUTE",
    "GOAL_HINT_FOOTBALL_ACTIVE_POLL_SECONDS", "GOAL_HINT_FOOTBALL_APPROACH_POLL_SECONDS", "GOAL_HINT_FOOTBALL_IDLE_POLL_SECONDS",
    "GOAL_HINT_FOOTBALL_LIVE_STATISTICS_SECONDS", "GOAL_HINT_FOOTBALL_LINEUP_LEAD_MINUTES", "GOAL_HINT_FOOTBALL_LINEUP_POLL_MINUTES",
    "GOAL_HINT_ODDS_SWEEP_HOURS", "GOAL_HINT_ODDS_RECONCILIATION_MINUTES",
    "GOAL_HINT_OFFICIAL_MIN_CONFIDENCE", "GOAL_HINT_OFFICIAL_ODDS_FRESH_MINUTES",
    "GOAL_HINT_CROSS_MARKET_CANDIDATE_ENABLED", "GOAL_HINT_DIXON_COLES_ENABLED", "GOAL_HINT_HIGH_PRICE_SHADOW_ENABLED",
    "GOAL_HINT_FORECAST_SOURCE_ORDER", "GOAL_HINT_API_PREDICTION_FALLBACK_ENABLED", "GOAL_HINT_RESEARCH_HOSTS",
    "GOAL_HINT_ANALYTICS_ENABLED", "GOAL_HINT_ANALYTICS_SECRET", "GOAL_HINT_ANALYTICS_RETENTION_DAYS", "GOAL_HINT_ANALYTICS_GEO_SOURCE",
    // Administrator credentials are private configuration and do not grant provider capabilities.
    "GOAL_HINT_ADMIN_PHONES", "GOAL_HINT_ADMIN_PASSWORD",
    // Member messaging credentials do not grant football, research, AI or publication capabilities.
    "YOOLA_SMS_API_KEY", "YOOLA_SMS_SENDER",
    "GOAL_HINT_FLUTTERWAVE_ACCOUNT_ID",
    "GOAL_HINT_FLUTTERWAVE_PUBLIC_KEY", "GOAL_HINT_FLUTTERWAVE_SECRET_KEY", "GOAL_HINT_FLUTTERWAVE_ENCRYPTION_KEY",
    "GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET", "GOAL_HINT_FLUTTERWAVE_WEBHOOK_URL",
    "GOAL_HINT_SHULEKEEPER_ENABLED", "GOAL_HINT_SHULEKEEPER_API_KEY", "GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET", "GOAL_HINT_SHULEKEEPER_WEBHOOK_URL",
  ]);
  for (const key of ["NODE_ENV", "GOAL_HINT_PROBABILITY_SUM_TOLERANCE", "GOAL_HINT_CONSISTENCY_TOLERANCE"]) documentedKeys.delete(key);
  assert.deepEqual(Object.keys(env).sort(), [...documentedKeys].sort());
  const policy = parseRuntimePolicy(env);
  assert.equal(policy.scope, "disabled");
  assert.ok(Object.values(policy.capabilities).every((value) => value === false));
  assert.ok(Object.values(policy.secrets).every((value) => value === null));
  assert.deepEqual(policy.shulekeeper, { mode: "sandbox", apiKey: null, webhookSecret: null, webhookUrl: null, checkoutReady: false });
  function assertUnresolved(value) {
    if (value !== null && typeof value === "object") {
      for (const child of Object.values(value)) assertUnresolved(child);
    } else {
      assert.equal(value, null);
    }
  }
  const { database, probabilitySumTolerance, consistencyTolerance, bookingBudget, odds, teamCodes, liveDetails, historyImport,
    footballResponseArchive, coordinatedFootball, preMatchBatch, officialBestPick, footballScheduler, budgets, analytics, forecasts, football,
    ...unresolvedChoices } = policy.choices;
  assert.deepEqual(forecasts, { sourceOrder: "ai-first", apiFallbackEnabled: false, aiPromotionRef: null, sparsePriorCohorts: [] });
  assert.deepEqual(officialBestPick, { minimumConfidence: 50, minimumWinProbability: 0.5, probabilityTieTolerance: 0, quoteFreshnessMs: 43_200_000 });
  assert.deepEqual(parseRuntimePolicy({ ...env, GOAL_HINT_OFFICIAL_MIN_ODDS: "2.00" }).choices.officialBestPick, officialBestPick);
  assert.deepEqual(parseRuntimePolicy({ ...env, GOAL_HINT_OFFICIAL_PROBABILITY_TIE_BP: "100" }).choices.officialBestPick, officialBestPick);
  assert.deepEqual(footballScheduler, {
    secondLimit: 10, minuteLimit: 600, activePollMs: 10_000, approachPollMs: 60_000, idlePollMs: 300_000,
    liveStatisticsMs: 60_000, lineupLeadMs: 5_400_000, lineupIntervalMs: 900_000, oddsSweepMs: 10_800_000, oddsReconciliationMs: 900_000,
  });
  // Consent-gated analytics is on by default but has no credentials, secret or retention override until configured.
  assert.deepEqual(analytics, { enabled: true, adminUsername: null, retentionDays: null, geoSource: "timezone" });
  const { aiBillingMode, ...unresolvedBudgets } = budgets;
  assert.equal(aiBillingMode, "capped");
  assert.deepEqual(bookingBudget, { daily: 0, monthly: 0, reserve: 2 });
  const { existingPrepaid, ...unresolvedFootball } = football;
  assert.equal(existingPrepaid, false);
  assertUnresolved({ ...unresolvedChoices, budgets: unresolvedBudgets, football: unresolvedFootball });
  // Odds imports default off, with no bookmaker or display-rights reference assumed (052).
  assert.deepEqual(odds, { enabled: false, bookmakerId: null, fallbackBookmakerIds: [], bookmakerScope: "primary", rightsRef: null });
  // Team codes are on by default; the live runner's spare-quota gate still keeps them off on Free and slow plans.
  assert.deepEqual(teamCodes, { enabled: true });
  assert.deepEqual(liveDetails, { enabled: false });
  assert.deepEqual(historyImport, { enabled: false });
  assert.deepEqual(footballResponseArchive, { enabled: false });
  assert.deepEqual(coordinatedFootball, { enabled: false, forecastConcurrency: 1 });
  assert.deepEqual(preMatchBatch, { enabled: false, exceptionDate: null, processReserveMinutes: 45 });
  assert.equal(probabilitySumTolerance, marketRules.probabilitySumTolerance);
  assert.equal(consistencyTolerance, marketRules.consistencyTolerance);
  assert.deepEqual(database, {
    connectionMode: null, poolLimit: null, connectTimeoutMs: 5000, acquireTimeoutMs: 10000,
    idleTimeoutSeconds: 30, tlsMode: null, tlsCaFile: null, accessRef: null,
  });
  for (const operation of ["database", "database-migration", ...operations]) {
    policyError(() => assertOperationAllowed(policy, operation, verifySyntheticEvidence));
  }
});

test("disabled defaults keep unresolved choices explicit in every deployment mode", () => {
  for (const mode of ["development", "production", "test"]) {
    const env = { NODE_ENV: mode };
    const policy = parseRuntimePolicy(env);
    assert.equal(policy.mode, mode);
    assert.equal(policy.scope, "disabled");
    assert.equal(policy.public, publicPolicy);
    assert.equal(policy.rules, operatingRules);
    assert.deepEqual(policy.capabilities, { database: false, football: false, ai: false, research: false });
    assert.ok(Object.values(policy.secrets).every((value) => value === null));
    assert.equal(policy.choices.competitionIds, null);
    assert.equal(policy.choices.budgets.aiMonthlyUsdCents, null);
    assert.equal(policy.choices.budgets.researchMonthlyUsdCents, null);
    assert.equal(policy.choices.budgets.infrastructureMonthlyUsdCents, null);
    assert.equal(policy.choices.qualityQualificationRef, null);
    assert.equal(policy.choices.releaseApprovalRef, null);
    assert.equal(policy.choices.probabilitySumTolerance, marketRules.probabilitySumTolerance);
    assert.equal(policy.choices.consistencyTolerance, marketRules.consistencyTolerance);
    assert.equal(policy.rules.forecasts.ruleVersion, marketRules.ruleVersion);
    assertDeepFrozen(policy);
    assert.deepEqual(env, { NODE_ENV: mode });
    for (const operation of ["database", "database-migration", ...operations]) {
      policyError(() => assertOperationAllowed(policy, operation));
    }
  }
  assert.equal(parseRuntimePolicy({}).mode, "development");
  assert.equal(parseRuntimePolicy({ GOAL_HINT_AI_PROVIDER: "   " }).choices.ai.provider, null);
});

test("optional AI publication defaults to AI-first without claiming accuracy promotion; baseline survives no key", () => {
  const production = parseRuntimePolicy(syntheticProduction);
  assert.equal(production.choices.forecasts.sourceOrder, "ai-first");
  assert.equal(production.rules.forecasts.defaultSourceOrder, "ai-first");
  assert.equal(production.rules.forecasts.primary, "ai");
  assert.equal(production.rules.forecasts.fallback, "api-football");
  assert.equal(production.rules.forecasts.publishShadowForecasts, false);
  assertOperationAllowed(production, "publication", verifySyntheticEvidence);
  assertOperationAllowed(production, "publication", (_reference, requirement) => requirement !== "ai-promotion");
  policyError(() => parseRuntimePolicy({ ...syntheticProduction, GOAL_HINT_FORECAST_SOURCE_ORDER: "ai-only" }), ["GOAL_HINT_FORECAST_SOURCE_ORDER"]);
  const off = parseRuntimePolicy({ ...syntheticProduction, AI_API_KEY: undefined });
  assert.equal(off.capabilities.ai, false);
  assertOperationAllowed(off, "publication", (_reference, requirement) => !["ai-promotion", "calibration-configuration"].includes(requirement));
  assert.equal(parseRuntimePolicy({ ...syntheticProduction, GOAL_HINT_FORECAST_SOURCE_ORDER: "provider-first" }).choices.forecasts.sourceOrder, "provider-first");
  assert.equal(production.choices.forecasts.apiFallbackEnabled, false);
  assert.equal(parseRuntimePolicy({ ...syntheticProduction, GOAL_HINT_API_PREDICTION_FALLBACK_ENABLED: "true" }).choices.forecasts.apiFallbackEnabled, true);
  policyError(() => parseRuntimePolicy({ ...syntheticProduction, GOAL_HINT_API_PREDICTION_FALLBACK_ENABLED: "off" }), ["GOAL_HINT_API_PREDICTION_FALLBACK_ENABLED"]);
});

test("approved market tolerances cannot drift through environment overrides", () => {
  for (const [field, choice, approved, alternatives] of [
    ["GOAL_HINT_PROBABILITY_SUM_TOLERANCE", "probabilitySumTolerance", "0.001", ["0.0001", "0.002", "0.1"]],
    ["GOAL_HINT_CONSISTENCY_TOLERANCE", "consistencyTolerance", "0.002", ["0.001", "0.003", "0.1"]],
  ]) {
    for (const value of [undefined, "", "   ", approved, approved + "0"]) {
      const policy = parseRuntimePolicy({ [field]: value });
      assert.equal(policy.choices[choice], Number(approved));
    }
    for (const value of alternatives) {
      for (const mode of ["development", "test", "production"]) {
        const error = policyError(() => parseRuntimePolicy({ NODE_ENV: mode, [field]: value }), [field]);
        assert.match(error.issues.find((issue) => issue.field === field).reason, /approved market rule version/);
      }
      policyError(() => parseRuntimePolicy({ ...syntheticProduction, [field]: value }), [field]);
    }
  }
  const production = parseRuntimePolicy({
    ...syntheticProduction,
    GOAL_HINT_PROBABILITY_SUM_TOLERANCE: undefined,
    GOAL_HINT_CONSISTENCY_TOLERANCE: undefined,
  });
  assert.equal(production.choices.probabilitySumTolerance, 0.001);
  assert.equal(production.choices.consistencyTolerance, 0.002);
  policyError(() => assertOperationAllowed(production, "publication"), ["GOAL_HINT_RELEASE_APPROVAL_REF"]);
  assert.doesNotThrow(() => assertOperationAllowed(production, "publication", verifySyntheticEvidence));
});

test("malformed settings reject booleans, money, counts, IDs, tolerances and URLs", () => {
  const invalid = [
    ["NODE_ENV", ["staging", ""]],
    ["GOAL_HINT_OPERATION_SCOPE", ["live", ""]],
    ["GOAL_HINT_AI_ENABLED", ["1", "TRUE", "yes", " true ", ""]],
    ["GOAL_HINT_AI_MONTHLY_BUDGET_USD_CENTS", ["1.5", "-1", "1e3", "Infinity", "NaN", "01", "9007199254740992"]],
    ["API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS", ["4501", "45.00"]],
    ["GOAL_HINT_JOB_TIMEOUT_SECONDS", ["0", "-1", "1.5", "Infinity"]],
    ["GOAL_HINT_COMPETITION_IDS", ["1,1", "0", "1,0", "1, 2", "1,", "1.5", "9007199254740992"]],
    ["GOAL_HINT_PROBABILITY_SUM_TOLERANCE", ["0", "1", "-0.1", "1.01", "Infinity", "NaN", "1e-4", ".01"]],
    ["GOAL_HINT_CONSISTENCY_TOLERANCE", ["0", "1", "0.000" + "0".repeat(400) + "1"]],
    ["DATABASE_URL", ["https://synthetic.invalid/db", "mysql:///db", "mysql://synthetic.invalid/", "synthetic-database-url"]],
    ["TEST_DATABASE_URL", ["file:///synthetic.db", "mysql://synthetic.invalid/"]],
    ["MIGRATION_DATABASE_URL", ["https://synthetic.invalid/db", "mysql:///db"]],
    ["GOAL_HINT_DATABASE_CONNECTION_MODE", ["proxy", "pool", "synthetic-connection-mode"]],
    ["GOAL_HINT_DATABASE_POOL_LIMIT", ["0", "-1", "1.5", "9007199254740992"]],
    ["GOAL_HINT_DATABASE_CONNECT_TIMEOUT_MS", ["0", "-1", "1.5", "Infinity", "2147483648", "9007199254740992"]],
    ["GOAL_HINT_DATABASE_ACQUIRE_TIMEOUT_MS", ["0", "-1", "1.5", "Infinity", "2147483648", "9007199254740992"]],
    ["GOAL_HINT_DATABASE_IDLE_TIMEOUT_SECONDS", ["0", "-1", "1.5", "Infinity", "2147484", "9007199254740992"]],
    ["GOAL_HINT_DATABASE_TLS_MODE", ["insecure", "optional", "false"]],
    ["API_FOOTBALL_KEY", ["synthetic token", "synthetic\ntoken"]],
    ["GOAL_HINT_AI_PROVIDER", ["synthetic\nprovider", "synthetic\0provider"]],
  ];
  for (const [field, values] of invalid) {
    for (const value of values) policyError(() => parseRuntimePolicy({ [field]: value }), [field]);
  }
});

test("database settings accept MySQL targets and reject former PostgreSQL protocols without leaking credentials", () => {
  const sentinel = "synthetic-database-protocol-password-sentinel";
  for (const [field, secretKey] of [
    ["DATABASE_URL", "databaseUrl"], ["TEST_DATABASE_URL", "testDatabaseUrl"], ["MIGRATION_DATABASE_URL", "migrationDatabaseUrl"],
  ]) {
    const mysqlUrl = `mysql://synthetic:${sentinel}@synthetic.invalid:3306/synthetic_main`;
    const policy = parseRuntimePolicy({ [field]: mysqlUrl });
    assert.equal(policy.secrets[secretKey].read(), mysqlUrl);
    for (const protocol of ["postgres", "postgresql"]) {
      const error = policyError(() => parseRuntimePolicy({
        [field]: `${protocol}://synthetic:${sentinel}@synthetic.invalid:5432/synthetic_main`,
      }), [field]);
      for (const output of [error.message, error.stack, JSON.stringify(error), inspect(error, { depth: null })]) {
        assert.ok(!output.includes(sentinel));
      }
    }
  }
});

test("database acquisition timeout must leave time for connection establishment", () => {
  for (const acquisition of ["4999", "5000"]) {
    policyError(() => parseRuntimePolicy({
      GOAL_HINT_DATABASE_CONNECT_TIMEOUT_MS: "5000", GOAL_HINT_DATABASE_ACQUIRE_TIMEOUT_MS: acquisition,
    }), ["GOAL_HINT_DATABASE_ACQUIRE_TIMEOUT_MS"]);
  }
  const policy = parseRuntimePolicy({
    GOAL_HINT_DATABASE_CONNECT_TIMEOUT_MS: "250", GOAL_HINT_DATABASE_ACQUIRE_TIMEOUT_MS: "500",
  });
  assert.equal(policy.choices.database.connectTimeoutMs, 250);
  assert.equal(policy.choices.database.acquireTimeoutMs, 500);
});

test("feature flags cannot silently extend the approved launch", () => {
  for (const field of ["GOAL_HINT_ADS_ENABLED", "GOAL_HINT_DARK_MODE_ENABLED", "GOAL_HINT_EXACT_SCORES_ENABLED"]) {
    policyError(() => parseRuntimePolicy({ [field]: "true" }), [field]);
    assert.equal(parseRuntimePolicy({ [field]: "false" }).public.features.exactScores, false);
  }
  policyError(() => parseRuntimePolicy({ GOAL_HINT_LOCALES: "en,fr" }), ["GOAL_HINT_LOCALES"]);
  // Provider odds stay unpublished until the owner records display rights (OP-36).
  assert.equal(publicPolicy.features.providerOdds, false);
});

test("odds imports default off, need one documented bookmaker and never assume display rights", () => {
  assert.equal(parseRuntimePolicy({}).choices.odds.enabled, false);
  policyError(() => parseRuntimePolicy({ GOAL_HINT_ODDS_IMPORT_ENABLED: "true" }), ["GOAL_HINT_ODDS_BOOKMAKER_ID"]);
  for (const value of ["0", "-1", "1.5", "eight"]) policyError(() => parseRuntimePolicy({ GOAL_HINT_ODDS_BOOKMAKER_ID: value }), ["GOAL_HINT_ODDS_BOOKMAKER_ID"]);
  policyError(() => parseRuntimePolicy({ GOAL_HINT_ODDS_IMPORT_ENABLED: "yes" }), ["GOAL_HINT_ODDS_IMPORT_ENABLED"]);
  policyError(() => parseRuntimePolicy({ GOAL_HINT_ODDS_BOOKMAKER_SCOPE: "any" }), ["GOAL_HINT_ODDS_BOOKMAKER_SCOPE"]);
  policyError(() => parseRuntimePolicy({ GOAL_HINT_ODDS_IMPORT_ENABLED: "true", GOAL_HINT_ODDS_BOOKMAKER_SCOPE: "all" }), ["GOAL_HINT_ODDS_BOOKMAKER_ID"]);
  const enabled = parseRuntimePolicy({ GOAL_HINT_ODDS_IMPORT_ENABLED: "true", GOAL_HINT_ODDS_BOOKMAKER_ID: "8",
    GOAL_HINT_FOOTBALL_ODDS_RIGHTS_REF: "synthetic-odds-rights" });
  assert.deepEqual(enabled.choices.odds, { enabled: true, bookmakerId: 8, fallbackBookmakerIds: [], bookmakerScope: "primary", rightsRef: "synthetic-odds-rights" });
  assert.deepEqual(parseRuntimePolicy({ GOAL_HINT_ODDS_BOOKMAKER_SCOPE: "all" }).choices.odds,
    { enabled: false, bookmakerId: null, fallbackBookmakerIds: [], bookmakerScope: "all", rightsRef: null });
  assert.deepEqual(parseRuntimePolicy({ GOAL_HINT_ODDS_BOOKMAKER_FALLBACK_IDS: "9,2,17" }).choices.odds.fallbackBookmakerIds, [9, 2, 17]);
  for (const value of ["0,2", "2,2", "2,", "4294967296", "9007199254740993"]) {
    policyError(() => parseRuntimePolicy({ GOAL_HINT_ODDS_BOOKMAKER_FALLBACK_IDS: value }), ["GOAL_HINT_ODDS_BOOKMAKER_FALLBACK_IDS"]);
  }
  policyError(() => parseRuntimePolicy({ GOAL_HINT_ODDS_BOOKMAKER_ID: "8", GOAL_HINT_ODDS_BOOKMAKER_FALLBACK_IDS: "9,8" }),
    ["GOAL_HINT_ODDS_BOOKMAKER_FALLBACK_IDS"]);
  assert.equal(enabled.public.features.providerOdds, false);
});

test("team-code imports default on, turn off only with false and accept nothing else", () => {
  assert.deepEqual(parseRuntimePolicy({}).choices.teamCodes, { enabled: true });
  assert.deepEqual(parseRuntimePolicy({ GOAL_HINT_TEAM_CODES_IMPORT_ENABLED: "true" }).choices.teamCodes, { enabled: true });
  assert.deepEqual(parseRuntimePolicy({ GOAL_HINT_TEAM_CODES_IMPORT_ENABLED: "false" }).choices.teamCodes, { enabled: false });
  for (const value of ["yes", "0", "TRUE", ""]) {
    policyError(() => parseRuntimePolicy({ GOAL_HINT_TEAM_CODES_IMPORT_ENABLED: value }), ["GOAL_HINT_TEAM_CODES_IMPORT_ENABLED"]);
  }
});

test("unknown policy keys and public environment overrides fail without exposing their values", () => {
  for (const [key, field] of [["GOAL_HINT_SYNTHETIC_TYPO", "GOAL_HINT_*"], ["NEXT_PUBLIC_AI_API_KEY", "NEXT_PUBLIC_*"]]) {
    const sentinel = "synthetic-unknown-setting-secret-sentinel";
    const error = policyError(() => parseRuntimePolicy({ [key]: sentinel }), [field]);
    for (const output of [error.message, error.stack, JSON.stringify(error), inspect(error)]) {
      assert.ok(!output.includes(sentinel));
    }
  }
  assert.equal(parseRuntimePolicy({ SYNTHETIC_UNRELATED_SYSTEM_SETTING: "ignored" }).scope, "disabled");
});

test("secret serialization and validation errors stay redacted while explicit reads work", () => {
  const sentinels = ["synthetic-football-secret-sentinel", "synthetic-ai-secret-sentinel", "synthetic-research-secret-sentinel"];
  const databaseSentinels = ["synthetic-database-password-sentinel", "synthetic-test-database-password-sentinel", "synthetic-migration-database-password-sentinel"];
  const smsSentinels = ["synthetic-sms-token-sentinel", "synthetic-sms-user-sentinel", "synthetic-sms-password-sentinel"];
  const whatsappSentinel = "synthetic-whatsapp-access-token-sentinel";
  const adminSentinel = "256700009999";
  const adminPassword = "synthetic-admin-password-sentinel", retiredAdminHash = "synthetic-retired-admin-hash-sentinel";
  const policy = parseRuntimePolicy({
    API_FOOTBALL_KEY: sentinels[0], AI_API_KEY: sentinels[1], RESEARCH_API_KEY: sentinels[2],
    DATABASE_URL: `mysql://synthetic:${databaseSentinels[0]}@synthetic.invalid/synthetic_main`,
    TEST_DATABASE_URL: `mysql://synthetic:${databaseSentinels[1]}@synthetic.invalid/synthetic_test`,
    MIGRATION_DATABASE_URL: `mysql://synthetic-migrator:${databaseSentinels[2]}@synthetic.invalid/synthetic_main`,
    GOAL_HINT_SMS_GATEWAY_URL: "https://sms.synthetic.invalid/api/3rdparty/v1/messages",
    GOAL_HINT_SMS_TOKEN: smsSentinels[0], GOAL_HINT_SMS_USERNAME: smsSentinels[1], GOAL_HINT_SMS_PASSWORD: smsSentinels[2],
    GOAL_HINT_WHATSAPP_ACCESS_TOKEN: whatsappSentinel, GOAL_HINT_WHATSAPP_PHONE_NUMBER_ID: "123456789012345",
    GOAL_HINT_WHATSAPP_TEMPLATE_NAME: "goal_hint_verification", GOAL_HINT_WHATSAPP_TEMPLATE_LANGUAGE: "en_US",
    GOAL_HINT_WHATSAPP_API_VERSION: "v25.0",
    GOAL_HINT_ADMIN_PHONES: JSON.stringify([adminSentinel]),
    GOAL_HINT_ADMIN_PASSWORD: adminPassword, GOAL_HINT_ADMIN_PASSWORD_HASH: retiredAdminHash,
  });
  assert.equal(policy.secrets.footballKey.read(), sentinels[0]);
  assert.equal(policy.secrets.aiKey.read(), sentinels[1]);
  assert.equal(policy.secrets.researchKey.read(), sentinels[2]);
  assert.ok(!Object.keys(policy.secrets).some((key) => /^(sms|whatsapp)/u.test(key)), "Retired delivery configuration is not retained.");
  assert.equal(policy.secrets.adminPhones.read(), JSON.stringify([adminSentinel]));
  assert.equal(policy.secrets.adminPassword.read(), adminPassword);
  assert.ok(!Object.hasOwn(policy.secrets, "adminPasswordHash"));
  for (const [index, key] of ["databaseUrl", "testDatabaseUrl", "migrationDatabaseUrl"].entries()) {
    assert.ok(policy.secrets[key].read().includes(databaseSentinels[index]));
  }
  for (const output of [JSON.stringify(policy), inspect(policy, { depth: null }), String(policy.secrets.footballKey)]) {
    for (const sentinel of [...sentinels, ...databaseSentinels, ...smsSentinels, whatsappSentinel, adminSentinel, adminPassword, retiredAdminHash]) assert.ok(!output.includes(sentinel));
  }
  assert.equal(JSON.parse(JSON.stringify(policy)).secrets.aiKey, "[REDACTED]");

  const malformedSentinel = "synthetic-malformed-secret-sentinel";
  for (const url of [
    `https://synthetic:${malformedSentinel}@synthetic.invalid/synthetic_main`,
    `synthetic-invalid-url-${malformedSentinel}`,
  ]) {
    const error = policyError(() => parseRuntimePolicy({
      API_FOOTBALL_KEY: `${malformedSentinel} invalid`, DATABASE_URL: url,
    }), ["API_FOOTBALL_KEY", "DATABASE_URL"]);
    for (const output of [error.message, error.stack, JSON.stringify(error), inspect(error, { depth: null })]) {
      assert.ok(!output.includes(malformedSentinel));
    }
    assertDeepFrozen(error.issues);
  }
});

test("Flutterwave recognizes only environment-bound credentials and keeps all settings private", () => {
  const placeholders = {
    GOAL_HINT_FLUTTERWAVE_PUBLIC_KEY: "synthetic-public-key",
    GOAL_HINT_FLUTTERWAVE_SECRET_KEY: "synthetic-secret-key",
    GOAL_HINT_FLUTTERWAVE_ENCRYPTION_KEY: "synthetic-encryption-key",
    GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET: "synthetic-webhook-secret",
    GOAL_HINT_FLUTTERWAVE_WEBHOOK_URL: "https://synthetic.invalid/webhook",
  };
  const path = "/api/payments/flutterwave/webhook";
  const sandbox = "FLWSECK_TEST-synthetic-key";
  const live = "FLWSECK-synthetic-key";
  for (const [target, host, correct, other, mode] of [
    ["staging", "test.goalhint.com", sandbox, live, "sandbox"],
    ["production", "goalhint.com", live, sandbox, "live"],
  ]) {
    const environment = { NODE_ENV: "production", GOAL_HINT_DEPLOYMENT_ENVIRONMENT: target };
    const make = (values) => parseRuntimePolicy({ ...environment, ...values }).flutterwave;
    assert.equal(make(placeholders).checkoutReady, false);
    assert.equal(make(placeholders).secretKey, null);
    const complete = {
      GOAL_HINT_FLUTTERWAVE_SECRET_KEY: correct,
      GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET: placeholders.GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET,
      GOAL_HINT_FLUTTERWAVE_WEBHOOK_URL: `https://${host}${path}`,
    };
    const configured = make(complete);
    assert.equal(configured.mode, mode);
    assert.equal(configured.checkoutOrigin, `https://${host}`);
    assert.equal(configured.checkoutReady, true);
    assert.deepEqual(configured.checkoutIssues, []);
    assert.equal(configured.secretKey.read(), correct);
    assert.equal(configured.webhookSecret.read(), complete.GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET);
    assert.equal(configured.webhookUrl.read(), complete.GOAL_HINT_FLUTTERWAVE_WEBHOOK_URL);
    assert.equal(configured.publicKey, null);
    assert.equal(configured.encryptionKey, null);
    assert.deepEqual(make({ ...complete, GOAL_HINT_FLUTTERWAVE_SECRET_KEY: other }).checkoutIssues, ["server-key"]);
    for (const endpoint of ["", `https://synthetic.invalid${path}`, `https://${host}${path}?extra=1`]) {
      const misconfigured = make({ ...complete, GOAL_HINT_FLUTTERWAVE_WEBHOOK_URL: endpoint });
      assert.equal(misconfigured.checkoutReady, false);
      assert.deepEqual(misconfigured.checkoutIssues, ["webhook-url"]);
      assert.equal(misconfigured.secretKey.read(), correct);
      assert.equal(misconfigured.webhookSecret, null);
    }
    assert.deepEqual(make({ ...complete, GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET: "" }).checkoutIssues, ["webhook-secret"]);
    for (const output of [JSON.stringify(configured), inspect(configured, { depth: null })]) {
      assert.ok(Object.values(complete).every(value => !output.includes(value)));
    }
  }
  assert.equal(parseRuntimePolicy({ NODE_ENV: "production", GOAL_HINT_FLUTTERWAVE_SECRET_KEY: live }).flutterwave.mode, null);
  assert.equal(parseRuntimePolicy({ GOAL_HINT_DEPLOYMENT_ENVIRONMENT: "production", GOAL_HINT_FLUTTERWAVE_SECRET_KEY: live }).flutterwave.mode, null);
  const development = (endpoint = "") => parseRuntimePolicy({
    GOAL_HINT_DEPLOYMENT_ENVIRONMENT: "development",
    GOAL_HINT_FLUTTERWAVE_SECRET_KEY: sandbox,
    GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET: "synthetic-development-webhook",
    GOAL_HINT_FLUTTERWAVE_WEBHOOK_URL: endpoint,
  }).flutterwave;
  assert.equal(development().checkoutReady, true);
  assert.equal(development().checkoutOrigin, null);
  for (const host of ["goalhint.com", "test.goalhint.com", "127.0.0.1", "webhook.localhost"]) {
    assert.equal(development(`https://${host}${path}`).webhookSecret, null);
  }
  assert.equal(development(`https://development.example.net${path}`).webhookSecret.read(), "synthetic-development-webhook");
  policyError(() => parseRuntimePolicy({ GOAL_HINT_FLUTTERWAVE_SECRET: "" }), ["GOAL_HINT_*"]);
});

test("ShuleKeeper credentials are private and callbacks bind to the selected environment", () => {
  const foundation = {
    GOAL_HINT_SHULEKEEPER_API_KEY: `skp_${"Ab9_-".repeat(12)}Ax0_`,
    GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET: "synthetic-shulekeeper-signing-key",
  };
  const path = "/api/payments/shulekeeper/webhook";
  const stage = `https://test.goalhint.com${path}`;
  const live = `https://goalhint.com${path}`;
  const empty = { mode: null, apiKey: null, webhookSecret: null, webhookUrl: null, checkoutReady: false };
  for (const [target, endpoint, other] of [["staging", stage, live], ["production", live, stage]]) {
    const profile = { ...foundation, GOAL_HINT_SHULEKEEPER_WEBHOOK_URL: endpoint };
    const environment = { NODE_ENV: "production", GOAL_HINT_DEPLOYMENT_ENVIRONMENT: target };
    const policy = parseRuntimePolicy({ ...environment, ...profile });
    const configured = policy.shulekeeper;
    assert.equal(configured.apiKey.read(), profile.GOAL_HINT_SHULEKEEPER_API_KEY);
    assert.equal(configured.webhookSecret.read(), profile.GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET);
    assert.equal(configured.webhookUrl.read(), endpoint);
    const mode = target === "production" ? "live" : "sandbox";
    assert.equal(configured.mode, mode);
    assert.equal(configured.checkoutReady, false);
    const enabled = { ...environment, ...profile, GOAL_HINT_SHULEKEEPER_ENABLED: "true" };
    assert.equal(parseRuntimePolicy(enabled).shulekeeper.checkoutReady, true);
    assert.equal(parseRuntimePolicy({ ...enabled, GOAL_HINT_SHULEKEEPER_API_KEY: "" }).shulekeeper.checkoutReady, false);
    assertDeepFrozen(configured);
    for (const output of [JSON.stringify(configured), inspect(configured, { depth: null })]) {
      assert.ok(Object.values(profile).every(value => !output.includes(value)));
    }
    assert.equal(policy.flutterwave.checkoutReady, false);
    assert.deepEqual(parseRuntimePolicy(environment).shulekeeper, { ...empty, mode });

    for (const invalid of [other, endpoint.replace("https:", "http:"), endpoint.replace("/shulekeeper/", "/flutterwave/"), `${endpoint}?extra=1`, `${endpoint}/`]) {
      const { webhookSecret, webhookUrl, checkoutReady } = parseRuntimePolicy({ ...enabled, GOAL_HINT_SHULEKEEPER_WEBHOOK_URL: invalid }).shulekeeper;
      assert.equal(checkoutReady, false);
      assert.equal(webhookSecret, null);
      assert.equal(webhookUrl, null);
    }
    for (const invalid of ["", "a".repeat(15), "invalid whitespace", "a".repeat(4097)]) {
      const { webhookSecret, webhookUrl, checkoutReady } = parseRuntimePolicy({ ...enabled, GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET: invalid }).shulekeeper;
      assert.equal(checkoutReady, false);
      assert.equal(webhookSecret, null);
      assert.equal(webhookUrl, null);
    }
  }

  const development = (endpoint, overrides = {}) => parseRuntimePolicy({
    GOAL_HINT_DEPLOYMENT_ENVIRONMENT: "development", ...foundation, GOAL_HINT_SHULEKEEPER_WEBHOOK_URL: endpoint, ...overrides,
  }).shulekeeper;
  for (const invalid of ["", "skp_short", `SKP_${"a".repeat(64)}`, `skp_${"a".repeat(65)}`, `skp_${"a".repeat(63)}.`, `${foundation.GOAL_HINT_SHULEKEEPER_API_KEY}\n`]) {
    assert.equal(development(stage, { GOAL_HINT_SHULEKEEPER_API_KEY: invalid }).apiKey, null);
  }
  assert.equal(development(stage).webhookUrl.read(), stage);
  assert.equal(development(stage, { GOAL_HINT_SHULEKEEPER_ENABLED: "true" }).checkoutReady, false);
  assert.equal(development(`https://development.example.net${path}`).webhookSecret.read(), foundation.GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET);
  assert.equal(development(live).webhookUrl, null);
  assert.equal(development(`https://127.0.0.1${path}`).webhookSecret, null);
  assert.deepEqual(parseRuntimePolicy({ NODE_ENV: "production", ...foundation, GOAL_HINT_SHULEKEEPER_WEBHOOK_URL: stage }).shulekeeper, empty);
});

test("only empty settings masked by the local launcher bypass the unknown-key checks", () => {
  const key = "GOAL_HINT_INACTIVE_PROFILE_ONLY";
  assert.deepEqual(parseRuntimePolicy({ [key]: "", __GOAL_HINT_LOCAL_ENV_MASK: key }), parseRuntimePolicy({}));
  assert.equal(parseRuntimePolicy({ GOAL_HINT_OPERATION_SCOPE: "", __GOAL_HINT_LOCAL_ENV_MASK: "GOAL_HINT_OPERATION_SCOPE" }).scope, "disabled");
  policyError(() => parseRuntimePolicy({ [key]: "" }), ["GOAL_HINT_*"]);
  policyError(() => parseRuntimePolicy({ [key]: "unexpected", __GOAL_HINT_LOCAL_ENV_MASK: key }), ["GOAL_HINT_*"]);
});

test("retired delivery settings are ignored and admin credentials validate privately without provider capabilities", () => {
  const valid = parseRuntimePolicy({ GOAL_HINT_WHATSAPP_ACCESS_TOKEN: "synthetic-private-token", GOAL_HINT_WHATSAPP_PHONE_NUMBER_ID: "1234567890",
    GOAL_HINT_WHATSAPP_TEMPLATE_NAME: "goal_hint_verification", GOAL_HINT_WHATSAPP_TEMPLATE_LANGUAGE: "en_US",
    GOAL_HINT_WHATSAPP_API_VERSION: "v25.0", GOAL_HINT_ADMIN_PHONES: '["256700009999"]', GOAL_HINT_ADMIN_PASSWORD: "synthetic-admin-password" });
  assert.equal(valid.secrets.adminPhones.read(), '["256700009999"]');
  assert.equal(valid.secrets.adminPassword.read(), "synthetic-admin-password");
  assert.ok(!Object.keys(valid.secrets).some((key) => /^(sms|whatsapp)/u.test(key)));
  assert.ok(Object.values(valid.capabilities).every((value) => value === false));
  const retired = { GOAL_HINT_WHATSAPP_ACCESS_TOKEN: "synthetic token\nsecret", GOAL_HINT_WHATSAPP_PHONE_NUMBER_ID: "synthetic-private-id",
    GOAL_HINT_WHATSAPP_TEMPLATE_NAME: "synthetic-private/template", GOAL_HINT_WHATSAPP_TEMPLATE_LANGUAGE: "synthetic_private",
    GOAL_HINT_WHATSAPP_API_VERSION: "v25.0/private", GOAL_HINT_SMS_GATEWAY_URL: "retired-malformed-url" };
  assert.doesNotThrow(() => parseRuntimePolicy(retired));
  for (const [name, value] of Object.entries({ GOAL_HINT_ADMIN_PHONES: '["+256700009999"]',
    GOAL_HINT_ADMIN_PASSWORD: "short" })) {
    const error = policyError(() => parseRuntimePolicy({ [name]: value }), [name]);
    for (const output of [error.message, JSON.stringify(error), inspect(error)]) assert.ok(!output.includes(value));
  }
});

test("affected operations fail closed at parsing with actionable missing fields", () => {
  for (const [flag, fields] of [
    ["GOAL_HINT_DATABASE_ENABLED", ["DATABASE_URL"]],
    ["GOAL_HINT_FOOTBALL_ENABLED", ["API_FOOTBALL_KEY", "API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS", "GOAL_HINT_BUDGET_APPROVAL_REF"]],
    ["GOAL_HINT_AI_ENABLED", ["AI_API_KEY", "GOAL_HINT_AI_PROVIDER", "GOAL_HINT_AI_MONTHLY_BUDGET_USD_CENTS", "GOAL_HINT_JOB_TOKEN_LIMIT"]],
    ["GOAL_HINT_RESEARCH_ENABLED", ["RESEARCH_API_KEY", "GOAL_HINT_RESEARCH_LICENSE_REF", "GOAL_HINT_RESEARCH_MONTHLY_BUDGET_USD_CENTS"]],
  ]) {
    const credential = flag === "GOAL_HINT_AI_ENABLED" ? { AI_API_KEY: "synthetic" } : flag === "GOAL_HINT_RESEARCH_ENABLED" ? { RESEARCH_API_KEY: "synthetic" } : {};
    policyError(() => parseRuntimePolicy({ NODE_ENV: "production", [flag]: "true", ...credential }), fields.filter((field) => !["AI_API_KEY", "RESEARCH_API_KEY"].includes(field)));
  }
});

test("bounded trial authorization does not invent later qualification prerequisites", () => {
  const trial = parseRuntimePolicy(syntheticTrial);
  assert.doesNotThrow(() => assertOperationAllowed(trial, "football", verifySyntheticEvidence));
  assert.equal(trial.choices.competitionIds, null);
  assert.equal(trial.choices.football.publicRightsRef, null);
  assert.equal(trial.choices.football.accountEvidenceRef, null);
  assert.equal(trial.choices.qualityQualificationRef, null);
  assert.equal(trial.choices.releaseApprovalRef, null);
  policyError(() => assertOperationAllowed(trial, "publication"), ["GOAL_HINT_OPERATION_SCOPE"]);
  assert.equal(parseRuntimePolicy({ ...syntheticTrial, API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS: "0" }).choices.football.payableMonthlyUsdCents, 0,
    "a free provider plan records a zero payable amount");
  policyError(() => parseRuntimePolicy({ ...syntheticTrial, API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS: undefined }), ["API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS"]);
  policyError(() => parseRuntimePolicy({ ...syntheticTrial, API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS: "4501" }), ["API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS"]);
  policyError(() => parseRuntimePolicy({ ...syntheticTrial, GOAL_HINT_BUDGET_APPROVAL_REF: "" }), ["GOAL_HINT_BUDGET_APPROVAL_REF"]);
});

test("existing prepaid football access waives only the missing amount in hosted production operation", () => {
  const flag = "GOAL_HINT_FOOTBALL_EXISTING_PREPAID";
  const amount = "API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS";
  const prepaid = { [flag]: "true", [amount]: undefined };
  const production = { ...syntheticProduction, ...prepaid };
  const policy = parseRuntimePolicy(production);
  assert.equal(policy.choices.football.existingPrepaid, true);
  assert.equal(policy.choices.football.payableMonthlyUsdCents, null);
  assert.equal(parseRuntimePolicy(syntheticProduction).choices.football.existingPrepaid, false);
  assert.doesNotThrow(() => assertOperationAllowed(policy, "football", verifySyntheticEvidence));
  policyError(() => parseRuntimePolicy({ ...production, [flag]: "false" }), [amount]);
  policyError(() => parseRuntimePolicy({ ...production, [amount]: "4501" }), [amount]);
  policyError(() => parseRuntimePolicy({ ...syntheticTrial, ...prepaid }), [flag]);
  policyError(() => parseRuntimePolicy({ ...syntheticShadow, ...prepaid }), [flag]);
  policyError(() => parseRuntimePolicy({ ...production, NODE_ENV: "development", GOAL_HINT_DATABASE_ENABLED: "true",
    DATABASE_URL: "mysql://synthetic:secret@127.0.0.1:3307/goal_hint_local" }), [flag]);
  for (const [requirement, field] of [
    ["budget-approval", "GOAL_HINT_BUDGET_APPROVAL_REF"],
    ["football-account", "GOAL_HINT_FOOTBALL_ACCOUNT_EVIDENCE_REF"],
    ["football-public-rights", "GOAL_HINT_FOOTBALL_PUBLIC_RIGHTS_REF"],
    ["quality-qualification", "GOAL_HINT_QUALITY_QUALIFICATION_REF"],
    ["release-approval", "GOAL_HINT_RELEASE_APPROVAL_REF"],
  ]) {
    policyError(() => assertOperationAllowed(policy, "football", (_reference, required) => required !== requirement), [field]);
  }
});

test("separate AI and research caps must be positive and approved for paid calls", () => {
  const env = { ...syntheticShadow, GOAL_HINT_OPERATION_SCOPE: "trial", ...syntheticResearch };
  const policy = parseRuntimePolicy(env);
  assert.doesNotThrow(() => assertOperationAllowed(policy, "ai", verifySyntheticEvidence));
  assert.doesNotThrow(() => assertOperationAllowed(policy, "research", verifySyntheticEvidence));
  for (const field of ["GOAL_HINT_AI_MONTHLY_BUDGET_USD_CENTS", "GOAL_HINT_RESEARCH_MONTHLY_BUDGET_USD_CENTS"]) {
    policyError(() => parseRuntimePolicy({ ...env, [field]: "0" }), [field]);
    policyError(() => parseRuntimePolicy({ ...env, [field]: undefined }), [field]);
  }
  policyError(() => parseRuntimePolicy({ ...env, GOAL_HINT_BUDGET_APPROVAL_REF: undefined }), ["GOAL_HINT_BUDGET_APPROVAL_REF"]);
});

test("usage-based AI has no monthly ceiling while request bounds and authorization remain required", () => {
  const env = { ...syntheticProduction, GOAL_HINT_AI_BILLING_MODE: "usage-based",
    GOAL_HINT_AI_MONTHLY_BUDGET_USD_CENTS: undefined };
  const policy = parseRuntimePolicy(env);
  assert.equal(policy.choices.budgets.aiBillingMode, "usage-based");
  assert.equal(policy.choices.budgets.aiMonthlyUsdCents, null);
  assert.doesNotThrow(() => assertOperationAllowed(policy, "ai", verifySyntheticEvidence));
  assert.doesNotThrow(() => assertOperationAllowed(policy, "publication", verifySyntheticEvidence));
  for (const field of ["GOAL_HINT_AI_PROVIDER", "GOAL_HINT_AI_MODEL", "GOAL_HINT_JOB_TOKEN_LIMIT",
    "GOAL_HINT_JOB_TIMEOUT_SECONDS", "GOAL_HINT_JOB_REQUEST_LIMIT", "GOAL_HINT_BUDGET_APPROVAL_REF"]) {
    policyError(() => parseRuntimePolicy({ ...env, [field]: undefined }), [field]);
  }
  policyError(() => parseRuntimePolicy({ ...env, GOAL_HINT_AI_BILLING_MODE: "unknown" }), ["GOAL_HINT_AI_BILLING_MODE"]);
  policyError(() => assertOperationAllowed(policy, "ai", () => false), ["GOAL_HINT_BUDGET_APPROVAL_REF"]);
  policyError(() => parseRuntimePolicy({ ...env, ...syntheticResearch, GOAL_HINT_RESEARCH_MONTHLY_BUDGET_USD_CENTS: undefined }),
    ["GOAL_HINT_RESEARCH_MONTHLY_BUDGET_USD_CENTS"]);
});

test("usage-based AI does not inherit an obsolete capped shadow ceiling", () => {
  assert.doesNotThrow(() => parseRuntimePolicy({ ...syntheticShadow, GOAL_HINT_AI_BILLING_MODE: "usage-based",
    GOAL_HINT_AI_MONTHLY_BUDGET_USD_CENTS: "1", GOAL_HINT_SHADOW_BUDGET_USD_CENTS: "100" }));
  assert.equal(parseRuntimePolicy({}).choices.budgets.aiBillingMode, "capped");
});

test("private shadow can collect quality evidence with bounded approved prerequisites", () => {
  for (const mode of ["development", "production"]) {
    const policy = parseRuntimePolicy({ ...syntheticShadow, NODE_ENV: mode });
    assert.doesNotThrow(() => assertOperationAllowed(policy, "private-shadow", verifySyntheticEvidence));
    assert.equal(policy.choices.football.publicRightsRef, null);
    assert.equal(policy.choices.qualityQualificationRef, null);
    assert.equal(policy.choices.releaseApprovalRef, null);
    policyError(() => assertOperationAllowed(policy, "publication"), ["GOAL_HINT_OPERATION_SCOPE"]);
  }
  for (const field of ["GOAL_HINT_FOOTBALL_PRIVATE_USE_REF", "GOAL_HINT_PIPELINE_INTEGRITY_REF", "GOAL_HINT_SHADOW_PROTOCOL_REF", "GOAL_HINT_SHADOW_MAX_JOBS", "GOAL_HINT_SHADOW_BUDGET_USD_CENTS"]) {
    policyError(() => parseRuntimePolicy({ ...syntheticShadow, [field]: undefined }), [field]);
  }
});

test("production publication requires measured qualification and release approval", () => {
  const policy = parseRuntimePolicy(syntheticProduction);
  assert.doesNotThrow(() => assertOperationAllowed(policy, "publication", verifySyntheticEvidence));
  policyError(() => assertOperationAllowed(policy, "private-shadow"), ["GOAL_HINT_OPERATION_SCOPE"]);
  for (const field of ["GOAL_HINT_FOOTBALL_PUBLIC_RIGHTS_REF", "GOAL_HINT_QUALITY_QUALIFICATION_REF", "GOAL_HINT_RELEASE_APPROVAL_REF"]) {
    policyError(() => parseRuntimePolicy({ ...syntheticProduction, [field]: undefined }), [field]);
  }
  policyError(() => parseRuntimePolicy({ ...syntheticProduction, NODE_ENV: "development" }), ["NODE_ENV"]);
  const database = { GOAL_HINT_DATABASE_ENABLED: "true" };
  const local = parseRuntimePolicy({ ...syntheticProduction, ...database, NODE_ENV: "development",
    DATABASE_URL: "mysql://synthetic:secret@127.0.0.1:3307/goal_hint_local" });
  assert.equal(local.scope, "production");
  assert.doesNotThrow(() => assertOperationAllowed(local, "publication", verifySyntheticEvidence));
  policyError(() => parseRuntimePolicy({ ...syntheticProduction, ...database, NODE_ENV: "development",
    DATABASE_URL: "mysql://synthetic:secret@db.example.test:3306/goal_hint" }), ["NODE_ENV"]);
  policyError(() => parseRuntimePolicy({ ...syntheticProduction, ...database, NODE_ENV: "test",
    TEST_DATABASE_URL: "mysql://synthetic:secret@127.0.0.1:3307/goal_hint_test" }), ["NODE_ENV"]);
});

test("fallback-only publication keeps every non-AI gate when AI is disabled", () => {
  const withoutAi = Object.fromEntries(Object.entries(syntheticProduction).filter(([key]) =>
    !["GOAL_HINT_AI_ENABLED", "AI_API_KEY", "GOAL_HINT_AI_PROVIDER", "GOAL_HINT_AI_MODEL", "GOAL_HINT_JOB_TOKEN_LIMIT",
      "GOAL_HINT_CALIBRATION_REF"].includes(key)));
  const policy = parseRuntimePolicy(withoutAi);
  assert.equal(policy.capabilities.ai, false);
  assert.doesNotThrow(() => assertOperationAllowed(policy, "publication", verifySyntheticEvidence));
  assert.doesNotThrow(() => assertOperationAllowed(policy, "football", verifySyntheticEvidence));
  policyError(() => assertOperationAllowed(policy, "ai", verifySyntheticEvidence), ["GOAL_HINT_AI_ENABLED"]);
  for (const field of ["GOAL_HINT_JOB_REQUEST_LIMIT", "GOAL_HINT_JOB_TIMEOUT_SECONDS", "GOAL_HINT_PIPELINE_INTEGRITY_REF",
    "GOAL_HINT_RELEASE_APPROVAL_REF", "GOAL_HINT_QUALITY_QUALIFICATION_REF", "GOAL_HINT_FOOTBALL_PUBLIC_RIGHTS_REF"]) {
    policyError(() => parseRuntimePolicy({ ...withoutAi, [field]: undefined }), [field]);
  }
  for (const requirement of ["release-approval", "quality-qualification", "pipeline-integrity", "football-public-rights"]) {
    policyError(() => assertOperationAllowed(policy, "publication", (_reference, requested) => requested !== requirement));
  }
  const verified = [];
  assertOperationAllowed(policy, "publication", (_reference, requirement) => { verified.push(requirement); return true; });
  assert.ok(!verified.includes("calibration-configuration"));
  assert.equal(parseRuntimePolicy({ ...withoutAi, GOAL_HINT_AI_ENABLED: "true" }).capabilities.ai, false);
  policyError(() => parseRuntimePolicy({ ...withoutAi, GOAL_HINT_AI_ENABLED: "true", AI_API_KEY: "synthetic" }), ["GOAL_HINT_JOB_TOKEN_LIMIT"]);
  policyError(() => parseRuntimePolicy({ ...syntheticProduction, GOAL_HINT_CALIBRATION_REF: undefined }), ["GOAL_HINT_CALIBRATION_REF"]);
});

test("references require a trusted verifier at the affected operation boundary", () => {
  for (const [env, operation] of [
    [syntheticTrial, "football"],
    [{ ...syntheticShadow, ...syntheticResearch }, "research"],
    [syntheticShadow, "ai"],
    [syntheticShadow, "private-shadow"],
    [syntheticProduction, "publication"],
  ]) {
    const policy = parseRuntimePolicy(env);
    policyError(() => assertOperationAllowed(policy, operation));
    policyError(() => assertOperationAllowed(policy, operation, () => false));
    policyError(() => assertOperationAllowed(policy, operation, () => "synthetic-truthy-response"));
    const sentinel = "synthetic-verifier-secret-sentinel";
    const error = policyError(() => assertOperationAllowed(policy, operation, () => {
      throw new Error(sentinel);
    }));
    for (const output of [error.message, error.stack, JSON.stringify(error), inspect(error, { depth: null })]) {
      assert.ok(!output.includes(sentinel));
    }
    const verified = [];
    assert.doesNotThrow(() => assertOperationAllowed(policy, operation, (reference, requirement) => {
      assert.equal(typeof reference, "string");
      assert.ok(reference.startsWith("synthetic-"));
      assert.equal(typeof requirement, "string");
      assert.ok(requirement.length > 0);
      verified.push(reference);
      return true;
    }));
    assert.ok(verified.length > 0);
  }
});

test("each critical evidence prerequisite must verify independently", () => {
  const shadow = parseRuntimePolicy({ ...syntheticShadow, ...syntheticResearch });
  const production = parseRuntimePolicy(syntheticProduction);
  for (const [policy, operation, requirement, field] of [
    [shadow, "private-shadow", "budget-approval", "GOAL_HINT_BUDGET_APPROVAL_REF"],
    [shadow, "private-shadow", "football-private-use", "GOAL_HINT_FOOTBALL_PRIVATE_USE_REF"],
    [shadow, "private-shadow", "football-account", "GOAL_HINT_FOOTBALL_ACCOUNT_EVIDENCE_REF"],
    [shadow, "private-shadow", "research-license", "GOAL_HINT_RESEARCH_LICENSE_REF"],
    [shadow, "private-shadow", "pipeline-integrity", "GOAL_HINT_PIPELINE_INTEGRITY_REF"],
    [shadow, "private-shadow", "shadow-protocol", "GOAL_HINT_SHADOW_PROTOCOL_REF"],
    [production, "publication", "football-public-rights", "GOAL_HINT_FOOTBALL_PUBLIC_RIGHTS_REF"],
    [production, "publication", "quality-qualification", "GOAL_HINT_QUALITY_QUALIFICATION_REF"],
    [production, "publication", "release-approval", "GOAL_HINT_RELEASE_APPROVAL_REF"],
  ]) {
    policyError(() => assertOperationAllowed(policy, operation, (_reference, requested) => requested !== requirement), [field]);
  }
});

test("provider operations cannot bypass the surrounding shadow or production evidence gates", () => {
  const shadow = parseRuntimePolicy({ ...syntheticShadow, ...syntheticResearch });
  const production = parseRuntimePolicy({ ...syntheticProduction, ...syntheticResearch });
  for (const operation of ["football", "ai", "research"]) {
    policyError(() => assertOperationAllowed(shadow, operation, (_reference, requirement) => requirement !== "pipeline-integrity"), ["GOAL_HINT_PIPELINE_INTEGRITY_REF"]);
    policyError(() => assertOperationAllowed(production, operation, (_reference, requirement) => requirement !== "quality-qualification"), ["GOAL_HINT_QUALITY_QUALIFICATION_REF"]);
    assert.doesNotThrow(() => assertOperationAllowed(shadow, operation, verifySyntheticEvidence));
    assert.doesNotThrow(() => assertOperationAllowed(production, operation, verifySyntheticEvidence));
  }
  policyError(() => assertOperationAllowed(shadow, "synthetic-unknown-operation", verifySyntheticEvidence));
});

test("shadow infrastructure must be explicitly budgeted without inventing a paid allowance", () => {
  policyError(() => parseRuntimePolicy({
    ...syntheticShadow, GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS: undefined,
  }), ["GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS"]);
  const policy = parseRuntimePolicy(syntheticShadow);
  assert.equal(policy.choices.budgets.infrastructureMonthlyUsdCents, 0);
  assert.doesNotThrow(() => assertOperationAllowed(policy, "private-shadow", verifySyntheticEvidence));
});

test("test mode refuses every provider and forecasting operation even with complete synthetic inputs", () => {
  for (const scope of ["trial", "shadow", "production"]) {
    policyError(() => parseRuntimePolicy({
      ...syntheticProduction, ...syntheticResearch, NODE_ENV: "test", GOAL_HINT_OPERATION_SCOPE: scope,
    }), ["NODE_ENV"]);
  }
  const policy = parseRuntimePolicy({
    ...syntheticProduction, ...syntheticResearch,
    NODE_ENV: "test", GOAL_HINT_OPERATION_SCOPE: "disabled",
    GOAL_HINT_FOOTBALL_ENABLED: "false", GOAL_HINT_AI_ENABLED: "false", GOAL_HINT_RESEARCH_ENABLED: "false",
  });
  for (const operation of operations) policyError(() => assertOperationAllowed(policy, operation), ["NODE_ENV"]);
});

test("trial and shadow allowances reject contradictions even before enabling capabilities", () => {
  policyError(() => parseRuntimePolicy({ GOAL_HINT_FOOTBALL_TRIAL_REQUEST_LIMIT: "100001" }), ["GOAL_HINT_FOOTBALL_TRIAL_REQUEST_LIMIT"]);
  assert.equal(parseRuntimePolicy({ GOAL_HINT_FOOTBALL_TRIAL_REQUEST_LIMIT: "100000" }).choices.football.trialRequestLimit, 100000);
  policyError(() => parseRuntimePolicy({ GOAL_HINT_AI_MONTHLY_BUDGET_USD_CENTS: "100", GOAL_HINT_SHADOW_BUDGET_USD_CENTS: "101" }), ["GOAL_HINT_SHADOW_BUDGET_USD_CENTS"]);
  policyError(() => parseRuntimePolicy({ ...syntheticShadow, GOAL_HINT_SHADOW_BUDGET_USD_CENTS: "2001" }), ["GOAL_HINT_SHADOW_BUDGET_USD_CENTS"]);
  const withResearch = parseRuntimePolicy({
    ...syntheticShadow, ...syntheticResearch, GOAL_HINT_SHADOW_BUDGET_USD_CENTS: "2500",
  });
  assert.doesNotThrow(() => assertOperationAllowed(withResearch, "private-shadow", verifySyntheticEvidence));
  policyError(() => parseRuntimePolicy({
    ...syntheticShadow, ...syntheticResearch, GOAL_HINT_SHADOW_BUDGET_USD_CENTS: "2501",
  }), ["GOAL_HINT_SHADOW_BUDGET_USD_CENTS"]);
});

test("test database use requires its separate URL and never falls back to production", () => {
  const main = "mysql://synthetic:synthetic-main-password@127.0.0.1/synthetic_main";
  const isolated = "mysql://synthetic:synthetic-test-password@127.0.0.1/synthetic_test";
  policyError(() => parseRuntimePolicy({ NODE_ENV: "test", GOAL_HINT_DATABASE_ENABLED: "true", DATABASE_URL: main }), ["TEST_DATABASE_URL"]);
  policyError(() => parseRuntimePolicy({ NODE_ENV: "production", GOAL_HINT_DATABASE_ENABLED: "true", TEST_DATABASE_URL: isolated }), ["DATABASE_URL"]);
  policyError(() => parseRuntimePolicy({ NODE_ENV: "test", GOAL_HINT_DATABASE_ENABLED: "true", DATABASE_URL: main, TEST_DATABASE_URL: main }), ["TEST_DATABASE_URL"]);
  const testPolicy = parseRuntimePolicy({ NODE_ENV: "test", GOAL_HINT_DATABASE_ENABLED: "true", DATABASE_URL: main, TEST_DATABASE_URL: isolated });
  assert.doesNotThrow(() => assertOperationAllowed(testPolicy, "database"));
  assert.equal(testPolicy.secrets.testDatabaseUrl.read(), isolated);
  const productionPolicy = parseRuntimePolicy({
    NODE_ENV: "production", GOAL_HINT_DATABASE_ENABLED: "true", DATABASE_URL: main,
    GOAL_HINT_DATABASE_CONNECTION_MODE: "direct", GOAL_HINT_DATABASE_POOL_LIMIT: "2", GOAL_HINT_DATABASE_TLS_MODE: "required",
    GOAL_HINT_DATABASE_ACCESS_REF: "synthetic-database-access-evidence",
    GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS: "0",
    GOAL_HINT_BUDGET_APPROVAL_REF: "synthetic-zero-infrastructure-budget-approval",
  });
  assert.doesNotThrow(() => assertOperationAllowed(productionPolicy, "database", verifySyntheticEvidence));
});

test("production database access requires an explicit direct pool and verified TLS configuration", () => {
  const env = {
    NODE_ENV: "production", GOAL_HINT_DATABASE_ENABLED: "true",
    DATABASE_URL: "mysql://synthetic:synthetic-main-password@synthetic.invalid/synthetic_main",
    GOAL_HINT_DATABASE_CONNECTION_MODE: "direct", GOAL_HINT_DATABASE_POOL_LIMIT: "2", GOAL_HINT_DATABASE_TLS_MODE: "required",
    GOAL_HINT_DATABASE_ACCESS_REF: "synthetic-database-access-evidence",
    GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS: "0", GOAL_HINT_BUDGET_APPROVAL_REF: "synthetic-budget-approval",
  };
  for (const field of ["GOAL_HINT_DATABASE_CONNECTION_MODE", "GOAL_HINT_DATABASE_POOL_LIMIT", "GOAL_HINT_DATABASE_TLS_MODE", "GOAL_HINT_DATABASE_ACCESS_REF"]) {
    policyError(() => parseRuntimePolicy({ ...env, [field]: undefined }), [field]);
  }
  policyError(() => parseRuntimePolicy({ ...env, GOAL_HINT_DATABASE_TLS_MODE: "disabled" }), ["GOAL_HINT_DATABASE_TLS_MODE"]);
  const policy = parseRuntimePolicy(env);
  policyError(() => assertOperationAllowed(policy, "database"), ["GOAL_HINT_BUDGET_APPROVAL_REF"]);
  policyError(() => assertOperationAllowed(policy, "database", (_reference, requirement) => requirement !== "database-access"), ["GOAL_HINT_DATABASE_ACCESS_REF"]);
  assert.doesNotThrow(() => assertOperationAllowed(policy, "database", verifySyntheticEvidence));
});

test("remote database access cannot bypass target ownership and budget evidence through development or test mode", () => {
  for (const mode of ["development", "test"]) {
    const targetField = mode === "test" ? "TEST_DATABASE_URL" : "DATABASE_URL";
    const env = {
      NODE_ENV: mode, GOAL_HINT_DATABASE_ENABLED: "true",
      [targetField]: "mysql://synthetic:synthetic-remote-password@synthetic.invalid/synthetic_isolated_target",
      GOAL_HINT_DATABASE_CONNECTION_MODE: "direct", GOAL_HINT_DATABASE_POOL_LIMIT: "2", GOAL_HINT_DATABASE_TLS_MODE: "required",
      GOAL_HINT_DATABASE_ACCESS_REF: "synthetic-database-access-evidence",
      GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS: "0", GOAL_HINT_BUDGET_APPROVAL_REF: "synthetic-budget-approval",
    };
    for (const field of ["GOAL_HINT_DATABASE_ACCESS_REF", "GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS", "GOAL_HINT_BUDGET_APPROVAL_REF"]) {
      policyError(() => parseRuntimePolicy({ ...env, [field]: undefined }), [field]);
    }
    const policy = parseRuntimePolicy(env);
    policyError(() => assertOperationAllowed(policy, "database"), ["GOAL_HINT_DATABASE_ACCESS_REF", "GOAL_HINT_BUDGET_APPROVAL_REF"]);
    for (const blocked of ["database-access", "budget-approval"]) {
      policyError(() => assertOperationAllowed(policy, "database", (_reference, requirement) => requirement !== blocked), [
        blocked === "database-access" ? "GOAL_HINT_DATABASE_ACCESS_REF" : "GOAL_HINT_BUDGET_APPROVAL_REF",
      ]);
    }
    assert.doesNotThrow(() => assertOperationAllowed(policy, "database", verifySyntheticEvidence));
  }
});

test("migration authorization checks its actual target instead of inheriting a local application allowance", () => {
  for (const mode of ["development", "test"]) {
    const applicationField = mode === "test" ? "TEST_DATABASE_URL" : "DATABASE_URL";
    const env = {
      NODE_ENV: mode, GOAL_HINT_DATABASE_ENABLED: "true",
      [applicationField]: "mysql://synthetic@127.0.0.1/synthetic_local_app",
      MIGRATION_DATABASE_URL: "mysql://synthetic-migrator@synthetic.invalid/synthetic_remote_migration",
    };
    const localApplication = parseRuntimePolicy(env);
    assert.doesNotThrow(() => assertOperationAllowed(localApplication, "database"));
    policyError(() => assertOperationAllowed(localApplication, "database-migration"), [
      "GOAL_HINT_DATABASE_ACCESS_REF", "GOAL_HINT_BUDGET_APPROVAL_REF", "GOAL_HINT_DATABASE_TLS_MODE",
    ]);
    const configured = parseRuntimePolicy({
      ...env, GOAL_HINT_DATABASE_CONNECTION_MODE: "direct", GOAL_HINT_DATABASE_POOL_LIMIT: "2", GOAL_HINT_DATABASE_TLS_MODE: "required",
      GOAL_HINT_DATABASE_ACCESS_REF: "synthetic-migration-target-access-evidence",
      GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS: "0", GOAL_HINT_BUDGET_APPROVAL_REF: "synthetic-budget-approval",
    });
    policyError(() => assertOperationAllowed(configured, "database-migration"), ["GOAL_HINT_DATABASE_ACCESS_REF", "GOAL_HINT_BUDGET_APPROVAL_REF"]);
    policyError(() => assertOperationAllowed(configured, "database-migration", (_reference, requirement) => requirement !== "database-access"), ["GOAL_HINT_DATABASE_ACCESS_REF"]);
    assert.doesNotThrow(() => assertOperationAllowed(configured, "database-migration", verifySyntheticEvidence));
    const missingMigration = parseRuntimePolicy({ ...env, MIGRATION_DATABASE_URL: undefined });
    policyError(() => assertOperationAllowed(missingMigration, "database-migration"), ["MIGRATION_DATABASE_URL"]);
  }
});

test("the process accessor validates once and retains its immutable policy until restart", async () => {
  const moduleUrl = new URL("../src/server/config/runtime-policy.ts", import.meta.url).href;
  const script = `
    import assert from "node:assert/strict";
    import { getRuntimePolicy } from ${JSON.stringify(moduleUrl)};
    const first = getRuntimePolicy();
    assert.equal(first.mode, "production");
    assert.equal(first.scope, "disabled");
    process.env.GOAL_HINT_AI_ENABLED = "synthetic-invalid-boolean";
    assert.equal(getRuntimePolicy(), first);
    assert.ok(Object.isFrozen(first));
    process.stdout.write("synthetic isolated process cache passed");
  `;
  const { stdout, stderr } = await execFileAsync(process.execPath, ["--conditions=react-server", "--input-type=module", "--eval", script], {
    env: { NODE_ENV: "production" }, windowsHide: true, timeout: 10000,
  });
  assert.equal(stdout, "synthetic isolated process cache passed");
  assert.equal(stderr, "");
});
