# SEO and crawlable discovery

Prompt 042 implements local metadata, canonical discovery and indexing controls.
The owner authorized production publication and deployment on 15 October 2026.
See [the production release record](reports/seo-production-2026-10-15.md). Search
Console submission remains a separate owner-account action.

The [23 October audit](reports/seo-audit-2026-10-23.md) records a current hosting
suspension affecting public pages, APIs, robots and sitemaps. Earlier successful
deployment checks are historical evidence; production availability and indexing
must be verified again after hosting is restored.

The [23 October follow-up](reports/seo-followup-2026-10-23.md) retains available
stored analysis and section content in collapsed mobile accordions and strengthens
production HTML/sitemap verification, with fresh availability evidence and
Search Console recovery steps.

The [26 October audit](reports/seo-audit-2026-10-26.md) restores crawlable links
from every feed card to its match page, answers 5xx instead of `200 + noindex`
when an indexable page's stored read fails, bounds the date-archive calendar,
links match pages to their day archive and related results, and removes the
phone library from public pages. The site was still suspended by the host.

On 13 November 2026 production served the fixture feed, robots and sitemap index.
The live Matches and dated archive pages both declared a parameterized dated
canonical. The current source aligns those canonicals with the stable Matches
entry and the clean dated URLs already advertised in the sitemaps.

## Canonical pages and metadata

`publicPolicy.origin` fixes the metadata base and canonical origin to
`https://goalhint.com`. Request hosts and preview URLs never supply it. Root
navigation and `/en` redirect permanently to `/en/matches`. The application configuration also
redirects `www.goalhint.com` to the canonical HTTPS origin, preserving path and
query. Actual DNS, certificates and hosting rules still belong to deployment.

Known campaign/click attribution parameters (UTM and Google, Meta and Microsoft
click IDs, plus share/click identifiers such as `igshid`, `ttclid`, `twclid`,
`li_fat_id`, `mc_cid`, `yclid`, `_gl` and `srsltid`, which are stripped without
an attribution fragment) redirect permanently to the same clean page URL.
Case-only variants of the published locale (`/EN/...`) move permanently (308);
unpublished languages keep their temporary 307 fallback. Shared/search links
therefore reach the feed or match instead of failing strict query validation.
Filters, pagination, revision history and repeated functional parameters are
preserved; unknown application parameters still receive the existing validation.
This normalization stores no attribution and adds no analytics. The API remains
outside the page proxy and retains its strict input contract.

Shared `pageMetadata` supplies complete page-specific Open Graph and Twitter
fields because Next metadata objects merge shallowly; `og:locale` is `en_US` and
the Twitter image carries the same alt text. `/en/slips` uses
`Slips — Daily football prediction slips | Goal Hint` as its browser, Open Graph
and Twitter title. While no slips are available it also server-renders plain
links to yesterday's, today's and tomorrow's dated archives, Help and Results &
performance. `/en/matches` is the default match feed, titled
`Goal Hint | Daily Football Predictions`. Archive titles include the EAT day and
pagination number; match titles include the teams, known kickoff's EAT date and
Goal Hint suffix, and say "prediction" only when the page is indexable (a
published forecast). Descriptions add the competition and describe the anonymous
view: predictions are for users with access. Dates distinguish repeat fixtures between the same clubs without
inventing a kickoff when none is stored. The 404 page has its own title and
social tags, with no canonical. Existing
named first-party favicon, touch icon and 1200 × 630 social PNG assets are reused.

`createFeedRoute` shares its stored read and request-owned reporting clock between
metadata and meaningful initial HTML. The Today feed and its pages use
`/en/matches` and `/en/matches?page=2`, retaining their standard viewer settings.
Dated archives use `/en/predictions/YYYY-MM-DD` with only a page parameter when
needed. The explicit rolling 30-day collection keeps its own query identity.
Ordinary numbered links use these canonical URLs. API pagination pins the date
range to prevent mixed cohorts across midnight. Other unfiltered single-day
aliases use the corresponding dated collection. Legacy `/en` feed bookmarks
redirect permanently to `/en/matches` with their query parameters preserved.

Every feed and archive card links its canonical match page for every viewer;
locked panels on the match page offer sign-up. Only an unfinished fixture with a
published forecast in an eligible family renders locked; a fixture without one
shows the no-prediction reason users see. Match pages link their EAT-day
archive from the banner date (the BreadcrumbList's middle level), and Team Form,
Head to Head and last-result rows are links to those matches that still open the
in-page panel on a plain click.
Match metadata shares the fixture read with its page; only page rendering reads
optional section insights, in parallel with that fixture read. An insights retry
or slow insights query cannot hold up the canonical/title metadata.

Search, league/status/market/probability-order filters, nondefault page sizes and
explicit multiday collections receive `noindex, follow`. Their normalized canonical retains
the actual query rather than claiming to be an equivalent unfiltered page.
Empty, failed or out-of-range dated archives are not made indexable. The default
match-feed page `/en/matches` stays indexable once its stored read succeeds, even
on a quiet or uncovered day. When the stored read of an indexable feed, archive or
canonical match page fails under the production release policy, a document
request answers HTTP 500 before streaming (`PublicReadUnavailableError`, with the
`matches/` and `predictions/` error boundaries offering a retry), so crawlers keep
the indexed URL and retry instead of dropping it on a `noindex`. Client
navigations (`Sec-Fetch-Dest: empty`), filtered/search pages, revision variants,
rate-limited reads and non-indexing environments keep the in-page retry state with
noindex.

A single day without stored fixtures more than 31 days from today is not a page:
document requests answer 404 (strip and calendar taps keep the in-feed empty
state). Days with stored fixtures stay pages at any age. Strip links to days more
than 31 days ahead are `rel="nofollow"`, and the strip stops at the calendar's ends,
so the generated calendar cannot be walked endlessly.

`/en/performance` stays noindex and outside the sitemap until the owner decides
OP-17 (public performance claims): it shows win/loss counts, losing streaks and
illustrative returns. `/en/builder` stays noindex because anonymous visitors see
only the builder. The Best Slips
page `/en/slips` has independent metadata and remains indexable under the production
release policy even when no slips are available.
Match pages are indexable only when the displayed revision publishes at least
one market (`matchPageIndexable`). Fixtures without a published forecast remain
valid 200 pages with noindex, since every section would read "Not available".
Descriptions use fixture facts and access wording; metadata never quotes picks or probabilities. Information
page query variants also receive noindex. Revision/history variants canonicalize
to the fixture's main detail page and receive noindex. `robots.txt` allows these
HTML URLs to be read; `/api/`, `/admin` and `/analytics` are disallowed. Private Account/Get access pages are noindex/no-store and excluded from sitemaps.

Fixture IDs remain the identity authority. Existing permanent redirects update
stale slugs, retaining revision parameters and the revision-history target. Known
fixtures with unavailable forecasts remain valid (noindex) pages; unknown fixture IDs and
invalid dates return actual 404 responses. Ordinary archive, previous/next page
and detail anchors work without JavaScript. English `lang` and locale fallback
remain in place, without a language selector or untranslated alternate URLs.
Only real language tags (checked with `Intl.DisplayNames`) fall back to `/en`;
short non-language paths such as `/faq` or `/app` return 404 instead of a soft
redirect to the home page. With one published language no hreflang is emitted.

## Stored sitemap discovery

Native dynamic Next metadata routes expose `/sitemap.xml`, match shards at
`/matches/sitemap/N.xml`, archive shards at `/archive/sitemap/N.xml`, and
`/robots.txt`. Root-level rewrites also expose those shards at
`/sitemap-matches-N.xml` and `/sitemap-archive-N.xml`. Next.js does not index
`generateSitemaps` shards, so `/sitemap-index.xml` (a route handler) lists
`/sitemap.xml` and every populated root-level shard; robots names only that index,
so Search Console needs one submission and robots.txt no longer reads the
database. The advertised files live at the site root so their directory scope
covers the canonical `/en/...` pages even before a Search Console submission.
[Google's sitemap location guidance](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap#sitemap-best-practices)
and the [Sitemaps protocol](https://www.sitemaps.org/protocol.html#location)
describe that directory restriction. Existing nested endpoints remain available.
No fixed recent-day window is introduced.

`createDiscoveryReader` uses the same public fixture predicate as the feed:
configured API-Football competitions plus retained closed/void historical
forecasts. It never fetches a provider or generates predictions. Repeatable-read
queries produce counts and ordered shards of at most 2,000 URLs. Invented shard
IDs are rejected before a large OFFSET scans the cohort; malformed IDs and absent
nonzero shards return 404. SQL failures propagate rather than fabricating an
empty successful public inventory.

Match URLs use stored team identity and fixture IDs. Their last-modified value is
the latest fixture creation, material fixture audit or public prediction-change
event. Retrieval-only sync timestamps and the current request clock are excluded.
Date archives require an actual stored kickoff/EAT day. They advertise page one;
ordinary links expose subsequent pages, each with its own canonical. Search,
filters, revisions, guessed empty dates and unknown fixtures and fixtures
without a published forecast never enter the XML.
Static pages and date archives omit lastmod because no reliable consolidated
content-change stamp exists. No daily fabricated timestamp substitutes for it.

## Indexing and release gates

`GOAL_HINT_DEPLOYMENT_ENVIRONMENT` classifies a request as development, staging or
production. Missing, misspelled and unknown classifications disable indexing.
`NODE_ENV=production` alone cannot distinguish staging from production and cannot
enable indexing. Classification is read at request time; dynamic metadata routes
and locale metadata prevent a staging build's decision from freezing into the
production artifact. The runtime environment contract recognizes the new field
without granting provider/publication capabilities.

The source-owned `discoveryReleaseApproval` records the owner's explicit
15 October 2026 production instruction and links its evidence record. Production
classification/runtime and the published contact remain necessary. Privacy and
terms retain `releaseReady: false` and their individual noindex controls while
their outstanding operational disclosures are reviewed. Their draft status no
longer silently blocks all football pages. No environment string alone enables
indexing, and staging retains its noindex headers and empty discovery XML.

OP-25/27/28, source/public redistribution rights, forecast qualification and prior
operational release decisions remain unresolved. Prompts 048–049 must review
actual evidence and deliberately integrate the verified release/publication facts
before indexing or deployment. This feature adds no switch that silently bypasses
those decisions. Noindex is a crawl directive, not access control or a deployment
lock.

### Owner details needed to finalize publication

The current defaults are English, `https://goalhint.com`, anonymous browsing with paid access off,
no betting or stakes, disabled advertising and consent-gated first-party analytics, and provisional
forecast labels. Browser preferences/navigation storage and direct third-party
team-logo requests already exist. Hosting logs and recipients still need actual
deployment facts. The recorded local provisional forecast approval does not
authorize hosted release or public indexing.

Complete the following with facts or mark an item unknown; do not supply passwords
or API keys. These answers are enough to prepare final wording for review; existing
lawyer-written policies are not a prerequisite. Applicable legal requirements can
then be checked against the actual operator, audience and processing arrangements.

- **Operator/audience:** Wilson Wasswa confirmed
  on 12 October 2026 that he operates Goal Hint from Uganda for English-speaking
  football fans worldwide aged 18 or older and handles support, corrections and
  privacy requests. The public domain is `goalhint.com`.
- **Contact/process:** Publish `wasswawilon0002@gmail.com` exactly as supplied.
  Wilson Wasswa handles questions, privacy requests and corrections. The existing
  report guidance asks for the match URL, issue and supporting public evidence;
  no response deadline is promised. The mailto link adds no mail-sending backend.
- **Privacy/operations:** The database will run on the public Namecheap hosting
  server. The owner explicitly reports its country and actual log/backup
  retention as unknown. The earlier answer "daily" is not treated as a retention
  period. Confirm processing location, collected logs, access/recipients,
  retention/deletion and backup settings before completing the notice. Visitor
  analytics, advertising and affiliate promotions stay disabled for launch by
  the owner's explicit choice. Voluntary contact emails use Gmail (Google);
  the owner adopted correspondence retention starting 1 November 2026: six months
  after resolution for routine support/corrections, twelve months after closure
  for minimal privacy-request records, prompt deletion of unnecessary identity
  documents, and documented dispute/legal exceptions reviewed every ninety days.
  This records the policy; Gmail automation or mailbox deletion was not configured.
  The [privacy review](privacy-page.md#namecheap-account-verification-12-october-2026)
  now contains the Namecheap account checklist, official plan-specific findings,
  a prepared support enquiry and the adopted email retention policy. These do not
  establish actual hosting settings or change the publication gates.
- **Terms/rights:** The owner confirmed permission for public API-Football data
  and logo display; this records the owner's statement, not independent contract
  verification. [API-Football's terms](https://www.api-football.com/terms) place
  responsibility for necessary publication/visual-asset permissions on the user.
  The owner permits reuse of Goal Hint's original material except unfinished-fixture premium material (OP-37); this
  does not relicense provider data, logos or other third-party material.
- **Publication/release:** Planned launch/effective date: **1 November 2026**.
  This is a future target, not a claim that incomplete notices are effective.
  Confirm final hosting/privacy facts and the actual production deployment's
  domain/DNS/HTTPS and readiness before recording verified indexing approval.

Once those facts are verified, update the public privacy/terms/contact wording,
effective dates and real contact destination together with their publication
records. Then record the applicable release evidence and verify production HTML,
robots and sitemaps before enabling discovery. Flipping readiness booleans alone
would leave the visible prelaunch notices and unresolved operational facts intact.

The plain home page carries a `@graph` of `Organization` (name, canonical URL,
512 px square logo) and the `WebSite` it publishes. Unfiltered dated archives and
canonical match pages carry a `BreadcrumbList` (home → EAT-day collection →
match) built from canonical URLs and visible names. JSON-LD escapes `<` before
embedding. `SportsEvent` is deliberately omitted: no venue is stored on the
metadata path and Google's event validation requires `location`, so it would
only add Search Console errors. No rating, search action or ranking is invented.

## Verification and evidence

- `npm run test:seo` covers environment/approval boundaries, canonical variants,
  social metadata, unavailable states, bounded sitemap controllers and genuine
  MySQL discovery. Set `MYSQL_TEST_SERVER_BINARY` to a genuine MySQL server binary;
  the helper owns an isolated loopback instance and never uses an installed
  service. Missing MySQL does not count as passing integration acceptance.
- `npm run test:seo:rendering` prepares stored SQL projections, builds an isolated
  app using the actual production route factories and native metadata routes,
  then checks staging and synthetic approved production against the same build.
  Synthetic release evidence exists solely inside `.tmp` acceptance code. It is
  not production approval, live provider data or a production configuration path.
- The 12 October 2026 SEO review passed **22 targeted unit checks**, a fresh
  genuine MySQL discovery capture, and **28 staging / 64 synthetic production
  HTTP/HTML checks**. All 35 stored match destinations render even when optional
  insights throw synchronously; campaign redirects preserve pagination/history.
  Unit coverage also verifies distinct rematch metadata across the EAT midnight
  boundary. The fixture's production build, TypeScript and focused lint passed.
- Final optimization verification passed the full application test suite,
  lint, production build and **32 browser checks**: server-rendered pagination,
  unique direct-load canonical metadata, all four prediction markets, no
  horizontal overflow at 320/390/1280 pixels, lazy section loading, cache reuse,
  and live detail refresh without browser errors. Remote resources were blocked;
  interaction endpoints used captured fixture data. Captures and the browser
  harness are in ignored `output/playwright/seo-*`; fresh SQL evidence is in
  `.tmp/seo-capture-optimization`, and final rendering evidence is in
  `.tmp/seo-4f88f593`. See `live-client-refresh.md` for measured bundle changes.
- JavaScript browser review found the open [Next.js initial metadata hydration
  race](https://github.com/vercel/next.js/issues/97472#issuecomment-5653284177)
  on the installed Next 16.4.0: immediate client navigation after the initial load
  can retain the previous route's title, description, canonical and Open Graph
  URL. Direct HTTP renders contain one correct metadata set; navigation after
  initial hydration also contains one correct set for Chrome and Bingbot user
  agents. The issue persisted with blocking bot metadata; no stable framework
  patch was available at review time.
- `MetadataRecovery` now handles the observed race while retaining the native
  Metadata API. After public-page client navigation only, it checks singleton title,
  description, canonical and Open Graph URL tags and observes later head
  insertions. Duplicates trigger one ordinary reload of the current destination;
  this replaces the current history entry without changing React-owned nodes.
  Correct client navigations, in-page interactions and initial document loads
  do not reload. The original document URL comes from the browser's Navigation
  Timing entry, so detection also works if a link hydrates before the guard.
  Returning Back to the initial URL remains covered. A fresh document resets the
  guard, preventing a recovery loop. No timers, storage, framework internals or
  dependencies are added. The tradeoff is one extra document request when the
  framework race actually occurs; this is an application recovery, not an upstream
  framework fix. Private `/admin` and `/analytics` destinations are excluded so
  recovery cannot discard administrator work. The observer also checks the live
  browser path before reloading, covering navigation before effect cleanup.
- Follow-up verification passed the final application production build, lint,
  TypeScript, complete unit suite, six script tests, eight recovery lifecycle
  unit tests, and **92 staging/synthetic-production HTTP checks**. The updated
  privacy/terms/contact HTML checks also pass against the actual production build
  with indexing still gated, including fixed-email/query-injection isolation and
  the new Gmail correspondence disclosure.
  Four Chrome/Bingbot browser cases at 4x CPU throttling verify that early
  navigation recovers once, hydrated navigation remains within the same document,
  and Back/history are preserved. A separate browser case verifies normalized
  query URLs, returning Back to the original document URL, one-shot recovery and
  absence of reload loops. **32 existing interaction/responsive checks** and
  **18 policy-page layout checks** pass without page errors or horizontal
  overflow. Contact at 320 pixels and terms at 1280 pixels were visually checked.
  The acceptance fixture is `.tmp/seo-66f18d84`; browser evidence is in ignored
  `output/playwright/metadata-recovery-*`, `seo-blockers-final-browser.js` and
  `policy-final-browser.js`. Head ownership is inspected only by the browser
  diagnostic to distinguish real hydration from arbitrary elapsed time; the
  shipped recovery uses public browser APIs exclusively.
- The checked run used MySQL Community Server 8.4.11: material rename versus
  retrieval-only sync, stable fixture identity, locked historical retention,
  stored feed/detail projections and absence of provider work passed. XML crawling
  verified all 35 fixture destinations, actual lastmod values, the dated archive,
  pagination links, indexing exclusions, first-party assets, redirects and 404s.
- Controlled HTTP checks: **24 staging and 60 synthetic production checks passed**.
  A staging-built artifact was restarted with production classification to verify
  request-time behavior. Node fetch ignores a custom Host header, so the www check
  uses Node HTTP to exercise the real redirect seam without external requests.
- Chrome through the Playwright skill/CLI: **69 checks passed without JavaScript**,
  including all 35 linked fixtures, keyboard skip/pagination/detail navigation,
  browser Back, canonical metadata, unavailable/revision/search content, true 404,
  320/390/1280 widths, English content under French locale/Los Angeles timezone,
  and no visitor cookies/API polling/non-GET requests/page errors. Remote resources
  were blocked in the isolated browser. Desktop archive and mobile match captures
  were visually reviewed; square shared components and readable content remain.

Logs are ignored `.tmp/042-*`; SQL capture evidence is
`.tmp/seo-capture-042/database.log`; browser scripts/screenshots are ignored
`output/playwright/042-*`. Production metadata, stylesheet and HTML checks also
pass for navigation, privacy, terms and contact. See the progress record for the
final static/build/unit results. Owned test servers and browser contexts are
stopped after acceptance.

Implementation follows the installed Next 16 metadata APIs and the primary
guidance for [pagination and canonical URLs](https://developers.google.com/search/docs/specialty/ecommerce/pagination-and-incremental-page-loading),
[meaningful sitemap lastmod](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap),
and [safe JSON-LD embedding](https://nextjs.org/docs/app/guides/json-ld).
