// Stored route tags distinguish visits to the old Builder URL from visits to Slips.
export const analyticsSlipPaths = Object.freeze({
  legacy: "/en/best-slips",
  current: "/en/slips",
  builder: "/en/builder",
  storedSlipsRoute: "/[locale]/best-slips",
  storedBuilderRoute: "/[locale]/slips",
  builderRoute: "/[locale]/builder",
  detailRouteSuffix: "/[date]/[id]",
});
/** Verified replacements for historical page views. The old /en page rendered the Slips archive. */
export const analyticsPathAliases = Object.freeze({
  "/": analyticsSlipPaths.current,
  "/en": analyticsSlipPaths.current,
  "/en/best-slips": analyticsSlipPaths.current,
  "/en/how-it-works": "/en/help",
  "/admin/subscribers": "/admin/users",
  "/admin/password-resets": "/admin/password-requests",
  "/admin-subscriber-designs": "/admin-user-designs",
} satisfies Record<string, string>);
export const analyticsRouteAliases = Object.freeze({
  "/": analyticsSlipPaths.storedSlipsRoute,
  "/[locale]": analyticsSlipPaths.storedBuilderRoute,
  "/[locale]/how-it-works": "/[locale]/help",
  "/admin/subscribers": "/admin/users",
  "/admin/password-resets": "/admin/password-requests",
  "/admin-subscriber-designs": "/admin-user-designs",
  [analyticsSlipPaths.storedSlipsRoute]: analyticsSlipPaths.storedBuilderRoute,
  [analyticsSlipPaths.storedSlipsRoute + analyticsSlipPaths.detailRouteSuffix]:
    analyticsSlipPaths.storedBuilderRoute + analyticsSlipPaths.detailRouteSuffix,
  [analyticsSlipPaths.storedBuilderRoute]: analyticsSlipPaths.builderRoute,
} satisfies Record<string, string>);
const slipDetailPathSuffix = "/[0-9]{4}-[0-9]{2}-[0-9]{2}/[1-9][0-9]{0,10}";
export const legacyAnalyticsSlipDetailPattern = `^${analyticsSlipPaths.legacy}${slipDetailPathSuffix}$`;
const legacySlipDetail = new RegExp(legacyAnalyticsSlipDetailPattern, "u");
const currentSlipDetail = new RegExp(`^${analyticsSlipPaths.current}${slipDetailPathSuffix}$`, "u");

export function canonicalAnalyticsPath(pathname: string): string {
  const { legacy, current } = analyticsSlipPaths;
  if (Object.hasOwn(analyticsPathAliases, pathname)) return analyticsPathAliases[pathname as keyof typeof analyticsPathAliases];
  return legacySlipDetail.test(pathname) ? current + pathname.slice(legacy.length) : pathname;
}

export function canonicalCollectedAnalyticsPath(pathname: string): string {
  // The locale landing now shares the canonical Slips destination with the site root.
  return pathname === "/en" ? analyticsPathAliases["/"] : canonicalAnalyticsPath(pathname);
}

export function legacyAnalyticsSlipDetailPath(pathname: string): string | null {
  const { legacy, current } = analyticsSlipPaths;
  return currentSlipDetail.test(pathname) ? legacy + pathname.slice(current.length) : null;
}

export function canonicalAnalyticsFilterValue(key: string, value: string): string {
  return key === "page" || key === "entry" ? canonicalAnalyticsPath(value) : value;
}

/** Collapse concrete URLs into page templates so every match page counts as one content group. */
export function analyticsRoute(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0) return "/";
  const route = segments.map((segment, index) => {
    const previous = segments[index - 1];
    if (index === 0 && /^[a-z]{2}$/i.test(segment)) return "[locale]";
    if (previous === "matches") return "[id]";
    if (segments[index - 2] === "matches") return "[slug]";
    if (/^\d{4}-\d{2}-\d{2}$/.test(segment)) return "[date]";
    if (/^\d+$/.test(segment) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)) return "[id]";
    return segment.length > 40 ? "[value]" : segment.toLowerCase();
  });
  const template = `/${route.join("/")}`.slice(0, 128);
  const { builderRoute, storedBuilderRoute, storedSlipsRoute, detailRouteSuffix } = analyticsSlipPaths;
  if (template === builderRoute) return storedBuilderRoute;
  if (template === storedBuilderRoute) return storedSlipsRoute;
  if (template === storedBuilderRoute + detailRouteSuffix) return storedSlipsRoute + detailRouteSuffix;
  return template;
}

const routeLabels: Readonly<Record<string, string>> = Object.freeze({
  "/[locale]/matches": "Matches",
  "/[locale]/predictions/[date]": "Predictions by date",
  "/[locale]/matches/[id]/[slug]": "Match analysis",
  "/[locale]/slips": "Slips",
  "/[locale]/slips/[date]/[id]": "Slip details",
  "/[locale]/builder": "Builder",
  "/[locale]/account": "Account",
  "/[locale]/subscribe": "Get access",
  "/[locale]/help": "Help",
  "/[locale]/privacy": "Privacy",
  "/[locale]/terms": "Terms",
  "/[locale]/contact": "Contact",
});

export function analyticsRouteLabel(route: string): string {
  return routeLabels[route] ?? route;
}

/** Conversions are counted once per visit and goal. */
