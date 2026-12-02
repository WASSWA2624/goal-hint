import { adminRoute } from "../../../../../server/admin/admin-http.ts";
import { exportUsers } from "../../../../../server/admin/user-export.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = adminRoute(exportUsers);
