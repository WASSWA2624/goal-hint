import "server-only";

import { randomUUID } from "node:crypto";
import { communicationConfigSchema, communicationLimits, communicationPrecedence, communicationPriorityRank, communicationTargetMatches, type CommunicationAudience,
  type CommunicationCandidate, type CommunicationConfig, type CommunicationSettings, type CommunicationTarget } from "../../domain/communications.ts";
import { adsSince, currentCommunicationCandidate, nextCommunicationTime } from "../../domain/communications-schedule.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { Prisma, type Communication } from "../generated/prisma/client.ts";
import { lockMemberAccount } from "../members/access-codes.ts";
import type { MemberIdentity } from "../members/member-sessions.ts";
import { lockCommunicationSettings, readCommunicationSettings } from "./settings.ts";

export type CommunicationViewer = CommunicationTarget & Readonly<{
  member: MemberIdentity | null;
  subscriptionCategories?: (tx?: Prisma.TransactionClient) => Promise<readonly CommunicationAudience[]>;
}>;
export type CommunicationDeliveryEvent = "impression" | "dismiss" | "acknowledge" | "click" | "release";
type ReceiptInput = Readonly<{ token: string; kind: CommunicationDeliveryEvent }>;
type ClaimInput = Readonly<{ id: string; slot: string }>;
type DeliveryReader = Pick<Prisma.TransactionClient, "communicationDelivery">;

type DeliveryList = Readonly<{ settings: CommunicationSettings; candidates: CommunicationCandidate[]; nextCheckAt: string | null }>;
type EligibleCandidate = Readonly<{ id: string; config: CommunicationConfig; revision: number; publishAt: number; imageId: string | null }>;
type ActiveRow = Pick<Communication, "id" | "config" | "revision" | "publishAt" | "imageId">;

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const activeRowSelect = {
  id: true, config: true, revision: true, publishAt: true, imageId: true,
};

function campaign(row: ActiveRow): EligibleCandidate | null {
  const config = communicationConfigSchema.safeParse(row.config);
  return config.success && row.publishAt ? { id: row.id, config: config.data, revision: row.revision, imageId: row.imageId, publishAt: +row.publishAt } : null;
}

function campaignTargetMatches(config: CommunicationConfig, viewer: CommunicationViewer) {
  return communicationTargetMatches(config.targeting, viewer);
}

function targetResolver(viewer: CommunicationViewer, tx?: Prisma.TransactionClient) {
  let enriched: Promise<CommunicationViewer> | undefined;
  return async (config: CommunicationConfig): Promise<boolean> => {
    if (campaignTargetMatches(config, viewer)) return true;
    const audience = config.targeting.audiences;
    if (!viewer.member || !viewer.subscriptionCategories || !audience.some(category =>
      category === "without-paid-access" || category === "active-subscriber" || category === "expired-subscriber")) return false;
    if (!campaignTargetMatches({ ...config, targeting: { ...config.targeting, audiences: ["everyone"] } }, viewer)) return false;
    enriched ??= viewer.subscriptionCategories(tx).then(categories => ({ ...viewer, categories: [...viewer.categories, ...categories] }));
    return campaignTargetMatches(config, await enriched);
  };
}

async function openAccount(tx: Prisma.TransactionClient, member: MemberIdentity | null, at: Date): Promise<boolean> {
  if (!member) return true;
  if (member.blocked || member.administrator) return false;
  const account = await lockMemberAccount(tx, member.accountId);
  if (!account || account.phone !== member.phone || account.blockedAt || account.erasedAt || !account.passwordHash) return false;
  const session = await tx.memberSession.findUnique({ where: { tokenHash: member.tokenHash },
    select: { accountId: true, authenticatedAt: true, passwordResetAt: true, expiresAt: true } });
  return session?.accountId === account.id && !!session.authenticatedAt && !session.passwordResetAt && session.expiresAt > at;
}

function latest(a: number, b: number) {
  return Math.max(a, b);
}

function frequencyAllow(candidate: CommunicationCandidate, now: number, settings: CommunicationSettings,
  records: Readonly<{ allCount: number; last: number; sameSlot: boolean; sameRevision: boolean }>,
  overall: Readonly<{ last: number; lastAd: number; leaseUntil: number }>): number {
  if (records.sameSlot || candidate.frequency.once && records.sameRevision
    || candidate.frequency.maxImpressions !== null && records.allCount >= candidate.frequency.maxImpressions) return Infinity;
  const interval = candidate.frequency.minIntervalMinutes ?? 0;
  return Math.max(now, overall.leaseUntil, overall.last + settings.gapSeconds * 1000, records.last + interval * minute,
    candidate.type === "advertisement" ? overall.lastAd + settings.registeredAdIntervalHours * hour : -Infinity);
}

async function recentAccountActivity(client: DeliveryReader, accountId: string, at: Date, settings: CommunicationSettings, ads: boolean) {
  const threshold = new Date(+at - settings.gapSeconds * 1000);
  const rows = await client.communicationDelivery.findMany({ where: { accountId, OR: [
    { impressionAt: { gt: threshold } }, { impressionAt: null, leaseUntil: { gt: at } },
    ...(ads ? [{ type: "advertisement", impressionAt: { gt: adsSince(+at, settings.registeredAdIntervalHours) } }] : []),
  ] }, select: { type: true, impressionAt: true, leaseUntil: true } });
  return rows.reduce((recent, row) => {
    if (!row.impressionAt) return { ...recent, leaseUntil: latest(recent.leaseUntil, +row.leaseUntil) };
    return { ...recent, last: latest(recent.last, +row.impressionAt),
      lastAd: row.type === "advertisement" ? latest(recent.lastAd, +row.impressionAt) : recent.lastAd };
  }, { last: -Infinity, lastAd: -Infinity, leaseUntil: -Infinity });
}

async function campaignActivity(client: DeliveryReader, accountId: string, visible: readonly CommunicationCandidate[]) {
  const ids = visible.map(candidate => candidate.id);
  const records = await client.communicationDelivery.groupBy({
    by: ["communicationId", "revision"], where: { accountId, communicationId: { in: ids }, impressionAt: { not: null } },
    _count: { _all: true }, _max: { impressionAt: true },
  });
  const seen = await client.communicationDelivery.findMany({ where: { accountId, impressionAt: { not: null },
    OR: visible.map(candidate => ({ communicationId: candidate.id, slot: candidate.slot })),
  }, select: { communicationId: true } });
  const byId = new Map<string, { allCount: number; last: number; seenRevisions: Set<number> }>();
  for (const record of records) {
    const previous = byId.get(record.communicationId) ?? { allCount: 0, last: -Infinity, seenRevisions: new Set<number>() };
    previous.allCount += record._count._all;
    if (record._max.impressionAt) previous.last = latest(previous.last, +record._max.impressionAt);
    previous.seenRevisions.add(record.revision);
    byId.set(record.communicationId, previous);
  }
  const seenIds = new Set(seen.map(row => row.communicationId));
  return (candidate: CommunicationCandidate) => {
    const history = byId.get(candidate.id);
    const revision = Number(candidate.slot.split(":", 1)[0]);
    return { allCount: history?.allCount ?? 0, last: history?.last ?? -Infinity, sameSlot: seenIds.has(candidate.id),
      sameRevision: history?.seenRevisions.has(revision) ?? false };
  };
}

const actionFields = { impression: "impressionAt", dismiss: "dismissedAt", acknowledge: "acknowledgedAt", click: "clickedAt" } as const;
const eventCounters = { impression: Prisma.raw("impressions"), dismiss: Prisma.raw("dismissals"),
  acknowledge: Prisma.raw("acknowledgments"), click: Prisma.raw("clicks") } as const;

export function communicationDeliveryFor(database: DatabaseRuntime, now = Date.now) {
  async function list(viewer: CommunicationViewer): Promise<DeliveryList> {
    return database.query(async client => {
      const settings = await readCommunicationSettings(client);
      const empty = { settings, candidates: [], nextCheckAt: null };
      if (!settings.enabled || viewer.member?.administrator || viewer.member?.blocked) return empty;
      const at = new Date(now());
      const rows = await client.communication.findMany({ where: { state: "active", publishAt: { lte: new Date(+at + 8 * day) },
        OR: [{ expiresAt: null }, { expiresAt: { gt: at } }] }, select: activeRowSelect });
      if (!rows.length) return empty;
      const match = targetResolver(viewer);
      const candidates: CommunicationCandidate[] = [];
      let nextCheck = Infinity;
      for (const row of rows) {
        const active = campaign(row);
        if (!active || !await match(active.config)) continue;
        const candidate = currentCommunicationCandidate(active, +at);
        if (candidate) candidates.push(candidate);
        nextCheck = Math.min(nextCheck, nextCommunicationTime(active, +at) ?? Infinity);
      }
      const available: CommunicationCandidate[] = [];
      if (viewer.member && candidates.length) {
        const accountId = viewer.member.accountId;
        const [overall, perCampaign] = await Promise.all([
          recentAccountActivity(client, accountId, at, settings, candidates.some(candidate => candidate.type === "advertisement")),
          campaignActivity(client, accountId, candidates),
        ]);
        for (const candidate of candidates) {
          const allowedAt = frequencyAllow(candidate, +at, settings, perCampaign(candidate), overall);
          if (allowedAt <= +at) available.push(candidate);
          else if (allowedAt < candidate.expiresAt) nextCheck = Math.min(nextCheck, allowedAt);
        }
      } else available.push(...candidates);
      return { settings, candidates: available.sort(communicationPrecedence), nextCheckAt: Number.isFinite(nextCheck) ? new Date(nextCheck).toISOString() : null };
    });
  }

  async function claim(viewer: CommunicationViewer, requested: ClaimInput) {
    return database.transaction(async tx => {
      const at = new Date(now());
      await lockCommunicationSettings(tx, "read");
      const settings = await readCommunicationSettings(tx);
      if (!settings.enabled || !await openAccount(tx, viewer.member, at)) return null;
      await tx.$queryRaw`SELECT id FROM Communication WHERE id = ${requested.id} LOCK IN SHARE MODE`;
      const row = await tx.communication.findFirst({ where: { id: requested.id, state: "active" }, select: activeRowSelect });
      const active = row && campaign(row);
      const match = targetResolver(viewer, tx);
      if (!active || !await match(active.config)) return null;
      const candidate = currentCommunicationCandidate(active, +at);
      if (!candidate || candidate.slot !== requested.slot) return null;
      const accountId = viewer.member?.accountId ?? null;
      if (accountId) {
        const rows = await tx.communication.findMany({ where: { id: { not: candidate.id }, priority: { lte: communicationPriorityRank[candidate.priority] },
          state: "active", publishAt: { lte: at }, OR: [{ expiresAt: null }, { expiresAt: { gt: at } }] }, select: activeRowSelect });
        const contenders = [candidate];
        for (const row of rows) {
          const other = campaign(row);
          if (!other) continue;
          const contender = currentCommunicationCandidate(other, +at);
          if (contender && communicationPrecedence(contender, candidate) < 0 && await match(other.config)) contenders.push(contender);
        }
        const overall = await recentAccountActivity(tx, accountId, at, settings, contenders.some(entry => entry.type === "advertisement"));
        const perCampaign = await campaignActivity(tx, accountId, contenders);
        const winner = contenders.sort(communicationPrecedence).find(entry => frequencyAllow(entry, +at, settings, perCampaign(entry), overall) <= +at);
        if (winner?.id !== candidate.id) return null;
        await tx.communicationDelivery.deleteMany({ where: { communicationId: candidate.id, accountId, slot: candidate.slot,
          impressionAt: null, leaseUntil: { lte: at } } });
      }
      const token = randomUUID();
      const leaseUntil = Math.min(+at + communicationLimits.guestClaimLeaseMs, candidate.expiresAt);
      await tx.communicationDelivery.create({ data: {
        id: token, communicationId: active.id, accountId, slot: candidate.slot, revision: active.revision, type: candidate.type,
        claimedAt: at, leaseUntil: new Date(leaseUntil), canClick: Boolean(candidate.content.action), canAcknowledge: candidate.acknowledge,
      } });
      const image = candidate.content.image && active.imageId
        ? { ...candidate.content.image, url: "/api/communications/image?id=" + active.imageId + "&token=" + token } : null;
      return { token, leaseUntil, candidate: { ...candidate, content: { ...candidate.content, image } } };
    }, { isolationLevel: "ReadCommitted" });
  }

  async function event(viewer: CommunicationViewer, input: ReceiptInput): Promise<boolean> {
    return database.transaction(async tx => {
      const at = new Date(now());
      const accountId = viewer.member?.accountId ?? null;
      if (!await openAccount(tx, viewer.member, at)) return false;
      const ownership = { id: input.token, accountId };
      if (input.kind === "release") {
        return (await tx.communicationDelivery.deleteMany({ where: { ...ownership, impressionAt: null } })).count === 1;
      }
      const row = await tx.communicationDelivery.findFirst({ where: ownership });
      if (!row) return false;
      const field = actionFields[input.kind];
      if (row[field]) return true;
      if (input.kind === "impression" ? row.leaseUntil <= at
        : !row.impressionAt || +at - +row.impressionAt > communicationLimits.eventReceiptMs) return false;
      if (input.kind === "click" && !row.canClick || input.kind === "acknowledge" && !row.canAcknowledge) return false;
      const updated = await tx.communicationDelivery.updateMany({ where: { ...ownership, [field]: null }, data: { [field]: at } });
      if (!updated.count) return true;
      if (accountId === null) {
        const counter = eventCounters[input.kind];
        await tx.$executeRaw`INSERT INTO CommunicationGuestStats (communicationId, ${counter}) VALUES (${row.communicationId}, 1)
          ON DUPLICATE KEY UPDATE ${counter} = ${counter} + 1`;
      }
      return true;
    }, { isolationLevel: "ReadCommitted" });
  }

  async function image(member: MemberIdentity | null, { id, token }: Readonly<{ id: string; token: string }>): Promise<Uint8Array | null> {
    if (member?.blocked || member?.administrator) return null;
    return database.query(async client => {
      const at = new Date(now());
      const settings = await readCommunicationSettings(client);
      if (!settings.enabled) return null;
      const row = await client.communicationDelivery.findFirst({ where: {
        id: token, accountId: member?.accountId ?? null, OR: [{ leaseUntil: { gt: at } }, { impressionAt: { gt: new Date(+at - hour) } }],
        communication: { state: "active", imageId: id, publishAt: { lte: at }, OR: [{ expiresAt: null }, { expiresAt: { gt: at } }] },
      }, select: { revision: true, communication: { select: { revision: true, image: { select: { image: true } } } } } });
      return row && row.revision === row.communication.revision ? row.communication.image?.image ?? null : null;
    });
  }

  async function visible(member: MemberIdentity | null, token: string): Promise<boolean> {
    if (member?.blocked || member?.administrator) return false;
    return database.query(async client => {
      const at = new Date(now());
      if (!(await readCommunicationSettings(client)).enabled) return false;
      const row = await client.communicationDelivery.findFirst({ where: {
        id: token, accountId: member?.accountId ?? null,
        OR: [{ leaseUntil: { gt: at } }, { impressionAt: { not: null } }],
        communication: { state: "active", publishAt: { lte: at }, OR: [{ expiresAt: null }, { expiresAt: { gt: at } }] },
      }, select: { revision: true, communication: { select: { revision: true } } } });
      return row !== null && row.revision === row.communication.revision;
    });
  }

  return Object.freeze({ list, claim, event, image, visible });
}
