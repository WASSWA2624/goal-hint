import assert from "node:assert/strict";
import test from "node:test";
import { keepsBookmaker } from "../src/domain/bookmaker-codes.ts";
import { createBookmakerRegistry, defaultFirst } from "../src/server/slips/bookmakers.ts";

test("the eligible country default comes first once without reordering alternatives", () => {
  const rows = Array.from({ length: 55 }, (_, i) => ({ id: String(i), key: "brand-" + i }));
  const last = rows.at(-1);
  assert.deepEqual(defaultFirst([...rows, last], last.key), [last, ...rows.slice(0, -1)]);
  for (const key of [null, "inactive", rows[0].key]) assert.deepEqual(defaultFirst(rows, key), rows);
  const filtered = rows.slice(0, 7);
  assert.deepEqual(defaultFirst(filtered, last.key), filtered);
});

test("deletion and retention match the locked server decision for every protection", async () => {
  for (const protection of ["none", "mapped", "tipsterCodes", "goalHintCodes", "privateCodes"]) {
    const expected = protection !== "none";
    const manageBetCodesKey = protection === "mapped" ? "api-key-name" : null;
    const counts = { tipsterCodes: 0, goalHintCodes: 0, privateCodes: 0 };
    if (protection in counts) counts[protection]++;
    const item = { id: "book", name: "Disposable", active: true, manageBetCodesKey, logoKey: null, _count: counts };
    const operations = [];
    const registry = createBookmakerRegistry({ transaction: run => run({
      $queryRaw: async () => operations.push("lock"),
      bookmaker: {
        findUnique: async () => item,
        update: async ({ data }) => { assert.equal(data.active, false); operations.push("retain"); },
        delete: async () => operations.push("delete"),
      },
      ownerAuditEvent: { create: async () => operations.push("audit") },
    }) });
    assert.equal(keepsBookmaker({ manageBetCodesKey, linkedSlips: Object.values(counts).reduce((a,b) => a+b) }), expected);
    assert.deepEqual(await registry.remove("test-owner", item.id, "Disposable record"), { deactivated: expected });
    assert.deepEqual(operations, ["lock", expected ? "retain" : "delete", "audit"]);
  }
});
