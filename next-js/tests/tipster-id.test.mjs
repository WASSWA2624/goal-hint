import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { nextTipsterId, tipsterIdSchema, tipsterReferralPath, tipsterSlipReferralPath } from "../src/domain/tipster-id.ts";
import { createReferralLinkHandler } from "../src/server/members/referral-attribution.ts";

test("Tipster IDs use two uppercase letters and a nonzero four-digit sequence", () => {
  for (const id of ["AA0001", "AA9999", "AB0001", "ZZ9999"]) assert.equal(tipsterIdSchema.safeParse(id).success, true);
  for (const id of ["AA0000", "aa0001", "A00001", "AAA001", "AA10000", "AA00A1"]) assert.equal(tipsterIdSchema.safeParse(id).success, false);
});

test("Tipster IDs advance sequentially through suffix and letter rollover", () => {
  assert.equal(nextTipsterId(null), "AA0001");
  assert.equal(nextTipsterId("AA0001"), "AA0002");
  assert.equal(nextTipsterId("AA9999"), "AB0001");
  assert.equal(nextTipsterId("AZ9999"), "BA0001");
  assert.equal(nextTipsterId("ZZ9999"), null);
  assert.throws(() => nextTipsterId("aa0001"));
});

test("Tipster profile and slip referral URLs carry the public ID", () => {
  assert.equal(tipsterReferralPath("AA0001"), "/r/AA0001");
  assert.equal(tipsterSlipReferralPath("AA0001", "TS1234567890ABCDEF"), "/r/AA0001?slip=TS1234567890ABCDEF");
  assert.throws(() => tipsterReferralPath("AA0000"));
  assert.throws(() => tipsterSlipReferralPath("AA0001", "invalid"));
});

test("Tipster referral paths redirect to the filtered public slips page without member referral attribution", async () => {
  const handler = createReferralLinkHandler(async () => ({ config: { production: false, key: () => "a".repeat(64) },
    tipsters: { hasPublicId: async id => id === "AA0001" }, referrals: { inviter: async () => false } }));
  const response = await handler(new Request("https://goalhint.com/r/AA0001?slip=TS1234567890ABCDEF", {
    headers: { "sec-fetch-dest": "document" },
  }), "AA0001");
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/en/slips?source=tipster&tipster=AA0001&slip=TS1234567890ABCDEF");
  assert.equal(response.headers.has("set-cookie"), false);
});

test("Tipster public identity migration backfills stable IDs without rewriting published profile rows", async () => {
  const migration = await readFile(new URL("../prisma/migrations/20261217120000_tipster_public_identity/migration.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE TipsterPublicIdentity/u);
  assert.match(migration, /ROW_NUMBER\(\) OVER \(ORDER BY createdAt, id\)/u);
  assert.match(migration, /TipsterPublicIdentity_publicId_check CHECK \(publicId REGEXP '\^\[A-Z\]\{2\}\[0-9\]\{4\}\$'/u);
  assert.match(migration, /TipsterPublicIdentity_no_update/u);
  assert.match(migration, /TipsterPublicIdentity_no_delete/u);
  assert.doesNotMatch(migration, /(?:UPDATE|DELETE)\s+TipsterProfile/iu);
});
