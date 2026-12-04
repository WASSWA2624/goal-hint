"use client";

import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/controls";
import { CardIcon, CheckIcon, ChevronRightIcon, CopyIcon } from "@/components/ui/icons";
import { useCopyFeedback } from "@/components/ui/use-copy-feedback";
import type { FlutterwaveNetwork } from "@/domain/flutterwave-checkout";
import { informationHref } from "@/domain/navigation-paths";
import { formatPhone, localUgandaPhone } from "@/domain/phone";
import type { PublicSubscriptionSettings } from "@/domain/public-subscription-settings";
import { formatPlanLength, formatUgx, type SubscriptionPlanView } from "@/domain/subscription-plans";
import { manualPaymentProvider } from "@/domain/subscription-settings";
import { createMessages } from "@/i18n/messages";
import type { CheckoutDraft } from "./checkout-draft";
import { CheckoutStepActions, type CheckoutPayPreview } from "./checkout-parts";
import { MobileMoneyLogo } from "./mobile-money-logo";
import { Assent } from "./subscribe-styles";
import {
  PayAmount, PayChoiceList, PayDirectForm, PayLayout, PayMethod, PayMethods, PayNote, PayPrimary,
  PayPackage, PayProvider, PayProviderMark, PayProviders, PayRecipient, PayRecipientDetails, PayRewards,
  PayTextAction, PayTransfer, PayTransferCard, PayTransferHeading, PayTransferSlot, PayWallet,
} from "./checkout-pay-styles";

const providers = [{ method: "mtn", name: "MTN Mobile Money", shortName: "MTN" },
  { method: "airtel", name: "Airtel Money", shortName: "Airtel" }] as const;
type Network = typeof providers[number]["method"];

function CheckoutNetworks({ label, name, selected, disabled, settings, onChange }: {
  label: string;
  name: string;
  selected: string;
  disabled: boolean;
  settings?: PublicSubscriptionSettings;
  onChange: (network: Network) => void;
}) {
  const id = useId();
  return <PayProviders disabled={disabled}>
    <legend>{label}</legend>
    <PayChoiceList $twoColumns>
      {providers.map(({ method, name: providerName, shortName }) => {
        const unavailable = settings && manualPaymentProvider(settings, method).reason;
        return <PayProvider key={method} data-pay-provider={method}>
          <input type="radio" name={name} value={method} aria-label={providerName}
            aria-describedby={unavailable ? `${id}-${method}` : undefined} checked={selected === method}
            disabled={!!unavailable} required={!settings} onChange={() => onChange(method)} />
          <PayProviderMark><MobileMoneyLogo network={method} /></PayProviderMark>
          <strong aria-hidden="true"><span data-pay-provider-short>{shortName}</span><span data-pay-provider-full>{providerName}</span></strong>
          {unavailable && <small id={`${id}-${method}`}>{unavailable}</small>}
        </PayProvider>;
      })}
    </PayChoiceList>
  </PayProviders>;
}

export function CheckoutRegisteredPayment({ locale, accepted, onAccept, busy, quoteReady, quotePending, onRetry, onPay }: {
  locale: string;
  accepted: boolean;
  onAccept: (accepted: boolean) => void;
  busy: boolean;
  quoteReady: boolean;
  quotePending: boolean;
  onRetry: () => void;
  onPay: (network: FlutterwaveNetwork) => void;
}) {
  const m = createMessages(locale);
  const [network, setNetwork] = useState<FlutterwaveNetwork | "">("");
  const canContinue = !busy && !quotePending && quoteReady && accepted && !!network;
  return <PayDirectForm aria-label={m.text("checkout.flutterwave.method")} noValidate aria-busy={busy || quotePending}
    onSubmit={event => {
      event.preventDefault();
      if (canContinue) onPay(network);
    }}>
    <CheckoutNetworks label={m.text("checkout.flutterwave.network")} name="network" selected={network} disabled={busy}
      onChange={value => { setNetwork(value); onAccept(false); }} />
    <Assent><input type="checkbox" required disabled={busy} checked={accepted} onChange={event => onAccept(event.currentTarget.checked)} />
      <span>{m.text("checkout.flutterwave.acceptTerms")} <a href={informationHref("terms", locale)} target="_blank" rel="noopener">{m.text("account.terms")}</a>.</span>
    </Assent>
    <PayPrimary type="submit" disabled={!canContinue}>{m.text("subscribe.wizard.continue")}</PayPrimary>
    {!quoteReady && !quotePending && <Button type="button" variant="secondary" disabled={busy} onClick={onRetry}>{m.text("checkout.flutterwave.retryQuote")}</Button>}
  </PayDirectForm>;
}

type CheckoutPayProps = {
  locale: string;
  registeredPhone: string;
  plan: Pick<SubscriptionPlanView, "name" | "priceUgx" | "durationDays"> | undefined;
  settings: PublicSubscriptionSettings;
  manualStep: boolean;
  method: CheckoutDraft["method"];
  useWallet: boolean;
  walletUgx: number;
  availableWalletUgx: number;
  availableEarnedDays: number;
  flutterwaveAvailable: boolean;
  showRegisteredUnavailable: boolean;
  ordinarySalesOpen: boolean;
  lastProvider: string | null;
  disabled: boolean;
  onMethodChange: (method: "mtn" | "airtel" | "wallet", selected: boolean) => void;
  onChooseRegistered: () => void;
  onChooseManual: () => void;
  onChangePackage: () => void;
  onBackToPay: () => void;
  onContinue: () => void;
  onRedeem: () => void;
  children: ReactNode;
};

/** Presentation is shared across breakpoints; the checkout owner retains drafts and confirmation. */
export function CheckoutPay({ locale, registeredPhone, plan, settings, manualStep, method, useWallet, walletUgx, availableWalletUgx,
  availableEarnedDays, flutterwaveAvailable, showRegisteredUnavailable, ordinarySalesOpen, lastProvider, disabled, onMethodChange,
  onChooseRegistered, onChooseManual, onChangePackage, onBackToPay, onContinue, onRedeem, children }: CheckoutPayProps) {
  const id = useId(), m = createMessages(locale);
  const walletOnly = method === "wallet" && !!plan && walletUgx === plan.priceUgx && walletUgx <= availableWalletUgx;
  const registered = method === "flw" && flutterwaveAvailable;
  const manualReady = ordinarySalesOpen && providers.some(({ method }) => !manualPaymentProvider(settings, method).reason);
  const selectedProvider = providers.find(provider => provider.method === method);
  const walletAvailable = ordinarySalesOpen && !!plan && availableWalletUgx > 0 &&
    (availableWalletUgx >= plan.priceUgx || manualReady);
  const [currency, amount] = plan ? formatUgx(plan.priceUgx).split(" ") : ["", "—"];
  return <PayLayout data-checkout-pay data-manual-provider-step={manualStep || undefined}>
    <PayPackage data-pay-package>
      <div>
        <strong data-pay-package-part="name">{plan?.name ?? "Choose a package"}</strong>
        <span data-pay-package-part="duration">{plan ? formatPlanLength(plan.durationDays) : "—"}</span>
      </div>
      {!manualStep && <strong data-pay-package-part="amount">{currency && <span>{currency}</span>}{currency && " "}{amount}</strong>}
      <PayTextAction type="button" variant="quiet" disabled={disabled} onClick={onChangePackage} data-pay-package-part="change">Change package</PayTextAction>
    </PayPackage>
    <PayMethods aria-label="Payment methods" data-pay-methods>
      <PayProviders disabled={disabled}>
        <legend data-pay-methods-heading>{m.text("checkout.payUsing")}</legend>
        <PayChoiceList>
          <PayMethod data-pay-method="registered" data-analytics-ignore>
            <input type="radio" name={`${id}-route`} value="registered" checked={registered} disabled={!flutterwaveAvailable}
              aria-labelledby={`${id}-registered-label`} aria-describedby={`${id}-registered-phone`}
              onChange={onChooseRegistered} />
            <span>
              <strong id={`${id}-registered-label`}>{m.text("checkout.flutterwave.method")}</strong>
              <small id={`${id}-registered-phone`} data-pay-registered-phone>+{formatPhone(registeredPhone)}</small>
            </span>
          </PayMethod>
          <PayMethod data-pay-method="manual">
            <input type="radio" name={`${id}-route`} value="manual" checked={manualStep} disabled={!manualReady} onChange={onChooseManual} />
            <strong>{m.text("checkout.manualMethod")}</strong>
          </PayMethod>
        </PayChoiceList>
        {!manualStep && showRegisteredUnavailable && <PayNote role="status" data-pay-registered-unavailable>
          {m.text("checkout.flutterwave.registeredUnavailable")}{manualReady && <> {m.text("checkout.flutterwave.useAnotherNumber")}</>}
        </PayNote>}
        {!manualStep && walletOnly && <PayNote>Wallet covers this payment. Select a provider to use Mobile Money instead.</PayNote>}
      </PayProviders>
      {manualStep && <>
        <CheckoutNetworks label={m.text("checkout.flutterwave.network")} name="checkout-method" selected={method} disabled={disabled || !ordinarySalesOpen}
          settings={settings} onChange={network => onMethodChange(network, true)} />
        {selectedProvider && lastProvider === method && <PayNote data-pay-remembered>Selected from your last subscription payment.</PayNote>}
      </>}
      {walletAvailable && <div data-pay-wallet>
        <PayWallet><CardIcon /><span><strong>Use wallet balance</strong><small>{formatUgx(availableWalletUgx)} available</small></span>
          <input type="checkbox" name="checkout-wallet" checked={useWallet} disabled={disabled || !plan}
            onChange={event => onMethodChange("wallet", event.target.checked)} />
        </PayWallet>
        <PayNote>{plan && availableWalletUgx >= plan.priceUgx ? "Your balance can cover the full package." : "Apply your balance and pay the rest with Mobile Money."}</PayNote>
      </div>}
      {!manualStep && availableEarnedDays > 0 && <PayRewards data-pay-earned-days>
        <PayNote>{availableEarnedDays} earned {availableEarnedDays === 1 ? "day" : "days"} available</PayNote>
        <PayTextAction type="button" variant="quiet" disabled={disabled} onClick={onRedeem}>Redeem earned days<ChevronRightIcon /></PayTextAction>
      </PayRewards>}
    </PayMethods>
    {children && <PayTransferSlot data-pay-transfer-slot>{children}</PayTransferSlot>}
    {(manualStep || walletOnly) && <CheckoutStepActions onBack={manualStep ? onBackToPay : onChangePackage}
      disabled={disabled} onNext={onContinue} label={walletOnly ? "Review payment" : "Next"} />}
  </PayLayout>;
}

/** Keep provider fields mounted while the caller revalidates current server-provided values. */
export function CheckoutPayTransfer({ quote, availableWalletUgx, pending, failed }: {
  quote: CheckoutPayPreview;
  availableWalletUgx: number;
  pending: boolean;
  failed: boolean;
}) {
  const walletOnly = quote.method === "wallet" && quote.amountToSend === 0;
  const receiver = quote.method === "mtn" || quote.method === "airtel" ? quote.recipient : null;
  const { copy, status: copyStatus } = useCopyFeedback(quote.recipient ?? "");
  return <PayTransfer aria-label="Payment details" aria-live="polite" aria-atomic="true" aria-busy={pending} data-payment-destination>
    {walletOnly ? <PayTransferCard>
      <PayTransferHeading><CardIcon />Pay from your wallet</PayTransferHeading>
      <PayAmount data-pay-amount>{formatUgx(quote.walletUgx)}</PayAmount>
      <PayNote>Your balance covers this package. No Mobile Money transfer is needed.</PayNote>
      <PayNote>{formatUgx(Math.max(0, availableWalletUgx - quote.walletUgx))} will remain in your wallet.</PayNote>
      {failed && <PayNote role="alert">Payment details could not be confirmed. Check your connection and try again.</PayNote>}
    </PayTransferCard> : <>
      <PayTransferCard>
        <PayTransferHeading>{quote.purpose === "topup" ? "Top-up amount" : "Amount to transfer"}</PayTransferHeading>
        <PayAmount data-pay-amount>{formatUgx(quote.amountToSend)}</PayAmount>
        {quote.walletUgx > 0 && <PayNote data-pay-wallet-breakdown>{formatUgx(quote.priceUgx)} package − {formatUgx(quote.walletUgx)} wallet</PayNote>}
      </PayTransferCard>
      {receiver && <PayRecipient>
        <PayRecipientDetails>
          <div><dt>Receiving number</dt><dd data-pay-recipient>{localUgandaPhone(receiver)}</dd></div>
          <div><dt>Name</dt><dd data-pay-recipient-name>{quote.recipientName ?? "—"}</dd></div>
        </PayRecipientDetails>
        <Button type="button" variant="secondary" disabled={pending || failed} onClick={() => void copy()}>
          {copyStatus === "copied" ? <CheckIcon /> : <CopyIcon />}{copyStatus === "copied" ? "Number copied" : "Copy receiving number"}
        </Button>
        <PayNote>{copyStatus === "failed" ? "Select and copy the receiving number." : "Check the receiving name before sending."}</PayNote>
      </PayRecipient>}
      {failed && <PayNote role="alert">Couldn’t confirm payment details. Try again.</PayNote>}
      {!failed && !receiver && <PayNote role="status">Choose a payment method to see the receiving details.</PayNote>}
    </>}
  </PayTransfer>;
}
