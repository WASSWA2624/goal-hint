import { getDatabase } from "../../../../server/database/client.ts";
import { getMemberServices } from "../../../../server/members/member-http.ts";
import { memberCookieName } from "../../../../server/members/member-sessions.ts";
import { json, readCookie } from "../../../../server/http/private-http.ts";
import { bookmakerOption } from "../../../../server/slips/bookmakers.ts";
import { memberCountry } from "../../../../server/members/payment-markets.ts";

/** The filter catalog keeps the same member-only visibility as bookmaker options. */
export async function GET(request: Request) {
  try {
    const services = await getMemberServices();
    const member = await services.sessions?.verify(readCookie(request, memberCookieName(services.config.production)), { touch: false });
    if (!member || member.blocked) return json({ message: "Sign in to browse bookmakers." }, 403);
    const data = await getDatabase().query(async tx => {
      const [books, verified, defaults] = await Promise.all([
        tx.bookmaker.findMany({ where: { active: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 1000 }),
        tx.bookmakerVerification.findMany({ where: { active: true, legLimit: { gt: 0 } }, select: { country: true, providerKey: true } }),
        tx.bookmakerDefault.findMany({ where: { enabled: true }, select: { country: true, providerKey: true } }),
      ]);
      return books.map(book => ({ ...bookmakerOption(book),
        countries: verified.filter(item => item.providerKey === book.manageBetCodesKey).map(item => item.country),
        defaultCountries: defaults.filter(item => item.providerKey === book.manageBetCodesKey).map(item => item.country) }));
    });
    return json({ items: data, country: memberCountry(member.phone) });
  } catch { return json({ message: "Bookmaker filters are temporarily unavailable." }, 503); }
}
