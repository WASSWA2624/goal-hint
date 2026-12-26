import "server-only";

import { slipBookmakerCodesSchema } from "../../domain/bookmaker-codes.ts";
import { writeOwnerAudit } from "../admin/audit.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { saveSlipBookmakerCodes, slipBookmakerCodes } from "./bookmaker-codes.ts";
import { BookmakerError } from "./bookmakers.ts";

export async function updateGoalHintSlipCodes(database: DatabaseRuntime, actor: string, inputId: unknown, input: unknown) {
  const values = slipBookmakerCodesSchema.safeParse(input);
  if (typeof inputId !== "string" || !/^[a-f0-9]{64}$/u.test(inputId) || !values.success) throw new RangeError("Enter one code per bookmaker.");
  return database.transaction(async tx => {
    const [row] = await tx.$queryRaw<{ id: string; at: Date }[]>`SELECT id, UTC_TIMESTAMP(3) AS at FROM PublishedSlip WHERE id=${inputId} FOR UPDATE`;
    if (!row || await tx.automaticBooking.findUnique({ where: { slipId: inputId }, select: { slipId: true } })) throw new BookmakerError("Slip unavailable.");
    const upcoming = await tx.publishedSlipLeg.count({ where: { slipId: row.id,
      fixture: { kickoff: { gt: row.at }, status: "scheduled", OR: [
        { lifecycleState: null }, { lifecycleState: { is: { actualStartedAt: null, issue: null } } },
      ] } } });
    const slip = { kind: "goalhint", id: row.id } as const;
    const changes = await saveSlipBookmakerCodes(tx, slip, values.data, row.at, upcoming > 0);
    await writeOwnerAudit(tx, { at: row.at, actor, action: "goal_hint_slip_codes_changed", targetType: "goal-hint-slip", targetId: row.id, details: changes });
    return { codes: await slipBookmakerCodes(tx, slip) };
  }, { isolationLevel: "ReadCommitted" });
}
