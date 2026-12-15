import { adminRoute } from "../../../../server/admin/admin-http.ts";
import { readAdminOverview } from "../../../../server/admin/overview.ts";
import { getRuntimePolicy } from "../../../../server/config/runtime-policy.ts";
import { getShellInstant } from "../../../_components/shell-time.ts";
import { json } from "../../../../server/http/private-http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ services }) => {
  if (!services.database) return json({ error: "unavailable", message: "Admin overview is unavailable." }, 503);
  try {
    const snapshot = await readAdminOverview(services.database, await getShellInstant(),
      getRuntimePolicy().choices.competitionIds ?? []);
    if (!snapshot) return json({ error: "unavailable", message: "Admin overview is unavailable." }, 503);
    return json(snapshot);
  } catch {
    return json({ error: "unavailable", message: "Admin overview is unavailable." }, 503);
  }
}, { passiveSession: () => true });
