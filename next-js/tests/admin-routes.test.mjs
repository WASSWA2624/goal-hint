import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test, { after } from "node:test";
import { privacyNotice } from "../src/domain/privacy-notice.ts";
import { termsNotice } from "../src/domain/terms-notice.ts";
import { fixtureAdminSessions, installAdminFixtureEnvironment } from "./helpers/admin-fixtures.mjs";
after(installAdminFixtureEnvironment());
const previousSupport = process.env.GOAL_HINT_CUSTOMER_SUPPORT_NUMBER;
const previousWhatsApp = process.env.GOAL_HINT_CUSTOMER_SUPPORT_WHATSAPP_NUMBER;
process.env.GOAL_HINT_CUSTOMER_SUPPORT_NUMBER = "256700000902";
process.env.GOAL_HINT_CUSTOMER_SUPPORT_WHATSAPP_NUMBER = "";
after(() => {
  if (previousSupport === undefined) delete process.env.GOAL_HINT_CUSTOMER_SUPPORT_NUMBER;
  else process.env.GOAL_HINT_CUSTOMER_SUPPORT_NUMBER = previousSupport;
  if (previousWhatsApp === undefined) delete process.env.GOAL_HINT_CUSTOMER_SUPPORT_WHATSAPP_NUMBER;
  else process.env.GOAL_HINT_CUSTOMER_SUPPORT_WHATSAPP_NUMBER = previousWhatsApp;
});
import { createMemberSignInHandler, createMemberDevicesHandler } from "../src/server/members/member-http.ts";
import { fileURLToPath, pathToFileURL } from "node:url";

// Every later prompt that adds an /admin page or an /api/admin route is covered here automatically: the scan finds it,
// the structural check requires the shared guard, and the table below runs its real handlers.
const root = fileURLToPath(new URL("../", import.meta.url));
const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const loginRoute = "src/app/api/admin/login/route.ts";
const signOutRoute = "src/app/api/admin/logout/route.ts";
const plansRoute = "src/app/api/admin/plans/route.ts";
const settingsRoute = "src/app/api/admin/settings/route.ts";

async function find(directory, name) {
  const found = [];
  for (const entry of await readdir(path.join(root, directory), { withFileTypes: true }).catch(() => [])) {
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) found.push(...await find(relative, name));
    else if (entry.name === name) found.push(relative);
  }
  return found.sort();
}
const pages = [...await find("src/app/(owner)/admin", "page.tsx"), ...await find("src/app/(owner)/analytics", "page.tsx")];
const memberRoutes = await find("src/app/api/account", "route.ts");
const routes = await find("src/app/api/admin", "route.ts");
const source = (file) => readFile(path.join(root, file), "utf8");

test("member write routes use the shared factories; sign-in and device management enforce origin and authenticated account access", async () => {
  for (const [segment, factory] of [["sign-in", "createMemberSignInHandler"], ["sign-out", "createMemberSignOutHandler"], ["devices", "createMemberDevicesHandler"]]) {
    const route = `src/app/api/account/${segment}/route.ts`;
    assert.ok(memberRoutes.includes(route));
    assert.match(await source(route), new RegExp(`export const POST = (?:${factory}\\(\\)|withRequestTiming\\("[^"]+", ${factory}\\(\\)\\));`));
  }
  for (const segment of ["payments", "checkout"]) assert.match(await source(`src/app/api/account/${segment}/route.ts`), /createCheckoutHandlers/);
  for (const mode of ["off", "on"]) for (const member of [null, { blocked: false }, { blocked: true }]) {
    const services = async () => ({ config: { production: false, cookies: { secure: false, session: "goal-hint-analytics", exclude: "goal-hint-analytics-exclude" } }, settings: { settings: { paywallMode: mode } },
    auth: { login: async (_phone, password) => password ? ({ status: "authenticated", token: "t".repeat(43), phone: "256700000101" }) : ({ status: "unauthorized", message: "Enter your password." }) }, sessions: {
      verify: async () => member, signIn: async () => ({ status: "signed-in", token: "t".repeat(43) }), signOutOthers: async () => true,
    } });
    for (const [factory, devices] of [[createMemberSignInHandler, false], [createMemberDevicesHandler, true]]) {
      for (const site of ["same-origin", "cross-site"]) {
        const response = await factory(services)(new Request("http://localhost:3000/api/account/test", { method: "POST", headers: {
          "sec-fetch-site": site, "content-type": "application/json" }, body: JSON.stringify({ phone: "256700000101", password: "test password" }) }));
        assert.equal(response.status, site === "cross-site" || devices && (!member || member.blocked) ? 403 : devices ? 303 : 200);
      }
    }
  }
});

test("account verification, recovery and trial activation use their protected member handlers", async () => {
  for (const segment of ["code", "verification/confirm"]) assert.ok(!memberRoutes.includes(`src/app/api/account/${segment}/route.ts`));
  const trial = "src/app/api/account/trial/route.ts";
  assert.ok(memberRoutes.includes(trial));
  assert.match(await source(trial), /export const POST = createMemberTrialHandler\(\);/);
  for (const action of ["verification", "verify", "reset-code", "reset"]) {
    const route = `src/app/api/account/${action}/route.ts`;
    assert.ok(memberRoutes.includes(route));
    assert.match(await source(route), new RegExp(`export const POST = createMemberAuthHandler\\("${action}"\\);`));
  }
  for (const [path, action] of [["forgot", "request"], ["password-reset/validate", "validate"], ["password-reset/redeem", "redeem"]]) {
    const route = `src/app/api/account/${path}/route.ts`;
    assert.ok(memberRoutes.includes(route));
    assert.match(await source(route), new RegExp(`export const POST = createPasswordRecoveryHandler\\("${action}"\\);`));
  }
});

test("the scan sees the admin shell, sign-in and sign-out, and the Plans and Settings pages and routes", () => {
  for (const page of ["src/app/(owner)/admin/page.tsx", "src/app/(owner)/admin/plans/page.tsx", "src/app/(owner)/admin/settings/page.tsx", "src/app/(owner)/admin/payments/page.tsx", "src/app/(owner)/admin/codes/page.tsx", "src/app/(owner)/admin/users/page.tsx", "src/app/(owner)/admin/audit/page.tsx"]) assert.ok(pages.includes(page), pages.join());
  for (const route of [loginRoute, signOutRoute, plansRoute, settingsRoute]) assert.ok(routes.includes(route), routes.join());
});

test("every admin and analytics page renders through the shared page gate", async () => {
  for (const page of pages) {
    const text = await source(page);
    assert.match(text, /import \{[^}]*\badminPageGate\b[^}]*\} from "@\/server\/admin\/admin-http";/, page);
    assert.match(text, /export default async function \w+\([^)]*\)[^{]*\{\s*const \w+ = await adminPageGate\(/, `${page} gates before anything else`);
    // The gate is the only session check: no page reads the owner cookie or verifies a session itself.
    assert.doesNotMatch(text, /\bcookies\(\)|\.verify\(|getAnalyticsServices/, page);
  }
});

test("every /api/admin route except sign-in exports only handlers wrapped in the shared guard", async () => {
  for (const route of routes) {
    const text = await source(route);
    assert.doesNotMatch(text, /export\s+(async\s+)?function|export\s*\{|export\s+const\s*\{|export\s+default/,
      `${route}: export each handler as \`export const METHOD = …\` so the guard can be checked`);
    const exported = [...text.matchAll(/export\s+const\s+(\w+)\s*=\s*([^;]+);/g)].map(([, name, value]) => ({ name, value: value.trim() }));
    const handlers = exported.filter(({ name }) => methods.includes(name));
    assert.ok(handlers.length > 0, `${route} exports a handler`);
    for (const { name } of exported) assert.ok(methods.includes(name) || ["runtime", "dynamic", "maxDuration"].includes(name), `${route}: ${name}`);
    if (route === loginRoute) {
      assert.deepEqual(handlers, [{ name: "POST", value: "createOwnerLoginHandler()" }], "Sign-in is the only unguarded admin route.");
      continue;
    }
    assert.match(text, /import \{[^}]*\badminRoute\b[^}]*\} from "(\.\.\/)+server\/admin\/admin-http\.ts";/, route);
    for (const { name, value } of handlers) assert.match(value, /^(?:withRequestTiming\("[^"]+", )?adminRoute\(/, `${route}: ${name} uses the shared guard`);
    // Only sign-out may run without a verifiable session, so a lapsed session or a storage error can never keep the cookie.
    if (route === signOutRoute) assert.match(handlers[0].value, /, \{ session: "optional" \}\)$/, route);
    else assert.doesNotMatch(text, /\bsession:\s*["'`]optional/, `${route} requires an owner session`);
  }
});

test("admin pages, plans and settings use the typed runtime policy instead of reading environment variables directly", async () => {
  const files = [...pages, ...routes, "src/app/(owner)/admin/layout.tsx", "src/server/admin/owner-auth.ts", "src/server/admin/admin-http.ts",
    "src/server/http/private-http.ts", "src/components/admin/admin-shell.tsx", "src/domain/private-paths.ts",
    "src/server/admin/audit.ts", "src/server/admin/plans-http.ts", "src/server/admin/settings-http.ts", "src/server/members/settings.ts",
    "src/server/members/plans.ts", "src/domain/subscription-settings.ts", "src/domain/subscription-plans.ts", "src/domain/phone.ts",
    "src/components/admin/admin-form.tsx", "src/components/admin/plans-editor.tsx", "src/components/admin/settings-editor.tsx"];
  for (const file of files) assert.doesNotMatch(await source(file), /process\.env/, file);
});

// The real route modules resolve their services lazily from this process-wide slot (getAnalyticsServices), so seeding it
// with a scripted owner login runs every exported handler without a database.
const token = "t".repeat(43);
/** A session the database cannot read or delete right now (a pool timeout, "Too many connections"). */
const unreachable = "u".repeat(43);
const calls = { login: [], logout: [], verify: [], audit: [], confirm: [] };
/**
 * A database that has no plans and no settings row yet and records audit rows. Anything a handler reaches beyond these
 * reads (a transaction) fails, as storage that is down would.
 */
const client = {
  memberSession: fixtureAdminSessions({ token, key: (purpose, value) => `${purpose}:${value}` }),
  subscriptionPlan: { async findMany() { return []; }, async count() { return 0; } },
  subscriptionSettings: { async findUnique() { return null; } },
  paymentScreenshot: { async findUnique() { return { data: new Uint8Array([255,216,255,217]) }; } },
  ownerAuditEvent: { async create({ data }) { calls.audit.push(data); return data; } },
};
globalThis.goalHintAnalytics = Promise.resolve({
  config: { production: false, admin: { username: "owner", passwordHash: "x" }, adminProblem: null, usingDevelopmentCredentials: false,
    cookies: { session: "goal-hint-analytics", exclude: "goal-hint-analytics-exclude", secure: false }, key: (purpose, value) => `${purpose}:${value}` },
  database: { query: async (run) => run(client), transaction: async () => { throw new Error("storage is down"); } },
  collector: null, reporter: null, retention: null,
  auth: {
    async verify(value, options = {}) {
      calls.verify.push(options);
      if (value === unreachable) throw new Error("Too many connections");
      return value === token ? { username: "owner", expiresAt: new Date(Date.now() + 3_600_000) } : null;
    },
    async login(username, password) {
      calls.login.push(username);
      return password === "right" ? { status: "signed-in", token, expiresAt: new Date(), username: "owner" } : { status: "invalid", ownerUsername: username === "owner" };
    },
    async logout(value) { calls.logout.push(value); if (value === unreachable) throw new Error("Too many connections"); },
    async confirmPassword(username, password, address) {
      calls.confirm.push({ username, address });
      return password === "right" ? { status: "confirmed", username } : { status: "invalid", ownerUsername: true };
    },
  },
});

const request = (route, method, headers = {}, body) => new Request(`http://localhost:3000${route.replace(/^src\/app|\/route\.ts$/g, "")}`, {
  method, headers: { host: "localhost:3000", ...headers }, ...(body === undefined || method === "GET" || method === "HEAD" ? {} : { body }) });
const signedIn = { cookie: `goal-hint-member=${token}` };
const sameOrigin = { "sec-fetch-site": "same-origin", origin: "http://localhost:3000" };
const refusals = [
  { name: "no session", headers: sameOrigin, status: 401 },
  { name: "a forged session", headers: { ...sameOrigin, cookie: "goal-hint-analytics=forged" }, status: 401 },
  { name: "an empty session cookie", headers: { ...sameOrigin, cookie: "goal-hint-analytics=" }, status: 401 },
  { name: "a cross-site request with a session", headers: { ...signedIn, "sec-fetch-site": "cross-site" }, status: 403, writes: true },
  { name: "another origin with a session", headers: { ...signedIn, origin: "https://evil.example" }, status: 403, writes: true },
  { name: "a write without origin evidence", headers: signedIn, status: 403, writes: true },
  { name: "a cross-site request without a session", headers: { "sec-fetch-site": "cross-site" }, status: 403, writes: true },
];

test("every guarded /api/admin handler refuses missing sessions (401) and cross-site writes (403); sign-out still signs out", async () => {
  let checked = 0;
  for (const route of routes.filter((route) => route !== loginRoute)) {
    const handlers = await import(pathToFileURL(path.join(root, route)).href);
    for (const method of methods.filter((name) => typeof handlers[name] === "function")) {
      for (const refusal of refusals.filter(({ writes }) => !writes || (method !== "GET" && method !== "HEAD"))) {
        const before = { login: calls.login.length, logout: calls.logout.length, verify: calls.verify.length };
        const response = await handlers[method](request(route, method, refusal.headers, "{}"));
        const label = `${method} ${route} with ${refusal.name}`;
        assert.equal(response.headers.get("cache-control"), "no-store", label);
        assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow", label);
        if (route === signOutRoute && refusal.status === 401) {
          // Sign-out needs no verifiable session: whatever cookie arrived is cleared and the owner keeps browsing the matches.
          assert.equal(response.status, 303, label); assert.equal(response.headers.get("location"), "/en/matches", label);
          assert.match(response.headers.get("set-cookie"), /^goal-hint-analytics=; .*Max-Age=0/, label);
          // Its only session read names the owner for the audit (058) and never extends the session.
          assert.ok(calls.verify.slice(before.verify).every((options) => options.touch === false), `${label} never extends a session`);
        } else {
          assert.equal(response.status, refusal.status, label);
          assert.equal(response.headers.get("set-cookie"), null, label);
          assert.equal(calls.logout.length, before.logout, `${label} changes nothing`);
        }
        if (refusal.status === 403) assert.equal(calls.verify.length, before.verify, `${label} is refused before any session lookup`);
        checked++;
      }
    }
  }
  assert.ok(checked >= refusals.length, `ran ${checked} refusal cases`);
});

test("retired login routes redirect without credential checks or audits; logout clears both kinds of cookie", async () => {
  const { POST: login } = await import(pathToFileURL(path.join(root, loginRoute)).href);
  const form = (password, headers = sameOrigin) => request(loginRoute, "POST", { ...headers, "content-type": "application/x-www-form-urlencoded" },
    new URLSearchParams({ username: "owner", password }).toString());
  const attempts = calls.login.length, audited = calls.audit.length;
  assert.equal((await login(form("right", { "sec-fetch-site": "cross-site" }))).status, 403);
  for (const password of ["wrong", "right"]) {
    const response = await login(form(password));
    assert.equal(response.status, 303); assert.equal(response.headers.get("location"), "/en/account?view=login");
    assert.equal(response.headers.get("set-cookie"), null);
  }
  assert.equal(calls.login.length, attempts);
  assert.equal(calls.audit.length, audited, "Retired credential endpoints do not create sign-in audit records.");
  const { POST: logout } = await import(pathToFileURL(path.join(root, signOutRoute)).href);
  for (const [label, value, next] of [["a live legacy session", token, "/en/matches"],
    ["legacy storage cannot respond", unreachable, "/en/account?view=login&status=logout-unconfirmed"]]) {
    const before = calls.logout.length;
    const out = await logout(request(signOutRoute, "POST", { ...sameOrigin, cookie: `goal-hint-analytics=${value}` }));
    assert.equal(out.status, 303, label); assert.equal(out.headers.get("location"), next, label);
    for (const name of ["goal-hint-member", "goal-hint-analytics"]) assert.ok(out.headers.getSetCookie().some(value => value.startsWith(`${name}=;`) && value.includes("Max-Age=0")), name);
    assert.deepEqual(calls.logout.slice(before), [value]);
  }
  assert.equal(calls.verify.length, 0, "Legacy owner sessions are never an authorization fallback.");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.audit.length, audited, "An owner-only cookie cannot name an administrator for a sign-out audit.");
});

const postJson = (route, body, headers = {}) => request(route, "POST", { ...signedIn, ...sameOrigin, "content-type": "application/json", ...headers },
  JSON.stringify(body));

test("Plans and Settings: reads expose managed support settings, writes are JSON only, and plan deletion requires confirmation", async () => {
  const plans = await import(pathToFileURL(path.join(root, plansRoute)).href);
  const settings = await import(pathToFileURL(path.join(root, settingsRoute)).href);
  for (const handlers of [plans, settings]) assert.deepEqual(Object.keys(handlers).filter((name) => methods.includes(name)).sort(), ["GET", "POST"]);
  const listed = await plans.GET(request(plansRoute, "GET", signedIn));
  assert.equal(listed.status, 200); assert.deepEqual(await listed.json(), { plans: [] });
  const view = await settings.GET(request(settingsRoute, "GET", { ...signedIn, "x-forwarded-for": "198.51.100.4, 203.0.113.8", "x-real-ip": "203.0.113.8" }));
  assert.equal(view.status, 200); assert.equal(view.headers.get("cache-control"), "no-store");
  const shown = await view.json();
  assert.equal(shown.source, "defaults");
  assert.equal(shown.settings.paywallMode, "off", "A missing row reads off.");
  assert.equal(shown.settings.trialDays, 2, "A missing row configures a 2-day trial for paid access.");
  assert.equal(shown.businessReceiptEmail, null, "Only the guarded Settings response has the private email field.");
  assert.equal(Object.hasOwn(shown.settings, "businessReceiptEmail"), false);
  assert.equal("allowUnsubscribedMembers" in shown.settings, false);
  assert.deepEqual(shown.environmentFields, ["contactPhone"]);
  assert.deepEqual(shown.checkoutReadiness.map(({ key }) => key), ["plan", "payment-number",
    ...(!privacyNotice.releaseReady ? ["privacy"] : []), ...(!termsNotice.releaseReady ? ["terms"] : [])]);
  assert.equal(shown.diagnostics.address, "unknown", "Raw forwarded headers cannot establish a trusted transport address.");
  assert.deepEqual(shown.diagnostics.headers.filter(({ value }) => value !== null), [{ name: "x-forwarded-for", value: "198.51.100.4, 203.0.113.8" },
    { name: "x-real-ip", value: "203.0.113.8" }]);
  const form = await plans.POST(request(plansRoute, "POST", { ...signedIn, ...sameOrigin, "content-type": "application/x-www-form-urlencoded" }, "action=create"));
  assert.equal(form.status, 415, "Owner actions are JSON, which a cross-site form cannot send without a preflight.");
  assert.equal((await plans.POST(request(plansRoute, "POST", { ...signedIn, ...sameOrigin, "content-type": "application/json" }, "[1,2]"))).status, 400);
  const deletion = await plans.POST(postJson(plansRoute, { action: "delete", id: "00000000-0000-4000-8000-000000000000" }));
  assert.equal(deletion.status, 400); assert.match((await deletion.json()).errors.confirmation, /Confirm permanently deleting/);
  const invalid = await plans.POST(postJson(plansRoute, { action: "create", plan: { name: "", durationDays: 0, priceUgx: 50 } }));
  assert.equal(invalid.status, 400); assert.deepEqual(Object.keys((await invalid.json()).errors).sort(), ["durationDays", "name", "priceUgx"]);
  const confirms = calls.confirm.length;
  const protectedChange = await settings.POST(postJson(settingsRoute, { action: "save", changes: { contactPhone: "0700 000 001" } }));
  assert.equal(protectedChange.status, 400);
  assert.match((await protectedChange.json()).errors.contactPhone, /environment variables/u);
  assert.equal(calls.confirm.length, confirms, "Managed fields are refused before password work.");
  const wrong = await settings.POST(postJson(settingsRoute, { action: "save", changes: { contactPhone: "0700 000 001" }, password: "wrong" },
    { "x-forwarded-for": "198.51.100.23" }));
  assert.equal(wrong.status, 400); assert.match((await wrong.json()).errors.contactPhone, /environment variables/u);
  assert.equal(calls.confirm.length, confirms, "Supplying a password cannot override environment authority.");
  const unknown = await settings.POST(postJson(settingsRoute, { action: "save", changes: { paywallMode: "on" } }));
  assert.equal(unknown.status, 400, "The mode is never part of a save."); assert.match((await unknown.json()).errors.changes, /Unknown setting/);
  const obsoleteMode = await settings.POST(postJson(settingsRoute, { action: "mode", mode: "test" }));
  assert.equal(obsoleteMode.status, 400);
  assert.match((await obsoleteMode.json()).errors.mode, /Choose Off or On/u);
  const down = await settings.POST(postJson(settingsRoute, { action: "mode", mode: "on" }));
  assert.equal(down.status, 503, "A mode change runs in a transaction; storage that is down answers 503, never 500.");
});

// Payment reports require an authenticated member, without requiring an unlocked subscription device.
test("payment writes guard origin, mode, session and blocked accounts before body or storage", async () => {
  const { createPaymentHandler } = await import("../src/server/members/payment-http.ts");
  const { paymentRequest } = await import("./helpers/payment-fixtures.mjs");
  for (const mode of ["off", "on"]) for (const member of [null, { codeEnteredAt: null, blocked: false }, { codeEnteredAt: new Date(), blocked: true }]) for (const site of ["same-origin", "cross-site"]) {
    const services = async () => ({ config: { production: false }, settings: { settings: { paywallMode: mode } }, sessions: { verify: async () => member },
      payments: { begin: async () => true, submit: async () => ({ status: "saved", reference: "P-TEST" }) } });
    const denied = mode === "off" || !member || member.blocked || site === "cross-site";
    const request = await paymentRequest({ headers: { "sec-fetch-site": site } });
    const response = await createPaymentHandler(services)(request); assert.equal(response.status, denied ? 403 : 201);
    if (denied) assert.equal(request.bodyUsed, false);
    if (member?.blocked && mode !== "off" && site === "same-origin") assert.equal((await response.json()).message, "We couldn't complete this. Please contact us.");
  }
});

test("retired manual trial grant and dismissal actions cannot write through the administrator endpoint", async () => {
  const { POST } = await import(pathToFileURL(path.join(root, "src/app/api/admin/codes/route.ts")).href);
  const before = calls.audit.length;
  for (const action of ["trial", "dismiss-trial"]) {
    const response = await POST(postJson("src/app/api/admin/codes/route.ts", { action, id: "00000000-0000-4000-8000-000000000001" }));
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal(calls.audit.length, before);
});

test("owner screenshot is private JPEG with a sandbox and cannot return data without the owner", async () => {
  const route = "src/app/api/admin/payments/[id]/screenshot/route.ts";
  const { GET } = await import(pathToFileURL(path.join(root, route)).href);
  const url = "http://localhost:3000/api/admin/payments/00000000-0000-4000-8000-000000000001/screenshot";
  assert.equal((await GET(new Request(url))).status,401);
  const r = await GET(new Request(url,{headers:signedIn})); assert.equal(r.status,200);
  for (const [key,value] of Object.entries({"content-type":"image/jpeg","content-disposition":"inline","cache-control":"no-store","x-content-type-options":"nosniff","content-security-policy":"sandbox; default-src 'none'","cross-origin-resource-policy":"same-origin","x-robots-tag":"noindex, nofollow"})) assert.equal(r.headers.get(key),value,key);
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())],[255,216,255,217]);
});

test("owner phone forms have POST fallbacks so disabled JavaScript cannot put phones in URLs",async()=>{
  const directory = "src/components/admin/";
  const files = [
    { name: "code-tools.tsx" },
    { name: "payment-review.tsx", styles: "payment-styles.tsx", form: "ApprovalForm" },
    { name: "user-detail.tsx", styles: "user-styles.tsx", form: "CompactForm" },
  ];
  for(const { name, styles, form } of files){
    const file = directory + name, text = await source(file);
    if (styles) assert.match(await source(directory + styles), new RegExp(`export const ${form}\\s*=\\s*styled\\.form\\b`, "u"));
    const names=["form",...Array.from(text.matchAll(/\b(\w+)\s*=\s*styled\.form\b/gu),match=>match[1]),
      ...(form ? [form] : [])].join("|");
    const forms=[...text.matchAll(new RegExp(`<(?:${names})\\b[^>]*?onSubmit=`,"gu"))];assert.ok(forms.length>0,file);
    for(const [form] of forms)assert.match(form,/method="post"/u,file);
  }
});

test("member ownership keys remain immutable except the reviewed earned-access number transfer",async()=>{
 const ts=(await import("typescript")).default;
 async function sources(dir){const result=[];for(const e of await readdir(path.join(root,dir),{withFileTypes:true})){if(e.name==="generated")continue;const rel=`${dir}/${e.name}`;if(e.isDirectory())result.push(...await sources(rel));else if(/\.tsx?$/u.test(e.name))result.push(rel);}return result;}
 let checked=0, earnedTransfers=0;
 for(const file of await sources("src")){
  const text=await source(file);
  for(const match of text.matchAll(/\bUPDATE\s+`?(?:AccessCode|PaymentSubmission|MemberSession)`?\s+SET([\s\S]*?)\bWHERE\b/giu))assert.doesNotMatch(match[1],/\baccountId\s*=/iu,file);
  const tree=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);const vars=new Map();
  function collect(n){if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer){const list=vars.get(n.name.text)??[];list.push(n.initializer);vars.set(n.name.text,list);}ts.forEachChild(n,collect);}collect(tree);
  function inspectData(n,seen=new Set()){
   if(ts.isParenthesizedExpression(n)||ts.isAsExpression(n)||ts.isSatisfiesExpression(n)){inspectData(n.expression,seen);return;}
   if(ts.isConditionalExpression(n)){inspectData(n.whenTrue,new Set(seen));inspectData(n.whenFalse,new Set(seen));return;}
   if(ts.isIdentifier(n)){assert.ok(vars.has(n.text),`${file}: unresolved update data ${n.text}`);if(seen.has(n.text))return;seen.add(n.text);for(const v of vars.get(n.text))inspectData(v,new Set(seen));return;}
   assert.ok(ts.isObjectLiteralExpression(n),`${file}: update data must have statically reviewable fields`);
   for(const p of n.properties){if(ts.isSpreadAssignment(p)){inspectData(p.expression,new Set(seen));continue;}assert.notEqual(p.name?.getText(tree).replace(/["']/g,""),"accountId",`${file}: ownership mutation`);}
  }
  function visit(n){if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&["update","updateMany","upsert"].includes(n.expression.name.text)&&ts.isPropertyAccessExpression(n.expression.expression)&&["accessCode","paymentSubmission","memberSession"].includes(n.expression.expression.name.text)){
   checked++;const args=n.arguments[0];assert.ok(args&&ts.isObjectLiteralExpression(args),file);
   let method=n.parent;while(method&&!ts.isMethodDeclaration(method))method=method.parent;
   // One explicit, account-locked existing policy exception; the real MySQL referral test verifies its effects/audit.
   const earnedTransfer=file==="src/server/members/access-codes.ts"&&method?.name.getText(tree)==="changeNumber"
     &&n.getText(tree).replace(/\s/gu,"")==="tx.accessCode.update({where:{id:code.id},data:{accountId:destination.id}})";
   if(earnedTransfer)earnedTransfers++;
   else for(const prop of args.properties)if(ts.isPropertyAssignment(prop)&&["data","update"].includes(prop.name.getText(tree)))inspectData(prop.initializer);
  }ts.forEachChild(n,visit);}visit(tree);
 }assert.ok(checked>=15,`checked ${checked} ownership-sensitive updates`);assert.equal(earnedTransfers,1);
});
