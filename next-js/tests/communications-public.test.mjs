import test from "node:test";
import assert from "node:assert/strict";
import { communicationPage } from "../src/domain/communication-page.ts";
import { communicationPost, publicCommunicationImage } from "../src/server/communications/public-http.ts";

test("targeting uses current, legacy and dynamic page templates", () => {
  for (const [path, view, desired] of [
    ["/en/account", "login", "login"], ["/en/account", "register", "register"], ["/en/account", null, "account"],
    ["/en/account/reset-password", null, "password-recovery"], ["/en/matches", null, "matches"],
    ["/en/matches/1234/home-away", null, "match-details"], ["/en/predictions/2026-12-07", null, "matches"],
    ["/en/slips", null, "slips"], ["/en/builder", null, "slip-builder"],
    ["/en/slips/2026-12-07/5", null, "slip-details"], ["/en/best-slips/2026-12-07/5", null, "slip-details"],
    ["/fr/matches/1334/home-away", null, "match-details"], ["/en/how-it-works", null, "help"],
    ["/s/00000000000000000000000000000000", null, "slip-details"], ["/some-unknown-page", null, null],
  ]) assert.equal(communicationPage(path, view), desired, path);
});

test("public delivery rejects cross-site or malformed requests before accessing storage", async () => {
  const fail = communicationPost(async () => { assert.fail("invalid requests must not read storage"); });
  function request(body, headers = {}) {
    return new Request("https://goalhint.test/api/communications", {
      method: "POST", headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...headers },
      body: JSON.stringify(body),
    });
  }
  assert.equal((await fail(request({ action: "list" }, { "Sec-Fetch-Site": "cross-site" }))).status, 403);
  assert.equal((await fail(request({ action: "list", page: "unknown" }))).status, 400);
  assert.equal((await fail(request({ action: "list", page: "login", persistedGuestId: "unwanted" }))).status, 400);
  assert.equal((await fail(request({ action: "claim", id: "invalid", page: null, slot: "1:publication" }))).status, 400);
  assert.equal((await fail(request({ action: "list", page: null }, { "Content-Type": "text/plain" }))).status, 415);
  assert.equal((await fail(request({ action: "list", page: null, timeZone: "a".repeat(1500) }))).status, 413);
});

test("an unavailable communications store fails closed on the public API", async () => {
  const route = communicationPost(async () => { throw new Error("storage unavailable"); });
  const response = await route(new Request("https://goalhint.test/api/communications", { method: "POST",
    headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" }, body: '{"action":"list","page":null}' }));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(await response.text(), "");
  const image = publicCommunicationImage(async () => { assert.fail("remote embeds must not read the store"); });
  const refusal = await image(new Request("https://goalhint.test/api/communications/image", { headers: { "Sec-Fetch-Site": "cross-site" } }));
  assert.equal(refusal.status, 404);
});
