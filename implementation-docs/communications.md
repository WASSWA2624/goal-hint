# In-app communications

## Owner workflow

**Admin → Communications** has a searchable, paginated list, a detail panel and a dedicated editor. Use an announcement, meeting, training, maintenance, urgent alert or advertisement. The editor starts with the type’s default preset, copies settings from a custom preset when selected, and previews the public dialog at phone and desktop widths in either theme. Campaign edits and preset edits are independent.

Save drafts, publish now or schedule. The publish review checks overlapping windows and targeting, then identifies which campaign takes precedence. An intentional overlap can be confirmed without changing the draft. Published campaigns can be edited, suspended, resumed, cancelled or archived through the available actions. Explicit redisplay creates a new delivery revision. The owner can pause all automatic communications from the workspace settings. Manual Community visibility still uses its own Settings switch.

## Audience and schedule

Each automatic attempt matches the audience, country and page dimensions. The signed-in categories use qualifying payment, credit, renewal and paid manual periods. Access from trials, complimentary access and referral rewards alone does not count as paid. An ended qualifying period distinguishes expired subscribers. Country is an approximation from the configured trusted edge or browser time zone. All and Exclude include unknown countries by default. Include excludes unknown countries by default. Login and registration use the canonical Account view and routes are classified without transmitting filters or raw query strings.

The default event time zone is Africa/Kampala. Event reminders, absolute reminder times, configured windows and recurring local schedules use campaign time. The latest relevant reminder is eligible when a visitor returns. An ended meeting or training follow-up cannot offer its join action. Public delivery reads published schedules without a separate worker.

## Delivery and measurement

The automatic dialog coordinator compares eligible campaigns by priority, relevant event or deadline, then campaign ID. Community joins the same queue at low priority. Foreground refreshes, page changes and schedule boundaries trigger reevaluation. Open manual dialogs, active controls and sensitive account or checkout operations defer presentation. The underlying page stays mounted. External links use separate browser tabs and the existing native external-link handling. The public app has no campaign inbox.

Account-level claims and receipts enforce schedule deduplication and frequency under transaction checks. Guest limits last for the document visit. Impressions count displayed dialogs. Dismissal, acknowledgment and action clicks are recorded separately and idempotently. Owner details show clicks divided by impressions and distinguish identified reach from anonymous aggregate impressions. Campaign receipts are separate from browsing analytics. Account erasure removes identified delivery history. Existing member maintenance removes old guest receipts and unused uploaded images while preserving aggregate guest totals.

Advertisement images use a bounded first-party PNG or JPEG upload and are stored as optimized WebP. Public image reads require a matching eligible delivery receipt. Links use validated HTTPS destinations and rich text renders only the allowed structured blocks and formatting. Sensitive account and owner results are private and uncached.

## Release

The source schema changes are in `20261207090000_communications` for Prisma and MariaDB. Apply the reviewed migration before activating a compatible web release. Verify account reminder state, migration inventory, application privileges, authenticated admin operations and public dialog delivery. The web release uses the existing staged artifact workflow. [Deployment runbook](deployment-and-version-control.md#communications-release-checks).
