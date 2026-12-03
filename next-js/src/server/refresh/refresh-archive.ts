import "server-only";

import { evidenceSerialize } from "../evidence/evidence-input.ts";
import { requiresExactForecastProbabilities } from "../fallback/fallback-contract.ts";
import type { ForecastSourceReceipts } from "../fallback/source-receipts.ts";
import { refreshFail } from "./refresh-contract.ts";

/** Refresh receipts also contain nonnegative DECIMAL(38,0) cost amounts, including zero budget caps.
 * Identity and policy parsers apply their narrower bounds after this lossless archive decoding. */
export function refreshArchiveJson(value: unknown): unknown {
  try {
    return JSON.parse(typeof value === "string" ? value : JSON.stringify(value), (_key, child: unknown) => {
      if (child !== null && typeof child === "object" && "$evidenceInteger" in child) {
        if (Object.keys(child).length !== 1 || typeof child.$evidenceInteger !== "string" ||
          !/^(?:0|[1-9][0-9]{0,37})$/u.test(child.$evidenceInteger)) return refreshFail("unavailable");
        return BigInt(child.$evidenceInteger);
      }
      return child;
    });
  } catch { return refreshFail("unavailable"); }
}

function hasRoundedProviderReceipt(value: unknown): boolean {
  const receipt = value as ForecastSourceReceipts | null | undefined;
  return receipt?.["api-football"]?.percentageRounding !== undefined;
}
const exactFields = { candidate: requiresExactForecastProbabilities, baseline: requiresExactForecastProbabilities, sources: hasRoundedProviderReceipt };

/** Keep exact model and reconciled probabilities as text through native MySQL's JSON parser. */
export function encodeFallbackStage(value: unknown): unknown {
  const receipt = value as Record<string, unknown> | null;
  if (!receipt) return value;
  const archive = { ...receipt };
  for (const [field, needsExact] of Object.entries(exactFields)) {
    if (needsExact(receipt[field])) archive[field] = evidenceSerialize(receipt[field]);
  }
  return archive;
}

export function decodeFallbackStage(value: unknown): unknown {
  const receipt = value as Record<string, unknown> | null;
  if (!receipt) return value;
  const decoded = { ...receipt };
  for (const [field, needsExact] of Object.entries(exactFields)) {
    const encoded = receipt[field];
    if (typeof encoded !== "string") continue;
    const contents = refreshArchiveJson(encoded);
    if (!needsExact(contents) || evidenceSerialize(contents) !== encoded) return refreshFail("unavailable");
    decoded[field] = contents;
  }
  return decoded;
}
