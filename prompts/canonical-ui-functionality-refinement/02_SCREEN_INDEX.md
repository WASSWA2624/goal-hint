# Screen index and visual references

Open the implementation prompt first. All PNGs in `screens/` are **numbered proposed UI reference screenshots**, rendered using the supplied mobile visual baseline. They are static mockups, not running Goal Hint code. Counts and names are examples; bookmakers A/B/C and DEMO codes are deliberately fictional. The app code remains the source of truth for exact component sizes, icon assets, logos, typography, routes, current data and theme tokens. For desktop, 29–30 show content regions only: the existing actual desktop chrome must be retained, because no desktop screenshot was supplied. Mobile screenshots omit browser/phone chrome.

| Screen | File | Purpose / canonical sources |
|---|---|---|
| 01 | 01_Tipsters_Management.png | Admin list; Users list + Tipsters Applications (R10–11, R22) |
| 02 | 02_Tipster_Status_Dropdown.png | All default; single-line options (R20) |
| 03 | 03_Tipster_Admin_Advanced_Filters.png | Users Advanced Filters pattern (R12) |
| 04 | 04_Individual_Tipster_Overview.png | User detail pattern/footer (R15) |
| 05 | 05_Tipster_Application_and_Payout_Verification.png | Application details + status actions (R10, R15) |
| 06 | 06_Manage_Tipster_Actions_Dialog.png | Account, publication, payout controls (R13–16, R26) |
| 07 | 07_Delete_or_Erase_Dialog.png | Scoped, confirmed destructive controls (R13–15) |
| 08 | 08_Tipster_Slips_Admin_Moderation.png | Existing moderation/list pattern (R11, R26) |
| 09 | 09_Tipster_Earnings_and_Payouts.png | Existing Payouts, policy and detail layout (R23–25) |
| 10 | 10_Tipster_Activity.png | Audit/detail pattern (R15–19) |
| 11 | 11_Goal_Hint_Slips_Empty_State.png | Equal card spacing, compact controls, empty state (R05) |
| 12 | 12_Goal_Hint_Slips_Populated.png | Retained slip card/picks (R02–04) |
| 13 | 13_Tipster_Slips_Collapsed_List.png | Shared summary/filter layout and collapsed cards (R01–09) |
| 14 | 14_Tipster_Slip_Expanded_Unlocked.png | Existing match template, allowed expansion (R02–04) |
| 15 | 15_Tipster_Slips_Purchase_States.png | Locked, in review, unlocked (R01, R06–09) |
| 16 | 16_Tipster_Slip_Owner_Actions.png | Owner CTA, no self-purchase |
| 17 | 17_Copy_Slip_Codes_Dialog.png | Existing dialog/clipboard patterns (R14) |
| 18 | 18_Sort_Slips_Dropdown.png | Wider, one-line options and date range (R01) |
| 19 | 19_Tipster_Slip_Filters_Primary.png | Tipster and slip filters, nested group pattern (R12) |
| 20 | 20_Tipster_Slip_Filters_Advanced.png | Other filter groups (R12) |
| 21 | 21_Bookmakers_Admin_List.png | Users list/search/controls reused (R11–13) |
| 22 | 22_Bookmaker_Add_Edit_Dialog.png | Existing Add User dialog conventions (R14) |
| 23 | 23_Bookmaker_Details.png | Existing detail/footer conventions (R15–19) |
| 24 | 24_Admin_Menu_Bookmakers.png | Added menu item in existing admin menu (R21) |
| 25 | 25_Tipster_Slip_Editor_Bookmaker_Section.png | Illustrative region within existing editor; actual editor not supplied |
| 26 | 26_Add_Bookmaker_Code_Dialog.png | Registry selection and slip code entry (R14) |
| 27 | 27_Manage_Bookmaker_Codes_After_Publication.png | Owner/admin post-publish code-only management |
| 28 | 28_Credit_Top_Up_Success_and_Ledger.png | Existing Users Credit tab after successful top-up (R18) |
| 29 | 29_Desktop_Tipster_Slips_Content_Region.png | Wide content region, same components |
| 30 | 30_Desktop_Goal_Hint_Slips_Content_Region.png | Wide content region, same components; existing band buttons |
| 31 | 31_Bookmaker_Registry_Search_Selector.png | Searchable admin-managed registry, names and logo placeholders (R11–12, R14) |
| 32 | 32_Tipsters_Bulk_Action_Menu.png | Context-sensitive bulk action menu based on Users (R13) |
| 33 | 33_Tipster_Slips_Load_More_End_Of_Batch.png | Scrolled near the bottom of a 20-item batch; existing Load More UI |

## Current-screen references

The `existing-references/` directory contains the supplied visual references, numbered R01–R26 with descriptive names. Private account/contact/financial details are masked where applicable; use the layout, not the personal details. R01–09 cover slips, R10–20 cover Tipsters/Users management layouts, and R21–26 cover admin menu, applications, payouts, settings and moderation. The original source screenshots are not implementation instructions; the prompt resolves changed behaviour. Retain app components rather than treating pixels as a new independent theme.

## Explicit decisions and remaining approval points

- Latest decision supersedes earlier expanded-by-default suggestion: all Tipster list cards start collapsed.
- All existing generation rules are to be verified and approved before changes. No codebase or production job was available for this package, so no root cause or published results are claimed.
- Owner/admin Manage Bookmaker Codes replaces purchase action based on the last discussion (owner must not purchase their own slip). Placement within existing editor is proposed; inspect actual editor before integrating.
- Rating formula, exact boundary rules, Tipster date semantics, shared filter data availability and published-slip deletion/retention policy require inspecting the real implementation. If missing, report and obtain approval rather than inventing rules.
- Static mockups use illustrative values; they do not prove data availability, live functionality, real code verification, or successful credit transactions.
