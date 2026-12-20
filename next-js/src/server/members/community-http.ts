import "server-only";
import { audienceCountry } from "./member-http.ts";
import { communityReminderFields, publicCommunityLinks } from "../../domain/community.ts";
import type { SettingsState } from "./settings.ts";

/** Community is public, but a failed settings read must never restore hidden destinations. */
export function createCommunityHandler(readSettings: () => Promise<SettingsState | null>) {
  return async function GET(request?: Request) {
    const headers = { "Cache-Control": "no-store" };
    try {
      const state = await readSettings();
      if (!state?.settings || state.source === "last-good") throw new Error("Community settings unavailable.");
      const visible = state.settings.communityVisible;
      const { settings } = state;
      return Response.json({ visible, links: visible ? publicCommunityLinks(settings.communityLinks, await audienceCountry(request)) : [],
        reminderVersion: visible ? communityReminderFields.map(field => settings[field]).join(":") : "" }, { headers });
    } catch {
      return Response.json({ error: "Community is temporarily unavailable." }, { status: 503, headers });
    }
  };
}
