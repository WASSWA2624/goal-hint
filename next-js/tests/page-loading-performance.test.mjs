import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSubscriptionSettings } from '../src/domain/subscription-settings.ts';
import { registerServerRouteTestLoader, stubRouteComponents as exportsFor } from './helpers/server-route-loader.mjs';

const source = new URL('../src/', import.meta.url).href;
const modules = {
  'next/headers': 'export const cookies = async () => ({ get() {} }); export const headers = async () => new Headers();',
  '@/components/members/member-controls': exportsFor(['MemberNavigationRecovery']),
  '@/components/members/subscribe-controls': exportsFor(['SubscribeIntro', 'SubscribeLayout']),
  '@/components/members/checkout-flow': exportsFor(['CheckoutFlow']),
  '@/components/members/checkout-parts': exportsFor(['CheckoutPanel', 'CheckoutSupport']),
  '@/components/members/subscription-return': exportsFor(['SubscriptionReturn']),
  '@/components/members/payment-status': exportsFor(['ApprovalRefresh']),
  '@/components/members/subscription-summary-card': exportsFor(['SubscriptionSummaryCard']),
  '@/components/members/free-trial-control': exportsFor(['FreeTrialControl']),
  '@/components/ui/controls': exportsFor(['ButtonLink']),
  '@/components/ui/layout': exportsFor(['Stack']),
  '@/components/ui/visually-hidden': exportsFor(['VisuallyHidden']),
  '@/components/admin/users-editor': exportsFor(['UsersEditor']),
  '@/components/analytics/dashboard/dashboard-styles': exportsFor(['Notice']),
  '@/server/admin/admin-http': 'export const adminPageGate = async () => ({ owner: true, services: { database: {} } });',
  './user-directory.ts': 'export const readUserDirectory = (...args) => globalThis.performanceDirectory(...args);',
  './users.ts': 'export const createUsers = () => ({ detail: id => globalThis.performanceUser(id) });',
  '@/server/admin/codes-http': 'export const uuid = value => typeof value === "string" && value.length === 36;',
  '@/server/analytics/analytics-http': 'export const getAnalyticsServices = async () => ({ database: null });',
  '@/server/members/member-http': 'export const getMemberServices = async () => { throw new Error("Inject test services"); };',
  '@/server/members/account-login-redirect': 'export const redirectToAccountLogin = () => { throw new Error("Login required"); };',
  '@/server/members/plans': 'export const createPlansService = () => ({ list: async () => [] });',
  '../members/plans.ts': 'export const plansServiceFor = () => ({ list: () => globalThis.performancePlans() });',
  '@/styles/loading-theme': exportsFor(['LoadingTheme']),
  './public-shell': exportsFor(['PublicShell']),
};
registerServerRouteTestLoader({ source, modules });
const { createSubscribeRoute } = await import('../src/app/_components/subscribe-route.tsx');
const member = { accountId: 'member', tokenHash: 'session', phone: '256700000000', blocked: false, administrator: false };
const subscription = { activeUntil: '2026-11-01T09:00:00Z', paymentPending: false, creditUgx: 0, autoRenew: false, renewsFromCredit: false };
const plans = [{ id: 'active', active: true, priceUgx: 5_000 }, { id: 'inactive', active: false, priceUgx: 5_000 }];
const paymentSettings = defaultSubscriptionSettings;
const payment = { acceptedTerms: true, status: null, credit: null };
const hosted = { availableWalletUgx: 0, availableReferralDays: 0, lastMethod: null, requests: [],
  flutterwaveAvailable: true, registeredPayerAvailable: true, alternatePayerAvailable: true };
const props = { locale: 'en', searchParams: Promise.resolve({}) };
const nodes = element => !element || typeof element !== 'object' ? [] : [element, ...[element.props?.children].flat().flatMap(nodes)];
function route({ identity = member, mode = 'on', status = async () => subscription, offers = async () => plans, view = async () => payment, checkout } = {}) {
  return createSubscribeRoute({ plans: offers, services: async () => ({ config: { production: false },
    settings: { settings: { ...paymentSettings, paywallMode: mode } }, sessions: { verify: async () => identity },
    codes: { subscriptionStatus: status }, payments: { view },
    ...(checkout ? { checkout: { read: checkout, flutterwaveReady: true, flutterwaveMode: 'sandbox' } } : {}),
  }) });
}

test('subscription, plans and payment reads start together after verified identity', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const started = [];
  const read = (name, value) => async () => { started.push(name); await pending; return value; };
  const rendering = route({ status: read('subscription', subscription), offers: read('plans', plans), view: read('payments', payment), checkout: read('checkout', hosted) })(props);
  await new Promise(setImmediate);
  assert.deepEqual(started, ['subscription', 'plans', 'payments', 'checkout'], 'No independent stored read should wait for another.');
  release();
  const flow = nodes(await rendering).find(node => node.type?.name === 'CheckoutFlow');
  assert.deepEqual(flow.props.plans, [plans[0]]);
  assert.deepEqual(flow.props.initialView, hosted);
  assert.equal(flow.props.account.id, member.accountId);
});

test('wallet top-ups open checkout independently of subscription packages and link back to Wallet', async () => {
  const checkout = hosted;
  const topUpProps = { locale: 'en', searchParams: Promise.resolve({ add: 'credit', return: '/en/matches' }) };
  const tree = nodes(await route({ checkout: async () => checkout, offers: async () => assert.fail('Top-ups do not need packages') })(topUpProps));
  const flow = tree.find(node => node.type?.name === 'CheckoutFlow');
  assert.equal(flow.props.topUp, true);
  assert.deepEqual(flow.props.plans, []);
  assert.deepEqual(flow.props.initialView, checkout);
  assert.ok(tree.some(node => node.type?.name === 'ButtonLink' && node.props.href === '/en/account?section=wallet&return=%2Fen%2Fmatches'));

  const legacy = nodes(await route()(topUpProps)).find(node => node.type?.name === 'CheckoutFlow');
  assert.equal(legacy, undefined);
});

test('subscription reads retain signed-out, blocked, closed and administrator guards', async () => {
  for (const [identity, mode, expected] of [[null, 'on', []], [{ ...member, blocked: true }, 'on', []],
    [member, 'off', ['subscription', 'payments']], [{ ...member, administrator: true }, 'on', []]]) {
    const started = [];
    const read = (name, value) => async () => { started.push(name); return value; };
    const rendering = route({ identity, mode, status: read('subscription', subscription), offers: read('plans', plans), view: read('payments', payment) })(props);
    if (identity) await rendering;
    else await assert.rejects(rendering, error => error.digest === 'NEXT_REDIRECT;replace;/en/account?view=login;307;');
    assert.deepEqual(started, expected);
  }
});

test('a failed optional read settles all work and preserves the unavailable state and known expiry', async () => {
  let finishPayment, finished = false;
  const pending = new Promise(resolve => { finishPayment = resolve; });
  const rendering = route({ offers: async () => { throw new Error('private pricing failure'); },
    view: async () => { await pending; return payment; } })(props).then(element => { finished = true; return element; });
  await new Promise(setImmediate);
  assert.equal(finished, false, 'All reads settle before rendering so late work cannot mutate the projection.');
  finishPayment();
  const tree = nodes(await rendering);
  assert.equal(tree.some(node => node.type?.name === 'CheckoutFlow'), false);
  assert.ok(tree.some(node => node.type?.name === 'CheckoutUnavailable'));
  assert.equal(tree.find(node => node.type?.name === 'ApprovalRefresh').props.refreshAt, subscription.activeUntil);
  assert.doesNotMatch(JSON.stringify(tree), /private pricing failure/);
});

test('user details load as soon as their identity is known without waiting for plans', async () => {
  const { default: Page } = await import('../src/app/(owner)/admin/users/page.tsx');
  for (const explicit of [true, false]) {
    let finishDirectory, finishPlans;
    const directory = new Promise(resolve => { finishDirectory = resolve; });
    const offers = new Promise(resolve => { finishPlans = resolve; });
    const selected = '00000000-0000-4000-8000-000000000001', reads = [];
    globalThis.performanceDirectory = () => directory;
    globalThis.performancePlans = () => offers;
    globalThis.performanceUser = async id => { reads.push(id); return { id }; };
    try {
      const rendering = await Page({ searchParams: Promise.resolve(explicit ? { accountId: selected } : {}) });
      const pending = nodes(rendering.props.fallback);
      assert.ok(pending.some(node => node.props?.['data-users-loading'] === true && node.props?.['aria-busy'] === 'true'));
      assert.ok(pending.some(node => node.props?.role === 'status'
        && node.props.children === (explicit ? 'Loading users and the selected account…' : 'Loading users…')));
      const workspace = rendering.props.children;
      await new Promise(setImmediate);
      assert.deepEqual(reads, explicit ? [selected] : []);
      finishDirectory({ accounts: [{ id: selected }], page: 2, pages: 3, total: 73 });
      await new Promise(setImmediate);
      assert.deepEqual(reads, [selected], 'Default details should start when the directory arrives, while plans are pending.');
      finishPlans(plans);
      const editor = await workspace.type(workspace.props);
      assert.equal(editor.props.detail.id, selected);
      assert.deepEqual(editor.props.accounts, [{ id: selected }]);
      assert.deepEqual(editor.props.initialPaging, { page: 2, pages: 3, total: 73 });
      assert.deepEqual(editor.props.plans, plans);
      assert.equal(editor.props.selectedExplicitly ?? false, explicit);
    } finally {
      finishDirectory({ accounts: [], page: 1, pages: 1, total: 0 }); finishPlans([]);
      delete globalThis.performanceDirectory; delete globalThis.performancePlans; delete globalThis.performanceUser;
    }
  }
});
