/** Dashboard navigation and successful administrator sign-in start at Overview. */
export const adminLandingPath = "/admin";

/** Fixed destinations shared by the admin page switcher and its no-script fallback. */
export const adminSections = [
  { key: "overview", href: "/admin", label: "Overview" },
  { key: "payments", href: "/admin/payments", label: "Payments", layout: "record" },
  { key: "codes", href: "/admin/codes", label: "Codes", layout: "record" },
  { key: "users", href: "/admin/users", label: "Users", layout: "record" },
  { key: "password-requests", href: "/admin/password-requests", label: "Password Requests", layout: "record" },
  { key: "communications", href: "/admin/communications", label: "Communications", layout: "record" },
  { key: "referrals", href: "/admin/referrals", label: "Referral review", layout: "record" },
  { key: "tipsters", href: "/admin/tipsters", label: "Tipsters", layout: "record" },
  { key: "bookmakers", href: "/admin/bookmakers", label: "Bookmakers", layout: "record" },
  { key: "plans", href: "/admin/plans", label: "Plans", layout: "record" },
  { key: "audit", href: "/admin/audit", label: "Audit", layout: "record" },
  { key: "settings", href: "/admin/settings", label: "Settings", layout: "record" },
  { key: "analytics", href: "/analytics", label: "Analytics" },
] as const;

export type AdminSection = (typeof adminSections)[number]["key"];

/** Nested owner workflows keep their parent section selected in both navigation layouts. */
export function adminSectionForPath(pathname: string): AdminSection | undefined {
  return adminSections.find(({ href }) => pathname === href || href !== adminLandingPath && pathname.startsWith(`${href}/`))?.key;
}

/** The viewport-bound layout serves record workflows and the settings section list. */
export const isRecordAdminSection = (section: AdminSection): boolean => adminSections.some(item => item.key === section && "layout" in item && item.layout === "record");
