# GoalHint implementation prompt

Review the repository, implement the changes below, run the tests and update the documentation. Deliver working changes in the existing application. Preserve working features and avoid unrelated rewrites. Maximize verified fixture and pick coverage. Generate as many distinct qualifying slips as possible under the existing safeguards and updated risk rules. Never relax a threshold to increase volume. Zero qualifying slips is a valid result.

## 1. Establish the baseline

Read repository instructions and the implementation docs for fixtures and live data, worker optimization, odds and market updates, prediction engine, markets and display, automatic slips, slip builder, risk management, tipster slips and UI. Trace actual code, migrations, tests and runtime flags before editing. Record each requirement as working, partial or missing, with the relevant files. Resolve differences against current code and explicitly report them. Continue through implementation.

Start with these documented paths under next-js/src and follow their callers and consumers.

- workers/live.ts, server/live/live-runtime.ts, server/live/pre-match-batch-runtime.ts and server/selection/selection-service.ts
- server/slips/automatic-cohort.ts, availability-store.ts, bookmaker-targets.ts, staged-best-slip-plan.ts and slip-cohort.ts
- domain/slip-outcome-catalogue.ts, risk-policy.ts, selection-risk.ts, slip-risk-search.ts and automatic-slip-selector.ts
- server/risk/risk-service.ts, components/admin/risk-settings.tsx, shared Slips cards, filters and theme tokens

Reuse existing jobs, leases, receipts, versioned settings, verification, UI controls and database structures wherever possible. Preserve live scores, settlement, historical evidence, manual and Tipster permissions, subscriptions, localization and published booking records.

## 2. Run the daily workflow

Resolve country settings under section 6E. The legacy Africa/Kampala defaults are the publication window [00:00, 02:30) and kickoff window [03:00, next day 03:00). Import all provider dates intersecting the resolved window. Under the legacy defaults, 02:55 tomorrow belongs to today's run. 03:00 tomorrow belongs to tomorrow's run. Keep future catalogue coverage separate from today's selection.

1. Fetch API-Football fixtures by date. Reuse complete receipts and reconcile by provider ID and kickoff occurrence. Keep hourly schedule checks, result polling and existing recovery safeguards. Record every exclusion. Include all supported scheduled competitions allowed by configuration. Surface out-of-scope counts and allow authorized expansion within provider limits.
2. Fetch API-Football pre-match odds by date with pagination. Link each exact outcome to its fixture and capture time. Freeze the first complete, validated reference set per occurrence and reporting day. A partial page or failed request cannot mark the set complete. Reuse successful data across restarts, regular sweeps and Run All. Batch responses may repeat rows. Ignore already frozen entries. Retry only missing or incomplete coverage with bounded backoff, stopping at kickoff. Record a confirmed empty response separately from an error. Allow an explicit forced refresh to create a new audited version. Never overwrite sealed evidence.
3. Attempt a Local Engine forecast for every in-scope upcoming fixture, including those with no prices. Finish the initial odds attempt or record its timeout, then proceed. Preserve evidence cutoffs, model version, history checks and abstention. Queue bounded history repair when needed. Missing odds alone must never block a forecast. A failed or unsupported forecast must never produce a fabricated pick.
4. Discover bookmaker support through Manage Bet Codes for every in-scope fixture, including unpriced fixtures and forecast abstentions. Start each check as soon as its fixture is identified if needed to meet deadlines. Do not wait for all forecasts before beginning discovery. Only select from current, valid forecasts.
5. Resolve country prices, assess risk, generate, verify and publish. Process ready fixtures incrementally. Resume incomplete work without duplicating reservations, provider charges or publications. A missing dependency on one fixture must not stall others.

## 3. Make the country default authoritative

Reuse Admin's existing one-active-default-per-country mapping. Verify regional support for search, markets, booking and leg limits. BetPawa (betpawa) is the initial Uganda example. Always resolve the active country setting. Do not hard-code Uganda for other countries. Without a verified default, expose the configuration issue and skip automatic booking for that country.

- Enumerate the actual catalogue, currently 62 picks across eight market groups. Check every mapped outcome for the event. Reuse event-level results across outcomes. Verify teams, occurrence, period, market, side, line and pick using existing identity rules. Retain alias handling and ambiguity safeguards. Never accept event-name similarity alone.
- Prioritize unchecked fixtures and missing markets, then nearest kickoffs. Respect provider pacing, separate API quotas, daily and monthly credits, booking reserves and deadlines. Show deferred counts and retry times. Avoid exhausting credits on repeated negative checks. Recheck incomplete or transient results within budget.
- Store all source observations separately. Resolve each pick by country, active default, occurrence, period, market, side, line, outcome and mapping version. Record bookmaker, provider, timestamp, status and run. Invalidate outdated support on changes to kickoff, default or mapping. Never overwrite another country’s prices.
- Use two distinct results per pick. Display the verified default quote first, otherwise the API-Football reference. Automatic selection reads only the verified default quote. Never compare prices across sources, require equality, choose the higher price or reject a difference. A verified event alone proves no individual pick is bookable.

Test all four cases for full-time Over 2.5 in Uganda. BetPawa quotes come through Manage Bet Codes. All risk and booking rules still apply.

| API-Football | BetPawa | Display | Automatic price |
|---|---|---|---|
| Missing | 1.80 | BetPawa 1.80 | 1.80 |
| 1.95 | 1.80 | BetPawa 1.80 | 1.80 |
| 1.95 | Missing | API-Football 1.95, reference only | Ineligible |
| Missing | Missing | Unpriced | Ineligible |

- Test mixed coverage within one fixture. API supplies A, B and C. BetPawa supplies B and D. Show all four with source labels. Only B and D may enter automatic slips. A complete withdrawal removes eligibility immediately. A partial response or timeout cannot erase valid observations or prove absence. Retry unresolved picks within budget and exclude expired or unverified prices.

### Match fixtures across providers

- Reuse verified provider ID mappings where available. Normalize case, Unicode, accents, punctuation, spacing and optional club suffixes such as F.C. Preserve identity markers such as Women, U21, B and Reserves. Use reviewed aliases scoped to provider and team identity. Test Man U, Man Utd and Manchester United FC against Manchester United, and Man City against Manchester City F.C.
- Retain BetPawa’s one-team search. On a miss, try the other team and reviewed aliases within rate and credit limits. Use fuzzy matches and reordered tokens to find candidates only. Deduplicate by provider event ID. Check both teams in home/away order, competition context and kickoff in a common timezone. Allow documented provider time and league-label variations only when the occurrence is unambiguous.
- Require a unique verified match before mapping outcomes. Never guess from Manchester alone. Test United versus City, senior versus youth, reversed teams, repeated meetings, postponed games and identical names across leagues. Keep uncertain results unverified, record the reason, retry transient failures and surface ambiguous cases for review. Track confirmed matches, alias recoveries, unresolved events and verified picks per provider.

- Apply consistent source labels and price resolution across Matches, Match Details, filters, Builder, candidate pools and publication. Remove the dual-price prerequisite from all automated slip paths, including readiness, joins, pool sealing, ranking and booking. A valid bookmaker-only outcome must survive each stage. Preserve independent forecast and historical Best Pick records.
- Scheduled slips and Auto Build use only verified prices from the selected country default. Preserve existing explicit manual overrides. Adding alternate bookmaker selection is outside this scope.
- Recheck availability, kickoff and actual combined price at booking and readback. If a changed quote violates limits, reject or rebuild within budget. Preserve the original published snapshot and existing settlement rules.

## 4. Tighten risk management

Extend Admin → Settings → Risk management. Keep the existing calibrated probability, historical validation cells, conservative Wilson estimate q, exclusions and evidence checks. Preserve the owner guard, revision conflict handling and audit history. Apply common pick rules to new official picks and automated builds. Keep individual and whole-slip checks distinct.

Preserve all current application risk defaults and existing saved administrator settings exactly as implemented. Inspect the code, database defaults and active configuration to establish the baseline. Do not introduce a stricter preset, change numerical thresholds, reset saved policies or alter default leg and fixture reuse limits. Keep existing settings editable through the admin dashboard. Tighten selection through consistent enforcement and ranking of eligible lower-risk picks, not by changing defaults. Any future threshold changes must be explicitly configured by the administrator. Add regression tests proving defaults and saved settings remain unchanged.

- Keep the existing configured minimum validation cell size unchanged. Reject stale, missing, excluded or unvalidated evidence. Apply the stricter of global and market vote floors. Use unrounded values for decisions. Show precise rejection reasons.
- For match, home and away goals, prefer lower Over lines and higher Under lines when evidence is otherwise equal. Over 0.5 is the least restrictive Over and Under 0.5 the most restrictive Under. Follow the catalogue through 6.5 where supported. Rank other markets by validated conservative estimates. Never treat a line as universally safe. Exclude high-risk picks under the configured policy.
- Require every leg to qualify and use the existing product of q values as a conservative ranking estimate under independence. Slip risk equals one minus that product. Two 95% legs give 90.25%; two 90% legs give 81%. Compare each result against the existing configured slip-risk ceiling without changing that ceiling. Never display average leg probability as the chance of winning the slip. The product is an approximation, not a guarantee or validated joint confidence bound.
- Enforce fixture, team, competition, event, overlap and prior-claim protections. There is no daily minimum or quota to fill per band. Prioritize odds near 2, then 5, ahead of 10 or higher among comparably safe options. Use current ranges as editable defaults and let admins configure priorities. Apply the saved ranges before ranking. Maximize qualifying output within the admin limits in section 6. Never stretch a slip with extra legs to hit an odds or volume target. Allow empty bands and zero publication. Show why.
- Evaluate high estimated probabilities without imposing a new probability target or default. Decimal odds 2 and 5 imply simple break-even rates of 50% and 20%. A predicted 90% at either price warrants checks for mapping errors, stale prices, leakage or miscalibration. Report how often such candidates actually win and how many qualify. Never promise daily wins.

## 5. Group kickoffs chronologically

Keep existing bounded combination search. Apply all mandatory constraints first. Rank by highest conservative product. For near ties use a configurable tolerance, initially 0.5 percentage points from the best remaining eligible product. Within that group prefer higher evidence confidence, fewer legs, preferred lower-risk picks, prioritized odds target, then tighter kickoff span and smaller internal gaps. Use stable IDs for reproducible ties. Never use tolerance to bypass a minimum.

Search across the whole day before committing reservations where deadlines allow. Compare alternative allocations of shared fixtures. Preserve the highest-ranked safety tier first. Among comparably safe allocations, maximize the number of mutually compatible slips, then prefer tighter kickoff groups. Continue after the first success and revisit unused candidates after a rejection. Never duplicate a slip by reordering legs. Distinguish exhausted candidates from an interrupted search in the admin report.

Acceptance tests — with twenty mutually compatible qualifying slips and sufficient capacity, generate all twenty. With one, generate one. With none, publish none. If equally safe combinations AB, AC and BD qualify and each fixture may appear once, choose AC and BD together over AB alone. If BD fails risk checks, exclude it regardless of the resulting count.

Build the daily sequence from the selected pool. Prefer the earliest comparable compact group, then groups starting at or after the previous group's last kickoff. Allow overlap where it protects quality. No hard span cap. Sort legs by kickoff and display generated slips by first kickoff within the existing feed sort rules. Preserve user-selected sorting.

Example — given equally qualified combinations at 13:00, 13:30, 21:30 and 22:00, group the first two together and the last two together. Avoid two mixed afternoon/evening slips. If only a mixed pair passes the safety and price checks, allow it. Never add a weaker leg merely to shorten a gap.

## 6. Add Admin → Settings → Worker management

Follow the risk editor's layout, server-side authorization and versioned saves. Reuse the running worker and publisher. Queue typed jobs through protected endpoints. Do not expose shell commands or provider credentials.

- Provide Run All plus separate actions for fixtures, reference odds, forecasts, bookmaker discovery, bookmaker price refresh and slip generation. Run All executes the dependency order above and reuses valid results. Force refresh must be explicit, scoped and audited. Refreshing bookmaker prices must not refetch frozen API odds.
- Support reporting date, country, competition scope, scheduled enablement, intervals, retries, concurrency and quota ceilings within validated provider bounds. Show inherited defaults and next scheduled time in the selected country’s configured time zone. Protect live-result capacity. Never bypass zero-credit limits.
- Show a preview of scope, estimated requests or credits when known and whether publication is possible. Outside the publication window, allow refresh and preview only. Explain the cutoff. Keep ordinary authorized publication inside its existing safeguards. Never republish an already sealed slip.
- Return a run ID immediately. Show queued, running, partial, completed, failed and skipped states, heartbeat, stage counts, duration, remaining budgets, last error, next retry and resume action. A repeated click or overlapping scheduled run must attach to existing work or safely queue missing stages. Use durable idempotency keys, leases, bounded retries and recovery after crashes.
- Audit actor, settings revision, scope, force flag, timestamps and outcome. Reject unauthorized calls, invalid scopes and stale edits. Keep secrets out of logs. Report distinct fixtures imported, forecasted, abstained, API-priced, bookmaker-matched, bookmaker-only, verified, risk-qualified, booked and published. Show pick and slip counts separately. Break down exclusions by reason, country, competition and provider.

### 6A. Scheduling and provider controls

Implement persistent controls under Admin → Settings. Wire each field through server validation, scheduler, job execution and monitoring. Reuse existing authorized roles and owner-only policy permissions. Preserve current effective schedules when settings are absent. Show saved versus effective values, next three runs in the selected country’s configured time zone, last successful run and a reset-to-defaults action.

| Independent job | Admin controls |
|---|---|
| API-Football fixtures | Enable, days, start times, repeat interval, lookahead dates, competition scope, missing-fixture retries and reconciliation |
| API-Football odds | Enable, times, horizon, source scope, missing-only retries or explicitly scheduled snapshot renewal |
| Forecasts | Enable, times, history repair budget, stale or missing forecast retry |
| Default bookmaker discovery | Country, active target, start times, retry interval, search allowance and credits reserved for booking |
| Default bookmaker odds | Independent refresh times, eligible kickoff range, quote age limit, missing-only or reverify all |
| Scheduled slip generation | Country, days, run times, retry interval, enabled odds bands, priorities, limits and preview |

- Support fixed times or recurring windows with validated start, end and interval. Show cross-midnight dates explicitly. Apply the effective country publication cutoff and kickoff rules. Reject impossible publication schedules with a clear reason. Forecast and discovery jobs must check dependencies even when scheduled independently. Show blocked work and the next retry. A disabled schedule does not disable authorized Run Now. Explicitly paused publication always blocks publishing.
- By default retain the daily API snapshot. An admin-selected renewal creates an audited version and leaves historical evidence intact. Refreshing one provider must not refresh the other. Honor quotas, backoff and provider restrictions. Never start overlapping copies of the same job. Recompute pending schedules after edits and restart without replaying obsolete time slots.
- Link the existing country-default editor. Show eligible regional options, capabilities, coverage and current selection. Validate the replacement before switching atomically. If validation fails keep the old default. On success refresh the new target, isolate cached quotes and invalidate unbooked plans for the old target. Recheck the target revision before booking and publishing. Reconcile in-flight bookings before retry. Preserve published slips, consumed limits and existing claims. Other countries remain unchanged.

### 6B. Slip volume, diversity and eligibility

- Add a global daily maximum for scheduled GoalHint slips, optional country and odds-band sublimits, and an optional maximum per run. Blank means no additional cap. Zero pauses generation at that scope. Positive integers are ceilings. Never require a minimum. Show remaining capacity and the binding limit. Exclude private Builder and Tipster activity from scheduled counts.
- Count distinct finalized automatic slips and outstanding reservations once per reporting day across scheduled runs, Run All, retries and manual admin triggers. Reserve capacity transactionally before creating an official slip or spending booking credits. Candidate search and read-only previews consume no slots. Convert a reservation to a completed slot once. Release confirmed failures, reconcile uncertain bookings before release and enforce limits across concurrent workers. A rerun cannot reset a per-run limit for the same logical run.
- Lowering a limit below the published count stops new output without deleting existing slips. Raising a limit permits more qualifying output before cutoff. Preview estimates must show how many candidates pass and which constraints exclude the rest.
- Expose enabled competitions, markets and picks, preferred odds bands, leg limits, per-fixture daily reuse, maximum shared fixtures between slips, optional daily team and competition limits, and kickoff grouping preference. Define shared fixtures as the intersection count of fixture IDs regardless of market. Zero shared fixtures means no overlap. Keep existing stricter protections and no hard kickoff span. Link the existing risk editor as the single source for probability, confidence, samples, age, vote and failure limits. Validate conflicting settings and show which rule binds.
- Preview a staged configuration against stored data before saving. Show count by band, distinct fixtures, overlap, kickoff spreads, projected costs and rejection reasons. Do not book, charge or publish during preview. Audit before/after settings and support restoring a previous revision. Recheck live caps, permissions, risk and default bookmaker at final commit. Rebuild stale plans safely.

### 6C. Regression tests for administrator controls

1. With 20 compatible slips and no additional cap, produce 20. With a daily cap of five, choose only the best five. With only two eligible, produce two. With zero, spend no booking credits.
2. With three published and one reserved under a cap of five, two racing workers can claim at most one more. Repeat after crash recovery, a bookmaker change and the 03:00 reporting boundary using the run's reporting date.
3. Set a band cap of two and a country cap of four. Confirm other enabled bands can use remaining capacity. Test zero overlap and duplicate fixtures with different picks.
4. Change only the bookmaker refresh time. Verify API-Football schedules and frozen odds remain unchanged across restart. Test invalid schedules, disabled jobs, stale edits, unauthorized calls and rollback.
5. Switch Uganda to another verified test bookmaker mid-run. Prove no mixed quotes, duplicate bookings or cross-country changes. Run existing regression tests with settings untouched before enabling the new controls.

### 6D. Editable total-odds bands

Place an Odds bands panel beside slip generation settings on the same Worker management dashboard. Give authorized admins independent controls for each range. Display one row per band with enabled state, minimum and maximum combined decimal odds, endpoint inclusion, optional open upper end, priority, daily slip cap and preview count. Separate price bounds from slip counts. Support editing multiple rows together, preview, save, cancel and restore defaults.

- Seed the existing five ranges (2–5, 5–10, 10–20, 20–50 and Above 50) with the actual current endpoint rules. Verify those rules in code and regression tests before migration. Preserve legacy IDs and links. Generate labels from saved values. Never infer numeric limits from a label.
- Validate on client and server using decimal arithmetic. Require finite bounds greater than one and maximum greater than minimum. Only the highest enabled range may be open-ended. Reject overlapping enabled ranges, including a shared endpoint counted twice. Warn about gaps and show excluded totals before saving. Permit intentional gaps. Never silently change another row.
- Example edit — change 2–5 to 3 ≤ total < 5 and use 5 ≤ total < 10 for the next band. Then 2.99 is excluded, 3.00 and 4.99 belong to the first band and 5.00 belongs only to the second. Reject 3–6 alongside 5–10. Show exact endpoint rules in the editor. Above 50 means strictly greater than 50.
- Use one versioned configuration for candidate search, combined odds checks, booking readback, publication, filters, API validation and admin reports. Use the same canonical price precision throughout. Never classify by rounded display text. A configured gap cannot qualify for automatic generation. Preserve unrestricted browsing through All odds.
- Save all edited rows atomically. Revalidate unbooked plans after changes. A booking price crossing a boundary must pass the destination band's rules and capacity before publication or be held for reconciliation. Never reset consumed capacity on edit. Preserve published totals, original band snapshots, historical settlement and claims.
- Test exact boundaries, fractional values, open ends, gaps, overlaps, disabled bands, simultaneous edits, rollback, persistence after restart and dashboard-to-worker propagation. Verify a change to 3–5 updates filters and new generation without a code release.

### 6E. Shared schedules, country overrides and live updates

- In the same dashboard offer Use shared defaults, Assign shared schedule to selected countries, Customize this country and Reset to shared. Store shared schedules by reference. Editing a shared schedule updates all linked countries. Preview affected countries before saving. Override individual fields without copying unrelated settings. Display inherited and overridden values. Sharing a schedule never replaces a country's default bookmaker, credits or slip policies.
- Configure an IANA time zone per country, daily kickoff start, exclusive end with explicit same-day or next-day offset, preparation and publication times and independent job schedules. For a full reporting day derive the end from the next local occurrence of the start. Allow shorter windows with a visible gap warning. Reject invalid or overlapping windows and publication after the first eligible kickoff. Preserve existing effective behavior until configured.
- Shared hours default to local wall time. Uganda (Africa/Kampala), Kenya (Africa/Nairobi) and South Africa (Africa/Johannesburg) can all use 03:00 to next-day 03:00 locally. If simultaneous execution is desired, allow one shared reference zone and preview each local equivalent. A 03:00 Kampala start is 02:00 in Johannesburg. Store resolved instants in UTC. Handle offset changes using zone rules and deduplicate repeated slots.
- Use one window resolver for imports, forecast selection, odds, discovery, publication, retries, filters and country reporting. Scope run identity by country and reporting date. Share verified source data where safe. Keep global caps on one explicit global reporting clock and provider resets on their provider clocks. Never reset claims or budgets due to a schedule edit.
- Persist validated revisions atomically. Every scheduler, worker and publisher must reload changes without restart or redeployment. Notify on commit and poll revisions at least every 30 seconds as fallback. Show each worker's applied revision and next run. Check current settings before dispatch and irreversible actions. Recalculate future work, suppress obsolete slots and keep active reporting windows stable. For boundary changes preview the transition and reconcile gaps or overlaps before activation. Never silently skip or double-publish a fixture.
- Test all three countries sharing a schedule, then override Kenya to 04:00. Change shared start to 05:00 and verify only Uganda and South Africa follow. Reset Kenya and verify it inherits 05:00. Test local midnight, exact end exclusion, a missed notification, live edits during a run and recovery without restarting any process.

## 7. Simplify Slips on mobile and desktop

Preserve the shared Goal Hint and Tipster card, feed behavior, access rules and blue theme. Refine existing components in place.

- Replace the long filter form with a compact dialog or mobile sheet. Show Sort, kickoff From/To and status first. Collapse Odds, Tipster, Countries and leagues, Bookmakers, and Access and preferences into expandable sections with active counts and summaries. Use one scroll area and a sticky Apply, Cancel and Reset footer. Stage edits until Apply. Cancel restores the applied values. Reset restores staged defaults.
- Remove redundant Feed text, date carousel, duplicate date action and quick-date clutter. Use paired date-time fields for the first kickoff, defaulting to the effective country window through its last included minute. Use the exact exclusive end on the server. Preserve all supported statuses including Won, Lost, Canceled and Void. Render All odds and the enabled configured ranges dynamically in a responsive three-column grid. Use the shared range evaluator on stored slip totals.
- Keep full-width Tipster ID/name, ratings, win rate, membership, settlement and joined-date filters. Default joined dates from 1 November 2026 midnight Kampala through now. Reuse Matches searchable multi-selects with anchored menus, reset and clear selection feedback. Keep bookmaker defaults and separate access from booking-code controls.
- Standardize spacing, typography, radius, borders and states. Use thin text-colored outlines for Share, Copy, Expand/Collapse and status chips. Keep status and rank together without clipping. Preserve blue. Give other themes distinct token palettes, such as charcoal with teal accents for dark and warm neutral surfaces with indigo accents for alternate light. Keep semantic colors consistent and pair them with text. Support keyboard navigation, focus restoration, touch targets, contrast and large text.
- Test at 320, 360, 390, 768 and 1440 px, across roles, themes and long translations. Ensure no horizontal page overflow, hidden footer or detached menus. Capture before/after screenshots for each changed view.

## 8. Prove correctness and ship safely

- Add unit, integration and browser tests covering every example above. Include partial pagination, missing odds, all 62 mappings, two countries sharing one fixture, changed default, rescheduling, expired support, ambiguous teams, exact cutoff boundaries, credit exhaustion, concurrent triggers, recovery, duplicate claims, manual override and unauthorized access.
- Prove end to end that a fixture with no API odds can be forecast, matched, risk-screened, booked and published with a verified default quote. Prove an API-only pick cannot enter an automated slip. Prove frozen API prices survive normal reruns without new per-fixture requests.
- Compare baseline and proposed policies on chronological held-out dates using only information and verified odds available at decision time. Report sample sizes, calibration, observed slip win rate with uncertainty, losing streaks, return per unit staked, odds bands, no-slip days, kickoff spans, coverage and provider costs. If historical bookmaker snapshots are insufficient, identify the gap and run shadow evaluation. Do not invent prices or claim improvement from sparse results.
- Use additive migrations, versioned plans and compatible worker/publisher readers. Test rollback and replay of existing sealed plans. Feature-flag country pricing, risk selection improvements and scheduling changes. Run shadow comparisons before activation. Keep production credentials, paid calls, deployment and real bookings out of automated tests.
- Run the repository's lint, type, build and test commands. Deliver a concise change summary, file list, migration and rollback steps, settings guide, screenshots, test results, measured tradeoffs and unresolved gaps. Distinguish implemented changes from live verification. Update the implementation docs to match the final behavior.
