import { adminRoute, readJsonBody } from "../../../../server/admin/admin-http.ts";
import { json } from "../../../../server/http/private-http.ts";
import { readRiskPolicy } from "../../../../server/risk/risk-service.ts";
import { contextMode } from "../../../../server/risk/rollout.ts";
import { riskPolicySchema } from "../../../../domain/risk-policy.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const unavailable = () => json({ message: "Risk settings are unavailable." }, 503);

export const GET = adminRoute(async ({ services }) => {
  if (!services.database) return unavailable();
  try {
    return json(await services.database.query(async tx => ({ ...await readRiskPolicy(tx), mode: contextMode(),
      competitions: await tx.footballCompetition.findMany({ where: { name: { not: null } },
        orderBy: [{ country: "asc" }, { name: "asc" }], select: { id: true, name: true, country: true } }) })));
  } catch { return unavailable(); }
});

export const POST = adminRoute(async ({ services, request, owner }) => {
  if (!services.database) return unavailable();
  const input = await readJsonBody(request, 32768);
  if ("refusal" in input) return input.refusal;
  const parsed = riskPolicySchema.safeParse(input.body.policy);
  if (!parsed.success) return json({ message: "Check the risk limits and market settings." }, 400);
  try {
    const saved = await services.database.transaction(async tx => {
      const latest = await readRiskPolicy(tx);
      if (latest.revision !== input.body.revision) return null;
      const policy = parsed.data;
      const row = await tx.riskPolicyRevision.create({ data: { actor: owner.username, policy } });
      await tx.ownerAuditEvent.create({ data: { actor: owner.username, at: row.createdAt, action: "risk-policy-saved",
        targetType: "risk-policy", targetId: String(row.revision), details: { revision: row.revision } } });
      return { policy, revision: row.revision };
    }, { isolationLevel: "Serializable" });
    return saved ? json(saved) : json({ message: "Another administrator saved changes. Reload before editing." }, 409);
  } catch { return unavailable(); }
});
