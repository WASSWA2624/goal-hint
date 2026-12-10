"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button, TextInput } from "@/components/ui/controls";
import { CardIcon, ChevronLeftIcon } from "@/components/ui/icons";
import { PhoneInput } from "@/components/ui/phone-input";
import type { CheckoutQuote } from "@/domain/checkout";
import type { FlutterwaveNetwork } from "@/domain/flutterwave-checkout";
import { informationHref } from "@/domain/navigation-paths";
import { formatPhone, normalizePhone } from "@/domain/phone";
import { validUgandanMobilePhone } from "@/domain/phone-mobile";
import { formatPlanLength, formatUgx, type SubscriptionPlanView } from "@/domain/subscription-plans";
import { parseVerificationCode } from "@/domain/verification-code";
import { createMessages } from "@/i18n/messages";
import type { PayerRoute } from "./checkout-draft";
import { CheckoutActions, CheckoutStepActions } from "./checkout-parts";
import { MobileMoneyLogo } from "./mobile-money-logo";
import { Assent } from "./subscribe-styles";
import {
  PayActionGroup, PayActionRow, PayAssent, PayChoiceList, PayCodeDetails, PayDirectForm, PayLayout, PayMethod, PayMethods,
  PayNote, PayPrimary, PayProvider, PayProviderMark, PayProviders, PayTotal, PayWallet,
} from "./checkout-pay-styles";

const providers = [{ method: "mtn", name: "MTN Mobile Money", shortName: "MTN" },
  { method: "airtel", name: "Airtel Money", shortName: "Airtel" }] as const;

export type CheckoutChallenge = {
  challengeId: string; payerPhone: string; issuedAt: string; expiresAt: string; resendAt: string; receivedAt: number;
};

export function CheckoutTerms({ locale, checked, disabled, confirmation, onChange }: {
  locale: string; checked: boolean; disabled: boolean; confirmation: string; onChange: (checked: boolean) => void;
}) {
  return <Assent><input type="checkbox" required disabled={disabled} checked={checked} onChange={event => onChange(event.currentTarget.checked)} />
    <span>{confirmation} <a href={informationHref("terms", locale)} target="_blank" rel="noopener">{createMessages(locale).text("account.terms")}</a>.</span>
  </Assent>;
}

function CheckoutQuoteTotal({ quote, pending, topUp }: { quote: CheckoutQuote | null; pending: boolean; topUp: boolean }) {
  return <PayTotal aria-live="polite" aria-atomic="true" aria-busy={pending} data-checkout-total>
    <div><span>{topUp ? "Top-up amount" : "Total"}</span><strong data-pay-amount>{quote ? formatUgx(quote.totalUgx ?? quote.priceUgx) : "—"}</strong></div>
    {quote && quote.walletUgx > 0 && quote.amountToSend > 0 && <PayNote data-pay-wallet-breakdown>
      Wallet contribution {formatUgx(quote.walletUgx)} · Cash due {formatUgx(quote.amountToSend)}
    </PayNote>}
  </PayTotal>;
}

export function CheckoutPaymentFooter({ locale, label, consentAction, busy, disabled, onBack }: {
  locale: string; label: string; consentAction?: string; busy: boolean; disabled: boolean; onBack: () => void;
}) {
  const id = useId();
  return <PayActionGroup>
    <PayActionRow>
      <Button type="button" variant="secondary" disabled={busy} onClick={onBack}><ChevronLeftIcon />Back</Button>
      <PayPrimary type="submit" disabled={disabled} aria-describedby={consentAction ? id : undefined}>{label}</PayPrimary>
    </PayActionRow>
    {consentAction && <PayAssent id={id} data-pay-assent>
      {consentAction} to confirm total &amp; accept <a href={informationHref("terms", locale)} target="_blank" rel="noopener">{createMessages(locale).text("account.terms")}</a>.
    </PayAssent>}
  </PayActionGroup>;
}

type CheckoutPayProps = {
  locale: string;
  plan: SubscriptionPlanView | undefined;
  topUp: boolean;
  selectionStep: boolean;
  quote: CheckoutQuote | null;
  quotePending: boolean;
  route: PayerRoute;
  registeredAvailable: boolean;
  alternateAvailable: boolean;
  useWallet: boolean;
  availableWalletUgx: number;
  walletFallback: boolean;
  disabled: boolean;
  payerLocked: boolean;
  onRouteChange: (route: PayerRoute) => void;
  onWalletChange: (enabled: boolean) => void;
  onBack: () => void;
  onContinue: () => void;
  children: React.ReactNode;
};

export function CheckoutPay({ locale, plan, topUp, selectionStep, quote, quotePending, route, registeredAvailable, alternateAvailable,
  useWallet, availableWalletUgx, walletFallback, disabled, payerLocked, onRouteChange, onWalletChange, onBack, onContinue, children }: CheckoutPayProps) {
  const id = useId(), m = createMessages(locale);
  const walletSelected = walletFallback && useWallet;
  const showMethods = selectionStep || topUp && !payerLocked;
  const showWallet = !selectionStep && route === "alternate" && !payerLocked && !!plan && availableWalletUgx > 0;
  return <PayLayout data-checkout-pay data-payment-selection={selectionStep || undefined} aria-busy={disabled || quotePending}>
    {selectionStep && plan ? <PayTotal data-pay-package>
      <div><span data-pay-package-part="name">{plan.name}</span>
        <strong data-pay-package-part="amount" data-pay-amount>{formatUgx(plan.priceUgx)}</strong></div>
      <PayNote>{formatPlanLength(plan.durationDays)}</PayNote>
    </PayTotal> : <CheckoutQuoteTotal quote={quote} pending={quotePending} topUp={topUp} />}
    {showMethods && <PayMethods aria-label="Payment methods" data-pay-methods>
      <PayProviders disabled={disabled}>
        <legend data-pay-methods-heading>{m.text("checkout.payUsing")}</legend>
        <PayChoiceList>
          <PayMethod data-pay-method="registered" data-analytics-ignore>
            <input type="radio" name={id} value="registered" checked={route === "registered" && !walletSelected} disabled={!registeredAvailable}
              onChange={() => onRouteChange("registered")} />
            <strong>{m.text("checkout.flutterwave.method")}</strong>
          </PayMethod>
          {walletFallback ? <PayMethod data-pay-method="wallet">
            <input type="radio" name={id} value="wallet" checked={walletSelected} onChange={() => onWalletChange(true)} />
            <strong>Pay from wallet</strong>
          </PayMethod> : <PayMethod data-pay-method="alternate">
            <input type="radio" name={id} value="alternate" checked={route === "alternate"} disabled={!alternateAvailable}
              onChange={() => onRouteChange("alternate")} />
            <strong>Pay with another number</strong>
          </PayMethod>}
        </PayChoiceList>
      </PayProviders>
      {!registeredAvailable && !alternateAvailable && !walletFallback && <PayNote role="status">Mobile Money is temporarily unavailable.</PayNote>}
      {!registeredAvailable && alternateAvailable && <PayNote role="status">{m.text("checkout.flutterwave.registeredUnavailable")}</PayNote>}
      {registeredAvailable && !alternateAvailable && !walletFallback && <PayNote role="status">Verification by SMS is currently unavailable for another number.</PayNote>}
    </PayMethods>}
    {showWallet && <PayMethods aria-label="Wallet funding" data-pay-wallet>
      <div>
        <PayWallet><CardIcon /><span><strong>Use wallet balance</strong><small>{formatUgx(availableWalletUgx)} available</small></span>
          <input type="checkbox" name="checkout-wallet" checked={useWallet} disabled={disabled}
            onChange={event => onWalletChange(event.target.checked)} />
        </PayWallet>
        <PayNote>{availableWalletUgx >= plan.priceUgx ? "Your balance can cover the full package." : "Apply your balance and pay the rest with Mobile Money."}</PayNote>
      </div>
    </PayMethods>}
    {selectionStep ? <CheckoutStepActions label={m.text("subscribe.wizard.continue")} disabled={disabled}
      advanceDisabled={!plan || !route && !walletSelected} onBack={onBack} onNext={onContinue} /> : children}
  </PayLayout>;
}

type MobileMoneyPaymentProps = {
  locale: string; route: Exclude<PayerRoute, "">;
  busy: boolean; quote: CheckoutQuote | null; quotePending: boolean; challenge: CheckoutChallenge | null;
  onRetry: () => void; onSend: (network: FlutterwaveNetwork, phone: string) => void;
  onVerify: (network: FlutterwaveNetwork, code: string) => void; onChangeNumber: () => void; onBack: () => void;
};

export function CheckoutMobileMoneyPayment({ locale, route, busy, quote, quotePending,
  challenge, onRetry, onSend, onVerify, onChangeNumber, onBack }: MobileMoneyPaymentProps) {
  const id = useId(), m = createMessages(locale);
  const [network, setNetwork] = useState<FlutterwaveNetwork | "">("");
  const [phone, setPhone] = useState("256");
  const [code, setCode] = useState("");
  const [clock, setClock] = useState(0);
  const challengeWasShown = useRef(false);
  const codeInput = useRef<HTMLInputElement>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const alternate = route === "alternate";
  const parsedCode = parseVerificationCode(code);
  const validPhone = validUgandanMobilePhone(phone);
  const canContinue = !busy && !quotePending && !!quote && !!network && (!alternate || !!challenge || !!validPhone);
  const serverTime = challenge ? Date.parse(challenge.issuedAt) + Math.max(0, clock - challenge.receivedAt) : 0;
  const expired = !!challenge && serverTime >= Date.parse(challenge.expiresAt);
  const canResend = !!challenge && serverTime >= Date.parse(challenge.resendAt);
  useEffect(() => {
    if (!challenge) {
      if (challengeWasShown.current) phoneInput.current?.focus({ preventScroll: true });
      challengeWasShown.current = false;
      return;
    }
    challengeWasShown.current = true;
    codeInput.current?.focus({ preventScroll: true });
    const updateClock = () => setClock(performance.now());
    const serverTimeAtReceipt = Date.parse(challenge.issuedAt);
    const timers = [challenge.resendAt, challenge.expiresAt].map(deadline => {
      const remaining = Date.parse(deadline) - serverTimeAtReceipt - (performance.now() - challenge.receivedAt);
      return setTimeout(updateClock, Math.max(0, Math.ceil(remaining)));
    });
    document.addEventListener("visibilitychange", updateClock);
    return () => {
      timers.forEach(clearTimeout);
      document.removeEventListener("visibilitychange", updateClock);
    };
  }, [challenge]);
  return <PayDirectForm aria-label={alternate ? "Pay with another number" : m.text("checkout.flutterwave.method")}
    noValidate aria-busy={busy || quotePending} onSubmit={event => {
      event.preventDefault();
      if (!network || !canContinue) return;
      if (challenge) {
        if (parsedCode && !expired) onVerify(network, parsedCode);
      } else onSend(network, validPhone ?? "");
    }}>
    {challenge ? <>
      <PayCodeDetails>
        <h3>Enter SMS code</h3>
        <PayNote data-pay-challenge-phone data-analytics-ignore>Code sent to +{formatPhone(challenge.payerPhone)}</PayNote>
        {expired ? <PayNote role="status">This code has expired. Request another code.</PayNote>
          : <PayNote>Use this code once within 24 hours.</PayNote>}
      </PayCodeDetails>
      <TextInput ref={codeInput} label="SMS code" name="checkout-code" value={code} onChange={event => setCode(event.currentTarget.value)}
        autoComplete="one-time-code" inputMode="numeric" required disabled={busy || expired} data-analytics-ignore />
      <CheckoutPaymentFooter locale={locale} label="Verify and pay" consentAction="Pay" busy={busy}
        disabled={!canContinue || expired || !parsedCode} onBack={onBack} />
      <CheckoutActions>
        <Button variant="secondary" disabled={busy || !canResend || !canContinue} onClick={() => {
          if (network) { setCode(""); onSend(network, challenge.payerPhone); }
        }}>Resend code</Button>
        <Button variant="quiet" disabled={busy} onClick={() => {
          setCode(""); onChangeNumber();
        }}>Change number</Button>
      </CheckoutActions>
    </> : <>
      {alternate && <PhoneInput ref={phoneInput} label="Uganda mobile number" value={phone} required disabled={busy} data-analytics-ignore
        onValueChange={setPhone}
        error={!phone.replace(/^\+/u, "").startsWith("256") && !!normalizePhone(phone) ? "Enter a Uganda mobile number." : undefined} />}
      <PayProviders disabled={busy}>
        <legend>{m.text("checkout.flutterwave.network")}</legend>
        <PayChoiceList $twoColumns>
          {providers.map(({ method, name, shortName }) => <PayProvider key={method} data-pay-provider={method}>
            <input type="radio" name={id} value={method} aria-label={name} checked={network === method}
              required onChange={() => setNetwork(method)} />
            <PayProviderMark><MobileMoneyLogo network={method} /></PayProviderMark>
            <strong aria-hidden="true"><span data-pay-provider-short>{shortName}</span><span data-pay-provider-full>{name}</span></strong>
          </PayProvider>)}
        </PayChoiceList>
      </PayProviders>
      {alternate && <PayNote>Verify phone number by SMS</PayNote>}
      <CheckoutPaymentFooter locale={locale} label={alternate ? "Send SMS code" : m.text("subscribe.wizard.continue")}
        {...(!alternate && { consentAction: m.text("subscribe.wizard.continue") })} busy={busy} disabled={!canContinue} onBack={onBack} />
    </>}
    {!quote && !quotePending && <Button type="button" variant="secondary" disabled={busy} onClick={onRetry}>{m.text("checkout.flutterwave.retryQuote")}</Button>}
  </PayDirectForm>;
}
