import {adminRoute} from "@/server/admin/admin-http";
import {json} from "@/server/http/private-http";
import {fixtureAccountForPhone,fixtureSnapshot,fixtureState,grantFixtureAccess,resetFixture,seed} from "../../../fixture";
seed();
export const GET=adminRoute(async()=>json(fixtureSnapshot()));
export const POST=adminRoute(async({request})=>{
  const body = await request.json().catch(() => null);
  if (body && typeof body === "object" && "failure" in body && (body.failure === "list" || body.failure === "detail" || body.failure === null)) {
    fixtureState().userFailure = body.failure;
    return json({ status: "saved" });
  }
  if (typeof body?.trialAccountId === "string" && typeof body.trialEndsAt === "string") {
    const trial = fixtureState().codes.find(code => code.accountId === body.trialAccountId && code.source === "trial");
    const endsAt = new Date(body.trialEndsAt);
    if (!trial || !Number.isFinite(+endsAt)) return json({ status: "invalid" }, 400);
    trial.endsAt = endsAt;
    return json({ status: "saved" });
  }
  resetFixture();
  if (body?.activeTrials === true) {
    const state = fixtureState();
    const restricted = state.accounts.filter(account => account.blockedAt || account.erasedAt);
    for (const account of restricted) grantFixtureAccess(account, 2, "trial", "Free trial");
    const open = Array.from({ length: 101 }, (_, index) => {
      const area = index < 100 ? "202" : "212";
      return fixtureAccountForPhone(`1${area}55501${String(index % 100).padStart(2, "0")}`);
    });
    for (const [index, account] of open.entries()) {
      account.lastSignInAt = new Date(Date.now() - index * 1000);
      grantFixtureAccess(account, 2, "trial", "Free trial");
    }
    return json({ status: "reset", first: open[0], last: open.at(-1) });
  }
  if (body?.pagination === true) {
    for (let index = 0; index < 201; index++) {
      const area = [202, 212, 312][Math.floor(index / 100)];
      const account = fixtureAccountForPhone(`1${area}55501${String(index % 100).padStart(2, "0")}`);
      account.ownerNote = "Synthetic paging fixture";
    }
  }
  return json({status:"reset"});
});
