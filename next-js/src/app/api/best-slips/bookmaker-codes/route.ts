import { getDatabase } from "../../../../server/database/client.ts";
import { json, readCookie } from "../../../../server/http/private-http.ts";
import { getMemberServices } from "../../../../server/members/member-http.ts";
import { memberCookieName } from "../../../../server/members/member-sessions.ts";
import { isMemberAdminPhone } from "../../../../server/members/member-admin.ts";
import { viewerContentAccessFromRequest } from "../../../../server/members/viewer-access.ts";
import { slipBookmakerCodes } from "../../../../server/slips/bookmaker-codes.ts";
import { canReadBookingScope } from "../../../../domain/bookmaker-availability.ts";

const hash = /^[a-f0-9]{64}$/u;

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const ids = [...new Set(query.getAll("id"))], slip = query.get("slip");
  if ((!ids.length && !slip) || ids.length > 120 || ids.some(id => !hash.test(id)) || slip !== null && !hash.test(slip))
    return json({ message: "Invalid slip reference." }, 400);
  try {
    const [access, services] = await Promise.all([viewerContentAccessFromRequest(request), getMemberServices()]);
    const member = await services.sessions?.verify(readCookie(request, memberCookieName(services.config.production)), { touch: false });
    const admin = !!member?.administrator && !member.blocked && isMemberAdminPhone(member.phone);
    if (access.tier !== "full" && !admin) return json({ message: "Slip codes require access." }, 403);
    const database = getDatabase();
    const bookings = await database.query(tx => tx.automaticBooking.findMany({ where: { slipId: { in: slip ? [slip] : ids } },
      select: { slipId: true, country: true } }));
    const hidden = new Set(bookings.filter(row => !canReadBookingScope(row.country, access.country, admin)).map(row => row.slipId));
    if (slip && hidden.has(slip)) return json({ message: "Slip unavailable." }, 404);
    if (slip) {
      return json({ codes: await database.query(tx => slipBookmakerCodes(tx, { kind: "goalhint", id: slip })), admin, verifiedSelections: bookings.length === 1 });
    }
    const rows = await database.query(tx => tx.publishedSlipBookmakerCode.groupBy({
      by: ["slipId"], where: { slipId: { in: ids.filter(id => !hidden.has(id)) } }, _count: true,
    }));
    return json({ admin, counts: Object.fromEntries(rows.map(row => [row.slipId, row._count])) });
  } catch { return json({ message: "Bookmaker codes are temporarily unavailable." }, 503); }
}
