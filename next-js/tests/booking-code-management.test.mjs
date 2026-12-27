import assert from "node:assert/strict";
import test from "node:test";
import { updateGoalHintSlipCodes } from "../src/server/slips/goal-hint-bookmaker-codes.ts";
import { createTipsterService } from "../src/server/tipsters/tipster-service.ts";
import { allBookingScopes, canReadBookingScope } from "../src/domain/bookmaker-availability.ts";
import { createBestSlipsHandler } from "../src/server/slips/best-slips-http.ts";

const id = "a".repeat(64);
const at = new Date("2026-12-27T08:00:00Z");
const bookmaker = { id: "book", name: "Book", shortName: null, logoKey: null, manageBetCodesKey: null };

test("only administrators can read codes outside the viewer's country", () => {
  assert.equal(canReadBookingScope("UG", "KE", false), false);
  assert.equal(canReadBookingScope("UG", null, false), false);
  assert.equal(canReadBookingScope("UG", "UG", false), true);
  assert.equal(canReadBookingScope("*", "KE", false), true);
  assert.equal(canReadBookingScope("UG", "KE", true), true);
  assert.equal(allBookingScopes({ signedIn: true, tier: "full", administrator: true }), true);
  assert.equal(allBookingScopes({ signedIn: true, tier: "full" }), false);
  assert.equal(allBookingScopes({ signedIn: true, tier: "free", administrator: true }), false);
  assert.equal(allBookingScopes({ signedIn: false, tier: "free" }), true);
});

test("losing administrator access during an archive read re-reads the country-scoped feed", async () => {
  const scopes = [];
  let checks = 0;
  const handler = createBestSlipsHandler({
    access: async () => ({ signedIn: true, tier: "full", mode: "on", country: "KE", ...(checks++ === 0 && { administrator: true }) }),
    snapshot: async (_query, _locale, _wonFirst, _country, all) => {
      scopes.push(all);
      return { day: "2026-12-27", slips: [], searchLimited: false, partialCoverage: false };
    },
  });
  const response = await handler(new Request("https://goalhint.com/api/best-slips"));
  assert.equal(response.status, 200);
  assert.deepEqual(scopes, [true, false]);
});

function codeStore() {
  const rows = new Map();
  return {
    rows,
    findMany: async () => [...rows].map(([bookmakerId, code]) => ({ bookmakerId, code, bookmaker })),
    upsert: async ({ create }) => rows.set(create.bookmakerId, create.code),
    deleteMany: async ({ where }) => { for (const key of where.bookmakerId.in) rows.delete(key); },
  };
}

test("automatic system slip code CRUD retains its unchanged selections", async () => {
  const codes = codeStore();
  const selections = Object.freeze([{ fixtureId: "original", outcome: "home-win" }]);
  let audits = 0;
  const tx = {
    $queryRaw: async strings => strings.join("").includes("FROM Bookmaker") ? [{ id: bookmaker.id }] : [{ id, at }],
    publishedSlipLeg: { count: async () => 1 },
    publishedSlipBookmakerCode: codes,
    ownerAuditEvent: { create: async () => { audits++; } },
    automaticBooking: { findUnique: async () => ({ slipId: id }) },
    publishedSlip: { update: () => { throw new Error("slip selections must not be changed"); } },
  };
  const db = { transaction: run => run(tx) };
  assert.equal((await updateGoalHintSlipCodes(db, "admin", id, [{ bookmakerId: "book", code: "FIRST" }])).codes[0].code, "FIRST");
  assert.equal((await updateGoalHintSlipCodes(db, "admin", id, [{ bookmakerId: "book", code: "SECOND" }])).codes[0].code, "SECOND");
  assert.deepEqual((await updateGoalHintSlipCodes(db, "admin", id, [])).codes, []);
  assert.equal(audits, 3);
  assert.deepEqual(selections, [{ fixtureId: "original", outcome: "home-win" }]);
});

test("tipster booking changes require the slip owner or an administrator", async () => {
  const codes = codeStore();
  const tx = {
    $queryRaw: async strings => strings.join("").includes("UTC_TIMESTAMP") ? [{ at }]
      : strings.join("").includes("FROM Bookmaker") ? [{ id: bookmaker.id }] : [],
    tipsterProfile: { findUnique: async () => ({ publicIdentity: { publicId: "AA0001" } }) },
    tipsterApplication: { findUnique: async () => ({ status: "approved" }) },
    tipsterSlip: { findUnique: async () => ({ id: "tipster-slip", status: "published", profile: { accountId: "owner" }, publication: { slipId: "tipster-slip" } }) },
    tipsterSlipSelection: { count: async () => 1, update: () => { throw new Error("selections must not be changed"); } },
    tipsterSlipBookmakerCode: codes,
    tipsterAuditEvent: { create: async () => {} },
  };
  const service = createTipsterService({ transaction: run => run(tx) });
  await assert.rejects(service.manageBookmakerCodes("other", "TS123", [{ bookmakerId: "book", code: "NO" }]), /Slip not found/u);
  assert.equal(codes.rows.size, 0);
  await service.manageBookmakerCodes("owner", "TS123", [{ bookmakerId: "book", code: "OWNER" }]);
  assert.equal(codes.rows.get("book"), "OWNER");
  await service.manageBookmakerCodes("admin", "TS123", [{ bookmakerId: "book", code: "ADMIN" }], true);
  assert.equal(codes.rows.get("book"), "ADMIN");
  await service.manageBookmakerCodes("admin", "TS123", [], true);
  assert.equal(codes.rows.size, 0);
});
