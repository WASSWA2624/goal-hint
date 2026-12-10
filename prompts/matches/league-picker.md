# Make leagues searchable on Matches

Visitors want to find fixtures from one or more leagues without opening Advanced Filters. Add a **League** dropdown to the Matches toolbar in place of the horizontal date chips and their paging arrows. Keep the standalone calendar, Advanced Filters and the match search field. Display the selected day or range on the calendar trigger and preserve the current date selection and navigation behavior, including the date fields in Advanced Filters. Limit this change to Matches so Slips and other shared-control callers retain their own date interfaces.

## Implementation

- Use the shared searchable multi-select and anchored controls with the common row and control height tokens. Let visitors type to find leagues and check several results. Keep checked choices when the search changes and show how many leagues are selected.
- Begin each opening with the applied selection. Checking and clearing choices edits a draft. **Apply** commits it in a single action, keeps the other applied filters and restarts pagination. **All leagues** clears the draft. Closing without applying retains the last applied selection.
- Use the league options for the selected date cohort and keep applied choices available to remove when they fall outside that cohort. Keep the control visible with a clear empty state on dates without fixtures.
- Share the applied league selection with Advanced Filters. Reuse `FeedQuery.leagues`, the `league` URL parameter and its existing limit and validation. This requires no data migration.

## Verification

- Use synthetic fixtures to check the ordinary Matches view, calendar date navigation, bookmarkable league URLs, and pagination. Verify that choosing several leagues across searches only changes the results after Apply. Check clearing, cancellation, date changes, dates without fixtures, and synchronization in both directions with Advanced Filters.
- Check keyboard operation, shared control sizing and layout at mobile and desktop widths in light and dark themes. Confirm Slips keeps its date strip and the dated Matches archive keeps the calendar and League picker.
- Update the app overview and affected implementation topics. Record hosted verification after the combined release is deployed to Development/staging.
