import { createHash } from "node:crypto";
import { communityInvitationLinks, communityInvitationRetryAt, publicCommunityLinks } from "@/domain/community";
import { fixture, fixtureAccount } from "../../../fixture-state";

export async function POST(request: Request) {
  const account = fixtureAccount(request);
  if (!account) return Response.json({}, { status: 403 });
  const accountKey = createHash("sha256").update(account).digest("hex");
  const action = await request.json();
  const state = fixture.invitationAccounts.get(account) ?? { communityJoinedAt: null, communityInvitedAt: null,
    communityPreviousInvitedAt: null, communityActivityDays: [], claimId: null, pendingId: null };
  fixture.invitationAccounts.set(account, state);
  const now = fixture.invitationTime ?? Date.now();
  const status = () => ({ accountKey, joined: state.communityJoinedAt !== null });
  const retry = () => {
    const at = communityInvitationRetryAt(now, state, fixture.settings);
    return at !== null && at > now ? { retryAt: new Date(at).toISOString() } : {};
  };
  if (action.action === "status") return Response.json({ ...status(), ...retry() });
  if (action.accountKey !== accountKey) return Response.json({}, { status: 403 });
  if (action.action === "claim") {
    const next = retry();
    const links = communityInvitationLinks(publicCommunityLinks(fixture.settings.communityLinks));
    if (next.retryAt || !fixture.settings.communityVisible || !links.length) {
      return Response.json({ ...status(), invited: false, ...next });
    }
    state.communityPreviousInvitedAt = state.communityInvitedAt;
    state.communityInvitedAt = new Date(now);
    state.claimId = action.attemptId;
    return Response.json({ ...status(), invited: true, ...retry() });
  }
  if (action.action === "attempt" && (action.attemptId === state.claimId || action.attemptId === state.pendingId)) {
    state.pendingId = action.attemptId;
    return Response.json(status());
  }
  if ((action.action !== "yes" && action.action !== "no") || action.attemptId !== state.pendingId) return Response.json({}, { status: 409 });
  state.pendingId = null;
  if (state.claimId === action.attemptId) state.claimId = null;
  if (action.action === "yes") state.communityJoinedAt ??= new Date(now);
  return Response.json(status());
}
