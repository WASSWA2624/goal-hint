import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";

const source = await readFile(new URL("../scripts/verify-hosted-feed-browser.mjs", import.meta.url), "utf8");
const start = source.indexOf("function feedState(");
const end = source.indexOf("\nasync function phaseState(", start);
const feed = source.slice(start, end).replace(/\nfunction remaining\([\s\S]*$/u, "");
function evaluate(count, unified) {
  const rows = Array.from({ length: count }, (_, i) => ({ getClientRects: () => [1], getAttribute: () => String(i) }));
  const region = {
    getClientRects: () => [1], getAttribute: () => null, hasAttribute: name => name === "data-unified-slips" && unified,
    querySelectorAll: selector => selector === "[data-slip-key]" ? rows : [],
  };
  const shell = { getClientRects: () => [1], querySelectorAll: selector => selector === "[data-best-slips-page]" ? [region] : [] };
  const document = { title: "Goal Hint", querySelectorAll: selector => selector === '[data-app-navigation="slips"]' ? [shell] : [] };
  const result = runInNewContext(feed + '\nfeedState({pathname:"/en/slips",phase:"list",staging:false})',
    { window: { location: { pathname: "/en/slips" } }, document, getComputedStyle: () => ({ visibility: "visible" }) });
  return JSON.parse(JSON.stringify(result));
}
test("hosted gate accepts both initial source pages and still enforces their combined bound", () => {
  assert.deepEqual(evaluate(40, true), { list: "rows", rows: 40 });
  assert.deepEqual(evaluate(41, true), { failure: "unbounded-initial-list" });
  assert.deepEqual(evaluate(20, false), { list: "rows", rows: 20 });
  assert.deepEqual(evaluate(21, false), { failure: "unbounded-initial-list" });
});
