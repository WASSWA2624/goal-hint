import { authCopy } from "../../i18n/messages/auth.ts";
import "server-only";
import { readReferralAttribution, referralCookieName } from "./referral-attribution.ts";

import { memberAuthPath, memberHomePath, memberLandingPath, memberReturnPath, publishedSlipReturnPath, subscriptionReturnPath } from "../../domain/member-navigation.ts";
import { matchesHref } from "../../domain/navigation-paths.ts";
import { noCredit, type SubscriptionSummary } from "../../domain/subscription-summary.ts";
import { effectiveSubscriptionSettings } from "../../domain/subscription-settings.ts";
import { clientAddress, cookie, isSameOrigin, json, readCookie, readLimitedBody } from "../http/private-http.ts";
import { timedRequestPhase } from "../http/request-timing.ts";
import { getMemberAuthServices, getMemberServices, type MemberAuthServicesSource, type MemberServices, type MemberServicesSource } from "./member-http.ts";
import type { AuthBinding, AuthFailure } from "./member-auth.ts";
import { memberCookieName, memberSessionRules } from "./member-sessions.ts";
import { adminSessionRules } from "../analytics/analytics-auth.ts";
import { isMemberAdminPhone } from "./member-admin.ts";
import { memberCountry } from "./payment-markets.ts";
import { subscriptionCheckoutPublished } from "./sales-readiness.ts";
import { allowsContentWithoutSubscription } from "./viewer-access.ts";

type AuthAction = "register" | "login" | "phone" | "password" | "reset" | "verification" | "verify" | "reset-code";
const fields: Readonly<Record<AuthAction, readonly string[]>> = {
  register: ["phone", "password", "return", "checkout"], login: ["phone", "password", "locale", "return", "returnTo", "checkout", "destination", "next"],
  phone: ["phone", "currentPassword"], password: ["password", "confirm"],
  reset: ["password", "locale", "return", "checkout"],
  verification: ["channel", "return"], verify: ["code", "locale", "return", "checkout", "whatsappNotifications"], "reset-code": ["phone", "code", "locale", "return", "checkout"],
};

async function bodyOf(request: Request, allowed: readonly string[]): Promise<Record<string, unknown> | null> {
  const bytes = await readLimitedBody(request, 2048, { deadlineMs: 15_000 });
  if (!bytes) return null;
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  let body: unknown;
  if (/^application\/json(?:;|$)/iu.test(request.headers.get("content-type") ?? "")) body = JSON.parse(text);
  else if (/^application\/x-www-form-urlencoded(?:;|$)/iu.test(request.headers.get("content-type") ?? "")) {
    const parameters = new URLSearchParams(text);
    if ([...parameters.keys()].some((name) => parameters.getAll(name).length !== 1)) return null;
    body = Object.fromEntries(parameters);
  } else return null;
  return body && typeof body === "object" && !Array.isArray(body) && Object.keys(body).every((field) => allowed.includes(field))
    ? body as Record<string, unknown> : null;
}

function failure(result: AuthFailure) {
  const status = { invalid: 400, unauthorized: 401, busy: 429, conflict: 409, unavailable: 503 }[result.status];
  return json({ error: result.status, message: result.message }, status,
    result.status === "busy" ? { "Retry-After": String(result.retryAfterSeconds ?? 60) } : {});
}

/** Auth remains available when sales are off. A member session authorizes password changes; phone changes check its password.
 * Signed-out recovery grants a bounded reset-only cookie. All writes are same-origin. */
export function createMemberAuthHandler(action: AuthAction, source: MemberAuthServicesSource = getMemberAuthServices) {
  return async (request: Request): Promise<Response> => {
    if (!isSameOrigin(request)) return json({ error: "forbidden", message: "This request must come from Goal Hint." }, 403);
    try {
      let body;
      try { body = await bodyOf(request, fields[action]); } catch { body = null; }
      if (!body) return json({ error: "invalid-request", message: "Check the form and try again." }, 400);
      if (action === "password" && (typeof body.confirm !== "string" || body.password !== body.confirm))
        return failure({ status: "invalid", message: authCopy.passwordMismatch });
      if (action === "verify" && body.whatsappNotifications !== undefined && typeof body.whatsappNotifications !== "boolean")
        return json({ error: "invalid-request", message: "Choose a valid WhatsApp update preference." }, 400);
      const services = await timedRequestPhase("auth-services", source);
      if (!services.auth || !services.sessions) return json({ error: "unavailable", message: authCopy.loginServiceUnavailable }, 503);
      const memberName = memberCookieName(services.config.production), currentToken = readCookie(request, memberName);
      const needsBinding = action === "register" || action === "phone" || action === "password" || action === "reset-code";
      const binding: AuthBinding = { member: needsBinding ? await services.sessions.verify(currentToken) : null };
      const address = clientAddress(request.headers);
      if (action === "reset-code" && binding.member)
        return json({ error: "signed-in", message: authCopy.passwordWhileLoggedIn }, 409);
      if (action === "verification") return failure(await services.auth.requestVerification());
      const login = action === "login";
      const result = login ? await services.auth.login(body.phone, body.password, address, currentToken)
        : action === "register" ? await services.auth.register(body.phone, body.password, binding,
          readReferralAttribution(services.config, readCookie(request, referralCookieName(services.config.production)), Date.now())?.code)
        : action === "verify" ? await services.auth.verifyAccount(body.code, currentToken, address)
        : action === "reset-code" ? await services.auth.verifyPasswordReset(body.phone, body.code, address)
        : action === "phone" ? await services.auth.changePhone(body.phone, body.currentPassword, binding)
        : action === "reset" ? await services.auth.resetPassword(body.password, currentToken, address)
        : await services.auth.changePassword(body.password, binding);
      if (result.status !== "authenticated") return failure(result);
      const locale = typeof body.locale === "string" ? body.locale : undefined;
      const slip = publishedSlipReturnPath(body.return);
      const opensMatches = login || action === "register";
      const checkout = !opensMatches && body.checkout === "1";
      const returnTo = opensMatches ? undefined : checkout ? subscriptionReturnPath(body.return) : body.return;
      const completesSignIn = action === "register" || action === "verify" || action === "reset";
      const stepReturn = slip ?? (checkout ? returnTo : completesSignIn ? memberLandingPath(false, returnTo, false, locale) : memberReturnPath(returnTo));
      const next = result.requiresPasswordChange ? memberAuthPath("new-password", stepReturn, checkout, locale)
        : result.requiresVerification ? memberAuthPath(action === "phone" ? "forgot" : "verify", stepReturn, checkout, locale)
        : slip && (login || completesSignIn) ? slip
        : login ? matchesHref(locale)
        : action === "register" ? memberHomePath
        : completesSignIn || result.administrator ? memberLandingPath(result.administrator, returnTo, checkout, locale)
        : memberReturnPath(returnTo) ?? (action === "phone" ? "/en/account?status=phone-changed"
        : action === "password" ? "/en/account?status=password-changed" : "/en/account");
      const response = json({ next, phone: result.phone, ...(result.requiresPasswordChange ? { requiresPasswordChange: true } : {}),
        ...(result.requiresVerification ? { requiresVerification: true } : {}),
        ...(result.trial ? { trial: result.trial } : {}),
        ...(typeof result.otherDeviceSignedOut === "boolean" ? { otherDeviceSignedOut: result.otherDeviceSignedOut } : {}) });
      response.headers.append("Set-Cookie", cookie(services.config, memberName, result.token, result.requiresPasswordChange ? 900 : memberSessionRules.cookieSeconds, "Lax"));
      if (action === "register" && readCookie(request, referralCookieName(services.config.production)) !== undefined)
        response.headers.append("Set-Cookie", cookie(services.config, referralCookieName(services.config.production), "", 0, "Lax"));
      response.headers.append("Set-Cookie", cookie(services.config, services.config.cookies.session, "", 0));
      if (result.administrator && !result.requiresPasswordChange && !result.requiresVerification)
        response.headers.append("Set-Cookie", cookie(services.config, services.config.cookies.exclude, "1", adminSessionRules.excludeMaxAgeSeconds));
      return response;
    } catch { return json({ error: "unavailable", message: authCopy.loginServiceUnavailable }, 503); }
  };
}

type RecoveryAction = "request" | "validate" | "redeem";
const recoveryFields = { request: ["phone"], validate: ["token"], redeem: ["token", "password", "confirm"] } as const;

/** A reset link is presented in the request body, so its token never enters URLs or response bodies. */
export function createPasswordRecoveryHandler(action: RecoveryAction, source: MemberServicesSource = getMemberServices) {
  return async (request: Request): Promise<Response> => {
    if (!isSameOrigin(request)) return json({ error: "forbidden", message: "This request must come from Goal Hint." }, 403);
    try {
      let body;
      try { body = await bodyOf(request, recoveryFields[action]); } catch { body = null; }
      if (!body) return json({ error: "invalid-request", message: "Check the form and try again." }, 400);
      const services = await source(), recovery = services.passwordRecovery;
      if (!recovery || !services.sessions) return json({ error: "unavailable", message: "Account access is unavailable. Try again later." }, 503);
      const memberName = memberCookieName(services.config.production);
      if (action === "request" && await services.sessions.verify(readCookie(request, memberName))) {
        return json({ error: "signed-in", message: authCopy.passwordWhileLoggedIn }, 409);
      }
      const address = clientAddress(request.headers);
      const result = action === "request" ? await recovery.request(body.phone, address)
        : action === "validate" ? await recovery.validate(body.token, address)
        : await recovery.redeem(body.token, body.password, body.confirm, address);
      if (result.status === "invalid" || result.status === "busy") return failure(result);
      if (result.status === "unusable") return json(result, 410);
      const response = json(result);
      if (result.status === "completed") {
        response.headers.append("Set-Cookie", cookie(services.config, memberName, "", 0, "Lax"));
        response.headers.append("Set-Cookie", cookie(services.config, services.config.cookies.session, "", 0));
      }
      return response;
    } catch { return json({ error: "unavailable", message: "Account access is unavailable. Try again later." }, 503); }
  };
}

export function createMemberSessionHandler(source: MemberServicesSource = () => getMemberServices({ freshSettings: true })) {
  return async (request: Request): Promise<Response> => {
    try {
      const services: MemberServices = await timedRequestPhase("member-session-services", source);
      if (!services.sessions) return json({ phone: null, error: "unavailable" }, 503);
      const member = await services.sessions.verify(readCookie(request, memberCookieName(services.config.production)));
      const administrator = !!member && !member.blocked && member.administrator === true && isMemberAdminPhone(member.phone);
      const settings = effectiveSubscriptionSettings(services.settings?.settings, member?.paidAccessOverride);
      const identity = { phone: member?.phone ?? null, administrator,
        ...(!member?.blocked && member?.referralCode ? { referralCode: member.referralCode } : {}),
        freeContentAccess: allowsContentWithoutSubscription(services.settings, !!member && !member.blocked, member?.paidAccessOverride) };
      const salesOpen = subscriptionCheckoutPublished(settings, services.config.production, memberCountry(member?.phone))
        || !!await services.checkout?.canStartExternal?.(settings, member?.phone);
      const subscription: SubscriptionSummary = { activeUntil: null, paymentPending: false,
        canSubscribe: salesOpen && !member?.blocked && !administrator, ...noCredit };
      // Only a visitor or member without access who can subscribe reads the cheapest plan, for the access bar's offer.
      const withOffer = async (summary: SubscriptionSummary): Promise<SubscriptionSummary> => {
        const offer = !summary.activeUntil && summary.canSubscribe && services.offer
          ? await timedRequestPhase("member-session-offer", () => services.offer!(member?.phone, member?.paidAccessOverride)).catch(() => null) : null;
        return offer ? { ...summary, offer } : summary;
      };
      if (!member || member.blocked || administrator) return json({ ...identity, subscription: await withOffer(subscription) });
      const activity = services.community?.recordActivity(member).catch(() => {});
      const codes = services.codes;
      if (!codes) {
        await activity;
        return json({ ...identity, subscription: null });
      }
      // A chain that ended (or ends within the lead) renews from credit on this request when auto-renewal is on.
      if (settings?.paywallMode === "on") {
        try { await timedRequestPhase("member-session-renew", () => codes.renewDue(member.accountId)); } catch { /* The summary below still answers. */ }
      }
      const status = await timedRequestPhase("member-session-access", () => codes.subscriptionStatus(member)).catch(() => undefined);
      await activity;
      // An unavailable summary cannot grant access or override verified sign-in state.
      if (status === undefined) return json({ ...identity, subscription: null });
      // The verified session may have been removed or blocked while its subscription was being read.
      if (!status) return json({ phone: null, administrator: false, freeContentAccess: false,
        subscription: { activeUntil: null, paymentPending: false, canSubscribe: false, ...noCredit } });
      return json({ ...identity, subscription: await withOffer({ ...subscription, ...status }) });
    } catch { return json({ phone: null, error: "unavailable" }, 503); }
  };
}
