import "server-only";

import { isIP } from "node:net";
import { z } from "zod";
import { calendarRules } from "../../domain/calendar.ts";
import { marketRules } from "../../domain/markets.ts";
import { defaultOfficialBestPickPolicy } from "../../domain/official-best-pick.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import { normalizePhone } from "../../domain/phone.ts";
import { preMatchBatchProcessReserve } from "../../domain/pre-match-batch.ts";
import { androidAppLinkFingerprints } from "../../domain/slip-app-links.ts";
import type { FlutterwaveSetupIssue } from "../../domain/subscription-settings.ts";
import { deepFreeze } from "../shared/deep-freeze.ts";
import { parseMemberAdminPhones } from "../members/member-admin.ts";

type Environment = Readonly<Record<string, string | undefined>>;
type DeepReadonly<T> = T extends (...args: never[]) => unknown ? T : T extends object
  ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
  : T;

function freeze<T>(value: T): DeepReadonly<T> {
  return deepFreeze(value) as DeepReadonly<T>;
}

/** Secrets require an explicit read and are redacted by JSON/string conversion. */
class Secret {
  #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  read(): string {
    return this.#value;
  }

  toString(): string {
    return "[REDACTED]";
  }

  toJSON(): string {
    return this.toString();
  }
}

export const operatingRules = freeze({
  calendar: calendarRules,
  forecasts: {
    ruleVersion: marketRules.ruleVersion,
    // Optional usable AI recommendations take precedence; provider-only remains a rollback setting.
    defaultSourceOrder: "ai-first",
    primary: "ai",
    fallback: "api-football",
    publishShadowForecasts: false,
    completeRevisionSnapshots: true,
    retainEligiblePreviousWhenAllMarketsUnavailable: true,
    probabilityMinimumExclusive: marketRules.probabilityMinimumExclusive,
    probabilityMaximumExclusive: marketRules.probabilityMaximumExclusive,
    sourceConflictRule: marketRules.sourceConflictRule,
    visitorRequestsTriggerPredictions: false,
  },
  football: {
    provider: "API-Football",
    vendor: "API-Sports",
    subscription: "direct-mega",
    monthlyPayableCeilingUsdCents: 4_500,
    advertisedMonthlyUsdCents: 3_900,
    advertisedRequestsPerDay: 150_000,
    requestsPerRollingSecond: 10,
    requestsPerRollingMinute: 600,
    requestsPerProviderDay: 120_000,
    essentialReserveRequests: 20_000,
    unusedDailyHeadroomRequests: 30_000,
    allAccountCallersShareLimits: true,
    pauseWhenSharedLimiterUnavailable: true,
    providerDayResetRequiresVerification: true,
  },
  refresh: {
    livePollSeconds: 15,
    dateAndResultsPollSeconds: 60,
    crossMidnightPollSeconds: 60,
    visibleClientMinimumSeconds: 15,
    visibleClientMaximumSeconds: 30,
    oneLeasedPoller: true,
    pollingTriggersPredictions: false,
  },
  images: { thirdParty: "remote-https-only", firstPartyBrandMayBeBundled: true },
} as const);

const optional = <Schema extends z.ZodType>(schema: Schema) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    schema.optional().transform((value) => value ?? null),
  );
const text = optional(z.string().trim().min(1).regex(/^[^\r\n\0]+$/));
const token = optional(z.string().min(1).regex(/^\S+$/));
// Invalid or incomplete private payment configuration must not take the app offline.
const paymentSetting = optional(z.string());
const integer = z.string().regex(/^(0|[1-9]\d*)$/).transform(Number).pipe(z.int().nonnegative());
const count = optional(integer.refine((value) => value > 0));
const boundedCount = (minimum: number, maximum: number, fallback: number) =>
  optional(integer.pipe(z.int().min(minimum).max(maximum))).transform((value) => value ?? fallback);
const money = optional(integer);
const tolerance = optional(
  z.string().regex(/^(0|1)(\.\d+)?$/).transform(Number).pipe(z.number().gt(0).lt(1)),
);
const enabled = z.enum(["true", "false"]).transform((value) => value === "true").default(false);
/** A switch that is on unless set to "false"; for work another gate already bounds (the team-code spare-quota gate). */
const enabledByDefault = z.enum(["true", "false"]).transform((value) => value === "true").default(true);
const disabledFeature = z.literal("false").optional();
const subscriptionPhone = optional(z.string().max(64).refine((value) => normalizePhone(value) !== null)
  .transform((value) => normalizePhone(value)!));
const databaseUrl = optional(z.string().refine((value) => {
  try {
    const url = new URL(value);
    const user = decodeURIComponent(url.username);
    const database = decodeURIComponent(url.pathname.slice(1));
    decodeURIComponent(url.password);
    return url.protocol === "mysql:" && url.hostname.length > 0 && /^\/[^/]+$/.test(url.pathname)
      && user.length > 0 && !/[\0\r\n]/.test(user)
      && database.length > 0 && database.length <= 64 && !/[\0/\\]/.test(database)
      && url.hash === "" && (url.port === "" || Number(url.port) > 0);
  } catch {
    return false;
  }
}));

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development")
    .describe("Use development, test or production."),
  NEXT_PUBLIC_GOAL_HINT_DEMO: optional(z.enum(["true", "false"]))
    .describe("This nonsecret public flag selects development demo controls."),
  NEXT_PUBLIC_GOAL_HINT_LOCAL_FOOTBALL: optional(z.enum(["true", "false"]))
    .describe("This nonsecret public flag enables prices in the owned loopback development app."),
  GOAL_HINT_DEMO: optional(z.enum(["true", "false"]))
    .describe("Use true or false to select the isolated development launcher."),
  GOAL_HINT_DEMO_MEMBER: optional(z.enum(["true", "false"]))
    .describe("Set false to exercise signed-out development pages instead of the seeded demo member."),
  GOAL_HINT_DEMO_MYSQL_BINARY: text
    .describe("Optional launcher-only path to a genuine local MySQL executable; never a provider credential."),
  GOAL_HINT_OPERATION_SCOPE: z.enum(["disabled", "trial", "shadow", "production"]).default("disabled")
    .describe("Use disabled, trial, shadow or production; deployment mode does not qualify forecasts."),
  GOAL_HINT_DEPLOYMENT_ENVIRONMENT: text
    .describe("Deployment classification for SEO and native download channels; missing or unknown values disable indexing and production does not grant release approval."),
  GOAL_HINT_ANDROID_APP_LINK_SHA256: optional(z.string().trim().refine((value) => androidAppLinkFingerprints(value).length > 0))
    .describe("Comma-separated SHA-256 signing fingerprints in colon-separated hexadecimal; blank leaves app links unconfigured."),
  GOAL_HINT_IOS_APP_LINK_TEAM_ID: optional(z.string().trim().regex(/^[A-Z0-9]{10}$/))
    .describe("Public ten-character Apple team ID for the signed iOS app; blank leaves universal links unconfigured."),
  GOAL_HINT_APP_DOWNLOADS_ROOT: text.describe("Optional persistent installer root; blank uses .app-downloads beside the web runtime."),
  GOAL_HINT_ANDROID_PLAY_STORE_URL: text.describe("Optional production Google Play listing when a hosted APK is unavailable."),
  GOAL_HINT_ANDROID_PLAY_STORE_VERSION: text.describe("Actual Google Play native version for update checks; never the website version."),
  GOAL_HINT_ANDROID_PLAY_STORE_BUILD: text.describe("Actual Google Play native build number for update checks."),
  GOAL_HINT_IOS_DISTRIBUTION_URL: text.describe("Published production App Store listing or public TestFlight invitation URL."),
  GOAL_HINT_IOS_DISTRIBUTION_VERSION: text.describe("Actual published iOS native version for update checks."),
  GOAL_HINT_IOS_DISTRIBUTION_BUILD: text.describe("Actual published iOS native build number for update checks."),
  GOAL_HINT_DATABASE_ENABLED: enabled.describe("Use true or false; database integration belongs to prompt 003."),
  GOAL_HINT_TRUSTED_PROXY_CIDRS: text.describe("Comma-separated exact proxy IPs/CIDRs, verified from the actual socket chain. Blank trusts no forwarded address."),
  GOAL_HINT_CUSTOMER_SUPPORT_NUMBER: subscriptionPhone.describe("Supply the customer support call/SMS number separately from receiving wallets."),
  GOAL_HINT_CUSTOMER_SUPPORT_WHATSAPP_NUMBER: subscriptionPhone.describe("Supply the customer support WhatsApp number independently, even when it matches the call number."),
  GOAL_HINT_FLUTTERWAVE_ACCOUNT_ID: paymentSetting.describe("Verified v3 merchant account ID."),
  GOAL_HINT_FLUTTERWAVE_PUBLIC_KEY: paymentSetting.describe("Optional private Flutterwave public key for this environment."),
  GOAL_HINT_FLUTTERWAVE_SECRET_KEY: paymentSetting.describe("Private Flutterwave v3 secret key for this environment."),
  GOAL_HINT_FLUTTERWAVE_ENCRYPTION_KEY: paymentSetting.describe("Optional private Flutterwave encryption key for this environment."),
  GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET: paymentSetting.describe("Private Flutterwave webhook secret unique to this environment."),
  GOAL_HINT_FLUTTERWAVE_WEBHOOK_URL: paymentSetting.describe("The exact HTTPS Flutterwave webhook address registered for this environment."),
  GOAL_HINT_SHULEKEEPER_ENABLED: enabled.describe("Enable ShuleKeeper payments after configuring the merchant account and callback for this hosted environment."),
  GOAL_HINT_SHULEKEEPER_API_KEY: paymentSetting.describe("Private ShuleKeeper merchant API key for this environment."),
  GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET: paymentSetting.describe("Private ShuleKeeper merchant callback key of at least 16 characters, unique to this environment."),
  GOAL_HINT_SHULEKEEPER_WEBHOOK_URL: paymentSetting.describe("The exact HTTPS ShuleKeeper merchant callback address for this environment."),
  GOAL_HINT_BOOKING_DAILY_CREDITS: boundedCount(0, 1_000_000, 0),
  GOAL_HINT_BOOKING_MONTHLY_CREDITS: boundedCount(0, 10_000_000, 0),
  GOAL_HINT_BOOKING_RESERVE_CREDITS: boundedCount(2, 1_000_000, 2),
  GOAL_HINT_MANAGE_BET_CODES_API_KEY: token.describe("Private Manage Bet Codes API key; only server code may read it."),
  GOAL_HINT_FOOTBALL_ENABLED: enabled.describe("Use true or false; paid calls require approved bounded policy."),
  GOAL_HINT_AI_ENABLED: enabled.describe("Use true or false; AI calls require an approved billing policy."),
  GOAL_HINT_RESEARCH_ENABLED: enabled.describe("Use true or false; research calls require licensing and a separate budget."),
  DATABASE_URL: databaseUrl.describe("Supply a MySQL connection URL with a host and one database (003)."),
  TEST_DATABASE_URL: databaseUrl.describe("Supply a separate isolated MySQL test URL (003)."),
  MIGRATION_DATABASE_URL: databaseUrl.describe("Supply separate direct MySQL migration credentials; never fall back to the application URL (003)."),
  GOAL_HINT_DATABASE_CONNECTION_MODE: optional(z.literal("direct")).describe("Approve direct MySQL TCP access; hosted proxy compatibility remains a deployment decision (003/046)."),
  GOAL_HINT_DATABASE_POOL_LIMIT: count.describe("Set the positive per-process pool limit; production sizing must be explicit (003/046)."),
  GOAL_HINT_DATABASE_CONNECT_TIMEOUT_MS: count.transform((value) => value ?? 5_000).pipe(z.int().positive().max(2_147_483_647)).describe("Use a positive connection timeout within the platform timer range, in milliseconds (003)."),
  GOAL_HINT_DATABASE_ACQUIRE_TIMEOUT_MS: count.transform((value) => value ?? 10_000).pipe(z.int().positive().max(2_147_483_647)).describe("Use a positive acquisition timeout within the timer range, greater than the connection timeout (003)."),
  GOAL_HINT_DATABASE_IDLE_TIMEOUT_SECONDS: count.transform((value) => value ?? 30).pipe(z.int().positive().max(2_147_483)).describe("Use a positive idle timeout within the platform timer range, in seconds (003)."),
  GOAL_HINT_DATABASE_TLS_MODE: optional(z.enum(["disabled", "required"])).describe("Require verified TLS remotely/in production; disabled is permitted only for local development/tests (003)."),
  GOAL_HINT_DATABASE_TLS_CA_FILE: text.describe("Supply the approved CA PEM file path when system trust is insufficient; never disable certificate verification (003)."),
  GOAL_HINT_DATABASE_ACCESS_REF: text.describe("Reference verified target ownership, connection/TLS policy, application/migration grants and test isolation for remote/production access (003)."),
  API_FOOTBALL_KEY: token.describe("Supply a server-only credential without whitespace (007)."),
  GOAL_HINT_SLIP_AI_KEY: token.describe("Dedicated optional server credential for owner-approved slip review."),
  AI_API_KEY: token.describe("Supply a server-only credential without whitespace (012)."),
  RESEARCH_API_KEY: token.describe("Supply a server-only credential without whitespace (011)."),
  API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS: optional(integer.pipe(z.int().nonnegative().max(operatingRules.football.monthlyPayableCeilingUsdCents)))
    .describe("Use integer US cents within the settled US$45 payable ceiling (008)."),
  GOAL_HINT_FOOTBALL_EXISTING_PREPAID: enabled
    .describe("Use true only in production mode and operation scope for an existing direct prepaid subscription with no new spend."),
  GOAL_HINT_COMPETITION_IDS: optional(
    z.string().regex(/^[1-9]\d*(,[1-9]\d*)*$/)
      .transform((value) => value.split(",").map(Number))
      .pipe(z.array(z.int().positive()).min(1))
      .refine((values) => new Set(values).size === values.length),
  ).describe("Use unique positive provider IDs separated by commas; leave unset until selected (008)."),
  GOAL_HINT_FOOTBALL_PRIVATE_USE_REF: text.describe("Record evidence permitting bounded private API use (008)."),
  GOAL_HINT_FOOTBALL_ACCOUNT_EVIDENCE_REF: text.describe("Record verified active limits, reset, expiry and coverage (008)."),
  GOAL_HINT_FOOTBALL_PUBLIC_RIGHTS_REF: text.describe("Record verified prediction/data/logo public display and reuse rights (008)."),
  GOAL_HINT_FOOTBALL_TRIAL_REQUEST_LIMIT: count.describe("Use a positive counted trial request allowance within the shared ceiling (008)."),
  GOAL_HINT_FOOTBALL_ODDS_RIGHTS_REF: text.describe("Record verified rights to display bookmaker odds publicly; without it odds stay private (052)."),
  GOAL_HINT_ODDS_IMPORT_ENABLED: enabled.describe("Use true or false; the live runner imports odds only when its plan has spare quota (052)."),
  GOAL_HINT_ODDS_BOOKMAKER_ID: count.describe("Use the positive API-Football id of the verified primary bookmaker; required when odds imports are enabled (052)."),
  GOAL_HINT_ODDS_BOOKMAKER_FALLBACK_IDS: optional(z.string().regex(/^[1-9]\d*(,[1-9]\d*)*$/u)
    .transform(value => value.split(",").map(Number)).pipe(z.array(z.int().positive().max(4_294_967_295)).max(64))
    .refine(values => new Set(values).size === values.length))
    .describe("Optional ordered fallback API-Football bookmaker IDs, separated by commas."),
  GOAL_HINT_ODDS_BOOKMAKER_SCOPE: z.enum(["primary", "all"]).default("primary")
    .describe("Use primary (default) or all for pre-match odds imports. The primary bookmaker still supplies the reviewed projection."),
  GOAL_HINT_OFFICIAL_MIN_CONFIDENCE: boundedCount(0, 100, defaultOfficialBestPickPolicy.minimumConfidence),
  GOAL_HINT_OFFICIAL_ODDS_FRESH_MINUTES: boundedCount(1, defaultOfficialBestPickPolicy.quoteFreshnessMs / 60_000,
    defaultOfficialBestPickPolicy.quoteFreshnessMs / 60_000),
  GOAL_HINT_CROSS_MARKET_CANDIDATE_ENABLED: enabled.describe("Enable the private cross-market candidate only after its independent qualification gates pass."),
  GOAL_HINT_DIXON_COLES_ENABLED: enabled.describe("Enable fitted Dixon-Coles probabilities in live forecasts; this switch does not establish calibration or predictive accuracy."),
  GOAL_HINT_HIGH_PRICE_SHADOW_ENABLED: enabled.describe("Enable the private high-price shadow only after its evidence and qualification gates pass."),
  GOAL_HINT_TEAM_CODES_IMPORT_ENABLED: enabledByDefault.describe("Use true or false (default true); the live runner imports team codes only from spare quota, so they stay off on Free and slow plans."),
  GOAL_HINT_LIVE_DETAILS_ENABLED: enabled.describe("Use true or false (default false); centrally collect fixture statistics/events within the verified plan's bounded live-detail allowance."),
  GOAL_HINT_HISTORY_IMPORT_ENABLED: enabled.describe("Use true only to allow historical archive imports and forecast-history supplementation under verified spare quota."),
  GOAL_HINT_FOOTBALL_RESPONSE_ARCHIVE_ENABLED: enabled.describe("Use true on a qualified private football worker to retain replayable provider response envelopes."),
  GOAL_HINT_COORDINATED_FOOTBALL_ENABLED: enabled.describe("Enable qualified coordinated football work on the dedicated worker."),
  GOAL_HINT_SPARSE_GOAL_PRIOR_COHORTS: optional(z.string().regex(/^\d+(,\d+)+(;\d+(,\d+)+)*$/u)
    .transform(value => value.split(";").map(group => group.split(",").map(Number)))
    .pipe(z.array(z.array(z.int().positive().max(4_294_967_295)).min(3).max(8)).max(20))
    .refine(groups => new Set(groups.flat()).size === groups.flat().length))
    .describe("Optional reviewed API-Football competition IDs grouped by comparable scoring context."),
  GOAL_HINT_CONTEXT_RISK: z.enum(["off", "shadow", "enforce"]).default("off").describe("Compare or enforce forecast-time match context."),
  GOAL_HINT_COUNTRY_PRICING: enabled.describe("Use regional verified bookmaker prices for automatic selections."),
  GOAL_HINT_WORKER_SETTINGS: enabled.describe("Apply saved automatic slip settings."),
  GOAL_HINT_FIXTURE_UNION: enabled.describe("Collect and display independently approved regional bookmaker occurrences."),
  GOAL_HINT_CATALOGUE_APPROVALS: text.describe("Server-only JSON for reviewed bookmaker regional catalogue permissions."),
  GOAL_HINT_ADMIN_BOOKING: enabled.describe("Enable strict generation for verified administrators and approved targets."),
  GOAL_HINT_EARLY_PREPARATION: enabled.describe("Allow ordinary batch processing to begin after early preparation succeeds."),
  GOAL_HINT_ROLLING_PUBLICATION_HOURS: optional(z.enum(["1", "3"])).describe("Hours between authorized daytime publication slots. Unset disables them."),
  GOAL_HINT_SLIP_AI_SHADOW: enabled.describe("Allow separately approved scheduled slip review in shadow mode."),
  GOAL_HINT_SLIP_AI_ASSIST: enabled.describe("Allow separately approved AI assistance in scheduled slip selection."),
  GOAL_HINT_PRE_MATCH_BATCH_ENABLED: enabled.describe("Opt in to the dated pre-match batch on matching production football and Best Slips worker profiles."),
  GOAL_HINT_PRE_MATCH_BATCH_EXCEPTION_DATE: optional(z.iso.date().refine(value => !value.startsWith("0000")))
    .describe("Optional Kampala date in YYYY-MM-DD format for the one-off 04:00 batch and 07:00 release."),
  GOAL_HINT_PRE_MATCH_BATCH_PROCESS_RESERVE_MINUTES: boundedCount(preMatchBatchProcessReserve.minimumMinutes,
    preMatchBatchProcessReserve.maximumMinutes, preMatchBatchProcessReserve.defaultMinutes)
    .describe("Minutes reserved for processing within the 150-minute pre-match batch, between 15 and 120."),
  GOAL_HINT_FOOTBALL_REQUESTS_PER_SECOND: boundedCount(1, operatingRules.football.requestsPerRollingSecond, operatingRules.football.requestsPerRollingSecond)
    .describe("Lower the shared API-Football rolling-second ceiling from 10."),
  GOAL_HINT_FOOTBALL_REQUESTS_PER_MINUTE: boundedCount(1, operatingRules.football.requestsPerRollingMinute, operatingRules.football.requestsPerRollingMinute)
    .describe("Lower the shared API-Football rolling-minute ceiling from 600."),
  GOAL_HINT_FOOTBALL_ACTIVE_POLL_SECONDS: boundedCount(10, 60, 10)
    .describe("Seconds between coordinated live summaries when eligible matches are active."),
  GOAL_HINT_FOOTBALL_APPROACH_POLL_SECONDS: boundedCount(60, 300, 60)
    .describe("Seconds between coordinated live summaries near an expected kickoff."),
  GOAL_HINT_FOOTBALL_IDLE_POLL_SECONDS: boundedCount(300, 1800, 300)
    .describe("Seconds between coordinated live discovery checks during an idle window."),
  GOAL_HINT_FOOTBALL_LIVE_STATISTICS_SECONDS: boundedCount(60, 300, 60)
    .describe("Seconds between coordinated live statistics checks."),
  GOAL_HINT_FOOTBALL_LINEUP_LEAD_MINUTES: boundedCount(30, 90, 90)
    .describe("Minutes before kickoff to begin coordinated lineup checks."),
  GOAL_HINT_FOOTBALL_LINEUP_POLL_MINUTES: boundedCount(15, 30, 15)
    .describe("Minutes between coordinated lineup checks until confirmed."),
  GOAL_HINT_ODDS_SWEEP_HOURS: z.enum(["2", "3", "4", "6"]).default("3").transform(Number)
    .describe("Hours between UTC-aligned pre-match odds sweeps."),
  GOAL_HINT_ODDS_RECONCILIATION_MINUTES: z.enum(["15", "30", "60"]).default("15").transform(Number)
    .describe("Minutes between selective pre-match odds checks."),
  GOAL_HINT_FOOTBALL_FORECAST_CONCURRENCY: optional(integer.pipe(z.int().min(1).max(6))).transform(value => value ?? 1)
    .describe("Number of concurrently leased forecasts on a qualified coordinated worker (default one)."),
  GOAL_HINT_AI_MONTHLY_BUDGET_USD_CENTS: money.describe("Use an explicitly approved separate AI cap in integer US cents (010)."),
  GOAL_HINT_AI_BILLING_MODE: optional(z.enum(["capped", "usage-based"])).transform((value) => value ?? "capped")
    .describe("Capped requires the monthly AI allowance; explicitly approved usage-based billing has no monthly spending ceiling."),
  GOAL_HINT_RESEARCH_MONTHLY_BUDGET_USD_CENTS: money.describe("Use an explicitly approved separate research cap in integer US cents (010)."),
  GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS: money.describe("Record an approved infrastructure cap in integer US cents (003/020/046)."),
  GOAL_HINT_BUDGET_APPROVAL_REF: text.describe("Reference recorded approvals for the configured caps and paid operation (008/010)."),
  GOAL_HINT_AI_PROVIDER: text.describe("Select the primary predictor provider without inventing one (010/012)."),
  GOAL_HINT_AI_MODEL: text.describe("Record the selected model/version (012)."),
  GOAL_HINT_CALIBRATION_REF: text.describe("Record the selected calibration configuration; this does not claim calibration quality (012/014)."),
  GOAL_HINT_FORECAST_SOURCE_ORDER: optional(z.enum(["provider-first", "ai-first"])).transform((value) => value ?? "ai-first")
    .describe("Legacy source/receipt order for workers without the versioned Local Engine first workflow."),
  GOAL_HINT_API_PREDICTION_FALLBACK_ENABLED: enabled.describe("Opt in to a verified API-Football fallback for Local Engine first evaluation outside the production worker."),
  GOAL_HINT_AI_PROMOTION_REF: text.describe("Historical evaluation reference retained for compatibility; optional AI precedence makes no measured-improvement claim."),
  GOAL_HINT_RESEARCH_PROVIDER: text.describe("Select a licensed research provider (010/011)."),
  GOAL_HINT_RESEARCH_LICENSE_REF: text.describe("Record permitted research retrieval and reuse (011)."),
  GOAL_HINT_RESEARCH_HOSTS: optional(z.string().transform((value) => value.split(",").map((host) => host.trim().toLowerCase()))
    .pipe(z.array(z.string().regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/u)).min(1).max(16)))
    .describe("Exact approved authoritative club, competition or trusted publisher hosts; source fetching never broadens this list."),
  GOAL_HINT_EVIDENCE_POLICY_REF: text.describe("Record minimum evidence, conflicts and missing-data rules (011)."),
  GOAL_HINT_FRESHNESS_POLICY_REF: text.describe("Record source/status freshness and unknown-update-time handling (008/011/022)."),
  GOAL_HINT_PROBABILITY_SUM_TOLERANCE: tolerance.describe("Use the probability sum tolerance approved for the active market rule version; leave unset for its default (005)."),
  GOAL_HINT_CONSISTENCY_TOLERANCE: tolerance.describe("Use the consistency tolerance approved for the active market rule version; leave unset for its default (005)."),
  GOAL_HINT_JOB_REQUEST_LIMIT: count.describe("Set a positive per-job request limit (010/020)."),
  GOAL_HINT_JOB_TOKEN_LIMIT: count.describe("Set a positive per-job token limit (010/012)."),
  GOAL_HINT_JOB_TIMEOUT_SECONDS: count.describe("Set a positive bounded job timeout (010/020)."),
  GOAL_HINT_SHADOW_MAX_JOBS: count.describe("Set the approved maximum private shadow jobs (014/047)."),
  GOAL_HINT_SHADOW_BUDGET_USD_CENTS: money.describe("Set an approved bounded private shadow budget in integer US cents (014/047)."),
  GOAL_HINT_SHADOW_PROTOCOL_REF: text.describe("Record the private shadow protocol and evidence collection plan (014/047)."),
  GOAL_HINT_PIPELINE_INTEGRITY_REF: text.describe("Record passing quota, publication, cutoff, settlement and recovery prerequisites (020–027/047)."),
  GOAL_HINT_QUALITY_QUALIFICATION_REF: text.describe("Record measured prospective sample, baseline, calibration and coverage qualification (014/047)."),
  GOAL_HINT_RELEASE_APPROVAL_REF: text.describe("Record production release approval, including legal, operational and recovery readiness (048/049)."),
  GOAL_HINT_ANALYTICS_ENABLED: enabledByDefault.describe("Use true or false (default true); consent-gated first-party analytics also needs the database capability."),
  GOAL_HINT_ANALYTICS_SECRET: optional(z.string().min(32).regex(/^\S+$/)).describe("Supply at least 32 random characters without whitespace; required in production to key visitor and sign-in hashes."),
  GOAL_HINT_ANALYTICS_ADMIN_USERNAME: optional(z.string().trim().min(3).max(64).regex(/^[A-Za-z0-9._@-]+$/)).describe("Existing legacy sessions only. Shared administrator sign-in uses GOAL_HINT_ADMIN_PHONES."),
  GOAL_HINT_ANALYTICS_ADMIN_PASSWORD_HASH: optional(z.string().regex(/^scrypt:\d+:\d+:\d+:[A-Za-z0-9_-]{16,}:[A-Za-z0-9_-]{32,}$/)).describe("Existing legacy sessions only. Use GOAL_HINT_ADMIN_PASSWORD for shared administrator sign-in."),
  GOAL_HINT_ANALYTICS_RETENTION_DAYS: optional(integer.pipe(z.int().min(1).max(1_095))).describe("Use whole days from 1 to 1095; the dashboard can override it. Defaults to 395 (13 months)."),
  GOAL_HINT_ANALYTICS_GEO_SOURCE: optional(z.enum(["timezone", "cloudflare", "vercel"])).transform((value) => value ?? "timezone")
    .describe("Use timezone (default), cloudflare or vercel; edge headers are trusted only when the site is served through that edge."),
  GOAL_HINT_ADMIN_PHONES: optional(z.string().max(4096).refine((value) => parseMemberAdminPhones(value) !== null))
    .describe("Use a private JSON array of canonical country-code phone strings for administrator access."),
  GOAL_HINT_ADMIN_PASSWORD: optional(z.string().min(8).max(128).regex(/^[^\u0000-\u001f\u007f]+$/u))
    .describe("Private shared administrator password (8–128 characters) for configured administrator phones."),
  GOAL_HINT_ADS_ENABLED: disabledFeature.describe("Advertising is disabled at launch; approval and consent requirements remain unresolved."),
  GOAL_HINT_DARK_MODE_ENABLED: disabledFeature.describe("Dark mode is disabled at launch."),
  GOAL_HINT_EXACT_SCORES_ENABLED: disabledFeature.describe("Exact scores are excluded until explicit approval and score-distribution validation."),
  GOAL_HINT_LOCALES: z.literal("en").optional().describe("English is the only launch locale."),
});

export type PolicyIssue = Readonly<{ field: string; reason: string }>;

export class RuntimePolicyError extends Error {
  readonly issues: readonly PolicyIssue[];

  constructor(issues: readonly PolicyIssue[]) {
    super(`Runtime policy is invalid:\n${issues.map(({ field, reason }) => `- ${field}: ${reason}`).join("\n")}`);
    this.name = "RuntimePolicyError";
    this.issues = freeze([...issues]);
  }
}

const secret = (value: string | null) => value === null ? null : new Secret(value);

const flutterwaveWebhookPath = "/api/payments/flutterwave/webhook";
const shulekeeperWebhookPath = "/api/payments/shulekeeper/webhook";
const hostedPaymentOrigins = { staging: "https://test.goalhint.com", production: "https://goalhint.com" } as const;

function privatePaymentToken(value: string | null): string | null {
  return value && value.length <= 4096 && /^[^\s\u0000-\u001f\u007f]+$/u.test(value) ? value : null;
}

function validPaymentWebhookUrl(value: string | null, path: string, hostedOrigin: string | null): string | null {
  if (!value) return null;
  if (hostedOrigin) return value === `${hostedOrigin}${path}` ? value : null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  return url.protocol === "https:" && url.href === `${url.origin}${path}` && url.href === value &&
    url.hostname.includes(".") && !url.port && !isIP(url.hostname) && !/(?:^|\.)(?:localhost|goalhint\.com)$/u.test(url.hostname)
    ? value : null;
}

function paymentEnvironment(settings: z.output<typeof environmentSchema>) {
  const deployment = settings.GOAL_HINT_DEPLOYMENT_ENVIRONMENT;
  const hosted = settings.NODE_ENV === "production" && (deployment === "production" || deployment === "staging");
  const local = deployment === "development" || deployment === null && settings.NODE_ENV !== "production";
  const mode = hosted && deployment === "production" ? "live" : hosted || local ? "sandbox" : null;
  return { mode, hostedOrigin: hosted ? hostedPaymentOrigins[deployment] : null } as const;
}

function flutterwaveConfig(settings: z.output<typeof environmentSchema>, environment: ReturnType<typeof paymentEnvironment>) {
  const { mode, hostedOrigin } = environment;
  const publicKey = privatePaymentToken(settings.GOAL_HINT_FLUTTERWAVE_PUBLIC_KEY);
  const secretKey = privatePaymentToken(settings.GOAL_HINT_FLUTTERWAVE_SECRET_KEY);
  const keySuffix = mode === "live" ? "-" : "_TEST-";
  const configuredKey = (value: string | null, prefix: string) => mode && value?.startsWith(prefix + keySuffix) &&
    value.length > prefix.length + keySuffix.length ? value : null;
  const usableSecretKey = configuredKey(secretKey, "FLWSECK");
  const webhookUrl = mode ? validPaymentWebhookUrl(settings.GOAL_HINT_FLUTTERWAVE_WEBHOOK_URL, flutterwaveWebhookPath, hostedOrigin) : null;
  const configuredWebhookSecret = privatePaymentToken(settings.GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET);
  const webhookSecret = webhookUrl ? configuredWebhookSecret : null;
  const checkoutIssues: FlutterwaveSetupIssue[] = [];
  if (!mode) checkoutIssues.push("mode");
  else {
    if (!usableSecretKey) checkoutIssues.push("server-key");
    if (hostedOrigin && !webhookUrl) checkoutIssues.push("webhook-url");
    if (hostedOrigin && !configuredWebhookSecret) checkoutIssues.push("webhook-secret");
  }

  return {
    mode,
    markets: { merchantId: settings.GOAL_HINT_FLUTTERWAVE_ACCOUNT_ID?.trim() ?? "" },
    checkoutOrigin: hostedOrigin,
    secretKey: secret(usableSecretKey),
    webhookSecret: secret(webhookSecret),
    webhookUrl: secret(webhookSecret ? webhookUrl : null),
    publicKey: secret(configuredKey(publicKey, "FLWPUBK")),
    encryptionKey: secret(mode ? privatePaymentToken(settings.GOAL_HINT_FLUTTERWAVE_ENCRYPTION_KEY) : null),
    checkoutIssues,
    checkoutReady: checkoutIssues.length === 0,
  } as const;
}

function shulekeeperConfig(settings: z.output<typeof environmentSchema>, environment: ReturnType<typeof paymentEnvironment>) {
  const { mode, hostedOrigin } = environment;
  const apiKey = mode ? privatePaymentToken(settings.GOAL_HINT_SHULEKEEPER_API_KEY) : null;
  const endpoint = settings.GOAL_HINT_SHULEKEEPER_WEBHOOK_URL;
  const webhookUrl = mode
    ? validPaymentWebhookUrl(endpoint, shulekeeperWebhookPath, hostedOrigin)
      ?? (!hostedOrigin ? validPaymentWebhookUrl(endpoint, shulekeeperWebhookPath, hostedPaymentOrigins.staging) : null)
    : null;
  const callbackKey = privatePaymentToken(settings.GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET);
  const webhookSecret = webhookUrl && callbackKey && callbackKey.length >= 16 ? callbackKey : null;
  const merchantKey = apiKey && /^skp_[A-Za-z0-9_-]{64}$/u.test(apiKey) ? apiKey : null;
  return {
    mode,
    apiKey: secret(merchantKey),
    webhookSecret: secret(webhookSecret),
    webhookUrl: secret(webhookSecret ? webhookUrl : null),
    checkoutReady: settings.GOAL_HINT_SHULEKEEPER_ENABLED && hostedOrigin !== null && !!merchantKey && !!webhookSecret,
  };
}

function assemble(settings: z.output<typeof environmentSchema>) {
  const payment = paymentEnvironment(settings);
  return freeze({
    mode: settings.NODE_ENV,
    scope: settings.GOAL_HINT_OPERATION_SCOPE,
    public: publicPolicy,
    rules: operatingRules,
    flutterwave: flutterwaveConfig(settings, payment),
    shulekeeper: shulekeeperConfig(settings, payment),
    capabilities: {
      database: settings.GOAL_HINT_DATABASE_ENABLED,
      football: settings.GOAL_HINT_FOOTBALL_ENABLED,
      ai: settings.GOAL_HINT_AI_ENABLED && settings.AI_API_KEY !== null,
      research: settings.GOAL_HINT_RESEARCH_ENABLED && settings.RESEARCH_API_KEY !== null,
    },
    secrets: {
      databaseUrl: secret(settings.DATABASE_URL),
      testDatabaseUrl: secret(settings.TEST_DATABASE_URL),
      migrationDatabaseUrl: secret(settings.MIGRATION_DATABASE_URL),
      footballKey: secret(settings.API_FOOTBALL_KEY),
      aiKey: secret(settings.AI_API_KEY),
      slipAiKey: secret(settings.GOAL_HINT_SLIP_AI_KEY),
      researchKey: secret(settings.RESEARCH_API_KEY),
      manageBetCodesApiKey: secret(settings.GOAL_HINT_MANAGE_BET_CODES_API_KEY),
      analyticsSecret: secret(settings.GOAL_HINT_ANALYTICS_SECRET),
      analyticsPasswordHash: secret(settings.GOAL_HINT_ANALYTICS_ADMIN_PASSWORD_HASH),
      adminPhones: secret(settings.GOAL_HINT_ADMIN_PHONES),
      adminPassword: secret(settings.GOAL_HINT_ADMIN_PASSWORD),
    },
    choices: {
      bookingBudget: { daily: settings.GOAL_HINT_BOOKING_DAILY_CREDITS, monthly: settings.GOAL_HINT_BOOKING_MONTHLY_CREDITS,
        reserve: settings.GOAL_HINT_BOOKING_RESERVE_CREDITS },
      subscriptionIdentity: {
        contactPhone: settings.GOAL_HINT_CUSTOMER_SUPPORT_NUMBER, whatsappPhone: settings.GOAL_HINT_CUSTOMER_SUPPORT_WHATSAPP_NUMBER,
      },
      database: {
        connectionMode: settings.GOAL_HINT_DATABASE_CONNECTION_MODE,
        poolLimit: settings.GOAL_HINT_DATABASE_POOL_LIMIT,
        connectTimeoutMs: settings.GOAL_HINT_DATABASE_CONNECT_TIMEOUT_MS,
        acquireTimeoutMs: settings.GOAL_HINT_DATABASE_ACQUIRE_TIMEOUT_MS,
        idleTimeoutSeconds: settings.GOAL_HINT_DATABASE_IDLE_TIMEOUT_SECONDS,
        tlsMode: settings.GOAL_HINT_DATABASE_TLS_MODE,
        tlsCaFile: settings.GOAL_HINT_DATABASE_TLS_CA_FILE,
        accessRef: settings.GOAL_HINT_DATABASE_ACCESS_REF,
      },
      competitionIds: settings.GOAL_HINT_COMPETITION_IDS,
      football: {
        payableMonthlyUsdCents: settings.API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS,
        existingPrepaid: settings.GOAL_HINT_FOOTBALL_EXISTING_PREPAID,
        privateUseRef: settings.GOAL_HINT_FOOTBALL_PRIVATE_USE_REF,
        accountEvidenceRef: settings.GOAL_HINT_FOOTBALL_ACCOUNT_EVIDENCE_REF,
        publicRightsRef: settings.GOAL_HINT_FOOTBALL_PUBLIC_RIGHTS_REF,
        trialRequestLimit: settings.GOAL_HINT_FOOTBALL_TRIAL_REQUEST_LIMIT,
      },
      odds: {
        enabled: settings.GOAL_HINT_ODDS_IMPORT_ENABLED,
        bookmakerId: settings.GOAL_HINT_ODDS_BOOKMAKER_ID,
        fallbackBookmakerIds: settings.GOAL_HINT_ODDS_BOOKMAKER_FALLBACK_IDS ?? [],
        bookmakerScope: settings.GOAL_HINT_ODDS_BOOKMAKER_SCOPE,
        rightsRef: settings.GOAL_HINT_FOOTBALL_ODDS_RIGHTS_REF,
      },
      officialBestPick: { ...defaultOfficialBestPickPolicy, minimumConfidence: settings.GOAL_HINT_OFFICIAL_MIN_CONFIDENCE,
        quoteFreshnessMs: settings.GOAL_HINT_OFFICIAL_ODDS_FRESH_MINUTES * 60_000 },
      teamCodes: { enabled: settings.GOAL_HINT_TEAM_CODES_IMPORT_ENABLED },
      liveDetails: { enabled: settings.GOAL_HINT_LIVE_DETAILS_ENABLED },
      historyImport: { enabled: settings.GOAL_HINT_HISTORY_IMPORT_ENABLED },
      footballResponseArchive: { enabled: settings.GOAL_HINT_FOOTBALL_RESPONSE_ARCHIVE_ENABLED },
      coordinatedFootball: { enabled: settings.GOAL_HINT_COORDINATED_FOOTBALL_ENABLED,
        forecastConcurrency: settings.GOAL_HINT_FOOTBALL_FORECAST_CONCURRENCY },
      preMatchBatch: {
        // The stored-only slips publisher has its own database role and authorization, without a football provider scope.
        enabled: settings.GOAL_HINT_PRE_MATCH_BATCH_ENABLED && settings.NODE_ENV === "production" &&
          settings.GOAL_HINT_DEPLOYMENT_ENVIRONMENT === "production",
        exceptionDate: settings.GOAL_HINT_PRE_MATCH_BATCH_EXCEPTION_DATE,
        processReserveMinutes: settings.GOAL_HINT_PRE_MATCH_BATCH_PROCESS_RESERVE_MINUTES,
      },
      footballScheduler: {
        secondLimit: settings.GOAL_HINT_FOOTBALL_REQUESTS_PER_SECOND, minuteLimit: settings.GOAL_HINT_FOOTBALL_REQUESTS_PER_MINUTE,
        activePollMs: settings.GOAL_HINT_FOOTBALL_ACTIVE_POLL_SECONDS * 1_000,
        approachPollMs: settings.GOAL_HINT_FOOTBALL_APPROACH_POLL_SECONDS * 1_000,
        idlePollMs: settings.GOAL_HINT_FOOTBALL_IDLE_POLL_SECONDS * 1_000,
        liveStatisticsMs: settings.GOAL_HINT_FOOTBALL_LIVE_STATISTICS_SECONDS * 1_000,
        lineupLeadMs: settings.GOAL_HINT_FOOTBALL_LINEUP_LEAD_MINUTES * 60_000,
        lineupIntervalMs: settings.GOAL_HINT_FOOTBALL_LINEUP_POLL_MINUTES * 60_000,
        oddsSweepMs: settings.GOAL_HINT_ODDS_SWEEP_HOURS * 3_600_000,
        oddsReconciliationMs: settings.GOAL_HINT_ODDS_RECONCILIATION_MINUTES * 60_000,
      },
      budgets: {
        aiBillingMode: settings.GOAL_HINT_AI_BILLING_MODE,
        aiMonthlyUsdCents: settings.GOAL_HINT_AI_MONTHLY_BUDGET_USD_CENTS,
        researchMonthlyUsdCents: settings.GOAL_HINT_RESEARCH_MONTHLY_BUDGET_USD_CENTS,
        infrastructureMonthlyUsdCents: settings.GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS,
        approvalRef: settings.GOAL_HINT_BUDGET_APPROVAL_REF,
      },
      ai: { provider: settings.GOAL_HINT_AI_PROVIDER, model: settings.GOAL_HINT_AI_MODEL, calibrationRef: settings.GOAL_HINT_CALIBRATION_REF },
      forecasts: { sourceOrder: settings.GOAL_HINT_FORECAST_SOURCE_ORDER, apiFallbackEnabled: settings.GOAL_HINT_API_PREDICTION_FALLBACK_ENABLED,
        aiPromotionRef: settings.GOAL_HINT_AI_PROMOTION_REF, sparsePriorCohorts: settings.GOAL_HINT_SPARSE_GOAL_PRIOR_COHORTS ?? [] },
      research: { provider: settings.GOAL_HINT_RESEARCH_PROVIDER, licenseRef: settings.GOAL_HINT_RESEARCH_LICENSE_REF, hosts: settings.GOAL_HINT_RESEARCH_HOSTS },
      evidencePolicyRef: settings.GOAL_HINT_EVIDENCE_POLICY_REF,
      freshnessPolicyRef: settings.GOAL_HINT_FRESHNESS_POLICY_REF,
      probabilitySumTolerance: settings.GOAL_HINT_PROBABILITY_SUM_TOLERANCE ?? marketRules.probabilitySumTolerance,
      consistencyTolerance: settings.GOAL_HINT_CONSISTENCY_TOLERANCE ?? marketRules.consistencyTolerance,
      job: { requestLimit: settings.GOAL_HINT_JOB_REQUEST_LIMIT, tokenLimit: settings.GOAL_HINT_JOB_TOKEN_LIMIT, timeoutSeconds: settings.GOAL_HINT_JOB_TIMEOUT_SECONDS },
      shadow: { maximumJobs: settings.GOAL_HINT_SHADOW_MAX_JOBS, budgetUsdCents: settings.GOAL_HINT_SHADOW_BUDGET_USD_CENTS, protocolRef: settings.GOAL_HINT_SHADOW_PROTOCOL_REF },
      pipelineIntegrityRef: settings.GOAL_HINT_PIPELINE_INTEGRITY_REF,
      qualityQualificationRef: settings.GOAL_HINT_QUALITY_QUALIFICATION_REF,
      releaseApprovalRef: settings.GOAL_HINT_RELEASE_APPROVAL_REF,
      analytics: {
        enabled: settings.GOAL_HINT_ANALYTICS_ENABLED,
        adminUsername: settings.GOAL_HINT_ANALYTICS_ADMIN_USERNAME,
        retentionDays: settings.GOAL_HINT_ANALYTICS_RETENTION_DAYS,
        geoSource: settings.GOAL_HINT_ANALYTICS_GEO_SOURCE,
      },
    },
  });
}

export type RuntimePolicy = ReturnType<typeof assemble>;
const operations = ["database", "database-migration", "football", "research", "ai", "private-shadow", "publication"] as const;
export type Operation = typeof operations[number];

export function isLoopbackDatabaseHost(host: string): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(host);
}

function databaseApprovalRequired(policy: RuntimePolicy, migration = false): boolean {
  const target = migration ? policy.secrets.migrationDatabaseUrl
    : policy.mode === "test" ? policy.secrets.testDatabaseUrl : policy.secrets.databaseUrl;
  return policy.mode === "production" || (target !== null && !isLoopbackDatabaseHost(new URL(target.read()).hostname));
}

// Allow existing environment files to retain retired settings during rollout.
const retiredSetting = /^GOAL_HINT_(?:ADMIN_PASSWORD_HASH|SLIP_ODDS_REFRESH_ENABLED|OFFICIAL_MIN_ODDS|OFFICIAL_PROBABILITY_TIE_BP|(?:SMS|WHATSAPP)_[A-Z_]+|(?:MTN_MOMO|AIRTEL_MONEY)_(?:NUMBER|NAME|MENU_SHORTCUT))$/u;

/** Pure parsing for isolated contracts/tests; never mutates env or performs I/O. */
export function parseRuntimePolicy(env: Environment): RuntimePolicy {
  const issues: PolicyIssue[] = [];
  const shape = environmentSchema.shape;
  const maskedLocalSettings = new Set(env.__GOAL_HINT_LOCAL_ENV_MASK?.split(","));
  for (const key of Object.keys(env)) {
    if (env[key] === "" && maskedLocalSettings.has(key)) continue;
    if (key.startsWith("NEXT_PUBLIC_") && key !== "NEXT_PUBLIC_GOAL_HINT_DEMO" && key !== "NEXT_PUBLIC_GOAL_HINT_LOCAL_FOOTBALL") {
      issues.push({ field: "NEXT_PUBLIC_*", reason: "Runtime settings must stay server-owned; public settings come from publicPolicy." });
    } else if (key.startsWith("GOAL_HINT_") && !(key in shape) && !retiredSetting.test(key)) {
      issues.push({ field: "GOAL_HINT_*", reason: "Unknown policy setting; use the documented environment contract." });
    }
  }
  const result = environmentSchema.safeParse(Object.fromEntries(Object.keys(shape).map((key) =>
    [key, env[key] === "" && maskedLocalSettings.has(key) ? undefined : env[key]])));
  if (!result.success) {
    for (const issue of result.error.issues) {
      const key = issue.path[0] as keyof typeof shape;
      issues.push({ field: key, reason: shape[key].description ?? "Invalid setting." });
    }
  }
  if (issues.length > 0 || !result.success) throw new RuntimePolicyError(issues);
  const policy = assemble(result.data);
  const contradictions = consistencyIssues(policy);
  if (contradictions.length > 0) throw new RuntimePolicyError(contradictions);
  // A declared capability is checked at startup as well as at each later operation.
  if (policy.capabilities.database) validateOperationConfiguration(policy, "database");
  for (const operation of ["football", "research", "ai"] as const) {
    if (policy.capabilities[operation]) validateOperationConfiguration(policy, operation);
  }
  if (policy.scope === "shadow") validateOperationConfiguration(policy, "private-shadow");
  if (policy.scope === "production") validateOperationConfiguration(policy, "publication");
  return policy;
}

function validateOperationConfiguration(policy: RuntimePolicy, operation: Operation): void {
  const issues: PolicyIssue[] = [];
  const need = (field: keyof typeof environmentSchema.shape, value: unknown) => {
    if (value === null || value === false || value === undefined || (typeof value === "number" && value <= 0)) {
      issues.push({ field, reason: environmentSchema.shape[field].description ?? "Required for this operation." });
    }
  };
  if (operation === "database" || operation === "database-migration") {
    const migration = operation === "database-migration";
    need("GOAL_HINT_DATABASE_ENABLED", policy.capabilities.database);
    need(migration ? "MIGRATION_DATABASE_URL" : policy.mode === "test" ? "TEST_DATABASE_URL" : "DATABASE_URL",
      migration ? policy.secrets.migrationDatabaseUrl : policy.mode === "test" ? policy.secrets.testDatabaseUrl : policy.secrets.databaseUrl);
    if (databaseApprovalRequired(policy, migration)) {
      need("GOAL_HINT_DATABASE_CONNECTION_MODE", policy.choices.database.connectionMode);
      need("GOAL_HINT_DATABASE_POOL_LIMIT", policy.choices.database.poolLimit);
      if (policy.choices.database.tlsMode !== "required") need("GOAL_HINT_DATABASE_TLS_MODE", null);
      need("GOAL_HINT_DATABASE_ACCESS_REF", policy.choices.database.accessRef);
      if (policy.choices.budgets.infrastructureMonthlyUsdCents === null) need("GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS", null);
      need("GOAL_HINT_BUDGET_APPROVAL_REF", policy.choices.budgets.approvalRef);
    }
  } else {
    if (policy.mode === "test") issues.push({ field: "NODE_ENV", reason: "Test configuration cannot authorize paid/provider calls, shadow runs or public publication." });
    if (policy.scope === "disabled") issues.push({ field: "GOAL_HINT_OPERATION_SCOPE", reason: "Live operations are disabled; select an approved bounded trial or qualified later phase." });

    const football = () => {
      need("GOAL_HINT_FOOTBALL_ENABLED", policy.capabilities.football);
      need("API_FOOTBALL_KEY", policy.secrets.footballKey);
      const { existingPrepaid, payableMonthlyUsdCents } = policy.choices.football;
      if (payableMonthlyUsdCents === null && (!existingPrepaid || policy.mode !== "production" || policy.scope !== "production")) {
        need("API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS", null);
      }
      need("GOAL_HINT_BUDGET_APPROVAL_REF", policy.choices.budgets.approvalRef);
      need("GOAL_HINT_FOOTBALL_PRIVATE_USE_REF", policy.choices.football.privateUseRef);
      if (policy.scope === "trial") need("GOAL_HINT_FOOTBALL_TRIAL_REQUEST_LIMIT", policy.choices.football.trialRequestLimit);
      else {
        need("GOAL_HINT_FOOTBALL_ACCOUNT_EVIDENCE_REF", policy.choices.football.accountEvidenceRef);
        need("GOAL_HINT_COMPETITION_IDS", policy.choices.competitionIds);
      }
    };
    const job = () => {
      need("GOAL_HINT_JOB_REQUEST_LIMIT", policy.choices.job.requestLimit);
      need("GOAL_HINT_JOB_TIMEOUT_SECONDS", policy.choices.job.timeoutSeconds);
      need("GOAL_HINT_BUDGET_APPROVAL_REF", policy.choices.budgets.approvalRef);
    };
    const ai = () => {
      need("GOAL_HINT_AI_ENABLED", policy.capabilities.ai);
      need("AI_API_KEY", policy.secrets.aiKey);
      need("GOAL_HINT_AI_PROVIDER", policy.choices.ai.provider);
      need("GOAL_HINT_AI_MODEL", policy.choices.ai.model);
      if (policy.choices.budgets.aiBillingMode !== "usage-based") need("GOAL_HINT_AI_MONTHLY_BUDGET_USD_CENTS", policy.choices.budgets.aiMonthlyUsdCents);
      need("GOAL_HINT_JOB_TOKEN_LIMIT", policy.choices.job.tokenLimit);
      job();
    };
    const research = () => {
      need("GOAL_HINT_RESEARCH_ENABLED", policy.capabilities.research);
      need("RESEARCH_API_KEY", policy.secrets.researchKey);
      need("GOAL_HINT_RESEARCH_PROVIDER", policy.choices.research.provider);
      need("GOAL_HINT_RESEARCH_LICENSE_REF", policy.choices.research.licenseRef);
      need("GOAL_HINT_RESEARCH_MONTHLY_BUDGET_USD_CENTS", policy.choices.budgets.researchMonthlyUsdCents);
      job();
    };
    if (operation === "football") football();
    if (operation === "ai") ai();
    if (operation === "research") research();
    if (operation === "private-shadow" || operation === "publication") {
      // With AI enabled, the provider baseline publishes first and AI is captured beside it; a disabled AI capability runs
      // validated provider forecasts only. AI-first publication needs AI and an owner-approved promotion reference.
      football();
      if (policy.capabilities.ai) { ai(); need("GOAL_HINT_CALIBRATION_REF", policy.choices.ai.calibrationRef); } else job();
      if (policy.capabilities.research) research();
      need("GOAL_HINT_EVIDENCE_POLICY_REF", policy.choices.evidencePolicyRef);
      need("GOAL_HINT_FRESHNESS_POLICY_REF", policy.choices.freshnessPolicyRef);
      need("GOAL_HINT_PROBABILITY_SUM_TOLERANCE", policy.choices.probabilitySumTolerance);
      need("GOAL_HINT_CONSISTENCY_TOLERANCE", policy.choices.consistencyTolerance);
      need("GOAL_HINT_PIPELINE_INTEGRITY_REF", policy.choices.pipelineIntegrityRef);
      if (policy.choices.budgets.infrastructureMonthlyUsdCents === null) need("GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS", null);
      if (operation === "private-shadow") {
        if (policy.scope !== "shadow") issues.push({ field: "GOAL_HINT_OPERATION_SCOPE", reason: "Private shadow runs require the explicit shadow scope." });
        need("GOAL_HINT_SHADOW_MAX_JOBS", policy.choices.shadow.maximumJobs);
        need("GOAL_HINT_SHADOW_BUDGET_USD_CENTS", policy.choices.shadow.budgetUsdCents);
        need("GOAL_HINT_SHADOW_PROTOCOL_REF", policy.choices.shadow.protocolRef);
      } else {
        if (policy.scope !== "production") issues.push({ field: "GOAL_HINT_OPERATION_SCOPE", reason: "Trials and private shadow runs cannot publish production forecasts." });
        need("GOAL_HINT_QUALITY_QUALIFICATION_REF", policy.choices.qualityQualificationRef);
        need("GOAL_HINT_RELEASE_APPROVAL_REF", policy.choices.releaseApprovalRef);
        need("GOAL_HINT_FOOTBALL_PUBLIC_RIGHTS_REF", policy.choices.football.publicRightsRef);
      }
    }
  }
  if (issues.length > 0) throw new RuntimePolicyError(issues);
}

function consistencyIssues(policy: RuntimePolicy): PolicyIssue[] {
  const issues: PolicyIssue[] = [];
  if (policy.choices.probabilitySumTolerance !== marketRules.probabilitySumTolerance) {
    issues.push({ field: "GOAL_HINT_PROBABILITY_SUM_TOLERANCE", reason: "Probability sum tolerance must match the approved market rule version; changes require a recorded versioned decision." });
  }
  if (policy.choices.consistencyTolerance !== marketRules.consistencyTolerance) {
    issues.push({ field: "GOAL_HINT_CONSISTENCY_TOLERANCE", reason: "Cross-market consistency tolerance must match the approved market rule version; changes require a recorded versioned decision." });
  }
  if (policy.choices.database.acquireTimeoutMs <= policy.choices.database.connectTimeoutMs) {
    issues.push({ field: "GOAL_HINT_DATABASE_ACQUIRE_TIMEOUT_MS", reason: "Pool acquisition timeout must exceed the connection timeout." });
  }
  // A loopback development database cannot reach visitors outside this machine, so a local
  // live runner may publish there; every remote or hosted target still requires production mode.
  const localDevelopment = policy.mode === "development" && policy.secrets.databaseUrl !== null &&
    isLoopbackDatabaseHost(new URL(policy.secrets.databaseUrl.read()).hostname);
  if (policy.scope === "production" && policy.mode !== "production" && !localDevelopment) {
    issues.push({ field: "NODE_ENV", reason: "Public production publication requires production mode (or a loopback development database)." });
  }
  if (policy.choices.football.existingPrepaid && (policy.mode !== "production" || policy.scope !== "production")) {
    issues.push({ field: "GOAL_HINT_FOOTBALL_EXISTING_PREPAID", reason: "Existing direct prepaid access requires production mode and operation scope." });
  }
  if (policy.secrets.databaseUrl !== null && policy.secrets.testDatabaseUrl !== null
    && new URL(policy.secrets.databaseUrl.read()).href === new URL(policy.secrets.testDatabaseUrl.read()).href) {
    issues.push({ field: "TEST_DATABASE_URL", reason: "The isolated test target must differ from DATABASE_URL; prompt 003 must also verify actual database isolation." });
  }
  if (policy.choices.odds.enabled && policy.choices.odds.bookmakerId === null) {
    issues.push({ field: "GOAL_HINT_ODDS_BOOKMAKER_ID", reason: "Odds imports need a documented primary bookmaker id." });
  }
  if (policy.choices.odds.bookmakerId !== null && policy.choices.odds.fallbackBookmakerIds.includes(policy.choices.odds.bookmakerId)) {
    issues.push({ field: "GOAL_HINT_ODDS_BOOKMAKER_FALLBACK_IDS", reason: "The preferred bookmaker ID cannot appear in the fallback order." });
  }
  if (policy.choices.football.trialRequestLimit !== null
    && policy.choices.football.trialRequestLimit > operatingRules.football.requestsPerProviderDay - operatingRules.football.essentialReserveRequests) {
    issues.push({ field: "GOAL_HINT_FOOTBALL_TRIAL_REQUEST_LIMIT", reason: "Trial allowance must fit inside the nonessential shared daily ceiling; the limiter still counts every dispatch." });
  }
  const { aiMonthlyUsdCents, researchMonthlyUsdCents } = policy.choices.budgets;
  const researchAllowance = policy.capabilities.research ? researchMonthlyUsdCents : 0;
  if (policy.choices.budgets.aiBillingMode !== "usage-based" && policy.choices.shadow.budgetUsdCents !== null && aiMonthlyUsdCents !== null
    && researchAllowance !== null
    && policy.choices.shadow.budgetUsdCents > aiMonthlyUsdCents + researchAllowance) {
    issues.push({ field: "GOAL_HINT_SHADOW_BUDGET_USD_CENTS", reason: "The shadow AI/research allowance must fit inside the separately approved monthly caps; category limits still apply." });
  }
  return issues;
}

export type EvidenceRequirement =
  | "budget-approval" | "database-access" | "football-private-use" | "football-account" | "football-public-rights"
  | "football-odds-rights" | "football-prediction-rounding" | "research-license" | "calibration-configuration" | "evidence-policy" | "freshness-policy"
  | "shadow-protocol" | "pipeline-integrity" | "quality-qualification" | "release-approval" | "ai-promotion";
export type EvidenceVerifier = (reference: string, requirement: EvidenceRequirement) => boolean;

/** References alone never authorize work. Future consumers verify the underlying records. */
export function assertOperationAllowed(policy: RuntimePolicy, operation: Operation, verifyEvidence?: EvidenceVerifier): void {
  if (!operations.includes(operation)) throw new RuntimePolicyError([{ field: "operation", reason: "Unknown operation; no authorization is granted." }]);
  validateOperationConfiguration(policy, operation);
  // Individual paid calls cannot bypass the enclosing shadow or release gate.
  const databaseOperation = operation === "database" || operation === "database-migration";
  const databaseNeedsApproval = databaseApprovalRequired(policy, operation === "database-migration");
  if (!databaseOperation && operation !== "private-shadow" && operation !== "publication") {
    if (policy.scope === "shadow") assertOperationAllowed(policy, "private-shadow", verifyEvidence);
    if (policy.scope === "production") assertOperationAllowed(policy, "publication", verifyEvidence);
  }
  const requirements: [keyof typeof environmentSchema.shape, string | null, EvidenceRequirement][] = [];
  const { choices } = policy;
  if (!databaseOperation || databaseNeedsApproval) {
    requirements.push(["GOAL_HINT_BUDGET_APPROVAL_REF", choices.budgets.approvalRef, "budget-approval"]);
  }
  if (databaseOperation && databaseNeedsApproval) {
    requirements.push(["GOAL_HINT_DATABASE_ACCESS_REF", choices.database.accessRef, "database-access"]);
  }
  if (operation === "football" || operation === "private-shadow" || operation === "publication") {
    requirements.push(["GOAL_HINT_FOOTBALL_PRIVATE_USE_REF", choices.football.privateUseRef, "football-private-use"]);
    if (policy.scope !== "trial") requirements.push(["GOAL_HINT_FOOTBALL_ACCOUNT_EVIDENCE_REF", choices.football.accountEvidenceRef, "football-account"]);
  }
  if (operation === "research" || ((operation === "private-shadow" || operation === "publication") && policy.capabilities.research)) {
    requirements.push(["GOAL_HINT_RESEARCH_LICENSE_REF", choices.research.licenseRef, "research-license"]);
  }
  if (operation === "private-shadow" || operation === "publication") {
    if (policy.capabilities.ai) requirements.push(["GOAL_HINT_CALIBRATION_REF", choices.ai.calibrationRef, "calibration-configuration"]);
    requirements.push(
      ["GOAL_HINT_EVIDENCE_POLICY_REF", choices.evidencePolicyRef, "evidence-policy"],
      ["GOAL_HINT_FRESHNESS_POLICY_REF", choices.freshnessPolicyRef, "freshness-policy"],
      ["GOAL_HINT_PIPELINE_INTEGRITY_REF", choices.pipelineIntegrityRef, "pipeline-integrity"],
    );
    if (operation === "private-shadow") requirements.push(["GOAL_HINT_SHADOW_PROTOCOL_REF", choices.shadow.protocolRef, "shadow-protocol"]);
    else requirements.push(
      ["GOAL_HINT_FOOTBALL_PUBLIC_RIGHTS_REF", choices.football.publicRightsRef, "football-public-rights"],
      ["GOAL_HINT_QUALITY_QUALIFICATION_REF", choices.qualityQualificationRef, "quality-qualification"],
      ["GOAL_HINT_RELEASE_APPROVAL_REF", choices.releaseApprovalRef, "release-approval"],
    );
  }
  const issues: PolicyIssue[] = [];
  for (const [field, reference, requirement] of requirements) {
    let verified = false;
    try {
      verified = reference !== null && verifyEvidence?.(reference, requirement) === true;
    } catch {
      // A verifier may fail with a credential-bearing cause; never propagate it.
    }
    if (!verified) issues.push({ field, reason: `Verified ${requirement} evidence is required at this operation boundary; configuration references alone are insufficient.` });
  }
  if (issues.length > 0) throw new RuntimePolicyError(issues);
}

let cachedPolicy: RuntimePolicy | undefined;

/** Validated once per process; restart after changing configuration. */
export function getRuntimePolicy(): RuntimePolicy {
  cachedPolicy ??= parseRuntimePolicy(process.env);
  return cachedPolicy;
}
