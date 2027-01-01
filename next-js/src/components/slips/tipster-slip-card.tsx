"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import styled from "styled-components";
import { Button, ButtonLink, TextInput, TextLink } from "@/components/ui/controls";
import { CriteriaDialog } from "@/components/ui/criteria-dialog";
import { LockIcon, StarIcon, UserIcon } from "@/components/ui/icons";
import { Stack } from "@/components/ui/layout";
import { SlipShareAction } from "./slip-share-action";
import { useDesktopLayout } from "@/components/ui/use-desktop-layout";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { validFlutterwaveCheckoutUrl } from "@/domain/flutterwave-checkout";
import type { SlipStatus } from "@/domain/slip-status";
import { memberAuthPath } from "@/domain/member-navigation";
import { bestSlipsHref } from "@/domain/navigation";
import { BookingFlag } from "@/components/ui/country-label";
import type { SlipBookmakerCodeView } from "@/domain/bookmaker-codes";
import type { TipsterFeedStatus } from "@/domain/tipster-feed";
import { SlipCardSummary } from "./slip-card";
import { manageCodesLabel, SlipBookmakerCodesDialog, type GeneratedBookingCode } from "./slip-bookmaker-codes";
import { TipsterSlipSelectionRow, type TipsterSlipSelectionView } from "./tipster-slip-selection-row";
import { createMessages } from "@/i18n/messages";
import { MatchCard } from "@/components/match/match-card";
import { MatchCardLayoutContext } from "@/components/match/match-card-layout";
import { canonicalMatchSlug } from "@/domain/match-slug";
import type { FixtureSnapshot } from "@/domain/fixture-snapshot";
import type { CardSnapshotPick } from "@/domain/match-card";
import type { BuiltSlip } from "@/domain/slip-builder";
import type { SlipMatchState } from "@/domain/slip-match-state";
import { UnlockButton } from "@/components/members/prediction-unlock";
import { GoalHintCodeAction } from "./goal-hint-code-actions";
import { SlipMatchNumber } from "./slip-match-number";
import { useRefreshedSlipMatchStates } from "./slip-match-refresh";
import { BrandMark } from "@/components/ui/brand";
import { media } from "@/styles/theme";
import { manageBetCodesAiEditorJson } from "@/domain/manage-bet-codes-ai-editor";
import { SlipAiEditorCopyButton } from "./slip-ai-editor-copy-button";
import { getAdminSessionSnapshot, getServerAdminSessionSnapshot, subscribeMemberSession } from "@/components/members/member-session";

export type TipsterCardData = {
  source?: "tipster" | "goalhint";
  code: string; tipsterNickname: string; tipsterCode: string; joinedAt: string; publishedAt: string; kickoffAt: number | null; priceUgx: number;
  totalOdds: number | null; averageProbability: number | null; selectionCount: number; status: Exclude<TipsterFeedStatus, "all">; displayStatus?: SlipStatus;
  performance: { published: number; won: number; settledCount: number; winRate: number | null; rating: number | null };
  locked: boolean; purchaseRequired: boolean; paymentStatus: string | null; own: boolean; shareable: boolean;
  canManageCodes: boolean; codeCount?: number | null; codeAdmin?: boolean; publicHref?: string; goalHintId?: string; goalHintRank?: number; bookingCountry?: string;
  selections?: readonly TipsterSlipSelectionView[] | null;
  preview?: readonly Readonly<{ fixture: FixtureSnapshot; pick: CardSnapshotPick | null }>[];
  goalHintSlip?: BuiltSlip; matchStates?: readonly SlipMatchState[];
};
type Detail = TipsterCardData & { selections: TipsterSlipSelectionView[] | null; codes: SlipBookmakerCodeView[] | null };
type Payment = { challengeId?: string; maskedPhone?: string; message?: string; status?: string; checkoutUrl?: string | null };
const money = (value: number) => "UGX " + new Intl.NumberFormat("en-UG", { maximumFractionDigits: 0 }).format(value);

export async function readTipsterSlip(code: string, signal?: AbortSignal, summary = false): Promise<Detail> {
  const response = await fetch("/api/tipster-slips/" + encodeURIComponent(code) + (summary ? "?summary=1" : ""),
    { cache: "no-store", ...(signal && { signal }) });
  if (!response.ok) throw new Error("This slip is unavailable.");
  return response.json();
}

async function postAction(body: Record<string, unknown>) {
  const response = await fetch("/api/account/tipster", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json() as Payment;
  if (!response.ok) throw new Error(result.message ?? "Unable to complete this request.");
  return result;
}

const Header = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr); min-inline-size: 0; gap: var(--gh-spacing-0_25);
`;
const SystemIdentity = styled.div`
  display: flex; align-items: center; gap: var(--gh-spacing-1); min-inline-size: 0; font-size: var(--gh-font-emphasis); white-space: normal;
  > span { padding: 0; }
  img { inline-size: var(--gh-font-emphasis); block-size: var(--gh-font-emphasis); }
`;
const TipsterIdentity = styled.strong`
  display: flex; align-items: center; gap: var(--gh-spacing-1); min-inline-size: 0; max-inline-size: 100%;
  font-size: ${({ theme }) => theme.typography.scale.body}; white-space: nowrap; line-height: var(--gh-leading-label);
  ${media.desktop} { font-size: inherit; }
  svg { flex: none; }
  [data-tipster-code] { flex: 0 0 auto; white-space: nowrap; }
  [data-tipster-id-separator] { flex: none; }
  [data-tipster-nickname] {
    display: block; flex: 1 1 auto; min-inline-size: 0; max-inline-size: 100%;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
`;
const Performance = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--gh-spacing-0_5) var(--gh-spacing-1_5);
  color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-caption);
  > span { display: inline-flex; gap: var(--gh-spacing-0_5); align-items: center; }
  svg { inline-size: var(--gh-font-caption); block-size: var(--gh-font-caption); }
`;
const BookingAction = styled(Button)`
  border: var(--gh-stroke-thin) solid currentColor;
`;
const ActionPair = styled.div`
  display: flex; align-items: center; justify-content: flex-end; gap: var(--gh-spacing-1);
  flex: 1 1 auto; min-inline-size: 0;
  [data-goal-hint-code-action="compact"] { flex: 0 0 auto; }
  align-items: stretch; flex-wrap: wrap;
  > button { min-block-size: var(--form-control-height); }
  &[data-wide-booking] > :is(button:not([data-slip-ai-copy]), [data-goal-hint-code-action]) { flex: 2 1 0; inline-size: 100%; min-inline-size: max-content; }
  &[data-wide-booking] > [data-goal-hint-code-action] { padding: 0; }
  &[data-wide-booking] > [data-slip-ai-copy] { flex: 1 1 0; min-inline-size: max-content; }
  &[data-wide-booking] > button, &[data-wide-booking] > [data-goal-hint-code-action] > button { padding-inline: var(--gh-spacing-1_5); }
  @media (max-width: ${({ theme }) => theme.viewport[40]}) { inline-size: 100%; }
`;
const Actions = styled.div`
  > :is([data-slip-login], [data-slip-primary]) { inline-size: 100%; text-align: center; justify-content: center; white-space: normal; }
  display: flex; justify-content: flex-end; gap: var(--gh-spacing-1); padding: var(--gh-spacing-1) var(--gh-spacing-1_5);
  @media (max-width: ${({ theme }) => theme.viewport[40]}) {
    inline-size: 100%; box-sizing: border-box;
    > :is(button, a) { flex: 1; inline-size: 100%; }
  }
`;
const PaymentRoutes = styled.fieldset`
  display: grid; gap: var(--gh-spacing-1); border: 0; padding: 0; margin: 0;
  label { display: flex; align-items: center; gap: var(--gh-spacing-2); min-block-size: var(--form-control-height); }
`;

export function TipsterSlipCard({ slip, locale, signedIn, onRefresh, ordinary = false, tipster = false, unsubscribedOrdinary = false, subscribedOrdinary = false, target = false, restoreOpen = false, onToggle }: {
  slip: TipsterCardData; locale: string; signedIn: boolean; onRefresh: () => void; ordinary?: boolean; tipster?: boolean; unsubscribedOrdinary?: boolean; subscribedOrdinary?: boolean; target?: boolean; restoreOpen?: boolean; onToggle?: (code: string, open: boolean) => void;
}) {
  const desktop = useDesktopLayout();
  const administrator = useSyncExternalStore(subscribeMemberSession, getAdminSessionSnapshot, getServerAdminSessionSnapshot);
  const [detail, setDetail] = useState<Detail | null>(null), [expanded, setExpanded] = useState(restoreOpen || target);
  const [payment, setPayment] = useState(false), [codes, setCodes] = useState<"copy" | "manage" | null>(null);
  const [startingNewPayment, setStartingNewPayment] = useState(false);
  const [resume, setResume] = useState<string | null>(null);
  const [methods, setMethods] = useState<string[]>([]);
  const [challenge, setChallenge] = useState<{ id: string; key: string; phone: string } | null>(null);
  const [payer, setPayer] = useState("registered"), [busy, setBusy] = useState(false), [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partialExclusions, setPartialExclusions] = useState<Record<string, string>>({});
  const request = useRef<AbortController | null>(null);
  const bookingTrigger = useRef<HTMLButtonElement>(null);
  const paymentId = useId();
  const card = detail?.locked ? detail : slip;
  const systemGenerated = slip.source === "goalhint";
  const compactHeader = !signedIn || unsubscribedOrdinary || subscribedOrdinary || tipster || administrator;
  const wideBooking = subscribedOrdinary || tipster || administrator;
  const refreshedStates = useRefreshedSlipMatchStates();
  const shareHref = slip.publicHref ?? bestSlipsHref(locale) + "?source=tipster&slip=" + slip.code;
  const average = card.averageProbability;
  const validAverage = average !== null && Number.isFinite(average) && average >= 0 && average <= 1 ? average : null;
  const odds = card.totalOdds !== null && Number.isFinite(card.totalOdds) && card.totalOdds >= 1.01 && card.totalOdds <= 999_999
    ? card.totalOdds.toFixed(2) : "–";
  const status = card.status === "pending" ? card.displayStatus ?? card.status : card.status;
  const outcome = status === "won" || status === "lost" ? status : status === "void" || status === "cancelled" ? "void" : "pending";
  useEffect(() => () => request.current?.abort(), []);

  const loadDetail = useCallback(async (quiet = false) => {
    if (systemGenerated) {
      const fresh = { ...slip, selections: slip.selections ?? null, codes: [] } as Detail;
      setDetail(fresh);
      return fresh;
    }
    request.current?.abort();
    const active = new AbortController();
    request.current = active;
    if (!quiet) { setLoading(true); setError(null); }
    try {
      const fresh = await readTipsterSlip(slip.code, active.signal);
      if (active.signal.aborted) return null;
      setDetail(fresh); setError(null);
      return fresh;
    } catch (issue) {
      if (!active.signal.aborted) { setDetail(null); setError(issue instanceof Error ? issue.message : "Unable to load this slip."); }
      return null;
    } finally { if (!active.signal.aborted) setLoading(false); }
  }, [slip, systemGenerated]);

  useEffect(() => {
    if (!expanded || slip.locked || systemGenerated || codes || payment || busy) return;
    const initial = window.setTimeout(() => void loadDetail(), 0);
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadDetail(true);
    }, 60_000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [expanded, slip.locked, systemGenerated, loadDetail, codes, payment, busy]);

  function toggle(open: boolean) {
    setExpanded(open);
    onToggle?.(slip.code, open);
  }
  async function openCodes(mode: "copy" | "manage") {
    const fresh = await loadDetail();
    if (fresh && !fresh.locked && (mode === "copy" ? fresh.codes?.length : fresh.canManageCodes)) setCodes(mode);
  }
  async function openPayment(startNew = false) {
    setError(null);
    setChallenge(null);
    setResume(null);
    if (card.paymentStatus === "pending" && !startNew) { setStartingNewPayment(false); setPayment(true); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/account/tipster?scope=payment-options", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const options = await response.json();
      const available = [options.registeredPayerAvailable && "registered", options.alternatePayerAvailable && "alternate",
        options.cardAvailable && "card"].filter(Boolean);
      setMethods(available);
      setPayer(available[0] ?? "");
      setStartingNewPayment(true);
      setPayment(true);
    } catch { setError("Payment options are temporarily unavailable."); }
    finally { setBusy(false); }
  }
  async function buy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    const fields = new FormData(event.currentTarget);
    try {
      const requestKey = challenge?.key ?? crypto.randomUUID();
      if (payer === "alternate" && !challenge) {
        const sent = await postAction({ action: "slip-code", requestKey, code: slip.code, alternatePhone: fields.get("alternatePhone") });
        if (sent.challengeId) setChallenge({ id: sent.challengeId, key: requestKey, phone: sent.maskedPhone ?? "" });
        return;
      }
      const result = await postAction({ action: "buy-slip", code: slip.code, requestKey, payerRoute: payer,
        ...(challenge && { challengeId: challenge.id, otp: fields.get("otp") }), confirmed: fields.get("confirm") === "on" });
      setStartingNewPayment(false);
      if (result.checkoutUrl && validFlutterwaveCheckoutUrl(result.checkoutUrl)) { window.location.assign(result.checkoutUrl); return; }
      const fresh = await loadDetail();
      if (fresh && !fresh.locked) { setPayment(false); toggle(true); onRefresh(); }
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to begin this payment."); }
    finally { setBusy(false); }
  }
  async function checkPayment() {
    setBusy(true); setError(null);
    try {
      const result = await postAction({ action: "check-purchase", code: slip.code });
      setResume(result.checkoutUrl && validFlutterwaveCheckoutUrl(result.checkoutUrl) ? result.checkoutUrl : null);
      if (result.status === "failed") { setPayment(false); onRefresh(); }
      const fresh = await loadDetail();
      if (fresh && !fresh.locked) { setPayment(false); toggle(true); onRefresh(); }
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to check payment status."); }
    finally { setBusy(false); }
  }

  const bookingCount = card.locked ? 0 : card.codeCount ?? detail?.codes?.length ?? 0;
  const review = card.paymentStatus === "pending" && !startingNewPayment;
  const { performance } = card;
  const rating = performance.rating !== null && Number.isFinite(performance.rating) ? performance.rating.toFixed(1) + "/10" : "-";
  const winRate = performance.winRate !== null && Number.isFinite(performance.winRate) ? `${Math.round(performance.winRate)}%` : "-";
  const performanceMetrics = <Performance data-tipster-performance aria-label={systemGenerated ? "Goal Hint slip performance" : "Tipster performance"}>
    <span aria-label={`Rating ${rating === "-" ? "unavailable" : rating}`}><StarIcon />{rating}</span>
    <span>Win rate: {winRate}</span>
  </Performance>;
  const messages = createMessages(locale);
  const accessAction = systemGenerated
    ? card.locked ? <UnlockButton locale={locale} signedIn={signedIn} returnTo={shareHref} target="slip" compact
      {...(unsubscribedOrdinary ? { prominent: true, label: messages.text("paywall.subscribeToUnlock.allSlips") } : {})} /> : null
    : card.locked
    ? signedIn && (card.purchaseRequired || review) ? <Button type="button" disabled={busy} onClick={() => void openPayment()}>
      <LockIcon />{review ? "Payment Under Review" : "Unlock Slip – " + money(card.priceUgx)}</Button>
      : <ButtonLink data-slip-login={card.priceUgx ? "" : undefined} href={memberAuthPath("login", shareHref)}><LockIcon />{messages.text(card.priceUgx
        ? "paywall.signInToUnlock.slip" : "tipsterSlips.loginToViewFree")}</ButtonLink>
    : null;
  const bookingAction = !systemGenerated && !card.locked
    ? card.canManageCodes ? <BookingAction ref={bookingTrigger} type="button" variant="secondary" disabled={loading} onClick={() => void openCodes("manage")}>{manageCodesLabel}</BookingAction>
    : bookingCount > 0 ? <BookingAction ref={bookingTrigger} type="button" variant="secondary" disabled={loading} onClick={() => void openCodes("copy")}>Copy Booking Codes</BookingAction> : null
    : null;
  const codeAction = systemGenerated && !card.locked && card.goalHintId && ((card.codeCount || 0) > 0 || card.codeAdmin)
    ? <GoalHintCodeAction id={card.goalHintId} locale={locale} admin={card.codeAdmin === true} compact={desktop} copyLabel
      onPartial={exclusions => setPartialExclusions(Object.fromEntries(exclusions.map(item => [item.fixtureId, item.reason])))} /> : null;
  const copyAction = (administrator || !systemGenerated && card.own) && !card.locked
    ? <SlipAiEditorCopyButton {...(!systemGenerated && card.own && { ownerSlipCode: card.code })} getJson={async bookmaker => {
      if (systemGenerated && slip.goalHintSlip?.selections.length) return manageBetCodesAiEditorJson(bookmaker,
        slip.goalHintSlip.selections.map(selection => ({ country: selection.competition.country, league: selection.competition.name ?? "Competition",
          homeTeam: selection.homeTeam.name ?? "Home team", awayTeam: selection.awayTeam.name ?? "Away team",
          kickoffAt: new Date(selection.kickoffAt).toISOString(), marketFamily: selection.family,
          selection: selection.selection, oddsDecimal: selection.odds })));
      const fresh = await loadDetail();
      const selections = fresh && !fresh.locked && (administrator || fresh.own) ? fresh.selections : null;
      if (!selections?.length) throw new Error("Slip selections are unavailable.");
      return manageBetCodesAiEditorJson(bookmaker, selections.map(selection => ({
        country: selection.competitionCountry, league: selection.competition,
        homeTeam: selection.homeTeam, awayTeam: selection.awayTeam, kickoffAt: selection.kickoffAt,
        marketFamily: selection.marketFamily, selection: selection.outcome, oddsDecimal: selection.oddsDecimal,
      })));
    }} /> : null;
  const mobileCardActions = codeAction || bookingAction || copyAction
    ? <ActionPair data-wide-booking="">{codeAction}{bookingAction}{copyAction}</ActionPair> : null;
  const mobileAfterMetadata = mobileCardActions || accessAction || error && !payment
    ? <Actions>{accessAction}{mobileCardActions}{error && !payment && <small role="alert">{error}</small>}</Actions> : null;
  const desktopAfterMetadata = accessAction || error && !payment
    ? <Actions data-header-access>{accessAction}{error && !payment && <small role="alert">{error}</small>}</Actions> : null;
  return <>
    <AppLoading active={loading || busy} />
    <SlipCardSummary tipsterHeader totalOdds={odds} averageProbability={validAverage} guestHeader={compactHeader} subscriberHeader={wideBooking} averageProbabilityText={validAverage === null ? "–" : `${Math.round(validAverage * 100)}%`}
      selectionCount={card.selectionCount} index={0} locale={locale} kickoffAt={card.kickoffAt ?? null}
      status={status} outcome={outcome} showRank={false} showNumber={false}
      collapsible={!card.locked || systemGenerated && !!card.preview?.length} expanded={expanded}
      ordinaryTipster={ordinary && !compactHeader}
      onExpandedChange={toggle} headerAction={card.shareable ? <SlipShareAction publicHref={shareHref} locale={locale} iconOnly /> : null}
      desktopHeaderAction={desktop ? <>{copyAction}{codeAction}{bookingAction}</> : undefined}
      metadataContent={desktop && !systemGenerated ? performanceMetrics : null}
      leadingContent={<Header>{systemGenerated ? <SystemIdentity data-slip-source-identity><BrandMark alt="" /><strong>Goal Hint</strong><BookingFlag scope={card.bookingCountry} /></SystemIdentity>
        : <TipsterIdentity data-slip-source-identity><UserIcon aria-hidden="true" />
          <span data-tipster-code>{card.tipsterCode}</span><span data-tipster-id-separator aria-hidden="true">–</span>
          <span data-tipster-nickname title={card.tipsterNickname}>{card.tipsterNickname}</span>
        </TipsterIdentity>}
        {!desktop && (!compactHeader || !systemGenerated) && performanceMetrics}
      </Header>}
      afterMetadata={desktop ? desktopAfterMetadata : mobileAfterMetadata}>
      {expanded && !card.locked && (systemGenerated ? slip.selections : detail?.selections) && <ol data-slip-selections aria-label="Slip selections">
        {(systemGenerated ? slip.selections : detail?.selections)?.map((selection, index) => {
          const state = systemGenerated && refreshedStates?.find(item => item.fixtureId === selection.fixtureId
            && item.family === selection.marketFamily && item.selection === selection.outcome);
          const current = state ? { ...selection, fixtureStatus: state.status, liveClock: state.liveClock,
            score: state.score, selectionResult: state.outcome } : selection;
          return <TipsterSlipSelectionRow key={selection.fixtureId} selection={current} position={index + 1}
            locale={locale} showForecastProbability {...(partialExclusions[selection.fixtureId] ? { partialReason: partialExclusions[selection.fixtureId]! } : {})} />;
        })}</ol>}
      {expanded && systemGenerated && card.locked && card.preview && <MatchCardLayoutContext value={desktop}>
        {card.preview.map(({ fixture, pick }, index) => <MatchCard key={fixture.fixtureId} fixture={fixture} locale={locale}
          interactive={!desktop} signedIn={signedIn} accessReturnTo={shareHref} {...(desktop ? { desktopDatePrefix: <SlipMatchNumber position={index + 1} locale={locale} /> } : { position: index + 1 })}
          headingLevel={3} lockedPrediction={pick === null} showCopyActions
          analysisSlug={canonicalMatchSlug(fixture.homeTeam.name, fixture.awayTeam.name)} {...(pick ? { snapshotPick: pick } : {})} />)}
      </MatchCardLayoutContext>}
    </SlipCardSummary>
    {payment && <CriteriaDialog id={paymentId} open locale={locale} title={review ? "Payment Under Review" : "Unlock Slip"}
      closeLabel="Close payment" onCancel={() => { if (!busy) { setPayment(false); setError(null); } }} busy={busy} hideFooter footer={null}>
      {review ? <Stack $gap="sm"><p role="status">Waiting for provider confirmation.</p>
        {resume && <Button type="button" disabled={busy} onClick={() => window.location.assign(resume)}>Resume payment</Button>}
        <Button type="button" disabled={busy} onClick={() => void checkPayment()}>{busy ? "Checking…" : "Check payment status"}</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void openPayment(true)}>Start another payment</Button>
      </Stack> : !methods.length ? <p role="status">This UGX slip is unavailable for your registered number or payment method.</p> : <form onSubmit={buy}><Stack $gap="sm">
        {challenge ? <>
          <TextInput name="otp" label={`SMS code for phone ${challenge.phone}`} inputMode="numeric" autoComplete="one-time-code" required />
          <Button type="button" variant="secondary" disabled={busy} onClick={() => setChallenge(null)}>Change number</Button>
        </> : <>
          <PaymentRoutes disabled={busy}><legend>Pay with</legend>
            {methods.map(method => <label key={method}><input type="radio" name="payerRoute" checked={payer === method}
              onChange={() => setPayer(method)} />{method === "card" ? "Visa Card" : method === "alternate" ? "Another number" : "Goal Hint registered number"}</label>)}
          </PaymentRoutes>
          {payer === "alternate" && <TextInput name="alternatePhone" label="Mobile Money phone" type="tel" inputMode="tel" autoComplete="tel" required />}
        </>}
        <label><input type="checkbox" name="confirm" required /> I have reviewed the purchase and agree to the <TextLink href="/en/terms">Terms</TextLink>.</label>
        <Button type="submit" disabled={busy}>{payer === "alternate" && !challenge ? "Send SMS code" : "Pay " + money(card.priceUgx)}</Button>
      </Stack></form>}
      {error && <p role="alert">{error}</p>}
    </CriteriaDialog>}
    {codes && detail && !card.locked && !detail.locked && <SlipBookmakerCodesDialog key={codes} initial={detail.codes ?? []} locale={locale} onClose={() => {
      setCodes(null); requestAnimationFrame(() => bookingTrigger.current?.focus({ preventScroll: true }));
    }}
      {...(codes === "manage" && { onGenerate: async (bookmaker, requestId, verifyIntent) => await postAction({ action: "generate-booking-code", bookmakerKey: bookmaker.manageBetCodesKey,
        requestId, verifyIntent, slipCode: slip.code }) as unknown as GeneratedBookingCode,
        onPartial: exclusions => setPartialExclusions(Object.fromEntries(exclusions.map(item => [item.fixtureId, item.reason]))), returnTo: shareHref })}
      {...(codes === "manage" && { onSave: async (entries: SlipBookmakerCodeView[]) => {
        await postAction({ action: "bookmaker-codes", code: slip.code, codes: entries.map(({ id, code }) => ({ bookmakerId: id, code })) });
        await loadDetail();
        onRefresh();
      } })} />}
  </>;
}
