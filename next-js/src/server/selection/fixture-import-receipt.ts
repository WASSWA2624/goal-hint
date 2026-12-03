import "server-only";

import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { API_FOOTBALL_CONTRACT_VERSION } from "../football/api-football-contract.ts";

export function verifiedFixturePage(provenance: unknown, expected: Readonly<Record<string, string>>, retrievedAt: number, completeEmpty = false) {
  if (!Array.isArray(provenance) || provenance.length !== 1) return false;
  const [page] = provenance;
  return page?.provider === "api-football" && page.endpoint === "fixtures" && page.contractVersion === API_FOOTBALL_CONTRACT_VERSION &&
    page.retrievedAt === retrievedAt && page.fromCache === false && page.currentPage === 1 &&
    (page.totalPages === 1 || completeEmpty && page.totalPages === 0) &&
    evidenceFingerprint(page.requestParameters ?? null) === evidenceFingerprint({ ...expected, timezone: "Africa/Kampala" });
}

export function verifiedFixtureDatePage(receipt: Readonly<{
  provenance: unknown; observedAt: Date; status: string; receivedCount: number; importedCount: number; rejectedCount: number;
}>, date: string) {
  const completeEmpty = receipt.status === "complete" && receipt.receivedCount === 0 && receipt.importedCount === 0 && receipt.rejectedCount === 0;
  return verifiedFixturePage(receipt.provenance, { date }, receipt.observedAt.getTime(), completeEmpty);
}
