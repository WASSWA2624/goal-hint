# English routes and the public shell

Prompt [016](../dev-plan/016-locale-navigation.md) adds public navigation to the
[shared styling foundation](brand-styling.md). The shell reads no database or
provider and requires no visitor credentials, tokens or cookies.

## Routes and shared defaults

| Address | Contract |
| --- | --- |
| `/` | Permanent 308 redirect to `/en/slips`, independent of browser language. |
| `/en` | Permanent redirect to `/en/slips`, retaining the query. |
| `/en/matches` | Shared Matches feed, with status and date filters. |
| `/en/matches?when=today&status=live` | Today's live matches in the shared feed. |
| `/en/matches?date=YYYY-MM-DD&status=finished` | Completed matches for the selected day. |
| `/en/predictions/YYYY-MM-DD` | One named EAT reporting day; `tz` selects that same calendar date in a browsing zone. |
| `/en/predictions/YYYY-MM-DD?status=finished` | The same feed restricted to finished fixtures. |
| `/en/slips` | Default homepage and unified Goal Hint and Tipster publication feed. Goal Hint's 2–5 odds band is selected by default. |
| `/en/slips/{day}/{rank}` | A published slip by reporting date and rank. |
| `/en/builder` | Custom slip builder, starting with the standard Builder filters. |
| `/en/best-slips` | Permanent redirect to `/en/slips`. Dated rank links and filter queries carry over. |
| `/en/help` | App usage, forecast guidance and prediction results. |
| `/en/how-it-works` | Permanent redirect to `/en/help` for saved links. |
| `/en/privacy`, `/en/terms`, `/en/contact` | Interim information surfaces; replaced by 039–041. |
| `/en/matches/fixture-id/home-v-away` | Link convention reserved for 035. Unknown fixtures currently return 404; no invented match pages. |

`src/domain/navigation.ts` is the shared route contract. `builderHref` and
`bestSlipsHref` produce the locale-prefixed Builder and Slips destinations.
Both are app sections alongside Matches and Performance. Live and
Completed are Matches filters rather than separate navigation destinations.
`feedDefaults`, owned
by `src/domain/feed-query.ts` and re-exported by navigation, defines
Today as day offset **0**, status **all**, and Results as day offset **−1**,
status **finished**. `getFeedEntry` and `feedHref` retain existing dated archive
links. `deviceFeedEntryHref` sends legacy Live and Results entries to
`/en/matches`, with Today for live matches and the previous calendar date for
completed matches, in the selected browsing zone. `/en/results` is
intentionally not an independent application or route. The finished filter is a
language-neutral group for regulation, extra-time and penalty finals; actual
query mapping belongs to 028/032. It does not imply a settled prediction.

`parseFeedView` reuses strict calendar date validation and rejects unsupported
or repeated status values. Prompt 017 extends both pages with the validated
[feed query and client-state contract](client-state.md), including relative
dates, bounded ranges, search, league, status, market, sorting and pagination.
Prompt 032 connects the feed to the shared cached stored-data service; controls
belong to 033. Unknown and incompatible query parameters return 404.
Invalid dates, unknown routes and unknown fixtures return 404 with navigation.
`matchHref` validates path segments but establishes no fixture existence or
canonical slug; 035 owns identity lookup and changed-slug redirects.

The request-scoped `getShellInstant` uses `connection()` and React `cache` to read
one current instant after a request arrives. `getShellDate` and feed reads use
that same instant. Shared calendar functions resolve
that instant to `Africa/Kampala` when no browsing zone is supplied; a build cannot
freeze the Today link. A shared `tz` resolves the browsing date from the same
instant. The common browser clock updates navigation at local midnight and on
focus, visibility or device-zone changes. An unzoned relative feed entry replaces
its URL with the device zone and loads the corresponding full local-day window;
explicit historical dates and applied zones remain stable. Open-tab feed rollover
uses the applied zone's midnight. Forecast runs and schedules retain EAT. Links
disable speculative prefetch while date-dependent navigation is interim.

## Locale and message organization

`src/i18n/locales.ts` derives supported locales from `publicPolicy`: **en only**.
Unknown locale values fall back to English for message and link helpers. The
small Next.js proxy redirects locale-like prefixes such as `/fr`, `/sw` and
`/en-US` to `/en`, preserving the remaining path and query. It excludes API,
framework and asset paths. The locale layout rejects unsupported values that
reach rendering. There is no language selector or empty translated page.

The root document uses `lang="en"` from the same public policy, which is correct
for every published route and fallback. Before adding another complete locale,
move document-language selection into an appropriate locale root layout and
implement its metadata/canonical relationships under 042.

`src/i18n/messages/en.ts` owns stable, flat, namespaced interface keys.
`createMessages` exposes `text`, `plural`, `number` and `reportingDate`.
Without translations it returns one frozen helper per locale, and option-specific
number formatters are cached, so per-card and per-row calls stay cheap.
Information-page prose (`messages/help.ts`, `privacy.ts`, `terms.ts`,
`contact.ts`) is not part of `en`, which every Client Component bundles. Server
Components read it through the `server-only` `createContentMessages` in
`src/i18n/content-messages.ts`, typed by `ContentTextKey`. Page metadata titles
and descriptions stay in `en` because shared metadata reads them.
Translations can fall back per key; plural messages require `other`, select
forms through `Intl.PluralRules` and format counts through `Intl.NumberFormat`.
`feed.matchCount` is prepared but is not displayed without real feed data.
Date labels use `Intl.DateTimeFormat` with explicit EAT and Gregorian calendar,
reusing `getReportingDayBounds`. Domain market/status values and fixture/team
identities remain independent of display strings.

## Rendering and interim surfaces

`src/app/_components/public-shell.tsx` composes the server-rendered header,
home link, unified Matches link, single main landmark and information footer.
Pages supply the current location before hydration. `aria-current`, text
underlines and brand styling make it visible without relying on color alone.
The native fragment skip link moves keyboard focus to the main landmark.

Mobile bottom navigation uses 48px targets, 20px icons and 11px labels, retaining
the active indicator and safe-area inset. The shell exports its mobile tab height
through a CSS custom property so dashboard clearance, footer spacing and More
menu placement stay aligned with the bar. Desktop navigation is unchanged.

Client styling stays in `src/components/navigation/shell-styles.tsx` and the
existing `ui/` primitives. One root style provider/registry, named first-party
logo, light tokens, the shared subtle 2px corner radius and logical spacing are reused.
The earlier development primitive demo is no longer mounted on public pages;
the isolated `test:styling` fixture remains available.

Both desktop and phone navigation derive their primary links and overflow from
one serializable destination list. Initial HTML shows Best Slips, Matches and
Slip builder directly, with Performance, Help, Privacy, Terms and Contact in native More.
All match status filters, including old Live and Results links, select Matches
as the current navigation destination. Historical archive URLs continue to
render that same shared feed.
After hydration, each bar measures its available width and the actual label,
icon and control sizes to show as many ordered destinations as fit. Desktop
shows at most five primary destinations and reserves room for More. Either bar
can move every destination into More when enlarged text leaves too little room
for a primary link. Resizing and completed font loads update the fit. Every
overflow item pairs its label with an appropriate decorative stroke icon, and
More uses three vertical dots on both layouts.

The desktop header keeps these links on one row, preserves search on pages that
use the shell search and keeps the theme control at the far right. The phone bar
gives each rendered primary link and More an equal-width column. Hidden inert
measurement spans reuse the link styles without creating extra interactive links.
Its More popup uses `theme.border.radius`, opens upward, stays within the viewport and scrolls
when necessary. Native
`details`/`summary` toggling keeps those links usable without JavaScript; Escape,
outside-click dismissal and focus restoration enhance the hydrated menu.
Overflow destinations mark both their menu link and the visible More trigger as
current, so a collapsed menu still identifies the active section. App pages
continue to own their branded phone header.

At enlarged text sizes, shared phone header rows and account actions wrap within
the available width while preserving the text, branding and controls. The
match-detail Back/Home actions use the same wrapping row. Normal-size headers
remain on one row wherever their contents fit. This reflow changes navigation
only; slip headers and match rows retain their selected layouts.

All current locale pages inherit `noindex, follow`. The [032 feed](match-feed-page.md)
renders stored fixtures, predictions, coverage and run progress, with truthful
read-failure states. Help provides app instructions and forecast guidance. Policy
pages retain their publication status. Prompt 042 owns final indexing policy.

## Verification

```text
npm run test:navigation
npm run build
npm run start -- --port 3106
```

With the production server running in another terminal:

```text
npm run test:navigation:html
```

The HTML check covers anonymous access, server-rendered styles and current
location, all shell links, noindex, root/fallback redirects and invalid-route
404s. Browser checks should use a fresh profile, a non-EAT timezone and a
non-English browser language. Exercise links and Back, Tab/Shift+Tab, skip-link
activation, JavaScript disabled, 320px width, doubled base text, 200% layout
zoom and expanded labels. Store visual evidence under ignored
`output/playwright/`.

Framework behavior was checked against installed Next.js 16.4 documentation
and the official [internationalization guide](https://nextjs.org/docs/app/guides/internationalization),
[proxy reference](https://nextjs.org/docs/app/api-reference/file-conventions/proxy)
and [redirect reference](https://nextjs.org/docs/app/api-reference/functions/redirect).
