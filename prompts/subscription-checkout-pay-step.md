# Compact the subscription Pay step

Update Subscribe in `next-js/`. Keep the approved Package screen and its tap-to-Pay behavior. Prioritize payment with the registered number.

## Pay layout

- Remove “Choose how you’d like to pay” and “Your package.” Keep the selected package name and duration together, show the quoted UGX price below, and add a **Change package** action that returns to the package picker.
- Replace the three Mobile Money tiles with two compact, full-width choices. Select **Pay with registered number** by default when Flutterwave is ready and retain its **Recommended** designation. **Pay with another number** opens a separate step to choose an available manual MTN MoMo or Airtel Money provider. Keep manual payment available independently of Flutterwave readiness.
- Preserve manual receiving details, receipt evidence, review and administrator approval. Preserve existing wallet and credit flows. Limit manual layout changes to the new provider-selection step.

## Pay with the registered number

- Show the signed-in member’s registered number as read-only. Use logo-labelled radio options for **MTN Mobile Money** and **Airtel Money**. Keep the **Terms** checkbox and the existing customer email field visible and required, with a short, neutral label or hint as needed. Keep validating the entered email and sending it in Flutterwave’s customer `email` field. Enable **Pay** only with an eligible current quote, a valid network, accepted terms and a valid customer email.
- Show the price only in the package summary. Remove the duplicate amount and provider-name boilerplate from the Goal Hint Pay form. Keep actionable status and recovery messages.
- Skip the manual **Payment Details** and **Review** steps. Reuse the existing Flutterwave Uganda direct Mobile Money charge and bind it to the authenticated account’s registered number on the server. Follow the provider authorization redirect and any network instructions returned. A phone prompt may be part of authorization. Avoid promising an immediate or universal phone prompt. Keep Mobile Money PIN entry on the provider or network side.
- Reuse the existing verified callback and status reconciliation. Show pending status or recovery actions when needed. Issue exactly one access period after the server verifies success, the matching transaction reference, the exact quoted amount and UGX currency. Preserve access scheduling and the validated return to the originating feature. [Uganda Mobile Money charge](https://developer.flutterwave.com/api/charge/uganda-mobile-money), [Flutterwave webhooks](https://developer.flutterwave.com/docs/webhooks).

## Admin business receipt email

Add a **Business receipt email** field under **Admin → Settings → Payments**, alongside the manual MTN and Airtel receiving numbers. Reuse the existing owner-authorized payment settings. Validate and persist the address privately on the server. Give the owner a way to replace it and show only its configured status after save or reload. Keep the address out of client responses, audit records and the repository.

Saving this setting records a destination for future receipt use. The Flutterwave charge continues to use the customer-entered email. Changing email entry or routing is future work after the owner confirms whether customers can pay without entering an email and Flutterwave confirms the intended receipt routing. Verify live routing with distinct test payers before enabling it. Sandbox receipts go to the business mailbox by design. Ship the compact layout and Admin field independently of that follow-up. [Flutterwave testing](https://developer.flutterwave.com/docs/testing).

## Verify and document

- Reuse shared controls, control heights, theme tokens and navigation progress. Verify compact and desktop layouts in light and dark themes. Cover package changes, Pay eligibility, both networks, pending and failure recovery, duplicate callbacks, manual submission and approval, and wallet or credit payment.
- Verify that a missing or invalid customer email blocks Pay and that the valid entered address is sent to Flutterwave even when a business address is configured. Verify that the owner can save a valid business address and see its configured state after reload. Check that invalid updates are rejected and that the stored value stays server-side.
- Update `docs/APP_OVERVIEW.md` and the affected `implementation-docs/` topics with the implemented behavior and verified provider limits.
