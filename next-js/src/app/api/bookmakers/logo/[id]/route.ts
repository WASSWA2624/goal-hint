import { z } from "zod";
import { getDatabase } from "../../../../../server/database/client.ts";
import { readBookmakerLogo } from "../../../../../server/slips/bookmakers.ts";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return new Response(null, { status: 404 });
  try {
    const logo = await readBookmakerLogo(getDatabase(), id.data);
    return logo ? new Response(new Uint8Array(logo), { headers: { "Content-Type": "image/webp",
      "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" } }) : new Response(null, { status: 404 });
  } catch { return new Response(null, { status: 503 }); }
}
