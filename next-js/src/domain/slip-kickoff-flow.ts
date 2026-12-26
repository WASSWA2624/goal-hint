import type { BuiltSlip } from "./slip-builder.ts";

export type SlipKickoffWindow = Readonly<{ start: number; end: number }>;
export const slipKickoffIntervalMs = 30 * 60_000;

export type SlipKickoffProximity = Readonly<{ largestGap: number; span: number; first: number; last: number }>;
export type SlipGenerationPriority = Readonly<{
  probability: number;
  oddsProduct: bigint;
  oddsDenominator: bigint;
  matchCount: number;
  kickoff: SlipKickoffProximity;
}>;

/** Builder ordering. Published Best Slips use their own quality and evidence rules. */
export function compareSlipGenerationPriority(left: SlipGenerationPriority, right: SlipGenerationPriority): number {
  const odds = left.oddsProduct * right.oddsDenominator - right.oddsProduct * left.oddsDenominator;
  return right.probability - left.probability || (odds > 0n ? -1 : odds < 0n ? 1 : 0)
    || left.matchCount - right.matchCount || left.kickoff.largestGap - right.kickoff.largestGap
    || left.kickoff.span - right.kickoff.span || left.kickoff.last - right.kickoff.last
    || left.kickoff.first - right.kickoff.first;
}

export function slipKickoffProximity(selections: readonly Readonly<{ kickoffAt: number }>[]): SlipKickoffProximity {
  const first = selections[0]!.kickoffAt;
  let previous = first, last = first, largestGap = 0;
  for (let index = 1; index < selections.length; index++) {
    const kickoffAt = selections[index]!.kickoffAt;
    largestGap = Math.max(largestGap, kickoffAt - previous);
    previous = kickoffAt;
    last = kickoffAt;
  }
  return { largestGap, span: last - first, first, last };
}

export type SuccessiveKickoffSearchResult<TSlip> = Readonly<{
  slip?: TSlip;
  searchLimited?: boolean;
  timedOut?: boolean;
  stop?: boolean;
}>;

/**
 * Repeatedly search the earliest window that still has unused fixtures. Each search starts with that
 * window and widens by one 30-minute window until it finds a slip or exhausts the remaining slate.
 */
export function buildSuccessiveKickoffSlips<TSelection,
  TSlip extends Readonly<{ selections: readonly Readonly<{ fixtureId: string; kickoffAt: number }>[] }>>(
  selections: readonly TSelection[], options: Readonly<{
    kickoffAt: (selection: TSelection) => number;
    fixtureId: (selection: TSelection) => string;
    origin?: number;
    initialUsedFixtures?: ReadonlySet<string>;
    reuseFixtures?: boolean;
    slipIdentity?: (slip: TSlip) => string;
    maximumSlips: number;
    maximumSlipsPerAnchor?: number;
    maximumWindowCount?: number;
    hasTime?: () => boolean;
    buildBest: (pool: readonly TSelection[], anchorStart: number, throughExclusive: number,
      seenSlipIdentities: ReadonlySet<string>) => SuccessiveKickoffSearchResult<TSlip>;
  }>) {
  const groups = groupSlipKickoffs(selections, options.kickoffAt, options.origin);
  const starts = [...groups.keys()].sort((left, right) => left - right);
  const exhaustedAnchors = new Set<number>(), usedFixtures = new Set(options.initialUsedFixtures);
  const seenSlipIdentities = new Set<string>();
  const slipsPerAnchor = new Map<number, number>();
  const slips: { anchorStart: number; slip: TSlip }[] = [];
  let searchLimited = false, timedOut = false, stop = false;
  const lastStart = starts.at(-1);

  while (slips.length < options.maximumSlips && !stop) {
    if (options.hasTime?.() === false) { timedOut = true; break; }
    const anchorStart = starts.find(start => !exhaustedAnchors.has(start)
      && (slipsPerAnchor.get(start) ?? 0) < (options.maximumSlipsPerAnchor ?? Number.POSITIVE_INFINITY)
      && groups.get(start)!.some(selection => options.reuseFixtures || !usedFixtures.has(options.fixtureId(selection))));
    if (anchorStart === undefined || lastStart === undefined) break;

    let found = false;
    const throughLimit = Math.min(lastStart + slipKickoffIntervalMs,
      anchorStart + (options.maximumWindowCount ?? Number.POSITIVE_INFINITY) * slipKickoffIntervalMs);
    const pool: TSelection[] = [];
    for (const start of starts) {
      if (start < anchorStart) continue;
      const throughExclusive = start + slipKickoffIntervalMs;
      if (throughExclusive > throughLimit) break;
      if (options.hasTime?.() === false) { timedOut = true; stop = true; break; }
      const additions = groups.get(start)!.filter(selection => options.reuseFixtures || !usedFixtures.has(options.fixtureId(selection)));
      if (!additions.length) continue;
      pool.push(...additions);

      const result = options.buildBest(pool, anchorStart, throughExclusive, seenSlipIdentities);
      searchLimited ||= result.searchLimited === true;
      timedOut ||= result.timedOut === true;
      if (result.slip) {
        const selected = result.slip.selections;
        const poolFixtures = new Set(pool.map(options.fixtureId));
        if (selected.length && selected.every(({ fixtureId }) => poolFixtures.has(fixtureId)
          && (options.reuseFixtures || !usedFixtures.has(fixtureId)))
          && new Set(selected.map(({ fixtureId }) => fixtureId)).size === selected.length) {
          slips.push({ anchorStart, slip: result.slip });
          slipsPerAnchor.set(anchorStart, (slipsPerAnchor.get(anchorStart) ?? 0) + 1);
          if (options.reuseFixtures) {
            if (options.slipIdentity) seenSlipIdentities.add(options.slipIdentity(result.slip));
          } else selected.forEach(({ fixtureId }) => usedFixtures.add(fixtureId));
          found = true;
        }
        stop ||= result.stop === true || timedOut;
        break;
      }
      if (result.stop || timedOut) { stop = true; break; }
    }
    if (!found && !stop) exhaustedAnchors.add(anchorStart);
  }

  return { slips, usedFixtures, exhaustedAnchors, windows: groups, searchLimited, timedOut };
}

export function slipKickoffWindowStart(kickoffAt: number, origin = 0): number {
  return origin + Math.floor((kickoffAt - origin) / slipKickoffIntervalMs) * slipKickoffIntervalMs;
}

export function groupSlipKickoffs<T>(items: readonly T[], kickoffAt: (item: T) => number, origin = 0): Map<number, T[]> {
  const windows = new Map<number, T[]>();
  for (const item of items) {
    const start = slipKickoffWindowStart(kickoffAt(item), origin);
    const group = windows.get(start);
    if (group) group.push(item);
    else windows.set(start, [item]);
  }
  return windows;
}

/** Built slip legs are already in kickoff order. */
export function slipKickoffWindow(slip: BuiltSlip): SlipKickoffWindow {
  return { start: slip.selections[0]!.kickoffAt, end: slip.selections.at(-1)!.kickoffAt };
}

export function compareKickoffWindows(left: SlipKickoffWindow, right: SlipKickoffWindow): number {
  return left.start - right.start || left.end - right.end;
}

/** Total time in the windows beyond their union. Joining at one kickoff adds no overlap. */
export function kickoffOverlap(windows: readonly SlipKickoffWindow[]): number {
  let end = -Infinity, overlap = 0;
  for (const window of [...windows].sort(compareKickoffWindows)) {
    overlap += Math.max(0, Math.min(end, window.end) - window.start);
    end = Math.max(end, window.end);
  }
  return overlap;
}
