import "server-only";

import { basename } from "node:path";
import { realpathSync } from "node:fs";
import { getRuntimePolicy, isLoopbackDatabaseHost, RuntimePolicyError } from "../server/config/runtime-policy.ts";
import { createReadOnlyDatabase } from "../server/database/client.ts";
import { databasePoolOptions } from "../server/database/connection.ts";
import { inspectRetention, parseRetentionInspection } from "../server/football/retention-inspection.ts";

// No implicit action, legacy invocation, unattended loop, or apply path in this release.
let step = "arguments";
try {
  const options = parseRetentionInspection(process.argv.slice(2));
  step = "profile";
  const policy = getRuntimePolicy();
  if (process.env.GOAL_HINT_HISTORY_IMPORT_ENABLED !== "false" || policy.choices.historyImport.enabled ||
      !policy.capabilities.database) throw new Error();
  const { user, host, database: schema } = databasePoolOptions(policy);
  const isolated = options.target === "isolated";
  const release = isolated ? "isolated" : basename(realpathSync(process.cwd()));
  if (!user || (isolated
    ? policy.mode !== "test" || !host || !isLoopbackDatabaseHost(host) || schema !== "goal_hint_test"
    : policy.mode !== "production" || !/^[a-f0-9]{40}-(production|staging)$/u.test(release) ||
      !release.endsWith(`-${options.target}`) || schema !== (options.target === "production" ? "ghprod_prod" : "ghprod_test") ||
      (options.target === "production" && user !== "ghprod_live"))) throw new Error();
  step = "connection";
  const database = createReadOnlyDatabase(policy);
  try {
    step = "inspection";
    const result = await inspectRetention(database, options, user);
    step = "disconnect";
    await database.disconnect();
    console.log(JSON.stringify({ event: "retention-inspection", release, ...result }));
  } finally {
    if (!database.closed) await database.disconnect();
  }
} catch (error) {
  const reason = error instanceof RuntimePolicyError && error.issues.some(({ field }) => field === "GOAL_HINT_*")
    ? "unsupported-profile" : step;
  console.error(JSON.stringify({ event: "retention-inspection-failed", reason, writesEnabled: false }));
  process.exitCode = 1;
}
