# GoalHint — Mobile Tutorial Video Prompts

Create short, practical tutorials using the current GoalHint app. Mobile only. These are production instructions for a coding agent with access to the project and a browser, not finished video scripts or a claim that the app has been inspected.

## How to use

Paste the **shared brief** together with any individual prompt below. To produce the complete core series, paste the shared brief and prompts 1–5. The registration and subscription prompts at the end are optional additions addressing the onboarding and payment difficulties discussed.

### Suggested lengths

These are editing targets, not mandatory minimums or hard limits. Make each video as short as possible while keeping every essential step understandable.

| Core video | Target length |
| --- | --- |
| 1. Reset your password | 45–75 seconds |
| 2. Copy match details and find a fixture | 60–90 seconds |
| 3. Find slips by odds range | 45–60 seconds |
| 4. Search matches and use filters | 60–120 seconds |
| 5. Build a custom slip | 90–120 seconds |

## Shared brief — apply to every video

You are working in the existing GoalHint project. Produce a finished, beginner-friendly tutorial video for the selected topic using the app's actual, current mobile interface.

### Inspect before scripting

- Read the relevant routes, components, handlers, authentication requirements and user-facing messages. Run the app and complete the selected flow at a phone-sized viewport before writing the narration.
- Treat the running app and its implementation as the source of truth. Use the actual labels and navigation. Do not invent buttons, routes, filters, supported markets, payment methods, prices or success messages.
- If the supplied topic description differs from the current implementation, record the real behavior and briefly document the difference. If a required feature is missing or broken, report that specific blocker instead of fabricating a working demonstration.
- Keep the existing app's design and behavior unchanged. Keep capture scripts and video assets separate from production features. Use demo accounts and non-sensitive sample data; do not expose passwords, verification codes, payment PINs or customer information.

### Record and explain

- Make only the mobile version. Capture the actual responsive app in portrait, including relevant mobile menus, sheets, scrolling and on-screen controls. Do not substitute desktop footage or generated screenshots.
- Start directly with the task and its first useful screen. Avoid a long logo animation or introduction.
- Use a clearly visible tap indicator or pointer. Highlight the exact button or field just before the action, then leave the resulting screen visible long enough to understand. Keep overlays away from labels and values.
- Demonstrate one action at a time. Use gentle zoom only when needed to make a small control readable. Keep enough surrounding interface visible for viewers to locate it themselves.
- Add calm, concise English narration and readable captions. Explain what to tap and what the user should see next. Use the app's terminology, with simple explanations where needed.
- Remove dead time and repeated actions. If delivery or processing takes time, show a brief, truthful transition such as “After the message arrives.” Do not imply that an edited-out wait happens instantly.
- Demonstrate one complete successful example. Include only the most relevant recovery tip. End on the verified result, with a short recap if useful.
- Do not rush to meet the target length. If a topic contains several substantial tasks, produce a short main tutorial and clearly named follow-up clips. Keep essential steps in the main flow.

### Deliver and verify

- Produce the video itself using the available recording and editing tools; do not stop at a proposed storyboard when rendering is possible.
- Export a portrait MP4 with clear audio, preferably 1080 × 1920, H.264 video and AAC audio. Preserve the app's proportions and readable text; do not stretch the screen or crop important controls.
- Deliver the MP4, a matching SRT caption file, the final narration text, and any reusable capture/editing scripts. Keep all timestamps aligned with the exported video.
- Watch the complete export at phone size. Check that taps match narration, captions do not cover controls, every essential step is present, private data is hidden, and the final result actually occurred. Report the final runtime and any remaining limitation.
- If the environment cannot capture, narrate or render a required portion, state exactly what is unavailable and provide the completed assets plus the specific remaining step. Never describe a script, slideshow or unfinished export as a completed screen-recorded video.

---

## Prompt 1 — Reset your password

Apply the shared brief. Create a **45–75 second mobile tutorial** showing how an existing GoalHint user requests a password reset and successfully signs in afterward.

Inspect the current reset flow, then record its actual steps: open the login screen, locate the reset option, enter the registered identifier, choose a delivery channel only if the current UI offers that choice, request the reset message, use the delivered link or code, enter and confirm the new password as required, submit, and sign in successfully.

Use a controlled demo account. Hide credentials, codes and reset tokens, including tokens in URLs. If the message opens outside GoalHint, use a genuine, safely redacted capture or clearly explain the handoff; do not invent a message screen. Show that message delivery may involve a wait. Mention a resend option or recovery tip only if verified in the current app; do not assume an expiry period or daily message limit from earlier requirements.

Finish with the successful login visible. Suggested filename: `01-reset-password-mobile.mp4`.

## Prompt 2 — Copy match details and find a fixture

Apply the shared brief. Create a **60–90 second mobile tutorial** explaining the three copy controls on a GoalHint match card and demonstrating how to find the same fixture in a betting app or mobile betting website.

Inspect the actual clipboard handler for each control. Verify exactly what the full-match control copies: teams, league, country, and kickoff time only if it is really included. Do not assume the kickoff time is copied.

Show these actions clearly:

1. Open an accessible match card from the matches page or a slip, using the actual current navigation. Explain briefly where the same controls are available.
2. Tap the full-match copy control and paste the result into a search field or neutral text area so viewers can see its contents and understand its use for researching the fixture.
3. Tap the home-team copy control. Switch to an accessible betting app or mobile betting website, paste the team name into its search, and locate the corresponding fixture.
4. Return to GoalHint and demonstrate the away-team copy control as an alternative. Show the copied away-team name being pasted into search as well.
5. Check the opponent and match date or kickoff time before identifying the result as the same fixture. Explain briefly that team spellings may differ between services.

Make clear that copying a team name helps users search; it does not automatically import a GoalHint slip or its selections. If showing a selection, identify the matching market and outcome without claiming odds will be identical. Stop before placing a bet.

Use an actual accessible external interface. If external search cannot be captured, report that missing portion rather than fabricate it. Suggested filename: `02-copy-and-find-matches-mobile.mp4`.

## Prompt 3 — Find slips by odds range

Apply the shared brief. Create a **45–60 second mobile tutorial** showing how to find generated GoalHint slips in these odds ranges: **5–10, 10–20, 20–50 and 50–100**.

Inspect the current slips page, shortcuts, filter controls and access requirements. Record opening the page through the mobile navigation, locating the odds-range shortcuts, switching through all four ranges, and opening an available slip to see its contents. Confirm the currently selected range visibly after each change.

Demonstrate where the slips-page filters open and how to apply and clear a relevant filter if those controls exist. Explain any displayed match count or total odds briefly, using the app's actual labels. Do not describe a displayed probability as a guarantee.

Verify whether 5–10 is still the default; state it only if confirmed. If a range has no slips, show the genuine empty state and explain the current behavior. Do not invent fixtures to fill it. Demonstrate subscriber access with a demo subscription if required, and describe a lock only as it actually behaves.

End with an available slip in the selected range. Suggested filename: `03-find-slips-by-odds-mobile.mp4`.

## Prompt 4 — Search matches and use filters

Apply the shared brief. Create a **60–120 second mobile tutorial** showing a beginner how to find a specific match and narrow the matches list with the current filters.

First identify every filter group actually implemented and how mobile users open, apply and clear it. Do not assume that country, league, date, odds, market or probability filters exist; show only verified controls.

Record one practical example from start to finish: open the matches page, search for a team or fixture that appears in the demo data, open the filters, apply a useful combination, inspect the result, remove one filter, and reset the remaining filters and search. Make active selections and the change in results visible.

Briefly explain each available filter group in plain language, using an on-screen list where appropriate. If covering every group would make the main video crowded, create clearly named **30–60 second follow-up clips** for the remaining groups. Preserve complete coverage without speeding up the demonstration.

Include one useful recovery tip for an empty result, such as clearing an active filter or changing the date, only when that behavior is verified. Demonstrate misspelling tolerance or partial-name search only if the current search actually supports it.

Suggested main filename: `04-search-and-filter-matches-mobile.mp4`.

## Prompt 5 — Build a custom slip

Apply the shared brief. Create a **90–120 second mobile tutorial** showing how to build a custom GoalHint slip using different supported markets.

Inspect the builder's current workflow, selection rules, odds display and available completion actions. Use that actual workflow even if it differs from the outline below.

Record opening the builder, finding or selecting the relevant fixtures, choosing **at least two different supported markets across the example**, creating or adding the selections as the interface allows, reviewing the resulting matches and outcomes, and changing or removing one selection. Show any displayed total-odds update only if the app provides it.

Finish by demonstrating the implemented action for generating, saving, viewing or copying the completed slip. Use the actual button name; do not imply that an unavailable save, share or bookmaker-import feature exists. If the builder works by setting criteria and generating a slip rather than manually adding matches, demonstrate that real process instead.

Briefly explain the chosen market names so a beginner can understand the selections. Keep the example small enough to follow without promising a winning result. Show the final slip clearly, and distinguish creating a GoalHint slip from submitting a bet with a bookmaker.

Suggested filename: `05-build-custom-slip-mobile.mp4`.

---

## Optional prompt A — Register and verify an account

Use this additional prompt if a registration tutorial is wanted. Apply the shared brief and target **45–75 seconds**.

Inspect and record GoalHint's actual mobile registration flow: locate registration, fill required fields with demo details, submit, complete the currently implemented verification method, and arrive at the successful account screen. Show channel choices only if they currently exist. Clearly explain any handoff to SMS, WhatsApp or email without exposing a verification code. Do not invent verification screens or reuse unverified historical expiry and resend rules.

End with the verified account or actual successful registration state visible. Suggested filename: `06-register-account-mobile.mp4`.

## Optional prompt B — Subscribe and confirm access

Use this additional prompt if a subscription tutorial is wanted. Apply the shared brief and target **60–90 seconds**.

Inspect the current plans, displayed prices, currencies, payment choices and subscription-activation behavior. Record opening the subscription page, selecting an available plan, choosing a supported payment method, completing the genuine demo or sandbox checkout, and returning to verify active access in GoalHint.

Use the payment provider and flow actually implemented. Show a mobile-money approval handoff only if that method is supported. Never display a PIN or imply that GoalHint itself collects it. Hide personal payment details. Do not make a real charge for a tutorial, and label sandbox or simulated payment steps clearly.

Show the server-confirmed successful subscription state when available. Do not treat a browser redirect or an unverified payment screen as proof that access is active. Briefly show where to check a pending payment if the app supports it. If manual payment instructions are also implemented, place them in a separate short follow-up rather than mix two checkout paths into one example.

Suggested filename: `07-subscribe-and-confirm-access-mobile.mp4`.
