# Subscription checkout

## Production diagnosis

Trace the designated member's Paid Access override, current access, active plans, hosted readiness and spendable wallet through Subscribe and the checkout service. Keep global Paid Access Off during the member test. Verify each stored manual receiver and the published notices and support channels. Record only readiness results in release evidence.

## Implementation

Reuse shared unlock controls and Login routing, return new registrations to Matches, and keep a validated purchase destination. Show payment options when a package is selected, use a server quote for Mobile Money, and keep the existing manual receipt, wallet and request-status flows. Show support when checkout is unavailable and expose method-specific setup in Admin Settings.

The staging Standard page allowed the payer to edit the phone. Sandbox probes accepted direct Uganda Mobile Money for MTN and Airtel and returned a provider OTP redirect. New automatic charges use that API with the authenticated account phone. Retain the existing request records and compatible in-progress Standard links.

## Qualification

Verify guest, member, trial and paid access, checkout funding and source navigation in light and dark. Cover successful, pending, cancelled, retried and duplicate provider outcomes and reject unmatched amount or currency. Qualify the provider's registered phone and authorization behavior with sandbox before promoting. Record unsigned webhook rejection, provider delivery, verified collection, access issuance and confirmed settlement separately. A separately authorized live test also requires the owner's phone authorization.

Preview and apply the matching private configuration through the deployment runbook. Verify each hosted migration ledger and promote the same tested archive from staging to production after qualification.

## Verification record

- Local Chromium covered the unlock and checkout journeys in light and dark. MySQL 8.4 verified manual approval, wallet funding, cancellation, reference, amount and currency checks, duplicate reconciliation and access allocation. Flutter navigation and WebView tests passed.
- Staging `7b4b35e5` verified the direct sandbox provider flow. The signed webhook returned HTTP 200 and the database showed one approved UGX 1,000 payment, one receipt and one access period before the browser return. Replay created no duplicate. [Release evidence](../../implementation-docs/deployment-and-version-control.md#flutterwave-checkout-configuration).
- Production activated the same `7b4b35e5` archive after staging passed. The production Chrome smoke and both hosted schema verifications passed. Production’s live credential was restored on the new release. Live purchase verification requires separate owner authorization. [Release evidence](../../implementation-docs/deployment-and-version-control.md#flutterwave-checkout-configuration).
