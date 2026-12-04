# Connection recovery

If a GET navigation fails, receives a server error, or reaches its header deadline, the service worker can display the prepared connection page at the original URL. The rolling Matches page has 30 seconds for headers, including when filters are present. Other documents have 15 seconds. A verified HTTP 5xx shows the temporary service message and keeps the original status and any Retry-After header. A header deadline has its own message, and an explicit offline signal shows Wi-Fi or mobile data guidance. An unhandled render error uses the themed recovery frame with Reload and Matches actions. The branded recovery frame follows the active light or dark theme.

**Try again** reloads the original document with its filters and blocks duplicate activation while navigation is pending. A direct visit to `/offline` sends the retry to Matches after hydration. The fallback can retry once on a browser offline-to-online event for Matches, Best Slips, Performance and the Builder entry page. Explicit builds, checkout and other account or action pages require manual recovery.

An open Matches page keeps the last confirmed rows if a filter read stalls or fails for the same verified viewer scope. At 15 seconds a stalled navigation offers a retry for the requested filters. If the feed itself is unavailable, **Try again** reads the exact applied query with a 40-second deadline to allow the server read and mobile transfer to finish. One quiet retry can run after five seconds or when the browser reconnects, whichever starts a request first. A rate-limited read stays manual. Revealed rows and query state still depend on the viewer’s current access.

## Preparation and storage

`npm run build` runs the Next.js build and writes `public/offline-manifest.json` from the static `/offline` entry and its client reference manifest. The manifest lists the exact byte counts and SHA-256 digests of the entry and its required first-party assets. Deploy the generated manifest together with those files.

The root-scope `/offline-worker.js?connection-page=1` worker fetches assets without credentials. It can use the browser's HTTP cache for fingerprinted Next assets and verifies each asset against the offline manifest. It validates public response headers, limits, schema and digests before switching the active cache. An interrupted or rejected bundle leaves the verified previous bundle available. A matching asset can be reused after integrity verification. Preparation starts after page load and idle time, runs only for a visible document, and never replaces the active document. Failure retries back off at 5, 15, 30 and 60 seconds, then five minutes. A successful check waits five minutes. Server `Retry-After` values for preparation are bounded.

The worker prepares the static entry and assets only. The failure marker is added to the outgoing fallback and its verified cached bytes stay intact. Live documents, fixture data, account/session data, private APIs and personalized RSC responses are excluded. A write always goes through the normal request flow. No write can be queued or replayed by this worker. A live document that has sent headers can continue streaming. The rolling Matches route starts its browser shell before reading rows, including when the installed worker forwards a document with rewritten Fetch Metadata. Authorization and rate-limit responses remain authoritative. Android WebView can present its native service-recovery controls when it observes a main-frame HTTP error.

| Resource | Limit |
| --- | --- |
| Bundle | Up to 10 MiB for a complete entry and assets. Up to two recognized bundles are retained. |
| Entry or asset | Up to 4 MiB individually. |
| Required assets | Up to 256, with bounded concurrent downloads. |
| Preparation network | 8 seconds per fetch and body read. 45 seconds for the full preparation. |
| Document navigation | 30 seconds for rolling Matches and 15 seconds for other documents. A network failure or HTTP 5xx can fall back sooner. |

`PREPARE` and `STATUS` expose the verified `connection-page` version, with preparation outcomes when relevant. The worker shares concurrent attempts, takes a nonqueued Web Lock where available and releases work when its last owner cancels. It uses the browser’s normal update lifecycle. A previous worker can keep serving its earlier fallback until its clients close. When the replacement activates, it removes the recognized V1 Saved Matches caches. Cookies and unrelated storage are separate. The old anonymous snapshot endpoint remains available to previously deployed clients during the transition.

## Cold launch and local verification

Cold launch requires a verified bundle in the retained browser profile. On first use without connectivity, or after storage is denied, evicted or corrupted, the browser or native host supplies its normal connection error. A successful online launch can prepare the page again. [Flutter connection recovery](../../flutter/docs/offline-startup.md).

Use HTTPS or a recognized loopback origin. Production-like local builds can run with `npm run build` and `npm start`. `next dev` skips new registrations and serves the retirement worker for existing Goal Hint registrations. It unregisters itself, removes only recognized Goal Hint cache names, and reloads controlled development tabs once. [Registration requirements](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerContainer/register).

The synthetic offline fixture and fault proxy cover slow headers, rejected assets, a fully offline navigation, retries and private-data isolation. Use the same origin and profile between online and offline checks. Installed Flutter hosts need separate qualification. [Owned acceptance fixture](../tests/helpers/rendering/offline/README.md).
