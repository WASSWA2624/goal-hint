import { checkoutSelectionSchema } from "@/domain/checkout";
import { quote, view } from "../../../fixture";

export const dynamic = "force-dynamic";
export function GET() { return Response.json(view()); }

export async function POST(request: Request) {
  const body = await request.json();
  if (body?.action === "quote") {
    const selection = checkoutSelectionSchema.safeParse(body.selection);
    if (selection.success) return Response.json(quote(selection.data));
  }
  return Response.json({ message: "Synthetic fixture action unavailable" }, { status: 410 });
}
