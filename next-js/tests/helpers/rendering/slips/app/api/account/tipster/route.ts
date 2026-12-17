export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({
    application: { status: "approved" },
    profile: { id: "AA0001" },
    drafts: [],
    allowance: { publishedToday: 0, dailyLimit: 3 },
    pricing: { minimumPriceUgx: 0, maximumPriceUgx: 100_000, priceIncrementUgx: 500 },
  });
}
