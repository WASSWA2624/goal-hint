import "server-only";
import { communityLinksSchema, communityLinksWithDefaults, communityReminderFields, defaultCommunityReminders, validCommunityReminder } from "../../domain/community.ts";

import { privacyNotice } from "../../domain/privacy-notice.ts";
import { isDevelopmentDemo } from "../../domain/development-demo.ts";
import { applySettingsChanges, checkoutReadiness, copyFormats, defaultSubscriptionSettings, paymentReadiness, paywallModes, parseSettingsChanges, parseSupportContacts, validBusinessReceiptEmail,
  type CheckoutReadinessFacts, type CheckoutReadinessIssue, type CopyFormat, type EditableSettingField, type PaymentReadinessItem, type PaywallMode, type ProtectedSettingField,
  type ShortcutField, type SubscriptionSettings } from "../../domain/subscription-settings.ts";
import { countries, defaultPaymentRoutes, paymentRoutesSchema, markets, type Country } from "../../domain/payment-markets.ts";
import { payerOptions } from "./payment-markets.ts";
import { hasPublicPhoneSupport, supportContactsOf } from "../../domain/support-contacts.ts";
import { parseContactPageEmail } from "../../domain/contact-page-email.ts";
import { defaultMessageTemplates, parseMessageTemplates } from "../../domain/message-templates.ts";
import { termsNotice } from "../../domain/terms-notice.ts";
import { auditTextErrors, writeOwnerAudit } from "../admin/audit.ts";
import type { LoginRefusal, PasswordCheck } from "../analytics/analytics-auth.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { getRuntimePolicy } from "../config/runtime-policy.ts";
import type { Prisma, SubscriptionSettings as SettingsRow } from "../generated/prisma/client.ts";

/**
 * The paid-access settings service (prompts/monetization.md 5.7): one typed row, id = 1. Public reads go through a
 * per-process cache for display and member pages. Access decisions can read the saved policy directly through currentFresh.
 */
export const settingsCacheRules = Object.freeze({ freshMs: 30_000, failureRetryMs: 5_000 });
const settingsId = 1;
const transactionOptions = { isolationLevel: "ReadCommitted", timeout: 10_000 } as const;

export type SettingsSource = "stored" | "defaults" | "last-good";
export type SettingsState =
  | Readonly<{ settings: SubscriptionSettings; source: SettingsSource }>
  | Readonly<{ settings: null; source: "unavailable" }>;

/**
 * The mode access resolution (060) applies. `free` is the outage case: settings could not be read and no good value is
 * cached, so every viewer gets the free view (the owner's preview aside) until a read succeeds.
 */
export function accessMode(state: SettingsState): PaywallMode | "free" {
  return state.settings ? state.settings.paywallMode : "free";
}

/** A stored row as typed settings; a value outside the reviewed shape counts as a failed read. */
export function settingsFromRow(row: Omit<SettingsRow, "businessReceiptEmail">): SubscriptionSettings {
  if (!(paywallModes as readonly string[]).includes(row.paywallMode) || !(copyFormats as readonly string[]).includes(row.copyFormat)) {
    throw new RangeError("Stored subscription settings are outside the reviewed shape.");
  }
  const instant = (value: Date | null) => value?.toISOString() ?? null;
  const routes = paymentRoutesSchema.safeParse(row.paymentRoutes ?? defaultPaymentRoutes);
  const contacts = row.supportContacts == null ? null : parseSupportContacts(row.supportContacts);
  const email = parseContactPageEmail(row.contactPageEmail);
  const messages = row.messageTemplates == null ? null : parseMessageTemplates(row.messageTemplates);
  const community = communityLinksSchema.safeParse(row.communityLinks ?? []);
  if (!community.success || typeof row.communityVisible !== "boolean") throw new RangeError("Stored community settings are invalid.");
  // A corrupt reminder value must never make unrelated access or payment settings unavailable.
  const communityReminders = { ...defaultCommunityReminders };
  for (const field of communityReminderFields) {
    const value = row[field];
    if (validCommunityReminder(field, value)) communityReminders[field] = value;
  }
  if (contacts && !contacts.ok || messages && !messages.ok) throw new RangeError("Stored settings contain invalid contacts or message templates.");
  if (!email.ok || typeof row.contactPageEmailVisible !== "boolean") throw new RangeError("Stored contact-page settings are invalid.");
  return Object.freeze({
    paywallMode: row.paywallMode as PaywallMode,
    mtnEnabled: row.mtnEnabled, mtnNumber: row.mtnNumber, mtnName: row.mtnName, mtnMenuShortcut: row.mtnMenuShortcut,
    airtelEnabled: row.airtelEnabled, airtelNumber: row.airtelNumber, airtelName: row.airtelName, airtelMenuShortcut: row.airtelMenuShortcut,
    copyFormat: row.copyFormat as CopyFormat,
    contactPhone: row.contactPhone, whatsappPhone: row.whatsappPhone,
    contactPageEmail: email.email, contactPageEmailVisible: row.contactPageEmailVisible,
    paymentRoutes: routes.success ? routes.data : [],
    supportContacts: contacts?.ok ? contacts.contacts : null,
    messageTemplates: messages?.ok ? messages.settings : defaultMessageTemplates,
    communityVisible: row.communityVisible, communityLinks: communityLinksWithDefaults(community.data), ...communityReminders,
    paymentAlertsEnabled: row.paymentAlertsEnabled ?? false, paymentAlertRepeats: row.paymentAlertRepeats ?? 1,
    paymentNote: row.paymentNote, reviewTime: row.reviewTime,
    trialDays: row.trialDays, screenshotRetentionDays: row.screenshotRetentionDays,
    paymentNumbersChangedAt: instant(row.paymentNumbersChangedAt), lastMembersPurgeAt: instant(row.lastMembersPurgeAt),
    updatedAt: instant(row.updatedAt), updatedBy: row.updatedBy,
  });
}

/**
 * Locks the settings row for the rest of the transaction, creating it with the defaults when it is missing.
 * Mode switches and settings writes serialize on this row.
 */
async function lockSettingsRow(tx: Prisma.TransactionClient, actor: string, at: Date): Promise<void> {
  await tx.$executeRaw`INSERT INTO SubscriptionSettings (id, updatedAt, updatedBy) VALUES (${settingsId}, ${at}, ${actor})
    ON DUPLICATE KEY UPDATE id = id`;
  await tx.$queryRaw`SELECT id FROM SubscriptionSettings WHERE id = ${settingsId} FOR UPDATE`;
}

export async function lockSettings(tx: Prisma.TransactionClient, actor: string, at: Date): Promise<SubscriptionSettings> {
  await lockSettingsRow(tx, actor, at);
  return settingsFromRow(await tx.subscriptionSettings.findUniqueOrThrow({ where: { id: settingsId }, omit: { businessReceiptEmail: true } }));
}

export async function lockCheckoutSettings(tx: Prisma.TransactionClient, actor: string, at: Date) {
  await lockSettingsRow(tx, actor, at);
  const row = await tx.subscriptionSettings.findUniqueOrThrow({ where: { id: settingsId } });
  return { settings: settingsFromRow(row), businessReceiptEmail: validBusinessReceiptEmail(row.businessReceiptEmail) };
}

/**
 * Runs one decision in one transaction. `rollback` ends it without committing and returns its outcome, so a refused or
 * empty change writes nothing, not even the defaults row the lock created. The database runtime replaces thrown errors
 * with its own, so the outcome travels beside the error.
 */
export async function decide<Outcome>(database: DatabaseRuntime,
  run: (tx: Prisma.TransactionClient, rollback: (outcome: Outcome) => never) => Promise<Outcome>): Promise<Outcome> {
  let ended: Readonly<{ outcome: Outcome }> | null = null;
  const rollback = (outcome: Outcome): never => { ended = { outcome }; throw new Error("Rolled back without a change."); };
  try { return await database.transaction((tx) => run(tx, rollback), transactionOptions); }
  catch (error) {
    const result = ended as Readonly<{ outcome: Outcome }> | null;
    if (result) return result.outcome;
    throw error;
  }
}

export type ReleaseReadiness = () => Readonly<{ privacy: boolean; terms: boolean }>;
/** Release status is shown in the checkout checklist. */
export const noticeReadiness: ReleaseReadiness = () => ({ privacy: privacyNotice.releaseReady, terms: termsNotice.releaseReady });

async function checkoutFacts(client: Pick<Prisma.TransactionClient, "subscriptionPlan">, readiness: ReleaseReadiness): Promise<CheckoutReadinessFacts> {
  const { privacy, terms } = readiness();
  return { activePlans: await client.subscriptionPlan.count({ where: { active: true } }), privacyReleaseReady: privacy, termsReleaseReady: terms };
}

export type SettingsErrors = Readonly<Partial<Record<string, string>>>;
export type SettingsOutcome =
  | Readonly<{ status: "saved"; settings: SubscriptionSettings; businessReceiptEmailConfigured: boolean;
    changed: readonly EditableSettingField[]; cleared: readonly ShortcutField[] }>
  | Readonly<{ status: "invalid"; errors: SettingsErrors }>
  | Readonly<{ status: "password-required"; fields: readonly ProtectedSettingField[] }>
  | Readonly<{ status: "password-refused"; check: LoginRefusal }>;
export type SettingsOverview = Readonly<{
  settings: SubscriptionSettings;
  businessReceiptEmailConfigured: boolean;
  source: "stored" | "defaults";
  environmentFields: readonly ProtectedSettingField[];
  checkoutReadiness: readonly CheckoutReadinessIssue[];
  paymentReadiness: readonly PaymentReadinessItem[];
}>;

/** Protected fields require owner password re-entry or an already verified administrative member session. */
export type PasswordReentry = Readonly<{ password: string | null; confirm: (password: string) => Promise<PasswordCheck>;
  /** Supplied only by the dashboard guard after verifying an allowlisted member session. Never taken from a request body. */
  sessionAuthorized?: boolean }>;

const environmentSupportFields = ["contactPhone", "whatsappPhone"] as const;
type SupportIdentity = Pick<SubscriptionSettings, (typeof environmentSupportFields)[number]>;

/** Retain the configured legacy support fallback. Payment destinations come from the stored settings. */
export function configuredSubscriptionSettings(settings: SubscriptionSettings, environment: SupportIdentity | null): SubscriptionSettings {
  if (settings.supportContacts == null) return environment ? {
    ...settings, contactPhone: environment.contactPhone ?? settings.contactPhone,
    whatsappPhone: environment.whatsappPhone ?? settings.whatsappPhone,
  } : settings;
  const contacts = supportContactsOf(settings);
  return Object.freeze({ ...settings, contactPhone: contacts.find(contact => contact.calls)?.phone ?? null,
    whatsappPhone: contacts.find(contact => contact.whatsapp)?.phone ?? null });
}

export function createSettingsService(database: DatabaseRuntime,
  { now = Date.now, readiness = noticeReadiness,
    // The isolated demo stores its fictional support details in its own row.
    environment = isDevelopmentDemo() ? null : getRuntimePolicy().choices.subscriptionIdentity }: {
    now?: () => number; readiness?: ReleaseReadiness;
    environment?: SupportIdentity | null;
  } = {}) {
  const environmentFields = environmentSupportFields.filter(field => environment?.[field] != null);
  const effective = (settings: SubscriptionSettings) => configuredSubscriptionSettings(settings, environment);
  let cached: Readonly<{ state: SettingsState; until: number }> | null = null;
  let lastGood: SubscriptionSettings | null = null;
  let loading: Promise<SettingsState> | null = null;
  /** Bumped by every save here, so a read that started before it never replaces the saved value. */
  let generation = 0;

  function settingsState(row: Omit<SettingsRow, "businessReceiptEmail"> | null): Readonly<{ settings: SubscriptionSettings; source: "stored" | "defaults" }> {
    return row ? { settings: effective(settingsFromRow(row)), source: "stored" } : { settings: effective(defaultSubscriptionSettings), source: "defaults" };
  }

  async function stored(): Promise<Readonly<{ settings: SubscriptionSettings; source: "stored" | "defaults" }>> {
    return settingsState(await database.query((client) => client.subscriptionSettings.findUnique({ where: { id: settingsId }, omit: { businessReceiptEmail: true } })));
  }

  const privateSettingsRow = () => database.query((client) => client.subscriptionSettings.findUnique({ where: { id: settingsId } }));

  function saved(row: SettingsRow | null, changed: readonly EditableSettingField[] = [], cleared: readonly ShortcutField[] = []): Extract<SettingsOutcome, { status: "saved" }> {
    return { status: "saved", settings: settingsState(row).settings, businessReceiptEmailConfigured: !!validBusinessReceiptEmail(row?.businessReceiptEmail), changed, cleared };
  }

  async function refresh(): Promise<SettingsState> {
    const started = generation;
    let state: SettingsState;
    try {
      state = await stored();
      if (started !== generation) return cached!.state;
      lastGood = state.settings;
      cached = { state, until: now() + settingsCacheRules.freshMs };
    } catch {
      if (started !== generation) return cached!.state;
      // Retried sooner than a fresh value expires, so a brief outage ends quickly.
      state = lastGood ? { settings: lastGood, source: "last-good" } : { settings: null, source: "unavailable" };
      cached = { state, until: now() + settingsCacheRules.failureRetryMs };
    }
    return state;
  }

  /** A saved change shows at once in this process; other processes see it when their cached value expires. */
  function remember(settings: SubscriptionSettings) {
    settings = effective(settings);
    generation++;
    lastGood = settings;
    cached = { state: { settings, source: "stored" }, until: now() + settingsCacheRules.freshMs };
  }

  async function refusedReentry(actor: string, check: LoginRefusal) {
    // Only counted attempts are written, as for sign-in refusals, so the throttle bounds these rows.
    if (!(check.status === "invalid" || (check.status === "locked" && check.newlyLocked))) return;
    try {
      await database.query((client) => writeOwnerAudit(client, { at: new Date(now()), actor, action: "settings_password_refused",
        targetType: "settings", targetId: String(settingsId), details: { reason: check.status } }));
    } catch { /* Best effort: the refusal stands either way. */ }
  }

  return Object.freeze({
    environmentFields,
    withConfiguredSupport: effective,
    /** Cached settings for display and member pages, with the last good value on failure. */
    current(): Promise<SettingsState> {
      if (cached && now() < cached.until) return Promise.resolve(cached.state);
      if (!loading) {
        const pending = refresh();
        loading = pending;
        void pending.finally(() => { if (loading === pending) loading = null; });
      }
      return loading;
    },

    /** Access and public visibility reads observe saved changes across serving processes. */
    async currentFresh(): Promise<SettingsState> {
      try { return await stored(); }
      catch { return { settings: null, source: "unavailable" }; }
    },

    /** This private value is read only for checkout and authorized owner views. */
    async readBusinessReceiptEmail(): Promise<string | null> {
      const row = await database.query(client => client.subscriptionSettings.findUnique({ where: { id: settingsId }, select: { businessReceiptEmail: true } }));
      return row?.businessReceiptEmail ?? null;
    },

    async currentCheckout() {
      try {
        const row = await privateSettingsRow();
        return { settings: settingsState(row).settings, businessReceiptEmailConfigured: !!validBusinessReceiptEmail(row?.businessReceiptEmail) };
      } catch { return { settings: null, businessReceiptEmailConfigured: false }; }
    },

    /** The owner's Settings page reads the stored row and checkout setup without caching. */
    async overview(): Promise<SettingsOverview> {
      const row = await privateSettingsRow();
      const { settings, source } = settingsState(row);
      const facts = await database.query((client) => checkoutFacts(client, readiness));
      const { flutterwave, shulekeeper } = getRuntimePolicy();
      const businessReceiptEmailConfigured = !!validBusinessReceiptEmail(row?.businessReceiptEmail);
      const approved = countries.filter(country => payerOptions(country, {
        routes: settings.paymentRoutes, config: flutterwave.markets, flutterwave: true, shulekeeper: false, sms: false,
      }).flutterwaveAvailable);
      const flutterwaveAvailable = flutterwave.checkoutReady && businessReceiptEmailConfigured &&
        approved.some(country => flutterwave.mode !== "live" || hasPublicPhoneSupport(settings, country));
      const mobileEnabled = defaultPaymentRoutes.some(route => settings.paymentRoutes.includes(route));
      const shulekeeperAvailable = mobileEnabled && shulekeeper.checkoutReady && (shulekeeper.mode !== "live" || hasPublicPhoneSupport(settings, "UG"));
      return { settings, source, businessReceiptEmailConfigured, environmentFields,
        checkoutReadiness: checkoutReadiness(settings, { ...facts, flutterwaveAvailable: shulekeeperAvailable || flutterwaveAvailable }),
        paymentReadiness: paymentReadiness(settings, { ...flutterwave, approved }, businessReceiptEmailConfigured, mobileEnabled && shulekeeper.checkoutReady ? shulekeeper.mode : null) };
    },

    /**
     * Saves the fields the form changed. Phones are stored as canonical digits. Protected fields need an authorized
     * member session or owner password re-entry before row locks. The settings change and audit row commit together.
     */
    async save(actor: string, input: unknown, reentry: PasswordReentry): Promise<SettingsOutcome> {
      const parsed = parseSettingsChanges(input);
      if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
      const { changes, businessReceiptEmail } = parsed;
      const managed = environmentFields.filter((field) => Object.hasOwn(changes, field));
      if (managed.length) return { status: "invalid", errors: Object.fromEntries(managed.map((field) => [field, "Managed through environment variables; restart after changing configuration."])) };
      // Structured owner settings need the same preflight as scalar copy, before their recursive audit write.
      const auditFields = Object.fromEntries(Object.entries(changes).map(([field, value]) =>
        [field, value !== null && typeof value === "object" ? JSON.stringify(value) : value]));
      const unsafe = auditTextErrors(auditFields, { ownerSetting: true });
      if (unsafe) return { status: "invalid", errors: unsafe };
      function plannedChange(row: SettingsRow | null) {
        const current = settingsState(row).settings;
        const applied = applySettingsChanges(current, changes);
        if (!applied.ok) return applied;
        const receiptChanged = businessReceiptEmail !== undefined && businessReceiptEmail !== row?.businessReceiptEmail;
        const receiptFields = receiptChanged ? ["businessReceiptEmail"] as const : [];
        return { ...applied, current, receiptChanged, changed: [...applied.change.changed, ...receiptFields],
          protectedChanged: [...applied.change.protectedChanged, ...receiptFields] };
      }

      const previousRow = await privateSettingsRow();
      const preview = plannedChange(previousRow);
      if (!preview.ok) return { status: "invalid", errors: preview.errors };
      if (preview.changed.length === 0) return saved(previousRow);
      let confirmed = reentry.sessionAuthorized === true;
      if (preview.protectedChanged.length > 0 && !confirmed) {
        if (!reentry.password) return { status: "password-required", fields: preview.protectedChanged };
        const check = await reentry.confirm(reentry.password);
        if (check.status !== "confirmed") {
          await refusedReentry(actor, check);
          return { status: "password-refused", check };
        }
        confirmed = true;
      }
      const at = new Date(now());
      const outcome = await decide<SettingsOutcome>(database, async (tx, rollback) => {
        await lockSettingsRow(tx, actor, at);
        const locked = await tx.subscriptionSettings.findUniqueOrThrow({ where: { id: settingsId } });
        // Applied again to the locked row, so a concurrent save is never overwritten with values read before it.
        const applied = plannedChange(locked);
        if (!applied.ok) return rollback({ status: "invalid", errors: applied.errors });
        const { change, current, changed, protectedChanged, receiptChanged } = applied;
        if (changed.length === 0) return rollback(saved(locked));
        if (protectedChanged.length > 0 && !confirmed) return rollback({ status: "password-required", fields: protectedChanged });
        if (changed.includes("paymentRoutes")) {
          const { flutterwave, shulekeeper } = getRuntimePolicy();
          for (const route of change.next.paymentRoutes) {
            if (current.paymentRoutes.includes(route)) continue;
            const country = route.slice(0, 2) as Country;
            const invalid = (message: string) => rollback({ status: "invalid" as const, errors: { paymentRoutes: markets[country].name + " — " + message } });
            if (defaultPaymentRoutes.includes(route)) {
              if (shulekeeper.mode === "live" && !shulekeeper.checkoutReady) return invalid("Check the ShuleKeeper configuration.");
              continue;
            }
            if (flutterwave.mode !== "live") continue;
            if (!flutterwave.checkoutReady || !/^[1-9]\d{0,19}$/u.test(flutterwave.markets.merchantId)
              || !validBusinessReceiptEmail(businessReceiptEmail ?? locked.businessReceiptEmail)) return invalid("Verify the merchant, webhook and receipt email first.");
            if (!hasPublicPhoneSupport(change.next, country)) return invalid("Add a public support contact first.");
            const active = await tx.subscriptionPlan.findFirst({ where: { country, currency: markets[country].currency, active: true }, select: { id: true } });
            if (!active) return invalid("Activate a local plan first.");
          }
        }
        const receiptWasConfigured = !!locked.businessReceiptEmail;
        const row = await tx.subscriptionSettings.update({ where: { id: settingsId }, data: {
          ...Object.fromEntries(change.changed.map((field) => [field, change.next[field]])),
          ...(receiptChanged ? { businessReceiptEmail } : {}),
          ...(change.paymentNumbersChanged ? { paymentNumbersChangedAt: at } : {}),
          updatedAt: at, updatedBy: actor,
        } });
        await writeOwnerAudit(tx, { at, actor, action: "settings_changed", targetType: "settings", targetId: String(settingsId), details: {
          changes: { ...Object.fromEntries(change.changed.map((field) => [field, { from: current[field], to: change.next[field] }])),
            ...(receiptChanged ? { businessReceiptEmail: { from: receiptWasConfigured, to: true } } : {}) },
          cleared: change.cleared, passwordConfirmed: confirmed && !reentry.sessionAuthorized,
          ...(reentry.sessionAuthorized ? { sessionAuthorized: true } : {}),
        } });
        return saved(row, changed, change.cleared);
      });
      if (outcome.status === "saved" && outcome.changed.length > 0) remember(outcome.settings);
      return outcome;
    },

    /** Switches the mode after the dashboard confirmation. */
    async setMode(actor: string, mode: unknown): Promise<SettingsOutcome> {
      if (typeof mode !== "string" || !(paywallModes as readonly string[]).includes(mode)) {
        return { status: "invalid", errors: { mode: "Choose Off or On." } };
      }
      const next = mode as PaywallMode;
      const at = new Date(now());
      const outcome = await decide<SettingsOutcome>(database, async (tx, rollback) => {
        await lockSettingsRow(tx, actor, at);
        const current = await tx.subscriptionSettings.findUniqueOrThrow({ where: { id: settingsId } });
        const previous = current.paywallMode;
        if (previous === next) return rollback(saved(current));
        const row = await tx.subscriptionSettings.update({ where: { id: settingsId }, data: { paywallMode: next, updatedAt: at, updatedBy: actor } });
        await writeOwnerAudit(tx, { at, actor, action: "paywall_mode_changed", targetType: "settings", targetId: String(settingsId),
          details: { from: previous, to: next } });
        return saved(row);
      });
      if (outcome.status === "saved") remember(outcome.settings);
      return outcome;
    },
  });
}
export type SettingsService = ReturnType<typeof createSettingsService>;

const processState = globalThis as typeof globalThis & { goalHintSubscriptionSettings?: WeakMap<DatabaseRuntime, SettingsService> };

/** One service, and so one 30 s cache, per database runtime in this process (kept across development reloads). */
export function settingsServiceFor(database: DatabaseRuntime): SettingsService {
  const services = processState.goalHintSubscriptionSettings ??= new WeakMap();
  let service = services.get(database);
  if (!service) { service = createSettingsService(database); services.set(database, service); }
  return service;
}
