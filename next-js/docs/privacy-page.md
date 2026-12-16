# Privacy page and data-flow review

## Current source and publication state (reviewed 16 December 2026)

`/en/privacy` uses the shared information-page shell and theme tokens. Its
responsive single-column layout becomes a two-column layout at desktop widths;
the topic navigation stays visible while scrolling on desktop and wraps above
the sections on smaller screens. The ordered table of contents links to
focusable, named sections, and a back-to-top link returns to the policy start.
The layout supports the application's light and dark themes. The canonical
remains `https://goalhint.com/en/privacy` and index behavior follows the current
site discovery policy.

The source notice records `publication: published`, `releaseReady: true`,
`effectiveOn: 2026-11-22` and `reviewedOn: 2026-12-16`. The existing readiness
flag is an application setting; it is not legal approval. The page itself now
calls out that jurisdiction-specific privacy wording, regulator or complaint
details, transfer safeguards and related requirements still need review. The
copy uses general service and payment terms without limiting the audience to a
country or market. Approximate country and city remain disclosed only where the
application actually derives them for optional analytics.

The c045 staging and production artifact predates this source review; until a
new release is qualified and promoted, its displayed last-updated date remains
the earlier value. The current source shows 16 December 2026. Older dated notes
below record prior decisions and implementation history, not the current page
copy or deployment state.

## Publication gate and confirmed owner facts

On **12 October 2026**, the owner supplied operator and contact facts, a
worldwide English-speaking audience aged 18+, and the privacy/correction/dispute
contact. The public page identifies Goal Hint rather than an individual. The
exact approved public email is `wasswawilon0002@gmail.com`.
`src/domain/public-operator.ts` holds the shared facts; the Contact page
publishes the email without a form or sending backend.

The owner confirmed a Namecheap-hosted database, no launch visitor analytics,
advertising or affiliate promotions, and public API-Football data/logo permission.
That is an owner confirmation, not an independent contract verification. Existing
browser storage, third-party logo requests and source retention constraints remain.

Launch and the intended notice effective date are **1 November 2026**. They are
planned dates: `privacyNotice.plannedEffectiveOn` records the plan and `effectiveOn`
remains null. The server country and actual log/backup retention periods are
explicitly unknown. A daily frequency does not establish a deletion period.
`releaseReady` therefore remains false until the hosting, log, source-retention
and deletion/backup disclosures can be completed from actual operating facts.
The public page identifies Goal Hint as the service and omits the operator's
personal name and business address. No public indexing or deployment approval
is implied.

Earlier 10 October decisions deferred these owner facts; the 12 October answers
supersede those deferrals for the facts listed above. Jurisdiction-specific privacy
requirements must be assessed using the actual Ugandan operator, global audience
and completed processing inventory, without inventing legal bases or exemptions.

## Actual inventory reviewed

| Flow / purpose | Data and recipient | Actual storage / retention / evidence |
| --- | --- | --- |
| In-app communications | Campaign rules can use account and paid-access category, approximate country and app page. The owner sees impressions, dismissals, acknowledgments, action clicks and identified reach. Advertisement images are served by Goal Hint. | For signed-in accounts, delivery records enforce frequency and account-wide deduplication. Account erasure removes those records. Guests have visit-local frequency state and isolated event receipts that expire after seven days. Guest totals are aggregated without an account or visitor identifier. |
| Public access | Anonymous public reads need no account; optional paid access uses phone accounts and member cookies. | `domain/public-policy.ts`, member schema and gated handlers implement optional premium access. No privacy/contact form was added. |
| Account verification and password recovery | A user requests a code on their registered phone number by selecting SMS or WhatsApp. With configured credentials in development or production, YoolaSMS receives that phone number and the plaintext message/code. The WhatsApp request uses its approved authentication template and carries the user's channel selection as consent for that message; WhatsApp is provided by Meta. | Goal Hint stores a keyed code hash, registered number, purpose, selected channel, attempts and request/send/use times. A code expires after 24 hours or use; only the newest request remains active. Consumed and failed requests remain until their original expiry for the rolling request allowance, then bounded maintenance removes expired rows. Password recovery grants a reset-only session for up to 15 minutes. Provider retention, processing locations and contractual safeguards remain unverified; no provider-side deletion period is promised. See `yoola-messaging.md`. |
| Payment decision SMS | After a payment decision, credit update or auto-renewal commits, Goal Hint sends YoolaSMS the registered account number and a generic account-update notice asking the member to sign in. Payment references, decisions, amounts, balances, packages, expiry times and review reasons are omitted. Separate payer numbers are not recipients. | Each decision writes an outbox row (no number or message text) in its own transaction; the private worker makes one automatic attempt after commit. Failed or uncertain sends are never resent automatically; only an explicit owner action queues a new attempt. The admin response distinguishes provider acceptance from queued, unconfirmed and failed sends, unsupported destinations and missing registered numbers. Closed delivery statuses are removed by bounded maintenance after 7 days, or 30 for failed/unconfirmed attempts; open intents are retained until processed. A separate audit records the decision and classified notification status without the recipient, message body or provider response. SMS or audit failure does not undo the payment decision. Existing payment and audit retention remains unresolved; no provider-side retention or handset delivery guarantee is promised. |
| Request delivery and infrastructure protection | A web/network host necessarily handles connection metadata, request address/query, time and browser headers. Its logging or additional protection cannot be inferred from repository code. | The owner identifies Namecheap database hosting; server country, access-log configuration, retention and any deployed security/monitoring service remain unknown. No blanket claim of zero logs, zero personal data or a fixed log-deletion period is supportable. OP-26/27/30/32 remain open. |
| Application diagnostics | Public handlers return static classified failures; private workers emit allowlisted job/attempt/reason events. | `matches/public-http.ts`, `jobs/job-worker.ts`, `cost-control/cost-observability.ts` and worker entry points do not establish a visitor event-log database or a hosting-log retention policy. Framework/development/build telemetry is distinct from visitor analytics; this task does not change tool telemetry. |
| Private operational monitoring (044) | An authenticated, approved operator binding can inspect aggregate stored run/job/lock/result/quota/cost state and bounded canonical correlations; alert payloads carry coded incident owner/destination and runbook references. No visitor identifiers, request URLs, raw evidence, headers, credentials or exception text are collected. | Owner explicitly chose **local verification only**. No live binding, destination, scheduler or hosted recipient is enabled. `OperationsMonitorState` is one bounded outbox (64 slots/128 KiB), not an event log. Approved future retention must be explicit, at most seven days, and prunes on authorized transactions; stopped monitoring/backups do not imply physical deletion. Canonical records retain their existing unresolved retention policy. The local test sink is bounded process memory with TTL. See `operations-monitoring.md`; OP-26/30/31/32 remain open. |
| Optional aggregate server measurements (044) | Server-only HTTP latency/cache counters and fixed histograms contain only five route families and fixed outcome codes. They contain no search strings, fixture IDs, IPs, cookies or visitor/session identifiers. | Hooks are wired but **disabled by default**; an approved private bootstrap/retention reference is required to install a process-local collector. At most 25 series and an explicitly configured window of at most one day, expiring on access/cleared on close. No external upload or web endpoint. Hosting/fleet collection and recipients remain pending. This is not browser analytics, mobile field CWV or evidence of anonymous hosting logs. |
| Field performance/search/usage measurement (044) | A private pure function can summarize approved bounded mobile aggregate samples while preserving lab/field and environment labels. Search impressions/indexed pages/CTR sources are pending; returning visits and match-detail visitor use remain disabled. | Synthetic acceptance samples establish only function behavior; no production traffic or field percentile is claimed. No browser beacon, SDK, cookie, consent assumption, source property, retention promise or new recipient is introduced. Actual field/search-source authorization, sampling/qualification and analytics/privacy choices precede activation. |
| Search and filters | Search text, dates, league/status/market/sort, page position and performance model/version filters travel in same-origin page/API URLs. The browser, serving infrastructure and anyone receiving a copied URL can see them. | `domain/feed-query.ts`, `feed-pagination.ts`, `performance-query.ts` and browser refresh serialization. URLs can remain in history/bookmarks. Do not claim that account-free searches are anonymous or never retained. |
| Aggregate search protection | Database scope `matches`, window start and request count; not an IP-, cookie- or visitor-keyed limiter. | `matches/search-limit.ts`, `PublicSearchLimit`: one shared row, reset on the next eligible search after the window. No search string or visitor identifier in this counter; resetting a window is not deleting server logs. Existing bounds are 120 searches/minute. |
| Shared response cache | Request/filter-derived hash keys, shared football DTO bodies, source generations, created/expiry times. Bodies can include original search text in next/previous pagination URLs. | `cache/public-cache.ts`, `mysql-public-cache.ts`, `matches/feed-service.ts`. Five-second mutable reuse and at most six-hour immutable reuse, capped by earlier invalidation/source permissions. Expiry prevents reuse; a separate bounded maintenance pass deletes expired bodies. Durable invalidation/audit records and backups have no approved deletion schedule. A hash is not an anonymity guarantee. |
| Local layout preference | `goal-hint:preferences:v1`: format version and comfortable/compact density; local to the browser origin. The current feed has no exposed density switch; provider code reads a valid stored value and writes only when density changes. | `state/provider.tsx`, `state/preferences.ts`. No application expiry, account linkage or preference upload. It may remain until overwritten, cleared or removed by the browser. No automatic write on ordinary feed hydration or the privacy page. |
| Back restoration | `goal-hint.feed-navigation.v1` in session storage: entry ID, query key/href (including searches), first/last page, scroll, focus fixture, version marker and save time. Random `goalHintFeed` history marker identifies a local entry. | `components/match/feed-restoration.ts`, `domain/feed-navigation.ts`. At most 20 entries; records older than 30 minutes are ignored and pruned on later saves, not necessarily physically removed at expiry. Browser page-session retention/restoration also applies. Markers/checkpoints are not uploaded; restored match pages are requested normally. No fixture/prediction/result payload persists here. |
| Page memory and live refresh | Provider-local Redux/request state and currently loaded stored match projections. Browser GET updates omit credentials; hidden views pause background refresh. | `state/store.ts`, `refresh-api.ts`, `use-live-refresh.ts`, `use-feed-pagination.ts`. No visitor profile or fixture persistence in browser storage. Blocking storage preserves ordinary navigation; privacy content has no polling/store provider. |
| Community invitations | Guests use visit memory and a short-lived tab handoff token. Signed-in accounts store recent invitation times, up to seven activity-day markers, the invitation and attempt IDs, and any self-reported confirmation. | **Yes** applies the weekly rule for the signed-in account. Guest answers clear pending handoff state. Account erasure clears the stored account fields. External destinations apply their own practices. [Community invitations](../../implementation-docs/authentication.md#community-invitations). |
| Visitor cookies, analytics and advertising | Member sign-in sets an essential cookie. First-party analytics requires consent and honors GPC/DNT; ads remain disabled. | Searched `src`, package dependencies, `next.config.ts` and proxy; inspected public handlers. Advertising remains fixed disabled in `publicPolicy`. The later first-party analytics implementation is consent-gated; ads and affiliate promotions remain disabled. No consent exemption is inferred. Future hosting must be audited separately. |
| Third-party images | Approved API-Sports team and league PNGs are resized and cached by Goal Hint. The provider receives the server request when the cache fetches or refreshes an original. Other approved remote hosts receive direct browser requests and associated IP/request/browser information under browser rules. | `components/ui/provider-image.ts` and `app/badges/[kind]/[id]/[size]/route.ts` restrict optimization to known provider paths and five sizes, with no redirects and seven-day cache revalidation. `team-logo.tsx` uses `referrerPolicy=no-referrer` for browser requests; this suppresses the page address, not the connecting IP. Catalog approval still controls permitted URLs. Cache refresh is on demand; cached files in retained releases persist until deployment cleanup. Browser HTTP caching is separate. |
| First-party assets and source links | Bundled Goal Hint brand files and local Manrope font use site requests. Clicking news/provider links visits an external service with its own processing rules. | `app/layout.tsx`, brand components, `match-detail-content.tsx`. Per-match source links suppress referrers; do not claim that every external service's cookies/log retention is controlled by Goal Hint. No third-party asset is embedded by the privacy page. |
| Football, reporting, evidence and predictions | Structured API-Football data, attributable reporting and immutable football/evaluation/audit records are distinct from visitor profiles; sources can mention identifiable players/people. | Catalog retention authority and evidence `reuse.retainUntil` gate permitted ingestion/reuse/display. Public reads cannot dispatch provider/research/model work or send visitor search text to those services. OP-08/13/31 still require actual permission-compatible retention/deletion/backup evidence. A permission deadline does not prove physical deletion of all copies. |
| Privacy rights/contact | Goal Hint handles requests at the owner-approved public email on Contact. | A fixed mailto opens the visitor's email client. No form, sending backend, delivery test or unsupported response deadline is added. The hosting/retention facts still prevent final notice publication. |
| Backup and recovery tooling (045) | Private encrypted snapshots/logs can contain the database's structured football/source/history, operational records and shared caches (including request-derived pagination/search text). No visitor profile or new analytics collection is added. | Owner explicitly chose **local verification only**. The executed drill uses synthetic data and ephemeral in-memory keys, restores only to process-owned disposable instances and cleans its owned artifacts. No persistent application backup schedule, hosted storage recipient, deletion period or source-retention entitlement is enabled. Future backup/key access, source permissions, physical deletion/suppression after restore and hosted retention must be approved under OP-08/13/26/30/31/32. Private health events are allowlisted and backup metrics stay pending without fresh approved evidence. See `backup-restore.md`. |

The application has not been redesigned to resolve these operating decisions.
Member and retention infrastructure exists behind the off-by-default mode; first-party analytics requires configuration and consent. The notice interpolates the existing navigation/cache bounds rather
than introducing a second set of operating limits.

## External references and limits

### Namecheap account verification (12 October 2026)

The hosting plan, server country and account retention settings have **not** been
verified. Public documentation describes plan capabilities, not Goal Hint's
configuration. The available browser reached Namecheap's sign-in screen; a narrow
search of connected Gmail found no matching Namecheap hosting records. No hosting
setting, mailbox content, public notice or indexing flag was changed by this review.

Use the following read-only checks after signing into the hosting account:

| Check | Where to look | Evidence to record |
| --- | --- | --- |
| Hosting identity and location | Namecheap > Hosting List > relevant subscription > Manage > Server Hostname; alternatively cPanel > General Information > Server Information > Server Name | Product/plan, current server hostname and explicitly stated datacenter country. Confirm the app and database both use that location; domain registration or a DNS/CDN IP alone is insufficient. |
| Website access logs | cPanel > Metrics > Raw Access > Configure Logs and Archived Raw Logs | Archive and automatic removal settings, domains covered, oldest archive date and rotation schedule. A monthly cleanup setting is not proof that every copy is deleted after exactly 30 days. |
| Statistics and other logs | cPanel Metrics, application runtime/process-manager settings and Namecheap support | Whether AWStats or other hosting reports are retained, plus error, security and application-log retention. Check any CDN separately. |
| Backups | cPanel > Exclusive for Namecheap Customers > AutoBackup, if included in the plan | Available daily/weekly/monthly versions, oldest snapshot, covered databases/files, backup storage countries and maximum retention. View the list without restoring or generating a download. |
| Provider-controlled copies | Namecheap support | Retention/deletion of host security logs, maintenance backups, backup replicas and copies outside the account controls; behavior after file deletion/account termination. |

Namecheap documents the [Hosting List hostname field](https://www.namecheap.com/support/knowledgebase/article.aspx/10730/22/faqs-on-migration-from-timico-to-datum-datacenter-on-shared-hosting/)
and [cPanel/welcome-email alternatives](https://www.namecheap.com/support/knowledgebase/article.aspx/1425/27/what-server-is-my-account-hosted-on/).
An old welcome email can predate a migration; prefer current account information.
The [datacenter guide](https://www.namecheap.com/support/knowledgebase/article.aspx/136/22/where-are-your-datacenters-located-how-can-i-request-to-change-the-datacenter/)
lists possible locations but does not identify this subscription's country. Ask
support to confirm the country against its current hostname and any backup replicas.

Namecheap's [access-log guide](https://www.namecheap.com/support/knowledgebase/article.aspx/9563/29/how-can-i-check-my-website-access-logs/)
documents cPanel's archiving/removal controls. Its [visitor information article](https://www.namecheap.com/support/knowledgebase/article.aspx/10501/12/does-namecheap-collect-visitor-information-on-my-hosted-website/)
states that Shared Hosting stores access logs containing IPs, request details,
timestamps, referrers and browser information and processes them into cPanel
statistics. Per-user log collection cannot be disabled on Shared Hosting. This
must be distinguished from Goal Hint's disabled browser analytics; do not describe
the hosting environment as collecting no visitor information.

The [AutoBackup guide](https://www.namecheap.com/support/knowledgebase/article.aspx/10103/2210/how-to-use-autobackup-cpanel-plugin/)
describes Stellar Plus/Business with six daily, three weekly and five monthly
versions, and a list covering six months. The [product FAQ](https://www.namecheap.com/hosting/autobackup/)
instead mentions recovery as far back as a year. Neither establishes this
account's maximum physical deletion period. Ask support to reconcile the scope
for the actual plan. The separate 15-day availability of generated downloads is
not snapshot retention. Namecheap's [server-backup article](https://www.namecheap.com/support/knowledgebase/article.aspx/156/22/do-you-have-server-backups/)
describes maintenance backup frequency without establishing a maximum deletion
period for this account. Account-created/manual backup copies need their own
deletion schedule.

Suggested message for the owner to send through Namecheap's authenticated support
channel (prepared only; not sent):

> For the hosting subscription serving goalhint.com, please confirm the plan and
> server hostname, the countries where the website/database and backup copies are
> stored, and retention for access/error/security logs, AWStats records and any
> enabled CDN logs. Which periods can I configure, and which are controlled by
> Namecheap? Please confirm the backup schedule, maximum snapshot/replica retention,
> deletion of expired copies and how deleted data ages out of backups. The AutoBackup
> guide describes six months of listed backups while the product FAQ mentions a
> year; which applies to my plan? Please distinguish frequency from retention.

Record support's answer and review date privately; store only non-secret relevant
facts/evidence references here. Do not commit credentials, raw visitor logs,
download links, full support transcripts or database backups.

### Adopted email retention policy (effective 1 November 2026)

On **12 October 2026**, Wilson Wasswa explicitly adopted the following policy
starting **1 November 2026** for Goal Hint correspondence at
`wasswawilon0002@gmail.com`. It is an adopted operating policy with a future
effective date, not a claim that Gmail deletion settings or automation have been
configured. The full privacy notice's separate publication gate remains in place.

| Category | Adopted rule |
| --- | --- |
| Routine support and correction correspondence | Keep up to six months after resolution. |
| Privacy requests | Keep only a minimal request, response and outcome record for up to twelve months after closure; remove unnecessary attachments sooner. |
| Identity verification material, only if necessary | Delete promptly when no longer needed. Do not routinely request identity documents. |
| Unresolved cases or documented disputes/legal holds | Keep only relevant material while necessary. Record the reason and review every ninety days; delete when the exception ends if the normal deadline has passed. |

These operating periods should be reviewed against actual needs. Section 18 of
Uganda's [Data Protection and Privacy Act, Cap. 97](https://nita.go.ug/sites/default/files/2026-09/Data%20Protection%20and%20Privacy%20Act%20cap%2097.pdf)
uses necessity-based retention with specified exceptions; it does not prescribe
the six- and twelve-month periods above.

Separate Goal Hint correspondence from personal mail with labels and record the
case closure/deletion due date. Review monthly for upcoming deadlines and delete
by the due date, including sent replies, archived messages, attachments and any
exported copies under the operator's control. A received-message date is not the
case closure date, so a broad age-based Gmail search alone cannot enforce this rule.

[Gmail retains deleted messages in Trash for up to thirty days](https://support.google.com/mail/answer/7401?co=GENIE.Platform%3DDesktop&hl=en-GB).
To meet the adopted maximum mailbox deadlines, the operator must permanently
delete only the due Goal Hint messages by the deadline, including their Trash
copies. The operator will handle this process; no messages were deleted or
automation enabled by this task. It does not promise immediate deletion from
Google's internal systems.

Public wording records the adoption and future effective date:

> From 1 November 2026, we will keep routine support and correction correspondence for up to six months after
> resolution, and a minimal record of privacy requests for up to twelve months after
> closure. We delete unnecessary identity-verification material promptly. We may
> keep relevant information longer where necessary to resolve an ongoing dispute
> or meet a legal obligation, with exceptions reviewed every ninety days. These periods apply to copies under our control;
> Google processes email through Gmail under its own policies.

Hosting verification, implementation of the adopted correspondence handling and
the existing source-data retention/deletion evidence must inform the final notice. Policy adoption alone does not
mark privacy or terms release-ready or satisfy the application's indexing gate.

Reviewed on 10 October 2026:

- [MDN localStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage)
  describes origin-scoped persistence without automatic expiry.
- [MDN sessionStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/sessionStorage)
  describes tab/page-session scope and restoration; the app's age rejection is
  distinct from the browser's removal of stored bytes.
- [MDN Referrer-Policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Referrer-Policy)
  supports the limited effect of `no-referrer`.
- [EDPB transparency and individuals' rights guidance](https://www.edpb.europa.eu/sme/be-compliant/respect-individuals-rights_en)
  is a **conditional review reference**, not a determination that EU GDPR applies.
  It informs the completeness checklist for controller identity, processing,
  recipients, retention and a usable rights route. No jurisdiction-specific
  deadline, legal basis, regulator, applicability or compliance assertion is
  copied into the public summary. Actual audience/operator facts are still needed.

## Retention decisions on 22 November 2026

The owner delegated the retention decision. Apply these criteria prospectively.
The review and backup targets require operator implementation. They do not describe
automatic production deletion or the retention of a hosting provider's copies.
This decision does not authorize deletion of existing production records or backups.

| Records | Retention rule or review target |
| --- | --- |
| Member accounts | Keep the data needed to operate an open account. Review inactive accounts after 24 months without a sign-in. Prioritize accounts with no active access, balance, unresolved payment or support case for closure and removal of data no longer needed. Apply valid erasure requests independently and preserve only records still needed for accounting, reconciliation, or a documented hold. |
| Payment and accounting | Keep the minimum settlement and ledger facts needed to verify a payment, reconcile credits and grants, and meet accounting duties. Where the Ugandan tax recordkeeping requirement applies, keep required records for five years after the end of the relevant tax period, or the other period required by law. If a proceeding requires them, preserve them through its conclusion. This period does not apply to every screenshot or other item of evidence. |
| Raw evidence and disputes | Routine checkout evidence follows the configured cleanup rules below. Keep only relevant evidence for a pending or disputed payment through resolution and any required preservation period. Review exceptional holds every 90 days and remove or de-identify material when the hold and the underlying retention purpose end. |
| Operational and security audit | Review ordinary closed audit and security records on a 12-month target. Dispose of details once they are no longer needed. Payment accounting decisions and evidence subject to a hold follow the rules above. |
| Operator-controlled backups | Target 30 days for routine encrypted application snapshots once replacement coverage and restore checks are in place. Record exceptions while a documented hold or required recovery chain remains. Restrict access to retained snapshots and reapply completed erasures before serving a restored copy. The provider's own log, snapshot and replica periods require separate verification. |

The current application expires verification codes at use or 24 hours, expires
member sessions after their configured window, and clears expired sessions, codes
and throttles during maintenance. It removes unused passwordless accounts after 30
days when they hold no payment, access or wallet history. Configured screenshot
and raw checkout-evidence cleanup is 90 days by default after approval or reversal,
and seven days after applicable rejected or cancelled decisions. Pending, disputed
and verified unallocated evidence is retained for review. Modern checkout cleanup
also clears raw evidence text and the claim's payer phone. Core payment, access,
wallet and audit records have no general automatic expiry. Goal Hint uses the
owner's existing correspondence periods documented above.

Production cPanel reports processed domain log deletion after statistics and
previous-month pruning for the account's archived access logs. This establishes a
calendar cleanup setting only. Error log retention, provider-held snapshots and
the provider's storage location still need independent confirmation. WHM-managed
scheduled backups and database binary logging were disabled at inspection.

The [Data Protection and Privacy Act, Cap. 97](https://nita.go.ug/sites/default/files/2026-09/Data%20Protection%20and%20Privacy%20Act%20cap%2097.pdf)
requires collection notices to cover retention and limits storage to the period
needed for its purpose subject to statutory exceptions. The
[Tax Procedures Code Act, section 15](https://media.ulii.org/media/legislation/47540/source_file/2e1f4c569831c484/ug-act-2014-14-publication-document.pdf)
sets the applicable tax-record period and proceeding exception.

## Verification

Run the actual production build/server, then
`npm run test:privacy:html -- http://127.0.0.1:PORT`. The check verifies initial
content/CSS, canonical/noindex, unique section anchors, publication gate/review
date, no cookies/form/placeholder contact, exact retention distinctions and
untrusted query isolation. Existing navigation HTML checks cover footer/current
page and fallback routes. Browser acceptance uses the Playwright skill/CLI and
keeps screenshots/source under `output/playwright/039-*`.


## Paid access (066)

Reviewed 20 October 2026: covers phone accounts, essential member cookies, local SMS/drafts, owner-only database screenshots, 90-day approved/reversed default and 7-day rejected/superseded retention, keyed-hash throttles, erasure limits, Meta/owner-device copies and backups. Added payments/refunds/data-protection blockers. No new legal or hosting facts were supplied; releaseReady stays false and effectiveOn null.

## Member messaging (23 October 2026)

Account verification and password recovery now support user-requested SMS and WhatsApp delivery through YoolaSMS. The public summary reflects provider receipt of the registered phone and plaintext message/code, the explicit WhatsApp channel choice, keyed code hashes in Goal Hint, the 24-hour code/request-record lifecycle, restricted verification/reset cookies, and continued administrator assistance. Password changes record their time to enforce the shared 24-hour restriction. Configured credentials enable real delivery in both development and production; codes are not displayed or logged.

Payment decisions, credit updates and renewals queue an SMS in the same transaction, sent after commit with no automatic resend of failed or uncertain attempts. Goal Hint keeps each SMS's delivery status, without the number or message text, for 7 days, or 30 days when delivery was not confirmed. Yoola receives the registered account number and a generic account-update notice asking the member to sign in. Financial details, payment references and decisions, packages, expiry times and review reasons stay in the app. Separate payer numbers are not recipients. A provider failure does not undo the decision, and provider acceptance does not establish handset receipt. The administrator sees the notification outcome and guidance to contact the member when needed. These messages use the existing provider credentials and supported SMS routes, independently of verification-code request limits.

The endpoint payloads are documented in Yoola's [SMS API](https://yoolasms.com/api-integration) and [WhatsApp API](https://yoolasms.com/api-integration-whatsapp). These technical documents establish the delivery fields, authentication template and required WhatsApp consent; they do not verify provider retention, processing locations, legal bases or transfer safeguards for Goal Hint. Those operating disclosures remain unresolved. No notice effective date, release-readiness state or hosting guarantee changes with this integration.
