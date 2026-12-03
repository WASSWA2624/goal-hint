import "server-only";

import { Zip, ZipDeflate, strToU8 } from "fflate";
import { z } from "zod";
import { emptyUserDirectoryQuery, parseUserDirectoryQuery, type UserDirectoryQuery } from "../../domain/user-directory.ts";
import { authCopy } from "../../i18n/messages/auth.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { json, privateHeaders } from "../http/private-http.ts";
import { activeMemberSessionFilter } from "../members/member-sessions.ts";
import { type AdminContext, readJsonBody } from "./admin-http.ts";
import { invalidAction, storageUnavailable } from "./codes-http.ts";
import { periodSourceLabel } from "./user-access.ts";
import { userDirectoryWhere } from "./user-directory.ts";

const xlsxMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const worksheetNamespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageNamespace = "http://schemas.openxmlformats.org/package/2006";
const worksheetRowLimit = 1_048_576;
const pageSize = 200;
const headers = ["Phone number", "Phone ownership", "Account status", "Registered (UTC)", authCopy.lastLoginUtc, "Active devices", "Access"];
type ExportRow = readonly (string | number)[];
const exportInput = z.discriminatedUnion("scope", [
  z.strictObject({ scope: z.literal("selected"), accountIds: z.array(z.uuid().transform(id => id.toLowerCase())).min(1) }),
  z.strictObject({ scope: z.literal("filtered"), query: z.unknown() }),
  z.strictObject({ scope: z.literal("all") }),
]);

const xml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const timestamp = (value: Date) => value.toISOString().slice(0, 19).replace("T", " ");

function rowXml(values: ExportRow, index: number) {
  const cells = values.map((value, column) => {
    const ref = `${String.fromCharCode(65 + column)}${index}`;
    return typeof value === "number" ? `<c r="${ref}"><v>${value}</v></c>`
      : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  });
  return `<row r="${index}">${cells.join("")}</row>`;
}

function readBatch(database: DatabaseRuntime, where: Prisma.MemberAccountWhereInput, at: Date) {
  return database.query(client => client.memberAccount.findMany({ where, orderBy: { id: "asc" }, take: pageSize,
    select: { id: true, phone: true, phoneVerifiedAt: true, blockedAt: true, erasedAt: true, createdAt: true, lastSignInAt: true, paidAccessOverride: true,
      _count: { select: { sessions: { where: activeMemberSessionFilter(at) } } },
      codes: { where: { revokedAt: null, startsAt: { lte: at }, endsAt: { gt: at } },
        orderBy: [{ endsAt: "desc" }, { id: "desc" }], take: 1,
        select: { source: true, paymentSubmissionId: true, amountReceivedUgx: true, endsAt: true } },
    },
  }));
}

/** Traverse the complete export scope in bounded database reads with a fixed time reference. */
async function* exportRows(database: DatabaseRuntime, query: UserDirectoryQuery, ids: readonly string[] | undefined,
  at: Date, paidAccessOff: boolean, signal: AbortSignal) {
  const filter = userDirectoryWhere(query, at);
  let after: string | undefined, offset = 0;
  for (;;) {
    signal.throwIfAborted();
    const where: Prisma.MemberAccountWhereInput = ids
      ? { id: { in: ids.slice(offset, offset + pageSize) } }
      : after ? { AND: [filter, { id: { gt: after } }] } : filter;
    const rows = await readBatch(database, where, at);
    signal.throwIfAborted();
    yield rows.map<ExportRow>(row => {
      const current = row.codes[0];
      const access = paidAccessOff && !row.paidAccessOverride && !row.blockedAt && !row.erasedAt ? "Paid Access is off"
        : current ? `${periodSourceLabel(current)} until ${timestamp(current.endsAt)} UTC` : "No current access";
      return [row.phone ? `+${row.phone}` : "", row.phoneVerifiedAt ? `Verified at ${timestamp(row.phoneVerifiedAt)} UTC`
        : row.phone ? "Unverified" : "Not available", row.erasedAt ? "Erased" : row.blockedAt ? "Blocked" : "Open",
      timestamp(row.createdAt), timestamp(row.lastSignInAt), row._count.sessions, access];
    });
    offset += pageSize;
    if (ids ? offset >= ids.length : rows.length < pageSize) return;
    after = rows.at(-1)?.id;
  }
}

function addXml(zip: Zip, name: string, value: string) {
  const file = new ZipDeflate(name);
  zip.add(file);
  file.push(strToU8(value), true);
}

function addWorkbook(zip: Zip, sheetCount: number) {
  const sheets = Array.from({ length: sheetCount }, (_, index) => index + 1);
  const sheetPath = (index: number) => `worksheets/sheet${index}.xml`;
  addXml(zip, "[Content_Types].xml", `<Types xmlns="${packageNamespace}/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
    ${sheets.map(i => `<Override PartName="/xl/${sheetPath(i)}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}
    </Types>`);
  addXml(zip, "_rels/.rels", `<Relationships xmlns="${packageNamespace}/relationships">
    <Relationship Id="rId1" Type="${relationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  addXml(zip, "xl/workbook.xml", `<workbook xmlns="${worksheetNamespace}" xmlns:r="${relationships}"><sheets>
    ${sheets.map(i => `<sheet name="${i === 1 ? "Users" : `Users ${i}`}" sheetId="${i}" r:id="rId${i}"/>`).join("")}</sheets></workbook>`);
  addXml(zip, "xl/_rels/workbook.xml.rels", `<Relationships xmlns="${packageNamespace}/relationships">
    ${sheets.map(i => `<Relationship Id="rId${i}" Type="${relationships}/worksheet" Target="${sheetPath(i)}"/>`).join("")}</Relationships>`);
}

function workbook(batches: AsyncGenerator<ExportRow[]>, abort: AbortController): ReadableStream<Uint8Array> {
  let zip: Zip, sheet: ZipDeflate, index = 0, sheetCount = 0, emitted = false, done = false;
  function nextSheet() {
    sheet = new ZipDeflate(`xl/worksheets/sheet${++sheetCount}.xml`);
    zip.add(sheet);
    index = 1;
    const widths = [21, 33, 18, 24, 24, 16, 57];
    sheet.push(strToU8(`<worksheet xmlns="${worksheetNamespace}"><cols>${widths.map((width, column) =>
      `<col min="${column + 1}" max="${column + 1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>${rowXml(headers, index)}`));
  }
  function closeSheet() { sheet.push(strToU8("</sheetData></worksheet>"), true); }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      zip = new Zip((error, chunk, final) => {
        if (error) { done = true; controller.error(error); return; }
        if (chunk.length) { emitted = true; controller.enqueue(chunk); }
        if (final) { done = true; controller.close(); }
      });
      nextSheet();
    },
    async pull(controller) {
      emitted = false;
      try {
        while (!done && !emitted) {
          const batch = await batches.next();
          abort.signal.throwIfAborted();
          if (batch.done) {
            closeSheet();
            addWorkbook(zip, sheetCount);
            zip.end();
            return;
          }
          let start = 0;
          while (start < batch.value.length) {
            if (index === worksheetRowLimit) { closeSheet(); nextSheet(); }
            const end = Math.min(start + worksheetRowLimit - index, batch.value.length);
            sheet.push(strToU8(batch.value.slice(start, end).map(row => rowXml(row, ++index)).join("")));
            start = end;
          }
        }
      } catch {
        if (!done) controller.error(new Error("Users export could not be completed."));
        done = true;
        zip.terminate();
      }
    },
    cancel() { done = true; abort.abort(); zip.terminate(); },
  });
}

export async function exportUsers({ request, services }: AdminContext): Promise<Response> {
  const database = services.database;
  if (!database) return storageUnavailable();
  const read = await readJsonBody(request, 4_194_304);
  if ("refusal" in read) return read.refusal;
  const parsed = exportInput.safeParse(read.body);
  if (!parsed.success) return invalidAction();
  const input = parsed.data;
  const query = input.scope === "filtered" ? parseUserDirectoryQuery(input.query) : emptyUserDirectoryQuery;
  if (!query) return invalidAction();
  const ids = input.scope === "selected" ? [...new Set(input.accountIds)].sort() : undefined;
  const at = new Date();
  try {
    const settings = await database.query(client => client.subscriptionSettings.findUnique({ where: { id: 1 }, select: { paywallMode: true } }));
    const filename = `goalhint-users-${input.scope}-${at.toISOString().slice(0, 10)}.xlsx`;
    const abort = new AbortController();
    const signal = AbortSignal.any([request.signal, abort.signal]);
    return new Response(workbook(exportRows(database, query, ids, at, settings?.paywallMode === "off", signal), abort), { headers: {
      ...privateHeaders, "Content-Type": xlsxMime, "Content-Disposition": `attachment; filename="${filename}"`,
    } });
  } catch {
    return json({ message: "Users could not be exported. Try again." }, 503);
  }
}
