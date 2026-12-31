# Tipster Slips

## Shared filter dialog

[Slips filters](../next-js/src/components/slips/tipster-feed-filters.tsx) stage changes until Apply. Cancel discards them and Reset changes the draft. Kickoff inputs use the first kickoff and the Kampala day through its last included minute. Joined dates start at 1 November 2026 and end at the current time by default. The optional upper joined bound is checked server-side. When worker settings are active the enabled ranges from `GET /api/slips/bands` drive the odds choices. All odds includes gaps. Tipster activity does not consume automatic capacity. [Testing notes](../next-js/docs/goalhint-improvement.md)

The local Manual Build filter and picker share stored availability with Matches and Auto Build. Tipster code management and member-initiated generation continue through the existing dialog. Automatic Goal Hint codes are bound at publication; in current source an administrator can subsequently manage those codes without changing the published selections.

## Source implementation

The football worker cannot inspect Tipster selections in production. The
[Plan 316 preview](database-optimization-progress.md#hosted-rehearsal-and-recovery-gate)
reports this gap and keeps fixtures on hold. A separate read-only app check
found no Tipster selection links in the 523 older fixtures reviewed on 20
December. Permissions, immutable guards and the Tipster workflow are unchanged.

The [Prisma schema](../next-js/prisma/schema.prisma) maps 16 Tipster foreign
keys to their existing migration names. The unique profile code index already
supports code lookup. Removing the duplicate index declaration and updating
the schema snapshot resolved the isolated MySQL drift check. No database
constraint or index was modified in production.

The [20 December live-first release](deployment-and-version-control.md#20-december-live-first-slips-rollout) deployed the current browsing, scores and sharing changes to staging and production. The earlier releases below describe coverage at the time of each rollout.

This document describes repository source added by plan 314. The Tipster feature
and `20261216150000_tipster_slips` migration were deployed to staging and
production on 17 December 2026 in commit
`f07606154523160d34cad2aceb7d31a2bb110ae8`, Next build
`YK3vkHgWGMvfx58LABaXz`; both environments verified all 109 required migrations.
The public Tipster page and feed API return HTTP 200 in production. Deployment
does not verify an authenticated creator, purchase, webhook or payout journey;
those remain untested in production.

The follow-up performance-filter refinement was deployed to staging and
production at commit `421bfa6880a50c98985a9216b28afc5ef65c3630`, build
`BHyz8OSolasG9gU4mGpaj`. It replaces the performance period with the shared
date/range picker and summary cards. Staging passed the hosted Chrome gate.
Production was activated under the owner's explicit direction while its
published Best Slips cohort was empty; its populated-feed gate was not run.
Manual production browser checks verified the responsive tabs and controls,
and the API returned HTTP 200 for every odds band. Both feeds were empty during that rollout.
At that release, the Slips source tabs filled the available width on desktop
and compact screens. Goal Hint Slips opened by default at `/en/slips`;
Tipster Slips opened at `/en/slips?source=tipster`.

Public Tipster IDs were deployed to staging and production in commit
`b4d267cc2478e53b2359cda02a4d41cb4e0882b9`, Next build
`ASEvV9uPJsXxbRBUqvvin`; both databases verified all 110 migrations, including
`20261217120000_tipster_public_identity`. Staging passed the hosted Chrome
gate. Production was activated under the owner's explicit direction without
the populated-feed Best Slips Chrome gate. Post-deploy checks verified the
default Tipster tab, the Goal Hint tab at `?source=goalhint`, no horizontal
overflow at 390px, HTTP 200 for all five current odds-band APIs, and the live
`/r/AA0001` redirect to `/en/slips?source=tipster&tipster=AA0001`. At that release, production had
one approved Tipster identity (`AA0001`) and staging had none. The Tipster
feed and Best Slips archive had no published rows. Account-bound
share controls and a real slip link could not be exercised without a published
Tipster slip or authenticated creator session. Archive and publisher state
are separate: this web release generated and published no Goal Hint slips.

The current repository source removes the Goal Hint/Tipster source tabs and
combines both publication feeds at `/en/slips`. This source change is not
included in the hosted release recorded above. Tipster API filtering, purchase
checks, and authorized selection reads remain source-specific. The combined
view sorts by viewer status priority, then Tipster rating and win rate; Goal
Hint publications display **Goal Hint** in the Tipster card template.
The stored policy defaults free slip picks to authenticated members. The owner
can switch that audience and configure reapplication, publication limits,
price bounds and increments, earnings clearing days, and minimum payout.
Applications are free; the stored application-fee field is future-facing and
is not collected.

## Approval and creator identity

An authenticated member submits a nickname and private MTN/Airtel payout
details through Account → Tipster. The owner reviews applications at
`/admin/tipsters`, can approve or reject with a reason, suspend or restore an
approved account, and mark payout details verified. Payout verification is an
owner review; no mobile-money identity verification provider is connected.
Application events and owner actions are recorded. Each approved account gets
an immutable six-character public ID: two uppercase letters followed by four
digits, beginning at `AA0001` and advancing in sequence. `0000` is reserved;
the sequence rolls from `AA9999` to `AB0001`. Existing profiles receive stable
backfilled IDs ordered by profile creation time and profile ID. New allocation
locks the singleton Tipster settings row and reads the last public ID in the
same transaction, preventing concurrent approvals from receiving duplicates.
The old random `KT` profile code stays internal so sealed historical
publications are not rewritten. Ownership and all mutations use account IDs.

`TipsterPublicIdentity` is a separate, one-to-one table with a unique public ID,
database format check, and no-update/no-delete triggers. The migration does not
rewrite `TipsterProfile` or sealed slip rows. The web role needs `SELECT, INSERT`
on the new table and no update/delete rights; see
[`tipster-public-identity-grants.sql`](../next-js/docs/deployment/tipster-public-identity-grants.sql).

Each approved Tipster can copy a public `/r/{tipsterId}` link from Account. It
redirects to the Tipster feed filtered by that ID and does not create member
referral rewards or change registration attribution. Legacy `/r/{tipsterId}?slip={slipCode}` links still filter the feed. The card shares `/en/slips?source=tipster&slip={slipCode}`, which also survives sign-in.

An approved creator can edit the nickname and payout details. Changing payout
provider, phone or account-holder name clears verification. Payout details are
visible to the account owner and authorized administrators only. Reapplication
after rejection is controlled by the owner setting. Suspended creators cannot
save or publish through the approved-owner service.

## Manual publication

A Tipster can start from an [Auto Build result](slip-builder.md#build-flow-and-result-handling) or choose legs in Manual Build. Auto Build applies the [selection risk policy](risk-management.md) at generation. A manual draft follows the Tipster validation and pricing rules below. Publishing a Tipster slip uses the creator's allowance and does not reserve capacity in the five Goal Hint bands.

`/en/builder` shows both tabs and opens Auto Build by default. Registered members can
edit a slip at `/en/builder?mode=manual`; ordinary accounts save private slips, while
approved tipsters and allowlisted administrators can save drafts for publication. On first
administrator builder or Tipster-account access, the server provisions an approved
Tipster application/profile and public ID for that administrator; no separate Tipster
application is required. Administrators can also save, publish and delete their own
drafts and manage their own slip codes. The server rechecks the current member-admin
phone allowlist for every builder request. Tipster pricing and daily publication limits
still apply; payout requests retain the existing verified payout-detail requirements.
Approved tipsters can also save or publish one generated Auto Build slip through the
same draft, code and confirmation controls. `GET /api/account/tipster?scope=builder`
returns the public profile ID, publication availability, shared daily allowance and
pricing for an approved Tipster or authorized administrator. Other eligible accounts
receive `{ role: "private", profile: null }`. The Builder uses a confirmed member
session to keep private controls available during temporary lookup failures, retries
the access read, and only exposes publishing controls from a valid server response.
Fixture search requires a signed-in,
unblocked account; Tipster draft and publication operations require current Tipster
approval or current administrator authorization. Regular member draft operations use
the separate private-slip API. Fixture browsing uses the shared Matches feed for scheduled future fixtures. Supported picks use the existing regulation
settlement definitions for result, double chance, match and team goals, BTTS and
the supported result/total and double-chance/total combinations. One outcome
per fixture is enforced. The [price reader](../next-js/src/server/tipsters/tipster-prices.ts)
checks the same public odds permission, occurrence and verified selection as
Match Details. Picker, draft and publication prefer the highest eligible price
and use the exact stored bookmaker projection when no full quote is available. Publication rechecks the fixtures, price policy,
future kickoff and Kampala calendar-day limit in a profile-locked transaction.

## Private member slips

Registered members without an approved Tipster profile can save Auto Build results
to `MemberPrivateSlip`, a distinct account-owned store. `GET` and `POST
/api/account/private-slips` list, save, update and delete only rows belonging to the
verified member; the route rejects publish and sell actions. `POST
/api/account/tipster` booking-code generation accepts a private slip ID only after
checking that same account ownership. The private records and their bookmaker codes
are not `TipsterSlip` rows, so they do not appear in public or tipster listings and
cannot be shared, published or purchased. No Tipster application or profile is created for this workflow.
Account → My private slips shows the latest 50 slips and lets the owner manage codes,
reopen an available slip in Manual Build, or
delete it. `GET /api/account/private-slips?id={id}` checks the verified member account
and returns only that owner's current fixture-backed draft. Booking-code edits and
deletion remain owner-scoped. The corrected `20261225133000_member_private_slips`
migration and private-slip workflow are deployed to staging and production in
commit `eb03653c8501c4ddc43bafca129a651b3f739caf`. Owner-scoped reads and writes
remain enforced by the member service; hosted authenticated management flows
were not exercised. [Private API](../next-js/src/app/api/account/private-slips/route.ts),
[owner checks](../next-js/src/server/tipsters/tipster-service.ts).

Odds stay as decimal strings from the stored four-place quote through fixture
search, draft view and authorized desktop/mobile slip rows. Combined odds use
integer arithmetic and one half-up rounding to four places only when every leg
has a usable quote and the result fits the publication column; otherwise the
total is unavailable. An authorized viewer can see a missing publication price
from the same fixture, kickoff, market and outcome using current pre-match,
closing or recovered pre-match evidence. A complete set of legs can supply a
missing total for display, search, sorting and filtering. Saved prices, archived
totals and the signed publication remain unchanged. Locked cards cannot use
this lookup to infer private picks.

Draft JSON is mutable and can be edited or deleted by its creator. Publication
creates an append-only `TipsterSlipPublication` and immutable ordered
`TipsterSlipSelection` rows with a copied team, competition, kickoff, market,
outcome, price and price amount. Editing a published slip creates a separate draft
from the original draft JSON and leaves the immutable publication intact.
Unpublishing changes its public status to hidden, which blocks public access and
new sales while confirmed buyers retain access. Deletion removes a published row
only when it has no purchase records and every fixture remains eligible; otherwise
it archives the slip as hidden and retains buyer, payment and settlement records.
These owner actions are account-scoped and audited. Owner moderation can hide or
suspend a slip while preserving confirmed buyer access. The default allowance is three publications per Africa/Kampala day;
the profile lock prevents concurrent requests from bypassing the cap.

Manual Build reuses the Matches card, search, filters and pagination. It
loads 50 future scheduled fixtures per page, with all eligible forecast outcomes
and no Best picks restriction. The shared Markets picker offers one radio choice
across supported groups. Available authorized forecast probabilities and exact
quotes appear beside the outcome and in editable slip rows. Published Tipster
rows continue to omit forecast probabilities. The current slip survives tab and
detail navigation within the browser session. Save and Publish use the existing
account API and publication rules. [Builder](slip-builder.md).

## Discovery, privacy and settlement

`/en/slips` combines Goal Hint and Tipster publications in one feed. Existing
`source` query values no longer select a separate view. Tipster parameters such
as `slip` and `tipster` still target the corresponding shared card. The common
calendar filters both feeds by fixture kickoff; Tipster performance remains a
separate rolling 30-day measure.
The public API accepts inclusive `from` and `to` reporting dates up to 366 days.
Omitting dates selects Today. The combined feed's default sends an inclusive
today-through-365-days range so it includes today's and upcoming fixtures.
Explicit `period=all` includes all dates. Saved
Tipster links can restore search, sort, status, dates and validated filters. A
direct slip link overrides conflicting criteria. Tipster cards in the combined
list still return published metadata only.
`GET /api/tipster-slips/{code}` returns selections only for the creator, a
confirmed buyer account, a free slip allowed by policy, or a signed-in member
under the default free audience. Otherwise the response contains
`selections: null`; metadata does not include fixture names or picks. API
responses are private no-store. A copied URL never grants paid access. All six
totals use the full filtered cohort before status selection and pagination. For
the default sort the server applies viewer status priority, then Tipster rating
and win rate before returning each page. Goal Hint publications use the same
viewer status priority in the combined list.

In the current UI, locked slip details show the shared slip summary, public
metadata, a neutral locked state and purchase controls. The client renders the
selection list only when the authenticated detail response is unlocked. The
detail service checks ownership, confirmed purchase and free-access policy
before it queries selection snapshots and fixture media. The locked metadata
query selects only the publication summary, and locked DTOs contain
`selections: null`; fixture IDs and selection fields do not reach the public
detail response. Paid and accessible free details render `SlipCardSummary`
with the shared `DesktopSlipRow` or `CleanLedgerSelection` numbered row
template. They retain immutable selections, quoted odds and available pick
probabilities. Team and league copy actions are independent of link sharing.
Visible published cards offer Share to every viewer. The recipient must
independently qualify to view selections. The detail service adds current
fixture status, available live or verified regulation scores and crest metadata
only to authorised selections.

[Tipster settlement](../next-js/src/domain/tipster-slips.ts) uses the immutable published selections. A missing,
unavailable or pending result keeps the slip
pending, even after a loss. Once all legs settle, any losing leg loses the slip. A correct pick with only void or cancelled companions wins. The [Goal Hint archive](automatic-slips.md#access-settlement-and-sharing) grades a mix of correct and void legs as void. For Tipsters an all-void
slip is void, and a slip with only void/cancelled legs is cancelled when any
leg was cancelled. Win rate uses only won and lost slips. Its period uses the
last verified settlement time. Average total odds
use saved publication odds from won/lost slips and exclude missing odds. The
current implementation reads at most 2,000 published slips per matched
tipster for a performance read and does not cache or maintain a settlement
aggregate; higher-volume results need a bounded aggregate before production
scale. Fixture picks use the shared odds reader, which honors the public-odds
setting and current odds-state freshness; unavailable or stale quotes remain
null and never contribute to total odds.

## Individual checkout and ledger

New paid orders require Uganda because publication, creator balances and payouts
are exclusively UGX. A local price and a settlement policy for each additional
currency are prerequisites for international sales. Free slips and historical
ownership remain accessible. The registered phone or an alternate number
verified by checkout SMS uses ShuleKeeper. Visa Card opens hosted Flutterwave
checkout. Neither the alternate plan fee nor subscription access applies.
See [shared routing](payments.md#availability).

A pending purchase belongs to the buyer. A signed ShuleKeeper success must
match the expected reference, payer, transaction and amount. Flutterwave
returns, webhooks and status checks trigger verification of the account,
method, reference, currency, transaction ID and both amounts on new orders.
Older Flutterwave orders retain their original verification rules.
A shared receipt identity and transaction locks prevent duplicate unlocking
or sale credits. A pending purchase does not prevent starting a new attempt
with a new request key; retries with the same request key remain idempotent.
Confirmed purchases appear in Account Overview.


Confirmed gross sales create append-only tipster and platform ledger entries.
The stored policy defaults to 60% of gross for the tipster and 40% for Goal
Hint. Tipster earnings are pending for the configured clearing period; a
dashboard read releases eligible entries to available. It is not a scheduled
release job, so pending entries may remain until the creator opens the
dashboard. The Flutterwave verification response currently used here does not
return an exact processor fee. Platform ledger rows therefore keep the fee and
net amount unknown (`null`); they do not assume 3%.

Creators can request any amount up to cleared available earnings after the
owner has verified payout details. A profile lock protects concurrent requests
and active requests reserve funds. Admin transitions are requested → approved
→ processing → paid, with failure/cancellation paths. The owner must enter a
transaction reference before marking a payout paid. The application does not
send the payout itself or independently confirm the disbursement. Verified
charge reversals revoke the purchase and append tipster/platform adjustments;
recovery beyond remaining sale funds is kept as a pending ledger debit to avoid
making available funds negative. Refund initiation and legal refund handling
are not implemented here.

## Routes, storage and verification

| Route | Access and behavior |
| --- | --- |
| `GET /api/tipster-slips` | Public published metadata, search and performance. |
| `GET /api/tipster-slips/fixtures` | Public scheduled fixture and market-price search; returns fixture market options, not creator picks. |
| `GET /api/tipster-slips/{code}` | Public metadata; pick projection is permission-gated server-side. |
| `GET /r/{tipsterId}` | Redirects a valid approved Tipster ID to the Tipster feed; an optional valid `slip` query opens that slip. It does not create member-referral attribution. |
| `GET/POST /api/account/tipster` | Authenticated account application, creator dashboard, purchased slips, draft, purchase and payout actions. Writes require same-origin checks. |
| `GET/POST /api/admin/tipsters` | Existing admin guard; application review, payout transitions, policy changes and moderation. |

The migration adds applications and append-only application events, permanent
profiles, immutable public identities, mutable drafts, immutable publications/selections, account-bound
purchases, tipster and platform ledgers, payout requests and singleton policy
settings. `TipsterAuditEvent`, profile identity and financial ledger rows have
database append-only or immutable triggers. The Prisma client is generated by
`npm run db:generate`.

Verified locally for this source change: schema validation and client
generation, TypeScript compilation, focused Tipster ID tests covering format,
sequence rollover, overflow, referral paths and the non-mutating identity
migration, plus existing focused tests for price policy,
missing odds, selection privacy projection, settlement, 60/40 splits and
payout transitions, admin-route guard tests, the shared theme-token audit, and
the theme SSR fixture. Staging on 16 December passed the hosted Chrome release
gate with zero page errors and verified the empty Matches and Best Slips states.
The Tipster source page rendered in light and dark themes; its feed API returned
HTTP 200 with `no-store`, and no Tipster publications existed in staging. The
manual builder returned HTTP 200 and its signed-out account API returned HTTP
403. Staging retained `noindex` and provider jobs remain disabled. Authenticated
application and creator flows, paid Flutterwave checkout/webhooks, settlement,
payout dispatch, mobile rendering, production deployment and production tests
remain unverified. Integration tests for concurrency, webhook replay, purchase
ownership, settlement and payout recovery also remain release work.

## Manual Builder and Tipster detail refinement

Manual Build requests upcoming scheduled fixtures for the current Kampala day
before the user searches, then reuses the Matches `SearchBar` and Filters dialog.
Date, country and league choices are grouped inside that dialog. The existing matches endpoint
receives search, date-window, league and country values; no fixture service
was added. Its MatchCard keeps the original team and competition presentation
with copy controls and a compact plus in place of status. It hides suggested picks. The searchable **Add to Slip** dialog lists each settlement-supported pick alongside
its odds, probability and confidence. A small inline logo identifies a confirmed supported choice when the active scope supplies an asset. An indexed estimate belongs to the requested
released revision and exact selection. Older forecasts supply probabilities
where eligible. Forecast visibility follows the viewer's access. Unselected
fixtures omit suggested prices. Fixture cards in the left browser omit selected
market details; editable slip rows on the right show the chosen market, odds and
available forecast probability. The card's status area holds Add, or side-by-side Change and Remove
actions. The current `SlipCardSummary` stays hidden at zero picks and is placed
above fixtures on phones. Collapsing keeps the match count, total odds and draft status. Expanding it shows the shared numbered selection
rows and the **Save** / **Publish** row after them. Unsaved and saved drafts show
color-coded **Unsaved** and **Saved** status labels. Publication uses the
existing `CriteriaDialog` review with price, odds, server-reported daily count
and the immutable-publication notice. A successful publication links to its
public Tipster slip. Saved drafts return their persisted `updatedAt`, displayed
as an update timestamp. The current fixture and draft read responses also expose
authorized forecast probabilities. The database schema remains unchanged.

For `GET /api/tipster-slips/{code}`, the public metadata query no longer fetches
publication selections. The service runs the access policy before its second
selection query; an owner, confirmed buyer, permitted free viewer, or any viewer
of a settled public slip gets numbered rows with authorized media and verified
score/status data. Unsettled paid slips retain their existing access check. The shared
`DesktopSlipRow` and `CleanLedgerSelection` have a Tipster snapshot variant;
no fabricated probability is passed through Builder's numeric selection
model. The summary shows average pick probability when available.
Details retain recorded probabilities, odds and the team and league copy actions.

## Manual Build shared feed refinement

The fixture endpoint accepts an exact fixture ID and returns supported outcome quotes. Forecast values require full viewer access and respect forecast release visibility. Draft reads batch the current authorized forecast projections for saved selections. The shared Matches query supports the builder's opt-in future-only kickoff bound. The existing Tipster storage and settlement models remain in use. See [Builder](slip-builder.md) for UI and navigation behavior.

Manual Build and Auto Build use a shared draft footer with the Tipster ID,
publication count, price and booking-code and publishing controls. The footer's
short **Booking codes** label opens the existing code editor. The shared footer
refinement was deployed in web commit `b4de7edf`. The footer omits the
selection/total-odds line and free-price hint and uses less padding. The Manual
Build panel separation, draft-state labels and compact left-side action padding
are deployed in web commit
`33c1f4cc50827ec722b66b9ff8f0501db1555c3f`; its summary and footer stay fixed
while its picks scroll. [Release evidence](deployment-and-version-control.md#24-december-unified-slips-and-manual-builder-release).

## Canonical feed, management and bookmaker codes

The current combined feed defaults to All status, status and tipster rank order, and first kickoffs in the active Kampala day from 03:00 inclusive to the next 03:00 exclusive. It rolls on open tabs and resume, including on devices outside EAT. Joined since defaults to 1 November 2026 at 00:00 Kampala and applies inclusively to Tipster registration timestamps. In the standalone Tipster API, omitting `from` and `to` selects Today. In the default All status view, a pending slip is omitted only when at least one leg is settled and all remaining legs are postponed or delayed. The explicit Pending filter includes it without changing its status. Settled public slips are freely accessible, including their selection details; unsettled paid slips retain existing access checks. Viewers without an active subscription see all wins before other outcomes, preserving the selected sort and its tie-breakers in each group. Tipster approval, ownership and purchases do not determine ordering. A date-and-time range selects a slip when its earliest known kickoff is at or after the start and before the minute after the end. Existing date-only ranges retain Kampala midnight boundaries. Current fixture kickoffs take precedence over the stored kickoff when available; leg order does not affect the result. All authorised legs remain visible. The server checks publication time, moderation and the tipster’s profile before projection. Its statistics count the filtered cohort before the outcome drilldown and pagination. Results arrive in batches of 20 through a cursor bound to the viewer, filters, sort and result version. Live fixtures sort by earliest live kickoff, upcoming fixtures by next kickoff, other unresolved slips by available future time and settled slips by latest available result time. A confirmed loss takes precedence over live legs. Stable slip codes break ties. The previous four explicit sorts remain available. Visible lists and expanded details refresh quietly each minute. The feed accepts `limit` from 1 to 120 for refreshing loaded pages. The menu and filters distinguish missing metrics and validate lower and upper bounds. Match and bookmaker filters use only rows the viewer is authorised to inspect. The feed supplies searchable countries and leagues from these accessible selections. Changing countries clears incompatible leagues. Country, league and team constraints must match the same leg. The filter payload accepts `countries` and `leagues` arrays and retains the earlier `league` text field for existing clients. Search includes the slip code, tipster, displayed total, status and accessible team, competition and country names.

For all viewers, the slip summary uses won plus lost as the denominator for Won and Lost and the full filtered cohort for the other outcomes; zero denominators show 0%. The mobile feed places the sort control before the date and keeps the tipster identity, status and disclosure together for all viewers. Selection rows retain their inline copy icons but omit the separate Copy selection action. The filter dialog uses shorter visible field labels and retains descriptive accessible names. Detail uses verified regulation scores for finals. A live score requires both reported goals from a sealed current result matching the fixture. The same observation supplies the live badge minute and added time using the compact Matches badge format on slips at both widths. Breaks and interruptions show the phase alone. Upcoming matches and missing scores stay blank. System-generated cards show the adaptive Goal Hint app mark beside the Goal Hint tipster name.

Tipster and Goal Hint cards share a compact header. Share and Expand or Collapse have matching outlined frames beside the status badge and operate independently. Signed-out viewers, confirmed ordinary members with known subscription status, approved tipsters and administrators see identity, date, odds and average pick probability, match count, status and available actions on one desktop row. Their mobile Goal Hint cards omit rating and win rate; other tipsters retain them. For unsubscribed ordinary members, the Goal Hint subscription action says **Subscribe to unlock all slips**. An unconfirmed role or subscription retains the existing signed-in presentation until confirmed. Desktop Goal Hint cards omit their rating and win-rate display. Viewers with copy access see **Copy Booking Codes**; tipster owners and administrators see **Manage Booking Codes**. The action fills the mobile row, sharing it with the administrator's text-labelled **Copy Slip** when present. Copy Slip and booking-code actions have visible theme-coloured outlines on desktop and mobile. The Tipster ID stays fully visible on phones; only a long nickname is truncated with an ellipsis. The published-slip count, performance sample counts and tipster join date are not shown. Odds display to two decimal places and probability as a whole percentage; unavailable or invalid values use an en dash. Tipster rating and win rate continue to use the existing rolling 30-day settlement sample. The Goal Hint identity retains its existing adaptive app mark. The booking-code dialog wraps its explanatory text and lists logo, code, hyphen and ellipsized bookmaker name with its per-bookmaker Copy action. Existing server checks still authorize each management request. Any viewer can share a visible published card as a link. A shared link loads the summary independently of the list, focuses the card and expands authorised content. A hidden public target is unavailable. Expanding an authorised card requests its selections separately. Codes, match data and sharing are subject to the same server decisions as direct requests.

Admin Tipsters uses the Users record workspace and its list, detail and action patterns. Publication controls can block new publication and public discovery at the profile level. Slip moderation can hide or restore an existing record. The profile payout restriction gates payout actions under the existing ledger and policy. Eligible published slips can be erased before kickoff when there are no linked purchase records. Started or settled slips and slips tied to buyers or financial records retain their protected history. Permanent eligible profile deletion retires the public ID and leaves the ordinary member account and application audit in place. Actions record scope, actor and reason and return per-record outcomes for bulk moderation.

Owner-managed bookmakers use unique normalised full and short names. Logos are validated and stored in the existing persistent media root. An API mapping or a linked private, Tipster or Goal Hint code causes deactivation and retains the logo. The server rechecks under lock. Otherwise removal deletes the record and its logo. The shared Copy Slip picker places the enabled eligible country default first. Changing the choice changes the copied payload and keeps the list order. Drafts and authorised published slips can hold one manually supplied booking code per bookmaker. Code changes leave the published selections, prices, timestamps and settlement intact. Administrators can copy exact selections from accessible Slip cards using **Copy Slip**. Viewing and management dialogs both support individual copy actions. **Manage Booking Codes** supports adding, updating and confirming removal of a booking code before saving the list with **Done**. Tipsters manage their own codes; administrators manage codes for Tipster and automatic or legacy Goal Hint slips, with management APIs enforcing administrator checks and applicable cutoff. Non-admin Goal Hint reads retain their entitlement and country checks. The automatic-code message explains that codes may be edited after verification. [Release evidence](deployment-and-version-control.md#27-december-tipster-and-administrator-slip-controls).

## Automatic booking code generation

The shared dialog on `/en/builder` and manageable published Tipster slips keeps manual entry and adds Paste and Generate. Goal Hint's admin-managed published slips use the same dialog and generate from the verified sealed snapshot. `GET /api/bookmakers/options` merges the local registry with the live public Manage Bet Codes catalog, cached by Next.js for five minutes. Each regional or global catalog key remains its own configuration; country filtering selects those documented keys because `POST /v1/book` does not accept a separate country parameter. The API's `supports_book` capability controls whether Generate is enabled. Existing local bookmaker management can still deactivate a linked configuration.

The server reads `GOAL_HINT_MANAGE_BET_CODES_API_KEY` from the runtime secret policy and sends it only in `X-API-Key` on `POST https://api.managebetcodes.app/v1/book`. Published Tipster slips use immutable publication selection rows; Goal Hint slips use their integrity-checked published snapshot. Builder picks are sent as fixture IDs and outcomes; the server resolves names, competition, kickoff and current eligible decimal prices from Goal Hint data. Supported football market mappings cover match result, double chance, goal totals, team totals, both-teams-to-score and the two supported result/total combinations. The request uses `strict: false` to permit documented partial codes and `accept_odds_change: false` to reject moved prices. Goal Hint only accepts a returned code when `success` and `verified` are true and `total_odds` is valid. The returned total odds appear in the dialog.

For partial results, Goal Hint maps each provider failure to an original fixture using returned fixture identity, team names or a pick index, and displays its reason in the dialog and as an asterisk tooltip on that slip leg. The public booking docs confirm `strict: false` failures but do not define each failure object's JSON shape. If a response cannot be mapped unambiguously, Goal Hint refuses to attach the code. The Generate result cannot be added until the user confirms the exclusions. Generation never changes the source pick list or replaces an excluded pick. Client pending state, a wallet request key and the API `Idempotency-Key` protect against repeated requests. Non-admins pay UGX 1,500 per generated code from spendable wallet credit; failed API calls append a refund entry. Administrators are not charged. An insufficient balance links to the existing wallet top-up checkout.

The source and bookmaker migration are deployed to staging and production. Neither hosted runtime profile has `GOAL_HINT_MANAGE_BET_CODES_API_KEY` configured, so generation remains disabled while manual codes continue to work. The provider's [authentication terms](https://managebetcodes.app/docs/authentication) state that third-party access to API results requires separate written agreement, so multi-user production enablement is subject to that agreement. The provider documents direct pick booking, `strict: false` partial results, `verified` load-back and the keyless bookmaker capability catalog in its [booking](https://managebetcodes.app/docs/book), [bookmaker](https://managebetcodes.app/docs/bookmakers), and [capability](https://managebetcodes.app/docs/capabilities) references.

Administrators can copy Goal Hint and Tipster slips from `/en/slips`, Auto
Build, Manual Build, and their saved private slips. The searchable dialog lists
active ManageBetCodes bookmakers configured globally or for the member's country,
shows their logos, and defaults to BetPawa when available. The JSON carries the
selected bookmaker key and name plus each original country's fixture, league,
kickoff, market and exact selection; source odds are references and fixture IDs
and a separate line field are omitted. It asks the AI Editor to identify which
matches were included and excluded, with reasons. The AI Editor documents text
prompts and slip screenshots but does not publish a JSON input schema; this is
structured prompt text, not a REST API request. Private slips remain owner-only.
The shared workflow is deployed in commit
`eb03653c8501c4ddc43bafca129a651b3f739caf`; hosted authenticated workflows were
not exercised.
