import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { createInterface } from "node:readline/promises";
import { subscriptionDayMs } from "../src/domain/subscription-period.ts";

const stagingOrigin = "https://test.goalhint.com";
const scenarios = {
  "mtn-registered": { network: "mtn", route: "registered", baseUgx: 1100 },
  "airtel-registered": { network: "airtel", route: "registered", baseUgx: 2200 },
  "mtn-alternate": { network: "mtn", route: "alternate", baseUgx: 1100 },
  "airtel-alternate": { network: "airtel", route: "alternate", baseUgx: 2200 },
  "mtn-split": { network: "mtn", route: "registered", baseUgx: 5500, walletUgx: 1000 },
  "airtel-split": { network: "airtel", route: "alternate", baseUgx: 5500, walletUgx: 1000 },
  "mtn-topup": { network: "mtn", route: "alternate", baseUgx: 2000, purpose: "topup" },
  "airtel-topup": { network: "airtel", route: "registered", baseUgx: 2000, purpose: "topup" },
  "mtn-cancel": { network: "mtn", route: "registered", baseUgx: 5500, walletUgx: 1000, outcome: "cancelled" },
  "airtel-fail": { network: "airtel", route: "alternate", baseUgx: 5500, walletUgx: 1000, outcome: "rejected" },
};
const blockedAttempts = ["wrong-code", "expired-code", "old-code-after-resend", "old-code-after-number-change",
  "code-in-another-session", "code-for-another-attempt", "unconfirmed-quote"];
const operatorChecks = ["quote-switch-all-three-packages-before-sms", "yoola-mtn-and-airtel-delivery-and-code",
  "registered-number-without-sms", "back-retry-return-and-webhook-replay", "both-themes-and-viewports",
  "flutter-system-browser-handoff", "pending-split-holds-and-spendable-balance", "legacy-writes-rejected-and-history-readable",
  "account-scope-and-support", "wallet-only-and-earned-days"];
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu;
const providerId = /^[1-9]\d{0,19}$/u;
const hasEvidence = value => typeof value === "string" && value.trim().length > 0;
const sandboxKey = /^FLWSECK_TEST-\S+$/u;

const fromLabels = (labels, value) => Object.fromEntries(labels.map(label => [label, value(label)]));
const expectsGrant = ({ purpose = "plan", outcome = "approved" }) => purpose === "plan" && outcome === "approved";
const template = () => ({
  origin: stagingOrigin,
  commit: "",
  cases: fromLabels(Object.keys(scenarios), label => ({
    requestId: "", requestKey: "", providerId: "", evidence: "",
    ...(expectsGrant(scenarios[label]) ? { expectedGrant: { accountId: "", planId: "", durationDays: null, previousEndsAt: null } } : {}),
  })),
  blockedAttempts: fromLabels(blockedAttempts, () => ""),
  operatorChecks: fromLabels(operatorChecks, () => ""),
});

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function validateEvidence(evidence) {
  check(evidence?.origin === stagingOrigin && /^[a-f\d]{40}$/u.test(evidence.commit), "Expected the staging origin and full release commit.");
  const requestIds = new Set(), requestKeys = new Set(), providerIds = new Set();
  for (const [label, spec] of Object.entries(scenarios)) {
    const item = evidence.cases?.[label];
    check(uuid.test(item?.requestId) && uuid.test(item?.requestKey) && providerId.test(item?.providerId)
      && hasEvidence(item?.evidence), `${label} is missing request IDs, provider ID or evidence.`);
    if (expectsGrant(spec)) {
      const grant = item.expectedGrant;
      check(uuid.test(grant?.accountId) && uuid.test(grant?.planId) && Number.isSafeInteger(grant?.durationDays)
        && grant.durationDays > 0, `${label} requires the expected member, plan and configured duration.`);
      const previousEnd = Date.parse(grant.previousEndsAt);
      check(grant.previousEndsAt === null || Number.isFinite(previousEnd)
        && new Date(previousEnd).toISOString() === grant.previousEndsAt, `${label} requires a UTC previous expiry or null.`);
    }
    check(!requestIds.has(item.requestId) && !requestKeys.has(item.requestKey) && !providerIds.has(item.providerId),
      `${label} reuses another case's identity.`);
    requestIds.add(item.requestId);
    requestKeys.add(item.requestKey);
    providerIds.add(item.providerId);
  }
  for (const label of blockedAttempts) {
    const key = evidence.blockedAttempts?.[label];
    check(uuid.test(key) && !requestKeys.has(key), `${label} requires a separate request key with no charge.`);
    requestKeys.add(key);
  }
  for (const label of operatorChecks) {
    check(hasEvidence(evidence.operatorChecks?.[label]), `${label} is missing operator evidence.`);
  }
}

async function openStagingDatabase() {
  let target;
  try { target = new URL(process.env.CHECKOUT_STAGING_READ_URL ?? ""); } catch {
    throw new Error("Set CHECKOUT_STAGING_READ_URL to the staging database read-only URL.");
  }
  check(target.protocol === "mysql:" && target.pathname === "/ghprod_test" && target.username && !target.search && !target.hash,
    "Use the staging ghprod_test database and a read-only account.");
  const caFile = process.env.GOAL_HINT_DATABASE_TLS_CA_FILE;
  const { default: mariadb } = await import("mariadb");
  let db;
  try {
    const host = target.hostname.replace(/^\[|\]$/g, "");
    const ca = caFile ? await readFile(caFile) : undefined;
    db = await mariadb.createConnection({ host, port: Number(target.port || 3306), database: "ghprod_test",
      user: decodeURIComponent(target.username), password: decodeURIComponent(target.password), permitRedirect: false,
      timezone: "+00:00", sessionVariables: { time_zone: "+00:00" },
      ssl: { host, ...(isIP(host) === 0 ? { servername: host } : {}), rejectUnauthorized: true,
        ...(ca === undefined ? {} : { ca }) } });
    const [transport] = await db.query("SHOW SESSION STATUS LIKE 'Ssl_cipher'");
    check(transport?.Value, "Staging verification requires a TLS database connection.");
    await db.query("START TRANSACTION READ ONLY");
    return db;
  } catch {
    await db?.end();
    throw new Error("Could not open a read-only transaction on the staging database.");
  }
}

async function needSingleRequest(db, requestId, requestKey, label) {
  const rows = await db.query(`SELECT id, requestKey, accountId, purpose, status, method, payerRoute, payerNetwork,
    planId, durationDays, priceUgx, walletUgx, claimedAmountUgx, transactionRef, amountReceivedUgx, reservationActive, termsVersion, acceptedAt,
    DATE_FORMAT(decidedAt, '%Y-%m-%dT%H:%i:%s.%fZ') AS decidedAt
    FROM PaymentSubmission WHERE id = ? OR requestKey = ?`, [requestId, requestKey]);
  const row = rows[0];
  check(rows.length === 1 && row.id === requestId && row.requestKey === requestKey, `${label} does not identify exactly one request.`);
  return row;
}

function checkGrant(label, row, receipt, period, expected) {
  check(row.accountId === expected.accountId && period.accountId === expected.accountId
    && row.planId === expected.planId && period.planId === expected.planId
    && row.durationDays === expected.durationDays && period.durationDays === expected.durationDays
    && period.extensionDays === 0 && period.source === "payment" && period.revokedAt === null,
  `${label} granted access with an unexpected member, plan or duration.`);
  const decidedAt = Date.parse(row.decidedAt);
  const previousEndsAt = expected.previousEndsAt === null ? decidedAt : Date.parse(expected.previousEndsAt);
  const startsAt = Math.max(decidedAt, previousEndsAt);
  check(Number.isFinite(decidedAt) && Date.parse(receipt.allocatedAt) === decidedAt
    && Date.parse(period.activatedAt) === decidedAt && Date.parse(period.startsAt) === startsAt
    && Date.parse(period.endsAt) === startsAt + expected.durationDays * subscriptionDayMs,
  `${label} granted access outside the expected entitlement window.`);
  return previousEndsAt > decidedAt;
}

async function checkCase(db, provider, label, spec, item) {
  const { network, route, baseUgx, walletUgx = 0, purpose = "plan", outcome = "approved" } = spec;
  const { requestId, requestKey, providerId: transactionId } = item;
  const quotedCash = baseUgx + (purpose === "plan" && route === "alternate" ? 100 : 0) - walletUgx;
  const row = await needSingleRequest(db, requestId, requestKey, label);
  check(row.method === "flw" && row.purpose === purpose && row.payerRoute === route
    && (row.payerNetwork === network || purpose === "plan" && row.payerNetwork === null)
    && row.status === outcome && row.priceUgx === baseUgx && row.walletUgx === walletUgx && row.claimedAmountUgx === quotedCash
    && !row.reservationActive && row.termsVersion && row.acceptedAt, `${label} doesn't match the expected request or final hold state.`);
  const verified = await provider.verify(requestId, transactionId);
  const statuses = outcome === "approved" ? ["successful"] : outcome === "rejected" ? ["failed"] : ["cancelled", "canceled"];
  const chargedCashMatches = verified?.chargedAmountUgx === quotedCash
    || outcome !== "approved" && (verified?.chargedAmountUgx === 0 || verified?.chargedAmountUgx === undefined);
  check(verified?.reference === requestId && verified.id === transactionId && verified.currency === "UGX"
    && verified.amountUgx === quotedCash && chargedCashMatches
    && statuses.includes(verified.status.toLowerCase()), `${label} mismatched independent provider verification.`);

  const receipts = await db.query(`SELECT transactionId, amountUgx, verifiedAt, allocatedSubmissionId,
    DATE_FORMAT(allocatedAt, '%Y-%m-%dT%H:%i:%s.%fZ') AS allocatedAt
    FROM PaymentReceipt WHERE provider = 'flw'
      AND (intendedSubmissionId = ? OR allocatedSubmissionId = ? OR transactionId = ?)`, [requestId, requestId, transactionId]);
  const periods = await db.query(`SELECT accountId, planId, durationDays, extensionDays, source, revokedAt,
    DATE_FORMAT(activatedAt, '%Y-%m-%dT%H:%i:%s.%fZ') AS activatedAt,
    DATE_FORMAT(startsAt, '%Y-%m-%dT%H:%i:%s.%fZ') AS startsAt, DATE_FORMAT(endsAt, '%Y-%m-%dT%H:%i:%s.%fZ') AS endsAt
    FROM AccessCode WHERE paymentSubmissionId = ?`, [requestId]);
  const entries = await db.query(`SELECT w.kind, w.amountUgx FROM WalletEntry w
    LEFT JOIN AccessCode a ON a.id = w.accessCodeId AND a.accountId = w.accountId
    WHERE w.paymentSubmissionId = ? OR a.paymentSubmissionId = ?`, [requestId, requestId]);
  let appendedGrant = false;
  if (outcome === "approved") {
    const receipt = receipts[0];
    check(receipts.length === 1 && receipt.transactionId === transactionId && receipt.amountUgx === quotedCash
      && receipt.verifiedAt && receipt.allocatedSubmissionId === requestId && row.transactionRef === transactionId
      && row.amountReceivedUgx === quotedCash, `${label} has an invalid accounting receipt.`);
    check(periods.length === (purpose === "plan" ? 1 : 0), `${label} has an unexpected access period count.`);
    if (purpose === "plan") appendedGrant = checkGrant(label, row, receipt, periods[0], item.expectedGrant);
    const walletAmount = purpose === "topup" ? quotedCash : -walletUgx;
    check(walletAmount === 0 ? entries.length === 0 : entries.length === 1 && entries[0].amountUgx === walletAmount
      && entries[0].kind === (purpose === "topup" ? "topup" : "purchase"), `${label} has an invalid wallet ledger result.`);
  } else {
    check(receipts.length === 0 && periods.length === 0 && entries.length === 0, `${label} allocated funds or access after a final failure.`);
  }
  console.log(`${label} passed (${outcome}, UGX ${quotedCash}, ${receipts.length} receipt, ${periods.length} period, ${entries.length} wallet entry).`);
  return appendedGrant;
}

async function exerciseCase(label, spec) {
  check(process.stdin.isTTY && process.stdout.isTTY, "Run the sandbox exercise in a private interactive terminal.");
  check(process.env.NODE_ENV === "production" && process.env.GOAL_HINT_DEPLOYMENT_ENVIRONMENT === "staging"
    && sandboxKey.test(process.env.GOAL_HINT_FLUTTERWAVE_SECRET_KEY ?? ""), "Use the hosted staging runtime with the Flutterwave sandbox key.");
  let target;
  try { target = new URL(process.env.DATABASE_URL ?? ""); } catch { throw new Error("Set the staging application database URL."); }
  check(target.protocol === "mysql:" && target.pathname === "/ghprod_test", "The exercise requires the staging application database ghprod_test.");
  const { network, route, baseUgx, walletUgx = 0, purpose = "plan", outcome = "approved" } = spec;
  const accountId = process.env.CHECKOUT_STAGING_MEMBER_ID;
  const planId = purpose === "plan" ? process.env.CHECKOUT_STAGING_PLAN_ID : null;
  check(uuid.test(accountId) && (purpose === "topup" || uuid.test(planId)), "Supply a designated staging member ID and the matching plan ID.");

  const [analytics, databaseModule, checkoutModule, yoola, sessions, runtime, phoneModule, flutterwave] = await Promise.all([
    import("../src/server/analytics/analytics-config.ts"), import("../src/server/database/client.ts"), import("../src/server/members/checkout.ts"),
    import("../src/server/members/yoola-messaging.ts"), import("../src/server/members/member-sessions.ts"),
    import("../src/server/config/runtime-policy.ts"), import("../src/domain/phone-mobile.ts"), import("../src/server/members/flutterwave.ts"),
  ]);
  const hosted = runtime.getRuntimePolicy().flutterwave;
  check(hosted.checkoutReady && hosted.mode === "sandbox" && hosted.checkoutOrigin === stagingOrigin && hosted.secretKey,
    "Staging Flutterwave and its bound webhook must be ready.");
  const config = await analytics.getAnalyticsConfig();
  const database = databaseModule.getDatabase();
  let terminal;
  try {
    const [identity] = await database.query(tx => tx.$queryRaw`SELECT DATABASE() AS name`);
    check(identity?.name === "ghprod_test", "The connected database is not ghprod_test.");
    const member = await sessions.createMemberSessions({ database, config }).verify(process.env.CHECKOUT_STAGING_MEMBER_SESSION, { touch: false });
    check(member?.accountId === accountId && !member.blocked && !member.administrator, "The session must belong to the designated staging test member.");
    const payer = route === "alternate" ? phoneModule.validUgandanMobilePhone(process.env.CHECKOUT_STAGING_PAYER_PHONE) : null;
    check(route === "registered" || payer && payer !== phoneModule.validUgandanMobilePhone(member.phone), "Supply a separate sandbox alternate payer number.");

    let deliveries = 0, code;
    const sms = yoola.createYoolaMessaging({ env: { YOOLA_SMS_API_KEY: "staging-transport-fixture", YOOLA_SMS_SENDER: "GoalHint" },
      fetch: async (url, init) => {
        const payload = JSON.parse(init?.body ?? "null");
        const match = /^Your Goal Hint payment code is (\d{6})\. It expires in 5 minutes\. Never share this code\.$/u.exec(payload?.message);
        check(url === "https://yoolasms.com/api/v1/send" && init?.method === "POST" && payload?.phone === payer
          && payload?.api_key === "staging-transport-fixture" && payload?.sender === "GoalHint" && match && deliveries === 0,
        "Unexpected staging SMS request.");
        deliveries++;
        code = match[1];
        return Response.json({ status: "queued" });
      },
    });
    const client = flutterwave.createFlutterwaveClient(hosted.secretKey.read(), "sandbox");
    let starts = 0;
    const service = checkoutModule.createCheckout({ database, config, sms, flutterwave: {
      client: { verify: client.verify, create: input => { starts++; return client.create(input); } },
      checkoutReady: true, mode: "sandbox", hostedOrigin: stagingOrigin,
    } });
    const selection = { purpose, planId, topUpUgx: purpose === "topup" ? baseUgx : 0, method: "flw", payerRoute: route, walletUgx, referralDays: 0 };
    const quote = await service.quote(member, selection);
    const expectedTotal = baseUgx + (purpose === "plan" && route === "alternate" ? 100 : 0);
    check(quote.ok && quote.value.priceUgx === baseUgx && quote.value.totalUgx === expectedTotal
      && quote.value.amountToSend === expectedTotal - walletUgx, "The test quote does not match the staging case. Check the catalogue and spendable balance.");

    terminal = createInterface({ input: process.stdin, output: process.stdout });
    console.log(`${label} quotes UGX ${expectedTotal}, UGX ${walletUgx} from wallet, and UGX ${expectedTotal - walletUgx} through Flutterwave sandbox.`);
    const confirmed = await terminal.question('Review the current staging Terms and the quote. Type "confirm sandbox" to start this test: ');
    check(confirmed === "confirm sandbox", "Sandbox case stopped before SMS or charge.");
    const requestKey = randomUUID();
    const input = { selection, requestKey, quoteKey: quote.value.quoteKey, confirmed: true, ...(purpose === "topup" ? { network } : {}), origin: stagingOrigin, returnTo: "/en/subscribe" };
    const pendingRequest = () => database.query(tx => tx.paymentSubmission.findUnique({ where: { requestKey }, select: { id: true } }));
    console.log(`Attempt ${requestKey}.`);
    let result;
    if (route === "alternate") {
      const challenge = await service.sendFlutterwaveCode(member, input, payer);
      check(challenge.ok && deliveries === 1 && code, "The staging Yoola transport assertion failed before charge start.");
      const wrong = code === "000000" ? "000001" : "000000";
      const proof = { challengeId: challenge.value.challengeId, code };
      const refusal = await service.verifyFlutterwaveCode(member, input, { ...proof, code: wrong });
      check(!refusal.ok && starts === 0 && !await pendingRequest(), "A wrong code unexpectedly started a payment request.");
      result = await service.verifyFlutterwaveCode(member, input, proof);
      if (result.ok) {
        const replay = await service.verifyFlutterwaveCode(member, input, proof);
        check(replay.ok && replay.value.request.id === result.value.request.id, "Same-attempt verification did not resume the original request.");
      }
      code = undefined;
    } else {
      result = await service.startFlutterwave(member, input);
      check(deliveries === 0, "The registered route unexpectedly requested SMS.");
    }
    const request = await pendingRequest();
    if (request) console.log(`Request ${request.id}.`);
    check(result.ok && result.value.checkoutUrl, "Authorization was unavailable. Check the same request on staging before taking further action.");
    check(starts === 1, "The test must make exactly one outbound charge start.");
    const action = outcome === "approved" ? "approve" : outcome === "cancelled" ? "cancel" : "exercise the provider-declined case for";
    console.log(`Open this one-time sandbox authorization URL privately and ${action} the payment. Do not retain the URL in evidence.\n${result.value.checkoutUrl}`);
    await terminal.question("Press Enter after authorizing or closing the provider page to check staging payment status: ");
    const status = await service.checkFlutterwave(member, request.id);
    check(status.ok, "Open the same request on staging to check payment status.");
    console.log(`Request status ${status.value.status}. Capture the sandbox transaction ID and use --verify after server reconciliation.`);
  } finally {
    terminal?.close();
    await database.disconnect();
  }
}

async function main(args) {
  if (args.length === 1 && args[0] === "--template") {
    console.log(JSON.stringify(template(), null, 2));
    return;
  }
  if (args.length === 2 && args[0] === "--exercise") {
    check(Object.hasOwn(scenarios, args[1]), "Unknown staging case. Use --template to list cases.");
    await exerciseCase(args[1], scenarios[args[1]]);
    return;
  }
  check(args.length === 2 && ["--validate-evidence", "--verify"].includes(args[0]),
    "Usage: qualify-staging-checkout.mjs --template | --exercise CASE | --validate-evidence FILE | --verify FILE");
  const evidence = JSON.parse(await readFile(args[1], "utf8"));
  validateEvidence(evidence);
  if (args[0] === "--validate-evidence") {
    console.log("Evidence form passed validation. Use --verify for database and provider checks.");
    return;
  }
  const secret = process.env.GOAL_HINT_FLUTTERWAVE_SECRET_KEY;
  check(sandboxKey.test(secret ?? ""), "Use the staging Flutterwave sandbox secret key.");
  const { createFlutterwaveClient } = await import("../src/server/members/flutterwave.ts");
  const provider = createFlutterwaveClient(secret, "sandbox");
  const db = await openStagingDatabase();
  try {
    let appendedGrant = false;
    for (const [label, spec] of Object.entries(scenarios)) {
      const appended = await checkCase(db, provider, label, spec, evidence.cases[label]);
      appendedGrant ||= appended;
    }
    check(appendedGrant, "At least one plan must extend a fixture's existing entitlement.");
    for (const label of blockedAttempts) {
      const [result] = await db.query("SELECT COUNT(*) AS total FROM PaymentSubmission WHERE requestKey = ?", [evidence.blockedAttempts[label]]);
      check(Number(result.total) === 0, `${label} unexpectedly created a payment request.`);
      console.log(`${label} passed (no request).`);
    }
    console.log(`Staging accounting evidence passed for ${evidence.commit}.`);
  } finally { await db.end(); }
}

try { await main(process.argv.slice(2)); }
catch (error) {
  // Connector errors can include SQL parameters or connection information.
  const expected = error instanceof Error && !error.code && error.name === "Error";
  console.error(expected ? error.message : "Checkout qualification could not read its evidence or database.");
  process.exitCode = 1;
}
