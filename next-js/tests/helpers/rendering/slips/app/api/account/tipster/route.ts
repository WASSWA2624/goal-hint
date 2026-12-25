export const dynamic = "force-dynamic";

export function GET(request: Request) {
  if (new URL(request.url).searchParams.get("scope") === "builder") return Response.json({
    role: "publisher",
    profile: { id: "AA0001", publishingDisabled: false },
    allowance: { publishedToday: 0, dailyLimit: 3 },
    pricing: { minimumPriceUgx: 0, maximumPriceUgx: 100_000, priceIncrementUgx: 500 },
  });
  return Response.json({
    application: { status: "approved" },
    profile: { id: "AA0001" },
    drafts: [],
    allowance: { publishedToday: 0, dailyLimit: 3 },
    pricing: { minimumPriceUgx: 0, maximumPriceUgx: 100_000, priceIncrementUgx: 500 },
  });
}
