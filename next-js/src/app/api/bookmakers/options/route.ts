import { getMemberServices } from "../../../../server/members/member-http.ts";
import { memberCookieName } from "../../../../server/members/member-sessions.ts";
import { json, readCookie } from "../../../../server/http/private-http.ts";
import { bookmakerOption, bookmakerOptions, createBookmakerRegistry } from "../../../../server/slips/bookmakers.ts";
import { getDatabase } from "../../../../server/database/client.ts";
import { slipsMessages } from "../../../../i18n/messages/slips.ts";
import { manageBetCodesBookmakers } from "../../../../server/slips/manage-bet-codes.ts";
import { getRuntimePolicy } from "../../../../server/config/runtime-policy.ts";
import { memberCountry } from "../../../../server/members/payment-markets.ts";
import { adminBookingTargets } from "../../../../server/slips/admin-booking.ts";
import { canCopySlipForAiEditor } from "../../../../server/members/member-admin.ts";

export async function GET(request: Request) {
  try {
    const services = await getMemberServices();
    const member = await services.sessions?.verify(readCookie(request, memberCookieName(services.config.production)), { touch: false });
    if (!member || member.blocked) return json({ message: slipsMessages["tipsterSlips.loginToBrowseBookmakers"] }, 403);
    const query = new URL(request.url).searchParams;
    const search = query.get("q")?.slice(0, 100) ?? "";
    if (query.get("purpose") === "slip-copy") {
      const database = getDatabase();
      if (!canCopySlipForAiEditor(member)) {
        const code = query.get("slip");
        if (!code || code.length > 24 || !await database.query(tx => tx.tipsterSlip.findFirst({
          where: { code, profile: { accountId: member.accountId } }, select: { id: true },
        }))) return json({ message: "You can copy only your own slips." }, 403);
      }
      const items = await createBookmakerRegistry(database).manageBetCodesOptions(search, memberCountry(member.phone));
      return json({ items, country: memberCountry(member.phone), apiCatalog: true, generationEnabled: false });
    }
    if (query.has("purpose")) return json({ message: "Invalid bookmaker purpose." }, 400);
    const [local, catalog] = await Promise.all([
      getDatabase().query(async tx => {
        const items = await bookmakerOptions(tx, search);
        const mapped = await tx.bookmaker.findMany({ where: { manageBetCodesKey: { not: null } }, select: {
          id: true, name: true, shortName: true, logoKey: true, manageBetCodesKey: true, active: true,
        } });
        return { items, mapped };
      }),
      manageBetCodesBookmakers().catch(() => null),
    ]);
    const administrator = canCopySlipForAiEditor(member);
    if (!catalog) return json({ items: local.items, apiCatalog: false, administrator, generationEnabled: false });
    const eligible = administrator && getRuntimePolicy().secrets.manageBetCodesApiKey
      ? await adminBookingTargets(getDatabase(), memberCountry(member.phone), catalog).catch(() => []) : [];
    const key = search.trim().toLocaleLowerCase("en");
    const byKey = new Map(local.mapped.map(item => [item.manageBetCodesKey, item]));
    const apiItems = catalog.filter(item => !key || [item.key, item.name, ...item.aliases].some(value => value.toLocaleLowerCase("en").includes(key)))
      .flatMap(item => {
        const linked = byKey.get(item.key);
        if (linked && !linked.active) return [];
        return [{ ...(linked ? bookmakerOption(linked) : bookmakerOption({ id: `mbc:${item.key}`, name: item.name, shortName: null,
          logoKey: null, manageBetCodesKey: item.key })), countries: item.countries, global: item.global, supportsBook: item.supportsBook }];
      });
    const unique = new Map([...local.items, ...apiItems].map(item => [item.id, item]));
    return json({ items: [...unique.values()].sort((left, right) => left.name.localeCompare(right.name, "en")), apiCatalog: true, administrator, eligible: eligible.map(t => t.providerKey), generationEnabled: eligible.length > 0 });
  } catch { return json({ message: "Bookmakers are temporarily unavailable." }, 503); }
}
