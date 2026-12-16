import { createTipsterSlipReadHandler } from "../../../../server/tipsters/tipster-http.ts";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handler = createTipsterSlipReadHandler();
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  return handler(request, (await params).code);
}
