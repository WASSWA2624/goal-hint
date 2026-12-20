import { authCopy } from "../i18n/messages/auth.ts";
import { communityLinksSchema, communityReminderRanges, defaultCommunityLinks, defaultCommunityReminders, validCommunityReminder, type CommunityLink, type CommunityReminderSettings } from "./community.ts";
import { normalizePhone, outsideUgandaHint, phoneHint } from "./phone.ts";
import { validMobilePhone, validUgandanMobilePhone } from "./phone-mobile.ts";
import { countries, defaultPaymentRoutes, paymentRoutesSchema, type Country } from "./payment-markets.ts";
import { hasPublicPhoneSupport, supportContactsOf, type SupportContact } from "./support-contacts.ts";
import { flutterwaveCustomerEmail, type FlutterwaveMode } from "./flutterwave-checkout.ts";
import { parseSupportContacts as parseContacts } from "./support-contacts-input.ts";
import { defaultMessageTemplates, parseMessageTemplates, type MessageTemplateSettings } from "./message-templates.ts";
import { parseContactPageEmail } from "./contact-page-email.ts";
import { contactNotice } from "./contact-notice.ts";

export const parseSupportContacts = (input: unknown) => parseContacts(input, validMobilePhone);

/**
 * Paid-access settings the owner edits on /admin/settings (prompts/monetization.md 5.7). They live in one row, id = 1, of
 * SubscriptionSettings; a missing row means these defaults, so paid access ships `off`. These rules are pure and shared by
 * the dashboard form and the server; the migration's CHECK constraints repeat them.
 */
export const paywallModes = Object.freeze(["off", "on"] as const);
/** Off opens protected features to signed-in members. On requires current access. */
export type PaywallMode = (typeof paywallModes)[number];
export function effectivePaywallMode<Mode extends string | null | undefined>(mode: Mode, override?: boolean): Mode | "on" {
  return override === true ? "on" : mode;
}
/** What the Copy number button copies; numbers are always shown as `256 772 123 456`. */
export const copyFormats = Object.freeze(["international", "local"] as const);
export const retiredManualPaymentSettings = Object.freeze([
  "mtnEnabled", "mtnNumber", "mtnName", "mtnMenuShortcut", "airtelEnabled", "airtelNumber", "airtelName", "airtelMenuShortcut",
  "copyFormat", "paymentNote", "reviewTime", "paymentAlertsEnabled", "paymentAlertRepeats",
] as const);
export type CopyFormat = (typeof copyFormats)[number];

export const settingsRules = Object.freeze({
  nameMaxLength: 64,
  shortcutMaxLength: 60,
  paymentNoteMaxLength: 300,
  reviewTimeMaxLength: 60,
  /** Zero disables the new-account trial offer. */
  trialDays: Object.freeze({ min: 0, max: 366, default: 2 }),
  screenshotRetentionDays: Object.freeze({ min: 7, max: 365, default: 90 }),
});

/** Digits, `*` and `#`, with `{amount}` where the price goes: the menu string the owner tested on their own phone. */
export const menuShortcutPattern = /^(?:[0-9*#]|\{amount\})+$/u;

/** Timestamps are ISO strings, so the same value serves the server, the API and the dashboard form. */
export type SubscriptionSettings = Readonly<{
  paywallMode: PaywallMode;
  mtnEnabled: boolean;
  mtnNumber: string | null;
  mtnName: string | null;
  mtnMenuShortcut: string | null;
  airtelEnabled: boolean;
  airtelNumber: string | null;
  airtelName: string | null;
  airtelMenuShortcut: string | null;
  copyFormat: CopyFormat;
  contactPhone: string | null;
  whatsappPhone: string | null;
  contactPageEmail: string | null;
  contactPageEmailVisible: boolean;
  /** Null keeps the legacy/configured support numbers until the owner saves a contact list. */
  paymentRoutes: readonly string[];
  supportContacts: readonly SupportContact[] | null;
  messageTemplates: MessageTemplateSettings;
  communityVisible: boolean;
  communityLinks: readonly CommunityLink[];
  paymentAlertsEnabled: boolean;
  paymentAlertRepeats: number;
  paymentNote: string | null;
  reviewTime: string | null;
  trialDays: number;
  screenshotRetentionDays: number;
  paymentNumbersChangedAt: string | null;
  lastMembersPurgeAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}> & CommunityReminderSettings;

export function effectiveSubscriptionSettings(settings: SubscriptionSettings, override?: boolean): SubscriptionSettings;
export function effectiveSubscriptionSettings(settings: SubscriptionSettings | null | undefined, override?: boolean): SubscriptionSettings | null | undefined;
export function effectiveSubscriptionSettings(settings: SubscriptionSettings | null | undefined, override?: boolean): SubscriptionSettings | null | undefined {
  if (!settings) return settings;
  const paywallMode = effectivePaywallMode(settings.paywallMode, override);
  return paywallMode === settings.paywallMode ? settings : { ...settings, paywallMode };
}

/** A missing row defaults to free member access with a two-day trial configured for Paid Access On. */
export const defaultSubscriptionSettings: SubscriptionSettings = Object.freeze({
  paywallMode: "off",
  mtnEnabled: false, mtnNumber: null, mtnName: null, mtnMenuShortcut: null,
  airtelEnabled: false, airtelNumber: null, airtelName: null, airtelMenuShortcut: null,
  copyFormat: "international",
  contactPhone: null, whatsappPhone: null,
  contactPageEmail: contactNotice.email, contactPageEmailVisible: true,
  paymentRoutes: defaultPaymentRoutes, supportContacts: null, messageTemplates: defaultMessageTemplates,
  communityVisible: true, communityLinks: defaultCommunityLinks, ...defaultCommunityReminders, paymentAlertsEnabled: false, paymentAlertRepeats: 1,
  paymentNote: null, reviewTime: null,
  trialDays: settingsRules.trialDays.default,
  screenshotRetentionDays: settingsRules.screenshotRetentionDays.default,
  paymentNumbersChangedAt: null, lastMembersPurgeAt: null, updatedAt: null, updatedBy: null,
});

/** The fields the Settings form saves; the mode has its own two-tap control. */
const subscriptionSettingFields = Object.freeze(["mtnEnabled", "mtnNumber", "mtnName", "mtnMenuShortcut", "airtelEnabled", "airtelNumber", "airtelName",
  "airtelMenuShortcut", "copyFormat", "contactPhone", "whatsappPhone", "paymentNote", "reviewTime", "trialDays",
  "screenshotRetentionDays", "paymentRoutes", "supportContacts", "messageTemplates", "communityVisible", "communityLinks", "communityStandardReminderHours", "communityWeeklyReminderDays", "communityFrequentVisitDays", "paymentAlertsEnabled", "paymentAlertRepeats", "contactPageEmail", "contactPageEmailVisible"] as const);
export const editableSettingFields = Object.freeze([...subscriptionSettingFields, "businessReceiptEmail"] as const);
export type EditableSettingField = (typeof editableSettingFields)[number];
type SubscriptionSettingField = (typeof subscriptionSettingFields)[number];
export type SettingsChanges = Partial<Pick<SubscriptionSettings, SubscriptionSettingField>>;

/**
 * The numbers and names that Safety tips tell users to trust. Changing any of them needs the owner password again
 * and is audited with the old and new values.
 */
export const identitySettingFields = Object.freeze(["mtnNumber", "mtnName", "mtnMenuShortcut", "airtelNumber", "airtelName",
  "airtelMenuShortcut", "contactPhone", "whatsappPhone"] as const);
export const protectedSettingFields = Object.freeze([...identitySettingFields, "mtnEnabled", "airtelEnabled", "paymentRoutes", "supportContacts", "messageTemplates", "communityVisible", "communityLinks", "communityStandardReminderHours", "communityWeeklyReminderDays", "communityFrequentVisitDays", "paymentAlertsEnabled", "contactPageEmail", "contactPageEmailVisible", "businessReceiptEmail"] as const);
export type ProtectedSettingField = (typeof protectedSettingFields)[number];
export const isProtectedSettingField = <Field extends string>(field: Field): field is Field & ProtectedSettingField =>
  (protectedSettingFields as readonly string[]).includes(field);

export const settingLabels: Readonly<Record<EditableSettingField, string>> = Object.freeze({
  mtnEnabled: "MTN MoMo payments",
  mtnNumber: "MTN MoMo receiving number",
  mtnName: "MTN MoMo registered account name",
  mtnMenuShortcut: "MTN menu shortcut",
  airtelEnabled: "Airtel Money payments",
  airtelNumber: "Airtel Money receiving number",
  airtelName: "Airtel Money registered account name",
  airtelMenuShortcut: "Airtel menu shortcut",
  businessReceiptEmail: "Business receipt email",
  copyFormat: "Copy number format",
  contactPhone: "Contact phone (calls)",
  whatsappPhone: "WhatsApp number",
  contactPageEmail: "Contact page email",
  contactPageEmailVisible: "Show email on contact page",
  paymentRoutes: "Payment methods",
  supportContacts: "Support contacts",
  messageTemplates: "Message templates",
  communityVisible: "Show Community to the public",
  communityLinks: "Community links",
  communityStandardReminderHours: "Standard interval (hours)",
  communityWeeklyReminderDays: "Frequent or joined interval (days)",
  communityFrequentVisitDays: "Days active to count as frequent",
  paymentAlertsEnabled: "Payment alerts",
  paymentAlertRepeats: "Foreground sound repeats",
  paymentNote: "Extra payment note",
  reviewTime: "Typical review time",
  trialDays: authCopy.trialRegistrationDays,
  screenshotRetentionDays: "Keep screenshots after approval (days)",
});

const phoneFields = new Set<EditableSettingField>(["mtnNumber", "airtelNumber", "contactPhone", "whatsappPhone"]);
const nameFields = new Set<EditableSettingField>(["mtnName", "airtelName"]);
const shortcutFields = new Set<EditableSettingField>(["mtnMenuShortcut", "airtelMenuShortcut"]);
/** Each payment number and the menu shortcut that dials it; a new number makes the tested shortcut stale. */
export const shortcutOfNumber = Object.freeze({ mtnNumber: "mtnMenuShortcut", airtelNumber: "airtelMenuShortcut" } as const);
export type ShortcutField = (typeof shortcutOfNumber)[keyof typeof shortcutOfNumber];
const ranges = {
  trialDays: settingsRules.trialDays,
  screenshotRetentionDays: settingsRules.screenshotRetentionDays,
} as const;
// Control characters other than the note's line breaks never belong in owner copy shown on the Get access page.
const controlCharacters = /[\u0000-\u0009\u000b-\u001f\u007f]/u;

type FieldErrors = Partial<Record<EditableSettingField | "changes", string>>;
export type ParsedChanges = Readonly<{ ok: true; changes: SettingsChanges; businessReceiptEmail?: string }> | Readonly<{ ok: false; errors: FieldErrors }>;

/** Optional text: trimmed, empty means none; too long or carrying control characters is refused. */
function text(value: unknown, maximum: number, multiline = false): { value: string | null } | { error: string } {
  if (value === null) return { value: null };
  if (typeof value !== "string") return { error: "Enter text." };
  const trimmed = (multiline ? value.replace(/\r\n?/gu, "\n") : value).trim();
  if (trimmed === "") return { value: null };
  if (controlCharacters.test(trimmed) || (!multiline && trimmed.includes("\n"))) return { error: "Remove special characters." };
  if (trimmed.length > maximum) return { error: `Use at most ${maximum} characters.` };
  return { value: trimmed };
}

export type ManualPaymentSettings = Pick<SubscriptionSettings, "mtnEnabled" | "mtnNumber" | "mtnName" | "airtelEnabled" | "airtelNumber" | "airtelName">;

export function manualPaymentProvider(settings: ManualPaymentSettings, network: "mtn" | "airtel"):
  { number: string; name: string; reason: null } | { number: null; name: null; reason: string } {
  if (!settings[`${network}Enabled`]) return { number: null, name: null, reason: "This payment method is disabled." };
  const number = validUgandanMobilePhone(settings[`${network}Number`]);
  const name = text(settings[`${network}Name`], settingsRules.nameMaxLength);
  if (!number) return { number: null, name: null, reason: "Set a valid Ugandan receiving number." };
  if (!("value" in name) || !name.value) return { number: null, name: null, reason: "Set the registered account name." };
  return { number, name: name.value, reason: null };
}

export function hasManualPaymentProvider(settings: ManualPaymentSettings | null | undefined): boolean {
  return !!settings && (manualPaymentProvider(settings, "mtn").reason === null || manualPaymentProvider(settings, "airtel").reason === null);
}

export function validBusinessReceiptEmail(input: unknown): string | null {
  const parsed = parseContactPageEmail(input);
  return parsed.ok && flutterwaveCustomerEmail.safeParse(parsed.email).success ? parsed.email : null;
}

/**
 * Validate the fields a save sends. Phones become canonical digits (an empty field clears the number), shortcuts lose
 * their spaces, text is trimmed, and whole numbers must sit inside the owner's ranges. Unknown fields are refused.
 */
export function parseSettingsChanges(input: unknown): ParsedChanges {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return { ok: false, errors: { changes: "Send the changed settings." } };
  const errors: FieldErrors = {};
  const changes: Record<string, unknown> = {};
  let businessReceiptEmail: string | undefined;
  for (const [field, value] of Object.entries(input)) {
    if (!(editableSettingFields as readonly string[]).includes(field)) { errors.changes = `Unknown setting: ${field.slice(0, 40)}.`; continue; }
    const key = field as EditableSettingField;
    if (key === "businessReceiptEmail") {
      const email = validBusinessReceiptEmail(value);
      if (email) businessReceiptEmail = email;
      else errors[key] = "Enter a valid business receipt email address.";
    } else if (key === "contactPageEmail") {
      const parsed = parseContactPageEmail(value);
      if (parsed.ok) changes[key] = parsed.email;
      else errors[key] = parsed.error;
    } else if (key === "contactPageEmailVisible") {
      if (typeof value === "boolean") changes[key] = value;
      else errors[key] = "Choose whether to show email on the contact page.";
    } else if (key === "paymentRoutes") {
      const parsed = paymentRoutesSchema.safeParse(value);
      if (parsed.success) changes[key] = parsed.data;
      else errors[key] = "Choose supported payment methods for each country.";
    } else if (key === "communityLinks") {
      const parsed = communityLinksSchema.safeParse(value);
      if (parsed.success) changes[key] = parsed.data;
      else errors[key] = "Use a valid HTTPS link for each platform, or leave it blank.";
    } else if (key === "communityVisible") {
      if (typeof value === "boolean") changes[key] = value;
      else errors[key] = "Choose whether Community is visible to everyone.";
    } else if (key === "communityStandardReminderHours" || key === "communityWeeklyReminderDays" || key === "communityFrequentVisitDays") {
      const { min, max } = communityReminderRanges[key];
      if (validCommunityReminder(key, value)) changes[key] = value;
      else errors[key] = `Enter a whole number from ${min} to ${max}.`;
    } else if (key === "paymentAlertsEnabled" || key === "mtnEnabled" || key === "airtelEnabled") {
      if (typeof value === "boolean") changes[key] = value;
      else errors[key] = key === "paymentAlertsEnabled" ? "Choose whether to enable payment alerts." : "Choose whether to enable this payment method.";
    } else if (key === "paymentAlertRepeats") {
      if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 3) changes[key] = value;
      else errors[key] = "Choose 1–3 foreground sound repeats.";
    } else if (key === "supportContacts") {
      const parsed = parseSupportContacts(value);
      if (parsed.ok) changes[key] = parsed.contacts;
      else errors[key] = parsed.error;
    } else if (key === "messageTemplates") {
      const parsed = parseMessageTemplates(value);
      if (parsed.ok) changes[key] = parsed.settings;
      else errors[key] = parsed.error;
    } else if (phoneFields.has(key)) {
      if (value === null || value === "") { changes[key] = null; continue; }
      const receiving = key === "mtnNumber" || key === "airtelNumber";
      const phone = receiving ? validUgandanMobilePhone(value) : validMobilePhone(value);
      if (phone === null) errors[key] = receiving ? "Enter a valid Ugandan mobile number, for example 256 772 123 456."
        : phoneHint(value) === "outside-uganda" ? `${outsideUgandaHint}.`
          : normalizePhone(value) ? "Enter a mobile number that is valid for its country." : "Enter a full number, for example 256 772 123 456.";
      else changes[key] = phone;
    } else if (shortcutFields.has(key)) {
      if (value !== null && typeof value !== "string") { errors[key] = "Enter the menu shortcut."; continue; }
      const shortcut = value === null ? "" : value.replace(/\s+/gu, "");
      if (shortcut === "") changes[key] = null;
      else if (shortcut.length > settingsRules.shortcutMaxLength) errors[key] = `Use at most ${settingsRules.shortcutMaxLength} characters.`;
      else if (!menuShortcutPattern.test(shortcut)) errors[key] = "Use digits, * and #, with {amount} where the price goes.";
      else changes[key] = shortcut;
    } else if (key === "copyFormat") {
      if ((copyFormats as readonly unknown[]).includes(value)) changes[key] = value;
      else errors[key] = "Choose international or local.";
    } else if (key === "trialDays" || key === "screenshotRetentionDays") {
      const { min, max } = ranges[key];
      if (typeof value === "number" && Number.isInteger(value) && value >= min && value <= max) changes[key] = value;
      else errors[key] = `Enter a whole number from ${min} to ${max}.`;
    } else {
      const maximum = nameFields.has(key) ? settingsRules.nameMaxLength
        : key === "paymentNote" ? settingsRules.paymentNoteMaxLength : settingsRules.reviewTimeMaxLength;
      const parsed = text(value, maximum, key === "paymentNote");
      if ("error" in parsed) errors[key] = parsed.error;
      else changes[key] = parsed.value;
    }
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, changes: changes as SettingsChanges,
    ...(businessReceiptEmail ? { businessReceiptEmail } : {}) };
}

export type SettingsChange = Readonly<{
  next: SubscriptionSettings;
  /** Every field whose stored value changes, including a shortcut cleared by its number. */
  changed: readonly SubscriptionSettingField[];
  protectedChanged: readonly ProtectedSettingField[];
  /** Shortcuts dropped because their payment number changed and no new shortcut came with it. */
  cleared: readonly ShortcutField[];
  paymentNumbersChanged: boolean;
}>;

/**
 * Merge validated changes into the current settings. A changed payment number clears its menu shortcut, which the owner
 * tested against the old number, unless the same save sets a new shortcut. A shortcut without its number is refused.
 */
export function applySettingsChanges(current: SubscriptionSettings, changes: SettingsChanges):
  Readonly<{ ok: true; change: SettingsChange }> | Readonly<{ ok: false; errors: FieldErrors }> {
  const next: { -readonly [Key in keyof SubscriptionSettings]: SubscriptionSettings[Key] } = { ...current, ...changes };
  const cleared: ShortcutField[] = [];
  const errors: FieldErrors = {};
  for (const [number, shortcut] of Object.entries(shortcutOfNumber) as [keyof typeof shortcutOfNumber, ShortcutField][]) {
    const newShortcut = changes[shortcut] !== undefined && changes[shortcut] !== current[shortcut];
    if (next[number] !== current[number] && !newShortcut && current[shortcut] !== null) {
      next[shortcut] = null;
      cleared.push(shortcut);
    }
    if (next[shortcut] !== null && next[number] === null) errors[shortcut] = "Add the payment number first: a menu shortcut works only beside it.";
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const changed = subscriptionSettingFields.filter((field) => field === "paymentRoutes" || field === "supportContacts" || field === "messageTemplates" || field === "communityLinks"
    ? JSON.stringify(next[field]) !== JSON.stringify(current[field]) : next[field] !== current[field]);
  return { ok: true, change: {
    next: Object.freeze({ ...next }),
    changed,
    protectedChanged: changed.filter(isProtectedSettingField),
    cleared,
    paymentNumbersChanged: changed.includes("mtnNumber") || changed.includes("airtelNumber"),
  } };
}

export type FlutterwaveSetupIssue = "mode" | "server-key" | "webhook-url" | "webhook-secret";
export type CheckoutReadinessIssue = Readonly<{ key: "plan" | "payment-number" | "contact" | "privacy" | "terms"; message: string }>;
export type CheckoutReadinessFacts = Readonly<{ activePlans: number; privacyReleaseReady: boolean; termsReleaseReady: boolean; flutterwaveAvailable?: boolean }>;
export type PaymentReadinessItem = Readonly<{ key: "mtn" | "airtel" | "flutterwave" | "shulekeeper"; label: string; detail: string }>;

const flutterwaveSetupMessages: Readonly<Record<FlutterwaveSetupIssue, string>> = {
  mode: "Checkout mode is unavailable for this deployment.",
  "server-key": "A mode-matched server key is required.",
  "webhook-url": "The environment's exact HTTPS webhook URL is required.",
  "webhook-secret": "The webhook signing secret is required.",
};

/** Owner-only details; no receiving account values or provider credentials. */
export function paymentReadiness(settings: SubscriptionSettings, flutterwave: {
  approved?: readonly Country[]; mode: FlutterwaveMode | null; checkoutIssues: readonly FlutterwaveSetupIssue[];
}, businessReceiptEmailConfigured: boolean, shulekeeperMode: "sandbox" | "live" | null = null): readonly PaymentReadinessItem[] {
  const flutterwaveIssues = flutterwave.checkoutIssues.map(issue => flutterwaveSetupMessages[issue]);
  if (!businessReceiptEmailConfigured) flutterwaveIssues.push("A business receipt email is required.");
  if (flutterwave.approved?.length === 0) flutterwaveIssues.push("Configure a verified merchant account and approved checkout routes.");
  if (flutterwave.mode === "live" && !(flutterwave.approved ?? countries).some(country => hasPublicPhoneSupport(settings, country)))
    flutterwaveIssues.push("A public Call or WhatsApp support contact is required.");
  const readiness: PaymentReadinessItem[] = [
    { key: "flutterwave", label: "Flutterwave", detail: flutterwaveIssues.join(" ") ||
      `${flutterwave.mode === "live" ? "Live" : "Sandbox"} settings are ready. Verify collection, webhook delivery and settlement in Flutterwave.` },
  ];
  if (shulekeeperMode) readiness.push({ key: "shulekeeper", label: "ShuleKeeper",
    detail: shulekeeperMode === "live" && !hasPublicPhoneSupport(settings, "UG") ? "A public Call or WhatsApp support contact is required."
      : `${shulekeeperMode === "live" ? "Live" : "Sandbox"} checkout is enabled for eligible subscription packages.` });
  return readiness;
}

/** Setup for offering purchases to customers, independent of the paid access switch. */
export function checkoutReadiness(settings: SubscriptionSettings, facts: CheckoutReadinessFacts): readonly CheckoutReadinessIssue[] {
  const missing: CheckoutReadinessIssue[] = [];
  if (facts.activePlans < 1) missing.push({ key: "plan", message: "Activate a subscription plan" });
  if (!facts.flutterwaveAvailable) {
    missing.push({ key: "payment-number", message: "Set up Flutterwave checkout" });
  }
  if (!countries.some(country => supportContactsOf(settings, country).length > 0)) missing.push({ key: "contact", message: "Add a support contact" });
  if (!facts.privacyReleaseReady) missing.push({ key: "privacy", message: "Publish the privacy notice" });
  if (!facts.termsReleaseReady) missing.push({ key: "terms", message: "Publish the terms of use" });
  return missing;
}

/** The owner's settings, outstanding checkout setup, and address diagnostics. */
export type SettingsPageData = Readonly<{
  settings: SubscriptionSettings;
  businessReceiptEmailConfigured: boolean;
  businessReceiptEmail?: string | null;
  source: "stored" | "defaults";
  checkoutReadiness: readonly CheckoutReadinessIssue[];
  paymentReadiness: readonly PaymentReadinessItem[];
  protectedFields: readonly string[];
  environmentFields?: readonly ProtectedSettingField[];
  diagnostics: Readonly<{ address: string; headers: readonly Readonly<{ name: string; value: string | null }>[] }>;
}>;
