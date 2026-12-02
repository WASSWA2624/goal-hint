import { SlipCriteriaError, type SlipCriteria } from "./slip-builder.ts";
import { slipMarketFamilies, slipTeamGoalMode, slipTeamGoalSelections, slipTeamGoalSides,
  type SlipMarketFamily, type SlipMarketSelection, type SlipTeamGoalSide } from "./slip-markets.ts";

type Markets = Pick<SlipCriteria, "markets" | "outcomes" | "automaticTeamGoals">;
type Outcomes = NonNullable<Markets["outcomes"]>;

export type SlipMarketFilterDraft = Readonly<{
  markets: Markets["markets"];
  /** Manual choices remain here while their category is Automatic. */
  outcomes: Outcomes;
  automatic: readonly SlipMarketFamily[];
  /** A saved mixed-mode Team goals filter retains its individual Automatic side. */
  automaticTeamGoals: readonly SlipTeamGoalSide[];
}>;

export function slipMarketFilterDraft({ markets, outcomes = {}, automaticTeamGoals = [] }: Markets): SlipMarketFilterDraft {
  // An explicit choice takes precedence over a previously Automatic side in a native submission.
  const teamOutcomes = outcomes["team-goals"];
  const effectiveSides = automaticTeamGoals.filter(side => !teamOutcomes?.some(choice => slipTeamGoalSelections(side).includes(choice)));
  const teamAutomatic = slipTeamGoalSides.every(side => slipTeamGoalMode(teamOutcomes, effectiveSides, side) === "automatic");
  const automatic = slipMarketFamilies.filter(family => family === "team-goals" ? teamAutomatic : !outcomes[family]?.length);
  return { markets, outcomes, automatic, automaticTeamGoals: teamAutomatic ? [] : effectiveSides };
}

export function setSlipMarketAutomatic(draft: SlipMarketFilterDraft, family: SlipMarketFamily, automatic: boolean): SlipMarketFilterDraft {
  return { ...draft, automatic: slipMarketFamilies.filter(value => value === family ? automatic : draft.automatic.includes(value)),
    automaticTeamGoals: family === "team-goals" ? [] : draft.automaticTeamGoals };
}

export function toggleSlipMarket(draft: SlipMarketFilterDraft, family: SlipMarketFamily): SlipMarketFilterDraft {
  const markets = draft.markets.includes(family) ? draft.markets.filter(value => value !== family) : [...draft.markets, family];
  const outcomes = { ...draft.outcomes };
  delete outcomes[family];
  return { ...setSlipMarketAutomatic(draft, family, true), markets, outcomes };
}

export function setSlipMarketOutcome(draft: SlipMarketFilterDraft, family: SlipMarketFamily, selection: SlipMarketSelection,
  checked: boolean): SlipMarketFilterDraft {
  const previous = draft.outcomes[family] ?? [];
  const choices = checked ? [...new Set([...previous, selection])] : previous.filter(value => value !== selection);
  const automatic = draft.automatic.filter(value => value !== family);
  // Editing one side of a legacy mixed preset leaves the other side's existing mode intact.
  const automaticTeamGoals = family === "team-goals" ? draft.automaticTeamGoals.filter(side => !slipTeamGoalSelections(side).includes(selection))
    : draft.automaticTeamGoals;
  return { ...draft, automatic, outcomes: { ...draft.outcomes, [family]: choices }, automaticTeamGoals };
}

function activeTeamAutomaticSides(draft: SlipMarketFilterDraft): readonly SlipTeamGoalSide[] {
  if (!draft.markets.includes("team-goals")) return [];
  return draft.automatic.includes("team-goals") ? slipTeamGoalSides : draft.automaticTeamGoals;
}

function manualGroupOutcomes(draft: SlipMarketFilterDraft, family: SlipMarketFamily): readonly SlipMarketSelection[] {
  if (draft.automatic.includes(family)) return [];
  const choices = draft.outcomes[family] ?? [];
  return family === "team-goals" ? choices.filter(choice =>
    !draft.automaticTeamGoals.some(side => slipTeamGoalSelections(side).includes(choice))) : choices;
}

function updateMarketMembership(draft: SlipMarketFilterDraft, family: SlipMarketFamily): SlipMarketFilterDraft {
  const active = draft.automatic.includes(family) || manualGroupOutcomes(draft, family).length > 0 ||
    (family === "team-goals" && draft.automaticTeamGoals.length > 0);
  return { ...draft, markets: slipMarketFamilies.filter(value => value === family ? active : draft.markets.includes(value)) };
}

export function setSlipMarketGroupAutomatic(draft: SlipMarketFilterDraft, family: SlipMarketFamily, checked: boolean,
  side?: SlipTeamGoalSide): SlipMarketFilterDraft {
  if (!side || family !== "team-goals") return updateMarketMembership(setSlipMarketAutomatic(draft, family, checked), family);
  const previous = activeTeamAutomaticSides(draft);
  const automaticSides = slipTeamGoalSides.filter(value => value === side ? checked : previous.includes(value));
  const allAutomatic = automaticSides.length === slipTeamGoalSides.length;
  return updateMarketMembership({ ...setSlipMarketAutomatic(draft, family, allAutomatic),
    automaticTeamGoals: allAutomatic ? [] : automaticSides }, family);
}

export function setSlipMarketGroupOutcomes(draft: SlipMarketFilterDraft, family: SlipMarketFamily, selections: readonly SlipMarketSelection[],
  checked: boolean, side?: SlipTeamGoalSide): SlipMarketFilterDraft {
  if (selections.length === 0) return draft;
  const previous = draft.outcomes[family] ?? [];
  const choices = checked ? [...new Set([...previous, ...selections])] : previous.filter(choice => !selections.includes(choice));
  return setSlipMarketGroupAutomatic({ ...draft, outcomes: { ...draft.outcomes, [family]: choices } }, family, false, side);
}

export function activeSlipMarketOutcomes(draft: SlipMarketFilterDraft): Outcomes {
  const { markets } = draft;
  return Object.fromEntries(markets.flatMap(family => {
    const choices = manualGroupOutcomes(draft, family);
    return choices.length ? [[family, choices]] : [];
  }));
}

/** Use the existing active criteria format for Apply, Build and preset writes. */
export function setSlipMarketFilterParameters(parameters: URLSearchParams, draft: SlipMarketFilterDraft) {
  if (!draft.markets.length) throw new SlipCriteriaError("markets", "invalid-market");
  const outcomes = activeSlipMarketOutcomes(draft);
  const automaticSides = draft.markets.includes("team-goals") ? draft.automaticTeamGoals : [];
  for (const family of draft.markets) {
    if (!draft.automatic.includes(family) && !outcomes[family]?.length && !(family === "team-goals" && automaticSides.length)) {
      throw new SlipCriteriaError("outcomes", "invalid-pick");
    }
  }
  parameters.set("markets", draft.markets.join(","));
  for (const family of slipMarketFamilies) {
    const key = `picks.${family}`, choices = outcomes[family];
    if (choices) parameters.set(key, choices.join(","));
    else parameters.delete(key);
  }
  if (automaticSides.length) parameters.set("auto.team-goals", automaticSides.join(","));
  else parameters.delete("auto.team-goals");
}
