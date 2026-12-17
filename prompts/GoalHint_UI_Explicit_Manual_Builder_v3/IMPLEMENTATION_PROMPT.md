# Goal Hint — UI-only refinements, explicit Manual Build flow (v3)

**Target routes:** `/en/slips` and `/en/builder` (Manual Build tab). **Primary platform:** mobile.  
**Non-negotiable:** Reuse the application's existing chrome, logo/header, mobile navigation, Matches match cards, expandable slip-card component, Markets selector, filtering/calendar components, sharing and payment flow. This is a **UI-only** request. Do not reinvent cards, rewrite the prediction engine, settlement, storage, payment, authorisation, fees, APIs or other business logic.

## A. Hierarchy of evidence and scope

1. Inspect the current working repository and identify the **real component paths** for the Matches page, match-card renderer, shared slip card, Markets dialog, date picker, dropdown, drafting and publishing UI, copy and share buttons. **Reuse those components**, using context-specific props where appropriate. Do not copy/paste entire templates into new components.
2. The two `00A/00B` original owner-provided screenshots are **visual truth**. Preserve the exact appearance, existing rows, typography, spacing, status tags and league/team logos. Mockups numbered `01`–`20` illustrate state differences, not a mandate to replace the production visual template. Browser chrome and Android navigation shown in images are screenshot context—not UI to implement separately.
3. Do not change the Goal Hint auto-generated slip view or the **Auto Build** generation process. Do not alter the normal Matches page when hiding copy icons inside the Manual Build match listing.
4. All names, example fixture results, times, odds, counts and tipster codes in mock-ups are illustrative. Render live records and actual existing state; do not seed or hardcode these values. Some mock-ups include indicative confirm/toast messages: reuse existing feedback components where available.

## B. Preserved Slips designs (`01`–`08`)

| Screen | Required UI | Changes |
|---|---|---|
| `01` | Default Tipster Slips | Existing approved layout, shared summary cards, compact date range, full-width search |
| `02` | Sort menu open | Menu wide enough for one-line labels, no clipping |
| `03` | Choose dates open | **Leave actual existing calendar/dialog unchanged** |
| `04` | Goal Hint Slips | Use the SAME date picker trigger component and one-line date/date range as Tipster Slips; compact Combined odds; icon-only Filters |
| `05` | Combined odds menu | Match existing options and behaviour with compact width |
| `06` | Tipster owner expanded published slip | Use **original slip card** (`00B`), append tipster identity/code and historical win rate when available; preserve copy icons and existing **owner Share** handler |
| `07` | Paid tipster slip locked | Original slip header but protected selections completely absent to viewer; Buy invokes existing payment flow |
| `08` | Paid tipster slip unlocked/purchased | Original expandable slip card, pick details and copy controls; do **not** give buyer owner-only sharing control |

**Tipster probability distinction:** A manually created Tipster Slip must NOT display Goal Hint's combined algorithmic *slip probability* nor per-pick AI prediction percentages. Historical **tipster win rate** is distinct and may be shown if existing data supports it. Ordinary algorithmic Goal Hint Slips keep their calculated probabilities. Preserve odds exactly as supplied; missing odds remain unavailable, not invented. The existing Markets picker may display whatever odds/reference market information it already supports, but do not turn it into an algorithmic tipster prediction or derive a new probability.

## C. Builder shell — `09`: exactly like Matches page, with narrow contextual substitutions

- Retain the existing **Auto Build | Manual Build** underlined equal-width tabs; Manual Build selected when creating a Tipster Slip.
- Display one compact row directly below tabs: **`Tipster ID AA0001` left aligned** and **`Published today: 0 of 3` right aligned** (actual values from existing code). No stacked ID/counter labels. Preserve existing daily limit checks.
- When zero picks selected, **do not show an empty 'Current slip' card** and do not show an unnecessary 'Create slip' step. First interaction is discovering an eligible upcoming fixture.
- Use exactly the same Matches-page **League selector + Date picker + Filters control** in their current positions; below, use the same full-width **Search matches** input. Reuse current filters and queries; do not implement duplicate search or filter logic. The date popup is the existing shared date picker.
- Below show **Upcoming** fixtures grouped by the same kickoff headers, team crests/names, league text, dividers and card spacing as the Matches page. Only eligible not-yet-kicked-off fixtures (respect existing eligibility rules). No finished/live results or summary cards here.
- For cards **only in Manual Build**, remove the existing *copy* buttons; hide app-suggested **prediction outcome and win probability** text. Continue to show existing legitimate odds where available, without inventing prices for a market that has not been selected. (Examples may show existing reference odds; identify their source in code.)
- Replace the existing **Upcoming/status pill** at the SAME physical location with an **Add to slip** control. Keep normal card tap navigating to existing Match Details if already supported. Do not open Markets on general card-body tap unless this is already how the app behaves.

## D. Add a match — `10` → `11` → `12`

1. **Screen `10`:** User taps **Add to slip** on an eligible fixture. Open the **existing Markets dialog** with this match's context and its existing market-group and search UI (do not build a second Markets component). The manual tipster context hides `All` and `Automatic` selectors, and uses **one global selection across all groups**. With none selected, Apply is disabled. Cancel/close changes nothing.
2. **Screen `11`:** Selecting one outcome fills a **radio-style** indicator; selecting another outcome anywhere in the dialog automatically deselects the previous one. Show existing odds beside outcomes when supplied. Never permit more than one outcome for the same match. Example: Double chance → Draw or Away (1.10).
3. **Screen `12`:** Tap **Apply** to add the fixture and that one outcome to the **single current unpublished slip**. Close Markets, do not duplicate fixture. Show the **same existing slip-card header in compact/collapsed form** above the fixtures, with status **Unsaved draft**, total odds if available, match count and expand chevron. The card appears ONLY after at least one pick exists. In the fixture's original status area, show **Change** and **Remove** side by side in place of Add to slip; unchanged fixtures still show Add to slip.
4. Do not create/save/publish a slip just because Apply was tapped; it updates the existing in-progress selection state only. Keep the data model and handlers already implemented.

## E. Change a match's pick — `13` → `14`

- **Change**, on the fixture card or on its row within an expanded current slip, reopens the very same Markets dialog with the existing selection indicated. This is a **replacement**, not an additional match or a second pick.
- Screen `13`: user chooses a different outcome; the old radio selection clears even if in a different market group. Apply commits the single replacement; Cancel preserves the old pick unchanged.
- Screen `14`: the **same match remains selected**; its selected pick and applicable odds change in the current slip, and total odds update via the **existing** calculation. Fixture keeps **Change** and **Remove**. Never append a duplicate match on change.

## F. Remove a match — `15`

- **Remove**, on the selected fixture or current-slip row, invokes the existing removal handler; show the existing confirmation if one already exists, but do not invent a new deletion API or a mandatory confirmation.
- Remove the selected fixture/pick from the current unpublished slip and recalculate count/odds through the existing state logic. Its fixture control becomes **Add to slip** again.
- If removal leaves **zero selections**, hide the compact current-slip card entirely (no empty slip panel). Do not remove the fixture from browsing results. Never allow removal of a **published** slip under this editing flow.

## G. Expand/review a slip — `16` (source of truth for buttons)

- Tap compact current-slip **chevron/header** to expand the **existing Goal Hint expandable slip-card component**. Preserve its pale-blue header, number/status, total odds, match count, numbered match rows, competition/team identities, original copy affordances inside the expanded slip, outcomes and odds.
- Exclude Tipster combined prediction probability and per-pick algorithmic win percentages. Existing tipster-pick labels/odds must appear, not app-selected predictions.
- Every unpublished match row within this expanded slip exposes **Change** and **Remove** actions wired to exactly the SAME existing handlers as fixture controls (single source of truth).
- **Save draft** and **Publish slip** appear at the **bottom of the expanded current-slip card, after the selected match rows** (not above fixture search, not as two floating page-wide actions, not on each match). On mobile use one consistent row with Save draft secondary/outlined on left, Publish slip primary blue on right; stack only if genuinely necessary for narrow screens. Buttons MUST remain discoverable without overlapping bottom navigation. Sticky action footer is acceptable only if the existing component already supports it.
- Hide or disable these actions when there are no selections, using existing button-state conventions. Avoid accidental publication through a single tap; reuse the pre-existing validation/confirmation step.
- Continue building **one unpublished slip at a time**, regardless of match count. If more than one selection, display multiple numbered rows inside the same expandable slip.

## H. Save a draft — `17` → `18`

- **When:** after one or more picks and before publication. **Where:** bottom of the expanded current slip (see `16`).
- Screen `17`: tapping Save draft calls the existing *save draft* flow and, if current UI supports it, displays the existing confirmation. Save means the **same** current slip becomes a draft associated with the signed-in approved tipster, **not publicly visible** on `/en/slips`.
- Screen `18`: only **after actual successful save**, show **Saved draft** status and the pre-existing success feedback. Existing draft selections must be restored when the tipster navigates away and returns, including closing/reopening the app **if current persistence already supports this**. If that capability is missing or broken, report it as a separate functionality/persistence issue; do **not** silently implement a new API, storage model or backend as part of this UI-only task.
- Drafts remain editable in the existing system until publication. Do not create duplicate draft records when saving again.

## I. Publish a slip — `19` → `20`

- **When:** at least one eligible selected pick exists, required existing fields are valid, and the existing three-per-day (or configured) limit permits publication. **Where:** same bottom-of-expanded-slip action row (see `16`), right primary button.
- **Screen `19`:** tapping Publish slip launches the **existing** confirmation/review flow, including any existing *price* input (0/free or paid), market checks, duplicate checks, daily publishing cap and access validations. Do not invent new inputs, business rules or payment processes. The mock-up's confirmation text is illustrative; use actual copy/components.
- **Screen `20`:** only after the existing publish request **succeeds**, display Published status and the existing public slip/receipt route. The published tipster slip appears under **Tipster Slips**, with owner share action using existing share-link handler; update the existing publication count via its current source of truth.
- **Published slips cannot be deleted or edited** through Manual Build. Hide Change/Remove/Save draft/Publish actions after publishing; leave existing read-only slip card, share link/code and any normal post-publish read actions. If no successful request, do NOT show a success state.

## J. Security, UI QA and explicit limits

- **Locked paid slips** show only authorised public information: actual creator/code, historical win rate if public, combined odds, number of matches, actual price. No teams, leagues, market, predictions, picks or protected HTML in the locked render. Reuse the current entitlement and checkout integration; no fake unlocks or client-side-only security. If current API already leaks protected values, file an explicit separate security issue rather than changing backend in a UI-only work item.
- Tipster **owner** may share the sales link via the **existing share implementation**; purchased buyer sees full existing slip match copy controls but no owner-only sales-link sharing.
- Retain existing light/dark theme and desktop layout. All controls need a readable touch target and no clipping at **320, 360, 390 and 430 CSS px** viewport widths; ensure calendar and sorting menus fit the viewport.
- Regression checks: Matches page copy icons unchanged; auto-builder and Goal Hint generated slips unchanged; 0/1/2+ selections; single-choice switching across market groups; Add then Change/Remove; no duplicate match; empty state; return/back; saved-draft restoration where supported; publish confirm; publish limit; read-only published slip; locked/unlocked viewer access; owner/buyer share and copy permissions. No changes outside affected components.

## K. Numbered screenshot references

| # | Filename | Scenario |
|---|---|---|
| 00A | `00A-ORIGINAL-existing-Matches-card.jpg` | Owner-provided exact match-card reference (canonical) |
| 00B | `00B-ORIGINAL-existing-expanded-Slip-card.jpg` | Owner-provided exact expanded-slip reference (canonical) |
| 01 | `01-Tipster-Slips-approved.png` | Approved Tipster Slips default |
| 02 | `02-Tipster-Sort-approved.png` | Approved Sort slips dropdown |
| 03 | `03-Existing-Choose-Dates-approved.png` | Existing Choose dates dialog unchanged |
| 04 | `04-Goal-Hint-Slips-shared-date-trigger.png` | Goal Hint Slips shared date trigger |
| 05 | `05-Goal-Hint-Odds-menu-shared-date-trigger.png` | Goal Hint combined odds dropdown |
| 06 | `06-Tipster-Slip-owner-original-card.png` | Owner's expanded slip, copy/share preserved |
| 07 | `07-Paid-Tipster-Slip-locked-original-card.png` | Paid slip locked, no protected picks |
| 08 | `08-Purchased-Tipster-Slip-original-card.png` | Purchased slip expanded, no buyer share |
| 09 | `09-Manual-Build-upcoming-Add-to-slip.png` | Manual Build, original fixture cards before adding |
| 10 | `10-Manual-Build-Markets-no-pick.png` | Markets opened, no radio selection |
| 11 | `11-Manual-Build-Markets-one-pick.png` | Markets one radio selection, Apply active |
| 12 | `12-Manual-Build-match-added-Change-Remove.png` | Current slip appears; selected fixture Change/Remove |
| 13 | `13-Manual-Build-Change-pick-dialog.png` | Change pick in reused Markets dialog |
| 14 | `14-Manual-Build-after-pick-change.png` | Changed pick, odds updated, no duplicate |
| 15 | `15-Manual-Build-after-remove.png` | Removed pick, returns Add, current slip hidden if empty |
| 16 | `16-Manual-Build-expanded-current-slip-actions.png` | Expanded current slip **with Save draft and Publish slip at footer** |
| 17 | `17-Manual-Build-Save-draft-confirmation.png` | Save draft confirmation |
| 18 | `18-Manual-Build-saved-draft-restored.png` | Saved draft status / restored state |
| 19 | `19-Manual-Build-Publish-slip-confirmation.png` | Publish review/confirmation |
| 20 | `20-Manual-Build-published-slip-success.png` | Published read-only slip |

The mock-ups are STATIC DESIGN REFERENCES, **not** real code, validated odds or implemented backend states. The coding agent must inspect and use actual existing components, not replicate the mock-up pixels as new parallel templates.
