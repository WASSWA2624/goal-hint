import { z } from "zod";
import { automaticBestSlipBandLimit, scheduledBestSlipBands, type BestSlipOddsBand } from "./best-slip-odds-bands.ts";

export type WorkerPreview = {
  day: string; open: boolean; counts: Record<string, number>; picks: number; slips: number; distinct: number;
  longestMinutes: number; overlap: number; estimatedCredits: number; partial: boolean; reasons: string[];
};

export const workerCap = z.int().min(0).max(1_000_000).nullable();
// UI values are decimal strings. Persist integer hundredths and compare full
// products by cross multiplication, with no conversion through a display total.
export function parseBandPrice(raw: string) {
  const parts = /^([1-9]\d{0,5})(?:\.(\d{1,2}))?$/u.exec(raw);
  return parts ? Number(parts[1] + (parts[2] ?? "").padEnd(2, "0")) : NaN;
}
const bound = z.int().min(101).max(99_999_999);
export const workerBandSchema = z.strictObject({
  id: z.enum(scheduledBestSlipBands.map(b => b.id)), enabled: z.boolean(),
  lower: bound, upper: bound.nullable(), includeLower: z.boolean(), includeUpper: z.boolean(),
  priority: z.int().min(1).max(999), cap: workerCap,
}).refine(b => b.upper === null ? !b.includeUpper : b.upper > b.lower,
  "An upper bound must exceed the lower bound. An open range cannot include infinity.");
export type WorkerBand = z.infer<typeof workerBandSchema>;
const sorted = (bands: WorkerBand[]) => bands.filter(b => b.enabled).sort((a,b) => a.lower - b.lower);
export const workerSettingsSchema = z.strictObject({
  daily: workerCap, perRun: workerCap, countries: z.record(z.string().regex(/^[A-Z]{2}$/u), workerCap),
  overlap: z.int().min(0).max(50).nullable(), tolerance: z.number().min(0).max(100),
  bands: z.array(workerBandSchema).length(scheduledBestSlipBands.length),
}).superRefine(({ bands }, ctx) => {
  if (new Set(bands.map(b => b.id)).size !== bands.length)
    ctx.addIssue({ code: "custom", message: "Keep one row per odds band." });
  const active = sorted(bands);
  for (const [index, next] of active.entries()) {
    const prior = active[index - 1];
    if (!prior) continue;
    if (prior.upper === null || prior.upper > next.lower || prior.upper === next.lower && prior.includeUpper && next.includeLower)
      ctx.addIssue({ code: "custom", message: "Enabled ranges overlap. Only the highest range may be open." });
  }
});
export type WorkerSettings = z.infer<typeof workerSettingsSchema>;
export const defaultWorkerSettings: WorkerSettings = {
  daily: null, perRun: null, countries: {}, overlap: null, tolerance: 0.5,
  bands: scheduledBestSlipBands.map((b,i) => ({ id: b.id, enabled: true, lower: b.minimumTotal, upper: b.maximumTotal,
    includeLower: b.id !== "above-50", includeUpper: b.id === "20-50", priority: i + 1, cap: automaticBestSlipBandLimit })),
};
export const workerBandFor = (settings: WorkerSettings, storageId: BestSlipOddsBand) =>
  settings.bands.find(row => row.id === scheduledBestSlipBands.find(b => b.storageId === storageId)?.id);
export function bandLabel(band: WorkerBand) {
  const { lower, upper, includeLower, includeUpper } = band;
  return upper === null ? (includeLower ? "≥ " : "> ") + lower / 100 :
    (includeLower ? "[" : "(") + lower / 100 + ", " + upper / 100 + (includeUpper ? "]" : ")");
}
export function bandGaps(bands: WorkerBand[]) {
  const active = sorted(bands);
  if (!active.length) return ["All totals"];
  const gaps: string[] = [];
  for (const [index, next] of active.entries()) {
    const prior = active[index - 1];
    const lower = prior?.upper ?? 100;
    if (lower < next.lower || lower === next.lower && !prior?.includeUpper && !next.includeLower)
      gaps.push(bandLabel({ ...next, lower, upper: next.lower, includeLower: !!prior && !prior.includeUpper, includeUpper: !next.includeLower }));
  }
  const last = active.at(-1)!;
  if (last.upper !== null) gaps.push(bandLabel({ ...last, lower: last.upper, includeLower: !last.includeUpper, upper: null }));
  return gaps;
}
export function inWorkerBand(band: WorkerBand, product: bigint, denominator: bigint) {
  if (!band.enabled || denominator <= 0n) return false;
  const value = product * 100n, low = BigInt(band.lower) * denominator;
  const high = band.upper === null ? null : BigInt(band.upper) * denominator;
  return (value > low || value === low && band.includeLower) &&
    (high === null || value < high || value === high && band.includeUpper);
}
export function sharedFixtures(left: readonly string[], right: readonly string[]) {
  const ids = new Set(left);
  return [...new Set(right)].filter(id => ids.has(id)).length;
}
export function remainingCapacity(settings: WorkerSettings, band: WorkerBand, country: string,
  counts: { daily: number; band: number; country: number; run: number }) {
  const limits = { daily: settings.daily, band: band.enabled ? band.cap : 0, country: settings.countries[country] ?? null, run: settings.perRun };
  let remaining = Infinity, binding = "none";
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const cap = limits[key];
    if (cap !== null && cap - counts[key] < remaining) { remaining = cap - counts[key]; binding = key; }
  }
  return { remaining: Math.max(0, remaining), binding };
}
