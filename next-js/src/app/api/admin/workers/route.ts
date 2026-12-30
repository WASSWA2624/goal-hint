import { z } from "zod";
import { adminRoute, readJsonBody } from "../../../../server/admin/admin-http.ts";
import { json } from "../../../../server/http/private-http.ts";
import { workerSettingsSchema } from "../../../../domain/worker-settings.ts";
import { lockWorkerSettings, readWorkerSettings } from "../../../../server/slips/worker-settings.ts";
import { workerSettingsEnabled, contextMode, countryPricingEnabled } from "../../../../server/risk/rollout.ts";
import { publicOddsEnabled } from "../../../../server/odds/public-odds-policy.ts";
import { bestSlipPublicationHour } from "../../../../domain/best-slip-publication-hour.ts";
import { previewWorker } from "../../../../server/slips/worker-preview.ts";
import { bookingTargets } from "../../../../server/slips/bookmaker-targets.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const unavailable = () => json({ message: "Worker settings are unavailable. Check the settings migration and database grants." }, 503);

export const GET = adminRoute(async ({ services }) => {
  if (!services.database) return unavailable();
  try {
    return json(await services.database.query(async tx => {
      const { settings, revision } = await readWorkerSettings(tx);
      const previous = await tx.$queryRaw<{ settings: unknown }[]>`
        SELECT settings FROM WorkerSettingsRevision WHERE revision < ${revision} ORDER BY revision DESC LIMIT 1`;
      const prior = previous[0]?.settings;
      const targets = (await bookingTargets(tx)).map(({ country, name, legLimit }) => ({ country, name, legLimit }));
      const counts = await tx.automaticBooking.groupBy({ by: ["state"], where: { footballDay: new Date(bestSlipPublicationHour(Date.now()).day) },
        _count: { _all: true } });
      return { settings, revision, active: workerSettingsEnabled(), context: contextMode(), pricing: countryPricingEnabled(), targets,
        counts: Object.fromEntries(counts.map(row => [row.state, row._count._all])),
        previous: prior ? workerSettingsSchema.parse(typeof prior === "string" ? JSON.parse(prior) : prior) : null };
    }));
  } catch { return unavailable(); }
});

const input = z.strictObject({ revision: z.int().nonnegative(), settings: workerSettingsSchema, preview: z.literal(true).optional() });
export const POST = adminRoute(async ({ services, request, owner }) => {
  if (!services.database) return unavailable();
  const data = await readJsonBody(request, 32768);
  if ("refusal" in data) return data.refusal;
  const parsed = input.safeParse(data.body);
  if (!parsed.success) return json({ message: parsed.error.issues[0]?.message ?? "Invalid worker settings." }, 400);
  const { revision, settings } = parsed.data;
  try {
    if (parsed.data.preview) {
      if (!publicOddsEnabled()) return json({ message: "Preview requires permission to display odds." }, 403);
      const latest = await services.database.query(readWorkerSettings);
      if (revision !== latest.revision) return json({ message: "Reload the current settings before previewing." }, 409);
      return json(await previewWorker(services.database, { revision, settings }, request.signal));
    }
    const saved = await services.database.transaction(async tx => {
      await lockWorkerSettings(tx);
      const previous = await readWorkerSettings(tx);
      if (previous.revision !== revision) return null;
      await tx.$executeRaw`INSERT INTO WorkerSettingsRevision (actor,settings) VALUES (${owner.username},${JSON.stringify(settings)})`;
      const current = await readWorkerSettings(tx);
      await tx.ownerAuditEvent.create({ data: { action: "worker-settings-saved", actor: owner.username, at: new Date(),
        targetType: "worker-settings", targetId: String(current.revision), details: { previous, current } } });
      return current;
    }, { isolationLevel: "ReadCommitted" });
    return saved ? json(saved) : json({ message: "Another administrator saved changes. Reload the settings." }, 409);
  } catch { return unavailable(); }
});
