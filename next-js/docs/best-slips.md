# Best Slips (30 October 2026)

**Historical design.** The routes, odds target and allocation rules below
describe October 2026. Current automatic slips use [five independent odds
bands](best-slip-odds-bands.md) and a [nightly publication window](daily-slip-publications.md).
See [reader compatibility and rollout](daily-slip-publications.md#schema-and-operation)
before deploying the updated publisher.

`/en` is Best Slips; `/en/matches` preserves the match feed and `/en/slips` keeps
the editable builder. Old feed-query bookmarks redirect to Matches. Public
previews use the selected responsive slip layout and show the rank, match count,
total odds and average match probability to every visitor. Guests and members
without a valid subscription start on yesterday's publication; users
start on today's. Public viewers see only slips whose original selections all
have verified completed results and whose fixtures are canonically completed.
This applies regardless of publication day: yesterday's unfinished slips remain
restricted, while today's fully completed results can be public. Both the
initial read and final entitlement recheck enforce this completion rule.

Best Slips places Advanced filters beside the performance cards on desktop,
matching the card row's height, and below them on mobile. The shared dialog
contains Slip date, custom From/To dates when selected, and Total odds. Date
and odds edits remain local until Apply Filters, which restarts pagination.
Reset Filters restores the default draft. Close and Escape discard the draft
and restore focus. Backdrop clicks leave the modal open. Custom dates must be valid, ordered and span no
more than 366 inclusive days. Result cards retain their existing cohort drilldowns.

One tinted information bar retains the first visible publication date on the
left and shows the applied browsing period, result and odds toward the right,
with the visible range/total at the far end. It replaces the
separate applied row and repeated publication-day dividers. Each slip retains
its own publication date, and All dates shows its bounded scan dates in this bar.

`python scripts/verify-best-slips-rendering.py --serve` builds an isolated
production fixture. Run `verifyBestSlipsFilters` from
`scripts/verify-best-slips-filters.mjs` through Playwright CLI against its origin
to exercise responsive placement, draft dismissal, Reset, validation and Apply
in both themes. The fixture has multiple publication days and numbered pages.

Desktop Best slips use Blue Signal over the shared Aligned ledger layout:
square cards, 44px collapsed headers, 4.5px gaps (1.5× the previous 3px), and a
blue rail that spans the full card in both collapsed and expanded states.
Primary header facts use 15px text, supporting labels 13px, and publication
metadata 12px. Match rows retain their original presentation, including
hyphenated EAT dates/times, country before league, fixed metadata/status tracks,
and strictly aligned score/VS and crest columns. Current score, provider clock
and selection outcome are sidecar observations matched to the original forecast,
never replacements for snapshot names, picks, prices or probabilities. Only
released slips carry these observations. Missing evidence stays Unknown
or Saved result; it does not invent elapsed minutes or a final score. The existing
desktop match-details batch updates entitled observations every 20 seconds while
visible and online, without rebuilding the slips. Cohort/statistics refresh
every 60 seconds on entitled watched desktop lists; public history and mobile
page refresh remain at 20 seconds. Public history never starts premium-only
observation polling.

The daily Kampala cohort targets 4.50–5.50 combined odds and up to 100 distinct
slips; source-owned `bestSlipsRules` configures the range/count. Daily slips do
not share fixtures. The bounded compatible-batch search maximizes the feasible
slip count, then compares slip ranks. Individual ranking prioritizes calibrated
joint probability, then fewer matches for equal estimates, then higher odds.
The selection-count tie-break never overrides a higher estimated joint chance.
Matches sort by individual probability. The editable custom builder retains its
optional match-reuse control. Scarce cohorts produce fewer valid slips. Coverage
and search limits remain disclosed when reached.

Public and entitled summaries share total odds, arithmetic average match
probability and selection count. The whole-slip estimate remains in the API for
compatibility and ranking, while the UI displays the average only. Average match
probability remains a description of the individual forecasts, not a joint
probability estimate.

The daily browse list orders the selected odds band by average match probability
from highest to lowest before pagination. Equal averages follow publication rank.
The published rank still identifies each slip’s canonical link.

Each available slip initially shows only its summary. Clicking the summary or
pressing Enter/Space expands the matches; repeating the action collapses them.
On desktop the existing account/subscription status bar explains which slips
are public and offers **Sign up** and **Sign in** to visitors, or **Subscribe**
to signed-in members without access. There is no duplicate Unlock new slips
panel. Mobile retains its original access panel and status bar. Unfinished slips are absent from the
public list, including their aggregate headers.
Native expansion works before hydration.

Disclosure indicators share one rounded, theme-aware border/background recipe.
Desktop uses a centered 28px circle with a reserved end gutter, keeping header
and match-row status tracks aligned; mobile uses a centered 20px circle in its
isolated arrow column. Only the inner chevron rotates, and native summary
click/keyboard behavior remains intact.

Shared slip headers place the actual publication date/time after the slip
number, followed by Top ranked, with no separate date/status row above the card.
Saved history uses its recorded save time. Date-only metadata never invents a
publication time. Desktop publication dates include the actual short weekday,
ordinal day, full month and year, for example Fri, 30th October, 2026, followed
by the supplied 24-hour EAT time. Thin separators distinguish the number/date
and summary fields. The mobile header shows a bold day, month and EAT time.
See `mobile-slip-headers.md`.
Desktop uses Average probability, followed by Share, the fixed-width slip-status
badge and the far-right disclosure arrow. Slip and match statuses share the same
final track, border and inner padding so their badge edges align when expanded.
Sharing stays outside the native summary to remain independent of its toggle.
Header statuses follow the same original-cycle observations as the selection
rows: Not started requires recorded scheduled/void-cancelled legs; In progress
means an original leg has started while the slip remains unsettled. Won/Lost
retain adjudicated outcomes, including an early loss. Cancelled requires every
original leg to be cancelled and void; mixed void outcomes remain Void. Pending
is the honest fallback when recorded progress is unknown. These labels never
change stored settlement outcomes. Completed history and
performance use these same headers without repeating their date or status.
Outcome badges retain their existing theme colors; Blue Signal emphasizes
collapsed-header values in blue. A plain ordinal precedes each match
date and restarts at 1 inside each slip. Dates and time elements retain their
original values; normal match-feed rows receive no slip-local numbering.
In progress uses the blue theme accent and a steadily visible dot with a smooth
breathing halo, making it distinct from a red Lost badge without changing its
status meaning. Only the separate halo changes opacity and scale; the dot's
opacity and size stay constant. Each two-second easing phase reverses direction
for a smooth four-second cycle without resetting to its smallest size.
Reduced-motion preferences keep the glow steady.
On desktop, Best slips, builder results and completed-slip history use Subtle
dividers: a slim single-row header and one line per selection, initially
collapsed. Short team-name pairs are centred in their column; long names use
ellipsis with hover/focus full-text tooltips. Date/time, league/logo,
country/flag, market/pick, odds and probability remain visible. The vs link opens
the original fixture's analysis. Phone presentation retains its own selected
layout and disclosure behavior. The shared `SlipCard` in
`src/components/slips/slip-card.tsx` owns the responsive presentation for Best
Slips, builder results, saved history, performance results and public shared
links. Aggregate-only previews use `SlipCardSummary` from the same module.
Pages supply their source data and actions without redefining the card.

Compact selection rows and prediction columns use shared outcome definitions:
`1`/`X`/`2`, `1X`/`X2`/`12`, `O`/`U` with the actual line, and `Yes`/`No`
for boolean markets. Full descriptions accompany the codes, and a touch-accessible
Prediction key explains the core outcomes. Stored keys and settlement rules
retain their original meanings.

The stored-cohort reader and price freshness/rights gates are reused. A qualified
server-side joint model must provide calibration and correlation evidence and a
current validity window; mathematical marginal bounds are also checked. No mean,
product-of-marginals or invented estimate is used as a fallback. With unresolved
model qualification and public odds rights (OP-15/17/36), the production binding
shows unavailable. Synthetic tests exercise generation and transport separately.
Custom builds reuse the same ranking contract (`jointSlipRanking` in
`src/domain/joint-slip-model.ts`) when a verified request-time model is bound; none
is bound today, so custom ranking stays average-based (`docs/slip-builder.md`).

The page and `/api/best-slips` recheck entitlement after reading the slips. Responses
are private/no-store. Public responses omit unfinished slips entirely; completed
snapshots retain their original identities and selections for stable cards and
sharing. Shared caches never contain a viewer response. The page refreshes while visible and after a background tab returns.
Automatic refresh waits during a pending navigation or an unfinished refresh,
so it cannot replace a user's page change.

## Date and result filters

Mobile uses the same filter/query component in a compact Blue Signal panel:
two rows of three All/Won/Lost/Pending/Void/Cancelled controls, each with its
label above its count and bracketed percentage. Every status keeps its semantic
colour. All six fit without horizontal scrolling. The date selector retains its
accessible name without a visible floating label, alongside Custom date and Reset. These
controls replace the previous separate performance strip, preserving every
whole-cohort figure and filter. The date/action controls are 32px high and the
status cards are 36px, with tighter padding and shared subtle corner tokens.
Applied filters has its own full-width heading row. Applied selections are left
aligned and the result range is right aligned on the following row; long
selections wrap within their column. Pagination reuses the desktop numbered control,
including the current-page blue treatment and first/last and scroll controls.
Its mobile buttons are a compact 32px with 4px gaps and 12px labels.

The desktop filter section has one toolbar with All/Won/Lost/Pending/Void/Cancelled
toggles, followed by a date-preset select, Custom range, and Reset. Result toggles show their
whole-date-range counts before result filtering or pagination. Pending groups
Not started, In progress and unknown Pending slips; Void excludes Cancelled so
the five categories add up to All. Unavailable counts use a dash rather than
inventing zeros. Confirmed ordinary members see Won and Lost as percentages of
settled slips, with other outcomes measured against the filtered total. Other
views use the full date-range total for each outcome. Percentages are rounded to
at most one decimal place. A known empty ordinary-member range
shows 0%; unavailable percentages use a dash. All retains only its total count.
Counts and percentages are included in accessible button names.
Below 1280px the six result buttons occupy a full row, followed by dates and
Reset; wider desktops retain one toolbar row. Reset remains a separate outlined
icon action. The applied-filter summary and displayed slip
range share one row below it. There is no separate desktop Overall Performance
panel or repeated date. Mobile presents these counts in its Blue Signal filter panel.
The section uses the shared Matches palette and square controls, with no outer
padding, border or background. Status controls start at the slips' left edge;
Reset aligns with their right edge. The result-button container is transparent;
individual buttons retain their outcome tints, with blue emphasis for All.
Result selection uses blue, green, red,
or amber, with matching resting
tints. Filled selected states and `aria-pressed` distinguish the choices.
Fine-pointer toggles are 36px high with 6px gaps and 10px horizontal padding; coarse pointers
retain 44px targets. Phones and tablets keep their original daily presentation.

Dates select the slip's publication day in EAT. The select offers:
Last 7 days, Last 3 days, Yesterday, Today, Tomorrow, Next 3 days,
and Next 7 days. The Custom range button immediately follows the select.
Custom dates cover longer periods; the Last/Next
30 days API values remain supported for existing callers. The custom-range popup retains its
existing controls; its current dates remain editable in the summary row.
The date select uses the shared `SelectMenu` with a themed options panel,
consistent row spacing, a selected checkmark and separate hover/focus states.
Arrow keys, Home/End, type-ahead, Enter, Escape and outside-click dismissal keep
it accessible. A slim divider and spacing distinguish it from the status
toggles; the select and Custom date button retain their subtle 4px radius.
Compact widths, toggle gaps and padding accommodate larger range totals.
Only desktop Best Slips uses a 4px page-top and inter-section gap, including
between an access prompt and the first slip. Its prompt also has compact local
padding and internal gaps; shared page, builder and mobile spacing is preserved.
Past periods include today; future periods start tomorrow. Custom bounds are
inclusive and limited to 366 days. Reset restores Today and All slips for
users, or Yesterday and All slips for visitors and expired members. Dates
and outcomes combine; editing or canceling dates preserves the result choice.
Future periods honestly remain empty until a publication exists.

Desktop refinements read `/api/best-slips` with `period`, `status`, `page`, and,
for custom dates, `from`/`to`. Default daily server rendering follows entitlement.
Filters and page controls use local state; switching layouts resets to the
viewer's daily default. Complete loaded All cohorts filter instantly by result,
retaining their date-range counts and percentages. The complete daily source
remains available for local filtering, while each displayed page has up to
50 slips, including the initial All view. Other accepted queries can be
reused from a 12-entry transient memory cache, scoped to the current server seed
and observed access. Every requested view still rechecks the private endpoint.
Partially loaded ranges keep their actual previous rows visible with Updating
slips in the summary. Applied labels/counts/pages describe those visible rows
until the new response arrives. Failed background reads preserve usable results
with an inline Retry; an unseen range without usable data uses normal loading
or error feedback. Initial/unseen-range loading uses the shared four-header
slip skeleton with a gentle shimmer and a steady reduced-motion presentation;
the first pending Builder result uses the same loading component. Automatic
page refresh waits for both initial and background
filter reads. Superseded responses are aborted and ignored.
Known access revocation, including an observation-endpoint 403, immediately
excludes protected cached views and the old entitled seed before the server page
refresh completes. Midnight/query mismatches cannot enter the view cache.

Best Slips and Slip Builder use the same shared `NumberedPagination` as Matches,
with first/last jumps, numbered pages and the existing scrollable number rail.
The paginator appears only when more than 50 slips are available. Builder pages
slice the generated cohort locally and preserve absolute slip numbering; a new
build restarts page 1. Best Slips uses the same 50-slip size in its API and local
projection, preserving selected dates/status across page changes. Pagination
and date/result controls work on both desktop and mobile.

Explicit ranges have exact result counts and 50 slips per page. The API retains
the All dates option in the date selector. All dates scans at most 31 publications per request and uses an
original-day/rank cursor to
continue without dropping remaining slips from a publication. Its summary
states the dates examined and the number shown rather than claiming an
all-history total. A scan with no matching outcomes still offers continuation
when older publications remain. Date/result changes reset pagination.

Outcome filtering uses the original recorded forecast cycles, including a loss
before every other selection settles. Void and Cancelled have their own filters
and remain visible under All slips.
Statistics cover the whole selected explicit date range, independent of the
result filter and current page. All dates omits partial-period statistics.
Free reads filter fully completed slips before statistics, result filtering and
pagination, so their totals describe the public cohort. An early Lost outcome
or an invalidated/void original cycle does not establish fixture completion.
Public saved history, performance cards and shared tokens enforce the same
rule. Entitlement is rechecked after every API read; a tier change re-reads the
correct cohort rather than filtering a partially paginated member response.
Implicit defaults are re-read once if entitlement changes during SSR/API reads;
explicit periods retain the selected dates and use the final access gate.
No database migration is required.

Local test mode exposes sign-in, plans, automatic registration trials, payment reports and code
activation. Every fixture's predictions/odds remain gated; valid unlocked periods
are honored until expiry. Nothing was deployed or activated on a production host.

The private daily publisher stores immutable dated slip snapshots, and public
visitors read the committed publication. An existing daily publication retains
its original cohort and count; the higher capacity applies to newly generated
publications. Custom saved slips retain their original selections, probabilities,
prices and save timestamp. See `docs/daily-slip-publications.md`.

`tests/best-slips.test.mjs` verifies diversification, scarcity, whole-slip ranking
and model qualification. Completion-access and browse tests verify whole-slip
eligibility, public pagination/statistics and fresh entitlement checks across
guest, expired and subscribed viewers.
