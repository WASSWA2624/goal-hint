# Goal Hint — Standardize Market and Pick Display

## Implementation-aware prerequisites and order

### Source precedence and continuity

Read `AGENTS.md` (when present), `docs/APP_OVERVIEW.md`, relevant parts of `docs/app-write-up.md`, and the matching topics in `implementation-docs/` **before** changing code. These are reference snapshots supplied for context, **not proof of what is running now**. Check the current repository, effective configurations, migrations, tests and (where authorized) active deployment. Prefer verified current behavior over older design prose. Implement this prompt in the agreed sequence after the preceding prompt(s), reuse their changes, and do not regress another stage. No screenshots are supplied or required; inspect the actual components and responsive styles. After implementation, update the affected existing implementation documentation according to `AGENTS.md`, accurately recording *implemented and verified* behavior, not proposals. Do not edit the supplied reference ZIP archives.

This is **Step 03 (Market Display)**, after Steps 01 and 02 and **before** the new Filters implementation in Step 04. Read `implementation-docs/markets-and-display.md`, `prediction-engine.md`, `slip-builder.md`, `automatic-slips.md`, `odds-and-market-updates.md`, `ui-implementation.md`, `docs/APP_OVERVIEW.md` and current shared formatting utilities.

The supplied implementation documentation **does not say the labels are already standardized**. It records visible short codes such as `1`, `X`, `2`, `1X`, `X2`, `O 2.5`, `U 2.5` and labels such as `Total goals` on existing surfaces. This prompt must actually update inconsistent user-facing outputs to the standards below; retain internal stored identities and historical evidence. The registry covers **30 families**, multiple period/subject/line variants, and specialized Asian/handicap/count markets. The six names below target the corresponding **full-time/regulation** display meanings, not a blanket renaming of other families.

Current reference UI uses `/en/matches`, `/en/slips`, `/en/builder` and their detail/history/share surfaces. Do not assume older `/en/best-slips` paths are primary: those archive links redirect to `/en/slips`. The existing Matches picker has separate **Market families** and **Published outcomes** options; Builder has its own market picker. **This step only normalizes displayed naming** in those existing dialogs and the rest of the app. The shared-dialog/control and selection-model improvements are reserved for **Step 04**; do not pre-empt them or undo Step 02 UI components. Protect server-gated upcoming picks and probability fields.

## Task

Make **market names and prediction picks semantically consistent throughout the existing Goal Hint application**, with an intentional **context-specific presentation rule**: the Matches screens and ordinary market listings use full descriptive picks, while **slip-leg cards** use the compact picks specified below on both mobile and desktop. Market names remain descriptive on slip cards except **BTTS**. This is a **presentation-only, minimal-change task**, not a redesign or a rewrite of the market system. **No screenshots will be supplied**: inspect the repository and its current implementation to find all affected locations.

## Required visible standard

Always keep the **market name** separate from the **pick/selection**. The market label describes the prediction category; the pick specifies the chosen outcome or line. For goal totals, put the actual Over/Under threshold **in the pick**, never in the market name. All numbers and percentages below are **illustrative**; display only real, permitted values from the application.

### Full wording — Matches and other non-slip-card market/pick views

Use the following full labels on **Matches**, **Match Details**, related predictions/results and other ordinary market/pick views, on **both mobile and desktop**. For these full-form pick labels, capitalize the first letter of each word as illustrated (e.g. `Home Win`, `Home Or Draw`). Where an existing surface combines an eligible probability with the pick, use `Over 1.5 (82%)` or the matching full pick; do not add probabilities where none were previously visible.

| Market name (exact display wording) | Valid full pick wording | Example with probability |
|---|---|---|
| **Match results** | **Home Win**, **Draw**, **Away Win** | `Home Win (85%)` |
| **Double chance** | **Home Or Draw**, **Draw Or Away**, **Home Or Away** | `Home Or Draw (90%)` |
| **Match goals** | **Over {line}**, **Under {line}** | `Over 1.5 (82%)` |
| **Both teams to score** | **Yes**, **No** | `Yes (75%)` |
| **Home team goals** | **Over {line}**, **Under {line}** | `Under 3.5 (95%)` |
| **Away team goals** | **Over {line}**, **Under {line}** | `Under 2.5 (77%)` |

### Compact wording — slip-leg cards only

On **Slips/Best Slips**, generated and custom **Slip Builder** slips, and corresponding **individual slip-leg cards** (including compact/desktop, mobile, preview and shared/exported card renderings), retain the market names below but display the **short pick code**. **This rule applies to both mobile and desktop**, not only narrow screens. Reuse the same underlying market identity and selected outcome; do not shorten unrelated market names or change market-selection/filter dialog behavior.

| Market name on a slip card | Compact valid pick wording | Illustrative card text |
|---|---|---|
| **Match results** | `1` = Home Win, `X` = Draw, `2` = Away Win | `Match results — 1` |
| **Double chance** | `1X` = Home Or Draw, `X2` = Draw Or Away, `12` = Home Or Away | `Double chance — X2` |
| **Match goals** | `O {line}` = Over, `U {line}` = Under | `Match goals — O 4.5` |
| **BTTS** (Both teams to score) | `Yes`, `No` | `BTTS — Yes` |
| **Home team goals** | `O {line}`, `U {line}` | `Home team goals — O 2.5` |
| **Away team goals** | `O {line}`, `U {line}` | `Away team goals — U 2.5` |

**The slip-specific exception is deliberate:** use `BTTS` **only in slip-leg cards**; keep `Both teams to score` in Matches and normal market listings. `Match results` is plural on **all relevant surfaces**, including both Matches and Slips. For Double chance, the correct second code is **`X2`**, not `2X`. Preserve every actual goal line exactly: e.g. `O 4.5`, `U 4.5`, not a hard-coded set of thresholds. The shortened pick must remain readable/identifiable and accessible; where needed, use an appropriate accessible full description without visually expanding the card.

For slip-leg cards displaying an authorized probability next to a pick, append the existing value as already required, e.g. `O 4.5 (82%)` or `1X (90%)`, unless a separate probability field already exists. Never duplicate, infer or expose hidden probabilities.


### Existing short codes: interpretation and the approved slip-card presentation

- Match result: `1` = Home Win; `X` = Draw; `2` = Away Win.
- Double chance: `1X` = Home Or Draw; `X2` = Draw Or Away; `12` = Home Or Away. **Do not confuse `1X` and `X2`.**
- `DC` = Double chance; `BTTS` = Both teams to score.
- In goal markets, `O`, `U`, `O/U`, and forms such as `O 1.5` / `U 3.5` mean **Over** and **Under**, followed by the applicable line. Interpret an existing leading `1`/`2` on a team-goals selection according to the existing market identity; render the corresponding **Home team goals** / **Away team goals** market and a clean `Over {line}` / `Under {line}` pick.

Do **not** show abbreviated picks on Matches or other non-slip-card surfaces merely because a screen is small. **Conversely, use the compact table above inside slip-leg cards on mobile and desktop.** Keep existing codes and aliases needed internally for identification, search, exact-quote matching, persistence or compatibility; change their *display*, not their meaning.

### Representative changes — standard Matches/non-slip-card views

The following examples refer to **Matches and other non-slip-card views**. The corresponding slip-leg card uses the compact table above instead.

| Current-style presentation (examples) | Required presentation |
|---|---|
| `O/U` + `U 3.5` | `Match goals` + `Under 3.5` |
| `Full time · Total goals 1.5` + `Over 1.5` | `Match goals` + `Over 1.5` **when the full-time scope is already clear** |
| `Home O/U` + `Under 3.5` | `Home team goals` + `Under 3.5` |
| `Away O/U` + `U 1.5` | `Away team goals` + `Under 1.5` |
| `DC` + `1X` | `Double chance` + `Home Or Draw` |
| `Result` + `1` | `Match results` + `Home Win` |
| `BTTS` + `Yes` | `Both teams to score` + `Yes` |

**Critical distinctions:** These examples refer to the existing **full-time/regulation** markets; stoppage time counts, but extra time and penalties do not. The registry also contains other periods, goal metrics, Asian lines, handicaps and specialized markets. **Never collapse distinct period/subject/line/selection identities**, remove a necessary first-half/second-half/other-period qualifier, or relabel an unrelated market as one of the six examples. Preserve qualifiers wherever needed to avoid ambiguity. Preserve exact decimal lines (including whole and quarter Asian lines), and existing odds/grading conventions; this task must not change their behavior.

## Display and layout requirements

1. **Market** = the canonical human-readable category, e.g. `Away team goals`. On slip-leg cards only, label `Both teams to score` as `BTTS`; use the plural `Match results` throughout.
2. **Pick** = the precise selection. In Matches and other ordinary views, show a full pick such as `Under 2.5`; in slip-leg cards show `U 2.5`. The line is part of the pick for Over/Under markets, not appended to the category label.
3. **Probability**, only where already provided, eligible and authorized, appears after the context-appropriate pick (full on Matches, compact on slip-leg cards) as `(NN%)` if the existing presentation combines these values. If the existing design uses a dedicated probability cell, preserve that cell and its placement; **do not duplicate** the percentage in the pick. Preserve existing rounding, source labels, states, prices and unavailable/hidden behavior. Never create a probability from an odd or an estimate.
4. **Mobile and desktop:** same semantics and **the context-specific standard above** on both device sizes (full picks in Matches, compact picks in slip-leg cards); preserve each screen's existing row/column layout, spacing, typography, colors, responsiveness, sizing, components, light/dark styling, and accessible behavior. This request does **not** authorize UI restructuring, new controls, CSS redesign or visual restyling.
5. **Market-selection/filter dialogs:** preserve existing checkbox options, categories, search, filtering, selections, presets, counts and state **for this step**; normalize the displayed category/selection wording only, **using full, readable category names rather than the slip-leg-card shorthand**. Step 04 intentionally changes and unifies the market-filter dialogs afterward. Do not lose the selected line or change which market any option refers to.
6. **Historical and shared views:** format the original saved market and selection on presentation; preserve archived evidence, original odds, publication identity, result and settlement. Do not rewrite sealed records or retroactively recompute anything.

## App-wide coverage — inspect the code, do not rely on a provided screen list

Find and update **every user-visible market/selection output**, including:

- Matches feed/cards, Results and historical match cards, search/filter selections, and featured predictions.
- Match Details pages: featured/verdict areas, Top Predictions, Markets & Odds, expanded market tables, bookmaker comparisons where they refer to the same canonical market, and archived revisions.
- Best Slips, Slip Builder, generated and custom slips, presets, individual legs/cards (both compact and desktop), market dialogs, filters, summaries and any previews. Apply **compact picks only where actual slip-leg cards are rendered**, not indiscriminately to market picker options.
- Shared/public slip links, share drawers, branded/exported slip images and other generated artifacts. Use compact picks in any rendered slip-leg card reproduced there; preserve full wording in other prose/details unless the same card component is rendered.
- Performance and outcome/history views, administrative or other surfaced labels **where they actually render market names or picks**, plus applicable accessible labels/tooltips.
- Any additional routes or components discovered by a repository-wide search. **Do not assume this list is exhaustive.**

### Coordination with Step 04 filter wording

The **market/pick display on Matches pages and slip-leg cards** follows the labels above, including the plural **Match results**. However, the **Markets filter dialog in Step 04** explicitly specifies the category heading **Match result** (singular). **Preserve the Step 04 filter category headings and manual option wording exactly as authored in `04-filters.md`**, rather than letting this display-only pass silently override the filter specification. This is a deliberate context-specific UI label, not a change to the internal market identity or its matching behavior. Do not introduce short slip-leg codes into filter choices.

## Minimal implementation approach

1. Read `AGENTS.md` (if present), `docs/APP_OVERVIEW.md`, and the relevant current `implementation-docs/` topics. Treat the current code and verified implementation as authoritative; older specifications may contain superseded design decisions.
2. Inspect existing canonical identifiers, market registry, label helpers, display vocabulary, and all their consumers. Likely starting points described in the implementation documentation include `next-js/src/domain/market-registry.ts`, `next-js/src/domain/betting-short-forms.ts`, `next-js/src/domain/prediction-label.ts`, `next-js/src/domain/slip-markets.ts`, the match card/Match Details components, and shared slip-card/desktop/compact selection components. **Verify actual file paths and usage; do not assume they are still unchanged.**
3. **Reuse and minimally extend existing shared formatting utilities**, adding a deliberately scoped full-versus-slip-card display mode or equivalent, instead of introducing parallel formatters, duplicating strings across components, or rebuilding interfaces. If different consumers legitimately need a structured `{ marketLabel, pickLabel }` or separate probability field, provide that through existing compatible interfaces with the smallest necessary change.
4. Update consumer call sites only where required so all views use the same wording. Keep existing internal IDs, selection codes, exact-market matching, API contracts, filters, URLs, database schema, calculations and business logic intact.
5. For markets outside the six named groups, preserve their precise meanings and existing correct names. Full-time binary match/team totals, Asian goal totals, exact-count and range markets have distinct identities and grading even if they share general terms; do not fold one into another. Where the same inconsistency is encountered, extend the existing canonical display logic consistently and safely, **without changing market scope or inventing support**.
6. Do **not** modify Flutter/native-host UI to duplicate the web logic; the Next.js application owns these screens. Only adjust a native surface if an existing, independently rendered market/pick label genuinely requires it.

## Explicit non-goals / protections

- No layout, component, theme, spacing, icon, sizing, navigation or UX redesign.
- No changes to forecast generation, probabilities, odds, bookmaker matching, selection rules, settlement, half-win/push treatment, subscriptions, permissions or access gates.
- No schema migration, rewriting stored predictions/slips, changing sealed history, new market families, or changing configured Builder functionality.
- No changes to unrelated features. Maintain all public/private visibility guarantees: never expose a premium selection to a viewer who could not see it before.

## Acceptance criteria

- The six named full-time market groups use the **full market/pick table** on Matches and ordinary market views, and the **compact table** inside slip-leg cards on mobile and desktop. `Match results` is plural throughout, and `BTTS` is the slip-card-only market label. Full picks use the agreed capitalization; goal lines remain with their picks in both formats.
- `1`, `X`, `2`, `1X`, `X2`, `12`, `O {line}`, `U {line}`, home/away totals, and Yes/No map to the **same correct saved selection** across both presentation modes. Validate `X2` and never substitute `2X`.
- Verify examples with different goal thresholds (e.g. 1.5, 2.5, 3.5, 4.5, 5.5), preserving other valid existing lines and periods.
- Mobile, desktop, both themes, Match Details, Results, Best Slips, Builder, custom/generated slips, shared/public slip-leg cards and exported images show **context-appropriate labels** without changing their layouts. Verify both full and compact variants at the same thresholds and for authorized probabilities.
- Probabilities appear only where already supported and permitted, without duplication or change to numeric values. Existing odds, filters, sorting, result statuses and market actions continue to work.
- Run targeted unit/integration tests and available build/type/lint checks. Add or adjust focused presentation tests for canonical labels, mapping, various lines, responsive renderers and generated/share views. Verify no unrelated regressions.
- Update `APP_OVERVIEW.md` **if applicable** and each affected `implementation-docs/` topic as required by `AGENTS.md`, describing the verified post-change behavior rather than future intent.

## Completion report

Provide a concise summary of **which canonical formatter(s) were reused/changed**, which app surfaces were covered, what tests ran and their outcomes, what documentation changed (or why none was needed), and any unverified surfaces. Keep the implementation narrowly scoped to this display standard.
