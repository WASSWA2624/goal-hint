# Slip sharing

Best Slips, the Slip Builder and existing shared-slip pages reuse one lazy-loaded sharing drawer on desktop and phones. Opening Share preserves the slip disclosure; closing restores trigger focus. Selections require current full access for every fixture status. Completed cards retain their public link and status, while sharing the selection content requires access. Losing required access closes an open drawer.

The drawer prepares PNGs before **Download image** or **Share** so native sharing retains user activation. Download saves a PNG, or a ZIP containing every PNG and the caption for a long browser export. Share opens the device sheet with the prepared images and a short branded caption. Cancellation is quiet. Unsupported image sharing explains how to download and attach the image manually. The existing canonical URL stays available while the preview is prepared and if preparation or sharing fails. **Copy link** uses the clipboard when available and the displayed link supports manual copying. Personal builder slips have no public URL.

## Export design

Exports use the shared light palette consistently across both interface themes. The Goal Hint wordmark sits on the branded header. Total odds are left-aligned alongside **Average probability** and match count. Average probability is the mean of the original selection forecasts, never the probability that the entire accumulator wins.

The header status has a semantic coloured background. Confirmed unstarted matches display **Upcoming**; unresolved observations display **Awaiting results**. In-progress, won, lost, void and cancelled states reuse the original-selection progress and adjudicated outcomes. Status is never guessed from date or score alone.

Each selection has a tinted league header with the league badge, match number and kickoff. Summary, match sections and rules span the full branded-header width, with one shared inner text gutter. Both team badges/names and VS share a horizontal centre. Observed live or verified final scores replace VS when available. Wrapped names centre as a complete block, and wider scores reserve enough room. The header logo/date and reference/status align with the summary content. Match numbers have their own small highlight, and team badges follow the name height. The market, compact pick, odds and selection probability use a plain background and wrap where needed. For example, an export can show **Away team goals** with **U 3.5**. Settled selections retain result labels within their metadata and semantic result colours. [Prediction outcomes](prediction-outcomes.md).

Badges share the on-screen image resolver. Provider crests use the first-party route, and known provider and FlagCDN flags use bundled SVGs. Other approved HTTPS images load anonymously with CORS so the PNG canvas stays origin-clean. Every supplied team or league logo and the app wordmark must finish loading and decoding before any PNG is created. Six workers deduplicate assets across all pages, retry each failed request once and allow 15 seconds per attempt. Closing the drawer cancels pending asset work. Loading progress is visible, and failed assets keep the image actions disabled while a retry and any available canonical link remain usable. Initials are permitted only where the catalog has no logo URL.

The footer is one wrapped paragraph containing branding, website, enabled public support contacts, status-capture time and an existing public slip URL when applicable. Creation time and status-capture time remain separate.

The renderer reuses one measured 1080px canvas, at most 8192px high and 32 selections per page, retaining all selections through the existing 800-selection limit. Large totals remain complete in a wrapped totals section. Images contain selections and can be forwarded independently of link permissions.

## Readable references and compatibility

Slip numbers are eight-digit, zero-padded database sequences. SlipNumber retains only the canonical original-selection fingerprint and assigned number, never personal selections, account IDs or results. Repeated exports of the same original prices/forecasts retain their number. Allocation refuses numbers beyond 99999999. Display numbers are separate from internal identities and existing public URLs.

Existing /s/ tokens continue reading their sealed snapshots, including previously shared custom slips. New custom slips stay in browser memory; their numbering record contains no selections. Published Best Slips use their existing canonical publication URLs. Existing 32-character referral codes and signed 30-day attribution cookies remain valid through legacyReferralCode; current invitations use eight numeric characters, uniqueness constraints and collision retries.

Published Best Slips resolve their original selection by publication date and slip identity during preparation. Unfinished publications recheck access when the drawer reopens. A completed publication can supply its canonical date-and-rank URL directly from the card, including during a share-service outage. The archive reader converts MariaDB's unsigned rank before auditing the selected snapshot, so the widened rank column works with existing share links and readable references.

## Native host and deployment

The Flutter bridge supports canonical referral, shared-slip and publication links and image-only custom slips. It checks root-document ownership, origin, nonce, visibility, activation and concurrency. It accepts bounded PNG bytes, with limits of 32 files, 4 MiB per file, 12 MiB total, 1080px width and at most 8192px height. The drawer prepares base64 image payloads only when the native file bridge is available. For older installed bridges that support native file sharing, the drawer passes the redirecting `/en/best-slips/{day}/{rank}` URL for published slips. Updated bridges use `/en/slips/{day}/{rank}`. Hosts that lack readable-reference support skip unsupported share payloads immediately.

Native downloads use Android's document/folder picker, the iOS Files exporter, or the desktop save picker. Unsupported native downloads direct the user to export in a browser, where PNG/ZIP downloads remain available. An updated host is required for these operations; physical-device target handoffs and iOS compilation remain release checks.

Before deploying, apply **20261103160000_readable_slip_and_referral_codes** with the migration role and the SELECT/INSERT grant documented in [readable-code-grants.sql](deployment/readable-code-grants.sql). MariaDB 11.4 uses the corresponding reviewed overlay. The transient-slip migration preserves existing SharedSlip records. No deployed database was changed by implementation/testing.

See [recipient access](shared-slips.md), [current verification and limitations](../dev-plan/255-branded-slip-sharing-and-readable-codes.md), and [native implementation](../../flutter/dev-plan/014-readable-slip-sharing-and-downloads.md).
