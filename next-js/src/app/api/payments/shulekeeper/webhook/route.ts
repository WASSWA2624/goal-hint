import { createShulekeeperWebhookHandler } from "@/server/members/shulekeeper-http";

export const runtime = "nodejs";
export const POST = createShulekeeperWebhookHandler();
