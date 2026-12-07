# GoalHint — Admin Communications UI Refinement

## Objective

Refine the **already implemented Admin Communications interface**. This is **not** a rebuild of the Communications feature or a repeat of the original implementation prompt. Make the smallest changes necessary to improve clarity, layout, alignment, editing ergonomics, and responsive behavior. The screenshots used to identify these issues **will not be provided to the coding agent**; follow the descriptions below and inspect the actual current application.

## Non-negotiable implementation constraints

- **Inspect the current code before editing.** Locate the Admin Communications list, create/edit page, dialogs, shared selects, rich-text editor, icon controls, and design tokens. Reuse and extend canonical components, patterns, and existing utilities; avoid duplicating code.
- Keep existing **routes, two Admin Communications entry points, permissions, APIs, communication CRUD, presets, type options, delivery settings, filters, schedules, analytics, and user-facing delivery behavior** unchanged unless explicitly modified below.
- Preserve the current styling system, light/dark themes, accessibility, and responsive behavior. Do not add heavyweight editors, UI libraries, or unnecessary dependencies.
- Prioritize **minimal wording, compact layouts, clear visual hierarchy, and low resource usage**. Apply fixes to both mobile and desktop. Do not make changes to the core GoalHint prediction experience.
- Maintain all unsaved form state and editor content across UI interactions. Do not trigger unnecessary remounts, requests, or re-renders.

## 1. Admin Communications list — toolbar

The list currently contains a search field followed by **Filters**, a blue **Create** (+) control, and **Delivery Settings**. Preserve their order, actions, and the existing search/filter behavior.

1. Change the search field placeholder from **“Search communications”** to **“Search”**. Make sure the placeholder/input text never collides with the search icon or adjacent controls, especially on narrow mobile screens. Preserve existing search behavior.
2. Keep the **Create** button's **plus (+)** icon and its existing action.
3. Replace the **Delivery Settings** toolbar icon (currently easily confused with Filters) with a distinct **cog/gear** icon.
4. Ensure sensible icon sizes, hit targets, tooltip/accessible names, spacing, and alignment on mobile and desktop without widening the toolbar unnecessarily.

## 2. Communications dialogs — heading icons

- In the **Communications Filters** dialog, add a small **filter** icon immediately to the left of the dialog title.
- In the **Delivery Settings** dialog, add a small **cog/gear** icon immediately to the left of the dialog title.
- Follow the existing dialog-header pattern for any other Communications-specific dialogs that display a title and would benefit from a matching icon, without indiscriminately changing unrelated dialogs.
- Align icon, title, and Close control on one visually consistent header row; ensure spacing and colors work in light and dark themes and on small screens.
- **Do not alter** filter fields, Reset/Cancel/Apply behavior, global automatic-communications toggle, delivery interval values, or their business rules. The dialogs need a visual refinement, not functional reimplementation.

## 3. Create/Edit Communication — page header and section structure

1. On the **Create Communication** screen, remove the redundant **“Communications” back/navigation button** at the top of the content. **Do not remove or change** either of the existing Admin navigation entry points (account/dropdown menu and Admin section navigation); these remain the ways to navigate back to Communications.
2. Move the **“Create communication”** heading to the left and **reduce the header's unnecessary vertical height**, using the application's existing compact spacing scale. Apply a matching treatment to Edit where appropriate.
3. Keep the existing form flow and fields, including **Communication type**, **Preset**, **Content**, **Audience**, **Schedule**, advanced options, preview, and save/publish actions.
4. Make form sections **obviously distinguishable at a glance**, especially **Type and Preset**, **Content**, **Audience**, and **Schedule**. Use the existing design system's subtle section boundaries (lightweight divider or understated border/surface), small section headings, and consistent internal/external spacing. Avoid thick borders, large cards, verbose instructions, or excess vertical gaps.
5. Preserve existing **Communication type** options and actions: Announcement, Meeting, Training, Maintenance, Urgent alert, and Advertisement. Do not change how selecting a type loads or filters relevant fields.
6. Preserve **System default** and custom preset selection, plus the adjacent **three-dot menu / “Save as preset”** behavior. Keep those controls together within their section; do not replace or duplicate preset management.

## 4. Dropdown and responsive layout corrections

- Inspect **all Communications create/edit dropdowns and menus on desktop**. Some currently render too narrow, causing labels/options to wrap awkwardly or become squeezed. Set responsive trigger/menu sizing so text is readable on one line where reasonably possible, with correct clipping, positioning, and scroll behavior on constrained viewports.
- Specifically ensure **Communication type**, **Preset**, and other select popovers can display their options without overlapping adjacent controls or being cut off by parent containers.
- Use existing responsive layout primitives and sensible min/max widths; do not apply hardcoded widths that break mobile.
- Retain existing options and selection behavior. Avoid introducing horizontal page scrolling or oversized menus.

## 5. Rich-text Body editor — formatting toolbar

### Block Style

- Keep the existing **Block Style** selector and its formatting options.
- On **mobile**, make **Block Style occupy the full available editor width**, on its own row.
- On **desktop**, give it adequate width and align it neatly with the rest of the editor controls. Long option names such as **“Subheading”** should not break awkwardly across lines.
- Organize the remaining formatting buttons below/alongside it as space allows, with consistent compact spacing, button geometry, and clear active states. Preserve all existing editor features, text, selection, and serialization.

### Replace Alignment dropdown with a Microsoft Word-style control group

**Do not merely widen or relabel the current Alignment dropdown. Replace it with a compact, directly interactive toolbar.**

- Render **four icon-only actions** in this order: **Align Left**, **Center**, **Align Right**, **Justify**.
- Put the four controls within a **small rectangular group with a subtle border and a compact/floating “Alignment” label**, visually similar to the Alignment control group in Microsoft Word's desktop ribbon. It should be concise and fit naturally into the editor toolbar on mobile and desktop.
- Use the application's existing icon library and control styles. On desktop, hovering over an icon must show a tooltip describing the action (e.g. **Align left**, **Center**, **Align right**, **Justify**). On mobile, provide proper accessible labels, without relying on hover.
- When the caret is inside a paragraph or selection, **visually highlight the alignment currently applied** to the relevant text, using the existing selected/toggled-button treatment.
- As the caret moves between differently aligned paragraphs, **update the highlighted icon immediately**. When a selection spans different alignments, represent the mixed state accurately rather than falsely selecting one alignment.
- Clicking any icon must **apply that alignment to the current paragraph or selected paragraphs immediately**, just as a document editor would. Preserve the current selection/focus through pointer interaction so the click does not apply to the wrong paragraph or lose the selection.
- **Justify must function end-to-end**, not merely appear as a decorative icon: update editing state, retained content representation, read-only rendering, and preview wherever alignment is supported. Reuse the existing editor commands and content model; extend them minimally if Justify is not already supported.
- Preserve existing default alignment semantics for older content. The removal of the **Default/Left/Center/Right** dropdown must **not change existing saved content**. Reflect effective alignment correctly and retain backward-compatible rendering.
- Ensure keyboard access, visible focus, `aria-label`/`aria-pressed` where appropriate, touch targets, no toolbar overflow, and consistent light/dark states. Test caret placement, range selection, changing alignment repeatedly, and saving/reopening edited content.

## 6. Functional and visual regression checks

Verify all of the following before completing:

- **Mobile and desktop**, light and dark themes: no search text overlap, clipped popovers, awkward option wrapping, toolbar overflow, or misaligned headings/sections.
- Filter dialog, delivery settings dialog, their title icons, controls, buttons, and close/dismiss behavior still function.
- Both existing Admin Communications navigation entry points continue working; removing the redundant in-page back button does not remove navigation.
- Type and Preset selection, saved custom presets, editor formatting, preview, draft save, and create/edit/publish flows all work as before.
- Alignment's four icons respond correctly to caret location, text selection, different paragraphs, undo/redo, saved drafts, edits, and previews; Justify is actually rendered.
- Existing communications, settings, data, delivery rules, analytics, search, security, and permissions are unchanged.
- No new heavy libraries, unnecessary bundle growth, loading delays, or noticeable re-rendering regressions.

## Delivery instructions

Implement only these **agreed refinements**. Do not broaden the scope, redesign the UI, or reimplement business logic. Summarize files changed, specific UX fixes applied, and checks performed. Clearly identify any issue that could not be fully verified.
