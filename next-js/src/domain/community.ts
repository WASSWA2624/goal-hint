import { audienceSchema, visibleTo, type Audience, type Country } from "./payment-markets.ts";
import { z } from "zod";

const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
export const communityActivityWindowDays = 7;

export const communityReminderRanges = {
  communityStandardReminderHours: { min: 1, max: 168, default: 12 },
  communityWeeklyReminderDays: { min: 1, max: 90, default: 7 },
  communityFrequentVisitDays: { min: 1, max: communityActivityWindowDays, default: 3 },
} as const;
export type CommunityReminderField = keyof typeof communityReminderRanges;
export type CommunityReminderSettings = Readonly<Record<CommunityReminderField, number>>;
export const communityReminderFields = Object.keys(communityReminderRanges) as CommunityReminderField[];
export const defaultCommunityReminders: CommunityReminderSettings = {
  communityStandardReminderHours: communityReminderRanges.communityStandardReminderHours.default,
  communityWeeklyReminderDays: communityReminderRanges.communityWeeklyReminderDays.default,
  communityFrequentVisitDays: communityReminderRanges.communityFrequentVisitDays.default,
};

export function validCommunityReminder(field: CommunityReminderField, value: unknown): value is number {
  const { min, max } = communityReminderRanges[field];
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

export const communityActivityDay = (time: number) => Math.floor(time / dayMs);
export function recentCommunityActivityDays(activity: unknown, today: number): readonly number[] {
  if (!Array.isArray(activity)) return [];
  return [...new Set(activity.filter((day): day is number =>
    Number.isInteger(day) && day <= today && day > today - communityActivityWindowDays))];
}

type CommunityInvitationHistory = {
  communityInvitedAt: Date | null;
  communityPreviousInvitedAt: Date | null;
  communityJoinedAt: Date | null;
  communityActivityDays: unknown;
};

/** Returns the next eligible instant, accounting for historical invitation and membership records. */
export function communityInvitationRetryAt(now: number, history: CommunityInvitationHistory, settings: CommunityReminderSettings): number | null {
  const last = history.communityInvitedAt ?? history.communityJoinedAt;
  if (last === null) return null;
  const today = communityActivityDay(now);
  const activityDays = new Set([...recentCommunityActivityDays(history.communityActivityDays, today), today]);
  if (history.communityJoinedAt || activityDays.size >= settings.communityFrequentVisitDays) {
    return last.getTime() + settings.communityWeeklyReminderDays * dayMs;
  }
  const previous = history.communityPreviousInvitedAt;
  return Math.max(last.getTime() + settings.communityStandardReminderHours * hourMs, previous ? previous.getTime() + dayMs : 0);
}

export const communityDestinations = [
  { type: "whatsapp-group", label: "WhatsApp Group", description: "Join the conversation", action: "Join", placeholder: "https://chat.whatsapp.com/…" },
  { type: "whatsapp-channel", label: "WhatsApp Channel", description: "Follow our updates", action: "Follow", placeholder: "https://www.whatsapp.com/channel/…" },
  { type: "telegram-channel", label: "Telegram", description: "Join us on Telegram", action: "Join", placeholder: "https://t.me/…" },
  { type: "tiktok", label: "TikTok", description: "Follow our videos", action: "Follow", placeholder: "https://www.tiktok.com/@…" },
  { type: "x", label: "X", description: "Follow our posts", action: "Follow", placeholder: "https://x.com/…" },
  { type: "instagram", label: "Instagram", description: "Follow our updates", action: "Follow", placeholder: "https://www.instagram.com/…" },
  { type: "facebook", label: "Facebook", description: "Follow our updates", action: "Follow", placeholder: "https://www.facebook.com/…" },
  { type: "youtube", label: "YouTube", description: "Watch our videos", action: "Watch", placeholder: "https://www.youtube.com/@…" },
] as const;
export type CommunityType = (typeof communityDestinations)[number]["type"];
export type CommunityLink = Readonly<{ type: CommunityType; audience?: Audience | undefined; url: string; enabled: boolean }>;

export const defaultCommunityLinks: readonly CommunityLink[] = Object.freeze(communityDestinations.map(({ type }) =>
  Object.freeze({ type, url: "", enabled: type !== "facebook" && type !== "youtube" })));

/** Newly added destinations remain available; an owner's explicit visibility choices always win. */
export function communityLinksWithDefaults(links: readonly CommunityLink[]): readonly CommunityLink[] {
  const saved = new Map(links.map(link => [link.type, link]));
  return defaultCommunityLinks.map(link => saved.get(link.type) ?? link);
}

const shareParameters: Readonly<Record<CommunityType, readonly string[]>> = {
  "whatsapp-group": ["mode"], "whatsapp-channel": ["mode"], "telegram-channel": [],
  tiktok: ["_t", "_r", "is_from_webapp", "sender_device", "web_id", "lang"],
  facebook: [], youtube: [], x: ["s", "t"], instagram: ["igsh", "igshid", "ig_rid"],
};
const reservedProfiles = new Set(["home", "explore", "search", "share", "intent", "login", "logout", "signup", "accounts", "settings",
  "privacy", "terms", "about", "help", "i", "p", "reel", "reels", "stories", "direct", "developer", "developers"]);

/** Official HTTPS invitation/profile paths, including harmless parameters added by platform share buttons. */
export function validCommunityUrl(type: CommunityType, value: string): boolean {
  if (value.length > 512 || /[\s\\\u0000-\u001f\u007f]/u.test(value)) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash) return false;
    for (const [key, parameter] of url.searchParams) {
      if ((!shareParameters[type].includes(key) && !/^utm_(?:source|medium|campaign|term|content)$/u.test(key)) ||
          parameter.length > 256 || !/^[A-Za-z0-9_.~+ =-]*$/u.test(parameter)) return false;
    }
    if (type === "whatsapp-channel") return ["whatsapp.com", "www.whatsapp.com"].includes(url.hostname) && /^\/channel\/[A-Za-z0-9_-]+\/?$/u.test(url.pathname);
    if (type === "whatsapp-group") return url.hostname === "chat.whatsapp.com" && /^\/[A-Za-z0-9_-]+\/?$/u.test(url.pathname);
    if (type === "telegram-channel") return url.hostname === "t.me" &&
      /^\/(?:[A-Za-z][A-Za-z0-9_]{3,31}|\+[A-Za-z0-9_-]+|joinchat\/[A-Za-z0-9_-]+)\/?$/u.test(url.pathname) &&
      !["share", "proxy", "socks", "login", "setlanguage", "addstickers", "addtheme", "contact"].includes(url.pathname.replace(/^\/|\/$/gu, "").toLowerCase());
    if (type === "tiktok") return ["tiktok.com", "www.tiktok.com"].includes(url.hostname)
      ? /^\/@[A-Za-z0-9_.]{2,24}\/?$/u.test(url.pathname)
      : ["vm.tiktok.com", "vt.tiktok.com"].includes(url.hostname) && /^\/[A-Za-z0-9]+\/?$/u.test(url.pathname);
    const profile = url.pathname.replace(/^\/|\/$/gu, "");
    if (reservedProfiles.has(profile.toLowerCase())) return false;
    if (type === "facebook") return ["facebook.com", "www.facebook.com"].includes(url.hostname) && /^(?:groups\/)?[A-Za-z0-9._-]+$/u.test(profile);
    if (type === "youtube") return ["youtube.com", "www.youtube.com"].includes(url.hostname) && /^(?:@|channel\/)[A-Za-z0-9._-]+$/u.test(profile);
    if (type === "x") return ["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(url.hostname) && /^[A-Za-z0-9_]{1,15}$/u.test(profile);
    return ["instagram.com", "www.instagram.com"].includes(url.hostname) && /^[A-Za-z0-9_.]{1,30}$/u.test(profile);
  } catch { return false; }
}

export const communityLinksSchema = z.array(z.object({
  type: z.enum(["whatsapp-channel", "telegram-channel", "whatsapp-group", "tiktok", "x", "instagram", "facebook", "youtube"]), audience: audienceSchema.optional(), url: z.string().trim().max(512), enabled: z.boolean(),
}).strict().refine(link => link.url === "" || validCommunityUrl(link.type, link.url), "Enter a valid HTTPS link for this platform."))
  .max(communityDestinations.length).refine(links => new Set(links.map(link => link.type)).size === links.length, "Each destination can appear once.");

/** Missing configuration keeps channels visible as coming soon. Invalid saved configuration never becomes public. */
export function publicCommunityLinks(value: unknown, country: Country | null = null): readonly CommunityLink[] {
  const parsed = communityLinksSchema.safeParse(value ?? []);
  return parsed.success ? communityLinksWithDefaults(parsed.data).filter(link => visibleTo(link, country))
    .map(({ type, url, enabled }) => ({ type, url, enabled })) : [];
}

export function communityInvitationLinks(links: readonly CommunityLink[]): readonly CommunityLink[] {
  return links.filter(link => link.enabled && link.url !== "" && (link.type === "whatsapp-group" || link.type === "whatsapp-channel"));
}
