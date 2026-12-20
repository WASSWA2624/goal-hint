import "server-only";
import { audienceCountry } from "./member-http.ts";
import { publicContactPageSettings } from "../../domain/contact-page.ts";
import type { SettingsState } from "./settings.ts";

/** Only contacts explicitly published for this page leave the server. */
export function createContactHandler(settings: () => Promise<SettingsState | null>) {
  return async function GET(request?: Request) {
    const headers = { "Cache-Control": "no-store" };
    try {
      const state = await settings();
      if (!state?.settings || state.source === "last-good") throw new Error("Contact settings unavailable.");
      return Response.json(publicContactPageSettings(state.settings, await audienceCountry(request)), { headers });
    } catch {
      return Response.json({ error: "Contact details are temporarily unavailable." }, { status: 503, headers });
    }
  };
}
