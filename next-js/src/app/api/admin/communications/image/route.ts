import { adminRoute } from "../../../../../server/admin/admin-http.ts";
import { readCommunicationImage, uploadCommunicationImage } from "../../../../../server/communications/image.ts";

export const runtime = "nodejs";
export const GET = adminRoute(readCommunicationImage, { passiveSession: () => true });
export const POST = adminRoute(uploadCommunicationImage);
