import { adminRoute } from "@/server/admin/admin-http";
import { exportUsers } from "@/server/admin/user-export";
import { seed } from "../../../../fixture";

seed();
export const POST = adminRoute(exportUsers);
