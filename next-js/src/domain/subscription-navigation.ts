import { memberAuthPath, memberNextPath } from "./member-navigation.ts";

/** Locked surfaces retain their return destination through Login or Subscribe. */
export function subscriptionHref(signedIn: boolean, returnTo: unknown = "/en") {
  return signedIn ? memberNextPath("subscribe", returnTo, undefined, true) : memberAuthPath("login", returnTo, true);
}
