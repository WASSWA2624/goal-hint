# Synthetic member payment fixtures

Run `python scripts/verify-payments-rendering.py --serve` to serve the private
Account and Subscribe routes. The fixture checks the server responses for
historical payments, wallet navigation, and the absence of manual payment
controls.

Run `python scripts/preview-checkout.py --playwright-module <path-to-playwright-index.mjs>`
for interactive Package and Pay checks in light and dark mode on mobile and
desktop. It exercises the registered and alternate payer routes, price changes,
split funding, SMS confirmation, provider navigation, and historical receipt
links. The browser intercepts authorization and the SMS actions with synthetic
responses. No wallet, messaging provider, or business database is contacted.

## Account Wallet and history

Use `python scripts/verify-payments-rendering.py --wallet-only --serve` to
run Wallet rendering checks. Pass `--fixture .tmp/payments-<id>` to reuse a
build from the same sources. Choose `credit` or `wallet-empty` on `/fixture`
and visit `/en/account?section=wallet`. The fixture session follows the top-up
link to Subscribe and preserves the scenario when the account refreshes.

`/en/account?section=payments&state=rejected&payment=00000000-0000-4000-8000-000000000404`
opens a historical request. Use `pending` or `reversed` to switch its
synthetic status. The fixture-only `/api/fixture/payments` endpoint accepts
same-origin POSTs with the test-session cookie. `{"action":"reset"}` resets
the selected state and `{"action":"approve"}` adds synthetic access for
testing refresh behavior.
