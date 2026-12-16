import { createTipsterSlipFeedHandler } from "../../../server/tipsters/tipster-http.ts";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = createTipsterSlipFeedHandler();
