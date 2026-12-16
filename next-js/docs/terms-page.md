# Terms page and factual review

## Current source and publication state (reviewed 16 December 2026)

`/en/terms` uses the shared information-page shell and theme tokens, with a
responsive topic navigation, readable section cards and a back-to-top link.
The ordered contents links target named, keyboard-focusable sections. Desktop
uses a sticky contents column; mobile and tablet place it before the policy
sections. A back-to-top link returns to the policy start. The layout supports
light and dark themes. The canonical remains
`https://goalhint.com/en/terms`; index behavior follows the current site
discovery policy.

The source notice records `publication: published`, `releaseReady: true`,
`effectiveOn: 2026-11-22` and `reviewedOn: 2026-12-16`. The readiness flag is an
existing application setting and does not mean legal approval. Terms explain
the actual information service, forecast uncertainty, subscriptions, generic
checkout/payment handling, account credit and responsible-gambling guidance.
The current plans differ by duration and provide the same full access. The page
does not select a governing law, make a licensing claim, or name a geographic
market. It has a visible review section identifying disclosures that may be
required under applicable local law. No new refund, renewal, payment or access
policy was introduced in this edit.

The c045 staging and production artifact predates this source review; until a
new release is qualified and promoted, its displayed last-updated date remains
the earlier value. The current source shows 16 December 2026. Older dated notes
below record prior decisions and implementation history, not the current page
copy or deployment state.

## October prelaunch review and owner decisions

The owner facts confirmed on **12 October 2026** supersede the earlier deferrals:
Goal Hint serves English-speaking football fans worldwide aged 18+ and handles
privacy/correction/dispute requests through the published email
`wasswawilon0002@gmail.com`. Shared operator facts come from
`src/domain/public-operator.ts`; contact guidance retains concrete report details,
audited correction behavior and no invented response deadline. The public Terms
do not include an individual's name or business address.

The owner confirmed public API-Football data/logo permission. This is recorded as
owner confirmation, not independent contract verification. The owner also permits
copying, sharing, adapting and reusing **original material Goal Hint owns**, for
any purpose without conditions. The public wording expressly excludes provider
data/forecasts, logos, reporting and other third-party material; no downstream
third-party rights are granted.

Launch and the intended effective date are **1 November 2026**. The plan is stored
as `plannedEffectiveOn`; `effectiveOn` remains null and `releaseReady` remains false
because the privacy notice's actual server country and log/backup retention are
unknown. The public draft no longer lists operator, contact, content reuse or a
planned date as missing. No automatic date-triggered release is introduced.

Final publication depends on completing the factual privacy notice and recording
the applicable release decision. Member assent, phone accounts and manual payment reports now exist behind the off-by-default mode. No deployment or activation is authorized.

## Evidence checked against the implemented service

Paths below are relative to `src/` unless otherwise stated.

| Public statement | Actual evidence and limit |
| --- | --- |
| Anonymous browsing and optional paid information; no betting or stakes | `domain/public-policy.ts`, public page/HTTP handlers and Prisma schema. Phone accounts, manual payment reports and codes exist behind the off-by-default mode. |
| Four forecast families, regulation including stoppage time; no extra time or shoot-outs | `domain/markets.ts`, `domain/market-settlement.ts`, `server/settlement/settlement-service.ts`. Over/under uses 2.5. |
| Estimated probabilities; no guaranteed wins/accuracy; qualification remains provisional | `domain/markets.ts`, `server/performance/public-performance.ts`, `i18n/messages/help.ts`; OP-16/17 are still unapproved. Counts/withheld metrics are not a quality claim. |
| AI first, validated API-Football fallback for missing groups; selection independent of the larger percentage | `server/refresh/refresh-service.ts`, `server/fallback/`, `server/predictor/` and Help forecast guidance. This describes the implemented process, not an assertion of active paid accounts, approved live model or source licensing. |
| One daily midnight EAT run, today plus six days; partial/delayed/missing information | `domain/calendar.ts`, `server/selection/selection-trigger.ts`, `selection-service.ts`, `server/refresh/refresh-service.ts`. Public reads do not dispatch jobs. No new cadence or availability SLA is promised. |
| Publication strictly before five-minute cutoff; earlier play closes publication; original clocks retained | `server/predictions/publication-eligibility.ts`, `cutoff-service.ts`, `server/refresh/refresh-service.ts`. Eligible old forecasts may remain when no source supplies a valid update; no new timestamp is invented. |
| Locked picks and verified regulation results; pending/void and audited corrections | `domain/market-settlement.ts`, `server/results/result-sync-service.ts`, `server/settlement/settlement-service.ts` and `server/predictions/lifecycle-service.ts`. A result correction can resettle the same immutable pick; it does not select a better historical forecast. Public dispute handling remains unavailable. |
| Original-content permission narrowed by OP-37 | Owner-approved reuse excludes unfinished-fixture premium material and third-party rights. |
| API-Football by API-Sports credit and original source attribution | Help forecast guidance, match detail provenance and permission-controlled source display; `assets/brand/README.md` governs local branding only. Source credit is not permission, endorsement or affiliation. OP-06/13 remain gates. |
| Privacy facts are a prelaunch summary | `domain/privacy-notice.ts`, `/en/privacy`, `docs/privacy-page.md`. The terms link the actual summary without claiming that a final privacy notice is effective. |

The terms link the forecast, update and result sections of `/en/help`, plus
`/en/privacy` and the existing contact guidance.
Detailed operational rules stay in those documents instead of being duplicated.

## Current authoritative references and applicability limits

Reviewed on 10 October 2026:

- [WIPO copyright FAQ](https://www.wipo.int/en/web/copyright/faq-copyright),
  particularly ownership, authorization, national exceptions and Internet works.
  Public availability and attribution alone do not establish a downstream reuse
  licence. Actual ownership, permission terms and the relevant jurisdiction
  still require evidence; the page does not give Goal Hint third-party rights.
- [CMA: Writing a fair contract for customers](https://www.gov.uk/guidance/writing-a-fair-contract-for-customers),
  updated 22 July 2026, is a **conditional UK review reference** about clear, fair
  terms/notices and the risks of broad exclusions. UK law's applicability is not
  established. No UK governing-law clause, liability exclusion, age restriction,
  mandatory arbitration or enforceability claim is copied into this draft.

These sources inform the review checklist. They do not identify the operator,
decide governing law, approve the wording or substitute for the owner decisions
and jurisdiction-specific review required before final publication.

## Acceptance

After `npm run build`, start a local production server and run:

```text
npm run test:terms:html -- http://127.0.0.1:<port>
npm run test:privacy:html -- http://127.0.0.1:<port>
npm run test:navigation:html -- http://127.0.0.1:<port>
```

The production terms verifier inspects initial HTML, canonical/noindex, anonymous
access, semantic anchors, visible draft/release status, factual limits, review
date, footer/current link and query isolation. It fetches the real linked
documents and checks every target anchor. Browser acceptance covers keyboard
navigation, responsive/200% text layouts, no-JavaScript/blocked-storage access
and lack of page errors, client polling, third-party requests or tracking writes.
Shared privacy rendering is rechecked after extracting its notice header.
Actual commands/results and remaining release blockers are recorded in
`docs/development-progress.md`.


## Paid access (066)

Reviewed 20 October 2026: adds prices and new-purchase changes, one 2-day trial per new number from code creation, manual review/no SLA, EAT periods/renewals, personal account-bound codes, default 2 unlocked devices, weak phone login, verified number changes and suspension/reversals. Refund/compensation, law/disputes/licensing and paid-provider rights remain pending. OP-37 narrows original-content reuse. Added payments/refunds/data-protection/jurisdiction/paid-rights blockers; no legal approval or effective terms are claimed.
