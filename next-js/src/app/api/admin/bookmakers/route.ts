import { z } from "zod";
import { adminRoute, readJsonBody } from "../../../../server/admin/admin-http.ts";
import { json, readLimitedBody } from "../../../../server/http/private-http.ts";
import { BookmakerError, bookmakerLogoMaxBytes, createBookmakerRegistry } from "../../../../server/slips/bookmakers.ts";
import { updateGoalHintSlipCodes } from "../../../../server/slips/goal-hint-bookmaker-codes.ts";

import { setBookmakerDefault } from "../../../../server/slips/bookmaker-targets.ts";

const idSchema = z.uuid();

export const GET = adminRoute(async ({ request, services }) => {
  const query = new URL(request.url).searchParams;
  const catalog = query.get("catalog");
  const active = query.get("active"), page = Number(query.get("page") ?? 1);
  if (catalog === "manage-bet-codes") {
    try { return json({ items: await createBookmakerRegistry(services.database!).manageBetCodesOptions(query.get("q")?.slice(0, 100) ?? "") }); }
    catch { return json({ message: "ManageBetCodes bookmakers are temporarily unavailable." }, 503); }
  }
  if (catalog !== null) return json({ message: "Invalid bookmaker catalog." }, 400);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10_000 || active !== null && active !== "true" && active !== "false") {
    return json({ message: "Invalid bookmaker filters." }, 400);
  }
  try { return json(await createBookmakerRegistry(services.database!).list({ search: query.get("q")?.slice(0, 100) ?? "", page,
    ...(active !== null && { active: active === "true" }) })); }
  catch { return json({ message: "Bookmakers are temporarily unavailable." }, 503); }
});

export const POST = adminRoute(async ({ request, services, owner }) => {
  const registry = createBookmakerRegistry(services.database!);
  try {
    const type = request.headers.get("content-type") ?? "";
    let body: Record<string, unknown>, file: File | undefined;
    if (/^multipart\/form-data\s*;/iu.test(type)) {
      const bytes = await readLimitedBody(request, bookmakerLogoMaxBytes + 8192, { deadlineMs: 15_000 });
      if (!bytes) return json({ message: "Choose an image up to 2 MB." }, 413);
      const form = await new Response(bytes, { headers: { "Content-Type": type } }).formData();
      const details = form.get("details"), image = form.get("image");
      if (typeof details !== "string" || !(image instanceof File) || [...form.keys()].length !== 2)
        return json({ message: "Choose one official logo." }, 400);
      body = JSON.parse(details);
      file = image;
    } else {
      const read = await readJsonBody(request);
      if ("refusal" in read) return read.refusal;
      body = read.body;
    }
    if (body.action === "default") return json(await setBookmakerDefault(services.database!, owner.username, body));
    if (body.action === "goal-hint-codes") return json(await updateGoalHintSlipCodes(services.database!, owner.username, body.slipId, body.codes));
    const id = idSchema.safeParse(body.id);
    if (body.id !== undefined && !id.success) return json({ message: "Bookmaker unavailable." }, 404);
    if (body.action === "remove") {
      const reason = typeof body.reason === "string" ? body.reason.trim() : "";
      if (!id.success || body.confirmation !== "DELETE" || !reason || reason.length > 200)
        return json({ message: "Enter a reason and type DELETE." }, 400);
      return json(await registry.remove(owner.username, id.data, reason));
    }
    if (body.action !== "save") return json({ message: "Choose a bookmaker action." }, 400);
    return json(await registry.save(owner.username, id.data, body.bookmaker, file, body.clearLogo === true));
  } catch (error) {
    if (BookmakerError.is(error)) return json({ message: error.message }, error.status);
    if (error instanceof z.ZodError) return json({ message: "Invalid country or bookmaker." }, 400);
    if (error instanceof RangeError) return json({ message: error.message }, 400);
    if (error instanceof SyntaxError) return json({ message: "Send valid bookmaker details." }, 400);
    if (typeof error === "object" && error && "code" in error && (error.code === "P2002" || error.code === "conflict"))
      return json({ message: "This bookmaker name or short name is already in use." }, 409);
    return json({ message: "The bookmaker change could not be saved." }, 503);
  }
});
