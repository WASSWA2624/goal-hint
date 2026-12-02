import "server-only";

import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { parseRuntimePolicy, type EvidenceVerifier, type RuntimePolicy } from "../config/runtime-policy.ts";
import { createDatabase } from "../database/client.ts";
import { createMysqlQuotaStore } from "../football/quota-mysql-store.ts";
import { createAccountStatusReader, createQuotaRouter } from "./live-account.ts";
import { createLiveQuotaAdmission } from "./live-detail-quota.ts";
import { liveWorkload } from "./live-plan.ts";

/** Use the existing hosted football profile when data and quota have different storage targets. */
export function sharedFootballQuotaPolicy(profile: Readonly<Record<string, string | undefined>>) {
  let target: URL | null = null;
  try { target = new URL(profile.DATABASE_URL ?? ""); } catch { /* Report only the expected target. */ }
  if (profile.GOAL_HINT_DEPLOYMENT_ENVIRONMENT !== "production" || target?.protocol !== "mysql:" || target.pathname !== "/ghprod_prod")
    throw new Error("An approved production football quota database profile is required.");
  return parseRuntimePolicy({
    NODE_ENV: "production", GOAL_HINT_DATABASE_ENABLED: "true", DATABASE_URL: target.href,
    GOAL_HINT_DATABASE_CONNECTION_MODE: "direct", GOAL_HINT_DATABASE_POOL_LIMIT: "2", GOAL_HINT_DATABASE_TLS_MODE: "required",
    GOAL_HINT_DATABASE_TLS_CA_FILE: profile.GOAL_HINT_DATABASE_TLS_CA_FILE,
    GOAL_HINT_DATABASE_ACCESS_REF: profile.GOAL_HINT_DATABASE_ACCESS_REF,
    GOAL_HINT_BUDGET_APPROVAL_REF: profile.GOAL_HINT_BUDGET_APPROVAL_REF,
    GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS: profile.GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS,
    GOAL_HINT_FOOTBALL_REQUESTS_PER_SECOND: profile.GOAL_HINT_FOOTBALL_REQUESTS_PER_SECOND,
    GOAL_HINT_FOOTBALL_REQUESTS_PER_MINUTE: profile.GOAL_HINT_FOOTBALL_REQUESTS_PER_MINUTE,
  });
}

export function createSharedFootballQuotaDatabase(verifyEvidence: EvidenceVerifier) {
  const path = process.env.GOAL_HINT_FOOTBALL_QUOTA_PROFILE;
  if (!path) throw new Error("Set GOAL_HINT_FOOTBALL_QUOTA_PROFILE to the existing approved football database profile.");
  let profile: ReturnType<typeof parseEnv>;
  try { profile = parseEnv(readFileSync(path, "utf8")); }
  catch { throw new Error("The approved football quota database profile could not be read."); }
  const policy = sharedFootballQuotaPolicy(profile);
  return { database: createDatabase(policy, verifyEvidence), shortWindowCaps: policy.choices.footballScheduler };
}

/** Count operator calls as archive work and protect scheduled use of the same account. */
export function createOperatorFootballQuota({ database, shortWindowCaps }: ReturnType<typeof createSharedFootballQuotaDatabase>,
  policy: RuntimePolicy, verifyEvidence: EvidenceVerifier, archiveOnly = true) {
  const readStatus = createAccountStatusReader({ policy, verifyEvidence });
  let workload: ReturnType<typeof liveWorkload> | null = null;
  return createQuotaRouter({ store: createMysqlQuotaStore(database), reserveAsHistory: archiveOnly,
    readStatus: async () => {
      const status = await readStatus();
      workload = liveWorkload(status.dailyLimit, status.secondLimit, status.plan,
        Math.min(status.minuteLimit, shortWindowCaps.minuteLimit), true, true);
      return status;
    },
    admit: createLiveQuotaAdmission(() => workload, undefined, true), shortWindowCaps });
}
