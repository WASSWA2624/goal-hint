import { adminRoute } from "../../../../server/admin/admin-http.ts";
import { json } from "../../../../server/http/private-http.ts";

const retired = async () => json({ message: "Manual payment review alerts have retired." }, 410);
export const GET = adminRoute(retired);
export const POST = adminRoute(retired);
