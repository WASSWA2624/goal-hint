import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { subscriptionReturnPath } from "../../domain/member-navigation.ts";
import type { AnalyticsConfig } from "../analytics/analytics-config.ts";

type Sign = AnalyticsConfig["key"];
const returnPurpose = "flutterwave-return";
const returnBinding = (reference: string, destination: string | null, topUp: boolean) =>
  JSON.stringify(topUp ? [reference, destination, "topup"] : [reference, destination]);

/** Only the selected provider mode can create checkout for the corresponding app origin. */
export function flutterwaveCheckoutOrigin(request: Request, mode: "sandbox" | "live" | null, hostedOrigin?: string | null): string | null {
  if (!mode) return null;
  const url = new URL(request.url), host = request.headers.get("host") ?? url.host;
  const origin = request.headers.get("origin");
  // Next may construct Request.url from its internal listening address. Use the
  // configured origin only when the request names the same virtual host.
  if (hostedOrigin) return host === new URL(hostedOrigin).host && (!origin || origin === hostedOrigin) ? hostedOrigin : null;
  if (mode !== "sandbox" || !["https:", "http:"].includes(url.protocol)) return null;
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::[1-9]\d{0,4})?$/u.test(host)) return null;
  try {
    const localOrigin = new URL(`${url.protocol}//${host}`).origin;
    return !origin || origin === localOrigin ? localOrigin : null;
  } catch { return null; }
}

export function privateTokenMatches(value: string, expected: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(value), digest(expected));
}

/** Binds a provider redirect to this attempt and the original, allowlisted feature. */
export function flutterwaveReturnUrl(origin: string, reference: string, returnTo: unknown, sign: Sign, topUp = false): string {
  const destination = subscriptionReturnPath(returnTo);
  const state = sign(returnPurpose, returnBinding(reference, destination, topUp));
  const target = destination ? `.${Buffer.from(destination).toString("base64url")}` : "";
  // Direct charge replaces the redirect URL's query string with its response.
  return new URL(`/api/payments/flutterwave/return/${reference}.${state}${topUp ? `${target || "."}.topup` : target}`, origin).toString();
}

export function flutterwaveReturnTarget(segment: string, query: URLSearchParams) {
  const [reference, state, target, purpose, ...extra] = segment.split(".");
  // Standard checkout may still return using a URL issued before direct charge.
  if (state === undefined) return { reference, state: query.get("state"), returnTo: query.get("return"), topUp: false };
  const topUp = purpose === "topup";
  if (extra.length || purpose !== undefined && !topUp || !/^[a-f\d]{64}$/iu.test(state)
    || target !== undefined && !(topUp && target === "") && !/^[a-z\d_-]{1,2048}$/iu.test(target)) return null;
  const returnTo = target ? Buffer.from(target, "base64url").toString("utf8") : null;
  if (target && (!returnTo || Buffer.from(returnTo).toString("base64url") !== target)) return null;
  return { reference, state, returnTo, topUp };
}

export function validFlutterwaveReturn(reference: string, returnTo: string | null, state: string | null, sign: Sign, topUp = false): boolean {
  return !!state && state.length <= 128 && (!returnTo || !!subscriptionReturnPath(returnTo))
    && privateTokenMatches(state, sign(returnPurpose, returnBinding(reference, returnTo, topUp)));
}
