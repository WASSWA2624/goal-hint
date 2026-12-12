// Each scoreline carries a percentage of one illustrative full-match distribution.
// Every market probability below uses this same distribution, including combinations.
const scorelines = [
  // Home goals, away goals, probability
  [0, 0, 6], [0, 1, 13], [0, 2, 14], [0, 3, 7], [0, 4, 3], [0, 5, 1],
  [1, 0, 4], [1, 1, 13], [1, 2, 14], [1, 3, 7], [1, 4, 3], [1, 5, 1],
  [2, 0, 1], [2, 1, 3], [2, 2, 4], [2, 3, 3],
  [3, 0, 1], [3, 1, 1], [3, 3, 1],
];

const homeWin = (home, away) => home > away;
const draw = (home, away) => home === away;
const awayWin = (home, away) => home < away;
const homeOrDraw = (home, away) => home >= away;
const drawOrAway = (home, away) => home <= away;
const homeOrAway = (home, away) => home !== away;
const matchGoals = (home, away) => home + away;
const homeGoals = (home) => home;
const awayGoals = (_home, away) => away;
const bothScore = (home, away) => home > 0 && away > 0;
const atLeastOneBlank = (home, away) => !bothScore(home, away);

// Both quoted decimal odds and confidence scores are illustrative inputs.
function forecast(outcome, matchesScore, confidenceScore, odds) {
  const probability = scorelines.reduce((sum, [home, away, weight]) =>
    sum + (matchesScore(home, away) ? weight : 0), 0);
  const confidence = confidenceScore >= 75 ? "High" : confidenceScore >= 60 ? "Medium" : "Low";
  return { outcome, probability, confidence, confidenceScore, odds };
}

function totalLine(line, goals, over, under) {
  return {
    label: `${line} goals`,
    rows: [
      forecast(`Under ${line}`, (home, away) => goals(home, away) < line, under.confidence, under.odds),
      forecast(`Over ${line}`, (home, away) => goals(home, away) > line, over.confidence, over.odds),
    ],
  };
}

function withMatchGoals(outcome, result, over, under) {
  return [
    forecast(`${outcome} and Over 2.5`, (home, away) => result(home, away) && matchGoals(home, away) > 2.5, over.confidence, over.odds),
    forecast(`${outcome} and Under 2.5`, (home, away) => result(home, away) && matchGoals(home, away) < 2.5, under.confidence, under.odds),
  ];
}

// English headings and selection copy follow the app's Markets filter dialog.
export const markets = [
  { id: "match-result", label: "Match result", groups: [{ rows: [
    forecast("Home Win", homeWin, 46, 9.40),
    forecast("Draw", draw, 62, 4.00),
    forecast("Away Win", awayWin, 82, 1.45),
  ] }] },
  { id: "double-chance", label: "Double chance", groups: [{ rows: [
    forecast("Home Or Draw", homeOrDraw, 63, 2.75),
    forecast("Draw Or Away", drawOrAway, 89, 1.08),
    forecast("Home Or Away", homeOrAway, 80, 1.27),
  ] }] },
  { id: "match-goals", label: "Match goals", groups: [
    totalLine(1.5, matchGoals, { confidence: 83, odds: 1.27 }, { confidence: 62, odds: 4.15 }),
    totalLine(2.5, matchGoals, { confidence: 73, odds: 1.97 }, { confidence: 76, odds: 1.88 }),
    totalLine(3.5, matchGoals, { confidence: 60, odds: 4.00 }, { confidence: 82, odds: 1.24 }),
  ] },
  { id: "both-teams-to-score", label: "Both teams to score", groups: [{ rows: [
    forecast("Yes", bothScore, 71, 1.90),
    forecast("No", atLeastOneBlank, 72, 1.90),
  ] }] },
  { id: "home-team-goals", label: "Home team goals", groups: [
    totalLine(0.5, homeGoals, { confidence: 73, odds: 1.70 }, { confidence: 66, odds: 2.16 }),
    totalLine(1.5, homeGoals, { confidence: 54, odds: 6.70 }, { confidence: 86, odds: 1.13 }),
  ] },
  { id: "away-team-goals", label: "Away team goals", groups: [
    totalLine(0.5, awayGoals, { confidence: 87, odds: 1.11 }, { confidence: 51, odds: 7.60 }),
    totalLine(1.5, awayGoals, { confidence: 76, odds: 1.65 }, { confidence: 68, odds: 2.27 }),
  ] },
  { id: "double-chance-total-goals", label: "Double chance and total goals 2.5", groups: [{ rows: [
    ...withMatchGoals("Home Or Draw", homeOrDraw, { confidence: 50, odds: 9.40 }, { confidence: 61, odds: 4.00 }),
    ...withMatchGoals("Draw Or Away", drawOrAway, { confidence: 72, odds: 2.15 }, { confidence: 73, odds: 2.10 }),
    ...withMatchGoals("Home Or Away", homeOrAway, { confidence: 69, odds: 2.18 }, { confidence: 64, odds: 3.00 }),
  ] }] },
  { id: "match-result-total-goals", label: "Match result and total goals 2.5", groups: [{ rows: [
    ...withMatchGoals("Home Win", homeWin, { confidence: 43, odds: 18.00 }, { confidence: 44, odds: 19.00 }),
    ...withMatchGoals("Draw", draw, { confidence: 42, odds: 18.75 }, { confidence: 59, odds: 5.05 }),
    ...withMatchGoals("Away Win", awayWin, { confidence: 71, odds: 2.50 }, { confidence: 64, odds: 3.55 }),
  ] }] },
];
