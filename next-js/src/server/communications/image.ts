import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AdminContext } from "../admin/admin-http.ts";
import { BodyDeadlineError, empty, json, privateHeaders, readLimitedBody } from "../http/private-http.ts";
import { imageInputFormat } from "../images/image-format.ts";
import { resizeBadge } from "../images/provider-badge.ts";

const uploadBytes = 2 * 1024 * 1024;
const multipartBytes = uploadBytes + 4096;
const inputRules = { formats: ["jpeg", "png"] as const, maxBytes: uploadBytes, maxSide: 2048 };
const imageId = z.uuid();

export function communicationImageResponse(bytes: Uint8Array) {
  return new Response(new Uint8Array(bytes), {
    headers: { ...privateHeaders, "Content-Type": "image/webp", "Content-Length": String(bytes.length) },
  });
}

export async function readCommunicationImage({ request, services }: AdminContext) {
  const id = imageId.safeParse(new URL(request.url).searchParams.get("id"));
  if (!id.success || !services.database) return empty(404);
  try {
    const image = await services.database.query(tx => tx.communicationImage.findUnique({ where: { id: id.data }, select: { image: true } }));
    return image ? communicationImageResponse(image.image) : empty(404);
  } catch { return empty(503); }
}

export async function uploadCommunicationImage({ request, services }: AdminContext) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/iu.test(contentType)) return json({ message: "Choose an image file." }, 415);
  const tooLarge = () => json({ message: "Choose an image up to 2 MB." }, 413);
  if (Number(request.headers.get("content-length") ?? 0) > multipartBytes) return tooLarge();
  let file: File;
  try {
    const bytes = await readLimitedBody(request, multipartBytes, { deadlineMs: 15_000 });
    if (bytes === null) return tooLarge();
    const form = await new Response(bytes, { headers: { "Content-Type": contentType } }).formData();
    const image = form.get("image");
    if (!(image instanceof File) || [...form.keys()].length !== 1) return json({ message: "Choose an image file." }, 400);
    file = image;
  } catch (error) {
    return error instanceof BodyDeadlineError ? json({ message: "The upload took too long. Try again." }, 408)
      : json({ message: "The image upload did not arrive. Try again." }, 400);
  }
  if (file.size > uploadBytes) return tooLarge();
  const input = Buffer.from(await file.arrayBuffer());
  const format = imageInputFormat(input, inputRules);
  if (!format) return json({ message: "Choose a PNG or JPEG up to 2,048 pixels on each side." }, 400);
  let image: Buffer;
  try { image = await resizeBadge(input, 960, format); }
  catch { return json({ message: "The image could not be processed. Choose another PNG or JPEG." }, 400); }
  if (image.length > 256 * 1024) return json({ message: "Choose a smaller image." }, 400);
  if (!services.database) return empty(503);
  const id = randomUUID();
  try {
    await services.database.query(tx => tx.communicationImage.create({ data: { id, image: new Uint8Array(image), createdAt: new Date() } }));
    return json({ url: "/api/admin/communications/image?id=" + id }, 201);
  } catch { return empty(503); }
}
