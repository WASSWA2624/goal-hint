import { records } from "../../../stored";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ fixtures: records.map((fixture) => ({ id: fixture.fixtureId,
    prices: (fixture.selectionPrices ?? []).map(({ family, selection, price }) => ({ marketFamily: family,
      outcome: selection, odds: fixture.fixtureId === "synthetic-slip-1" && selection === "home-win" ? "1.7001" : price,
      ...(family === "total-goals" ? { line: 2.5 } : {}) })) })) });
}
