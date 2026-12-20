import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { countries, decimalAmount, formatMoney, markets, minorUnits, visibleTo } from "../src/domain/payment-markets.ts";
import { parsePlanFields } from "../src/domain/subscription-plans.ts";
import { publicCommunityLinks } from "../src/domain/community.ts";
import { publicContactPageSettings } from "../src/domain/contact-page.ts";
import { parseSettingsChanges } from "../src/domain/subscription-settings.ts";
import { publicSupportContactSettings } from "../src/domain/public-support-settings.ts";
import { memberCountry, payerOptions, paymentProvider } from "../src/server/members/payment-markets.ts";
import { createFlutterwaveClient, matchesFlutterwaveIntent } from "../src/server/members/flutterwave.ts";
import { localChanges } from "../scripts/sync-hosted-env.mjs";

const fixtures = {
  UG: ["256772123456", "UGX"], ZA: ["27821234567", "ZAR"], NG: ["2348031234567", "NGN"],
  GH: ["233241234567", "GHS"], KE: ["254712345678", "KES"], TZ: ["255712345678", "TZS"],
  RW: ["250788123456", "RWF"], CM: ["237671234567", "XAF"], SN: ["221771234567", "XOF"],
  ZM: ["260971234567", "ZMW"], EG: ["201001234567", "EGP"], CD: ["243812345678", "CDF"],
};
const state = { sms: true, shulekeeper: true, flutterwave: true,
  config: { merchantId: "123" }, routes: countries.flatMap(code => [code + ":card", code + ":registered", code + ":alternate"]) };

test("only the twelve markets accept valid registered mobile numbers and matching local plan prices", () => {
  assert.deepEqual([...countries].sort(), Object.keys(fixtures).sort());
  for (const [country, [phone, currency]] of Object.entries(fixtures)) {
    assert.equal(memberCountry(phone), country, phone);
    const opts = payerOptions(country, state);
    assert.equal(opts.currency, currency);
    assert.equal(opts.alternatePayerAvailable, country === "UG");
    assert.equal(opts.cardAvailable, !["ZM", "CD"].includes(country));
    assert.equal(opts.registeredPayerAvailable, ["UG","KE","TZ","RW","CM","SN"].includes(country));
    const localPrice = markets[country].decimals ? "100.05" : "100";
    const input = { name: "Example", durationDays: 2, localPrice, country, currency };
    const plan = parsePlanFields(input);
    assert.ok(plan.ok);
    assert.equal(decimalAmount(plan.fields.priceUgx, currency), localPrice);
    for (const patch of [{ currency: "USD" }, { priceUgx: 100 }, { localPrice: "1.555" }, { localPrice: "0" },
      { localPrice: "10000001" }, { localPrice: "1e2" }]) assert.equal(parsePlanFields({ ...input, ...patch }).ok, false);
  }
  for (const number of [null, "2567", "254", "265991234567", "212612345678", "251911234567", "14155552671", "+256772123456"])
    assert.equal(memberCountry(number), null);
  assert.equal(minorUnits("1.00", "UGX"), null);
  assert.equal(minorUnits("1.15", "KES"), 115);
  assert.equal(formatMoney(-100005, "KES"), "KES -1,000.05");
});

test("no fallbacks for missing merchant, capability, SMS or unsupported country", () => {
  assert.equal(paymentProvider("UG", "registered", state), "shulekeeper");
  assert.equal(paymentProvider("UG", "alternate", { ...state, sms: false }), null);
  assert.equal(paymentProvider("UG", "registered", { ...state, shulekeeper: false }), null);
  for (const route of ["registered","card","alternate"]) {
    assert.equal(paymentProvider(null, route, state), null);
    for (const config of [undefined, { ...state.config, merchantId: "" }])
      assert.equal(paymentProvider("KE", route, { ...state, config }), null);
  }
  const env = "GOAL_HINT_DEPLOYMENT_ENVIRONMENT=staging\nGOAL_HINT_FLUTTERWAVE_ACCOUNT_ID=123";
  assert.equal(localChanges(env, "staging", ["GOAL_HINT_FLUTTERWAVE_ACCOUNT_ID"], []).length, 1);
  for (const route of ["registered","alternate","card"]) assert.equal(paymentProvider("UG", route, { ...state, routes: [] }), null);
  for (const routes of [["KE:alternate"], ["ZM:card"], ["GH:registered"], ["UG:card","UG:card"], ["UG:bank"], ["MW:card"], null])
    assert.equal(parseSettingsChanges({ paymentRoutes: routes }).ok, false);
  assert.equal(parseSettingsChanges({ paymentRoutes: ["UG:alternate","KE:card"] }).ok, true);
});

test("public support, contact-page and community projections share the same audience and hide assignments", () => {
  const assignments = [undefined, { kind: "countries", values: ["UG"] }, { kind: "countries", values: ["KE","ZA"] },
    { kind: "regions", values: ["East Africa","West Africa"] }, { kind: "global" }];
  const types = ["instagram","x","facebook","youtube","telegram-channel"];
  const urls = ["https://instagram.com/global", "https://x.com/uganda", "https://facebook.com/groups/selected",
    "https://youtube.com/@region","https://t.me/disabled"];
  const links = assignments.map((audience, i) => ({ type: types[i], url: urls[i], enabled: i !== 4, audience }));
  const supportContacts = assignments.map((audience, i) => ({ id: String(i), phone: "25677212345" + i, label: "Contact " + i,
    enabled: i !== 4, audience, calls: true, whatsapp: true, primary: false, network: "other", showOnContactPage: i !== 3 }));
  assert.ok(parseSettingsChanges({ communityLinks: links, supportContacts }).ok);
  const settings = { supportContacts, contactPhone: null, whatsappPhone: null };
  for (const [country, ids] of [[null,[0]], ["UG",[0,1,3]], ["KE",[0,2,3]], ["ZA",[0,2]], ["GH",[0,3]], ["CD",[0]]]) {
    const visible = publicCommunityLinks(links, country).filter(link => link.url);
    assert.deepEqual(visible.map(link => urls.indexOf(link.url)).sort(), ids);
    const support = publicSupportContactSettings(settings, country);
    assert.deepEqual(support.supportContacts.map(item => +item.id), ids);
    assert.deepEqual(publicContactPageSettings(settings, country).supportContacts.map(item => +item.id), ids.filter(id => id !== 3));
    assert.doesNotMatch(JSON.stringify({ support, visible }), /audience|disabled|256772123454/u);
  }
  assert.ok(!visibleTo({ ...links[1], enabled: false }, "UG"));
  assert.equal(parseSettingsChanges({ communityLinks: [{ ...links[0], audience: { kind: "countries", values: [] } }] }).ok, false);
});

test("Flutterwave Standard confines card entry to the hosted link and v3 verification parses exact minor units", async () => {
  const reference = randomUUID(), posts = [], link = "https://checkout.flutterwave.com/v3/hosted/pay/example";
  const input = { reference, country: "KE", phone: fixtures.KE[0], amountUgx: 115, payerRoute: "card",
    email: "merchant@example.test", redirectUrl: "https://example.test/return" };
  const client = createFlutterwaveClient("test", "sandbox", async (url, init) => {
    if (init.method === "POST") {
      posts.push([url.pathname + url.search, JSON.parse(init.body)]);
      return Response.json({ status: "success", data: { link, tx_ref: reference } });
    }
    return Response.json({ status: "success", data: { id: 1, account_id: 123, payment_type: "card", status: "successful",
      tx_ref: reference, amount: 1.15, charged_amount: "1.15", currency: "KES" } });
  });
  assert.equal(await client.create(input), link);
  const [path, body] = posts[0];
  assert.equal(path, "/v3/payments");
  assert.deepEqual([body.payment_options,body.amount,body.currency], ["card","1.15","KES"]);
  const verified = await client.verify(reference, "1");
  assert.equal(verified.amountUgx, 115);
  assert.equal(verified.chargedAmountUgx, 115);
  assert.equal(matchesFlutterwaveIntent({ ...input, currency: "KES", merchantId: "123" }, verified), true);
  assert.equal(await client.create({ ...input, payerRoute: "registered", amountUgx: 10000 }), null);
  assert.equal(posts[1][0], "/v3/charges?type=mpesa");
  assert.equal(posts[1][1].phone_number, input.phone);
  await assert.rejects(client.create({ ...input, payerRoute: "alternate" }));
  await assert.rejects(client.create({ ...input, payerRoute: "registered" }));
  assert.equal(posts.length, 2);
});
