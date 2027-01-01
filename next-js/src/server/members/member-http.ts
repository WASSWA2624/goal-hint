import "server-only";

import { payableCheckoutPlans } from "./sales-readiness.ts";
import { memberCountry } from "./payment-markets.ts";
import { createPayments, type Payments } from "./payments.ts";
import { getAnalyticsServices, type AnalyticsServices } from "../analytics/analytics-http.ts";
import { getAnalyticsConfig, type AnalyticsConfig } from "../analytics/analytics-config.ts";
import { memberAuthPath, memberLoginPath, signedOutPath } from "../../domain/member-navigation.ts";
import { cookie, isSameOrigin, json, privateHeaders, readCookie, redirect } from "../http/private-http.ts";
import { createMemberSessions, memberCookieName, type MemberIdentity, type MemberSessions } from "./member-sessions.ts";
import { memberLogoutResponse, revokeLogoutSession } from "./member-logout.ts";
import { isDevelopmentDemo } from "../../domain/development-demo.ts";
import { effectivePaywallMode, effectiveSubscriptionSettings } from "../../domain/subscription-settings.ts";
import { settingsServiceFor, type SettingsState } from "./settings.ts";
import { createAccessCodes, type AccessCodes } from "./access-codes.ts";
import { createMemberAuth, type MemberAuth } from "./member-auth.ts";
import { createMemberPreferences, type MemberPreferences } from "./member-preferences.ts";
import { createPlansService } from "./plans.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { cheapestActivePlan, type SubscriptionOffer } from "../../domain/subscription-offer.ts";
import { createSlipConfigurations, type SlipConfigurationsService } from "../slips/slip-configurations.ts";
import { createAccountDashboard, type AccountDashboardService } from "./account-dashboard.ts";
import { createReferrals, type ReferralsService } from "./referrals.ts";
import { createAccountNotifications, type AccountNotificationsService } from "./account-notifications.ts";
import { createReferralReviews, type ReferralReviews } from "./referral-reviews.ts";
import { createCheckout, type Checkout } from "./checkout.ts";
import { createFlutterwaveClient } from "./flutterwave.ts";
import { createShulekeeperClient } from "./shulekeeper.ts";
import { createYoolaMessaging } from "./yoola-messaging.ts";
import { getRuntimePolicy } from "../config/runtime-policy.ts";
import { createPasswordRecovery, type PasswordRecovery } from "./password-recovery.ts";
import { createMemberCommunity, type MemberCommunity } from "./member-community.ts";
import { createTipsterService } from "../tipsters/tipster-service.ts";

export const memberRefusal = "We couldn't complete this. Please contact us.";
export type MemberServices = Readonly<{ config: AnalyticsConfig; settings: SettingsState; sessions: MemberSessions | null; payments?: Payments | null; codes?: AccessCodes | null; auth?: MemberAuth | null;
  preferences?: MemberPreferences | null;
  configurations?: SlipConfigurationsService | null;
  dashboard?: AccountDashboardService | null;
  referrals?: ReferralsService | null;
  notifications?: AccountNotificationsService | null;
  referralReviews?: ReferralReviews | null;
  passwordRecovery?: PasswordRecovery | null;
  community?: MemberCommunity | null;
  checkout?: Checkout | null;
  tipsters?: ReturnType<typeof createTipsterService> | null;
  offer?: ((phone?: string | null, paidAccessOverride?: boolean) => Promise<SubscriptionOffer | null>) | null }>;
export type MemberServicesSource = () => Promise<MemberServices>;

type MemberAuthServices = Pick<MemberServices, "config" | "sessions" | "auth">;
export type MemberAuthServicesSource = () => Promise<MemberAuthServices>;

function memberKeyAvailable(config: AnalyticsConfig) {
  try { config.key("member-readiness", "ready"); return true; } catch { return false; }
}

function memberAuthServices(config: AnalyticsConfig, database: DatabaseRuntime | null): MemberAuthServices {
  return { config, sessions: database ? createMemberSessions({ database, config }) : null,
    auth: database ? createMemberAuth({ database, config }) : null };
}

/** Authentication uses the account database without waiting for subscription or checkout services. */
export async function getMemberAuthServices(source = getAnalyticsServices): Promise<MemberAuthServices> {
  const { database, config } = await source();
  return memberAuthServices(config, memberKeyAvailable(config) ? database : null);
}

/** A missing, stale or blocked session can see global destinations only. */
export async function audienceCountry(request?: Request) {
  if (!request) return null;
  const { sessions, config } = await getMemberAuthServices();
  const token = readCookie(request, memberCookieName(config.production));
  const member = token && sessions ? await sessions.verify(token) : null;
  return member && !member.blocked ? memberCountry(member.phone) : null;
}

export async function getMemberServices({ freshSettings = false }: { freshSettings?: boolean } = {}): Promise<MemberServices> {
  const { database, config } = await getAnalyticsServices();
  const keyed = memberKeyAvailable(config);
  const policy = getRuntimePolicy();
  const { mode, checkoutReady, checkoutOrigin, secretKey } = policy.flutterwave;
  const flutterwave: Parameters<typeof createCheckout>[0]["flutterwave"] = mode && secretKey
    ? { mode, checkoutReady, markets: policy.flutterwave.markets, hostedOrigin: checkoutOrigin, client: createFlutterwaveClient(secretKey.read(), mode) } : undefined;
  const { apiKey, checkoutReady: shulekeeperReady, mode: shulekeeperMode } = policy.shulekeeper;
  const shulekeeper = apiKey && shulekeeperReady && shulekeeperMode
    ? { client: createShulekeeperClient(apiKey.read()), checkoutReady: true, mode: shulekeeperMode } : undefined;
  const settings = database ? settingsServiceFor(database) : null;
  const checkout = database && keyed ? createCheckout({ database, config, ...(flutterwave ? { flutterwave } : {}),
    ...(shulekeeper ? { shulekeeper } : {}), sms: createYoolaMessaging() }) : null;
  const state = await (freshSettings ? settings?.currentFresh() : settings?.current()) ?? { settings: null, source: "unavailable" } as const;
  return { ...memberAuthServices(config, keyed ? database : null), settings: state,
    payments: database && keyed ? createPayments({ database, config }) : null,
    codes: database && keyed ? createAccessCodes({ database, config }) : null,
    preferences: database && keyed ? createMemberPreferences({ database }) : null,
    configurations: database && keyed ? createSlipConfigurations({ database }) : null,
    dashboard: database && keyed ? createAccountDashboard({ database }) : null,
    referrals: database && keyed ? createReferrals({ database }) : null,
    notifications: database && keyed ? createAccountNotifications({ database }) : null,
    referralReviews: database && keyed ? createReferralReviews({ database, config }) : null,
    passwordRecovery: database && keyed ? createPasswordRecovery({ database, config }) : null,
    community: database && keyed ? createMemberCommunity({ database }) : null,
    checkout,
    tipsters: database && keyed ? createTipsterService(database, {
      ...(flutterwave ? { flutterwave } : {}), ...(shulekeeper && { shulekeeper }), ...(checkout && { checkout }), config,
      manageBetCodesApiKey: policy.secrets.manageBetCodesApiKey?.read() ?? null,
      ...(settings ? { receiptEmail: () => settings.readBusinessReceiptEmail() } : {}),
    }) : null,
    offer: database && checkout ? async (phone, override) => {
      const current = effectiveSubscriptionSettings(state.settings, override);
      const options = await checkout.availableRoutes(current, phone);
      if (!options.country || !options.shulekeeperAvailable && !options.flutterwaveAvailable) return null;
      const plans = await createPlansService(database).activeFor(options.country);
      return cheapestActivePlan(payableCheckoutPlans(plans, 0, true, options.cardAvailable));
    } : null };
}

export type MemberContext = Readonly<{ request: Request; services: MemberServices; member: MemberIdentity | null }>;
/** "account" is "member" without the closed-sales refusal, for account settings a member must be able to change at any time. */
type MemberRouteOptions = Readonly<{ anonymousStatus?: (request: Request) => Promise<401 | 403>; services?: MemberServicesSource; access: "sign-in" | "member" | "account" | "sign-out" }>;

/** One same-origin and mode guard for member writes; sign-out can always clear the browser cookie. */
export function memberRoute(handler: (context: MemberContext) => Promise<Response>, { services = getMemberServices, access, anonymousStatus }: MemberRouteOptions) {
  const closed = () => json({ error: "closed", message: "Subscriptions are not open yet." }, 403);
  return async (request: Request): Promise<Response> => {
    if (!isSameOrigin(request)) return json({ error: "forbidden", message: memberRefusal }, 403);
    try {
      const resolved = await services();
      if (access === "sign-out") return await handler({ request, services: resolved, member: null });
      if (!resolved.settings.settings || !resolved.sessions) return access === "member" && resolved.settings.settings?.paywallMode === "off"
        ? closed() : json({ error: "unavailable", message: "Member access is unavailable. Try again later." }, 503);
      const member = access === "sign-in" ? null : await resolved.sessions.verify(readCookie(request, memberCookieName(resolved.config.production)));
      if (access === "member" && effectivePaywallMode(resolved.settings.settings.paywallMode, member?.paidAccessOverride) === "off") return closed();
      if (access !== "sign-in" && !member) return json({ error: "forbidden", message: memberRefusal }, anonymousStatus ? await anonymousStatus(request) : 403);
      return await handler({ request, services: resolved, member });
    } catch { return json({ error: "unavailable", message: "Member access is unavailable. Try again later." }, 503); }
  };
}

export function createMemberSignInHandler(services: MemberAuthServicesSource = getMemberAuthServices) {
  // Keep the legacy endpoint as an alias, without retaining number-only or subscription-code authentication.
  return async (request: Request) => (await import("./member-auth-http.ts")).createMemberAuthHandler("login", services)(request);
}

/** Both identities are cleared even if their storage is unavailable; old owner sessions never authorize access. */
export function createMemberSignOutHandler(services: MemberServicesSource = getMemberServices,
  legacySource: () => Promise<Pick<AnalyticsServices, "auth">> = getAnalyticsServices,
  configSource: () => Promise<AnalyticsConfig> = getAnalyticsConfig) {
  return async (request: Request): Promise<Response> => {
    if (!isSameOrigin(request)) return json({ error: "forbidden", message: memberRefusal }, 403);
    let resolved: MemberServices | null = null;
    try { resolved = await services(); } catch { /* Configuration alone is enough to clear both cookies. */ }
    const config = resolved?.config ?? await configSource(), name = memberCookieName(config.production);
    const sessions = resolved?.sessions;
    const memberRevoked = await revokeLogoutSession(readCookie(request, name), sessions?.signOut);
    const legacyToken = readCookie(request, config.cookies.session);
    const legacyRevoked = await revokeLogoutSession(legacyToken, async (token) => {
      const { auth } = await legacySource();
      if (!auth) throw new Error("Legacy session storage is unavailable.");
      await auth.logout(token);
    });
    // Preserve an explicit anonymous choice in demo mode, where the first cookie-free
    // visit otherwise selects the seeded member. A normal login replaces this cookie.
    const demo = isDevelopmentDemo();
    // Abandoning a restricted account flow has an explicit fixed destination, never an arbitrary return URL.
    const query = new URL(request.url).searchParams;
    const next = query.get("destination") === "login"
      ? query.get("checkout") === "1" ? memberAuthPath("login", query.get("return"), true) : memberLoginPath
      : signedOutPath;
    const cleared = [cookie(config, name, demo ? "signed-out" : "", demo ? 34_560_000 : 0, "Lax"), cookie(config, config.cookies.session, "", 0)];
    return memberLogoutResponse(request, next, cleared, memberRevoked && legacyRevoked);
  };
}

export function createMemberDevicesHandler(services: MemberServicesSource = getMemberServices) {
  return memberRoute(async ({ services: resolved, member }) => {
    if (member!.blocked || !await resolved.sessions!.signOutOthers(member!)) return json({ error: "forbidden", message: memberRefusal }, 403);
    return redirect("/en/account?status=devices-signed-out");
  }, { services, access: "account" });
}

// Page and API paths receive these headers from next.config.ts, including responses produced before a handler runs.
export { privateHeaders };
