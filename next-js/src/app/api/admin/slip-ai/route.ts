import { z } from "zod";
import { maxCharge, slipAiSchema } from "../../../../domain/slip-ai.ts";
import { adminRoute, readJsonBody } from "../../../../server/admin/admin-http.ts";
import { getRuntimePolicy } from "../../../../server/config/runtime-policy.ts";
import { json } from "../../../../server/http/private-http.ts";
import { readJson } from "../../../../server/predictor/openai-transport.ts";
import { countryPricingEnabled, workerSettingsEnabled } from "../../../../server/risk/rollout.ts";
import { aiRevision, aiUsage, budgetAllows } from "../../../../server/slips/ai-ledger.ts";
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
      return { ...current, previous, countries, groups, daily, monthly, held, window,
        credential: !!getRuntimePolicy().secrets.slipAiKey, ready: workerSettingsEnabled() && countryPricingEnabled() };
    }));
  } catch { return unavailable(); }
});

const change = z.strictObject({ revision: z.int().nonnegative(), settings: slipAiSchema,
  confirmUnlimited: z.boolean(), approveAssist: z.boolean(), test: z.boolean().optional() });
export const POST = adminRoute(async ({ request, services, owner }) => {
  if (!services.database) return unavailable();
  const data = await readJsonBody(request,32768);
  if ("refusal" in data) return data.refusal;
  const input = change.safeParse(data.body);
  if (!input.success) return json({ message: input.error.issues[0]?.message ?? "Invalid configuration." },400);
  const { revision, settings, confirmUnlimited, approveAssist, test } = input.data;
  try {
    if (test) {
      const key = getRuntimePolicy().secrets.slipAiKey;
      if (!key) return json({ message: "Server credential is absent." },409);
      const allowed = await services.database.query(async tx => {
        const current = await aiRevision(tx);
        return current.revision === revision && budgetAllows(current.settings,
          await aiUsage(tx,current.settings.timezone),maxCharge(settings));
      });
      if (!allowed) return json({ message: "Check saved limits and revision." },409);
      const signal = AbortSignal.timeout(5000);
      const res = await fetch("https://api.openai.com/v1/models/" + settings.model,
        { headers: { Authorization: "Bearer " + key.read() }, redirect: "error", signal, cache: "no-store" });
      const ok = res.ok && z.object({ id: z.literal(settings.model) }).safeParse(await readJson(res,32768,signal)).success;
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
