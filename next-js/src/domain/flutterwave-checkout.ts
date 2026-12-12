import { z } from "zod";

export const flutterwaveCustomerEmail = z.email().max(254);
export const flutterwaveSessionMinutes = 30;
export const flutterwaveNetwork = z.enum(["mtn", "airtel"]);
export type FlutterwaveNetwork = z.infer<typeof flutterwaveNetwork>;
export type FlutterwaveMode = "sandbox" | "live";

function flutterwaveCheckoutPath(value: string, mode?: FlutterwaveMode): string | null {
  if (value.length > 255 || /\s/u.test(value)) return null;
  try {
    const url = new URL(value);
    const validOrigin = url.origin === "https://checkout.flutterwave.com"
      || mode !== "live" && url.origin === "https://checkout-v2.dev-flutterwave.com";
    return validOrigin && !url.username && !url.password && !url.search && !url.hash
      ? url.pathname : null;
  } catch { return null; }
}

const authorizationPath = /^\/captcha\/verify\/[a-z\d._~:-]+(?:\/[a-z\d._~:-]+)?\/?$/iu;

/** New direct charges accept only the provider's pinned authorization route. */
export function validFlutterwaveAuthorizationUrl(value: string, mode: FlutterwaveMode): boolean {
  return authorizationPath.test(flutterwaveCheckoutPath(value, mode) ?? "");
}

/** Pending Standard sessions can still be resumed until their existing link expires. */
export function validFlutterwaveCheckoutUrl(value: string, mode?: FlutterwaveMode): boolean {
  const path = flutterwaveCheckoutPath(value, mode) ?? "";
  return authorizationPath.test(path) || /^\/v3\/hosted\/pay\/[a-z\d_-]+\/?$/iu.test(path);
}
