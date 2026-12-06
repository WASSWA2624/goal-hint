import { authCopy } from "@/i18n/messages/auth";
import { communicationSorts, communicationStatuses, communicationTypes, type CommunicationItem, type CommunicationListItem, type CommunicationPreset,
  type CommunicationSettings, type CommunicationStats, type CommunicationType } from "@/domain/communications";
import { startRequestDeadline } from "@/domain/request-deadline";

export const communicationAdminPath = "/admin/communications";
export const communicationAdminApi = "/api/admin/communications";
export const communicationReadDeadline = 30_000;
export const communicationSearchDelay = 180;

export type CommunicationQuery = Readonly<{
  q: string;
  type: "" | CommunicationType;
  status: "" | (typeof communicationStatuses)[number];
  sort: (typeof communicationSorts)[number];
}>;
type SearchParams = Record<string, string | string[] | undefined>;
export const communicationQueryDefaults: CommunicationQuery = { q: "", type: "", status: "", sort: "updated" };

function choice<T extends string>(options: readonly T[], input: unknown): T | undefined {
  return options.find(option => option === input);
}

export function parseCommunicationQuery(params: SearchParams): CommunicationQuery {
  return {
    q: typeof params.q === "string" ? params.q.trim().slice(0, 100) : "",
    type: choice(communicationTypes, params.type) ?? "",
    status: choice(communicationStatuses, params.status) ?? "",
    sort: choice(communicationSorts, params.sort) ?? "updated",
  };
}

export function communicationQueryParams(query: CommunicationQuery) {
  const params = new URLSearchParams();
  if (query.q.trim()) params.set("q", query.q.trim());
  if (query.type) params.set("type", query.type);
  if (query.status) params.set("status", query.status);
  if (query.sort !== "updated") params.set("sort", query.sort);
  return params;
}

export function communicationHref(query: CommunicationQuery, id?: string, edit = false) {
  const params = communicationQueryParams(query);
  if (id) params.set("id", id);
  const suffix = params.toString();
  return communicationAdminPath + (edit ? "/edit" : "") + (suffix ? `?${suffix}` : "");
}

export type CommunicationDirectory = Readonly<{
  items: readonly CommunicationListItem[];
  nextCursor: string | null;
  presets: readonly CommunicationPreset[];
  settings: CommunicationSettings;
}>;
export type CommunicationDetails = Readonly<{ item: CommunicationItem; stats: CommunicationStats }>;

export class CommunicationReadError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function readCommunications<T>(parameters: URLSearchParams, controller: AbortController): Promise<T> {
  const endDeadline = startRequestDeadline(controller, communicationReadDeadline);
  try {
    const response = await fetch(`${communicationAdminApi}?${parameters}`, { cache: "no-store", signal: controller.signal });
    const body = await response.json().catch(() => ({}));
    controller.signal.throwIfAborted();
    if (!response.ok) throw new CommunicationReadError(response.status, response.status === 401 ? authCopy.communicationAdminSessionEnded
      : typeof body.message === "string" ? body.message : "Communications are temporarily unavailable.");
    return body as T;
  } finally {
    endDeadline();
  }
}

export function isCommunicationAccessError(error: unknown) {
  return error instanceof CommunicationReadError && (error.status === 401 || error.status === 403);
}

export function communicationReadMessage(error: unknown) {
  return error instanceof CommunicationReadError ? error.message : "Communications are temporarily unavailable. Try again.";
}
