import "server-only";

import { communicationSettingsSchema, defaultCommunicationSettings, type CommunicationSettings } from "../../domain/communications.ts";
import type { Prisma } from "../generated/prisma/client.ts";

type SettingsReader = Pick<Prisma.TransactionClient, "communicationSettings">;

export async function readCommunicationSettings(client: SettingsReader): Promise<CommunicationSettings> {
  const row = await client.communicationSettings.findUnique({ where: { id: 1 },
    select: { enabled: true, gapSeconds: true, registeredAdIntervalHours: true, guestAdLimitPerVisit: true } });
  return row ? communicationSettingsSchema.parse(row) : defaultCommunicationSettings;
}

/** Share the same database read barrier with Community and the management review. */
export async function lockCommunicationSettings(tx: Prisma.TransactionClient, mode: "read" | "write") {
  if (mode === "read") await tx.$queryRaw`SELECT id FROM CommunicationSettings WHERE id = 1 LOCK IN SHARE MODE`;
  else await tx.$queryRaw`SELECT id FROM CommunicationSettings WHERE id = 1 FOR UPDATE`;
}
