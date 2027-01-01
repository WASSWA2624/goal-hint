import "server-only";

import { z } from "zod";

export const apiOrigin = "https://api.managebetcodes.app/v1";
const countryByName: Readonly<Record<string, string>> = {
  botswana: "BW", ghana: "GH", kenya: "KE", malawi: "MW", mozambique: "MZ", nigeria: "NG",
  "south africa": "ZA", tanzania: "TZ", zambia: "ZM",
};
const logoFiles: Readonly<Record<string, string>> = {
  "1xbit": "1xbit.png", "22bet": "22bet.webp", "888starz": "888starz.png", accessbet: "accessbet.png",
  afropari: "afropari.png", bangbet: "bangbet.png", bcgame: "bcgame.png", bet9ja: "bet9ja.png", betika: "betika.webp",
  betjam: "betjam.png", betkadio: "betkadio.png", betking: "betking.jpg", betpawa: "betpawa.png", betpikr: "betpikr.png",
  betway: "betway.png", betwinner: "betwinner.png", betyou: "betyou.png", dbbet: "dbbet.png", easybet: "easybet.png",
  fansport: "fansport.svg", fastpari: "fastpari.png", football: "football.webp", goka: "goka.png", goldpari: "goldpari.webp",
  helabet: "helabet.jpg", linebet: "linebet.png", livescore: "livescorebet.png", luckypari: "luckypari.png", megapari: "megapari.png",
  melbet: "melbet.png", msport: "msport.png", nairabet: "nairabet.png", onewin: "onewin.png", onexbet: "1xbet_global.png",
  paripesa: "paripesa.webp", paripulse: "paripulse.png", planbet: "planbet.png", razed: "razed.png", spade: "spade.png",
  sportpesa: "sportpesa.png", sportybet: "sportybet.png", stake: "stake.png", winwinbet: "winwinbet.png", xparibet: "xparibet.png",
};

export function bookmakerLogoUrl(id: string, logoKey: string | null, providerKey: string | null) {
  return logoKey ? `/api/bookmakers/logo/${id}?v=${logoKey}` : providerKey ? manageBetCodesLogoUrl(providerKey) : null;
}

export function manageBetCodesLogoUrl(key: string) {
  const family = key.startsWith("onexbet") ? "onexbet" : key.startsWith("afropari") ? "afropari"
    : key.startsWith("betway") ? "betway" : key.startsWith("football.com") ? "football"
    : key.startsWith("goka") ? "goka" : key.startsWith("msport") ? "msport"
    : key.startsWith("sportybet") ? "sportybet" : key;
  const file = logoFiles[family];
  return file ? `/bookmaker-logos/${file}` : null;
}

const bookmakerSchema = z.object({
  key: z.string().min(1).max(64),
  name: z.string().min(1).max(100),
  aliases: z.array(z.string()).default([]),
  countries: z.array(z.string().regex(/^[A-Z]{2}$/u)).default([]),
  supports_search: z.boolean().default(false),
  supports_resolve: z.boolean().default(false),
  supports_book: z.boolean(),
  supports_markets: z.boolean().default(false),
});
const catalogSchema = z.object({ bookmakers: z.array(bookmakerSchema) });

export type ManageBetCodesBookmaker = Readonly<{
  key: string;
  name: string;
  aliases: readonly string[];
  countries: readonly string[];
  global: boolean;
  supportsSearch: boolean;
  supportsResolve: boolean;
  supportsBook: boolean;
  supportsMarkets: boolean;
}>;

function countryCodes(name: string, countries: readonly string[]) {
  if (countries.length) return [...new Set(countries)];
  const regionalKey = /_(bw|gh|ke|mw|mz|ng|tz|zm|za)$/iu.exec(name)?.[1]?.toUpperCase();
  if (regionalKey && /^[A-Z]{2}$/u.test(regionalKey)) return [regionalKey];
  const lower = name.toLocaleLowerCase("en");
  return Object.entries(countryByName).flatMap(([label, code]) => lower.includes(label) ? [code] : []);
}

export async function manageBetCodesBookmakers(signal?: AbortSignal): Promise<ManageBetCodesBookmaker[]> {
  const timeout = AbortSignal.timeout(10_000);
  const response = await fetch(`${apiOrigin}/bookmakers`, { cache: "force-cache", signal: signal ? AbortSignal.any([signal, timeout]) : timeout, next: { revalidate: 300 } });
  if (!response.ok) throw new Error("Manage Bet Codes bookmaker catalog is unavailable.");
  const parsed = catalogSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("Manage Bet Codes bookmaker catalog is invalid.");
  return parsed.data.bookmakers.map(item => {
    const countries = countryCodes(item.key, item.countries).length ? countryCodes(item.key, item.countries) : countryCodes(item.name, item.countries);
    return { key: item.key, name: item.name, aliases: item.aliases, countries,
      // The API uses an empty countries array for configurations with no regional restriction.
      global: countries.length === 0 || /(?:^|_)global$/iu.test(item.key) || /\bglobal\b/iu.test(item.name),
      supportsSearch: item.supports_search, supportsResolve: item.supports_resolve,
      supportsBook: item.supports_book, supportsMarkets: item.supports_markets };
  })
    .sort((left, right) => left.name.localeCompare(right.name, "en"));
}

export type ManageBetCodesPick = Readonly<{
  fixtureId: string;
  homeTeam: string;
  awayTeam: string;
  competition: string;
  kickoffAt: string;
  marketFamily: string;
  outcome: string;
  line: number | null;
  oddsDecimal: string;
}>;

export function providerMarket(marketFamily: string, outcome: string) {
  const pick = { marketFamily, outcome };
  switch (pick.marketFamily) {
    case "match-result": {
      const outcome = ({ "home-win": "home", draw: "draw", "away-win": "away" } as const)[pick.outcome as "home-win" | "draw" | "away-win"];
      return outcome ? { key: "football:full:goals:result_3way:any", outcome } : null;
    }
    case "double-chance": {
      const outcome = ({ "home-or-draw": "1X", "away-or-draw": "2X", "home-or-away": "12" } as const)
        [pick.outcome as "home-or-draw" | "away-or-draw" | "home-or-away"];
      return outcome ? { key: "football:full:goals:double_chance:any", outcome } : null;
    }
    case "total-goals": {
      const match = /^(over|under)-(\d+(?:\.\d+)?)$/u.exec(pick.outcome);
      return match ? { key: "football:full:goals:total:any", outcome: match[1], line: match[2] } : null;
    }
    case "both-teams-to-score":
      return ["yes", "no"].includes(pick.outcome)
        ? { key: "football:full:goals:btts:any", outcome: pick.outcome } : null;
    case "team-goals": {
      const match = /^(home|away)-(over|under)-(\d+(?:\.\d+)?)$/u.exec(pick.outcome);
      return match ? { key: `football:full:goals:team_total:${match[1]}`, outcome: match[2], line: match[3] } : null;
    }
    case "result-total-2.5": {
      const match = /^(home|draw|away)-(over|under)$/u.exec(pick.outcome);
      return match ? { key: "football:full:goals:combo:combo=result_3way+total:any",
        outcome: `${match[1]}_${match[2]}`, line: "2.5" } : null;
    }
    case "double-chance-total-2.5": {
      const match = /^(home-draw|draw-away|home-away)-(over|under)$/u.exec(pick.outcome);
      const outcome = match && ({ "home-draw": "1X", "draw-away": "2X", "home-away": "12" } as const)
        [match[1] as "home-draw" | "draw-away" | "home-away"];
      return match && outcome ? { key: "football:full:goals:combo:combo=double_chance+total:any",
        outcome: `${outcome}_${match[2]}`, line: "2.5" } : null;
    }
    default: return null;
  }
}
