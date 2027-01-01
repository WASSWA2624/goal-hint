# How to deploy

Use [VPS staging and release promotion](#vps-staging-and-release-promotion)
for current deployments. The shared-host setup, update, settings and
troubleshooting commands record the former hosting procedure.

## Former shared host (historical only)

The host and database values below are retired; do not connect to them. The
legacy `deploy-cpanel.py` defaults now point to the GoalHint VPS, but current
production releases must use the staging-qualified promotion procedure above.

| | |
| --- | --- |
| Site | `https://goalhint.com` (before DNS: `http://goalhint.com.hosspi.com/en`) |
| SSH | `hossuney@66.29.132.57:21098`, key `~/.ssh/goalhint_deploy` |
| App | `~/goal-hint` → active release in `~/goal-hint-releases/` (last 3 kept) |
| Secrets | `~/goal-hint-private/` (`.env.production.local`, `.goal-hint/owner-approvals.json`) |
| Database | MariaDB 11.4.13, `localhost:3306/hossuney_goalhint_db` |

> **Production database is enabled.** The 14 October 2026 audit confirmed required
> TLS, configured analytics credentials and completed migration history. This
> host uses MariaDB, while the committed Prisma migrations target MySQL. Review
> each pending migration for MariaDB compatibility and verify the actual schema
> before applying it; do not replay the entire migration history.

## One-time setup

1. Install the pinned Node.js and the dependencies. Run this and every later command
   from the Next.js application root (`next-js/`):
   ```powershell
   fnm install 24.18.1
   fnm exec --using=24.18.1 npm.cmd ci
   ```
   You also need Python 3.10+.
2. On a new computer only, create a deploy key:
   `ssh-keygen -t ed25519 -f $HOME\.ssh\goalhint_deploy` (press Enter twice for no
   passphrase). Then in cPanel → **SSH Access → Manage SSH Keys**:
   - **Import Key** and paste the `.pub` text as the public key;
   - **Manage → Authorize**.
3. DNS: Namecheap → **Domain List → goalhint.com → Nameservers → Namecheap Web Hosting
   DNS**. Once it resolves to `66.29.132.57`, run cPanel → **SSL/TLS Status → Run
   AutoSSL**.

## Update and deploy

Commit first, then from the Next.js application root (`next-js/`):

```powershell
python scripts/deploy-cpanel.py --build
```

This rebuilds `../deploy/goal-hint-nextjs-1.0.0.zip`, uploads it with a checksum check,
activates the new release, restarts the app and checks that the site returns HTTP 200.

The package removes Windows codecs and records the hosted badge codec.
Before activation, deployment verifies WebP conversion with the host's installed
GraphicsMagick (`/usr/bin/gm`) or ImageMagick (`/usr/bin/convert`). Badge responses
use Next.js route caching with seven-day revalidation. Local Windows tooling uses
the pinned Sharp dependency.
A failed codec check leaves the active release untouched; earlier releases remain
eligible for rollback.

| `python scripts/deploy-cpanel.py …` | Does |
| --- | --- |
| *(no option)* | Deploys the existing zip |
| `--status` / `--logs 200` | Shows the active release and log tail / the last 200 log lines |
| `--restart` | Re-applies `~/goal-hint-private/` and restarts |
| `--rollback` | Switches back to the previously active release |

## Settings (over SSH)

```powershell
python scripts/deploy-cpanel.py --config-pull   # server → ../deploy/.private/nextjs/.env.production.local, ../deploy/.private/nextjs/.goal-hint/owner-approvals.json
# edit those git-ignored files locally
python scripts/deploy-cpanel.py --config-push   # checks them, uploads them, restarts
```

- `--config-push` refuses to upload known mistakes: missing or invalid database
  settings, unknown names, and approval references that don't match.
- Copies under `~/goal-hint/standalone/` are replaced on every deploy and restart.
- In **Setup Node.js App → Environment variables**, keep only
  `GOAL_HINT_DEPLOYMENT_ENVIRONMENT=production`. Anything set there overrides the
  settings file, and it is written into the web root's `.htaccess`.
- Any `NEXT_PUBLIC_*` setting, or a `GOAL_HINT_*` name not in `.env.example`, makes
  every page return 500. Never set `PORT`, `HOSTNAME` or `DEBUG`.

## Database updates on MariaDB

The application already connects to production. Its private configuration and
approval register are copied into every release. Keep existing values unless
changing a reviewed deployment setting; deploying a web bundle does not migrate
the database.

Use a separate schema-scoped migration account for DDL and keep its credentials
out of the application environment. The audit found that the existing application
account has database-level `ALL PRIVILEGES`, broader than the documented DML-only
role. Review and test narrower grants separately, including privileges needed by
trigger definers, before changing them. Do not delete a trigger-definer account
while its triggers remain in use.

For each schema change:

1. Confirm `SELECT VERSION(), DATABASE(), CURRENT_USER()` identifies the intended
   target and role. Inspect `_prisma_migrations`: completed records have
   `finished_at` set and `rolled_back_at` unset. Compare original SQL checksums,
   allowing only verified line-ending differences. Investigate unfinished records
   before executing more DDL.
2. Pause writers for changes that rebuild or lock tables. Review migration
   compatibility and coordinate any required recovery verification with the
   independent backup operator outside the VPS.
3. Review only the pending migration. MariaDB uses `DROP CONSTRAINT` where MySQL
   uses `DROP CHECK`. Reviewed scripts in `prisma/mariadb/` cover the goal-market
   extension, eight-date manifest and analytics migrations, and the append-only
   trigger repair (`20261019174619`). Preserve applied SQL
   and checksums; create a new migration for corrections. Check for partially
   created objects before using an overlay.
4. Apply the reviewed SQL with the migration role. Record the original migration's
   checksum in `_prisma_migrations` only after all statements and verification
   succeed. The extension and manifest overlays cannot be replayed blindly;
   analytics `CREATE TABLE IF NOT EXISTS` does not validate existing tables.
5. Verify columns, indexes, foreign keys, check clauses and enforcement, trigger
   definitions and storage engines. All application tables must use InnoDB;
   explicitly specify it when creating tables because this host's default can be
   MyISAM. `db:verify` checks representable Prisma schema drift; `db:status` checks
   migration history. Custom checks/triggers need separate inspection.
   `db:health` checks connectivity.
6. Deploy the compatible app, resume writers and verify `/api/matches` returns 200.
   For analytics changes, check `/analytics`, sign-in, authenticated reports, live
   data and CSV export over HTTPS. The deploy script's root-page check alone is
   insufficient.

For `20261217120000_tipster_public_identity`, apply the reviewed migration on
each hosted database before activating the web release. Verify the one-to-one
table, unique ID index, two-letter/four-digit check, profile foreign key and
both immutable-identity triggers. Backfilled IDs must follow profile creation
time and profile ID; profile rows and sealed publications are not updated. Give
the matching web application role `SELECT, INSERT` on `TipsterPublicIdentity`
using [`tipster-public-identity-grants.sql`](./tipster-public-identity-grants.sql).
Do not grant update or delete. Verify the web-role grant and zero-row table
access through the target's TLS application connection before activation.

For `20261120150000_recovered_pre_match_odds`, apply the canonical InnoDB
migration before switching the app or worker. In each target database give
the web role `SELECT` on `RecoveredPreMatchOddsSnapshot`. Give the worker role
`SELECT, INSERT` on the same table. When one role runs both, apply the worker
grant once. Verify the table checks and role grants before activating the
release. The released web reads historical quotes even when provider import
jobs are disabled in staging. [Odds grants](../provider-odds.md#application-grants)

Ensure `20261120160000_november_replay` and `20261121120000_featured_replay_projection`
are applied before starting the revised web release on either target. The web role needs `SELECT` on `NovemberReplayProjection`
and its existing fixture, cycle, lifecycle state, and publication barrier
reads. Use a separate operator connection for replay writes. That role needs
`SELECT, INSERT` on `NovemberReplayRevision` and `NovemberReplayAction`,
`SELECT` on `NovemberReplayProjection`, `INSERT (fixtureId, changedAt)` on
the projection, and `UPDATE (revisionId, sourceRevisionId, cycleId,
scheduleVersion, kickoffAt, evidenceCutoffAt, activationOperationId, changedAt,
integrity, body)` on the projection. It also needs the established
read access to fixture identities, audit, schedule, publication and result
evidence. The replay roles need `SELECT` on `OddsImportBatch` and
`ProviderOddsSnapshot` for price and observation proof. Use the target's
approved odds rights reference in each private replay profile. The migration
account's cache trigger needs to retain access to
`PublicCacheTag` and `PublicCacheInvalidation`. Verify the three tables and
trigger definers after migration. The featured replay migration keeps existing
projections and changes only the revision and projection check constraints.
The restricted MariaDB pointer lock uses the grants above.

Apply `20261122170000_frozen_local_featured` before switching the web or
worker release. The migration adds a nullable decision and its integrity
seal to the append-only `PredictionCycleOperation` table. Verify the named
check and the existing append-only grants. The web and worker roles need
`SELECT` on both added columns. The worker needs `INSERT` on them and the
existing reads of sealed odds snapshots, import receipts and forecast revisions.
Older releases can continue reading the unchanged cutoff operation payload.

### Hosted November replay

1. Start on staging. Use the matching verified database profile and Matches
   competition scope. Keep a separate root-only workspace for each target,
   outside the web root. You can run the replay command privately from a
   prepared worker release with the verified source and dependencies. Scheduled
   services continue on their active releases. Pass the exact environment flag,
   `--environment staging` or `--environment production`, and the target's
   `--workspace` on every command.
2. Run `audit` and `dry-run` with a SELECT-only connection. Resume a bounded
   `dry-run --pages <count>` in the same sealed workspace until it reports
   completion. Both commands work from stored evidence.
3. With the staging operator connection, run `stage` and review the sealed
   `activation-diff.json` for standard picks, priced fallbacks, forecast-only
   picks, suppressions and expected prior projection IDs. For the three-tier
   policy, use a full dry run in a fresh workspace. Record the original publication IDs, prices, settlements and
   performance before `activate`. Use a stable `--operation-id` for staging.
   Verify the revised display in Matches, the exact-outcome filter and Match
   Details. Compare the original revision history, prices, settlements and
   published performance with the recorded values. Run `rollback` with the
   same staging operation ID and verify the prior projection or original display returns.
4. Once staging passes and production replay is authorized, repeat the audit
   and dry run independently on production. Run `stage` with its operator
   connection and review its own diff before `activate`. Repeat the public and
   original publication checks. Use a stable production operation ID and reuse
   it with the same workspace for any `rollback`.
   [Replay commands and evidence](../november-forecast-replay.md)

For a featured ranking change over the same forecasts, keep the previous
activation and its sealed audit files intact. The delta rehearsal writes
separate receipts alongside the reviewed baseline and stages only verified
display changes, with the expected active pointer recorded for each fixture.
Confirm staging activation and rollback
before preparing the production delta. Reuse the existing approvals,
publication lock and quota-bounded worker. A policy-only release keeps the
existing migration ledger when schema verification reports it current.

On 14 October 2026, a private backup was taken before the corrective migration
`20261014161000_transactional_storage` converted the seven analytics tables and
`OperationsMonitorState` from MyISAM to InnoDB. Prisma's history table was converted
as separate maintenance. The associated verification at the time found all 81
tables on InnoDB and 26 completed migrations.

If a migration fails, stop further attempts and retain its history and diagnostics.
MariaDB DDL can commit individual statements, so inspect what actually changed
before preparing a forward repair. The runner records an overlay attempt in its
private migration lock before executing DDL. If the ledger cannot confirm
completion, the marker blocks subsequent deployments. Once the actual schema
and ledger have been reconciled, run the same `deploy-mariadb.py` command with
`--resolve-overlay <migration-name>` to clear that exact marker without
executing migrations. Then verify status before resuming the release. Code
recovery keeps database schema and records. Coordinate any database recovery
with the independent backup operator and account for writes since the failure.

Retain enabled database access, direct connection mode, bounded pool size, verified
TLS and matching access/budget approvals. Use `.env.example` and the
[database runbook](../database.md) for setting names. Preserve the configured
analytics secret, username and password hash; changing the secret changes visitor
keys. See [analytics setup](../analytics.md).

**Former shared-host worker setup (retired):** cPanel deployment instructions
and local worker-environment uploads do not apply to GoalHint production.
Production uses the VPS worker configuration described below; keep its private
environment and approvals on the server.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Site times out | DNS isn't pointed yet (one-time setup, step 3) |
| LiteSpeed "404 Not Found" page | `~/goalhint.com/.htaccess` was deleted. Run `python scripts/deploy-cpanel.py --repair`, and don't delete files in `~/goalhint.com` |
| Every page returns 500 | Run `--logs`: `RuntimePolicyError` names the bad setting |
| `/api/*` returns 503 (not logged) | Check the approval references, password encoding, `GOAL_HINT_COMPETITION_IDS`, that `DEBUG` is unset, and `db:status` |
| `Permission denied (publickey)` | The key isn't authorized in cPanel |
| Release is broken | Run `--rollback` |


## VPS staging and release promotion

For Best Slips, promote the web archive reader and its migration through the
same staging checks as other web releases. The supervised slip publisher uses
the matching source release, its own database grants, and a private reviewed
model binding. See [daily slip publications](../daily-slip-publications.md) for
its activation prerequisites and status checks.

The Ubuntu VPS at `server2.goalhint.com` (`104.207.86.22`) serves both hosted
sites through Apache and Passenger with the pinned Node.js version. Connect on
SSH port `21098` as `ghprod`, with the operator key in the SSH agent and the
verified host key in `~/.ssh/goalhint_hypernova_known_hosts`.

### Verified operator SSH access

The active VPS SSH procedure was verified on 14 December 2026 with strict host
key checking:

```sh
ssh -F none -T -p 21098 \
  -i ~/.ssh/hypernova-ghprod \
  -o IdentitiesOnly=yes \
  -o BatchMode=yes \
  -o StrictHostKeyChecking=yes \
  -o "UserKnownHostsFile=$HOME/.ssh/goalhint_hypernova_known_hosts" \
  ghprod@104.207.86.22
```

The session connects as `ghprod` on `server2.goalhint.com`. It is not a root
session and the account currently has no passwordless `sudo`. The verified
read-only inventory found the production and staging application links at
`~/goal-hint` and `~/goal-hint-test`, with private settings under
`~/goal-hint-private` and `~/goal-hint-test-private`. The persistent databases
are `ghprod_prod` and `ghprod_test`. Do not infer database or service
administration privileges from SSH access; use only the existing private,
role-specific procedures for privileged checks or changes.

### Administrative SSH status

The 14 December 2026 administrative verification established root SSH with
the existing `goalhint_vps_admin` private key on port `21098`:

```sh
ssh -F none -T -p 21098 \
  -i ~/.ssh/goalhint_vps_admin \
  -o IdentitiesOnly=yes \
  -o BatchMode=yes \
  -o StrictHostKeyChecking=yes \
  -o "UserKnownHostsFile=$HOME/.ssh/goalhint_hypernova_known_hosts" \
  root@104.207.86.22
```

The remote session reported `root` (UID `0`) on
`server2.goalhint.com`, passwordless sudo availability, and
MariaDB `11.4.14`. Read-only checks confirmed `root@localhost` with
all-database privileges and grant option. Port `22` is not the verified
administrative procedure. Do not add keys, change SSH settings or perform
privileged service/database operations unless separately authorized.

| Branch | URL | Active application path | Private settings | Persistent database |
| --- | --- | --- | --- | --- |
| `development` | Localhost | `next-js/` in the local checkout | `.env.development` | Designated local development database |
| `staging` | `https://test.goalhint.com` | `~/goal-hint-test` | `~/goal-hint-test-private/.env.test` | `ghprod_test` |
| `production` | `https://goalhint.com` | `~/goal-hint` | `~/goal-hint-private/.env.production` | `ghprod_prod` |

### VPS football worker and rolling retention

The live football process remains under
`/home/ghprod/goal-hint-worker/current` and its existing five-minute launcher.
In the current source, `GOAL_HINT_HISTORY_IMPORT_ENABLED=false` disables both
historical archive imports and forecast-history supplementation while preserving
current/upcoming fixture discovery, live results and enabled detail polling.

#### VPS football history retention

On 20 December 2026 the older standalone production release rejected three
settings in the shared worker profile. The minute and 21:00 UTC schedules
share a lock and an incompatible entry point. A cron entry alone cannot
establish cleanup success. Keep the three forecast switches intact. Do not
repair the profile in place to restart the old age-blind payload sweep.

The Plan 316 source implements **inspection only**. Running without arguments,
with the old fixture flag or with an apply flag fails closed. The production
helper no longer uploads files, switches the selector, runs initial cleanup or
edits cron. It requires a separately approved, complete football worker package
already staged under `releases/<commit>-production`. Use the matching checkout,
including the generated client, runtime policy, schema and dependency lock.
Verify the release and migration ledger independently before qualification.
The helper checks critical file hashes, the pinned SSH host, profile ownership
and locks. It fingerprints source, Prisma files and package manifests.
`--install-preview` runs preflight and records the fingerprint in a new private
pin. It cannot activate a schedule. Preview requires a matching pin.

After separate release authorization, the production command sequence from
`next-js/` is

```powershell
python scripts/deploy-worker-cpanel.py --preflight --release $commit --schedule minute
python scripts/deploy-worker-cpanel.py --install-preview --release $commit --schedule daily
python scripts/deploy-worker-cpanel.py --preview --release $commit --schedule minute
python scripts/deploy-worker-cpanel.py --preview --release $commit --schedule daily
```

For isolated testing, run `npm run test:retention`. Set
`MARIADB_TEST_SERVER_BINARY` to portable Windows MariaDB 11.4 `mariadbd.exe`
and `MYSQL_TEST_SERVER_BINARY` to the MySQL server binary. Inspection uses
fresh loopback instances and SELECT-only readers. The synthetic MariaDB
recovery test also needs the distribution's dump and client binaries. It
uses two disposable instances, independent of hosted snapshots. Missing
server binaries leave the corresponding acceptance tests pending.

The worker accepts `--preflight|--preview production|staging|isolated minute|daily`
as three positional arguments. Preflight verifies policy, explicit disabled
history imports, release directory, expected account and schema, UTC clock
within one minute of the host and a read-only database session. It does not
verify the recovery copy, all migrations, every grant or dependency safety.
Preview requires access to the indexed tables. Under the release and retention
locks, the operator may resume a direct preview using `--after-fixture` and
for daily runs `--after-job` followed by the corresponding private `next`
cursor. Each call freezes its own clock. Start over from the beginning for a
new sweep and to catch late inserts. Never use cursors as removal authority.

Both paths inspect at most 25 expired fixture parents plus one lookahead.
Daily also samples up to 25 finished jobs of any type plus one lookahead.
Reports include first protection or deferral reasons, range coverage and
serialized intent bytes. A resumed range ending does not prove full coverage.
In `730-inspection-v2`, check `fixtures.missingChecks` on every page. If the
Tipster fixture index is absent or invisible, the report lists
`tipster-selections` and marks otherwise unclassified fixtures
`defer:tipster-unverified`. A failed query aborts the run. Preserve existing
grants and use an authorized independent read for reconciliation. Even an
empty list cannot prove replay and external dependencies are clear.
Source pages, completed batches and cache maintenance remain outside this
preview. Unknown dependencies stay on hold. Nothing is eligible for deletion.
No profile, grant, shared selector or cron changes are part of this release.
Keep the existing package and pins during review. If qualification fails,
stop inspection and leave the live and retention selectors untouched. See
[Plan 316](../../dev-plan/316-production-database-optimization-and-retention.md)
for the independent recovery, reconciliation and activation gates.

Each hosted environment has its own approval register and MariaDB migration
credentials. Application and migration accounts use verified TLS on loopback.
The Flutter app is a separate build of the web host shell. A web deployment
updates the website used by installed Flutter clients. Publish a new Flutter
binary through the native release process when the shell itself changes.

Both cPanel Passenger app registrations use `/opt/cpanel/goalhint-nodejs24/bin/node`.
That path resolves to the pinned Node 24 installation and passes cPanel's
interpreter validation when it regenerates Apache includes. After cPanel
maintenance or a Node upgrade, verify the stored interpreter for both app
registrations, the generated HTTP and HTTPS includes, and the live Matches
and session endpoints. [Passenger recovery record](../../../implementation-docs/deployment-and-version-control.md#cpanel-passenger-recovery).

1. Work on `development`, run the applicable tests, and push the approved
   commit to GitHub. Build it locally from `next-js/` with the pinned Node.js
   and npm versions. The package contains the standalone runtime dependencies.

   ```sh
   npm run package:cpanel -- --commit <full-sha>
   ```

   When the application, dependencies and build inputs match the prior archive,
   `--reuse <prior-full-sha>` verifies that archive and reuses its standalone
   build. Keep the resulting local ZIP and SHA-256 together for promotion.
2. Advance `staging` to the approved commit. Preview the release, review the
   detected additions, updates and removals, and apply it to staging.

   ```sh
   python scripts/deploy-hosted.py staging --commit <full-sha>
   python scripts/deploy-hosted.py staging --commit <full-sha> --apply --playwright-module <absolute-module-path>
   ```

   Use `--archive <local-zip>` when using a nondefault local path. The tool
   serializes deployments with the environment's private release lock, verifies
   artifact contents and sends the required changes. It reuses unchanged
   application files and dependencies and creates a short-lived candidate for
   safe activation. The Playwright module is the operator's local JavaScript
   entry point. With that option the receiver checks both feeds in Chrome
   before it records the release and removes the previous installation. The
   browser can wait for a bounded initial list or summary retry when it is
   visibly pending. The browser verifier measures document startup separately
   from the summary read, within an overall deadline. Production requires populated feeds
   with verified counts. A rejection or missed deadline restores the previous release. The VPS needs
   no ordinary application build, npm install, browser or historical release copy.
   With Chrome enabled, the raw Matches check can pass an explicit busy initial
   list retry to the required browser check after the bounded guest APIs pass.
   Recovery and unavailable coverage still fail their respective readiness checks.
   Chrome can exercise a known first-read Best Slips retry once. It requires the
   same query to recover in place and verifies the populated production result.
3. If the migration ledger reports pending migrations, review the SQL,
   required grants and compatibility with the current app. Handle required
   writer pauses, then add `--apply-migrations` to the intended apply command.
   Check that the same target has zero pending entries and verify the affected
   schema objects and application privileges. Preserve each target's records
   in its own database. Any backup or restore rehearsal belongs to the
   independent backup process outside the VPS.
4. Qualify staging over HTTPS, including the Matches page, Matches API,
   unauthenticated Account session, served build and staging `noindex`. Verify
   release-specific behavior and applicable stored data or worker readiness.
   After staging passes, advance `production` to the same Git commit and use
   the exact same verified ZIP for production.

   ```sh
   python scripts/deploy-hosted.py production --commit <full-sha>
   python scripts/deploy-hosted.py production --commit <full-sha> --apply --playwright-module <absolute-module-path>
   ```

   Production requires the staging verification for that artifact and repeats
   schema and HTTPS checks with its own private settings and database.
5. Review storage after acceptance. Use `--prune-release <audited-dir>` for
   each confirmed inactive application release that is eligible for removal.
   Keep legitimate application data, uploads, private settings, worker files,
   and unrelated resources out of deployment cleanup.

After changes to hosted database grants, confirm that both web and migration
accounts can connect over TLS to their intended database and that a zero-row
query against the other environment is denied. Check both migration ledgers
and repeat the HTTPS smoke checks.

For the exhaustive prediction rollout, apply the pick prediction and official
decision migrations on each environment before starting the matching web and
worker releases. Give the web and Best Slips publisher roles `SELECT` on
`FixturePickPrediction` and `OfficialBestPickRevision`. Give the football
worker `SELECT, INSERT` on both tables. Use the actual environment-scoped role
names and the existing privileged grant procedure. Verify the two official
decision append-only triggers as well as the table constraints, indexes and
completed migration ledger. The existing cycle-operation grant covers the
frozen snapshot. The web release exposes the owner-only audit at
`/api/admin/predictions/official?fixtureId=<fixture-uuid>`. It returns recent
current revisions and the applicable frozen decision.

For `20261203123000_dump_safe_prediction_triggers`, save the nine existing
trigger definitions and replay cache order off-host for schema rollback. Apply
the overlay with the persistent MariaDB migration account. Verify that all nine
trigger bodies are compound and the cache update precedes the invalidation log
in `information_schema.TRIGGERS.ACTION_ORDER`. MariaDB 11.4 uses atomic trigger
replacement. Pause writers when applying the Prisma version on MySQL because it
uses separate drop and create statements. Keep row-data backup and restore
verification in the separate recovery process. [MariaDB overlay](../../prisma/mariadb/20261203123000_dump_safe_prediction_triggers.sql), [MariaDB trigger ordering and atomic DDL](https://mariadb.com/docs/server/server-usage/triggers-events/triggers/create-trigger).

For code recovery, package the earlier clean GitHub commit and run the same
commands with `--restore --commit <earlier-full-sha>`. The earlier commit must
be reachable from the current environment branches and its migration inventory
must verify against the current database. Qualify the restored build on staging
before production. Keep branch tips and database schema and records in place.
Investigate and repair any partially applied DDL before resuming deployment.

### Update hosted web settings

In the normal checkout, keep the three ignored files in `next-js/` aligned
with `.env.example`. Edit `.env.development` for local development,
`.env.test` for `test.goalhint.com`, or `.env.production` for
`goalhint.com`. Keep local worker overrides in the separate `.env.operations`
file. Each hosted account keeps its own private web file and approval register.
Leave server-held database URLs blank. The shared API-Football key is recorded
in the private profiles for the authorized operator. The hosted web sync keeps
football settings out of the hosted web files, and staging provider jobs remain
disabled.
Use `npm run env:check` to verify the local layouts and target labels without
displaying any values.

From `next-js/`, use the authorized VPS SSH agent and review a dry run before
applying. Use `--identity <path>` for a specific operator key. Supply `--key`
once per setting you want to update.

```sh
npm run env:sync -- --target staging --key YOOLA_SMS_SENDER
npm run env:sync -- --target staging --key YOOLA_SMS_SENDER --apply
```

Use `--target production` to select `.env.production` and the production
account. The dry run reports changes by key name and checks the active release,
environment and database. An `add` means the key has no explicit entry in the
hosted file. If the active release already uses the intended default, leave
the default in effect. A blank selected value preserves the server's setting.
To remove an optional override, preview and then apply
`--clear KEY`. Run `npm run env:sync -- --help` for the eligible web settings.
Keep Flutterwave settings in the private profile for the intended target. Use
sandbox credentials in development and staging and live credentials in production.
Flutterwave v3 card and supported international mobile checkout uses `GOAL_HINT_FLUTTERWAVE_SECRET_KEY` on the server. The
public and encryption key slots are optional. Treat every slot as
private. Hosted sync validates the public and secret key mode and requires the
webhook URL to be the target HTTPS origin with `/api/payments/flutterwave/webhook`.
It checks that staging and production use different webhook secrets. Configure
the matching URL and secret in the Flutterwave dashboard for each mode.
[Flutterwave authentication](https://developer.flutterwave.com/docs/authentication).

For automatic Best Slips, `env:sync` also accepts the server-only
`GOAL_HINT_MANAGE_BET_CODES_API_KEY` and the three booking credit settings.
The API credential remains in the hosted private/effective environment files and
is inherited by the paired publisher through the existing protected profile.
The daily and monthly application budgets allow zero to disable calls and cap
positive values at 3,000 credits. Keep staging budgets at zero. Production
budgets must fit inside the provider's current Scale allowance, with headroom
for any other use of the global key. The reserve setting must be a positive
integer. Review the key names in the dry-run output; the secret value is never
printed.

Follow the [payment market release gates](../../../implementation-docs/deployment-and-version-control.md#payment-market-release-gates)
before syncing `GOAL_HINT_FLUTTERWAVE_ACCOUNT_ID` for the target. Activate the
compatible application first. Check the release receipt before syncing the ID
because earlier builds reject unknown settings. Confirm HTTPS readiness again
after Passenger has restarted. One account per environment covers all countries.
Enable or suspend methods by country in **Admin → Settings → Payments**.
Leave credentials and callbacks in place for pending requests.

From `next-js/`, preview the relevant profile before applying it. Add `--apply`
to the command after reviewing the name-only changes.

```sh
npm run env:sync -- --target staging --key GOAL_HINT_FLUTTERWAVE_SECRET_KEY --key GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET --key GOAL_HINT_FLUTTERWAVE_WEBHOOK_URL
```

For production use `--target production` after confirming the release's checkout
prerequisites, the live merchant's collection and settlement setup, and the
production webhook registration. Check Privacy and Terms publication, an enabled
public support contact, paid access, and an active plan. Verify that an unsigned
request receives HTTP 401 from the webhook. Qualify staging with the actual
provider authorization step, webhook or return reconciliation, and a
server-verified entitlement grant. Merchant account and webhook readiness can
be checked without creating a live charge. A live test involves separate
authorization and the owner completing the provider's phone step.
Development can verify browser returns locally with a
sandbox key. To receive real development webhooks, use a separate HTTPS endpoint
and secret configured for that sandbox deployment.

Hosted database credentials, permissions, approval files and football worker
settings remain managed through their respective deployment procedures.

An apply updates the canonical file and its active copy under the release
lock, requests a Passenger restart, and verifies the public Matches page,
Matches API and Account session endpoint. The command holds the original
settings in memory during the operation and restores them after a recoverable
failure. If interrupted between writes, reconcile both copies with the reviewed
settings under the release lock and verify HTTPS before retrying.
The shared-host `--config-push` and `--config-pull` commands still refer to
the legacy host.

Apply the [expanded goal markets overlay](../../prisma/mariadb/20261113140000_expand_local_goal_markets.sql)
after verifying `20261111170100_local_goal_market_source` and its current check
constraints. Verify existing O/U 1.5 history and a new local forecast publication
and settlement in the isolated test database before enabling the production worker.

#### ShuleKeeper payment settings

| Private profile | Merchant account | ShuleKeeper callback URL |
| --- | --- | --- |
| `.env.test` | Sandbox | `https://test.goalhint.com/api/payments/shulekeeper/webhook` |
| `.env.production` | Live | `https://goalhint.com/api/payments/shulekeeper/webhook` |

Generate the merchant key under **Settings → Payment API key** and store it as
`GOAL_HINT_SHULEKEEPER_API_KEY`. Set the account's HTTPS URL and callback signing
key under **Settings → Payment callback**. The matching profile fields are
`GOAL_HINT_SHULEKEEPER_WEBHOOK_URL` and `GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET`.
Use a different API key and signing key for each account. Hosted sync validates
the complete configuration before enabling checkout and compares credentials
under both hosted release locks. [ShuleKeeper Payments merchant portal](https://payments.shulekeeper.com/).

Deploy the checkout release with its payment migrations. Keep
`GOAL_HINT_SHULEKEEPER_ENABLED=false` in the target profile while binding its
callback. Preview the private profile with the following command and add
`--apply` after reviewing the name-only changes. Use `--target production` to
select `.env.production`.

```sh
npm run env:sync -- --target staging --key GOAL_HINT_SHULEKEEPER_API_KEY --key GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET --key GOAL_HINT_SHULEKEEPER_WEBHOOK_URL
```

Verify that an unsigned POST to the target callback returns HTTP 401. Confirm
the merchant account matches the target. On production, check published Privacy
and Terms, an enabled public phone support contact, Paid Access On and an active
plan. Set `GOAL_HINT_SHULEKEEPER_ENABLED=true` in the target profile, then preview
and apply that key through `env:sync`. On staging, use an approved sandbox
payer to verify checkout, the merchant's signed callback and one access grant.
Replaying the same callback should leave one receipt and one grant. Record
actual settlement separately from webhook authentication and release checks.

To pause new ShuleKeeper charges, sync `GOAL_HINT_SHULEKEEPER_ENABLED=false`
while retaining the callback URL and signing key for existing requests.

### VPS live football worker

On `server2.goalhint.com`, the production account's crontab runs
`~/goal-hint-worker/private/football-only-cron.sh` every five minutes. The
launcher starts the worker only when it can take the lock. An active worker
continues across checks with a 24-hour runtime cap and graceful shutdown.
The production supervisor allows 180 seconds after its termination signal
before forcing a stop. A running database query or settlement transaction must
finish before the worker can exit, so inspect the shutdown-stage log when the
drain is delayed.
It reads the private `worker.env` and the active worker release's
approval register. The dedicated database user has football and job permissions
and requires TLS. The inspection release needs only approved reads. The
[historical grants](./football-history-retention-grants.sql) include changes
that are outside the inspection scope. Do not grant them for preview.
Before switching hosts, run the launcher with `--check` to
verify policy and the database connection without calling the provider. Disable
the former production worker before starting the new one. Staging provider jobs
remain disabled.

Keep `GOAL_HINT_HISTORY_IMPORT_ENABLED=false` when broad archive imports are
paused. The daily batch performs its own bounded forecast-history preparation
for the fixtures in its reporting date. It can seal a first pool while linked
forecasts finish, and the publisher retries incomplete coverage for that run. Enable
`GOAL_HINT_PRE_MATCH_BATCH_ENABLED=true` in the compatible football and
publisher profiles together. Hosted staging keeps provider workers disabled;
use isolated inputs for batch and publisher qualification.

For a release on the same host, verify the candidate with the existing
launcher's `--check`. Select its versioned directory atomically between Best
Slips publication slots. The deployment SSH session may see the worker lock
while the process is visible only in the host console. Before graceful
shutdown, verify its service account, Node entry point and exact release
directory, including the matching CageFS bind mount when applicable. The
existing cron starts the selected release after the old worker releases the
lock. Verify the new ready signal, attached pollers and the next paired
publication. Keep the prior worker release available for rollback. Resolve the
active release’s `node_modules` before pruning older packages, since compatible
releases can share one installed dependency directory.

The 15 December 2026 handoff stopped the exact worker PID, switched to
`4cd40920edcdab6b7aec924951e82f31ac566d74-production`, and restarted through the
existing launcher. The replacement reported `ready` with history imports off,
result and match-details pollers attached, and no post-handoff forecast-history
job creation.

When promoting a compatible release with the pre-match batch enabled, carry the
matching football and Best Slips launcher settings forward together. Check the
ordinary midnight through 02:30 Kampala supervision window and any dated
exception after changing the version selectors. The web release must support the
staged forecast embargo and the official decision versions the worker writes.
Before selecting the publisher, apply the [staged plan read grants](staged-best-slip-grants.sql)
to its dedicated database account and verify that it can read the accepted
forecast cohort for discovery retries.
[Batch operations](../../../implementation-docs/server-management-and-worker-optimization.md#pre-match-batch).

Use the repository's [publisher launcher](../../scripts/run-stored-publisher.sh)
at `~/goal-hint-slip-publisher/private/run-stored-publisher.sh`. The
`publisher-pairs` file in the same private directory has mode `0600` and one
reviewed pair per line, with the full football commit followed by the full
publisher commit. The launcher resolves the football `current` selector and
requires an explicit pair. Retain the compatible rollback pair and its
packages. A missing pair stops the launcher and records the selected revision.
Keeping the ordinary batch settings in the existing football `worker.env`
allows versioned workers to inherit those settings at startup.
The launcher removes the four site-only `GOAL_HINT_SHULEKEEPER_*` settings and
`GOAL_HINT_FLUTTERWAVE_ACCOUNT_ID` from the shared web profile before starting
the publisher runtime. The publisher does not consume either the site-only
ShuleKeeper integration or the Flutterwave merchant ID, and older paired
publisher releases may reject settings added by a newer web runtime. It writes
the filtered profile with mode `0600` in the private directory and removes it
when the invocation exits; do not filter publisher database, approval or
odds-rights settings. Keep the unfiltered web profile intact for site payment
processing.

Build publisher packages from the exact source commit with the pinned Prisma
generator, and include `src/server/generated/prisma`. Git archives omit this
ignored generated client. Keep `.goal-hint/owner-approvals.json` outside the
release and link `.goal-hint` to the approved private register used by the
active football release. Verify that the link resolves and the register file
is readable without printing its contents. Before adding a pair, import
`src/server/database/client.ts` under the deployed Node version with the
`react-server` condition, then run the candidate check and a staging-backed
read-only preflight. The launcher's `--check` proves the pair and source path;
it does not load the Prisma client, read approvals, connect to the database or
verify that a publication can complete.

Qualify the launcher with a separate staging fixture `HOME` and candidate
packages at the same relative paths. Run
`bash next-js/tests/hosted-publisher-launcher.test.sh` and then
`run-stored-publisher.sh --check FULL_FOOTBALL_COMMIT` against the staging
layout. Use staging-only TLS and approval settings for any application check.
Qualify forecast preparation, stored publishing and dated recovery with a
controlled clock and an isolated fixture database. The production-style
`--recover-day YYYY-MM-DD` option uses the existing lock and previews the
bounded date. Adding `--apply-plan PLAN_HASH` commits an approved recovery.

After staging qualification, install both verified packages and the private
pair file, then run the new launcher with `--check FULL_FOOTBALL_COMMIT` for the
candidate and `--check` for the active rollback pair. Install the new launcher
atomically outside the ordinary publishing window. Switch the football selector
under its existing drain procedure. Check `--check` again, then verify the
worker ready event and both pollers.

Retain the existing half-hour and 01:45 publisher invocations. Add the separate
02:36 Kampala audit to the production account's UTC crontab.

```cron
36 23 * * * /home/ghprod/goal-hint-slip-publisher/private/run-stored-publisher.sh --audit-window >>/home/ghprod/goal-hint-slip-publisher/private/publisher.log 2>&1
```

For an approved daytime rollout, use a separate hourly launcher entry and set
`GOAL_HINT_ROLLING_PUBLICATION_HOURS` to 1 or 3 on the paired runtime profiles.
The launcher checks the Kampala time before starting the process. The publisher
checks the configured cadence, rights and database time before selecting a
slip. Both paths use the existing publisher lock.

```cron
0 0-20 * * * /home/ghprod/goal-hint-slip-publisher/private/run-stored-publisher.sh --rolling-slot >>/home/ghprod/goal-hint-slip-publisher/private/publisher.log 2>&1
```

The audit reads the recent private publisher log and records a
`best-slips-window-audit` event. A completed publication or a legitimate
zero-candidate result succeeds. A missed window or missing terminal result
returns a nonzero status. The current source excludes band results from a different
parent publication day, and does not let band summaries override a deadline.
Production runs that audit correction from `7d817712`. Correlate the audit with the processing receipt,
sealed plan and actual append rows before closing the next overnight check.

For confirmed obsolete worker packages, run
[`prune-hosted-workers.py`](../../scripts/prune-hosted-workers.py) as the hosted
production account. Pass `--football FULL_COMMIT` or `--publisher FULL_COMMIT`
once per candidate. The default previews the selection. `--apply` rechecks
launcher references, package ownership and the worker and retention locks.
Both exact legacy tagged crons are required. Preview pins and legacy retention
release links protect their backing football packages. Unexpected cron entries,
malformed pins and unverified retention dependencies stop pruning. Keep any package used by the
current, shadow or fallback launchers.

The owner confirmed publication rights and authorized quota use on production.
`GOAL_HINT_FOOTBALL_EXISTING_PREPAID=true` uses the current direct prepaid term
with zero new spending. The worker verifies that the account has an active paid
plan and an expiry in the future. The private register records the owner's
authorization and the provider account status. The invoice total is unverified.

Keep the shared provider account's quota use on production. The local live
worker and `Goal Hint Football Archive` scheduled task are paused. Test worker
changes on staging with simulated responses. Check the production worker's
`~/goal-hint-worker/private/football.log` for `ready` and
`selection-scheduled`, then check the import receipts, result observations,
and published prediction revisions. Compare fresh quota dispatches in
production and staging when checking isolation.

On 13 November 2026 the first production selection committed with partial
coverage. Six reporting dates imported successfully. The 14 and 20 November
imports did not commit, so the run uses retained fixtures for those dates.
The public match API served a newly published revision and a score applied by
the results poller.

The production worker keeps a slot for daily selection so pending predictions
cannot delay fixture imports. With AI off, the provider-first forecast path
uses stored evidence and skips outbound preparation requests. Live score and
result polling uses the same quota ledger. On the current host, pre-match odds
collection and live details are enabled.

#### Historical import and live detail rollout

Apply the `20261113130000_football_history_import_status` [MariaDB overlay](../../prisma/mariadb/20261113130000_football_history_import_status.sql) on each isolated target before qualifying the worker. The web role needs `SELECT` on `FootballHistoryImportStatus`. The worker needs `SELECT` and `INSERT` on that table and `UPDATE` on `status`, `coverage` and `updatedAt`. Verify the worker's existing fixture, result and job grants plus `SELECT`/`INSERT` on `FootballHistorySourcePage` and `SELECT`/`INSERT`/`UPDATE` on `FootballHistoryDetailState` and `FixtureFacts`. The stored historical response pages use the recorded private-use terms.

Keep `GOAL_HINT_HISTORY_IMPORT_ENABLED=false` while historical imports are stopped under the owner-directed 730-day cleanup. The retention deployment installs the standalone daily cleanup at midnight `Africa/Kampala`; verify the active release, crontab entry and worker log before treating the policy as operational. Daily pre-match slip processing is separate from historical imports and requires `GOAL_HINT_PRE_MATCH_BATCH_ENABLED=true` together with `GOAL_HINT_COORDINATED_FOOTBALL_ENABLED=true` on a compatible production worker. Preflight the exact production database target, hand off the existing process through its lock, then verify a coordinated heartbeat with both live pollers attached. If the batch is intentionally disabled, disable coordinated mode too. Do not enable historical imports as part of this cleanup. Keep hosted staging's provider jobs disabled.

Check Admin Overview for counts at each stage of today's fixture coverage and for each historical phase's imported, remaining and unavailable coverage. An unknown count indicates that the stored receipts do not establish a total. Odds catalogs and prices use the existing rights and freshness gates. The historical job captures the available odds mapping when configured. Historical prices outside the provider's available pre-match window and historical in-play odds remain unavailable. The job resumes from persisted fixture, detail and reference receipts across restarts and quota resets.

## Paid access (066)

No deployment or activation is authorized by prompts 057–067. Overlay inventory includes `prisma/mariadb/20261019142209_subscriptions.sql` alongside analytics and existing goal-market/manifest overlays. Stop app and worker writes for verified DDL; check all nine InnoDB tables, checks/FKs and narrow grants before restarting. Preserve paid mode off and complete host checks plus OP-40 approval. See [user operations](../subscriptions.md).
