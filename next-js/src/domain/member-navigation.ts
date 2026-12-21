import { reviewReturnPath } from "./payment-alerts.ts";
import { adminLandingPath } from "./admin-navigation.ts";
import { parseBestSlipPublicRank } from "./best-slip-odds-bands.ts";
import { getReportingDate, parseReportingDate, utcInstantFromEpochMilliseconds } from "./calendar.ts";
import { bestSlipsRangeFields, parseBestSlipsQuery } from "./best-slips-query.ts";
import { feedQueryKeys, parseFeedPageGrouping, parseFeedQuery } from "./feed-query.ts";
import { bestSlipsHref, builderHref, localePath, matchesHref } from "./navigation-paths.ts";
import { publicBestSlipPath } from "./public-best-slip.ts";

/** One phone-and-password sign-in page for every account role. */
export const memberLoginPath = "/en/account?view=login";
/** Authentication completes on the same matches page as the app's home entry. */
export const memberHomePath = matchesHref();
/** Ordinary logout keeps members and administrators browsing Matches with visitor access. */
export const signedOutPath = memberHomePath;
export const logoutUnconfirmedStatus = "logout-unconfirmed";
export const passwordResetSuccessStatus = "password-reset";

export type MemberAuthView = "login" | "register" | "forgot" | "verify" | "new-password" | "reset-code";

/** Use one canonical authentication URL and carry only a validated local journey. */
export function memberAuthPath(view: MemberAuthView = "login", returnTo?: unknown, checkout = false, locale?: string): string {
  const query = new URLSearchParams({ view });
  addReturn(query, returnTo, checkout);
  return `${localePath(locale)}/account?${query}`;
}

/** Account and recovery routes can resume an explicit checkout, sharing or review journey. */
export function memberLandingPath(administrator = false, returnTo?: unknown, checkout = false, locale?: string): string {
  if (checkout) {
    const target = subscriptionReturnPath(returnTo);
    return target ? administrator ? target : memberNextPath("subscribe", target, undefined, true) : administrator ? adminLandingPath : matchesHref(locale);
  }
  return administrator ? reviewReturnPath(returnTo) ?? adminLandingPath : sharedSlipReturnPath(returnTo) ?? matchesHref(locale);
}

/** Only known feeds, canonical matches/shared slips, or a validated payment review can be carried through authentication. */
export function memberReturnPath(value: unknown): string | null {
  const review = reviewReturnPath(value);
  return review ?? subscriptionReturnPath(value);
}

/** A subscription journey can return only to public or premium features. */
export function subscriptionReturnPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1536 || /[\\\s\p{Cc}#]/u.test(value)) return null;
  const slips = bestSlipsHref();
  if (value === "/en/best-slips") return slips;
  if ([localePath(), memberHomePath, slips, builderHref()].includes(value)) return value;
  if (/^\/en\/slips\?source=tipster&slip=TS[A-F0-9]{16}$/u.test(value)) return value;
  const browse = subscriptionBrowseReturn(value);
  if (browse) return browse;
  const published = /^\/en\/(?:slips|best-slips)\/(\d{4}-\d{2}-\d{2})\/([1-9]\d{0,10})$/u.exec(value);
  if (!published) return sharedSlipReturnPath(value) ?? matchReturnPath(value);
  const rank = parseBestSlipPublicRank(published[2]!);
  if (rank === null) return null;
  try { return publicBestSlipPath("en", parseReportingDate(published[1]), rank); } catch { return null; }
}

/** Only exact public slip identities resume on sign-in. The destination rechecks access. */
export function publishedSlipReturnPath(value: unknown): string | null {
  const path = subscriptionReturnPath(value);
  return path?.startsWith("/en/slips/") || path?.startsWith("/en/slips?source=tipster&slip=") ? path : null;
}

const slipQueryKeys = new Set(["period", "status", "oddsBand", "from", "to", "page", "cursor", "summary", ...bestSlipsRangeFields]);

/** Carry only actual Matches and Slips filters on known list routes. */
export function subscriptionBrowseReturn(value: string): string | null {
  if (!/^\/en\/(?:matches|slips|predictions\/\d{4}-\d{2}-\d{2})(?:\?|$)/u.test(value)
    || value.length > 1536 || /[\\\s\p{Cc}#]/u.test(value)) return null;
  const url = new URL(value, "https://goal-hint.invalid"), query = url.searchParams;
  if ([...query.values()].some(entry => /[\p{Cc}]/u.test(entry))) return null;
  const today = getReportingDate(utcInstantFromEpochMilliseconds(Date.now()));
  try {
    if (url.pathname === bestSlipsHref()) {
      if ([...query.keys()].some(key => !slipQueryKeys.has(key))) return null;
      parseBestSlipsQuery(query, today);
    } else {
      const routeDate = url.pathname.startsWith("/en/predictions/") ? url.pathname.slice("/en/predictions/".length) : undefined;
      if ([...query.keys()].some(key => !feedQueryKeys.has(key) && key !== "groupBy" && key !== "groupSort")) return null;
      parseFeedPageGrouping(query);
      const filters = new URLSearchParams(query);
      filters.delete("groupBy"); filters.delete("groupSort");
      parseFeedQuery(filters, { today, providerOdds: true, ...(routeDate ? { routeDate } : {}) });
    }
    const path = url.pathname + url.search;
    return path.length <= 1536 ? path : null;
  } catch { return null; }
}

export function matchReturnPath(value: unknown): string | null {
  return typeof value === "string" && value.length <= 512 && /^\/en\/matches\/[A-Za-z0-9_-]+\/[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value) ? value : null;
}

/** Shared tokens are opaque, canonical paths only; no queries, escapes or external origins. */
export function sharedSlipReturnPath(value: unknown): string | null {
  return typeof value === "string" && /^\/s\/[a-f0-9]{32}$/u.test(value) ? value : null;
}

/** Purge drafts left behind by older payment forms. */
export const paymentDraftStoragePrefix = "goal-hint-payment-draft:";

export function memberNextPath(destination: unknown, returnTo: unknown, status?: string, checkout = false): string {
  const query = new URLSearchParams();
  addReturn(query, returnTo, destination === "subscribe" && checkout);
  if (status) query.set("status", status);
  return `/en/${destination === "subscribe" ? "subscribe" : "account"}${query.size ? `?${query}` : ""}`;
}

export function memberAuthReturnFields(returnTo: string | null, checkout: boolean) {
  return { ...(returnTo ? { return: returnTo } : {}), ...(checkout ? { checkout: "1" } : {}) };
}

export function memberSignOutToLoginPath(checkoutReturn?: unknown): `/api/account/sign-out?${string}` {
  const query = new URLSearchParams({ destination: "login" });
  addReturn(query, checkoutReturn, true);
  return `/api/account/sign-out?${query}`;
}

function addReturn(query: URLSearchParams, returnTo: unknown, checkout: boolean) {
  const safeReturn = checkout ? subscriptionReturnPath(returnTo) : memberReturnPath(returnTo);
  if (!safeReturn) return;
  query.set("return", safeReturn);
  if (checkout) query.set("checkout", "1");
}
