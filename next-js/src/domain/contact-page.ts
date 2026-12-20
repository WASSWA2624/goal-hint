import type { Country } from "./payment-markets.ts";
import { publicSupportContactSettings, type PublicSupportSettings } from "./public-support-settings.ts";
import type { SubscriptionSettings } from "./subscription-settings.ts";
import { parseContactPageEmail } from "./contact-page-email.ts";
import { parsePublicSupportContacts } from "./support-contacts-input.ts";
export { contactPageRules, contactPageEmailHref, parseContactPageEmail } from "./contact-page-email.ts";

export type PublicContactPageSettings = PublicSupportSettings & Readonly<{ email: string | null }>;
type ContactPageEmailSettings = Pick<SubscriptionSettings, "contactPageEmail" | "contactPageEmailVisible">;
type ContactPageSettings = ContactPageEmailSettings & Pick<SubscriptionSettings, "contactPhone" | "whatsappPhone" | "supportContacts">;

export function publicContactPageEmail(settings: ContactPageEmailSettings | null | undefined): string | null {
  if (!settings?.contactPageEmailVisible) return null;
  const parsed = parseContactPageEmail(settings.contactPageEmail);
  return parsed.ok ? parsed.email : null;
}

/** Select the public page's phone contacts and published email. */
export function publicContactPageSettings(settings: ContactPageSettings | null | undefined, country: Country | null = null): PublicContactPageSettings {
  // Project from the source directory before its public allowlist drops the internal visibility flag.
  const visibleSupport = settings ? publicSupportContactSettings({ ...settings,
    supportContacts: settings.supportContacts?.filter(contact => contact.showOnContactPage !== false) ?? null }, country) : publicSupportContactSettings(null);
  return { ...visibleSupport, email: publicContactPageEmail(settings) };
}

/** Revalidate fetched public data, recomputing compact numbers from the allowed contacts rather than trusting fallbacks. */
export function parsePublicContactPageSettings(input: unknown): PublicContactPageSettings | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const body = input as Record<string, unknown>;
  if (!Object.hasOwn(body, "email")) return null;
  const email = parseContactPageEmail(body.email), contacts = parsePublicSupportContacts(body.supportContacts);
  if (!email.ok || !contacts.ok) return null;
  return publicContactPageSettings({ contactPhone: null, whatsappPhone: null, supportContacts: contacts.contacts,
    contactPageEmail: email.email, contactPageEmailVisible: true });
}
