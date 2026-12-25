import { createPrivateSlipHandlers } from "../../../../server/tipsters/tipster-http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handlers = createPrivateSlipHandlers();
export const GET = handlers.GET;
export const POST = handlers.POST;
