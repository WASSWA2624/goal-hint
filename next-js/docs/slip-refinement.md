# Slips and bookmaker interface checks

The initial review used the paired private references and local Chrome with synthetic data. The work overlaps the existing contextual risk, country pricing and slip access paths. It does not change entitlements, Matches, publication times, AI activation or the enabled odds bands. See the [release history](../../implementation-docs/deployment-and-version-control.md) for hosted evidence.

| Screen | Initial state | Implemented behavior |
| --- | --- | --- |
| 01, 02, 03, 06 | Partial. Shared cards, locking and ownership worked. The desktop action order, badge height and copy-only row varied. | The shared compact card sizes the status and actions together. Share sits beside the final toggle or at the right edge when locked. Copy Booking Codes fills the mobile row for copy-only access. The login and management gates stay in place. Copy Slip and booking-code actions keep their outline at desktop and mobile widths. Tipster IDs remain fully visible while long nicknames alone use ellipsis truncation. |
| 04, 07 | Partial. Add scrolled with the list and row actions consumed text width. | CriteriaDialog keeps Add below the header. Copy, Edit and Remove use the existing icons, accessible names and tooltips. Copy retains the exact code. Cancel and Done retain their prior effects. |
| 05, 08 | Missing configurable ordering. The previous selection used a brand preference. | The eligible country default moves first once in the complete API list. Local search and manual selection retain relative order and the dialog's existing reopen behavior. The current choice determines the AI Editor payload. |
| 09 | Working reference. | Users is unchanged. Its checkbox, scrolling pattern and responsive workspace are reused. |
| 10, 11 | Partial. Separate pages replaced records. | The shared list appends results and retains server totals, stable ID ordering, existing selections and detail navigation. ShowMore handles end detection and retry. A short list fills available space. Aborted requests cannot replace newer filters. Tipsters show identity, approval, date and payout status. Bookmakers show logo, territory and text status. |
| 12, 13 | Partial. The label and action scope were hard to read. | The detail pane groups identity, API support, usage and country settings. The flag and scoped action follow the country selector. Edit and removal stay in the existing footer. |
| 14, 15 | Partial. Server protection worked. Field widths, preview and consequences needed attention. | Full-width shared controls, local logo preview, independent Active and removal inputs, and a danger action. The dialog and locked server transaction share the rule retaining mapped or linked records. |
| 16 | Partial. The existing first-kickoff interval was based on the civil date. | The combined feed derives Today from Matches' Kampala window. A resume check and scheduled refresh switch both sources and summaries at 03:00. Explicit intervals stay fixed. |

## Verification

Use the repository rendering fixture helper with `slip-refinement` and run `node scripts/verify-slip-refinement.mjs <loopback-origin> after` with Playwright available. The script accepts only the local test server. Captures are written to `output/playwright/slip-refinement`. Test role switches are fixture controls. Account details, private images, actual bookings and production writes are excluded.

- Chrome checked 13 view states at widths 320, 390, 768, 1024 and 1440 in light and dark. Tests cover shared heights, overflow, signed-out and signed-in roles, clipboard success and failure, default ordering, search, manual selection and reopen, an overlapping page, delayed search, transient failure, country scope, edit cancellation, preview, removal, unchanged logo, save failure and both removal paths. Form submissions use synthetic API responses.
- Chrome also checked Enter to expand, collapse, Escape to dismiss and booking dialogs with 125% root text in a 380-pixel-high viewport at 320 and 1440 pixels in both themes.
- The feed check uses a Los Angeles device clock at Kampala midnight, just before 03:00 and on resume at 03:00. Domain tests check adjacent instants and exact endpoints. Registry tests exercise a disposable transaction double for each server retention condition. No live records are deleted.
- These checks do not simulate an actual mobile operating system keyboard, every translated string, or paid AI calls. The browser fixture isolates components from the full hosted admin session.
