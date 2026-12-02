import { adminRoute } from "../../../../server/admin/admin-http.ts";
import { passwordRequestPassiveReadHeader } from "../../../../domain/admin-password-requests.ts";
import { createAdminPasswordRequestHandlers } from "../../../../server/admin/password-requests-http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handlers = createAdminPasswordRequestHandlers();
export const GET = adminRoute(handlers.GET, { passiveSession: request => request.headers.get(passwordRequestPassiveReadHeader) === "1" });
export const POST = adminRoute(handlers.POST);
