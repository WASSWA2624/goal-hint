import { tipsterMarketCatalogue } from "@/domain/tipster-market-catalogue";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  return Response.json({ fixtures: id ? [{ id, prices: tipsterMarketCatalogue.map(({ marketFamily, outcome, line }) => ({
    marketFamily, outcome, line, odds: marketFamily === "match-result" && outcome === "home-win" ? "1.7001" : null,
    confidence: marketFamily === "match-result" && outcome === "home-win" ? 84 : null,
    probability: marketFamily === "match-result" && outcome === "home-win" ? 0.7 : null,
  })) }] : [] });
}
