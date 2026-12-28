import "server-only";

import { automaticBestSlipBandLimit, bestSlipBrowseStorageBands, scheduledBestSlipBands, type BestSlipOddsBand } from "../../domain/best-slip-odds-bands.ts";
import type { ReportingDate } from "../../domain/calendar.ts";
import type { Prisma } from "../generated/prisma/client.ts";

/** Count the entire public band, including older above-50 publications. */
export async function automaticBandPublishedCount(tx: Prisma.TransactionClient, day: ReportingDate, band: BestSlipOddsBand) {
  return tx.publishedSlip.count({ where: { publication: { eatDate: new Date(day), oddsBand: { in: automaticStorageBands(band) } } } });
}

export function automaticStorageBands(band: BestSlipOddsBand) {
  const publicBand = scheduledBestSlipBands.find(item => item.storageId === band);
  if (!publicBand) throw new RangeError("Unknown automatic band.");
  return [...bestSlipBrowseStorageBands(publicBand.id)];
}

export const automaticBandRemaining = (published: number) => Math.max(0, automaticBestSlipBandLimit - published);
