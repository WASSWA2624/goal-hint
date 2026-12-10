import assert from "node:assert/strict";
import test from "node:test";
import { defaultSubscriptionSettings } from "../src/domain/subscription-settings.ts";
import { payableCheckoutPlans, subscriptionCheckoutPublished } from "../src/server/members/sales-readiness.ts";

const settings = { ...defaultSubscriptionSettings, mtnEnabled: true, mtnNumber: "256700000901", mtnName: "TEST MTN",
  airtelEnabled: true, airtelNumber: "256700000902", airtelName: "TEST AIRTEL" };
test("only active plans with automatic funding are offered", () => {
  const catalog = [{ id: "daily", active: true, priceUgx: 1000 }, { id: "weekly", active: true, priceUgx: 5000 },
    { id: "archived", active: false, priceUgx: 100 }];
  const ids = (available, wallet) => payableCheckoutPlans(catalog, wallet, available).map(plan => plan.id);
  assert.deepEqual(ids(true, 0), ["daily", "weekly"]);
  assert.deepEqual(ids(false, 999), []);
  assert.deepEqual(ids(false, 1000), ["daily"]);
  assert.deepEqual(ids(false, 5000), ["daily", "weekly"]);
});

test("published notices still require paid access and payment support to open production checkout", () => {
  const readySettings = { ...settings, paywallMode: "on", contactPhone: "256700000903" };
  assert.equal(subscriptionCheckoutPublished(readySettings, true), true);
  assert.equal(subscriptionCheckoutPublished({ ...readySettings, contactPhone: null }, true), false);
  assert.equal(subscriptionCheckoutPublished({ ...readySettings, paywallMode: "off" }, true), false);
  assert.equal(subscriptionCheckoutPublished(readySettings, false), true);
  assert.equal(subscriptionCheckoutPublished({ ...readySettings, paywallMode: "off" }, false), false);
});
