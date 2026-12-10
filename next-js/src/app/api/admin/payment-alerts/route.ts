import { adminRoute } from "../../../../server/admin/admin-http.ts";
import { json } from "../../../../server/http/private-http.ts";

const retired = adminRoute(async () => json({ message: "Manual payment review alerts have retired." }, 410));
export const GET = retired;
export const POST = retired;
