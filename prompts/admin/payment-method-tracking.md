# Track the paying number and network in Admin Payments

**Status** — Implemented in source. Hosted verification is pending.

Help the owner answer two questions about a Mobile Money payment in **Admin → Payments**. Show whether checkout used the member’s Goal Hint registered number or another number, and whether the payment used MTN or Airtel. Let the owner use both criteria together.

## Implementation

- Use the stored `PaymentSubmission.payerRoute` and `payerNetwork` through the existing owner payment list and detail reads. Reuse existing domain types and owner and account scope. No schema migration is required.
- Show a compact summary such as **Registered number · MTN** or **Another number · Airtel** in the list. Show the paying-number category and mobile network in the selected payment’s details. Preserve each available recorded value for historical payments. Use a concise unavailable label for a missing value, and base the category on the payment record as created. Generic Flutterwave records provide no network evidence by themselves.
- Add **Paying number** to **Advanced Filters** with registered and another-number choices. Combine it with the existing network, status and search criteria. Apply the same criteria to counts and pagination, preserve them in the URL, and clear the new filter on reset. Existing URLs without the new criterion continue to work.
- Keep the existing wallet-only and split payment details, payment status and support paths. Keep the current visibility of phone values and the existing authorization, payout, settlement and entitlement behavior. Reuse the shared payment workspace, filter controls and theme tokens.

## Verification

- Use synthetic records to check all four route and network combinations, wallet-only and split funding, historical records with only one value and historical records without either value. Check rows, selected details and any previously available masked phone display.
- Check combined filtering, search, counts, pagination, reset, and existing URLs. Check the list, details and filter dialog at mobile and desktop widths in light and dark themes.
- Update `docs/APP_OVERVIEW.md`, `implementation-docs/payments.md` and `implementation-docs/ui-implementation.md` against the resulting source. Record hosted verification separately when the release owner deploys the feature to Development/staging.
