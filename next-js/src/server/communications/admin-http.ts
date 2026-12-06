import "server-only";

import { z } from "zod";
import { iso31661 } from "iso-3166";
import { communicationConfigSchema, communicationLimits, communicationSettingsSchema, communicationSorts, communicationStatuses,
  communicationTypes } from "../../domain/communications.ts";
import { readJsonBody, type AdminContext } from "../admin/admin-http.ts";
import { json } from "../http/private-http.ts";
import { communicationManagementFor, CommunicationManagementError } from "./admin.ts";

const uuid = z.uuid();
const version = z.number().int().positive().max(4_294_967_295);
const confirmation = z.string().regex(/^[0-9a-f-]{36}\.[0-9a-f]{64}$/u).optional();
const storedConflict = { conflictConfirmation: confirmation };
const countries = new Set(iso31661.map(country => country.alpha2));
const config = communicationConfigSchema.refine(value => value.targeting.countries.values.every(country => countries.has(country)),
  { path: ["targeting", "countries", "values"], message: "Choose countries from the country picker." });

const change = z.strictObject({
  action: z.enum(["save", "publish"]), id: uuid.optional(), requestId: uuid.optional(), version: version.optional(), config,
  redisplay: z.boolean().optional(), ...storedConflict,
}).refine(input => !input.id || input.version !== undefined, { path: ["version"], message: "Reload the current item before saving." });
const transition = z.strictObject({
  action: z.enum(["duplicate", "suspend", "resume", "cancel", "archive", "delete"]), id: uuid, version,
  confirmation: z.boolean().optional(), ...storedConflict,
});
const preset = z.strictObject({ action: z.literal("save-preset"), id: uuid.optional(), name: z.string().trim().min(1).max(80), config });
const deletePreset = z.strictObject({ action: z.literal("delete-preset"), id: uuid, confirmation: z.boolean().optional() });
const settings = z.strictObject({ action: z.literal("settings"), settings: communicationSettingsSchema });
const list = z.object({ q: z.string().trim().max(100).default(""), type: z.enum(communicationTypes).optional(),
  status: z.enum(communicationStatuses).optional(), sort: z.enum(communicationSorts).default("updated"), cursor: uuid.optional() });

function invalid(error: z.ZodError): Response {
  const errors = Object.fromEntries(error.issues.map(issue => [issue.path.join("."), issue.message]));
  return json({ error: "invalid", message: error.issues[0]?.message ?? "Review the required settings.", errors }, 400);
}

function failed(error: unknown): Response {
  if (error instanceof CommunicationManagementError) {
    return json({ error: error.status === 409 ? "conflict" : error.status === 404 ? "not-found" : "invalid", message: error.message }, error.status);
  }
  return json({ error: "unavailable", message: "Communications are temporarily unavailable." }, 503);
}

export function createCommunicationManagementHandlers() {
  return {
    async GET({ request, services }: AdminContext): Promise<Response> {
      const service = communicationManagementFor(services.database!);
      const search = new URL(request.url).searchParams;
      try {
        if (search.get("options") === "1") return json(await service.options());
        const id = search.get("id");
        if (id !== null) {
          const parsed = uuid.safeParse(id);
          return parsed.success ? json(await service.detail(parsed.data)) : invalid(parsed.error);
        }
        const fields = Object.fromEntries([...search].filter(([, value]) => Boolean(value)));
        const parsed = list.safeParse(fields);
        return parsed.success ? json(await service.list(parsed.data)) : invalid(parsed.error);
      } catch (error) { return failed(error); }
    },

    async POST({ request, owner, services }: AdminContext): Promise<Response> {
      const payload = await readJsonBody(request, communicationLimits.bodyBytes);
      if ("refusal" in payload) return payload.refusal;
      const { body } = payload, actor = owner.username;
      const service = communicationManagementFor(services.database!);
      try {
        if (body.action === "save-preset") {
          const parsed = preset.safeParse(body);
          return parsed.success ? json(await service.savePreset(actor, parsed.data)) : invalid(parsed.error);
        }
        if (body.action === "delete-preset") {
          const parsed = deletePreset.safeParse(body);
          if (!parsed.success) return invalid(parsed.error);
          return parsed.data.confirmation ? json(await service.deletePreset(actor, parsed.data.id))
            : json({ error: "invalid", message: "Confirm preset deletion to continue." }, 400);
        }
        if (body.action === "settings") {
          const parsed = settings.safeParse(body);
          return parsed.success ? json(await service.settings(actor, parsed.data.settings)) : invalid(parsed.error);
        }

        const parsed = (body.action === "save" || body.action === "publish" ? change : transition).safeParse(body);
        if (!parsed.success) return invalid(parsed.error);
        const result = await service.change(actor, parsed.data);
        return "conflicts" in result ? json({ error: "overlap", message: "Review overlapping communications.", ...result }, 409) : json(result);
      } catch (error) { return failed(error); }
    },
  };
}
