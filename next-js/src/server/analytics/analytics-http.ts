import "server-only";

import { ZodError } from "zod";
import { authCopy } from "../../i18n/messages/auth.ts";
import { breakdownKeys, collectPayloadSchema, parseReportParameters, analyticsRules, type AnalyticsReport, type BreakdownKey } from "../../domain/analytics.ts";
import { isBotUserAgent } from "../../domain/analytics-classify.ts";
import { analyticsDatasets, csvHeader, csvValue, formatDuration } from "../../domain/analytics-datasets.ts";
import { toCsv } from "../../domain/analytics-csv.ts";
import { parseDateRange, type InitialAnalyticsReport } from "../../domain/analytics-range.ts";
import { CalendarValidationError } from "../../domain/calendar.ts";
import { getDatabase, type DatabaseRuntime } from "../database/client.ts";
import { getAnalyticsConfig, type AnalyticsConfig } from "./analytics-config.ts";
import { createAdminAuth, type Admin, type AdminAuth } from "./analytics-auth.ts";
import { createAnalyticsCollector, createCollectLimiter, type AnalyticsCollector } from "./analytics-collector.ts";
import { createAnalyticsReporter, type AnalyticsReporter } from "./analytics-report.ts";
import { createAnalyticsRetention, isRetentionDays, type AnalyticsRetention } from "./analytics-retention.ts";
import { memberLoginPath, signedOutPath } from "../../domain/member-navigation.ts";
import { clientAddress, cookie, empty, isSameOrigin, json, privateHeaders, readCookie, readLimitedBody, redirect } from "../http/private-http.ts";
import { readMemberAdminSession } from "../members/member-admin-access.ts";
import { createMemberSessions, memberCookieName, type SessionVerificationOptions } from "../members/member-sessions.ts";
import { memberLogoutResponse, revokeLogoutSession } from "../members/member-logout.ts";

// Moved to the shared private helpers; re-exported so analytics callers are unchanged.
export { clientAddress, cookie, empty, isSameOrigin, json, privateHeaders, readCookie, readLimitedBody, redirect };

export type AnalyticsServices = Readonly<{
  config: AnalyticsConfig;
  database: DatabaseRuntime | null;
  auth: AdminAuth | null;
  collector: AnalyticsCollector | null;
  reporter: AnalyticsReporter | null;
  retention: AnalyticsRetention | null;
  limiter: ReturnType<typeof createCollectLimiter>;
}>;

export function createAnalyticsServices(config: AnalyticsConfig, database: DatabaseRuntime | null): AnalyticsServices {
  return Object.freeze({
    config, database,
    auth: database ? createAdminAuth({ database, config }) : null,
    collector: database && config.collecting ? createAnalyticsCollector({ database, config }) : null,
    reporter: database ? createAnalyticsReporter(database) : null,
    retention: database ? createAnalyticsRetention(database, { defaultDays: config.retentionDays }) : null,
    limiter: createCollectLimiter(),
  });
}

const processState = globalThis as typeof globalThis & { goalHintAnalytics?: Promise<AnalyticsServices> };

export function getAnalyticsServices(): Promise<AnalyticsServices> {
  processState.goalHintAnalytics ??= (async () => {
    const config = await getAnalyticsConfig();
    let database: DatabaseRuntime | null = null;
    // A site without the database capability still serves pages; analytics simply stays off.
    try { database = getDatabase(); } catch { database = null; }
    return createAnalyticsServices(config, database);
  })();
  return processState.goalHintAnalytics;
}

/** Dashboard privileges come only from the current authenticated account, never a legacy owner cookie. */
export async function readAdminSession(services: AnalyticsServices, memberToken: string | undefined, options?: SessionVerificationOptions): Promise<Admin | null> {
  const member = await readMemberAdminSession(services, memberToken, options);
  return member ? { username: `member-admin:${member.accountId}`, expiresAt: member.expiresAt, memberAccountId: member.accountId } : null;
}

export async function verifyAdminSession(services: AnalyticsServices, memberToken: string | undefined): Promise<Admin | null> {
  try { return await readAdminSession(services, memberToken); } catch { return null; }
}

export function requireAdmin(services: AnalyticsServices, request: Request): Promise<Admin | null> {
  return verifyAdminSession(services, readCookie(request, memberCookieName(services.config.production)));
}

function edgeLocation(config: AnalyticsConfig, headers: Headers) {
  const decode = (value: string | null) => { try { return value ? decodeURIComponent(value) : null; } catch { return null; } };
  if (config.geoSource === "cloudflare") return { country: headers.get("cf-ipcountry"), city: decode(headers.get("cf-ipcity")) };
  if (config.geoSource === "vercel") return { country: headers.get("x-vercel-ip-country"), city: decode(headers.get("x-vercel-ip-city")) };
  return null;
}

export function createCollectHandler(services: () => Promise<AnalyticsServices> = getAnalyticsServices) {
  return async function POST(request: Request): Promise<Response> {
    const { config, collector, limiter, retention } = await services();
    if (!collector) return empty(204);
    if (!isSameOrigin(request)) return empty(403);
    const headers = request.headers;
    // Browser privacy signals and administrator browsers are honoured on the server too, not only by the script.
    if (headers.get("sec-gpc") === "1" || headers.get("dnt") === "1") return empty(204);
    if (readCookie(request, config.cookies.session) !== undefined || readCookie(request, config.cookies.exclude) !== undefined) return empty(204);
    const userAgent = headers.get("user-agent");
    if (isBotUserAgent(userAgent)) return empty(204);
    if (Number(headers.get("content-length") ?? 0) > analyticsRules.maximumBodyBytes) return empty(413);
    const bytes = await readLimitedBody(request, analyticsRules.maximumBodyBytes);
    if (bytes === null) return empty(413);
    // Decoded exactly as request.text() would (BOM and invalid UTF-8 handling included).
    const body = await new Response(bytes).text();
    if (Buffer.byteLength(body, "utf8") > analyticsRules.maximumBodyBytes) return empty(413);
    let payload;
    try { payload = collectPayloadSchema.parse(JSON.parse(body)); } catch { return empty(400); }
    if (!limiter.allow(payload.sid, payload.events.length)) return empty(429);
    try {
      await collector.collect(payload, { userAgent: userAgent ?? "", mobileHint: headers.get("sec-ch-ua-mobile") === "?1" ? true
        : headers.get("sec-ch-ua-mobile") === "?0" ? false : null, host: headers.get("x-forwarded-host") ?? headers.get("host") ?? "",
        edge: edgeLocation(config, headers) });
    } catch { return empty(503); }
    retention?.maybePurge();
    return empty(204);
  };
}

/** Lets the consent banner appear only where collection is actually configured. Reveals no settings. */
export function createCollectStatusHandler(services: () => Promise<AnalyticsServices> = getAnalyticsServices) {
  return async function GET(): Promise<Response> {
    const { collector } = await services();
    return json({ enabled: collector !== null });
  };
}

/**
 * Sign-in outcomes for the owner audit trail (058 writes them). A refusal never carries the typed username or password.
 * It arrives only when the typed username is the owner's and the attempt was counted: each wrong password and the attempt
 * that started a lock. The username-wide limit then bounds refusals to about 50 an hour however many addresses send them;
 * other usernames, and attempts refused during a lock, write nothing.
 */
export type SignInAuditEvent =
  | Readonly<{ action: "sign-in" | "sign-out"; username: string }>
  | Readonly<{ action: "sign-in-refused"; reason: "invalid" | "locked" }>;
export type SignInOptions = Readonly<{
  audit?: ((event: SignInAuditEvent) => Promise<void> | void) | undefined;
}>;

/** An audit failure never blocks signing in or out. */
async function report(audit: SignInOptions["audit"], event: SignInAuditEvent) {
  try { await audit?.(event); } catch { /* Best effort. */ }
}

/** Old dashboard login endpoints retire credentials with a 303 to the shared account form. */
export function createLoginHandler() {
  return async function POST(request: Request): Promise<Response> {
    if (!isSameOrigin(request)) return empty(403);
    return redirect(memberLoginPath);
  };
}

export function createLogoutHandler(services: () => Promise<AnalyticsServices> = getAnalyticsServices,
  { audit }: SignInOptions = {}) {
  return async function POST(request: Request): Promise<Response> {
    if (!isSameOrigin(request)) return empty(403);
    const resolved = await services().catch(() => null);
    const config = resolved?.config ?? await getAnalyticsConfig();
    const token = readCookie(request, config.cookies.session);
    // The audit names whose session ended; reading it must not extend the session about to be deleted.
    const memberName = memberCookieName(config.production), memberToken = readCookie(request, memberName);
    const admin = audit && resolved ? await verifyAdminSession(resolved, memberToken) : null;
    const sessions = resolved?.database ? createMemberSessions({ database: resolved.database, config }) : null;
    const legacyRevoked = await revokeLogoutSession(token, resolved?.auth?.logout);
    const memberRevoked = await revokeLogoutSession(memberToken, sessions?.signOut);
    if (admin && memberRevoked) await report(audit, { action: "sign-out", username: admin.username });
    return memberLogoutResponse(request, signedOutPath, [cookie(config, config.cookies.session, "", 0),
      cookie(config, memberName, "", 0, "Lax")], memberRevoked && legacyRevoked);
  };
}

function reportProblem(error: unknown) {
  if (error instanceof ZodError || error instanceof RangeError || error instanceof CalendarValidationError) {
    return { status: 400, error: "invalid-query", message: error instanceof ZodError ? "Choose a valid period and filters." : error.message };
  }
  return { status: 503, error: "unavailable", message: "Analytics data is temporarily unavailable." };
}

function reportFailure(failure: unknown): Response {
  const { status, ...problem } = reportProblem(failure);
  return json(problem, status);
}

type Guarded = (context: { services: AnalyticsServices; reporter: AnalyticsReporter; request: Request }) => Promise<Response>;
function guarded(handler: Guarded, services: () => Promise<AnalyticsServices>) {
  return async (request: Request): Promise<Response> => {
    const resolved = await services();
    if (!resolved.reporter) return json({ error: "unavailable", message: "Analytics storage is not configured." }, 503);
    if (!(await requireAdmin(resolved, request))) return json({ error: "unauthorized", message: authCopy.analyticsLoginRequired }, 401);
    try { return await handler({ services: resolved, reporter: resolved.reporter, request }); } catch (error) { return reportFailure(error); }
  };
}

/** Parse and validate the period before any query runs: real dates, in order, at most three years. */
function reportQuery(parameters: URLSearchParams) {
  const query = parseReportParameters(parameters);
  parseDateRange(query.from, query.to);
  return query;
}

/** Used by the authorized owner page to start the same report while the dashboard streams. */
export async function readInitialAnalyticsReport(reporter: AnalyticsReporter | null, parameters: URLSearchParams): Promise<InitialAnalyticsReport> {
  if (!reporter) return { error: "Analytics storage is not configured." };
  try { return { report: await reporter.report(reportQuery(parameters)) }; }
  catch (failure) { return { error: reportProblem(failure).message }; }
}

export function createReportHandler(services: () => Promise<AnalyticsServices> = getAnalyticsServices) {
  return guarded(async ({ reporter, request }) => json(await reporter.report(reportQuery(new URL(request.url).searchParams))), services);
}

export function createLiveHandler(services: () => Promise<AnalyticsServices> = getAnalyticsServices) {
  return guarded(async ({ reporter }) => json(await reporter.live()), services);
}

const summaryRows = (report: AnalyticsReport) => {
  const labels: Record<keyof AnalyticsReport["summary"], [string, "count" | "percent" | "duration" | "decimal"]> = {
    visitors: ["Unique visitors", "count"], visits: ["Visits", "count"], pageviews: ["Page views", "count"],
    pagesPerVisit: ["Pages per visit", "decimal"], avgVisitMs: ["Avg. visit duration (seconds)", "duration"],
    bounceRate: ["Bounce rate (%)", "percent"], avgPageMs: ["Avg. time on page (seconds)", "duration"],
    conversions: ["Conversions", "count"], conversionRate: ["Conversion rate (%)", "percent"],
    newVisitors: ["New visitors", "count"], returningVisitors: ["Returning visitors", "count"],
  };
  return (Object.keys(labels) as (keyof typeof labels)[]).map((key) => {
    const [label, kind] = labels[key];
    const value = (summary: AnalyticsReport["summary"] | null) => summary ? csvValue(summary[key], kind) : null;
    return { metric: label, current: value(report.summary), previous: value(report.previous) };
  });
};

export function createExportHandler(services: () => Promise<AnalyticsServices> = getAnalyticsServices) {
  return guarded(async ({ reporter, request }) => {
    const parameters = new URL(request.url).searchParams;
    const dataset = parameters.get("dataset") ?? "";
    if (dataset !== "summary" && dataset !== "timeseries" && !(breakdownKeys as readonly string[]).includes(dataset)) {
      return json({ error: "invalid-query", message: "Unknown export dataset." }, 400);
    }
    const report = await reporter.report(reportQuery(parameters));
    let csv: string;
    if (dataset === "summary") {
      csv = toCsv([{ header: "Metric", value: (row) => row.metric }, { header: `${report.range.from} to ${report.range.to}`, value: (row) => row.current },
        { header: report.comparison ? `${report.comparison.from} to ${report.comparison.to}` : "Comparison", value: (row) => row.previous }], summaryRows(report));
    } else if (dataset === "timeseries") {
      csv = toCsv([{ header: report.range.granularity === "hour" ? "Hour (EAT)" : report.range.granularity === "week" ? "Week starting" : "Date",
        value: (row) => row.key }, { header: "Visitors", value: (row) => row.visitors }, { header: "Visits", value: (row) => row.visits },
      { header: "Page views", value: (row) => row.pageviews }, { header: "Bounce rate (%)", value: (row) => csvValue(row.bounceRate, "percent") },
      { header: "Avg. visit (seconds)", value: (row) => csvValue(row.avgVisitMs, "duration") }, { header: "Conversions", value: (row) => row.conversions }],
      report.series);
    } else {
      const definition = analyticsDatasets[dataset as BreakdownKey];
      csv = toCsv(definition.columns.map((column) => ({ header: csvHeader(column), value: (row: Record<string, unknown>) =>
        csvValue(row[column.key] as string | number | null, column.kind) })), report.breakdowns[dataset as BreakdownKey]);
    }
    const name = `goalhint-analytics-${dataset}-${report.range.from}-to-${report.range.to}.csv`;
    return new Response(csv, { headers: { ...privateHeaders, "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"` } });
  }, services);
}

export function createSettingsHandlers(services: () => Promise<AnalyticsServices> = getAnalyticsServices) {
  async function describe(resolved: AnalyticsServices, request: Request) {
    const retention = await resolved.retention!.state();
    return { retention, retentionChoices: analyticsRules.retentionChoices, collecting: resolved.config.collecting,
      geoSource: resolved.config.geoSource, usingDevelopmentCredentials: resolved.config.usingDevelopmentCredentials,
      browserExcluded: readCookie(request, resolved.config.cookies.exclude) !== undefined,
      sessionIdle: formatDuration(analyticsRules.sessionIdleMs) };
  }
  return {
    GET: guarded(async ({ services: resolved, request }) => json(await describe(resolved, request)), services),
    POST: guarded(async ({ services: resolved, request }) => {
      if (!isSameOrigin(request)) return json({ error: "forbidden", message: "Cross-site requests are refused." }, 403);
      let body: { action?: unknown; days?: unknown };
      try { body = await request.json(); } catch { return json({ error: "invalid-query", message: "Send a JSON body." }, 400); }
      if (body.action === "retention") {
        if (!isRetentionDays(body.days)) return json({ error: "invalid-query", message: "Retention must be 1-1095 whole days." }, 400);
        await resolved.retention!.setRetentionDays(body.days);
        // Purge first so the response reports the purge that just ran.
        const purged = await resolved.retention!.purge();
        return json({ ...(await describe(resolved, request)), purged });
      }
      if (body.action === "purge") {
        const purged = await resolved.retention!.purge();
        return json({ ...(await describe(resolved, request)), purged });
      }
      return json({ error: "invalid-query", message: "Unknown settings action." }, 400);
    }, services),
  };
}
