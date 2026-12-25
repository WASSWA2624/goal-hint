export type ManageBetCodesAiEditorMatch = Readonly<{
  fixtureId: string;
  country: string | null;
  league: string;
  homeTeam: string;
  awayTeam: string;
  kickoffAt: string;
  marketFamily: string;
  selection: string;
  line: number | null;
  oddsDecimal: string | null;
}>;

/** A structured prompt for the Manage Bet Codes AI Editor, retaining each source pick verbatim. */
export function manageBetCodesAiEditorJson(matches: readonly ManageBetCodesAiEditorMatch[]): string {
  return JSON.stringify({
    instruction: "Create a booking code for these exact matches on the bookmaker selected in the AI Editor. Do not add, remove, or substitute selections. Report any unavailable matches and their reasons before returning a partial code.",
    matches: matches.map(match => ({
      country: match.country,
      league: match.league,
      home_team: match.homeTeam,
      away_team: match.awayTeam,
      kickoff: match.kickoffAt,
      market_family: match.marketFamily,
      selection: match.selection,
      line: match.line,
      source_odds_decimal: match.oddsDecimal,
      source_fixture_id: match.fixtureId,
    })),
  }, null, 2);
}
