import { analyticsRoute, analyticsSlipPaths, canonicalCollectedAnalyticsPath } from "./analytics-routes.ts";
import type { CommunicationPage } from "./communications.ts";

const pageTemplates: Readonly<Record<string, CommunicationPage>> = {
  "/[locale]/matches": "matches",
  "/[locale]/predictions/[date]": "matches",
  "/[locale]/matches/[id]": "match-details",
  "/[locale]/matches/[id]/[slug]": "match-details",
  [analyticsSlipPaths.storedSlipsRoute]: "slips",
  [analyticsSlipPaths.storedSlipsRoute + analyticsSlipPaths.detailRouteSuffix]: "slip-details",
  [analyticsSlipPaths.storedBuilderRoute]: "slip-builder",
  "/[locale]/performance": "performance",
  "/[locale]/account/reset-password": "password-recovery",
  "/[locale]/subscribe": "subscribe",
  "/[locale]/help": "help",
  "/[locale]/how-it-works": "help",
  "/[locale]/contact": "contact",
  "/[locale]/privacy": "privacy",
  "/[locale]/terms": "terms",
  "/[locale]/download": "downloads",
};

/** Use the live route templates, including the Account view that owns sign-in. */
export function communicationPage(path: string, accountView: string | null): CommunicationPage | null {
  const pathname = path.replace(/\/+$/u, "") || "/";
  if (/^\/s\/[a-f0-9]{32}$/u.test(pathname)) return "slip-details";
  const template = analyticsRoute(canonicalCollectedAnalyticsPath(pathname));
  if (template === "/[locale]/account") {
    if (accountView === "login") return "login";
    if (accountView === "register" || accountView === "verify") return "register";
    if (accountView === "forgot" || accountView === "reset" || accountView === "new-password" || accountView === "reset-code") return "password-recovery";
    return "account";
  }
  return pageTemplates[template] ?? null;
}
