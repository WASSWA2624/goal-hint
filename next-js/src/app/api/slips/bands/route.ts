import { bestSlipsBrowseBands } from "../../../../domain/best-slip-odds-bands.ts";
import { bandLabel } from "../../../../domain/worker-settings.ts";
import { getDatabase } from "../../../../server/database/client.ts";
import { json } from "../../../../server/http/private-http.ts";
import { workerSettingsEnabled } from "../../../../server/risk/rollout.ts";
import { readWorkerSettings } from "../../../../server/slips/worker-settings.ts";

export async function GET() {
  if (!workerSettingsEnabled()) return json({ bands: bestSlipsBrowseBands.map(({ id, label }) => ({ id, label })) });
  try {
    const { settings, revision } = await getDatabase().query(readWorkerSettings);
    return json({ revision, bands: settings.bands.filter(band => band.enabled).map(band => ({ id: band.id, label: bandLabel(band) })) });
  } catch { return json({ message: "Odds bands are unavailable." }, 503); }
}
