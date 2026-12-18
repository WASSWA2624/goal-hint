import { createHash, randomUUID } from "node:crypto";

let sequence = 100;

/** Seed a pre-cutover payment and its original receipt without reopening the retired write paths. */
export async function seedLegacyCheckout(database, { who, planId, at, method = "mtn", walletUgx = 0, status = "pending", image,
  purpose = "plan", priceUgx = 5000, amountUgx = priceUgx - walletUgx }) {
  const id = randomUUID(), receiptId = randomUUID(), reference = `L${++sequence}`;
  const transactionId = `LEGACY${randomUUID().replaceAll("-", "").slice(0, 18).toUpperCase()}`;
  const receivingNumber = method === "mtn" ? "256700000901" : "256700000902";
  const open = status === "pending";
  await database.transaction(async tx => {
    await tx.paymentSubmission.create({ data: {
      id, accountId: who.accountId, reference, source: "checkout", purpose, planId: purpose === "plan" ? planId : null,
      planName: purpose === "plan" ? "Weekly" : "Account credit", durationDays: purpose === "plan" ? 7 : null,
      priceUgx, walletUgx, method, workflowVersion: 2, status, receivingNumber,
      payerPhone: who.phone, claimedNetwork: method, claimedTxnRef: transactionId, claimedTxnKey: transactionId,
      claimedAmountUgx: purpose === "topup" ? priceUgx : amountUgx, submittedAt: at, reservationActive: open,
      ...(open ? { reservationUntil: new Date(+at + 48 * 3_600_000) } : { decidedAt: at, decidedBy: "member" }),
    } });
    await tx.paymentReceipt.create({ data: { id: receiptId, provider: method, transactionId, transactionKey: transactionId, intendedSubmissionId: id } });
    await tx.paymentReceiptClaim.create({ data: { id: randomUUID(), submissionId: id, receiptId, amountUgx, payerPhone: who.phone,
      createdAt: at, paidAt: at, original: { text: "Original fixture evidence", extracted: { amountUgx } },
      ...(image ? { image, imageSha256: createHash("sha256").update(image).digest("hex") } : {}),
    } });
    if (!open) await tx.paymentEvent.create({ data: { id: randomUUID(), submissionId: id, action: status, actor: "member", createdAt: at } });
  });
  return { id, receivingNumber, transactionId };
}
