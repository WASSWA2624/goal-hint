import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { communicationActions, communicationConfigSchema, communicationImageId, communicationPriorityRank,
  type CommunicationConfig, type CommunicationConflict, type CommunicationItem, type CommunicationListItem, type CommunicationPreset,
  type CommunicationSettings, type CommunicationSort, type CommunicationStats, type CommunicationStatus, type CommunicationType,
} from "../../domain/communications.ts";
import { communicationConflict, communicationStatus, prepareCommunicationPublication, type StoredCommunicationStatus } from "../../domain/communications-schedule.ts";
import { writeOwnerAudit, type OwnerAuditAction } from "../admin/audit.ts";
import { DatabaseOperationError, type DatabaseRuntime } from "../database/client.ts";
import type { Communication, CommunicationPreset as PresetRow, Prisma } from "../generated/prisma/client.ts";
import { decide } from "../members/settings.ts";
import { lockCommunicationSettings, readCommunicationSettings } from "./settings.ts";

type ListQuery = Readonly<{ q: string; type?: CommunicationType | undefined; status?: CommunicationStatus | undefined; sort: CommunicationSort; cursor?: string | undefined }>;
type SaveInput = Readonly<{ action: "save" | "publish"; id?: string | undefined; requestId?: string | undefined; version?: number | undefined;
  config: CommunicationConfig; redisplay?: boolean | undefined; conflictConfirmation?: string | undefined }>;
type TransitionInput = Readonly<{ action: "duplicate" | "suspend" | "resume" | "cancel" | "archive" | "delete"; id: string; version: number;
  confirmation?: boolean | undefined; conflictConfirmation?: string | undefined }>;
type PresetInput = Readonly<{ id?: string | undefined; name: string; config: CommunicationConfig }>;
type Mutation = SaveInput | TransitionInput;
type ChangeOutcome = Readonly<{ item: CommunicationItem }> | Readonly<{ ok: true }>
  | Readonly<{ conflicts: CommunicationConflict[]; conflictConfirmation: string }>;
type Reader = Pick<Prisma.TransactionClient, "communication" | "communicationPreset" | "communicationSettings">;

export class CommunicationManagementError extends Error {
  readonly status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.status = status;
  }
}

async function managementDecision<T>(database: DatabaseRuntime, change: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const result = await decide<T | CommunicationManagementError>(database, async (tx, rollback) => {
    try { return await change(tx); }
    catch (error) {
      if (error instanceof CommunicationManagementError) return rollback(error);
      throw error;
    }
  });
  if (result instanceof CommunicationManagementError) throw result;
  return result;
}

const pageSize = 20;
const nullableInstant = (value: string | null) => value === null ? null : new Date(value);
const itemProjection = { id: true, state: true, config: true, version: true, revision: true, createdAt: true, updatedAt: true,
  publishAt: true, expiresAt: true } as const;
type ItemRow = Pick<Communication, keyof typeof itemProjection>;

function item(row: ItemRow, now: number): CommunicationItem {
  const status = communicationStatus(row.state as StoredCommunicationStatus, row.publishAt?.getTime() ?? null, row.expiresAt?.getTime() ?? null, now);
  return { id: row.id, status, config: communicationConfigSchema.parse(row.config), version: row.version, createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString() };
}

function listItem(row: ItemRow, now: number): CommunicationListItem {
  const { config, ...metadata } = item(row, now);
  return { ...metadata, title: config.content.title, type: config.type, priority: config.priority, publishAt: config.schedule.publishAt,
    expiresAt: config.schedule.expiresAt, timeZone: config.schedule.timeZone };
}

const presetProjection = { id: true, name: true, config: true } as const;
function preset(row: Pick<PresetRow, keyof typeof presetProjection>): CommunicationPreset {
  return { id: row.id, name: row.name, config: communicationConfigSchema.parse(row.config) };
}

const sorts: Record<CommunicationSort, Prisma.CommunicationOrderByWithRelationInput[]> = {
  updated: [{ updatedAt: "desc" }, { id: "asc" }],
  schedule: [{ publishAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
  priority: [{ priority: "asc" }, { updatedAt: "desc" }, { id: "asc" }],
};

function statusFilter(status: CommunicationStatus, at: Date): Prisma.CommunicationWhereInput {
  const notExpired: Prisma.CommunicationWhereInput = { OR: [{ expiresAt: null }, { expiresAt: { gt: at } }] };
  if (status === "published") return { state: "active", publishAt: { lte: at }, ...notExpired };
  if (status === "scheduled") return { state: "active", publishAt: { gt: at }, ...notExpired };
  if (status === "expired") return { state: "active", expiresAt: { lte: at } };
  return { state: status };
}

function bodyForSearch(config: CommunicationConfig) {
  return [config.content.title, ...config.content.body.flatMap(block => block.lines.map(line => line.map(run => run.text).join("")))]
    .join(" ").trim();
}

function persistedConfig(config: CommunicationConfig) {
  return { type: config.type, title: config.content.title, searchText: bodyForSearch(config), priority: communicationPriorityRank[config.priority],
    config: config as Prisma.InputJsonObject, publishAt: nullableInstant(config.schedule.publishAt), expiresAt: nullableInstant(config.schedule.expiresAt),
    imageId: config.content.image ? communicationImageId(config.content.image.url) : null };
}

const live = (row: ItemRow) => row.state === "active";
const isSave = (input: Mutation): input is SaveInput => input.action === "save" || input.action === "publish";
const draftCopy = (config: CommunicationConfig): CommunicationConfig => ({ ...config,
  schedule: { ...config.schedule, publishAt: null, expiresAt: null, eventStartAt: null, eventEndAt: null, reminderTimes: [] } });

async function inspectImage(client: Prisma.TransactionClient, config: CommunicationConfig) {
  if (!config.content.image) return;
  const id = communicationImageId(config.content.image.url);
  if (!id || !await client.communicationImage.findUnique({ where: { id }, select: { id: true } })) {
    throw new CommunicationManagementError(400, "Upload an image that is available.");
  }
}

const audit = (tx: Prisma.TransactionClient, actor: string, at: Date, targetId: string, action: OwnerAuditAction,
  details: Record<string, unknown>, targetType: "communication" | "communication-preset" | "settings" = "communication") =>
  writeOwnerAudit(tx, { actor, at, targetId, action, targetType, details });

function confirmedId(input: SaveInput) {
  const match = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.[0-9a-f]{64}$/u.exec(input.conflictConfirmation ?? "");
  return input.id ?? input.requestId ?? match?.[1] ?? randomUUID();
}

async function conflictReview(tx: Prisma.TransactionClient, current: { id: string; config: CommunicationConfig; revision: number; publishAt: number },
  at: Date, rawConfig: CommunicationConfig, priorConfirmation?: string) {
  const existing = await tx.communication.findMany({ where: { id: { not: current.id }, state: "active", publishAt: { not: null },
    ...(current.config.schedule.expiresAt ? { publishAt: { lt: new Date(current.config.schedule.expiresAt) } } : {}),
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date(Math.max(+at, current.publishAt)) } }] },
  select: itemProjection, orderBy: { id: "asc" } });
  const collisions = existing.flatMap(row => {
    const conflict = communicationConflict(current, { id: row.id, publishAt: +row.publishAt!, revision: row.revision,
      config: communicationConfigSchema.parse(row.config) }, +at);
    return conflict ? [{ conflict, version: row.version }] : [];
  });
  if (!collisions.length) return null;
  // Sign the stable campaign proposal and versions, rather than ephemeral overlap timestamps for Publish now.
  const comparison = createHash("sha256").update(JSON.stringify([current.id, rawConfig, current.revision,
    collisions.map(({ conflict, version }) => [conflict.id, version])])).digest("hex");
  const conflictConfirmation = current.id + "." + comparison;
  return conflictConfirmation === priorConfirmation ? null : { conflicts: collisions.map(({ conflict }) => conflict), conflictConfirmation };
}

function ensureVersion(previous: ItemRow, expected: number | undefined) {
  if (previous.version !== expected) throw new CommunicationManagementError(409, "This communication changed. Reload its details and review your edits.");
}

function prepared(config: CommunicationConfig, at: Date) {
  try { return prepareCommunicationPublication(config, +at); }
  catch (error) {
    if (error instanceof RangeError) throw new CommunicationManagementError(400, error.message);
    throw error;
  }
}

async function stats(tx: Prisma.TransactionClient, id: string): Promise<CommunicationStats> {
  type Counts = { impressions: bigint; identifiedReach: bigint; dismissals: bigint; acknowledgments: bigint; clicks: bigint };
  const [counts, guest] = await Promise.all([
    tx.$queryRaw<Counts[]>`SELECT COUNT(*) AS impressions, COUNT(DISTINCT accountId) AS identifiedReach,
      COUNT(dismissedAt) AS dismissals, COUNT(acknowledgedAt) AS acknowledgments, COUNT(clickedAt) AS clicks
      FROM CommunicationDelivery WHERE communicationId = ${id} AND accountId IS NOT NULL AND impressionAt IS NOT NULL`,
    tx.communicationGuestStats.findUnique({ where: { communicationId: id } }),
  ]);
  const accounts = counts[0];
  const guestImpressions = guest?.impressions ?? 0;
  const impressions = Number(accounts?.impressions ?? 0) + guestImpressions;
  const clicks = Number(accounts?.clicks ?? 0) + (guest?.clicks ?? 0);
  return { impressions, identifiedReach: Number(accounts?.identifiedReach ?? 0), guestImpressions,
    dismissals: Number(accounts?.dismissals ?? 0) + (guest?.dismissals ?? 0),
    acknowledgments: Number(accounts?.acknowledgments ?? 0) + (guest?.acknowledgments ?? 0), clicks,
    clickThroughRate: impressions ? clicks / impressions * 100 : 0 };
}

const transitionStates: Record<Exclude<TransitionInput["action"], "delete" | "duplicate">, StoredCommunicationStatus> =
  { suspend: "suspended", resume: "active", cancel: "cancelled", archive: "archived" };

export function communicationManagementFor(database: DatabaseRuntime, now = Date.now) {
  async function options(client: Reader) {
    const [presets, settings] = await Promise.all([
      client.communicationPreset.findMany({ orderBy: [{ type: "asc" }, { name: "asc" }, { id: "asc" }], select: presetProjection }),
      readCommunicationSettings(client),
    ]);
    return { presets: presets.map(preset), settings };
  }

  function list(query: ListQuery) {
    const at = new Date(now());
    return database.query(async client => {
      const [rows, settings] = await Promise.all([
        client.communication.findMany({
          where: { AND: [query.type ? { type: query.type } : {}, query.status ? statusFilter(query.status, at) : {},
            query.q ? { OR: [{ type: { contains: query.q } }, { searchText: { contains: query.q } }] } : {}] },
          orderBy: sorts[query.sort], select: itemProjection, take: pageSize + 1,
          ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        }),
        readCommunicationSettings(client),
      ]);
      const page = rows.slice(0, pageSize);
      return { settings, items: page.map(row => listItem(row, +at)), nextCursor: rows.length > pageSize ? page.at(-1)!.id : null };
    });
  }

  async function detail(id: string) {
    const at = now();
    const result = await database.query(async client => {
      const row = await client.communication.findUnique({ where: { id }, select: itemProjection });
      return row ? { item: item(row, at), stats: await stats(client, id) } : null;
    });
    if (!result) throw new CommunicationManagementError(404, "This communication is unavailable.");
    return result;
  }

  async function save(tx: Prisma.TransactionClient, actor: string, input: SaveInput, previous: ItemRow | null, at: Date): Promise<ChangeOutcome> {
    if (previous && !communicationActions(item(previous, +at).status).includes("edit")) {
      throw new CommunicationManagementError(409, "This communication cannot be edited in its current status.");
    }
    if (previous && previous.state === "suspended" && input.action === "publish") {
      throw new CommunicationManagementError(409, "Resume the communication from Details to make it active.");
    }
    const id = confirmedId(input);
    const requested = input.config;
    const activate = input.action === "publish" || previous !== null && live(previous);
    const basis = activate && previous?.publishAt && +previous.publishAt <= +at && !requested.schedule.publishAt
      ? { ...requested, schedule: { ...requested.schedule, publishAt: previous.publishAt.toISOString() } } : requested;
    const config = activate ? prepared(basis, at) : requested;
    await inspectImage(tx, config);
    let revision = previous?.revision ?? 1;
    if (previous && input.redisplay && previous.publishAt && +previous.publishAt <= +at) revision++;
    if (activate) {
      const conflict = await conflictReview(tx, { id, config, revision, publishAt: Date.parse(config.schedule.publishAt!) },
        at, requested, input.conflictConfirmation);
      if (conflict) return conflict;
    }
    const state: StoredCommunicationStatus = activate ? "active" : (previous?.state as StoredCommunicationStatus | undefined) ?? "draft";
    const values = { ...persistedConfig(config), state, revision, updatedAt: at };
    const saved = previous
      ? await tx.communication.update({ where: { id }, data: { ...values, version: { increment: 1 } }, select: itemProjection })
      : await tx.communication.create({ data: { ...values, id, createdAt: at }, select: itemProjection });
    await audit(tx, actor, at, id, activate && (!previous || previous.state === "draft") ? "communication_published" : "communication_saved",
      { type: config.type, state, version: saved.version, redisplay: revision !== (previous?.revision ?? 1), confirmedOverlap: Boolean(input.conflictConfirmation) });
    return { item: item(saved, +at) };
  }

  async function transition(tx: Prisma.TransactionClient, actor: string, input: TransitionInput, previous: ItemRow, at: Date): Promise<ChangeOutcome> {
    const { id, action } = input;
    const current = item(previous, +at);
    if (!communicationActions(current.status).includes(action)) {
      throw new CommunicationManagementError(409, "This action is unavailable in the current status.");
    }
    if (["cancel", "archive", "delete"].includes(action) && !input.confirmation) {
      throw new CommunicationManagementError(400, "Confirm this action to continue.");
    }
    if (action === "delete") {
      await tx.communication.delete({ where: { id } });
      await audit(tx, actor, at, id, "communication_deleted", { state: previous.state, version: previous.version });
      return { ok: true };
    }
    if (action === "duplicate") {
      const config = draftCopy(current.config);
      const duplicate = await tx.communication.create({ data: { ...persistedConfig(config), id: randomUUID(), state: "draft", createdAt: at, updatedAt: at },
        select: itemProjection });
      await audit(tx, actor, at, duplicate.id, "communication_duplicated", { sourceId: id });
      return { item: item(duplicate, +at) };
    }
    const state = transitionStates[action];
    let config = current.config;
    if (action === "resume") {
      config = prepared(config, at);
      const conflict = await conflictReview(tx, { id, config, revision: previous.revision, publishAt: Date.parse(config.schedule.publishAt!) },
        at, current.config, input.conflictConfirmation);
      if (conflict) return conflict;
    }
    const saved = await tx.communication.update({ where: { id }, data: { ...persistedConfig(config), state, updatedAt: at, version: { increment: 1 } },
      select: itemProjection });
    await audit(tx, actor, at, id, "communication_status_changed", { previousState: previous.state, state, version: saved.version, action });
    return { item: item(saved, +at) };
  }

  function change(actor: string, input: Mutation): Promise<ChangeOutcome> {
    return managementDecision(database, async tx => {
      const at = new Date(now());
      await lockCommunicationSettings(tx, "write");
      const previous = input.id ? await tx.communication.findUnique({ where: { id: input.id }, select: itemProjection }) : null;
      if (input.id && !previous) throw new CommunicationManagementError(404, "This communication is unavailable.");
      if (previous) ensureVersion(previous, input.version);
      if (isSave(input)) {
        if (input.requestId && !input.id) {
          const existing = await tx.communication.findUnique({ where: { id: input.requestId }, select: itemProjection });
          if (existing) return { item: item(existing, +at) };
        }
        return save(tx, actor, input, previous, at);
      }
      if (!previous) throw new CommunicationManagementError(404, "This communication is unavailable.");
      return transition(tx, actor, input, previous, at);
    });
  }

  async function savePreset(actor: string, input: PresetInput) {
    try {
      return await managementDecision(database, async tx => {
        const at = new Date(now());
        const { name } = input;
        const existing = input.id ? await tx.communicationPreset.findUnique({ where: { id: input.id }, select: { id: true } }) : null;
        if (input.id && !existing) throw new CommunicationManagementError(404, "This preset is unavailable.");
        await inspectImage(tx, input.config);
        const config = { ...input.config, content: { ...input.config.content, image: null } };
        const data = { name, type: config.type, config: config as Prisma.InputJsonObject, updatedAt: at };
        const row = existing ? await tx.communicationPreset.update({ where: { id: existing.id }, data })
          : await tx.communicationPreset.create({ data: { id: randomUUID(), createdAt: at, ...data } });
        await audit(tx, actor, at, row.id, "communication_preset_saved", { type: config.type }, "communication-preset");
        return { preset: preset(row) };
      });
    } catch (error) {
      if (error instanceof DatabaseOperationError && error.code === "constraint") {
        throw new CommunicationManagementError(409, "A preset for this communication type already uses this name.");
      }
      throw error;
    }
  }

  function deletePreset(actor: string, id: string) {
    return managementDecision(database, async tx => {
      const at = new Date(now());
      if (!(await tx.communicationPreset.deleteMany({ where: { id } })).count) {
        throw new CommunicationManagementError(404, "This preset is unavailable.");
      }
      await audit(tx, actor, at, id, "communication_preset_deleted", {}, "communication-preset");
      return { ok: true };
    });
  }

  function settings(actor: string, settings: CommunicationSettings) {
    return managementDecision(database, async tx => {
      const at = new Date(now());
      await lockCommunicationSettings(tx, "write");
      const previous = await readCommunicationSettings(tx);
      await tx.communicationSettings.upsert({ where: { id: 1 }, create: { id: 1, ...settings }, update: settings });
      const changed = (Object.keys(settings) as (keyof CommunicationSettings)[]).filter(key => previous[key] !== settings[key]);
      if (changed.length) await audit(tx, actor, at, "communications", "communication_settings_changed", { changed }, "settings");
      return { settings };
    });
  }

  return Object.freeze({ list, options: () => database.query(options), detail, change, savePreset, deletePreset, settings });
}
