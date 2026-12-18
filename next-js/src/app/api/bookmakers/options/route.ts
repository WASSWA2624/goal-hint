import { getMemberServices } from "../../../../server/members/member-http.ts";
import { memberCookieName } from "../../../../server/members/member-sessions.ts";
import { json, readCookie } from "../../../../server/http/private-http.ts";
import { bookmakerOptions } from "../../../../server/slips/bookmakers.ts";
import { getDatabase } from "../../../../server/database/client.ts";
import { slipsMessages } from "../../../../i18n/messages/slips.ts";

export async function GET(request: Request) {
  try {
    const services = await getMemberServices();
    const member = await services.sessions?.verify(readCookie(request, memberCookieName(services.config.production)), { touch: false });
    if (!member || member.blocked) return json({ message: slipsMessages["tipsterSlips.loginToBrowseBookmakers"] }, 403);
    const search = new URL(request.url).searchParams.get("q")?.slice(0, 100) ?? "";
    return json({ items: await getDatabase().query(tx => bookmakerOptions(tx, search)) });
  } catch { return json({ message: "Bookmakers are temporarily unavailable." }, 503); }
}
