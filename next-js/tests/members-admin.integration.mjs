import assert from "node:assert/strict";
import { randomUUID,createHash } from "node:crypto";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { emptyUserDirectoryQuery, userDirectoryPageSize } from "../src/domain/user-directory.ts";
import {createUsers,revenueBounds,userDeviceId} from "../src/server/admin/users.ts";
import { createUserHandlers } from "../src/server/admin/users-http.ts";
import { readUserDirectory } from "../src/server/admin/user-directory.ts";
import { exportUsers } from "../src/server/admin/user-export.ts";
import { createSettingsHandlers } from "../src/server/admin/settings-http.ts";
import {createMembersPurge} from "../src/server/members/purge.ts";
import {createAccessCodes,newReference,newSalt,hashCode,generateCode} from "../src/server/members/access-codes.ts";
import {createAuthenticatedTestSessions as createMemberSessions} from "./helpers/member-fixtures.mjs";
import {createPayments} from "../src/server/members/payments.ts";
import {createPaymentReview} from "../src/server/admin/payment-review.ts";
import {takeMemberLimit} from "../src/server/members/rate-limit.ts";
import { createMemberSessionHandler } from "../src/server/members/member-auth-http.ts";
import { memberTokenHash } from "../src/server/members/member-sessions.ts";
import { createSettingsService } from "../src/server/members/settings.ts";
import {paidDatabase} from "./helpers/paid-database.mjs";
import {jpeg} from "./helpers/payment-fixtures.mjs";
import {silentPaymentNotifications} from "./helpers/payment-notification-fixtures.mjs";

test("only the authenticated owner settings response shows the saved business receipt email", { timeout: 180_000 }, async t => {
  const fixture = await paidDatabase();
  t.after(() => fixture.close());
  const { database } = fixture;
  const service = createSettingsService(database, { environment: null });
  const { GET, POST } = createSettingsHandlers({ service: () => service });
  const url = "http://localhost:3000/api/admin/settings";
  const access = { owner: { username: "owner" }, services: { database, auth: {
    confirmPassword: async (_username, password) => ({ status: password === "synthetic owner passphrase" ? "confirmed" : "invalid" }),
  } } };
  const verifiedAccess = { ...access, owner: { ...access.owner, memberAccountId: randomUUID() } };
  const save = (businessReceiptEmail, password, context = access) => POST({ ...context, request: new Request(url, { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "save", changes: { businessReceiptEmail }, password }) }) });
  const read = (context = access, handler = GET) => handler({ ...context, request: new Request(url) });
  const stored = () => database.query(client => client.subscriptionSettings.findUnique({ where: { id: 1 },
    select: { businessReceiptEmail: true, paymentNumbersChangedAt: true } }));

  const firstAddress = "business-receipts@example.test", replacement = "replacement-receipts@example.test";
  const unset = await (await read(verifiedAccess)).json();
  assert.equal(unset.businessReceiptEmailConfigured, false);
  assert.equal(unset.businessReceiptEmail, null);
  const refused = await save(firstAddress);
  assert.equal(refused.status, 403);
  assert.deepEqual((await refused.json()).fields, ["businessReceiptEmail"]);
  assert.equal(await stored(), null);
  assert.equal((await save(firstAddress, "wrong synthetic password")).status, 403);
  assert.equal(await stored(), null);
  const checkSaved = async (response, email, authorized) => {
    assert.equal(response.status, 200);
    const reply = await response.json();
    assert.equal(reply.businessReceiptEmailConfigured, true);
    assert.deepEqual(reply.changed, ["businessReceiptEmail"]);
    assert.equal(reply.businessReceiptEmail, authorized ? email : undefined);
    assert.equal(JSON.stringify(reply.settings).includes(email), false);
    assert.deepEqual(await stored(), { businessReceiptEmail: email, paymentNumbersChangedAt: null });
  };
  await checkSaved(await save(` ${firstAddress} `, "synthetic owner passphrase"), firstAddress, false);
  assert.equal((await save("invalid", "synthetic owner passphrase")).status, 400);
  assert.equal((await stored()).businessReceiptEmail, firstAddress);
  await checkSaved(await save(replacement, undefined, verifiedAccess), replacement, true);

  const reloaded = createSettingsService(database, { environment: null });
  const readReloaded = createSettingsHandlers({ service: () => reloaded }).GET;
  const response = await read(verifiedAccess, readReloaded);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const view = await response.json();
  assert.equal(view.businessReceiptEmailConfigured, true);
  assert.equal(view.businessReceiptEmail, replacement);
  assert.equal(JSON.stringify(view.settings).includes(replacement), false);
  for (const redacted of [await (await read(access, readReloaded)).json(), await reloaded.overview(), await reloaded.currentFresh()]) {
    assert.equal(Object.hasOwn(redacted, "businessReceiptEmail"), false);
    assert.equal(JSON.stringify(redacted).includes(replacement), false);
  }
  const audits = await database.query(client => client.ownerAuditEvent.findMany({ where: { action: "settings_changed" },
    select: { details: true }, orderBy: { id: "asc" } }));
  assert.deepEqual(audits.map(({ details }) => details.changes.businessReceiptEmail), [{ from: false, to: true }, { from: true, to: true }]);
  for (const email of [firstAddress, replacement]) assert.equal(JSON.stringify(audits).includes(email), false);
});

const DAY=86400000,HOUR=3600000;

test("active free trial scope survives SQL pagination and filtered Excel export with Paid Access off", { timeout: 180_000 }, async t => {
  const fixture = await paidDatabase();
  t.after(() => fixture.close());
  const { database, config } = fixture;
  const now = Date.now(), at = new Date(now), expires = new Date(now + HOUR), planId = randomUUID();
  const accounts = Array.from({ length: userDirectoryPageSize + 4 }, (_, index) => ({
    id: randomUUID(), phone: `256715000${100 + index}`, createdAt: at, lastSignInAt: new Date(now - index),
  }));
  const excluded = accounts.splice(-3);
  const [blocked, erased, expired] = excluded;
  blocked.blockedAt = at;
  erased.erasedAt = at;
  erased.phone = null;

  const period = (account, index, overrides = {}) => {
    const reference = index.toString(36).padStart(4, "0");
    return { id: randomUUID(), accountId: account.id, reference, source: "trial", planName: "Free trial",
      codeSalt: new Uint8Array(16), codeHash: createHash("sha256").update(reference).digest("hex"), durationDays: 2,
      priceUgx: 0, amountReceivedUgx: 0, createdAt: at, createdBy: "system:fixture", activatedAt: at, startsAt: at, endsAt: expires, ...overrides };
  };
  const allAccounts = [...accounts, ...excluded];
  await database.query(async client => {
    await client.subscriptionSettings.create({ data: { id: 1, paywallMode: "off", updatedAt: at, updatedBy: "owner" } });
    await client.subscriptionPlan.create({ data: { id: planId, name: "Weekly", durationDays: 7, priceUgx: 5000, active: true,
      sortOrder: 0, createdAt: at, updatedAt: at } });
    await client.memberAccount.createMany({ data: allAccounts });
    await client.accessCode.createMany({ data: [
      ...allAccounts.map((account, index) => period(account, index, account === expired ? { startsAt: new Date(now - HOUR), endsAt: at } : {})),
      period(accounts[0], allAccounts.length, { source: "manual", planId, planName: "Weekly", durationDays: 7,
        priceUgx: 5000, amountReceivedUgx: 5000, startsAt: expires, endsAt: new Date(+expires + 7 * DAY) }),
    ] });
  });

  const filter = { ...emptyUserDirectoryQuery, status: "open", access: "active-trial", search: "0715000" };
  const first = await readUserDirectory(database, filter, 1, now);
  assert.deepEqual([first.total, first.pages, first.accounts.length], [accounts.length, 2, userDirectoryPageSize]);
  assert.equal(first.accounts[0].trialEndsAt, expires.toISOString(), "queued paid access leaves the active trial expiry in scope");
  const context = (path, body) => ({ services: { database, config }, owner: { username: "owner" },
    request: new Request(`http://synthetic.local${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  const { id, lastSignInAt } = first.accounts.at(-1);
  const nextResponse = await createUserHandlers().POST(context("/api/admin/users", { ...filter, page: 2, after: { id, lastSignInAt } }));
  assert.equal(nextResponse.status, 200);
  const next = await nextResponse.json();
  assert.deepEqual(next.accounts.map(account => account.id), [accounts.at(-1).id]);
  assert.equal(next.hasMore, false);

  const exported = await exportUsers(context("/api/admin/users/export", { scope: "filtered", query: filter }));
  assert.equal(exported.status, 200);
  assert.equal(exported.headers.get("cache-control"), "no-store");
  const files = unzipSync(new Uint8Array(await exported.arrayBuffer()));
  const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  assert.equal([...sheet.matchAll(/<row r=/gu)].length, accounts.length + 1);
  const exportedPhones = new Set([...sheet.matchAll(/>\+(\d+)<\/t>/gu)].map(([, phone]) => phone));
  assert.deepEqual(exportedPhones, new Set(accounts.map(account => account.phone)));
  assert.ok(exportedPhones.has(accounts.at(-1).phone), "the export includes the trial beyond the initially loaded rows");
  assert.match(sheet, /Paid Access is off/u);
});

test("user management, accounting and retention on restricted MySQL",{timeout:180000},async t=>{
 const f=await paidDatabase();t.after(()=>f.close());const{database:db,config}=f;
 const base=Date.parse("2026-11-11T21:30:00Z");let clock=base,n=1000;const now=()=>clock;
 const codes=createAccessCodes({database:db,config,now,notifications:silentPaymentNotifications}),sessions=createMemberSessions({database:db,config,now}),payments=createPayments({database:db,config,now}),review=createPaymentReview(db,now,{notifications:silentPaymentNotifications}),members=createUsers(db,now,config),purge=createMembersPurge(db,now);
 const planId=randomUUID();await db.query(tx=>tx.subscriptionSettings.create({data:{id:1,paywallMode:"on",mtnEnabled:true,mtnNumber:"256700000901",mtnName:"TEST",airtelEnabled:true,airtelNumber:"256700000902",airtelName:"TEST",paymentNumbersChangedAt:new Date(base),updatedAt:new Date(base),updatedBy:"owner"}}));await db.query(tx=>tx.subscriptionPlan.create({data:{id:planId,name:"Weekly",durationDays:7,priceUgx:5000,active:true,sortOrder:0,createdAt:new Date(base),updatedAt:new Date(base)}}));
 async function member(){const r=await sessions.signIn(`25670000${++n}`,"unknown");return sessions.verify(r.token);}
 async function manual(who,amount=3000){const r=await codes.manual({phone:who.phone,planId,amountReceivedUgx:amount,note:"Synthetic code"},"owner");assert.equal(r.status,"created");return r.grant;}
 async function report(who,tid=`TEST${++n}`){const r=await payments.submit(who,{planId,payerPhone:who.phone,network:"mtn",transactionId:tid,amount:5000,accepted:true},jpeg());assert.equal(r.status,"saved");return db.query(tx=>tx.paymentSubmission.findUniqueOrThrow({where:{reference:r.reference.slice(1)}}));}
 const fields=(id,amount=5000,network="mtn")=>({network,transactionRef:id,planId,amountReceivedUgx:amount});
 const summary = async () => (await members.overview()).subscriptionSummary;
 await t.test("Kampala period totals count distinct paid subscribers alongside cash receipts", async subtest => {
  subtest.after(() => { clock = base; });
  const bounds = revenueBounds(base);
  assert.equal(bounds.today.toISOString(), "2026-11-11T21:00:00.000Z");
  assert.equal(bounds.week.toISOString(), "2026-11-08T21:00:00.000Z");
  assert.equal(bounds.month.toISOString(), "2026-10-31T21:00:00.000Z");

  assert.deepEqual(await summary(), {
    today: { subscribers: 0, revenue: 0 }, week: { subscribers: 0, revenue: 0 }, month: { subscribers: 0, revenue: 0 },
  });

  clock = +bounds.today - 1;
  const a = await member(), p = await report(a, "FORMREVENUE");
  const b = await member();
  const ownerPayment = await codes.manual({ phone: b.phone, planId, network: "airtel", transactionRef: "OWNERREVENUE",
    amountReceivedUgx: 7000, note: "Synthetic owner payment" }, "owner");
  assert.equal(ownerPayment.status, "created");
  assert.deepEqual(await summary(), {
    today: { subscribers: 1, revenue: 7000 }, week: { subscribers: 1, revenue: 7000 }, month: { subscribers: 1, revenue: 7000 },
  });
  clock = +bounds.today;
  assert.deepEqual(await summary(), {
    today: { subscribers: 0, revenue: 0 }, week: { subscribers: 1, revenue: 7000 }, month: { subscribers: 1, revenue: 7000 },
  });
  assert.equal((await codes.approvePayment(p.id, fields("FORMREVENUE"), "owner")).status, "created");
  assert.deepEqual(await summary(), {
    today: { subscribers: 1, revenue: 5000 }, week: { subscribers: 2, revenue: 12000 }, month: { subscribers: 2, revenue: 12000 },
  });

  clock = base;
  const c=await member(),r=await manual(c);
  // Seed a historical reissue: issuing user codes is retired, but its accounting history remains supported.
  await db.transaction(async tx=>{const original=await tx.accessCode.findUniqueOrThrow({where:{id:r.id}}),salt=newSalt(),id=randomUUID();
   await tx.accessCode.create({data:{...original,id,reference:newReference().slice(2),codeSalt:salt,codeHash:hashCode(salt,generateCode()),source:"reissue",amountReceivedUgx:null}});
   await tx.accessCode.update({where:{id:r.id},data:{revokedAt:new Date(clock),revokedReason:"reissued",replacedById:id}});});
  const moved=await codes.changeNumber(c.accountId,{newPhone:`25670000${++n}`,verifiedBy:"payment-details"},"owner");assert.equal(moved.status,"created");
  const d=await member(),reversed=await report(d,"REVERSEREVENUE");await codes.approvePayment(reversed.id,fields("REVERSEREVENUE",6000),"owner");await codes.reversePayment(reversed.id,"network-reversal","owner");
  // A historical automatic-trial period is accounting data, never an owner queue action.
  const trial=await member(),trialAt=new Date(clock);
  await db.query(tx=>tx.accessCode.create({data:{id:randomUUID(),accountId:trial.accountId,codeSalt:new Uint8Array(16),
   codeHash:createHash("sha256").update("synthetic-free-trial").digest("hex"),reference:"TRAL",source:"trial",planName:"Free trial",durationDays:2,
   priceUgx:0,amountReceivedUgx:0,createdAt:trialAt,createdBy:"system:registration",activatedAt:trialAt,startsAt:trialAt,endsAt:new Date(clock+2*DAY)}}));
  clock=Date.parse("2026-11-05T21:30:00Z");await manual(await member(),2000);clock=base;
  await db.query(tx=>tx.ownerAuditEvent.create({data:{at:new Date(base),actor:"system",action:"uploads_busy",targetType:"payment",targetId:"ceiling",details:{}}}));
  const atSnapshot = {
    today: { subscribers: 2, revenue: 8000 }, week: { subscribers: 3, revenue: 15000 }, month: { subscribers: 4, revenue: 17000 },
  };
  assert.deepEqual(await summary(), atSnapshot);
  const v=await members.overview();assert.equal(v.active,4);assert.equal(v.trials,1);assert.equal(v.busy,1);assert.equal(v.creditHeld,2000);assert.equal(v.creditOwed,0);

  clock = base + 1;
  const buyer = await member();
  const topUp = await payments.submit(buyer, { purpose: "topup", topUpUgx: 6000, payerPhone: buyer.phone,
    network: "mtn", transactionId: "TOPUPREVENUE", accepted: true }, jpeg());
  assert.equal(topUp.status, "saved");
  const topUpRow = await db.query(tx => tx.paymentSubmission.findUniqueOrThrow({ where: { reference: topUp.reference.slice(1) } }));
  assert.equal((await codes.approvePayment(topUpRow.id, { network: "mtn", transactionRef: "TOPUPREVENUE", amountReceivedUgx: 5000 }, "owner")).status, "credited");
  await manual(a, 1000);

  clock = base;
  assert.deepEqual(await summary(), atSnapshot, "cash recorded after the snapshot is excluded");
  clock = base + 1;
  const afterSnapshot = {
    today: { subscribers: 2, revenue: 14000 }, week: { subscribers: 3, revenue: 21000 }, month: { subscribers: 4, revenue: 23000 },
  };
  assert.deepEqual(await summary(), afterSnapshot, "the later snapshot includes both new cash entries");
  assert.equal((await codes.purchaseWithCredit(buyer, { planId, requestKey: randomUUID(), accepted: true })).status, "created");
  assert.deepEqual(await summary(), {
    today: { subscribers: 3, revenue: 14000 }, week: { subscribers: 4, revenue: 21000 }, month: { subscribers: 5, revenue: 23000 },
  }, "a credit purchase adds a subscriber without adding cash revenue");
 });
 await t.test("one activity query handles coincident Kampala period starts", async subtest => {
  subtest.after(() => { clock = base; });
  clock = Date.parse("2027-01-31T21:00:00Z");
  await manual(await member(), 4000);

  const inspectSummary = at => db.query(async tx => {
    const activityQueries = subtest.mock.fn((...args) => tx.$queryRaw(...args));
    const observedMembers = createUsers({ query: operation => operation({
      paymentSubmission: tx.paymentSubmission, accessCode: tx.accessCode, ownerAuditEvent: tx.ownerAuditEvent,
      $queryRaw: activityQueries,
    }) }, () => Date.parse(at), config);
    const { subscriptionSummary } = await observedMembers.overview();
    const calls = activityQueries.mock.calls.filter(({ arguments: [sql] }) => sql[0].includes("WITH SubscriptionActivity AS"));
    assert.equal(calls.length, 1);
    return subscriptionSummary;
  });

  assert.deepEqual(await inspectSummary("2026-11-09T08:00:00Z"), {
    today: { subscribers: 0, revenue: 0 }, week: { subscribers: 0, revenue: 0 }, month: { subscribers: 1, revenue: 2000 },
  });
  assert.deepEqual(await inspectSummary("2027-02-01T08:00:00Z"), {
    today: { subscribers: 1, revenue: 4000 }, week: { subscribers: 1, revenue: 4000 }, month: { subscribers: 1, revenue: 4000 },
  });
 });
 await t.test("signed-in devices, blocking and erasure preserve accounting while removing personal data",async()=>{
  const who=await member();await manual(who);const accepted=await sessions.signIn(who.phone,"unknown");assert.ok(await sessions.verify(accepted.token));
  assert.equal((await members.detail(who.accountId)).devices.length,2);
  await db.query(async tx=>{
   await tx.memberAccount.update({where:{id:who.accountId},data:{ownerNote:"Synthetic historical private note"}});
   await tx.ownerAuditEvent.create({data:{at:new Date(clock),actor:"owner",action:"member_note_changed",accountId:who.accountId,
    targetType:"member",targetId:who.accountId,details:{length:33}}});
  });
  assert.equal((await members.action(who.accountId,"note","Synthetic replacement note","owner")).status,"invalid");
  assert.equal("ownerNote" in await members.detail(who.accountId),false);
  assert.equal((await members.action(who.accountId,"block",who.phone,"owner")).status,"invalid");
  assert.equal((await members.action(who.accountId,"block","Synthetic reason","owner")).status,"saved");assert.equal(await db.query(tx=>tx.memberSession.count({where:{accountId:who.accountId}})),0);assert.equal(await sessions.verify(accepted.token),null);assert.equal((await members.action(who.accountId,"unblock","Verified","owner")).status,"saved");
  const newSession=await sessions.signIn(who.phone,"unknown"),fresh=await sessions.verify(newSession.token);const p=await report(fresh,"ERASEMETADATA");await codes.approvePayment(p.id,fields("ERASEMETADATA"),"owner");
  assert.equal((await members.action(who.accountId,"erase",undefined,"owner")).status,"saved");const detail=await members.detail(who.accountId);assert.equal(detail.phone,null);assert.ok(detail.erasedAt);assert.equal(detail.devices.length,0);assert.equal(await review.screenshot(p.id),null);
  assert.equal(await db.query(async tx=>(await tx.memberAccount.findUniqueOrThrow({where:{id:who.accountId},select:{ownerNote:true}})).ownerNote),null);
  const kept=await db.query(tx=>tx.paymentSubmission.findUniqueOrThrow({where:{id:p.id}}));assert.equal(kept.payerPhone,null);assert.equal(kept.rejectText,null);assert.equal(kept.amountReceivedUgx,5000);assert.equal(kept.transactionRef,"ERASEMETADATA");assert.equal(kept.planName,"Weekly");assert.equal(await db.query(tx=>tx.accessCode.count({where:{accountId:who.accountId,note:{not:null}}})),0);
  const audit=await members.audit();for(const action of ["member_note_changed","member_blocked","member_unblocked","member_erased"])assert.ok(audit.some(r=>r.action===action));assert.ok(!JSON.stringify(audit).includes(who.phone));assert.doesNotMatch(JSON.stringify(audit),/codeHash|codeSalt/);assert.equal((await members.audit("member_erased")).length,1);
 });
 await t.test("administrator device selection revokes only current sessions of the chosen account", async subtest => {
  const previousClock = clock;
  subtest.after(() => { clock = previousClock; });
  clock = Date.now();
  const phone = `25670000${++n}`;
  const kept = await sessions.signIn(phone, "unknown");
  clock += 1000;
  const selected = await sessions.signIn(phone, "unknown");
  const other = await sessions.signIn(`25670000${++n}`, "unknown");
  const { accountId } = await sessions.verify(selected.token);
  const otherMember = await sessions.verify(other.token);
  const restrictedHash = memberTokenHash("synthetic restricted signup session"), expiredHash = memberTokenHash("synthetic expired session");
  const sessionTimes = { accountId, createdAt: new Date(clock - 2 * DAY), lastSeenAt: new Date(clock - 2 * DAY) };
  await db.query(tx => tx.memberSession.createMany({ data: [
    { ...sessionTimes, tokenHash: restrictedHash, expiresAt: new Date(clock + DAY) },
    { ...sessionTimes, tokenHash: expiredHash, authenticatedAt: sessionTimes.createdAt, expiresAt: new Date(clock - DAY) },
  ] }));
  const devices = (await members.detail(accountId)).devices;
  assert.equal(devices.length, 2);
  const selectedId = devices[0].id, otherId = (await members.detail(otherMember.accountId)).devices[0].id;
  assert.notEqual(selectedId, selected.token);
  assert.notEqual(selectedId, memberTokenHash(selected.token));

  const handler = createUserHandlers().POST;
  const post = body => handler({ services: { database: db, config }, owner: { username: "owner" },
    request: new Request(`http://synthetic.local/api/admin/users/${accountId}`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  assert.equal((await post({ action: "sign-out-selected", value: [] })).status, 400);
  for (const outsideSelection of [otherId, userDeviceId(restrictedHash), userDeviceId(expiredHash), memberTokenHash(selected.token)]) {
    assert.equal((await post({ action: "sign-out-selected", value: [selectedId, outsideSelection] })).status, 409);
    assert.ok(await sessions.verify(selected.token));
  }
  assert.equal((await post({ action: "sign-out-selected", value: [selectedId] })).status, 200);
  assert.equal((await post({ action: "sign-out-selected", value: [selectedId] })).status, 409);
  const readSession = createMemberSessionHandler(async () => ({ config: { production: false }, settings: { settings: null }, sessions }));
  const publicIdentity = async token => (await (await readSession(new Request("http://synthetic.local/api/account/session", {
    headers: { cookie: `goal-hint-member=${token}` },
  }))).json()).phone;
  assert.equal(await publicIdentity(selected.token), null);
  assert.equal(await publicIdentity(kept.token), phone);
  assert.equal(await publicIdentity(other.token), otherMember.phone);
  assert.equal(await db.query(tx => tx.memberSession.count({ where: { tokenHash: { in: [restrictedHash, expiredHash] } } })), 2);
  const audit = await db.query(tx => tx.ownerAuditEvent.findMany({ where: { accountId, action: "member_signed_out_devices" } }));
  assert.equal(audit.length, 1);
  assert.deepEqual(audit[0].details, { sessionsDeleted: 1 });
  assert.equal((await post({ action: "sign-out-all" })).status, 200);
  assert.equal(await db.query(tx => tx.memberSession.count({ where: { accountId } })), 0);
  assert.equal(await publicIdentity(other.token), otherMember.phone);
 });
 await t.test("number changes require verification, revoke every old period and transfer account access without returning a credential",async()=>{
  const who=await member();const first=await manual(who),second=await manual(who);const target=`25670000${++n}`;
  assert.equal((await codes.changeNumber(who.accountId,{newPhone:target},"owner")).status,"invalid");const moved=await codes.changeNumber(who.accountId,{newPhone:target,verifiedBy:"old-number"},"owner");assert.equal(moved.status,"created");assert.equal((await db.query(tx=>tx.memberAccount.findUniqueOrThrow({where:{id:moved.grant.accountId}}))).phone,target);
  const audit=await db.query(tx=>tx.ownerAuditEvent.findMany({where:{action:"code_revoked",accountId:who.accountId}}));assert.equal(audit.length,2);assert.ok(audit.every(r=>r.details.verifiedBy==="old-number"));assert.equal(await db.query(tx=>tx.accessCode.count({where:{id:{in:[first.id,second.id]},revokedAt:{not:null}}})),2);
 });
 await t.test("each retention rule observes the injected clock; hourly claims serialize and pending images survive",async()=>{
  const keep=[],remove=[];
  for(const [status,days,expected] of [["approved",90,true],["approved",89,false],["reversed",91,true],["rejected",7,true],["rejected",6,false],["superseded",7,true],["pending",120,false]]){
   clock=base-days*DAY;const who=await member(),p=await report(who);if(["approved","reversed"].includes(status)){await codes.approvePayment(p.id,fields(p.claimedTxnRef),"owner");if(status==="reversed")await codes.reversePayment(p.id,"network-reversal","owner");}else if(status==="rejected")await review.reject(p.id,"unreadable","Synthetic",false,"owner");else if(status==="superseded")await db.query(tx=>tx.paymentSubmission.update({where:{id:p.id},data:{status,decidedAt:new Date(clock),decidedBy:"system:superseded"}}));(expected?remove:keep).push(p.id);
  }
  clock=base;const holder=await member();const expired=createHash("sha256").update("expired").digest("hex"),valid=createHash("sha256").update("valid").digest("hex");
  for(const [tokenHash,expiry] of [[expired,base-1],[valid,base+DAY]])await db.query(tx=>tx.memberSession.create({data:{tokenHash,accountId:holder.accountId,createdAt:new Date(base-DAY),lastSeenAt:new Date(base-DAY),expiresAt:new Date(expiry)}}));
  await db.query(tx=>tx.memberSession.createMany({data:Array.from({length:101},(_,i)=>({tokenHash:createHash("sha256").update(`batch-expired-${i}`).digest("hex"),accountId:holder.accountId,createdAt:new Date(base-DAY),lastSeenAt:new Date(base-DAY),expiresAt:new Date(base-1)}))}));
  const keys={};for(const [name,start,end] of [["expired",base-25*HOUR,base-24*HOUR],["locked",base-3*DAY,base+DAY],["new",base-HOUR,base],["legacy",base-2*DAY,null],["legacyNew",base-DAY,null]]){const key=createHash("sha256").update(name).digest("hex");keys[name]=key;await db.query(tx=>tx.rateLimitBucket.create({data:{key,windowStartedAt:new Date(start),lockedUntil:end===null?null:new Date(end)}}));}
  clock=base-31*DAY;const unused=await member(),withCode=await member();await manual(withCode,0);await db.query(tx=>tx.memberAccount.update({where:{id:unused.accountId},data:{passwordHash:null}}));clock=base;
  const outcomes=await Promise.all([purge.run(),createMembersPurge(db,now).run()]);assert.equal(outcomes.filter(r=>r.claimed).length,1);assert.equal(outcomes.reduce((sum,r)=>sum+r.images,0),4);assert.ok(outcomes.reduce((sum,r)=>sum+r.sessions,0)>=102);
  for(const id of remove){assert.equal(await review.screenshot(id),null);assert.ok((await db.query(tx=>tx.paymentSubmission.findUniqueOrThrow({where:{id}}))).imagePurgedAt);}for(const id of keep)assert.ok(await review.screenshot(id));
  assert.equal(await db.query(tx=>tx.memberSession.findUnique({where:{tokenHash:expired}})),null);assert.ok(await db.query(tx=>tx.memberSession.findUnique({where:{tokenHash:valid}})));
  for(const name of ["expired","legacy"])assert.equal(await db.query(tx=>tx.rateLimitBucket.findUnique({where:{key:keys[name]}})),null);for(const name of ["locked","new","legacyNew"])assert.ok(await db.query(tx=>tx.rateLimitBucket.findUnique({where:{key:keys[name]}})));
  assert.equal(await db.query(tx=>tx.memberAccount.findUnique({where:{id:unused.accountId}})),null);assert.ok(await db.query(tx=>tx.memberAccount.findUnique({where:{id:withCode.accountId}})));
  assert.equal((await purge.run()).claimed,false);clock+=HOUR;const again=await purge.run();assert.equal(again.claimed,true);assert.equal(again.images,0);assert.ok(await review.screenshot(keep.at(-1)));
  await db.query(tx=>tx.subscriptionSettings.update({where:{id:1},data:{screenshotRetentionDays:80}}));clock+=HOUR;assert.equal((await purge.run()).images,1);assert.ok(await review.screenshot(keep.at(-1)));
 });
 await t.test("the purge keeps open SMS notices, removes closed ones after 7 or 30 days, and erasure removes an account's notices",async()=>{
  clock=Math.max(clock,base)+2*HOUR;const at=clock,who=await member();
  const notice=(status,days)=>({id:randomUUID(),accountId:who.accountId,targetType:"payment",decision:"approved",targetId:randomUUID(),status,
   createdAt:new Date(at-40*DAY),startedAt:["sent","failed","uncertain"].includes(status)?new Date(at-40*DAY):null,
   attemptId:["sent","failed","uncertain"].includes(status)?randomUUID():null,finishedAt:days===null?null:new Date(at-days*DAY)});
  const removed=[notice("sent",7),notice("unsupported",8),notice("failed",30)],kept=[notice("sent",6.5),notice("uncertain",29),notice("failed",29),notice("queued",null)];
  await db.query(tx=>tx.paymentNotificationOutbox.createMany({data:[...removed,...kept]}));
  const result=await purge.run();assert.equal(result.claimed,true);assert.equal(result.notices,removed.length);
  const left=(await db.query(tx=>tx.paymentNotificationOutbox.findMany({where:{accountId:who.accountId},select:{id:true}}))).map(row=>row.id).sort();
  assert.deepEqual(left,kept.map(row=>row.id).sort());
  const audit=await db.query(tx=>tx.ownerAuditEvent.findFirst({where:{action:"members_purged"},orderBy:{id:"desc"}}));assert.equal(audit.details.notices,removed.length);
  assert.equal((await members.action(who.accountId,"erase",undefined,"owner")).status,"saved");
  assert.equal(await db.query(tx=>tx.paymentNotificationOutbox.count({where:{accountId:who.accountId}})),0);
 });
 await t.test("window-end markers allow exact hourly and daily retention without retaining raw throttle values",async()=>{
  const address="198.51.100.51";await db.transaction(tx=>takeMemberLimit(tx,config,{purpose:"synthetic-hour",value:address,maximum:10,windowMs:HOUR},new Date(base)));
  const row=await db.query(tx=>tx.rateLimitBucket.findUniqueOrThrow({where:{key:config.key("member-synthetic-hour",address)}}));assert.equal(+row.lockedUntil,Math.floor(base/HOUR)*HOUR+HOUR);assert.ok(!JSON.stringify(row).includes(address));
 });
 await t.test("user HTTP requires explicit verification and confirmation, keeps searches in bodies and returns access without code delivery",async subtest=>{
  const previousClock=clock; subtest.after(()=>{ clock=previousClock; }); clock=Date.now();
  const who=await member();await manual(who);const handler=createUserHandlers().POST;
  const context=(path,body)=>({services:{database:db,config:{...config,production:false}},owner:{username:"owner"},request:new Request(`http://synthetic.local/api/admin/users${path}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})});
  const searched=await handler(context("",{search:who.phone}));assert.equal(searched.status,200);assert.equal((await searched.json()).accounts[0].id,who.accountId);
  const newPhone=`25670000${++n}`;for(const invalid of [{action:"change-number",newPhone,confirmed:true},{action:"change-number",newPhone,verifiedBy:"old-number",confirmed:false},{action:"erase",confirmed:false}])assert.equal((await handler(context(`/${who.accountId}`,invalid))).status,400);
  const changed=await handler(context(`/${who.accountId}`,{action:"change-number",newPhone,verifiedBy:"payment-details",confirmed:true}));assert.equal(changed.status,201);const result=await changed.json();assert.equal(result.status,"granted");assert.ok(Number.isFinite(Date.parse(result.endsAt)));assert.equal(result.delivery,undefined);assert.doesNotMatch(JSON.stringify(result),/codeHash|codeSalt|#code=/);
 });

 await t.test("overview preview shows only the two oldest pending payments and excludes private payment details",async()=>{
  const existing=await db.query(tx=>tx.paymentSubmission.findMany({where:{status:"pending"},select:{id:true}}));
  if(existing.length)await db.query(tx=>tx.paymentSubmission.updateMany({where:{id:{in:existing.map(row=>row.id)}},data:{status:"rejected"}}));
  const submitted=[];
  for(let i=0;i<3;i++){clock=base+(i+1)*HOUR;submitted.push(await report(await member(),`PREVIEW${i}`));}
  const rows=await members.pendingPayments();
  assert.deepEqual(rows.map(row=>row.id),submitted.slice(0,2).map(row=>row.id));
  assert.equal(rows[0].amount,5000);assert.equal(rows[0].reference,`P${submitted[0].reference}`);
  assert.deepEqual(Object.keys(rows[0]).sort(),["amount","id","network","reference","submittedAt"]);
  await db.query(tx=>tx.paymentSubmission.update({where:{id:submitted[0].id},data:{status:"rejected"}}));
  assert.deepEqual((await members.pendingPayments()).map(row=>row.id),submitted.slice(1).map(row=>row.id));
  clock=base;
 });
});

test("permanent user deletion on restricted MySQL", {timeout:180000}, async t => {
 const f=await paidDatabase();t.after(()=>f.close());const{database:db,config,root}=f;
 const at=new Date("2026-10-23T10:00:00Z"),now=()=>+at,hash=value=>createHash("sha256").update(value).digest("hex");
 const members=createUsers(db,now,config),planId=randomUUID();let reference=0;
 await db.query(tx=>tx.subscriptionPlan.create({data:{id:planId,name:"Shared weekly plan",durationDays:7,priceUgx:5000,active:true,sortOrder:0,createdAt:at,updatedAt:at}}));
 await db.query(tx=>tx.subscriptionSettings.create({data:{id:1,paywallMode:"on",updatedAt:at,updatedBy:"owner"}}));
 async function account(phone,extra={}) {return db.query(tx=>tx.memberAccount.create({data:{id:randomUUID(),phone,passwordHash:"synthetic-password-hash",phoneVerifiedAt:at,passwordChangedAt:at,ownerNote:"Synthetic private note",createdAt:at,lastSignInAt:at,...extra}}));}
 async function payment(who,extra={}) {const id=randomUUID();return db.query(tx=>tx.paymentSubmission.create({data:{id,reference:String(++reference).padStart(4,"0"),source:"report",accountId:who.id,planId,planName:"Shared weekly plan",durationDays:7,priceUgx:5000,payerPhone:who.phone,claimedNetwork:"mtn",claimedTxnRef:`SYNTHETIC${reference}`,claimedTxnKey:`SYNTHETIC${reference}`,claimedAmountUgx:5000,status:"rejected",submittedAt:at,rejectText:"Synthetic private payment text",...extra}}));}
 async function code(who,extra={}) {return db.query(tx=>tx.accessCode.create({data:{id:randomUUID(),accountId:who.id,codeSalt:new Uint8Array(16).fill(reference+1),codeHash:hash(randomUUID()),reference:String(++reference).padStart(4,"0"),source:"manual",planId,planName:"Shared weekly plan",durationDays:7,priceUgx:5000,amountReceivedUgx:0,createdAt:at,createdBy:"owner",activatedAt:at,startsAt:at,endsAt:new Date(+at+7*DAY),note:"Synthetic private code note",...extra}}));}
 async function verification(who,phone=who.phone) {return db.query(tx=>tx.memberVerification.create({data:{id:randomUUID(),accountId:who.id,phone,purpose:"register",channel:"sms",bindingHash:hash(randomUUID()),codeHash:hash(randomUUID()),createdAt:at,expiresAt:new Date(+at+HOUR)}}));}
 async function audit(data) {return db.query(tx=>tx.ownerAuditEvent.create({data:{at,actor:"owner",action:"access_granted",targetType:"member",targetId:"unrelated",details:{},...data}}));}
 async function snapshot() {return db.query(async tx=>{
  const tables={memberAccount:"id",memberSession:"tokenHash",memberVerification:"id",paymentSubmission:"id",paymentScreenshot:"submissionId",paymentReceipt:"id",paymentReceiptClaim:"id",accessCode:"id",walletEntry:"id",memberReferral:"id",ownerAuditEvent:"id",rateLimitBucket:"key",subscriptionPlan:"id",subscriptionSettings:"id"};
  return Object.fromEntries(await Promise.all(Object.entries(tables).map(async([table,key])=>[table,await tx[table].findMany({orderBy:{[key]:"asc"}})])));
 });}
 await t.test("removes every owned record and historical identity while preserving other accounts and shared data",async()=>{
  const who=await account("256700004001"),other=await account("256700004002"),oldPhone="256700004003";
  const token="d".repeat(43),tokenHash=hash(token),historicalHash=hash("historical user device");
  const ownPayment=await payment(who,{submittedSessionHash:historicalHash}),closedPayment=await payment(who);
  const screenshot=jpeg();for(const p of [ownPayment,closedPayment])await db.query(tx=>tx.paymentScreenshot.create({data:{submissionId:p.id,width:1,height:1,bytes:screenshot.length,data:screenshot}}));
  const ownCode=await code(who),ownCycle=await code(who,{replacedById:ownCode.id});
  await code(who,{source:"trial",planId:null,planName:"Free trial",priceUgx:0});
  await db.query(tx=>tx.accessCode.update({where:{id:ownCode.id},data:{replacedById:ownCycle.id}}));
  const foreignCode=await code(other,{source:"payment",paymentSubmissionId:ownPayment.id,replacedById:ownCode.id});
  const otherCode=await code(other),otherPayment=await payment(other,{payerPhone:oldPhone,submittedSessionHash:tokenHash});
  await db.query(tx=>tx.paymentScreenshot.create({data:{submissionId:otherPayment.id,width:1,height:1,bytes:screenshot.length,data:screenshot}}));
  await db.query(tx=>tx.memberSession.create({data:{tokenHash,accountId:who.id,createdAt:at,lastSeenAt:at,expiresAt:new Date(+at+DAY),authenticatedAt:at,codeEnteredAt:at,accessCodeId:ownCode.id}}));
  const otherSession=await db.query(tx=>tx.memberSession.create({data:{tokenHash:hash("other user device"),accountId:other.id,createdAt:at,lastSeenAt:at,expiresAt:new Date(+at+DAY),authenticatedAt:at,codeEnteredAt:at,accessCodeId:otherCode.id}}));
  await verification(who);await verification(who,oldPhone);const unbound=await verification({id:null,phone:oldPhone});
  const otherVerification=await verification(other);
  const ownedAudit=await audit({accountId:who.id,targetId:who.id}),targetAudit=await audit({targetType:"payment",targetId:ownPayment.id}),actorAudit=await audit({actor:`member-admin:${who.id}`});
  await audit({actor:who.id});
  const sharedAudit=await audit({accountId:other.id,targetId:other.id,details:{previousAccountId:who.id,codeId:ownCode.id,liveCodeId:ownCycle.id,paymentReference:`P${ownPayment.reference}`,legacyPaymentReference:`P-${ownPayment.reference}`,unrelated:"retained"}});
  const cleanAudit=await audit({accountId:other.id,targetId:other.id,details:{note:"Retained unrelated event"}});
  const ownKeys=[config.key("member-current-password-account",who.id),config.key("member-save-slip",who.id),...([who.phone,oldPhone].flatMap(phone=>[config.key("member-password-login-phone",phone),config.key("member-register-phone",phone)])),...([tokenHash,historicalHash].flatMap(session=>[config.key("member-upload-attempts",session),config.key("member-upload-stored",session),config.key("member-trial-session",session)]))];
  const sharedKey=config.key("member-sign-ins","198.51.100.100"),otherKey=config.key("member-save-slip",other.id);
  await db.query(tx=>tx.rateLimitBucket.createMany({data:[...ownKeys,sharedKey,otherKey].map(key=>({key,windowStartedAt:at}))}));
  const savedPlan=await db.query(tx=>tx.subscriptionPlan.findUnique({where:{id:planId}})),savedSettings=await db.query(tx=>tx.subscriptionSettings.findUnique({where:{id:1}}));
  const overviewBefore = await members.overview();
  assert.deepEqual(await members.action(who.id,"delete",undefined,"owner"),{status:"saved"});
  assert.deepEqual(await members.overview(), {...overviewBefore, trials: overviewBefore.trials - 1});
  for(const table of ["memberSession","memberVerification","paymentSubmission","accessCode"])assert.equal(await db.query(tx=>tx[table].count({where:{accountId:who.id}})),0,table);
  assert.equal(await db.query(tx=>tx.memberAccount.findUnique({where:{id:who.id}})),null);
  assert.equal(await members.detail(who.id),null);assert.deepEqual(await members.search(who.phone),[]);
  assert.equal(await db.query(tx=>tx.paymentScreenshot.count({where:{submissionId:{in:[ownPayment.id,closedPayment.id]}}})),0);
  assert.equal(await db.query(tx=>tx.memberVerification.findUnique({where:{id:unbound.id}})),null);
  assert.equal(await db.query(tx=>tx.memberVerification.count({where:{phone:{in:[who.phone,oldPhone]}}})),0);
  assert.equal(await db.query(tx=>tx.ownerAuditEvent.count({where:{id:{in:[ownedAudit.id,targetAudit.id,actorAudit.id]}}})),0);
  const remainingAudit=await db.query(tx=>tx.ownerAuditEvent.findMany());
  const deletionAudit = remainingAudit.find(row => row.action === "member_deleted");
  assert.deepEqual(deletionAudit && { actor: deletionAudit.actor, accountId: deletionAudit.accountId,
    targetType: deletionAudit.targetType, targetId: deletionAudit.targetId, details: deletionAudit.details },
  { actor: "owner", accountId: null, targetType: "member", targetId: "deleted", details: {} });
  for(const privateValue of [who.id,ownCode.id,ownCycle.id,ownPayment.id,`P${ownPayment.reference}`,`P-${ownPayment.reference}`,tokenHash])assert.ok(!JSON.stringify(remainingAudit,(_key,value)=>typeof value==="bigint"?String(value):value).includes(privateValue),`audit removed ${privateValue}`);
  assert.equal((await db.query(tx=>tx.ownerAuditEvent.findUnique({where:{id:sharedAudit.id}}))).details.unrelated,"retained");
  assert.deepEqual(await db.query(tx=>tx.ownerAuditEvent.findUnique({where:{id:cleanAudit.id}})),cleanAudit);
  const retained=await db.query(tx=>tx.accessCode.findUniqueOrThrow({where:{id:foreignCode.id}}));
  assert.equal(retained.accountId,other.id);assert.equal(retained.replacedById,null);assert.equal(retained.paymentSubmissionId,null);assert.notEqual(retained.source,"payment");assert.equal(+retained.endsAt,+foreignCode.endsAt);
  const retainedPayment=await db.query(tx=>tx.paymentSubmission.findUniqueOrThrow({where:{id:otherPayment.id}}));
  assert.equal(retainedPayment.payerPhone,null);assert.equal(retainedPayment.submittedSessionHash,null);assert.equal(retainedPayment.claimedAmountUgx,otherPayment.claimedAmountUgx);assert.ok(await db.query(tx=>tx.paymentScreenshot.findUnique({where:{submissionId:otherPayment.id}})));
  assert.deepEqual(await db.query(tx=>tx.memberAccount.findUnique({where:{id:other.id}})),other);assert.deepEqual(await db.query(tx=>tx.memberSession.findUnique({where:{tokenHash:otherSession.tokenHash}})),otherSession);assert.deepEqual(await db.query(tx=>tx.memberVerification.findUnique({where:{id:otherVerification.id}})),otherVerification);assert.deepEqual(await db.query(tx=>tx.accessCode.findUnique({where:{id:otherCode.id}})),otherCode);
  assert.equal(await db.query(tx=>tx.rateLimitBucket.count({where:{key:{in:ownKeys}}})),0);assert.equal(await db.query(tx=>tx.rateLimitBucket.count({where:{key:{in:[sharedKey,otherKey]}}})),2);
  assert.deepEqual(await db.query(tx=>tx.subscriptionPlan.findUnique({where:{id:planId}})),savedPlan);assert.deepEqual(await db.query(tx=>tx.subscriptionSettings.findUnique({where:{id:1}})),savedSettings);
 });
 await t.test("a reassigned historical phone retains its new owner's payment, challenges and phone throttles",async()=>{
  const who=await account("256700004008"),newOwner=await account("256700004009");
  const historical=await verification(who,newOwner.phone),ownedPayment=await payment(who,{payerPhone:newOwner.phone});
  const newOwnerVerification=await verification(newOwner),unbound=await verification({id:null,phone:newOwner.phone}),newOwnerPayment=await payment(newOwner);
  const phoneKeys=["password-login-phone","register-phone"].map(purpose=>config.key(`member-${purpose}`,newOwner.phone));
  await db.query(tx=>tx.rateLimitBucket.createMany({data:phoneKeys.map(key=>({key,count:3,windowStartedAt:at,lockedUntil:new Date(+at+HOUR)}))}));
  const buckets=await db.query(tx=>tx.rateLimitBucket.findMany({where:{key:{in:phoneKeys}},orderBy:{key:"asc"}}));
  assert.equal((await members.action(who.id,"delete",undefined,"owner")).status,"saved");
  assert.equal(await db.query(tx=>tx.memberAccount.findUnique({where:{id:who.id}})),null);
  assert.equal(await db.query(tx=>tx.memberVerification.findUnique({where:{id:historical.id}})),null);
  assert.equal(await db.query(tx=>tx.paymentSubmission.findUnique({where:{id:ownedPayment.id}})),null);
  assert.deepEqual(await db.query(tx=>tx.memberAccount.findUnique({where:{id:newOwner.id}})),newOwner);
  assert.deepEqual(await db.query(tx=>tx.paymentSubmission.findUnique({where:{id:newOwnerPayment.id}})),newOwnerPayment);
  assert.deepEqual(await db.query(tx=>tx.memberVerification.findUnique({where:{id:newOwnerVerification.id}})),newOwnerVerification);
  assert.deepEqual(await db.query(tx=>tx.memberVerification.findUnique({where:{id:unbound.id}})),unbound);
  assert.deepEqual(await db.query(tx=>tx.rateLimitBucket.findMany({where:{key:{in:phoneKeys}},orderBy:{key:"asc"}})),buckets);
 });
 await t.test("previously erased accounts and administrator accounts can be permanently removed",async()=>{
  const erased=await account(null,{erasedAt:at,passwordHash:null,phoneVerifiedAt:null}),erasedPayment=await payment(erased),erasedCode=await code(erased);
  await audit({accountId:erased.id,targetId:erased.id,action:"member_erased"});
  assert.equal((await members.action(erased.id,"delete",undefined,"owner")).status,"saved");
  assert.equal(await db.query(tx=>tx.memberAccount.findUnique({where:{id:erased.id}})),null);assert.equal(await db.query(tx=>tx.paymentSubmission.findUnique({where:{id:erasedPayment.id}})),null);assert.equal(await db.query(tx=>tx.accessCode.findUnique({where:{id:erasedCode.id}})),null);
  const administrator=await account("256700004005");
  assert.equal((await members.action(administrator.id,"delete",undefined,`member-admin:${administrator.id}`)).status,"saved");
  assert.equal(await db.query(tx=>tx.memberAccount.findUnique({where:{id:administrator.id}})),null);
  assert.equal((await db.query(tx=>tx.ownerAuditEvent.findFirstOrThrow({where:{action:"member_deleted"},orderBy:{id:"desc"}}))).actor,"deleted-admin");
 });
 await t.test("keeps unsettled payments and accounting records when deletion eligibility cannot be established", async () => {
  const open = await account("256700004011");
  await payment(open, { status: "pending" });
  const hosted = await account("256700004012");
  const hostedFields = { workflowVersion: 2, source: "checkout", method: "flw", claimedNetwork: "flw",
    claimedTxnRef: null, claimedTxnKey: null, rejectText: null };
  await payment(hosted, { ...hostedFields, status: "provider-pending", requestKey: randomUUID() });
  const cancelled = await account("256700004013");
  await payment(cancelled, { ...hostedFields, status: "cancelled", requestKey: randomUUID() });
  const receipt = await account("256700004014");
  const receiptPayment = await payment(receipt);
  const receiptId = randomUUID();
  await db.query(async tx => {
    await tx.paymentReceipt.create({ data: { id: receiptId, provider: "mtn", transactionKey: "TESTUNALLOCATED", transactionId: "TESTUNALLOCATED" } });
    await tx.paymentReceiptClaim.create({ data: { id: randomUUID(), receiptId, submissionId: receiptPayment.id,
      amountUgx: 5000, paidAt: at, createdAt: at } });
  });
  const intended = await account("256700004018");
  const intendedPayment = await payment(intended);
  await db.query(tx => tx.paymentReceipt.create({ data: { id: randomUUID(), provider: "mtn",
    transactionKey: "TESTINTENDED", transactionId: "TESTINTENDED", intendedSubmissionId: intendedPayment.id } }));
  const historic = await account("256700004015");
  const old = new Date("2017-02-01T00:00:00Z");
  await payment(historic, { status: "approved", submittedAt: old, decidedAt: old, decidedBy: "owner",
    network: "mtn", approvedTxnKey: "mtn:TESTLEGACYAPPROVED", transactionRef: "TESTLEGACYAPPROVED", amountReceivedUgx: 5000 });
  const cash = await account("256700004016");
  await code(cash, { amountReceivedUgx: 5000 });
  const historicAccess = await account("256700004019");
  await code(historicAccess, { source: "credit", amountReceivedUgx: null });
  const wallet = await account("256700004017");
  const codes = createAccessCodes({ database: db, config, now });
  assert.equal((await codes.adjustCredit(wallet.id, 1000, "Synthetic credit entry", "owner")).status, "saved");
  assert.equal((await codes.adjustCredit(wallet.id, -1000, "Synthetic credit correction", "owner")).status, "saved");
  const before = await snapshot(), overviewBefore = await members.overview();
  for (const [target, message] of [
    [open, /reconciliation/iu], [hosted, /reconciliation/iu], [cancelled, /reconciliation/iu],
    [receipt, /receipt accounting/iu], [intended, /receipt accounting/iu], [historic, /accounting records/iu], [cash, /accounting records/iu],
    [historicAccess, /accounting records/iu], [wallet, /accounting records/iu],
  ]) {
    const result = await members.action(target.id, "delete", undefined, "owner");
    assert.equal(result.status, "refused");
    assert.match(result.message, message);
  }
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await members.overview(), overviewBefore);
 });
 await t.test("bulk deletion protects current and allowlisted administrators", async () => {
  const administrator = await account("256700004021");
  const allowlisted = await account("256700004022");
  const configuredPhones = process.env.GOAL_HINT_ADMIN_PHONES;
  process.env.GOAL_HINT_ADMIN_PHONES = JSON.stringify([allowlisted.phone]);
  try {
    const before = await snapshot();
    for (const target of [administrator, allowlisted]) {
      const result = await members.action(target.id, "delete", undefined, "owner", administrator.id);
      assert.equal(result.status, "refused");
      assert.match(result.message, /administrator accounts/iu);
    }
    assert.deepEqual(await snapshot(), before);
  } finally {
    if (configuredPhones === undefined) delete process.env.GOAL_HINT_ADMIN_PHONES;
    else process.env.GOAL_HINT_ADMIN_PHONES = configuredPhones;
  }
 });
 await t.test("a missing account is refused without leaving records",async()=>{
  const before=await snapshot();assert.equal((await members.action(randomUUID(),"delete",undefined,"owner")).status,"refused");assert.deepEqual(await snapshot(),before);
 });
 await t.test("a failure at the final account delete rolls back every earlier removal and cross-account edit",async()=>{
  const who=await account("256700004006"),other=await account("256700004007"),p=await payment(who),c=await code(who),otherCode=await code(other,{replacedById:c.id});
  await verification(who);await audit({accountId:who.id,targetId:p.id});
  const screenshot=jpeg();await db.query(tx=>tx.paymentScreenshot.create({data:{submissionId:p.id,width:1,height:1,bytes:screenshot.length,data:screenshot}}));
  const before=await snapshot();
  await root.query(`CREATE TRIGGER RejectSyntheticMemberDeletion BEFORE DELETE ON MemberAccount FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Synthetic deletion failure'`);
  try {await assert.rejects(members.action(who.id,"delete",undefined,"owner"));assert.deepEqual(await snapshot(),before);}
  finally {await root.query("DROP TRIGGER RejectSyntheticMemberDeletion");}
  assert.equal((await members.action(who.id,"delete",undefined,"owner")).status,"saved");assert.equal((await db.query(tx=>tx.accessCode.findUnique({where:{id:otherCode.id}}))).replacedById,null);
 });
});
