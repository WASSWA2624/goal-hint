import { adminRoute } from "../../../../server/admin/admin-http.ts";
import { createAdminTipsterHandlers } from "../../../../server/admin/tipster-http.ts";
const handlers = createAdminTipsterHandlers();
export const GET = adminRoute(handlers.GET);
export const POST = adminRoute(handlers.POST);
