# GoalHint implementation prompt — Bookmaker availability and automatic Best Slips

Review the GoalHint codebase first. Then implement, test, document and release the changes through the existing deployment process.

**Every new automatic Best Slip must have one country or verified global scope, one default bookmaker and one booking code containing exactly the published picks.** Users must be able to filter forecasts by the bookmaker’s last checked availability without spending API credits. Verify availability at generation time. Markets and prices may change afterward.

## 1. Review before editing

- Read repository instructions, `docs/APP_OVERVIEW.md`, the publication runbook and the relevant files in `implementation-docs/`. Review automatic slips, markets, odds, Builder, Tipster slips, payments, access, worker schedules and deployment. Confirm current behavior from code, schema and tests.
- Trace a forecast through the standalone selector and staged planner, reservations, publisher, archive, API, shared card and booking dialog. Trace the existing bookmaker registry, country resolution, market mapper, API client, wallet and retry handling. Identify every place that assumes a fixture can appear only once per band, permits mixed bookmakers or limits output.
- Start with the current equivalents of `next-js/src/domain/best-slips.ts`, `next-js/src/domain/staged-best-slips.ts`, `next-js/src/domain/slip-builder.ts` and `next-js/src/server/slips/published-slips.ts`. Follow their callers into the workers, storage and readers before changing shared logic.
- Run baseline checks and capture existing failures. Reuse efficient code, queries, indexes, components and tests. Correct demonstrated inefficiencies in the affected paths with focused changes and before/after measurements. Avoid parallel implementations, unrelated rewrites, dependency churn and changes to working UI.
- Keep prediction models, official Best Picks, grading, settlement, permissions, subscriptions, payments and historical records intact. Separate the new automatic booking policy from existing member and Tipster actions.

## 2. Configure one bookmaker per country

Extend **Admin → Bookmakers**. Let administrators set exactly one active default for each enabled country. Respect global and country-level enablement. Enforce administrator access and uniqueness on the server. With no valid default, keep normal browsing available and skip new automatic publication for that country.

- Start with Uganda and BetPawa. Resolve the exact regional provider key from the [bookmaker catalogue](https://managebetcodes.app/docs/bookmakers) and [capabilities](https://managebetcodes.app/docs/capabilities). Check country coverage, search, market retrieval, booking and optional resolution support. A brand name or Nigerian alias alone cannot establish Ugandan support.
- Verify a real code against BetPawa Uganda for the same fixtures, sides, lines and outcomes, without placing a bet. If regional support cannot be established, show the technical reason in Admin and skip that target. Never silently substitute another country or bookmaker.
- Snapshot the effective configuration for each run. Apply default changes to subsequent runs without relabelling published slips. Stop new writes for a disabled target. Prevent old and new configurations from publishing duplicates.
- Keep countries independent by default. Share discovery only for proven identical market coverage and prices. Share a code only when the exact selections, prices and code portability are also verified for the intended countries. Use a globe only for confirmed global coverage. Keep the association extensible for future bookmakers while enforcing a single target now.

## 3. Discover available forecasts before building slips

Derive all mappings from the existing full-time market catalogue. Test the current inventory below and let future supported additions flow through the same mapping.

| Group | Outcomes | Count |
| --- | --- | ---: |
| Match result | Home, draw, away | 3 |
| Double chance | 1X, 12, X2 | 3 |
| Match goals | Over and under 0.5 through 6.5 at half-goal lines | 14 |
| Both teams to score | Yes, no | 2 |
| Home team goals | Same seven lines, over and under | 14 |
| Away team goals | Same seven lines, over and under | 14 |
| Double chance + match goals | Each double chance with over or under 2.5 | 6 |
| Match result + match goals | Each result with over or under 2.5 | 6 |
| **Total** | **Eight groups** | **62** |

1. Page through the full eligible fixture window. Skip fixtures lacking odds or forecasts. Discover all catalogue outcomes with forecasts on the remaining fixtures, including those outside automatic slip eligibility. Keep eligibility for display, Builder and automatic publication separate.
2. Deduplicate fixtures and read existing availability in bulk. Submit only missing or invalidated work through server-side [event search](https://managebetcodes.app/docs/search). Use `POST /v1/events/search` with the target bookmaker, football, `include_markets: true` and an explicit `market_filter`. Batch up to 20 queries and respect the 200-event response limit, pagination and current provider limits. Never assume an unfiltered or truncated response covers all markets.
3. Match a unique fixture by trusted event mapping or verified teams in the correct order, competition and kickoff instant. Match each outcome by period, market, team side, canonical outcome, exact line and every combination component. Obtain a native combined selection for combined bets. Never infer one from two separately available markets.
4. Use filtered event-market lookups for missing lines when economical. Use [resolution](https://managebetcodes.app/docs/resolve) only for useful remaining gaps, up to 50 picks per request where supported. Prefer the provider event ID and opaque outcome key, especially for team totals. A ten-minute resolution plan belongs to its originating API key and exact pick list. Never use it as a daily availability record.

## 4. Share one availability snapshot

Back a short-lived, shared server-side cache with existing storage. Use bulk reads, indexed lookups and atomic upserts. Key entries by football day, bookmaker and effective region, fixture occurrence and canonical pick. Include the mapping version so aliases collapse to one identity and remapped selections cannot reuse stale evidence.

| State | Evidence | Automatic slips |
| --- | --- | --- |
| Supported | Unique bookable event, exact available outcome and valid price at check time | Eligible for further checks |
| Unsupported | Explicit unavailability or confirmed absence from a complete response for this target | Exclude |
| Unverified | Unchecked, ambiguous, partial, expired, timed out, quota blocked or otherwise inconclusive | Exclude |

Store only the needed keys, status, price, reason and check/expiry times. Keep provider odds separate from GoalHint probabilities and general display prices. Share recent results across users, slots and retries. Expire working data with its relevant match window and invalidate affected entries on rescheduling or mapping changes. Retain the existing publication evidence and code association. Avoid permanent raw API feeds and routine daytime polling.

Combine identical concurrent requests and checkpoint completed batches. Later slots may discover newly qualifying fixtures or recover failed checks without repeating successful discovery. A price move can require a fresh quote without proving that the pick is unsupported.

## 5. Generate as many qualifying slips as possible

Apply the same rules to standalone and staged publication, including recovery. Preserve the football worker’s existing refresh checks, receipts, plan integrity and database clock. Include the target and exact pick identities in sealed plans. A staged replacement must pass the same planning and sealing checks before publication.

- Use **`Africa/Kampala`** for scheduling. Publish from 00:00 inclusive to 02:30 exclusive for kickoffs from 03:00 that day to 03:00 the next day, end exclusive. Preserve half-hour slots through 02:00 and the staged planning deadline of 02:29. Start discovery as forecasts and odds become ready. Recheck the cutoff at commit, including retries.
- Apply **all existing automatic eligibility rules** to supported picks. Preserve competition, lifecycle, forecast, probability, freshness, kickoff lead time, market and settlement checks. Read the configured thresholds from their existing source. Retain every independently qualifying alternative per fixture until allocation. Where a path previously reduced a fixture to one official pick, use the valid forecast evidence for each alternative without changing the official pick or weakening its publication safeguards.
- Use **the chosen bookmaker’s exact verified quote** on every leg. Never combine different bookmakers’ best prices. Use decimal precision before display rounding for `[2,5)`, `[5,10)`, `[10,20)`, `[20,50)` and `[50,∞)`. Preserve existing probability-first ranking and tie-breakers. Keep historical band identifiers readable.
- Allow **one selection per fixture within a slip**. Across slips in the same publication day, country or global scope and band, allow that fixture again only with a different qualifying pick. Identify a pick by fixture occurrence, period, market, team, outcome, line and combination. A price change, alias, new slot or retry cannot make the same pick unique. Retain cross-band reuse and reschedule protections.
- **Remove arbitrary output ceilings**, including any limits of 32, 48 or 100 slips. Keep bounded search, memory and payload safeguards by processing resumable chunks and splitting oversized plans safely. Distribute processing time across bands and countries so one large pool cannot starve the others. Continue while eligible combinations, time and budget remain. Publish fewer slips or skip empty bands without diluting the rules. Record why work stopped.

> For Arsenal vs Manchester United, slip A can use over 1.5 match goals and slip B can use Arsenal to win in the same band. Reject another use of over 1.5 on that fixture in the band. Reject both picks together on one slip.

## 6. Verify the booking before committing the slip

1. Reserve the proposed selections and combination transactionally across workers, slots and restarts. Persist the request identity and a recoverable reservation. Enforce uniqueness in storage even when two workers select the same pick. Release database locks before network calls. Reuse a completed identical booking within its verified scope.
2. Use the existing server-only `GOAL_HINT_MANAGE_BET_CODES_API_KEY` in `X-API-Key` for [direct booking](https://managebetcodes.app/docs/book) via `POST /v1/book`. Send one target, exact event and outcome keys, current prices, `strict: true`, `accept_odds_change: false` and a stable `Idempotency-Key`. Reuse that key for identical retries and issue a new key for a changed payload. Respect the lower of the synchronous 50-pick limit and the bookmaker’s limit. Rebuild oversized candidates without truncating them.
3. Require success, a nonempty code, the correct target, `verified: true`, no failures and a one-to-one match of all selections, prices and total odds within documented rounding rules. The verified flag only confirms that the code loaded with games. Recheck band membership. If the response cannot prove exact contents, use matching [booking history](https://managebetcodes.app/docs/books) or a budgeted [slip readback](https://managebetcodes.app/docs/view). Reject missing, substituted, extra, duplicate, partial or unverified legs.
4. Recheck the cutoff, schedule, forecast, price evidence, reservations and active target. Commit the slip, original scope, bookmaker, code, rank, legs, prices and verification timestamp together. Keep day/rank links unambiguous across countries. Recover a successful booking after a crash without buying another code. Never publish late.
5. For definitive failures, release provisional reservations, exclude the failed candidate and rebuild from remaining qualifying picks. For uncertain outcomes, use the operation ID or idempotency key to [reconcile the attempt](https://managebetcodes.app/docs/operations) before retrying. Keep unresolved attempts for recovery without rebooking blindly. Let unaffected bands and countries continue.

## 7. Extend the existing UI and preserve access

- Add **Bookmaker availability** to the existing Matches filters and both Auto Build and Manual Build. Offer **All** by default, **Supported**, **Unsupported** and **Unverified** for the applicable default bookmaker. Use cached results in Match Details and existing market pickers. Give users a concise last-checked time where relevant.
- Apply availability, market, odds, probability and confidence filters to the same outcome before cohort limits, counting and pagination. A fixture passes when at least one visible forecast meets all filters. Keep result totals, empty states, Apply, Reset, URLs, saved filters and mobile behavior consistent. Serve filters, browsing, refreshes and copies of existing codes locally without new provider calls.
- Supported-only builds must use supported picks and matching bookmaker prices. Preserve optional personal Builder reuse settings. In unrestricted mode, allow otherwise eligible picks and warn about unsupported or unverified selections. Preserve existing manual codes, paid generation, refunds and partial-result confirmation for user-initiated workflows. Automatic publication must never debit member wallets.
- Show only relevant country and compatible global automatic slips using the existing viewer-country policy. Enforce scope and entitlement on the server, including direct links, pagination, summary counts, sharing and code reads. Prevent cached responses from leaking restricted picks or codes. Keep existing Tipster visibility and legacy archive behavior. Never infer the viewer’s country from a fixture’s league.
- Reuse the current slip card, bookmaker logo and booking-code controls. Add only a small country flag or globe with accessible labels. Avoid full country names on cards, new card layouts or extra badges. Keep historical slips without verified metadata neutral.

## 8. Control costs and handle failures

Use the current [API limits](https://managebetcodes.app/docs/limits), `GET /v1/usage`, response billing and rate-limit headers. Make daily and monthly budgets configurable, reserve enough for bookings and reconcile estimated usage against actual charges. Track discovery, fallback resolution, bookings and readbacks separately by date, target and run.

Use a simulated load of **1,000 qualifying fixtures per day for one bookmaker scope**. Keep live checks small and measure actual billing. The following estimates assume 30 days, one query and one billable unit per fixture, full search batches and the documented paid API rates.

| Measure | Per day | 30 days |
| --- | ---: | ---: |
| Local comparisons with all 62 picks | 62,000 | 1,860,000 |
| Search requests at 20 queries each | 50 | 1,500 |
| Discovery credits at 50 units per credit | 20 | 600 |
| Booking credits for an average of N successful codes daily | 2 × N | 60 × N |

For example, 100 successful codes per day would bring the estimate to **6,600 credits per month** before additional lookups. Account for the 200-market-row billing rule, pagination, optional resolution, readbacks and retries. Compare measured usage with the account’s current plans and recommend the lowest-cost adequate option. Never turn the example into a quota or assume 62 picks equal 62 billed market rows.

Bound concurrency and use timeouts. Respect `Retry-After` and apply backoff with jitter for transient failures. Stop affected work on exhausted quotas, invalid credentials or permanent configuration errors. Preserve completed work and log the reason. Record checked fixtures, availability by state, cache hits, eligible picks, generated slips, booking failures, credits and stop reasons per run and band. Never expose keys, private codes, raw payloads or protected picks in logs or public responses.

## 9. Acceptance tests and production rollout

Run the project’s existing lint, type checks, tests and production build. Extend the current suites and use deterministic provider fixtures, a controlled clock and isolated database tests.

| Test | Expected result |
| --- | --- |
| All 62 picks, missing odds or forecasts, ambiguous teams, reversed sides, missing lines, partial results | Only exact available outcomes qualify. Incomplete evidence stays unverified. Fixtures missing odds or forecasts consume no discovery credits. |
| 1,000 fixtures, repeat run and concurrent workers | Batches stay within limits. No duplicate checks, charges or publications. Browsing adds zero calls. |
| Multiple picks per fixture, exact band boundaries, 50 and 51 legs, more than 100 valid slips | No repeated fixture within a slip or identical pick within a band. Oversized candidates are rebuilt. No arbitrary output ceiling. |
| Price drift, partial code, wrong leg, expired plan, rate limit, timeout, crash after booking, exhausted budget | No incomplete publication or blind retry. Recovery reuses confirmed codes. |
| Midnight, 02:30 cutoff, reschedule, staged and standalone recovery | No late or duplicate writes. Prior publications remain unchanged. |
| Uganda, another country, global scope, changed default and disabled target | Correct visibility, identity, isolation, historical links and code reuse. |
| A supported pick fails the probability filter while a different pick passes it | Supported-only results exclude the fixture unless one pick meets every condition. |
| Guests, subscribers, Tipsters and admins on mobile and desktop | Existing access, wallet, settlement, filter behavior and card layout pass regression checks. |

Use backward-compatible migrations and follow the normal staging and live production process after technical checks pass. Deploy compatible archive readers before enabling new worker writes. Verify the football worker and publisher pairing, then enable the verified Uganda target first. Smoke-test discovery, booking, restricted reads, legacy links, logs and credit consumption. If a target fails, isolate it, retain compatible readers and preserve published slips and financial history.

Update the affected implementation docs and runbook. Report changed files, reused and optimized code, migration and rollback steps, test results, measured credit usage, deployment status and outstanding technical issues. Distinguish simulated tests from live verification. Never claim a successful release or regional match without evidence.
