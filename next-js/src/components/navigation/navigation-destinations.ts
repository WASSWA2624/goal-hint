import type { ReportingDate } from "../../domain/calendar.ts";
import { deviceFeedEntryHref } from "../../domain/device-feed.ts";
import { adminLandingPath } from "../../domain/admin-navigation.ts";
import { accountSectionHref } from "../../domain/account-navigation.ts";
import { appDownloadsHref } from "../../domain/app-downloads.ts";
import { bestSlipsHref, builderHref, matchesHref, informationHref, informationPages, performanceHref } from "../../domain/navigation.ts";
import { createMessages } from "../../i18n/messages.ts";
import type { NavigationDestination } from "./responsive-navigation";

/** Public and owner headers use the same destinations, labels and browsing-date rules. */
export function navigationDestinations(today: ReportingDate, locale: string, zone?: string | null): readonly NavigationDestination[] {
  const messages = createMessages(locale);
  return [
    { key: "today", href: zone ? deviceFeedEntryHref("today", today, zone, locale) : matchesHref(locale), label: messages.text("navigation.matches"), tab: messages.text("navigation.matches"), icon: "matches", tone: "teal" },
    { key: "best-slips", href: bestSlipsHref(locale), label: messages.text("navigation.bestSlips"), tab: messages.text("navigation.bestSlips"), icon: "slips", tone: "teal" },
    { key: "slips", href: builderHref(locale), label: messages.text("navigation.slips"), tab: messages.text("navigation.slips"), icon: "builder", tone: "teal" },
    { key: "community", label: messages.text("navigation.community"), tab: messages.text("navigation.community"), icon: "community", tone: "blue" },
    { key: "invite-friends", href: accountSectionHref(locale, "referrals"), label: messages.text("referrals.invite"), tab: messages.text("referrals.invite"), icon: "invite", tone: "blue" },
    { key: "performance", href: performanceHref(locale), label: messages.text("navigation.performance"), tab: messages.text("navigation.performance"), icon: "results", tone: "violet" },
    { key: "download", href: appDownloadsHref(locale), label: messages.text("downloads.header"), tab: messages.text("downloads.header"), icon: "download", tone: "blue" },
    ...informationPages.map(page => ({ key: page, href: informationHref(page, locale), label: messages.text(`navigation.${page}`), tab: messages.text(`navigation.${page}`), icon: page, tone: "blue" as const })),
  ];
}

export function dashboardDestination(label: string): NavigationDestination {
  return { key: "dashboard", href: adminLandingPath, label, tab: label, icon: "dashboard", tone: "blue" };
}
