import { createHash } from "node:crypto";
import { checkEvidence, confirm, quote, rememberImage, settings, view } from "../../../fixture";
import { checkoutEvidenceWarnings } from "@/domain/checkout-evidence";
export const dynamic = "force-dynamic";
export function GET() { return Response.json(view()); }
export async function POST(request: Request) {
  const form = await request.formData(), body = JSON.parse(String(form.get("payload")));
  if (body.action === "check-evidence") return Response.json(checkEvidence(body.evidence));
  if (body.action === "quote") return Response.json(quote(body.selection));
  const current = view().requests.find(row => row.id === body.id);
  if (body.action === "confirm" || body.action === "attach" && current) {
    const image = form.get("image"), proof = body.proof;
    const warnings = proof ? checkoutEvidenceWarnings({ text: proof.original.text, screenshotText: typeof proof.original.extracted.screenshotText === "string" ? proof.original.extracted.screenshotText : "",
      messageSource: proof.original.extracted.messageSource, screenshotOcr: proof.original.extracted.screenshotOcr,
      hasImage: image instanceof File, transactionId: proof.transactionId, amountUgx: String(proof.amountUgx) }, current?.method === "airtel" ? "airtel" : body.selection?.method ?? "mtn",
    { mtn: settings.mtnNumber, airtel: settings.airtelNumber }) : [];
    if (warnings.length && !proof.warningsAccepted) return Response.json({ message: "Review the evidence warning before continuing." }, { status: 409 });
    const saved = current ?? confirm(body.selection, body.requestKey, proof);
    if (current) {
      current.receipts.push({ id: crypto.randomUUID(), transactionId: proof.transactionId, amountUgx: proof.amountUgx,
        paidAt: proof.paidAt, verified: false, withdrawn: false, disputed: false, canWithdraw: true });
      current.status = "pending";
      current.reportedUgx = proof.amountUgx;
      current.revision++;
    }
    if (warnings.length) saved.reason = "Evidence differences submitted for admin review. No payment is verified in this preview.";
    if (image instanceof File) rememberImage(saved.id, createHash("sha256").update(Buffer.from(await image.arrayBuffer())).digest("hex"));
    return Response.json(saved);
  }
  if (body.action === "withdraw" && current) {
    const receipt = current.receipts.find(item => item.id === body.claimId);
    if (receipt && !receipt.withdrawn) { receipt.withdrawn = true; receipt.canWithdraw = false; current.revision++; }
    return Response.json(current);
  }
  if (body.action === "cancel" && current) {
    current.status = "cancelled"; current.decisionActor = "member"; current.reservationUntil = null; current.revision++;
    return Response.json(current);
  }
  return Response.json({ message: "Synthetic fixture action unavailable" }, { status: 400 });
}
