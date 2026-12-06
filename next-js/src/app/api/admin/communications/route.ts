import { adminRoute } from "../../../../server/admin/admin-http.ts";
import { createCommunicationManagementHandlers } from "../../../../server/communications/admin-http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handlers = createCommunicationManagementHandlers();
export const GET = adminRoute(handlers.GET, { passiveSession: () => true });
export const POST = adminRoute(handlers.POST);
