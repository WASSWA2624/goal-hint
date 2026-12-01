# GoalHint: Market Filters

Implement the following updates in the existing GoalHint app. **No screenshots will be supplied:** inspect the actual codebase, UI components, routes, existing filter/selection model, responsive styles, and relevant implementation documentation. Adapt the requested changes to mobile and desktop based on the existing implementation. Keep this work focused on the Markets dialog in Builder and Matches; preserve other Builder settings and existing Slips behavior.

## Execution order and coordination

**Step 04 of 04 — run after `03-market-display.md`.** The Step 03 market/pick naming standard is authoritative and should already be implemented app-wide; **reuse its existing formatter(s)** instead of inventing aliases, overriding labels, or reverting to older text. In particular, use `Match result`, `Double chance`, `Match goals`, `Both teams to score`, `Home team goals`, and `Away team goals` for the corresponding individual markets. Use capitalized picks exactly as specified in Step 03, including `Home Win`, `Draw`, `Away Win`, `Home Or Draw`, `Draw Or Away`, `Home Or Away`, `Over {line}`, and `Under {line}`. All goal thresholds belong in the pick.

The `Team goals` parent heading in this dialog is **only a grouping/control heading**, not a replacement market name. Keep one **shared** Automatic checkbox for its `Home team goals` and `Away team goals` subsections. Preserve all Step 01 performance/realtime improvements and the Step 02 shared search, automatic pagination/Load More behavior, filter-reset/stale-request handling, and UI improvements. This step may change the **Markets dialogs specifically** as detailed below, even though Step 03 forbade unrelated UI changes; do not alter unrelated app layout or business rules.

## 1. Automatic checkboxes

Place a real checkbox labeled **Automatic** immediately below each market-category heading, above its manual options. It must be an interactive checkbox, not a button, badge, or static label.

| Category | Manual options below Automatic |
| --- | --- |
| Match result | Home Win, Draw, Away Win |
| Double chance | Home Or Draw, Draw Or Away, Home Or Away |
| Match goals | Existing supported `Over {line}` / `Under {line}` options and goal lines |
| Both teams to score | Yes, No |
| Team goals (group heading only) | Existing `Home team goals` and `Away team goals` subsections, retaining all supported `Over {line}` / `Under {line}` options and goal lines |

**The Team goals group must have one shared Automatic checkbox governing both Home team goals and Away team goals.** The grouped heading does not change their individual canonical market identities. Every other category has its own independent checkbox. Use the Step 03 formatter for all visible category/pick labels, including search, summaries, saved-filter display and selected values; preserve internal IDs, saved values, line precision and market-period qualifiers.

## 2. Selection behavior

- When Automatic is checked, use the app's existing prediction logic to choose an eligible pick within that category, respecting the other active filters and constraints. Automatic must not mean “select all.”
- Prevent conflicting automatic and manual selections. Preserve established switching behavior where available; otherwise, selecting a manual option turns Automatic off, and enabling Automatic makes manual selections inactive. Retain manual choices for reuse when Automatic is disabled.
- Preserve supported markets, goal lines, and existing saved-filter compatibility. Keep selection summaries and Apply/Save, Cancel, and Clear/Reset behavior consistent with the actual state.

## 3. Reuse in Matches

Replace the basic Matches markets dialog presentation (including its old market-family/publication presentation) with the same reusable Markets dialog component used in Builder, as requested. Both entry points must look identical and offer the same applicable market controls. Share the component and selection model while preserving each screen's own filter state. **Do not silently discard distinct working filter semantics, authorization, or supported market scopes**: map the existing meanings into the common controls where applicable, retaining necessary distinctions/qualifiers; report any genuinely incompatible legacy control instead of silently weakening constraints. Preserve the canonical labels established in Step 03.

Applying Matches filters must actually return qualifying matches and picks, respecting selected markets and all other active filters. Connect selections to the real filtering/query path and **reuse the Step 02 pagination/Load More implementation**: reset on new criteria, ignore stale results, avoid duplicate rows and preserve existing real-time updates from Step 01. Preserve established AND/OR combination rules and explain the final rule used. Handle unavailable picks and empty results clearly; never silently ignore selections or relax constraints.

## 4. Verify and report

Verify every category in automatic and manual modes, shared Team goals behavior, combined filters, saving/reopening, cancellation, clearing, and mobile/desktop layouts. Check the exact Step 03 display names and mapping (`1`, `X`, `2`, `1X`, `X2`, `12`, and supported Over/Under lines), preserved market-period distinctions, active filters, pagination, live updates, themes and access gating. Add focused checks for changed filtering logic. Briefly summarize the implementation, verification results, and any necessary assumptions or unmapped legacy controls.
