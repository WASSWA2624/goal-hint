export type ManageBetCodesAiEditorMatch = Readonly<{
  country: string | null;
  league: string;
  homeTeam: string;
  awayTeam: string;
  kickoffAt: string;
  marketFamily: string;
  selection: string;
  oddsDecimal: string | null;
}>;
export type ManageBetCodesAiEditorBookmaker = Readonly<{ key: string; name: string }>;

/** A structured prompt for the Manage Bet Codes AI Editor, retaining each source pick verbatim. */
export function manageBetCodesAiEditorJson(bookmaker: ManageBetCodesAiEditorBookmaker, matches: readonly ManageBetCodesAiEditorMatch[]): string {
  return JSON.stringify({
    instruction: "Create a booking code for these exact matches using the bookmaker specified by the bookmaker parameter. Do not add, remove, or substitute selections. Return a clear breakdown of every requested match as included or excluded, with the reason for each exclusion. Source odds are references only; use current bookmaker prices and report the resulting total odds.",
    bookmaker: bookmaker.key,
    bookmaker_name: bookmaker.name,
    matches: matches.map(match => ({
      country: match.country,
      league: match.league,
      home_team: match.homeTeam,
      away_team: match.awayTeam,
      kickoff: match.kickoffAt,
      market_family: match.marketFamily,
      selection: match.selection,
      source_odds_decimal: match.oddsDecimal,
    })),
  }, null, 2);
}
