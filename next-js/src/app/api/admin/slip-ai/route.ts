import { z } from "zod";
import { effectiveAi, maxCharge, reconcileSchema, slipAiSchema, slipAiModelIds } from "../../../../domain/slip-ai.ts";
import { adminRoute, readJsonBody } from "../../../../server/admin/admin-http.ts";
import { getRuntimePolicy } from "../../../../server/config/runtime-policy.ts";
import { json } from "../../../../server/http/private-http.ts";
import { readJson } from "../../../../server/predictor/openai-transport.ts";
import { countryPricingEnabled, workerSettingsEnabled } from "../../../../server/risk/rollout.ts";
import { aiRevision, aiUsage, breakerUntil, budgetAllows, pendingBilling, reconcileBilling } from "../../../../server/slips/ai-ledger.ts";
import { bookingTargets } from "../../../../server/slips/bookmaker-targets.ts";
import { lockWorkerSettings } from "../../../../server/slips/worker-settings.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const unavailable = () => json({ message: "Review settings are unavailable. Check migrations and access." },503);
const conflict = () => json({ message: "Settings changed. Reload before continuing." },409);
export const GET = adminRoute(async ({ services }) => {
  if (!services.database) return unavailable();
  try {
    return json(await services.database.query(async tx => {
      const current = await aiRevision(tx);
      const previous = current.revision ? (await aiRevision(tx,current.revision)).settings : null;
      const countries = (await bookingTargets(tx)).map(t => t.country).filter(c => c !== "*");
      const { groups, daily, monthly, held, window } = await aiUsage(tx,current.settings.timezone);
      const pending = await pendingBilling(tx);
      const breakers = Object.fromEntries(await Promise.all(slipAiModelIds.map(async model =>
        [model, await breakerUntil(tx, model)] as const)));
      const history = await tx.selectionRiskAudit.findMany({ where: { kind: "scheduled" },
        orderBy: { id: "desc" }, take: 100, select: { details: true } });
      const summary = { reviews: 0, fallback: 0, shadow: 0, assisted: 0 };
      const schema = z.object({ details: z.object({ reviewAudit: z.array(z.object({ source: z.string() })) }) });
      for (const row of history) for (const audit of schema.safeParse(row.details).data?.details.reviewAudit ?? []) {
        summary.reviews++;
        if (audit.source === "local-fallback") summary.fallback++;
        if (audit.source === "local-shadow") summary.shadow++;
        if (audit.source === "ai-assisted") summary.assisted++;
      }
      return { ...current, previous, countries, groups, daily, monthly, held, window, pending, breakers, summary,
        credential: !!getRuntimePolicy().secrets.slipAiKey, ready: workerSettingsEnabled() && countryPricingEnabled() };
    }));
  } catch { return unavailable(); }
});

const change = z.strictObject({ revision: z.int().nonnegative(), settings: slipAiSchema,
  confirmUnlimited: z.boolean(), approveAssist: z.boolean(), test: z.boolean().optional(), country: z.string().regex(/^[A-Z]{2}$/u).optional() });
export const POST = adminRoute(async ({ request, services, owner }) => {
  if (!services.database) return unavailable();
  const data = await readJsonBody(request,32768);
  if ("refusal" in data) return data.refusal;
  const statement = z.strictObject({ reconcile: reconcileSchema }).safeParse(data.body);
  if (statement.success) {
    try {
      const saved = await services.database.transaction(tx => reconcileBilling(tx,owner.username,statement.data.reconcile),
        { isolationLevel: "ReadCommitted" });
      return saved ? json({ message: "Usage reconciled." }) : json({ message: "Request is no longer outstanding." },409);
    } catch { return unavailable(); }
  }
  const input = change.safeParse(data.body);
  if (!input.success) return json({ message: input.error.issues[0]?.message ?? "Invalid configuration." },400);
  const { revision, settings, confirmUnlimited, approveAssist, test } = input.data;
  try {
    if (test) {
      const key = getRuntimePolicy().secrets.slipAiKey;
      if (!key) return json({ message: "Server credential is absent." },409);
      const country = input.data.country ?? "";
      const candidate = effectiveAi(settings,country);
      const allowed = await services.database.query(async tx => {
        const current = await aiRevision(tx);
        const usage = await aiUsage(tx,current.settings.timezone);
        const cost = maxCharge(candidate);
        const caps = [current.settings.countries[country],settings.countries[country]];
        return current.revision === revision && budgetAllows(current.settings,usage,cost) && budgetAllows(settings,usage,cost) &&
          caps.every(cap => !cap || budgetAllows({ daily: cap.daily ?? null, monthly: cap.monthly ?? null }, usage.total(country), cost));
      });
      if (!allowed) return json({ message: "Check saved limits and revision." },409);
      const signal = AbortSignal.timeout(5000);
      const res = await fetch("https://api.openai.com/v1/models/" + candidate.model,
        { headers: { Authorization: "Bearer " + key.read() }, redirect: "error", signal, cache: "no-store" });
      const ok = res.ok && z.object({ id: z.literal(candidate.model) }).safeParse(await readJson(res,32768,signal)).success;
      return json({ message: ok ? "Model access confirmed. No generation requested." : "Model access could not be confirmed." },ok ? 200 : 502);
    }
    if (settings.enabled && (settings.daily === null || settings.monthly === null) && !confirmUnlimited)
      return json({ message: "Confirm unlimited spending periods." },400);
    if (settings.enabled && settings.mode === "assist" && !approveAssist)
      return json({ message: "Confirm production assistance." },400);
    if (/\b(?:sk-|Bearer\s)[\w-]{12,}/iu.test(settings.prompt))
      return json({ message: "Remove credentials from the instructions." },400);
    const result = await services.database.transaction(async tx => {
      await lockWorkerSettings(tx);
      const previous = await aiRevision(tx);
      if (previous.revision !== revision) return null;
      await tx.$executeRaw`INSERT INTO SlipAiRevision (actor,settings) VALUES (${owner.username},${JSON.stringify(settings)})`;
      const current = await aiRevision(tx);
      await tx.ownerAuditEvent.create({ data: { action: "slip-ai-saved", actor: owner.username, at: new Date(),
        targetType: "slip-ai", targetId: String(current.revision), details: { previous,current,approveAssist,confirmUnlimited } } });
      return current;
    }, { isolationLevel: "ReadCommitted" });
    return result ? json(result) : conflict();
  } catch { return test ? json({ message: "Connection test unavailable." },502) : unavailable(); }
});
