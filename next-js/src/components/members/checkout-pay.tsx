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
import { formatMoney } from "@/domain/payment-markets";
import { formatPlanLength, type SubscriptionPlanView } from "@/domain/subscription-plans";
import { parseVerificationCode } from "@/domain/verification-code";
import { createMessages } from "@/i18n/messages";
import type { PayerRoute } from "./checkout-draft";
import { CheckoutActions } from "./checkout-parts";
import { MobileMoneyLogo } from "./mobile-money-logo";
import { Assent } from "./subscribe-styles";
import {
  PayActionGroup, PayActionRow, PayAssent, PayChoiceList, PayCodeDetails, PayDirectForm, PayLayout, PayMethod, PayMethods,
  PayMethodFields, PayNote, PayPackage, PayPrimary, PayProvider, PayProviderMark, PayProviders, PayTotal, PayWallet,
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
    <div><span>{topUp ? "Top-up amount" : "Total"}</span><strong data-pay-amount>{quote ? formatMoney(quote.totalUgx ?? quote.priceUgx, quote.currency) : "—"}</strong></div>
    {quote && quote.walletUgx > 0 && quote.amountToSend > 0 && <PayNote data-pay-wallet-breakdown>
      Wallet contribution {formatMoney(quote.walletUgx, quote.currency)} · Cash due {formatMoney(quote.amountToSend, quote.currency)}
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
  alternateAvailable: boolean; cardAvailable?: boolean; international?: boolean;
  useWallet: boolean;
  availableWalletUgx: number;
  walletFallback: boolean;
  disabled: boolean;
  payerLocked: boolean;
  onRouteChange: (route: PayerRoute) => void;
  onWalletChange: (enabled: boolean) => void;
  onBack: () => void;
  walletOnly: boolean;
  phone: string;
  onPhoneChange: (phone: string) => void;
  onContinue: (phone: string) => void;
  onRetry: () => void;
  children: React.ReactNode;
};

export function CheckoutPay({ locale, plan, topUp, selectionStep, quote, quotePending, route, registeredAvailable, alternateAvailable, cardAvailable, international,
  useWallet, availableWalletUgx, walletFallback, walletOnly, phone, onPhoneChange, disabled, payerLocked, onRouteChange,
  onWalletChange, onBack, onContinue, onRetry, children }: CheckoutPayProps) {
  const id = useId(), m = createMessages(locale);
  const checkoutForm = `${id}-submit`;
  const walletSelected = walletFallback && useWallet;
  const alternate = route === "alternate";
  const showMethods = selectionStep || topUp && !payerLocked;
  const showWallet = (alternate || route === "card" || international) && !walletFallback && !payerLocked && !!plan && availableWalletUgx > 0;
  const phoneRef = useRef<HTMLInputElement>(null);
  const wasLocked = useRef(false);
  useEffect(() => {
    if (wasLocked.current && selectionStep && alternate) phoneRef.current?.focus({ preventScroll: true });
    wasLocked.current = payerLocked;
  }, [alternate, payerLocked, selectionStep]);
  const validPhone = alternate ? validUgandanMobilePhone(phone) : null;
  const canContinue = !disabled && !quotePending && !!quote && (walletOnly || !!route && (!alternate || !!validPhone));
  const registeredPrice = !alternate && !walletOnly ? quote?.totalUgx : undefined;
  const label = walletOnly ? "Pay from wallet" : alternate ? "Send SMS code" : m.text("subscribe.wizard.continue");
  return <PayLayout data-checkout-pay data-payment-selection={selectionStep || undefined} aria-busy={disabled || quotePending}>
    {selectionStep && plan ? <PayPackage data-pay-package>
      <div><span data-pay-package-part="name">{plan.name}</span>
        <span data-pay-package-part="duration">{formatPlanLength(plan.durationDays)}</span>
        <strong data-pay-package-part="amount" data-pay-amount>{formatMoney(registeredPrice ?? plan.priceUgx, plan.currency)}</strong></div>
    </PayPackage> : <CheckoutQuoteTotal quote={quote} pending={quotePending} topUp={topUp} />}
    {showMethods && <PayMethods aria-label="Payment methods" data-pay-methods>
      <PayProviders disabled={disabled}>
        <legend data-pay-methods-heading>{m.text("checkout.payUsing")}</legend>
        <PayChoiceList>
          {(!international || registeredAvailable) && <PayMethod data-pay-method="registered" data-analytics-ignore>
            <input type="radio" name={id} value="registered" checked={route === "registered" && !walletSelected} disabled={!registeredAvailable}
              onChange={() => onRouteChange("registered")} />
            <strong>{m.text("checkout.flutterwave.method")}</strong>
          </PayMethod>}
          {walletFallback ? <PayMethod data-pay-method="wallet">
            <input type="radio" name={id} value="wallet" checked={walletSelected} onChange={() => onWalletChange(true)} />
            <strong>Pay from wallet</strong>
          </PayMethod> : !international && <PayMethodFields>
            <PayMethod data-pay-method="alternate">
              <input type="radio" name={id} value="alternate" checked={alternate} disabled={!alternateAvailable}
                onChange={() => onRouteChange("alternate")} />
              <strong>Pay with another number</strong>
            </PayMethod>
            {selectionStep && alternate && <CheckoutPayerPhone ref={phoneRef} form={checkoutForm} phone={phone}
              disabled={disabled} onPhoneChange={onPhoneChange} />}
          </PayMethodFields>}
          {cardAvailable && <PayMethod data-pay-method="card">
            <input type="radio" name={id} value="card" checked={route === "card" && !walletSelected} onChange={() => onRouteChange("card")} />
            <strong>Visa Card</strong>
          </PayMethod>}
        </PayChoiceList>
      </PayProviders>
      {!cardAvailable && !registeredAvailable && !alternateAvailable && !walletFallback && <PayNote role="status">Mobile Money is temporarily unavailable.</PayNote>}
      {!registeredAvailable && alternateAvailable && <PayNote role="status">{m.text("checkout.flutterwave.registeredUnavailable")}</PayNote>}
      {!international && registeredAvailable && !alternateAvailable && !walletFallback && <PayNote role="status">Verification by SMS is currently unavailable for another number.</PayNote>}
    </PayMethods>}
    {showWallet && <PayMethods aria-label="Wallet funding" data-pay-wallet>
      <div>
        <PayWallet><CardIcon /><span><strong>Use wallet balance</strong><small>{formatMoney(availableWalletUgx, plan.currency)} available</small></span>
          <input type="checkbox" name="checkout-wallet" checked={useWallet} disabled={disabled}
            onChange={event => onWalletChange(event.target.checked)} />
        </PayWallet>
        <PayNote>{availableWalletUgx >= plan.priceUgx ? "Your balance can cover the full package." : route === "card" ? "Apply your balance and pay the rest by card." : "Apply your balance and pay the rest with Mobile Money."}</PayNote>
      </div>
    </PayMethods>}
    {selectionStep && !topUp && (alternate || walletOnly || useWallet) && <CheckoutQuoteTotal quote={quote} pending={quotePending} topUp={false} />}
    {selectionStep ? <PayDirectForm id={checkoutForm} noValidate onSubmit={event => {
      event.preventDefault();
      if (canContinue) onContinue(validPhone ?? "");
    }}>
      <CheckoutPaymentFooter locale={locale} label={label} busy={disabled} disabled={!canContinue} onBack={onBack}
        {...(walletOnly ? { consentAction: "Pay" } : !alternate ? { consentAction: label } : {})} />
      {!!route && !quote && !quotePending && <Button variant="secondary" disabled={disabled}
        onClick={onRetry}>{m.text("checkout.flutterwave.retryQuote")}</Button>}
    </PayDirectForm> : children}
  </PayLayout>;
}

function CheckoutPayerPhone({ ref, form, phone, disabled, onPhoneChange }: {
  ref?: React.Ref<HTMLInputElement>; form?: string; phone: string; disabled: boolean; onPhoneChange: (phone: string) => void;
}) {
  return <PhoneInput ref={ref} form={form} label="Uganda mobile number" value={phone} required disabled={disabled} data-analytics-ignore
    onValueChange={onPhoneChange}
    error={!phone.replace(/^\+/u, "").startsWith("256") && !!normalizePhone(phone) ? "Enter a Uganda mobile number." : undefined} />;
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
  const challengeWasShown = useRef(false);
  const phoneInput = useRef<HTMLInputElement>(null);
  const alternate = route === "alternate";
  const validPhone = validUgandanMobilePhone(phone);
  const canContinue = !busy && !quotePending && !!quote && !!network && (!alternate || !!validPhone);
  useEffect(() => {
    if (challengeWasShown.current && !challenge) phoneInput.current?.focus({ preventScroll: true });
    challengeWasShown.current = !!challenge;
  }, [challenge]);
  if (challenge) return <CheckoutSmsVerification locale={locale} busy={busy} quote={quote} quotePending={quotePending}
    challenge={challenge} onRetry={onRetry} onVerify={code => { if (network) onVerify(network, code); }}
    onResend={payerPhone => { if (network) onSend(network, payerPhone); }} onChangeNumber={onChangeNumber} onBack={onBack} />;
  return <PayDirectForm aria-label={alternate ? "Pay with another number" : m.text("checkout.flutterwave.method")}
    noValidate aria-busy={busy || quotePending} onSubmit={event => {
      event.preventDefault();
      if (network && canContinue) onSend(network, validPhone ?? "");
    }}>
    {alternate && <CheckoutPayerPhone ref={phoneInput} phone={phone} disabled={busy} onPhoneChange={setPhone} />}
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
    {!quote && !quotePending && <Button type="button" variant="secondary" disabled={busy} onClick={onRetry}>{m.text("checkout.flutterwave.retryQuote")}</Button>}
  </PayDirectForm>;
}

export function CheckoutSmsVerification({ locale, busy, quote, quotePending, challenge, onRetry, onResend, onVerify, onChangeNumber, onBack }: {
  locale: string; busy: boolean; quote: CheckoutQuote | null; quotePending: boolean; challenge: CheckoutChallenge;
  onRetry: () => void; onResend: (phone: string) => void; onVerify: (code: string) => void; onChangeNumber: () => void; onBack: () => void;
}) {
  const [code, setCode] = useState("");
  const [clock, setClock] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);
  const parsedCode = parseVerificationCode(code);
  const canContinue = !busy && !quotePending && !!quote;
  const serverTime = Date.parse(challenge.issuedAt) + Math.max(0, clock - challenge.receivedAt);
  const expired = serverTime >= Date.parse(challenge.expiresAt);
  const canResend = serverTime >= Date.parse(challenge.resendAt);
  useEffect(() => {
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
  return <PayDirectForm aria-label="Pay with another number" noValidate aria-busy={busy || quotePending} onSubmit={event => {
    event.preventDefault();
    if (canContinue && parsedCode && !expired) onVerify(parsedCode);
  }}>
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
        setCode(""); onResend(challenge.payerPhone);
      }}>Resend code</Button>
      <Button variant="quiet" disabled={busy} onClick={() => {
        setCode(""); onChangeNumber();
      }}>Change number</Button>
    </CheckoutActions>
    {!quote && !quotePending && <Button type="button" variant="secondary" disabled={busy}
      onClick={onRetry}>{createMessages(locale).text("checkout.flutterwave.retryQuote")}</Button>}
  </PayDirectForm>;
}
