import { z } from "zod";

// Standard global Responses rates, in billionths of a USD per token.
// See docs/slip-ai.md for source, context ceiling and review procedure.
export const slipAiModels = {
  "gpt-6-luna": { input: 100, cached: 10, write: 125, output: 500 },
  "gpt-6-sol": { input: 2000, cached: 200, write: 2500, output: 10000 },
};
export const slipAiEfforts = ["default", "none", "low", "medium", "high", "xhigh", "max"] as const;
export const slipAiModelIds = ["gpt-6-luna", "gpt-6-sol"] as const;
const cap = z.int().min(0).max(1_000_000).nullable();
const stage = z.strictObject({
  enabled: z.boolean(), review: z.boolean(), propose: z.boolean(), model: z.enum(slipAiModelIds),
  effort: z.enum(slipAiEfforts), daily: cap, monthly: cap,
});
const timezone = z.string().min(1).max(64).refine(zone => {
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; }
}, "Enter a valid billing time zone.");
export const slipAiSchema = z.strictObject({
  ...stage.shape, timezone, mode: z.enum(["shadow", "assist"]), processing: z.enum(["grouped", "batch"]),
  fixtures: z.int().min(1).max(100), maxInput: z.int().min(2048).max(100000), maxOutput: z.int().min(128).max(8192),
  timeout: z.int().min(1).max(30), retries: z.int().min(0).max(2), concurrency: z.int().min(1).max(4),
  prompt: z.string().trim().min(1).max(2000), countries: z.record(z.string().regex(/^[A-Z]{2}$/u), stage.partial()),
}).refine(s => !s.enabled || s.review || s.propose, "Enable at least one AI stage.");
export type SlipAiSettings = z.infer<typeof slipAiSchema>;
export const defaultSlipAi: SlipAiSettings = {
  enabled: false, review: true, propose: true, model: "gpt-6-luna", effort: "default",
  daily: null, monthly: 1000, timezone: "Africa/Kampala", mode: "shadow", processing: "grouped",
  fixtures: 75, maxInput: 32000, maxOutput: 2048, timeout: 8, retries: 0, concurrency: 1,
  prompt: "Prefer stronger evidence, conservative joint probability and compact kickoff groups. Do not chase odds or add unnecessary legs.",
  countries: {},
};
export function effectiveAi(settings: SlipAiSettings, country: string) {
  const override = settings.countries[country];
  return { ...settings, model: override?.model ?? settings.model, effort: override?.effort ?? settings.effort,
    enabled: settings.enabled && override?.enabled !== false,
    review: settings.review && override?.review !== false, propose: settings.propose && override?.propose !== false };
}
export type TokenUsage = { input: number; cached: number; write: number; output: number; reasoning: number };
export function nanoCost(model: SlipAiSettings["model"], usage: TokenUsage) {
  const rates = slipAiModels[model];
  if (!Object.values(usage).every(x => Number.isSafeInteger(x) && x >= 0) ||
      usage.input < usage.cached + usage.write || usage.output < usage.reasoning) throw new RangeError("Invalid usage.");
  return (usage.input - usage.cached - usage.write) * rates.input + usage.cached * rates.cached +
    usage.write * rates.write + usage.output * rates.output;
}
export const maxCharge = (settings: SlipAiSettings) =>
  settings.maxInput * slipAiModels[settings.model].write + settings.maxOutput * slipAiModels[settings.model].output;

export function billingPeriod(now: number, zone: string) {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  const day = fmt.format(now), month = day.slice(0, 7);
  // Find the actual instant of a local calendar change even across DST.
  function edge(size: number, forward: boolean) {
    const label = day.slice(0, size), span = (size === 7 ? 33 : 2) * 86400000;
    let lo = forward ? now : now - span, hi = forward ? now + span : now;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if ((fmt.format(mid).slice(0, size) === label) === forward) lo = mid;
      else hi = mid;
    }
    return hi;
  }
  return { day, month, fromDay: edge(10, false), fromMonth: edge(7, false), nextDay: edge(10, true), nextMonth: edge(7, true) };
}
