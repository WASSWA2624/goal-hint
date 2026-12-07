import { authLabels } from "../i18n/messages/auth.ts";
import { z } from "zod";
import { validTimeZone } from "./device-calendar.ts";
import { communicationPriorities, communicationPriorityRank, type CommunicationPriority } from "./communication-priority.ts";

export { communicationPriorities, communicationPriorityRank, type CommunicationPriority } from "./communication-priority.ts";

export const communicationTypes = ["announcement", "meeting", "training", "maintenance", "urgent", "advertisement"] as const;
export type CommunicationType = typeof communicationTypes[number];
export const communicationTypeLabels: Record<CommunicationType, string> = {
  announcement: "Announcement", meeting: "Meeting", training: "Training", maintenance: "Maintenance",
  urgent: "Urgent alert", advertisement: "Advertisement",
};

export const communicationPriorityLabels: Record<CommunicationPriority, string> = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };

export const communicationAudiences = ["everyone", "guest", "registered", "without-paid-access", "active-subscriber", "expired-subscriber"] as const;
export type CommunicationAudience = typeof communicationAudiences[number];
export const communicationAudienceLabels: Record<CommunicationAudience, string> = {
  everyone: "Everyone", guest: "Unregistered visitors", registered: "Registered users", "without-paid-access": "Without active paid access",
  "active-subscriber": "Active subscribers", "expired-subscriber": "Expired subscribers",
};

export const communicationPages = ["login", "register", "password-recovery", "matches", "match-details", "slips", "slip-details",
  "slip-builder", "performance", "account", "subscribe", "help", "contact", "privacy", "terms", "downloads"] as const;
export type CommunicationPage = typeof communicationPages[number];
export const communicationPageLabels: Record<CommunicationPage, string> = {
  login: authLabels.signIn, register: authLabels.signUp, "password-recovery": "Password recovery", matches: "Matches", "match-details": "Match details",
  slips: "Slips", "slip-details": "Slip details", "slip-builder": "Slip Builder", performance: "Performance", account: "Account",
  subscribe: "Get access", help: "Help", contact: "Contact", privacy: "Privacy", terms: "Terms", downloads: "Downloads",
};

export const communicationStatuses = ["draft", "scheduled", "published", "expired", "suspended", "cancelled", "archived"] as const;
export type CommunicationStatus = typeof communicationStatuses[number];
export const communicationStatusLabels: Record<CommunicationStatus, string> = {
  draft: "Draft", scheduled: "Scheduled", published: "Published", expired: "Expired",
  suspended: "Suspended", cancelled: "Cancelled", archived: "Archived",
};
export const communicationSorts = ["updated", "schedule", "priority"] as const;
export type CommunicationSort = typeof communicationSorts[number];
export type CommunicationRowAction = "edit" | "duplicate" | "suspend" | "resume" | "cancel" | "archive" | "delete";
const actions: Record<CommunicationStatus, readonly CommunicationRowAction[]> = {
  draft: ["edit", "duplicate", "archive", "delete"],
  scheduled: ["edit", "duplicate", "suspend", "cancel", "archive"],
  published: ["edit", "duplicate", "suspend", "cancel", "archive"],
  suspended: ["edit", "duplicate", "resume", "cancel", "archive"],
  expired: ["duplicate", "archive"],
  cancelled: ["duplicate", "archive"],
  archived: ["duplicate", "delete"],
};
export const communicationActions = (status: CommunicationStatus) => actions[status];

export const communicationLimits = Object.freeze({
  guestClaimLeaseMs: 12_000,
  eventReceiptMs: 7 * 24 * 60 * 60_000,
  bodyCharacters: 8_000,
  bodyBytes: 65_536,
});

/** Absolute HTTPS only. Strict credentials and separator validation also matches native webview handling. */
export function safeCommunicationUrl(value: string): boolean {
  if (value.length > 2048 || !/^https:\/\/[^/?#]/iu.test(value) || /[\s\\\p{Cc}\p{Cf}]/u.test(value)) return false;
  try {
    const url = new URL(value);
    const authority = value.slice(8).split(/[/?#]/u, 1)[0] ?? "";
    return url.protocol === "https:" && Boolean(url.hostname) && !authority.includes("@") && !authority.endsWith(":")
      && !url.username && !url.password && url.port !== "0";
  } catch { return false; }
}

const assetPath = /^\/api\/admin\/communications\/image\?id=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/u;
export const communicationImageId = (value: string) => assetPath.exec(value)?.[1] ?? null;

const safeUrl = z.string().refine(safeCommunicationUrl, "Enter a valid HTTPS link without credentials.");
export const richTextRunSchema = z.strictObject({
  text: z.string().min(1).max(4000),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  href: safeUrl.optional(),
});
export type RichTextRun = z.infer<typeof richTextRunSchema>;

const richTextAlignments = ["left", "center", "right", "justify"] as const;
export type RichTextAlignment = typeof richTextAlignments[number];

export const richTextBlockSchema = z.strictObject({
  kind: z.enum(["paragraph", "h2", "h3", "bullets", "numbers"]),
  align: z.enum(richTextAlignments),
  lines: z.array(z.array(richTextRunSchema).max(40)).min(1).max(30),
}).refine(block => block.kind === "bullets" || block.kind === "numbers" || block.lines.length === 1,
  "Headings and paragraphs must contain one line.");
export type RichTextBlock = z.infer<typeof richTextBlockSchema>;

const bodySchema = z.array(richTextBlockSchema).max(60).refine(
  blocks => blocks.reduce((characters, block) => characters + block.lines.flat().reduce((sum, run) => sum + run.text.length, 0), 0)
    <= communicationLimits.bodyCharacters, "Body must be at most 8,000 characters.");

export const communicationContentSchema = z.strictObject({
  title: z.string().trim().max(160),
  body: bodySchema,
  action: z.strictObject({ label: z.string().trim().min(1).max(52), url: safeUrl }).nullable(),
  image: z.strictObject({ url: z.string().refine(value => Boolean(communicationImageId(value)), "Upload an image for this advertisement."), alt: z.string().trim().min(1).max(160) }).nullable(),
});
export type CommunicationContent = z.infer<typeof communicationContentSchema>;

const filterMode = z.enum(["all", "include", "exclude"]);
const countryCode = z.string().regex(/^[A-Z]{2}$/u);
const uniqueValues = <T>(values: readonly T[]) => new Set(values).size === values.length;
export const communicationTargetingSchema = z.strictObject({
  audiences: z.array(z.enum(communicationAudiences)).min(1).max(communicationAudiences.length).refine(uniqueValues),
  countries: z.strictObject({
    mode: filterMode, values: z.array(countryCode).max(260).refine(uniqueValues),
    unknown: z.enum(["default", "include", "exclude"]),
  }).refine(filter => filter.mode === "all" || filter.values.length > 0, "Choose at least one country."),
  pages: z.strictObject({
    mode: filterMode, values: z.array(z.enum(communicationPages)).max(communicationPages.length).refine(uniqueValues),
  }).refine(filter => filter.mode === "all" || filter.values.length > 0, "Choose at least one page."),
});
export type CommunicationTargeting = z.infer<typeof communicationTargetingSchema>;

const instant = z.iso.datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value)))
  .transform(value => new Date(value).toISOString());
const weekDays = z.array(z.number().int().min(0).max(6)).min(1).max(7).refine(uniqueValues);
const minute = z.number().int().min(0).max(1439);

export const communicationScheduleSchema = z.strictObject({
  timeZone: z.string().max(100).refine(value => /^[A-Za-z]/u.test(value) && validTimeZone(value), "Choose an IANA time zone."),
  publishAt: instant.nullable(),
  expiresAt: instant.nullable(),
  eventStartAt: instant.nullable(),
  eventEndAt: instant.nullable(),
  onPublication: z.boolean(),
  offsetsMinutes: z.array(z.number().int().min(-525600).max(525600)).max(40).refine(uniqueValues),
  reminderTimes: z.array(instant).max(40).refine(uniqueValues),
  windowMinutes: z.number().int().min(1).max(525600).nullable(),
  recurrence: z.strictObject({ weekdays: weekDays, startMinute: minute, endMinute: minute }).nullable(),
}).superRefine((schedule, context) => {
  const { publishAt, expiresAt, eventStartAt, eventEndAt } = schedule;
  if (publishAt && expiresAt && publishAt >= expiresAt) {
    context.addIssue({ code: "custom", path: ["expiresAt"], message: "Expiry must follow publication." });
  }
  if (eventEndAt && (!eventStartAt || eventEndAt <= eventStartAt)) {
    context.addIssue({ code: "custom", path: ["eventEndAt"], message: "Event end must follow its start." });
  }
});
export type CommunicationSchedule = z.infer<typeof communicationScheduleSchema>;

export const communicationFrequencySchema = z.strictObject({
  once: z.boolean(),
  acknowledge: z.boolean(),
  maxImpressions: z.number().int().min(1).max(1000).nullable(),
  minIntervalMinutes: z.number().int().min(1).max(525600).nullable(),
});
export type CommunicationFrequency = z.infer<typeof communicationFrequencySchema>;

export const communicationConfigSchema = z.strictObject({
  type: z.enum(communicationTypes),
  content: communicationContentSchema,
  targeting: communicationTargetingSchema,
  schedule: communicationScheduleSchema,
  priority: z.enum(communicationPriorities),
  frequency: communicationFrequencySchema,
}).superRefine((config, context) => {
  if (config.type !== "advertisement" && config.content.image) {
    context.addIssue({ code: "custom", path: ["content", "image"], message: "Only advertisements can include an image." });
  }
  if (config.type === "advertisement" && config.frequency.maxImpressions === null) {
    context.addIssue({ code: "custom", path: ["frequency", "maxImpressions"], message: "Choose a campaign impression limit." });
  }
});
export type CommunicationConfig = z.infer<typeof communicationConfigSchema>;
export type CommunicationCandidate = Readonly<{
  id: string; slot: string; priority: CommunicationPriority; deadline: number; expiresAt: number; visibleUntil: number | null;
  type: CommunicationType;
  content: CommunicationContent; acknowledge: boolean; frequency: CommunicationFrequency;
}>;
export type CommunicationItem = Readonly<{
  id: string; status: CommunicationStatus; config: CommunicationConfig; version: number; createdAt: string; updatedAt: string;
}>;
export type CommunicationListItem = Omit<CommunicationItem, "config"> & Readonly<{
  title: string; type: CommunicationType; priority: CommunicationPriority; publishAt: string | null; expiresAt: string | null; timeZone: string;
}>;
export type CommunicationPreset = Readonly<{ id: string; name: string; config: CommunicationConfig }>;
export type CommunicationStats = Readonly<{
  impressions: number; identifiedReach: number; guestImpressions: number; dismissals: number;
  acknowledgments: number; clicks: number; clickThroughRate: number;
}>;
export type CommunicationConflict = Readonly<{
  id: string; title: string; type: CommunicationType; startsAt: string; endsAt: string | null;
  priority: CommunicationPriority; precedence: "current" | "existing"; targeting: CommunicationTargeting;
}>;

export const communicationSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  gapSeconds: z.number().int().min(1).max(3600),
  registeredAdIntervalHours: z.number().int().min(1).max(720),
  guestAdLimitPerVisit: z.number().int().min(1).max(20),
});
export type CommunicationSettings = z.infer<typeof communicationSettingsSchema>;
export const defaultCommunicationSettings: CommunicationSettings = Object.freeze({ enabled: true, gapSeconds: 60, registeredAdIntervalHours: 24, guestAdLimitPerVisit: 1 });

const defaultPriorities: Record<CommunicationType, CommunicationPriority> = {
  announcement: "normal", meeting: "high", training: "high", maintenance: "high", urgent: "urgent", advertisement: "low",
};

export const isCommunicationEvent = (type: CommunicationType) => type === "meeting" || type === "training" || type === "maintenance";

export function communicationDefaults(type: CommunicationType = "announcement"): CommunicationConfig {
  return {
    type, priority: defaultPriorities[type], content: { title: "", body: [], action: null, image: null },
    targeting: { audiences: ["everyone"], countries: { mode: "all", values: [], unknown: "default" }, pages: { mode: "all", values: [] } },
    schedule: {
      timeZone: "Africa/Kampala", publishAt: null, expiresAt: null, eventStartAt: null, eventEndAt: null,
      onPublication: true, offsetsMinutes: type === "maintenance" ? [-30] : isCommunicationEvent(type) ? [-1440, -60, -10, 0] : [],
      reminderTimes: [], windowMinutes: null, recurrence: null,
    },
    frequency: { once: !isCommunicationEvent(type) && type !== "advertisement", acknowledge: false,
      maxImpressions: type === "advertisement" ? 7 : null, minIntervalMinutes: null },
  };
}

export type CommunicationTarget = Readonly<{ categories: readonly CommunicationAudience[]; country: string | null; page: CommunicationPage | null }>;

function matchesFilter<T>(filter: Readonly<{ mode: "all" | "include" | "exclude"; values: readonly T[] }>, value: T | null): boolean {
  return filter.mode === "all" || (value !== null && filter.values.includes(value)) === (filter.mode === "include");
}

export function communicationCountryMatches(filter: CommunicationTargeting["countries"], country: string | null): boolean {
  if (country !== null || filter.unknown === "default") return matchesFilter(filter, country);
  return filter.unknown === "include";
}

export function communicationTargetMatches(targeting: CommunicationTargeting, target: CommunicationTarget): boolean {
  return (targeting.audiences.includes("everyone") || target.categories.some(category => targeting.audiences.includes(category)))
    && communicationCountryMatches(targeting.countries, target.country)
    && matchesFilter(targeting.pages, target.page);
}

const possibleAudiences: readonly (readonly CommunicationAudience[])[] = [
  ["guest"], ["registered", "active-subscriber"], ["registered", "without-paid-access"],
  ["registered", "without-paid-access", "expired-subscriber"],
];

export function communicationTargetsOverlap(a: CommunicationTargeting, b: CommunicationTargeting): boolean {
  if (!possibleAudiences.some(categories => [a, b].every(target => target.audiences.includes("everyone")
    || categories.some(category => target.audiences.includes(category))))) return false;
  if (![...communicationPages, null].some(page => matchesFilter(a.pages, page) && matchesFilter(b.pages, page))) return false;
  const countries = new Set<string | null>([...a.countries.values, ...b.countries.values, null, "__other"]);
  return [...countries].some(country => communicationCountryMatches(a.countries, country) && communicationCountryMatches(b.countries, country));
}

/** Currently valid display order. Stable UUID order is independent of storage and browser sort locale. */
export function communicationPrecedence(a: Pick<CommunicationCandidate, "priority" | "deadline" | "id">,
  b: Pick<CommunicationCandidate, "priority" | "deadline" | "id">): number {
  return communicationPriorityRank[a.priority] - communicationPriorityRank[b.priority]
    || a.deadline - b.deadline || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
}
