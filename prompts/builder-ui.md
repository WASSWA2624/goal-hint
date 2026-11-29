# Goal Hint — Slip Builder UI Improvements

Implement only the following **canonical changes** in the existing Goal Hint Slip Builder. **Supporting screenshots of the current UI are attached**, primarily mobile and possibly desktop. Use them to understand the existing screens and dialogs—not as an unchanged target design. Inspect the actual code and data flow first. Apply all changes appropriately to **both mobile and desktop**, with responsive layouts rather than simply stretching the mobile design.

## 1. Builder main screen
- Remove the **“Settings for your next build”** heading and its supporting description.
- Replace the icon-heavy settings summary with a **compact, stable, clear label–value layout**; remove decorative setting icons and excessive spacing. Preserve **Filters** and **Build slips**.
- Display the applied settings accurately:
  - **Total slips:** maximum requested; fewer may be generated if constraints prevent the full count.
  - **Total odds per slip:** minimum–maximum range; equal values mean an exact target. A minimum is required; an omitted maximum means **Any**.
  - **Matches per slip:** minimum (default **1**) to maximum (**Any** when unset).
  - **Individual odds:** minimum–maximum odds for each selected pick, not the combined slip.
  - **Pick probability (%):** allowable probability range for **each pick**; do not treat it as a required slip-average probability.
  - **Match reuse:** **Off** means a fixture can appear in at most one slip within a build; **On** permits reuse across slips. Keep **Off** as the default.
  - **Kickoff window:** only fixtures whose kickoff falls within the selected From–To date/times, with timezone shown; equal endpoints specify that exact time.
  - **Markets:** stable summary of the actually applied market selections.
- Ensure the main-screen summary always matches the **applied** Filters and Markets values, including dates and ranges. Do not flash intermediate state or reset values during updates.

## 2. Filters dialog
- Preserve the existing controls, layout, validations, presets, and Reset/Apply behavior unless a change above requires adjustment. Do not redesign this dialog unnecessarily.
- Keep filter state, saved presets, and the Builder summary consistent. Preserve existing build logic except where the explicitly stated filter semantics require correction.

## 3. Markets dialog
- Discover and expose **every market and outcome actually supported by the prediction engine**, connecting it to Builder selection and generation where necessary. Do not invent unsupported markets or predictions.
- For a new/default configuration, **enable all supported market categories** and set each to **Automatic** outcome selection. An enabled category's **Automatic** control means the engine may choose its best eligible outcome(s) within that category, subject to the other filters; it does **not** force any pick. Users can instead select specific outcomes to restrict eligibility. Disabled categories are excluded. Treat Automatic and manually restricted selection as distinct, understandable modes, including separately applicable home/away team-goal selections.
- Replace each existing noninteractive **“Automatic”** label/button with a clear, working Automatic selection control. Remove the instructional paragraph beginning **“Enable a market to include it…”** and the **“Restore automatic defaults”** button.
- Make **Reset** restore **all supported markets enabled in Automatic mode**. Preserve **Cancel** (discard uncommitted changes) and **Apply** (commit changes) and do not overwrite saved custom presets merely by opening the dialog.
- Left-align market-category and outcome checkboxes to the **same consistent left edge**. Reduce excessive indentation/spacing while keeping labels, search, scrolling, and fixed footer actions usable on small screens.

## 4. Manage Custom Filters dialog
- Rename action buttons: **Save as new → Create; Update selected → Update; Rename → Rename; Delete → Delete**.
- Display **all four buttons on one clearly visible horizontal row on mobile**. Size text, gaps, and buttons responsively so nothing wraps, clips, overlaps, becomes illegible, or causes horizontal scrolling. Adapt the same controls cleanly on desktop.
- Preserve all existing create, update, rename, delete, default-preset, and saved-filter-limit behavior.

## 5. Stability, scope, and verification
- Diagnose and fix the **blinking/flickering Markets value** on the Builder summary at its actual cause. Prevent unnecessary rerenders/remounts, transient-value flashes, and layout shifts without hiding legitimate updates.
- Maintain existing authentication, subscriptions/access control, prediction calculations, slip-generation eligibility, persistence, and unrelated UI/behavior. Keep light/dark themes functional if present. **No unrelated refactoring or redesign.**
- Verify on narrow mobile and desktop: responsive layout; accurate applied summaries; odds/range/exact/Any semantics; pick-level probabilities; no-reuse behavior; kickoff filtering; market Automatic/manual modes; Reset/Cancel/Apply; saved presets; all four action buttons in one row; and a stable nonblinking Markets value. Report changed files, test results, and any limitations. Do not deploy without explicit authorization.
