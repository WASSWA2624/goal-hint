# Manual payment cutover

Run this procedure separately on staging and production. Keep the full release qualification evidence in a private location. The new application closes member proof routes, owner manual approval and receiving-number edits, and pending-review alerts as soon as it serves traffic.

1. Verify the target database and existing DDL with the deployment procedure. Keep the previous release available for authorized owner reconciliation during the cutover. Take the normal rollback snapshot and confirm both provider accounts used for legacy transfers are accessible to the reconciler.
2. Put member checkout and manual-transfer instructions into maintenance before the final inventory. Block member `POST /api/account/checkout` and `POST /api/account/payments` on every previous-release instance and drain in-flight manual writes. Stop the old payment-review alert worker and scheduled `payments:alerts` invocation. Keep the Flutterwave verification and webhook routes running. Record the freeze time, monitor the retired receiving accounts for transfers sent using previously saved instructions, and use the private support channel for any later transfer.
3. From `next-js/` using the approved target environment, run the inventory below on the target database, substituting the approved schema name. It enforces a read-only database session and checks the reported schema. Its JSON contains private request and receipt IDs, counts, and up to 100 unresolved records per category. An exit code of 1 means the inventory failed or blockers remain. Use the counts and `ready` value to judge the result.

   ```sh
   node --conditions=react-server scripts/payment-cutover.mjs --expected-database "$PAYMENT_CUTOVER_SCHEMA"
   ```

4. Reconcile each open request using the previous release's private owner workspace and authoritative MTN or Airtel records. Verify the payment, amount, recipient and rightful payer before allocating. For missing or invalid transfers, close the request with a reason. Reconcile verified unallocated or disputed receipts before releasing the checkout, including refunds confirmed by the provider when an eligible allocation is impossible. Match incoming transfers from the last reconciled statement through the freeze against allocations and refunds. Investigate unmatched transfers even when no report exists or a report was rejected with unverified proof. Record the disposition, actor, time, supporting provider record and any legacy receipt ID in the restricted finance/support case. Keep original receipts and evidence under the existing retention and access rules. Flutterwave outcomes continue through the provider reconciler.
5. For an externally confirmed refund or no-funds finding that remains unallocated in the legacy data, record the existing case in a private JSON array. Each `caseId` is an opaque internal ID of 6 to 64 letters, digits and hyphens, starting with a letter. Keep phone numbers and transfer IDs inside the linked case evidence. The following entries are fictional.

   ```json
   [
     {"receiptId":"11111111-1111-4111-8111-111111111111","caseId":"PAY-EXAMPLE-1","outcome":"refunded","amountUgx":2300},
     {"receiptId":"22222222-2222-4222-8222-222222222222","caseId":"PAY-EXAMPLE-2","outcome":"no-provider-funds"}
   ]
   ```

   ```sh
   node --conditions=react-server scripts/payment-cutover.mjs --expected-database "$PAYMENT_CUTOVER_SCHEMA" --dispositions /private/path/payment-dispositions.json
   ```

   The command rejects unknown or already allocated receipt IDs, refund amounts differing from any stored verified amount, and no-funds findings for verified receipts. The report records accepted dispositions and still requires closure of every open request. The approver must independently check the cited cases. Store the checked manifest and successful output with the release evidence.
6. Drain previous-release owner review writes and rerun the inventory with the freeze still in place. Proceed only with `ready: true` and exit code 0. Deploy after the clean check. Remove the ingress maintenance rule once every app instance serves automatic checkout. Verify both member POST URLs refuse the legacy actions, owner review and settings write endpoints refuse the retired actions, and a historical receipt and screenshot remain available to their authorized readers. Keep the original case log available for later support.

If rollback is necessary, pause new checkout starts and keep the candidate Flutterwave return, webhook and status reconciliation available for every attempt created by the automatic release. The previous release's reconciler supports only the old package cash quote. Keep the candidate reconciler active for those references until they are settled or the provider confirms they can no longer settle. If the candidate reconciliation routes cannot be retained during an emergency frontend rollback, keep checkout in maintenance and preserve the candidate application for reconciliation.

Keep the previous release's manual-write routes and instructions blocked. Reconcile any late legacy transfer privately and respect every recorded disposition under its original receipt identity.
