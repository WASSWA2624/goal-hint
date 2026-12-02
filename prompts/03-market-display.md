# Goal Hint — Standardize Market and Pick Display

## Execution order and coordination

**Step 03 of 04 — run after `02-admin-ui-refinements.md` and before `04-filters.md`.** The existing GoalHint market and pick labels are **not yet standardized**; audit actual renderers and legacy aliases rather than assuming consistency. No screenshots are provided. Apply the exact user-facing vocabulary defined here throughout the app, including existing Builder and Matches market selectors. Preserve the performance, live updates, search, pagination, admin UI and other working improvements from Steps 01–02.

**Handoff to Step 04:** This step changes **display labels only** and establishes/reuses canonical presentation helpers. It does **not** implement Automatic checkbox behavior, replace Builder/Matches filter dialogs, or alter filter selection/query logic. Step 04 is explicitly authorized to modify those two market-filter dialogs while reusing the naming/formatting completed here and preserving all unrelated layouts and features.

## Task

Make **market names and prediction picks consistent everywhere in the existing Goal Hint application**. This is a **presentation-only, minimal-change task**, not a redesign or a rewrite of the market system. **No screenshots will be supplied**: inspect the repository and its current implementation to find all affected locations.

## Required visible standard

Keep the **market name** separate from the **pick/selection**. Capitalize the first letter of each word in displayed pick names (for example, `Home Win`, `Away Win`, `Home Or Draw`, `Draw Or Away`), using the exact display wording below. For goal totals, put the actual Over/Under threshold **in the pick**, never in the market name. Where an existing surface displays a permitted probability alongside the pick, render it after the complete pick in parentheses, such as `Over 1.5 (82%)`. All sample numbers and percentages below are **illustrative only**; use the exact values already provided by the application.

| Market name (exact display wording) | Valid pick wording | Example with probability |
|---|---|---|
| **Match result** | **Home Win**, **Draw**, **Away Win** | `Home Win (85%)` |
| **Double chance** | **Home Or Draw**, **Draw Or Away**, **Home Or Away** | `Home Or Draw (90%)` |
| **Match goals** | **Over {line}**, **Under {line}** | `Over 1.5 (82%)` |
| **Both teams to score** | **Yes**, **No** | `Yes (75%)` |
| **Home team goals** | **Over {line}**, **Under {line}** | `Under 3.5 (95%)` |
| **Away team goals** | **Over {line}**, **Under {line}** | `Under 2.5 (77%)` |

### Existing short codes: interpretation, not default user-facing labels

- Match result: `1` = Home Win; `X` = Draw; `2` = Away Win.
- Double chance: `1X` = Home Or Draw; `X2` = Draw Or Away; `12` = Home Or Away. **Do not confuse `1X` and `X2`.**
- `DC` = Double chance; `BTTS` = Both teams to score.
- In goal markets, `O`, `U`, `O/U`, and forms such as `O 1.5` / `U 3.5` mean **Over** and **Under**, followed by the applicable line. Interpret an existing leading `1`/`2` on a team-goals selection according to the existing market identity; render the corresponding **Home team goals** / **Away team goals** market and a clean `Over {line}` / `Under {line}` pick.

Do **not** show cryptic abbreviations as the default visible presentation merely because a screen is small. Use the full labels above on **mobile and desktop**. Keep any existing codes and aliases required internally for identification, search, exact-quote matching, persistence or compatibility; change their *display*, not their meaning.

### Representative changes

| Current-style presentation (examples) | Required presentation |
|---|---|
| `O/U` + `U 3.5` | `Match goals` + `Under 3.5` |
| `Full time · Total goals 1.5` + `Over 1.5` | `Match goals` + `Over 1.5` **when the full-time scope is already clear** |
| `Home O/U` + `Under 3.5` | `Home team goals` + `Under 3.5` |
| `Away O/U` + `U 1.5` | `Away team goals` + `Under 1.5` |
| `DC` + `1X` | `Double chance` + `Home Or Draw` |
| `Result` + `1` | `Match result` + `Home Win` |
| `BTTS` + `Yes` | `Both teams to score` + `Yes` |

**Critical distinctions:** These examples refer to the existing **full-time/regulation** markets; stoppage time counts, but extra time and penalties do not. The registry also contains other periods, goal metrics, Asian lines, handicaps and specialized markets. **Never collapse distinct period/subject/line/selection identities**, remove a necessary first-half/second-half/other-period qualifier, or relabel an unrelated market as one of the six examples. Preserve qualifiers wherever needed to avoid ambiguity. Preserve exact decimal lines (including whole and quarter Asian lines), and existing odds/grading conventions; this task must not change their behavior.

## Display and layout requirements

1. **Market** = the canonical human-readable category, e.g. `Away team goals`.
2. **Pick** = the precise selection, e.g. `Under 2.5`. The line is part of the pick for Over/Under markets, not appended to the category label.
3. **Probability**, only where already provided, eligible and authorized, appears after the complete pick as `(NN%)` if the existing presentation combines these values. If the existing design uses a dedicated probability cell, preserve that cell and its placement; **do not duplicate** the percentage in the pick. Preserve existing rounding, source labels, states, prices and unavailable/hidden behavior. Never create a probability from an odd or an estimate.
4. **Mobile and desktop:** same names and semantics; preserve each screen's existing row/column layout, spacing, typography, colors, responsiveness, sizing, components, light/dark styling, and accessible behavior. This request does **not** authorize UI restructuring, new controls, CSS redesign or visual restyling.
5. **Market-selection/filter dialogs:** in **this step**, preserve existing checkbox options, categories, search, filtering, selections, presets, counts and state; normalize the displayed category/selection wording only. Do not lose the selected line or change which market any option refers to. **Step 04** will subsequently implement the expressly requested shared Markets dialog and Automatic checkboxes; this presentation-only constraint must not block that later, scoped change.
6. **Historical and shared views:** format the original saved market and selection on presentation; preserve archived evidence, original odds, publication identity, result and settlement. Do not rewrite sealed records or retroactively recompute anything.

## App-wide coverage — inspect the code, do not rely on a provided screen list

Find and update **every user-visible market/selection output**, including:

- Matches feed/cards, Results and historical match cards, search/filter selections, and featured predictions.
- Match Details pages: featured/verdict areas, Top Predictions, Markets & Odds, expanded market tables, bookmaker comparisons where they refer to the same canonical market, and archived revisions.
- Best Slips, Slip Builder, generated and custom slips, presets, individual legs/cards (both compact and desktop), market dialogs, filters, summaries and any previews.
- Shared/public slip links, share drawers, branded/exported slip images and other generated artifacts.
- Performance and outcome/history views, administrative or other surfaced labels **where they actually render market names or picks**, plus applicable accessible labels/tooltips.
- Any additional routes or components discovered by a repository-wide search. **Do not assume this list is exhaustive.**

## Minimal implementation approach

1. Read `AGENTS.md`, `docs/APP_OVERVIEW.md`, and the relevant current `implementation-docs/` topics. Treat the current code and verified implementation as authoritative; older specifications may contain superseded design decisions.
2. Inspect existing canonical identifiers, market registry, label helpers, display vocabulary, and all their consumers. Likely starting points described in the implementation documentation include `next-js/src/domain/market-registry.ts`, `next-js/src/domain/betting-short-forms.ts`, `next-js/src/domain/prediction-label.ts`, `next-js/src/domain/slip-markets.ts`, the match card/Match Details components, and shared slip-card/desktop/compact selection components. **Verify actual file paths and usage; do not assume they are still unchanged.**
3. **Reuse and minimally extend existing shared formatting utilities** instead of introducing parallel formatters, duplicating strings across components, or rebuilding interfaces. If different consumers legitimately need a structured `{ marketLabel, pickLabel }` or separate probability field, provide that through existing compatible interfaces with the smallest necessary change.
4. Update consumer call sites only where required so all views use the same wording. Keep existing internal IDs, selection codes, exact-market matching, API contracts, filters, URLs, database schema, calculations and business logic intact.
5. For markets outside the six named groups, preserve their precise meanings and existing correct names. Where the same inconsistency is encountered, extend the existing canonical display logic consistently and safely, **without changing market scope or inventing support**.
6. Do **not** modify Flutter/native-host UI to duplicate the web logic; the Next.js application owns these screens. Only adjust a native surface if an existing, independently rendered market/pick label genuinely requires it.

## Explicit non-goals / protections

- No layout, component, theme, spacing, icon, sizing, navigation or UX redesign.
- No changes to forecast generation, probabilities, odds, bookmaker matching, selection rules, settlement, half-win/push treatment, subscriptions, permissions or access gates.
- No schema migration, rewriting stored predictions/slips, changing sealed history, new market families, or changing configured Builder functionality.
- No changes to unrelated features. Maintain all public/private visibility guarantees: never expose a premium selection to a viewer who could not see it before. Preserve the Step 02 shared search and pagination interfaces for Step 04 to reuse.

## Acceptance criteria

- The six named market groups consistently display the exact **market** and **pick** wording in the table, including capitalized pick words and the correct line in an Over/Under pick.
- `1`, `X`, `2`, `1X`, `X2`, `12`, home/away totals, and Yes/No map to the correct saved selection in every context.
- Verify examples with different goal thresholds (e.g. 1.5, 2.5, 3.5, 4.5, 5.5), preserving other valid existing lines and periods.
- Mobile, desktop, both themes, Match Details, Results, Best Slips, Builder, custom/generated slips, shared/public slips and exported images show semantically consistent labels **without changing their layouts**.
- Probabilities appear only where already supported and permitted, without duplication or change to numeric values. Existing odds, filters, sorting, result statuses and market actions continue to work.
- Run targeted unit/integration tests and available build/type/lint checks. Add or adjust focused presentation tests for canonical labels, mapping, various lines, responsive renderers and generated/share views. Verify no unrelated regressions.
- Update `docs/APP_OVERVIEW.md` **if applicable** and each affected `implementation-docs/` topic as required by `AGENTS.md`, describing the verified post-change behavior rather than future intent.

## Completion report

Provide a concise summary of **which canonical formatter(s) were reused/changed**, which app surfaces were covered, what tests ran and their outcomes, what documentation changed (or why none was needed), and any unverified surfaces. Keep the implementation narrowly scoped to this display standard.
