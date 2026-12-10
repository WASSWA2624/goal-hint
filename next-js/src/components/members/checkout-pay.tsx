"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button, TextInput } from "@/components/ui/controls";
import { CardIcon, ChevronRightIcon } from "@/components/ui/icons";
import { PhoneInput } from "@/components/ui/phone-input";
import type { CheckoutQuote } from "@/domain/checkout";
import type { FlutterwaveNetwork } from "@/domain/flutterwave-checkout";
import { informationHref } from "@/domain/navigation-paths";
import { normalizePhone } from "@/domain/phone";
import { validUgandanMobilePhone } from "@/domain/phone-mobile";
import { formatPlanLength, formatUgx, type SubscriptionPlanView } from "@/domain/subscription-plans";
import { parseVerificationCode } from "@/domain/verification-code";
import { createMessages } from "@/i18n/messages";
import type { PayerRoute } from "./checkout-draft";
import { CheckoutActions } from "./checkout-parts";
import { MobileMoneyLogo } from "./mobile-money-logo";
import { Assent } from "./subscribe-styles";
import {
  PayAmount, PayChoiceList, PayDirectForm, PayLayout, PayMethod, PayMethods, PayNote, PayPrimary,
  PayPackage, PayProvider, PayProviderMark, PayProviders, PayRewards, PayTextAction, PayWallet,
} from "./checkout-pay-styles";

const providers = [{ method: "mtn", name: "MTN Mobile Money", shortName: "MTN" },
  { method: "airtel", name: "Airtel Money", shortName: "Airtel" }] as const;

export type CheckoutChallenge = { challengeId: string; maskedPhone: string; expiresAt: string; resendAt: string };

export function CheckoutTerms({ locale, checked, disabled, confirmation, onChange }: {
  locale: string; checked: boolean; disabled: boolean; confirmation: string; onChange: (checked: boolean) => void;
}) {
  return <Assent><input type="checkbox" required disabled={disabled} checked={checked} onChange={event => onChange(event.currentTarget.checked)} />
    <span>{confirmation} <a href={informationHref("terms", locale)} target="_blank" rel="noopener">{createMessages(locale).text("account.terms")}</a>.</span>
  </Assent>;
}

export function CheckoutQuoteTotal({ quote, pending }: { quote: CheckoutQuote | null; pending: boolean }) {
  return <div aria-live="polite" aria-atomic="true" aria-busy={pending} data-checkout-total>
    {quote && <>
      <PayNote>{quote.purpose === "topup" ? "Top-up amount" : "Total"}</PayNote>
      <PayAmount data-pay-amount>{formatUgx(quote.totalUgx ?? quote.priceUgx)}</PayAmount>
      {quote.walletUgx > 0 && quote.amountToSend > 0 && <PayNote data-pay-wallet-breakdown>
        Wallet contribution {formatUgx(quote.walletUgx)} · Cash due {formatUgx(quote.amountToSend)}
      </PayNote>}
    </>}
  </div>;
}

type CheckoutPayProps = {
  locale: string;
  plan?: Pick<SubscriptionPlanView, "name" | "priceUgx" | "durationDays"> | undefined;
  topUpAmount?: number | undefined;
  route: PayerRoute;
  maskedRegisteredPhone?: string | null | undefined;
  registeredAvailable: boolean;
  alternateAvailable: boolean;
  useWallet: boolean;
  availableWalletUgx: number;
  availableEarnedDays: number;
  disabled: boolean;
  payerLocked: boolean;
  onRouteChange: (route: PayerRoute) => void;
  onWalletChange: (enabled: boolean) => void;
  onChangePackage: () => void;
  onRedeem: () => void;
  children: React.ReactNode;
};

export function CheckoutPay({ locale, plan, topUpAmount, route, maskedRegisteredPhone, registeredAvailable, alternateAvailable,
  useWallet, availableWalletUgx, availableEarnedDays, disabled, payerLocked, onRouteChange, onWalletChange, onChangePackage, onRedeem, children }: CheckoutPayProps) {
  const id = useId(), m = createMessages(locale);
  const [currency, amount] = formatUgx(plan?.priceUgx ?? topUpAmount ?? 0).split(" ");
  const walletAvailable = !!plan && availableWalletUgx > 0 &&
    (availableWalletUgx >= plan.priceUgx || registeredAvailable || alternateAvailable);
  return <PayLayout data-checkout-pay>
    <PayPackage data-pay-package>
      <div>
        <strong data-pay-package-part="name">{plan?.name ?? "Wallet top-up"}</strong>
        {plan && <span data-pay-package-part="duration">{formatPlanLength(plan.durationDays)}</span>}
      </div>
      <strong data-pay-package-part="amount"><span>{currency}</span> {amount}</strong>
      <PayTextAction type="button" variant="quiet" disabled={disabled} onClick={onChangePackage} data-pay-package-part="change">
        {plan ? "Change package" : "Change amount"}
      </PayTextAction>
    </PayPackage>
    <PayMethods aria-label="Payment methods" data-pay-methods>
      <PayProviders disabled={disabled || payerLocked}>
        <legend data-pay-methods-heading>{m.text("checkout.payUsing")}</legend>
        <PayChoiceList>
          <PayMethod data-pay-method="registered" data-analytics-ignore>
            <input type="radio" name={id} value="registered" checked={route === "registered"} disabled={!registeredAvailable}
              aria-labelledby={id + "-registered"} aria-describedby={maskedRegisteredPhone ? id + "-phone" : undefined}
              onChange={() => onRouteChange("registered")} />
            <span>
              <strong id={id + "-registered"}>{m.text("checkout.flutterwave.method")}</strong>
              {maskedRegisteredPhone && <small id={id + "-phone"} data-pay-registered-phone>{maskedRegisteredPhone}</small>}
            </span>
          </PayMethod>
          <PayMethod data-pay-method="alternate">
            <input type="radio" name={id} value="alternate" checked={route === "alternate"} disabled={!alternateAvailable}
              onChange={() => onRouteChange("alternate")} />
            <strong>Pay with another number</strong>
          </PayMethod>
        </PayChoiceList>
      </PayProviders>
      {!registeredAvailable && !alternateAvailable && <PayNote role="status">Mobile Money is unavailable for a new payment. Check any pending payment or try again.</PayNote>}
      {!registeredAvailable && alternateAvailable && <PayNote role="status">{m.text("checkout.flutterwave.registeredUnavailable")}</PayNote>}
      {registeredAvailable && !alternateAvailable && <PayNote role="status">Verification by SMS is currently unavailable for another number.</PayNote>}
      {walletAvailable && <div data-pay-wallet>
        <PayWallet><CardIcon /><span><strong>Use wallet balance</strong><small>{formatUgx(availableWalletUgx)} available</small></span>
          <input type="checkbox" name="checkout-wallet" checked={useWallet} disabled={disabled || payerLocked}
            onChange={event => onWalletChange(event.target.checked)} />
        </PayWallet>
        <PayNote>{plan && availableWalletUgx >= plan.priceUgx ? "Your balance can cover the full package." : "Apply your balance and pay the rest with Mobile Money."}</PayNote>
      </div>}
      {availableEarnedDays > 0 && <PayRewards data-pay-earned-days>
        <PayNote>{availableEarnedDays} earned {availableEarnedDays === 1 ? "day" : "days"} available</PayNote>
        <PayTextAction type="button" variant="quiet" disabled={disabled} onClick={onRedeem}>Redeem earned days<ChevronRightIcon /></PayTextAction>
      </PayRewards>}
    </PayMethods>
    {children}
  </PayLayout>;
}

type MobileMoneyPaymentProps = {
  locale: string; route: Exclude<PayerRoute, "">; accepted: boolean; onAccept: (accepted: boolean) => void;
  busy: boolean; quote: CheckoutQuote | null; quotePending: boolean; challenge: CheckoutChallenge | null;
  onRetry: () => void; onSend: (network: FlutterwaveNetwork, phone: string) => void;
  onVerify: (network: FlutterwaveNetwork, code: string) => void; onChangeNumber: () => void;
};

export function CheckoutMobileMoneyPayment({ locale, route, accepted, onAccept, busy, quote, quotePending,
  challenge, onRetry, onSend, onVerify, onChangeNumber }: MobileMoneyPaymentProps) {
  const id = useId(), m = createMessages(locale);
  const [network, setNetwork] = useState<FlutterwaveNetwork | "">("");
  const [phone, setPhone] = useState("256");
  const [code, setCode] = useState("");
  const [now, setNow] = useState(0);
  const challengeWasShown = useRef(false);
  const codeInput = useRef<HTMLInputElement>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const alternate = route === "alternate";
  const parsedCode = parseVerificationCode(code);
  const validPhone = validUgandanMobilePhone(phone);
  const canContinue = !busy && !quotePending && !!quote && accepted && !!network && (!alternate || validPhone);
  const expired = !!challenge && now >= Date.parse(challenge.expiresAt);
  const networkName = providers.find(provider => provider.method === network)?.name;
  const canResend = !!challenge && now >= Date.parse(challenge.resendAt);
  useEffect(() => {
    if (!challenge) {
      if (challengeWasShown.current) phoneInput.current?.focus({ preventScroll: true });
      challengeWasShown.current = false;
      return;
    }
    challengeWasShown.current = true;
    codeInput.current?.focus({ preventScroll: true });
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [challenge]);
  return <PayDirectForm aria-label={alternate ? "Pay with another number" : m.text("checkout.flutterwave.method")}
    noValidate aria-busy={busy || quotePending} onSubmit={event => {
      event.preventDefault();
      if (!network || !canContinue) return;
      if (challenge) {
        if (parsedCode && !expired) onVerify(network, parsedCode);
      } else onSend(network, phone);
    }}>
    <CheckoutQuoteTotal quote={quote} pending={quotePending} />
    {challenge ? <>
      {networkName && <PayNote>{networkName}</PayNote>}
      <PayNote role="status">{expired ? "This code has expired. Request another code." : <>Enter the code sent to {challenge.maskedPhone}. Flutterwave opens after verification so you can approve the Mobile Money payment.</>}</PayNote>
      <TextInput ref={codeInput} label="SMS code" name="checkout-code" value={code} onChange={event => setCode(event.currentTarget.value)}
        autoComplete="one-time-code" inputMode="numeric" required disabled={busy || expired} data-analytics-ignore />
      <PayPrimary type="submit" disabled={!canContinue || expired || !parsedCode}>Verify and pay</PayPrimary>
      <CheckoutActions>
        <Button variant="secondary" disabled={busy || !canResend || !canContinue} onClick={() => {
          if (network) { setCode(""); onSend(network, phone); }
        }}>Resend code</Button>
        <Button variant="quiet" disabled={busy} onClick={() => {
          setCode(""); onChangeNumber();
        }}>Change number</Button>
      </CheckoutActions>
    </> : <>
      {alternate && <PhoneInput ref={phoneInput} label="Uganda mobile number" value={phone} required disabled={busy} data-analytics-ignore
        onValueChange={value => { setPhone(value); onAccept(false); }}
        error={!phone.replace(/^\+/u, "").startsWith("256") && !!normalizePhone(phone) ? "Enter a Uganda mobile number." : undefined} />}
      <PayProviders disabled={busy}>
        <legend>{m.text("checkout.flutterwave.network")}</legend>
        <PayChoiceList $twoColumns>
          {providers.map(({ method, name, shortName }) => <PayProvider key={method} data-pay-provider={method}>
            <input type="radio" name={id} value={method} aria-label={name} checked={network === method}
              required onChange={() => { setNetwork(method); onAccept(false); }} />
            <PayProviderMark><MobileMoneyLogo network={method} /></PayProviderMark>
            <strong aria-hidden="true"><span data-pay-provider-short>{shortName}</span><span data-pay-provider-full>{name}</span></strong>
          </PayProvider>)}
        </PayChoiceList>
      </PayProviders>
      {alternate && <PayNote>The code verifies that you control this number for this checkout. Approve the payment through Mobile Money after verification.</PayNote>}
      <CheckoutTerms locale={locale} checked={accepted} disabled={busy || quotePending || !quote}
        confirmation="I confirm this amount and accept the" onChange={onAccept} />
      <PayPrimary type="submit" disabled={!canContinue}>{alternate ? "Send SMS code" : m.text("subscribe.wizard.continue")}</PayPrimary>
    </>}
    {!quote && !quotePending && <Button type="button" variant="secondary" disabled={busy} onClick={onRetry}>{m.text("checkout.flutterwave.retryQuote")}</Button>}
  </PayDirectForm>;
}
