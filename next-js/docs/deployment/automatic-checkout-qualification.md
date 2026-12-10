# Automatic checkout staging qualification

Use the candidate from the release coordinator on `https://test.goalhint.com`. Record the release commit, archive digest, Next build, verified migration list and timestamp in the private release evidence. The automatic checkout source change has no hosted qualification record yet.

## Prepare the candidate

1. Run the [legacy payment cutover](payment-cutover.md) before switching the host. Preserve the inventory and disposition record. Copy a closed legacy fixture into the staging test accounts if the target lacks historical data.
2. Verify migration `20261210120000_automatic_checkout` through the applicable deployment pipeline. MariaDB uses the [hosted SQL](../../prisma/mariadb/20261210120000_automatic_checkout.sql) and MySQL uses the [Prisma migration](../../prisma/migrations/20261210120000_automatic_checkout/migration.sql). Verify `CheckoutPayerChallenge` and the application role's SELECT, INSERT, UPDATE and DELETE grants, and verify nullable payer metadata permits old registered-number requests to load and settle. Test the migration and replay on an isolated database before the hosted run. [Application grants](payment-checkout-grants.sql), [isolated checkout integration](../../tests/automatic-checkout.integration.mjs).
3. Confirm `test.goalhint.com` uses its `FLWSECK_TEST-` key, matching webhook secret and bound HTTPS webhook path. Save a valid Business receipt email in staging. Verify the candidate's webhook refuses an unsigned request. Confirm Terms and Privacy are published, a payment support channel is enabled, and Paid Access On applies only to the designated test members. Use the [private settings workflow](how-to-deploy.md#update-hosted-web-settings) and [payment availability details](../../../implementation-docs/payments.md#availability).
4. Prepare disposable, admitted test accounts for MTN and Airtel and separate accounts and sessions for negative tests. Use test payer numbers accepted by the merchant's sandbox direct-charge flow. Keep the account and alternate payer numbers distinct. Plan for the per-account and per-number SMS limits and the one-minute resend cooldown. Seed Starter at UGX 1,100, Basic at UGX 2,200 and Pro at UGX 5,500 in the isolated staging test catalogue, or schedule the run during a controlled staging window with those three prices. Give the split cases sufficient spendable wallet credit through the audited owner workflow. Use separate funded attempts for success and failure checks. Prepare a pre-cutover historical receipt/account/audit reference with private evidence if retained under the usual rules.
5. For authorized Yoola delivery, configure `YOOLA_SMS_API_KEY` and the approved `YOOLA_SMS_SENDER` if used. An already-authorized test destination can be used for delivery. If no such handset is available, use the private transport fixture below. Keep OTPs and phone numbers out of screenshots, traces, logs and the evidence file. Record whether the test used an authorized destination or the transport fixture. Physical delivery on the production handset requires its own authorized check. [Yoola adapter](../../src/server/members/yoola-messaging.ts), [Yoola messaging notes](../yoola-messaging.md#checkout-verification).

## Run the checkout cases

From `next-js`, generate a private evidence file with the exact case names and required fields. The file holds private evidence references, checkout request UUIDs, sandbox transaction IDs and expected access details for designated fixtures.

```sh
node scripts/qualify-staging-checkout.mjs --template > checkout-evidence.json
```

For each case, record the account checkout request ID and browser-generated `requestKey` from the request, the sandbox transaction ID from the verified provider record, and a sanitized evidence reference. The registered flow begins provider authorization without a Goal Hint SMS. For the alternate cases, check that the quote is visible before requesting the SMS. Enter the code and confirm that **Verify and pay** confirms the current quote and terms and starts the charge after a match. Use the provider's authorization surface for any PIN or network challenge.

Before starting each successful package case, record its expected member UUID, plan UUID and configured plan duration in `expectedGrant`. Record the expiry of the entitlement the purchase should follow in `previousEndsAt`, using UTC ISO format with milliseconds. Use `null` when the grant should start at settlement. Use an isolated fixture with valid existing access for at least one case and settle before it expires to prove the appended start. Keep fixture access and catalogue settings fixed until the case settles. Use zero earned-day extension for these cases.

Confirm the merchant's fee configuration leaves the member's Flutterwave charge equal to the quoted cash. A new successful payment needs both the provider's `amount` and `charged_amount` to equal the stored quote.

| Case | Network and payer | Base | Wallet | Cash to verify | Expected result |
| --- | --- | ---: | ---: | ---: | --- |
| `mtn-registered` | MTN registered Starter | 1,100 | 0 | 1,100 | One receipt and period |
| `airtel-registered` | Airtel registered Basic | 2,200 | 0 | 2,200 | One receipt and period |
| `mtn-alternate` | MTN alternate Starter | 1,100 | 0 | 1,200 | One receipt and period |
| `airtel-alternate` | Airtel alternate Basic | 2,200 | 0 | 2,300 | One receipt and period |
| `mtn-split` | MTN registered Pro | 5,500 | 1,000 | 4,500 | One receipt, one wallet debit and one period |
| `airtel-split` | Airtel alternate Pro | 5,500 | 1,000 | 4,600 | One receipt, one wallet debit and one period |
| `mtn-topup` | MTN alternate top-up | 2,000 | 0 | 2,000 | One receipt and one credit |
| `airtel-topup` | Airtel registered top-up | 2,000 | 0 | 2,000 | One receipt and one credit |
| `mtn-cancel` | MTN registered Pro | 5,500 | 1,000 | 4,500 | Provider-confirmed cancellation, hold released and no allocation |
| `airtel-fail` | Airtel alternate Pro | 5,500 | 1,000 | 4,600 | Provider-confirmed failure, hold released and no allocation |

For both negative provider cases, observe no access extension or wallet entry. Back navigation or closing the provider page can leave a pending payment. Record it as unresolved until the server independently verifies the final outcome. If the sandbox cannot produce a verifiable final case, record the provider limitation, preserve the pending case for follow-up, and attach the isolated integration test evidence separately. The hosted accounting gate still requires the verifiable outcome for its corresponding case.

### Run a case with the private Yoola transport fixture

Use the same candidate source, sandbox key, application database URL and staging runtime values as the active candidate. Run in a private interactive terminal with recording disabled. Set `CHECKOUT_STAGING_MEMBER_ID` and `CHECKOUT_STAGING_MEMBER_SESSION` for the designated disposable staging account, `CHECKOUT_STAGING_PLAN_ID` for package cases, and `CHECKOUT_STAGING_PAYER_PHONE` for alternate cases. Keep these values in the private process environment. Use the raw staging member cookie value for the session. Close the shell and revoke the disposable session after testing.

```sh
node --conditions=react-server scripts/qualify-staging-checkout.mjs --exercise mtn-alternate
node --conditions=react-server scripts/qualify-staging-checkout.mjs --exercise airtel-alternate
```

The exercise accepts every case in the table. It verifies the designated session, shows the exact quote, and asks for confirmation before sending or charging. For an alternate case it routes the Yoola adapter into an in-process transport fixture, asserts the one outgoing payload and normalized recipient, verifies a wrong code leaves no request, then submits the actual generated code in memory. A replay must resume the same request. The operator opens the pinned real sandbox authorization URL privately. The actual staging return and webhook reconcile the same database record. Capture the case output without retaining the private authorization URL. The exercise starts a real sandbox transaction and can debit or credit the designated staging wallet through normal settlement rules. It sends no handset SMS. Use browser fixtures for user-interface checks that require entering a code manually.

## Verify operator observations

- **Pricing and route switches.** At checkout, verify all three alternate totals before SMS, then switch to registered and verify the base prices return. For both split examples, inspect the quote's wallet contribution and cash due. Verify wallet-only checkout uses the base price and grants immediately. Redeem existing earned days and verify the extension or redemption flow where eligible.
- **Delivery and error paths.** Use fresh test attempts for the blocked case keys. Submit a wrong six-digit code, an expired code, the old challenge after resend, the old challenge after a number change, a valid challenge from another session, a valid challenge with another attempt's selection and key, and an unconfirmed quote. Leave these attempt keys uncharged. Use the isolated integration fixture's clock to check acceptance just before 24 hours after issuance and rejection at the boundary. For delivery failure use the isolated transport fixture returning an error and verify retry/help, without an external charge. Confirm only the test sink or destination receives each code, code entry shows the full entered number, status masks the payer number, and the registered number and phone verification status remain unchanged.
- **Back, retry and replay.** On the provider screen, go back and resume the same request and reference. Repeat the successful code submission or the authorized provider start for that same attempt. Run repeated account status checks, replay the signed return and replay the actual authenticated webhook through the sandbox delivery tools. Confirm accounting is unchanged. Where possible allow one independent webhook to settle before following the browser return. Deny the exact payment/status on the other member's session. Confirm payment help links use configured support.
- **Funding and late settlement.** While split authorization is unresolved, check that spending treats the wallet amount as reserved and a competing purchase cannot consume it. On confirmed failure, the restored spendable balance must match the captured starting balance. Use isolated transport fixtures for a definitive start refusal, an ambiguous start, and a by-reference lookup that still reports no transaction after the 30-minute start window. The last case uses an attempt with no saved authorization and no observed provider transaction. Verify that **Check payment status** releases the hold under those conditions and the original reference can reconcile a later exact success once. For a saved authorization or an observed provider transaction, verify that local expiry and a missing lookup leave the hold in place. Capture the pending hold, final wallet ledger rows and exact status links. If late success cannot use the original funding and the cash credit would exceed the existing per-entry or balance limit, verify the cash receipt remains unallocated for reconciliation.
- **Owner number transfer.** On disposable accounts, verify that an unresolved top-up or split charge on the source or destination blocks **Edit Login** from moving the number and benefits. Verify that a resolved payment with its hold released permits an eligible transfer.
- **Desktop, mobile and Flutter.** Repeat quote switches and verification at compact and desktop widths in both themes. Use the checkout steps **Package** and **Pay**. Verify code paste, autofill hint, resend, change-number, error and progress behavior. Verify a supported native Flutter host hands authorization to the system browser and account status still reconciles when returning. Do not capture OTPs, authorization URLs, provider credentials or full payer numbers in screenshots.
- **Retired entry points and historical reads.** Load a pre-cutover draft in a new candidate tab and follow stale proof-edit links. Repeat historical proof actions against `/api/account/checkout` and the compatibility `/api/account/payments` from the signed-in test session. Verify they cannot submit, attach, withdraw or re-open proof. Confirm the old owner review action and receiver-setting action reject writes. Review the direct historical member and owner receipt links, scoped account record, retained evidence and audit link. Use only the restored test fixtures for this check.

## Verify exact accounting and record disposition

Run the verification with a SELECT-only staging connection (database `ghprod_test` on the staging host or its approved local tunnel) in `CHECKOUT_STAGING_READ_URL`. Use the existing staging trust store or set `GOAL_HINT_DATABASE_TLS_CA_FILE` when staging uses a private certificate authority. Use the existing staging-only sandbox key in `GOAL_HINT_FLUTTERWAVE_SECRET_KEY`. Leave credentials in the private runtime environment. The command reads the existing Flutterwave transaction and opens a read-only database transaction. It never starts a charge or dispatches SMS.

```sh
node scripts/qualify-staging-checkout.mjs --validate-evidence checkout-evidence.json
node --conditions=react-server scripts/qualify-staging-checkout.mjs --verify checkout-evidence.json
```

The verifier checks the exact UGX cash quote, successful or final failure outcome, request reference, distinct transaction ID, the matching receipt and grant or ledger entry, release of final holds, and absence of requests for blocked attempts. A package grant must match the expected member, plan and configured duration. It starts at the later of settlement and the recorded entitlement expiry and ends one configured duration later. A successful new payment must report both `amount` and `charged_amount` equal to the stored cash due. A provider-confirmed failure or cancellation can report zero charged. Keep a private results record with the release commit, migration and archive identity, sanitized evidence and any failed cases. Record actual owner-authorized production delivery and collection separately through the normal promotion workflow.
