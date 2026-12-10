import assert from "node:assert/strict";
import test from "node:test";
import { readPaymentFilters } from "../src/domain/payment-queue-filters.ts";
import { createReviewHandlers } from "../src/server/admin/codes-http.ts";
import { createPaymentReview } from "../src/server/admin/payment-review.ts";
import { silentPaymentNotifications } from "./helpers/payment-notification-fixtures.mjs";

const clock = Date.parse("2026-10-23T12:00:00Z");
const payment = (id, status = "pending", change = {}) => ({ id, status, reference: id.toUpperCase(), accountId: `account-${id}`,
  account: { phone: "256700000101" }, payerPhone: null, claimedNetwork: "mtn", claimedTxnRef: null, claimedTxnKey: null,
  claimedAmountUgx: 5000, planId: "old-plan", planName: "Saved offer", durationDays: 17, priceUgx: 5000,
  submittedAt: new Date(clock), imageSha256: null, screenshot: null, transactionRef: null, approvedTxnKey: null,
  amountReceivedUgx: null, network: null, submittedSessionHash: "never-expose-session-hash", ...change });

function fixture(rows = [], accounts = []) {
  const calls = [];
  const tx = {
    paymentSubmission: {
      async findUnique({ where: { id_accountId: { id, accountId } } }) {
        return rows.find(row => row.id === id && row.accountId === accountId) ?? null;
      },
      async findMany(query) {
        if (query.where.status) {
          calls.push("payments");
          const status = query.where.status;
          return rows.filter(row => typeof status === "string" ? row.status === status : status.in.includes(row.status))
            .sort((a, b) => (query.orderBy[0].submittedAt === "asc" ? 1 : -1) * (+a.submittedAt - +b.submittedAt) || a.id.localeCompare(b.id))
            .slice(0, query.take);
        }
        calls.push("related");
        return rows.filter(row => query.where.OR.some(condition => Object.entries(condition).some(([field, filter]) => filter.in.includes(row[field]))));
      },
      async count() { calls.push("count"); return rows.filter(row => row.status === "pending").length; },
    },
    memberAccount: { async findMany(query) {
      calls.push("payers");
      return accounts.filter(account => query.where.phone.in.includes(account.phone));
    } },
  };
  return { calls, review: createPaymentReview({ query: run => run(tx) }, () => clock, { notifications: silentPaymentNotifications }) };
}

test("pending review is strict, oldest first, and invalid tabs use the same queue", async () => {
  const f = fixture([payment("later", "pending", { submittedAt: new Date(clock + 1) }), payment("oldest"),
    payment("replaced", "superseded"), payment("accepted", "approved"), payment("declined", "rejected")]);
  for (const tab of [undefined, "pending", "unknown", ""]) {
    const queue = await f.review.list(tab);
    assert.deepEqual(queue.payments.map(row => row.id), ["oldest", "later"]);
    assert.equal(queue.pendingCount, 2);
    assert.deepEqual(Object.keys(queue).sort(), ["page", "pageSize", "payments", "pendingCount", "search", "total"]);
  }
});

test("history tabs keep superseded reports separate and retain reversals without unrelated account work", async () => {
  const f = fixture([payment("pending"), payment("old", "superseded"), payment("approved", "approved"),
    payment("reversed", "reversed", { submittedAt: new Date(clock + 1) }), payment("rejected", "rejected")]);
  assert.deepEqual((await f.review.list("approved")).payments.map(row => row.id), ["reversed", "approved"]);
  assert.deepEqual((await f.review.list("superseded")).payments.map(row => row.id), ["old"]);
  const rejected = await f.review.list("rejected");
  assert.deepEqual(rejected.payments.map(row => row.id), ["rejected"]);
  assert.deepEqual(Object.keys(rejected).sort(), ["page", "pageSize", "payments", "pendingCount", "search", "total"]);
  const pending = await f.review.list();
  assert.deepEqual(pending.payments.map(row => row.id), ["pending"]);
  assert.ok(!f.calls.includes("payers"), "No sending numbers means no account lookup.");
});

test("review exposes the saved duration and safe evidence while preserving duplicate and wallet warnings", async () => {
  const current = payment("report", "pending", { claimedTxnRef: "SAME-ID", claimedTxnKey: "SAMEID", imageSha256: "image-digest",
    payerPhone: "256700000202", screenshot: { submissionId: "report" } });
  const approved = payment("previous", "approved", { approvedTxnKey: "airtel:SAMEID", imageSha256: "image-digest" });
  const other = payment("other", "pending", { claimedTxnKey: "SAMEID" });
  const f = fixture([current, approved, other], [{ id: "payer-account", phone: current.payerPhone }]);
  const card = (await f.review.list()).payments.find(row => row.id === current.id);
  assert.equal(card.durationDays, 17, "Duration comes from the submission snapshot.");
  assert.equal(card.planName, "Saved offer");
  assert.equal(card.reference, "PREPORT");
  assert.equal(card.transactionId, "SAMEID");
  assert.equal(card.hasImage, true);
  assert.equal(card.final, null);
  assert.ok(card.checks.some(check => /Check your wallet SMS/u.test(check.text)));
  for (const text of ["Already approved in PPREVIOUS", "Also in POTHER", "Same file as PPREVIOUS", "Payer has its own", "verify the sender"]) {
    assert.ok(card.checks.some(check => check.tone === "warning" && check.text.includes(text)), text);
  }
  assert.doesNotMatch(JSON.stringify(card), /never-expose|image-digest|approvedTxnKey|submittedSessionHash/u);
});

test("legacy confirmed transaction IDs are displayed without hyphens while storage is preserved", async () => {
  const row = payment("paid", "approved", { transactionRef: "LEGACY-ID-001", network: "mtn", amountReceivedUgx: 5000 });
  const card = (await fixture([row]).review.list("approved")).payments[0];
  assert.equal(card.final.transactionId, "LEGACYID001");
  assert.equal(row.transactionRef, "LEGACY-ID-001");
});

test("owner queue and scoped details retain recorded payer facts independently", async () => {
  const automatic = { workflowVersion: 2, method: "flw", claimedNetwork: "flw", receiptClaims: [], payerPhone: "256700000202" };
  const rows = [
    payment("registered-mtn", "approved", { ...automatic, payerRoute: "registered", payerNetwork: "mtn" }),
    payment("registered-airtel", "approved", { ...automatic, payerRoute: "registered", payerNetwork: "airtel" }),
    payment("alternate-mtn", "approved", { ...automatic, payerRoute: "alternate", payerNetwork: "mtn" }),
    payment("alternate-airtel", "approved", { ...automatic, payerRoute: "alternate", payerNetwork: "airtel" }),
    payment("route-only", "approved", { ...automatic, payerRoute: "registered" }),
    payment("network-only", "approved", { ...automatic, payerNetwork: "airtel" }),
    payment("historical", "approved", automatic),
    payment("legacy-manual", "approved", { transactionRef: "VERIFIED", network: "airtel" }),
    payment("legacy-recorded-network", "approved", { ...automatic, transactionRef: "HOSTED", network: "flw", claimedNetwork: "mtn" }),
    payment("wallet", "approved", { method: "wallet", claimedNetwork: "wallet" }),
  ];
  const { review } = fixture(rows);
  const queue = await review.list("approved");
  assert.deepEqual(Object.fromEntries(queue.payments.map(card => [card.id, [card.payerRoute, card.payerNetwork]])), {
    "registered-mtn": ["registered", "mtn"],
    "registered-airtel": ["registered", "airtel"],
    "alternate-mtn": ["alternate", "mtn"],
    "alternate-airtel": ["alternate", "airtel"],
    "route-only": ["registered", null],
    "network-only": [null, "airtel"],
    historical: [null, null],
    "legacy-manual": [null, "airtel"],
    "legacy-recorded-network": [null, "mtn"],
    wallet: [null, null],
  });
  const [selected] = rows;
  const detail = await review.forAccount(selected.accountId, selected.id);
  assert.equal(detail.payment.payerRoute, "registered");
  assert.equal(detail.payment.payerNetwork, "mtn");
  assert.equal(detail.payment.method, "flw");
  assert.doesNotMatch(JSON.stringify(detail), /256700000202/u);
  assert.equal(await review.forAccount("different-account", selected.id), null);
});

test("paying number composes with network, status and search in page and cursor reads", async () => {
  const counts = [], lists = [];
  const database = { query: run => run({ paymentSubmission: {
    async count({ where }) { counts.push(where); return where.payerRoute ? 31 : 42; },
    async findMany(query) { lists.push(query); return []; },
  } }) };
  const handle = query => createReviewHandlers().GET({
    services: { database },
    request: new Request(`http://localhost/api/admin/payments?${query}`),
  });
  const base = "status=approved&provider=mtn&payerRoute=alternate&search=TRACK&page=99";
  const page = await handle(base);
  assert.equal(page.status, 200);
  assert.deepEqual(await page.json(), { pendingCount: 42, page: 2, pageSize: 30, total: 31, search: "TRACK", payments: [] });
  const where = counts[0];
  assert.deepEqual(where, lists[0].where);
  assert.deepEqual(where.status, { in: ["approved", "reversed"] });
  assert.deepEqual(where.payerRoute, { in: ["alternate"] });
  assert.deepEqual(where.AND[0].OR[0], { method: "flw", payerNetwork: { in: ["mtn"] } });
  assert.deepEqual(where.AND[1].OR[0], { reference: { contains: "TRACK" } });
  assert.equal(lists[0].skip, 30);
  const cursor = await handle(`${base}&afterId=11111111-1111-4111-8111-111111111111&afterAt=2026-10-23T12:00:00.000Z`);
  assert.equal(cursor.status, 200);
  assert.equal((await cursor.json()).total, 31);
  assert.deepEqual(lists[1].where.AND[0], where);
  assert.equal(lists[1].skip, 0);

  assert.deepEqual(readPaymentFilters(undefined, "airtel", "pending"), { statuses: ["pending"], providers: ["airtel"], payerRoutes: ["all"] });
  assert.deepEqual(readPaymentFilters(undefined, undefined, undefined, "alternate,registered,unknown").payerRoutes, ["registered", "alternate"]);
  assert.deepEqual(readPaymentFilters(undefined, undefined, undefined, "unknown").payerRoutes, ["all"]);
  assert.deepEqual(readPaymentFilters(undefined, undefined, undefined, "all,registered").payerRoutes, ["all"]);
});

test("code lookup accepts current and legacy payment references and preserves raw keys", async () => {
  const queries = [];
  const review = createPaymentReview({ query: run => run({ accessCode: { async findMany(query) { queries.push(query); return []; } } }) }, () => clock, { notifications: silentPaymentNotifications });
  for (const [search, key] of [["PABCD", "ABCD"], ["P-ABCD", "ABCD"], ["C-ABCD", "ABCD"], ["ABCD", "ABCD"], ["PABC", "PABC"], ["PPABC", "PABC"]]) {
    await review.codes(search);
    const conditions = queries.at(-1).where.OR;
    assert.equal(conditions[1].reference, key);
    assert.equal(conditions[2].paymentSubmission.reference, key);
  }
});

test("empty queues avoid unrelated proof and payer evidence queries", async () => {
  const f = fixture();
  assert.deepEqual(await f.review.list(), { pendingCount: 0, payments: [], page: 1, pageSize: 30, total: 0, search: "" });
  assert.deepEqual(f.calls, ["count", "payments", "count"]);
  f.calls.length = 0;
  await f.review.list("approved");
  assert.deepEqual(f.calls, ["count", "payments", "count"]);
});
