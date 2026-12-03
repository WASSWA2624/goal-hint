"use client";

import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/controls";
import { CardIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, CopyIcon, PhoneIcon } from "@/components/ui/icons";
import type { FlutterwaveNetwork } from "@/domain/flutterwave-checkout";
import { informationHref } from "@/domain/navigation-paths";
import { formatPhone, localUgandaPhone } from "@/domain/phone";
import type { PublicSubscriptionSettings } from "@/domain/public-subscription-settings";
import { formatPlanLength, formatUgx, type SubscriptionPlanView } from "@/domain/subscription-plans";
import { manualPaymentProvider } from "@/domain/subscription-settings";
import { createMessages } from "@/i18n/messages";
import type { CheckoutDraft } from "./checkout-draft";
import type { CheckoutPayPreview } from "./checkout-parts";
import { MobileMoneyLogo } from "./mobile-money-logo";
import { Assent } from "./subscribe-styles";
import {
  PayAmount, PayChoiceList, PayDirectForm, PayEyebrow, PayFooter, PayLayout, PayMethod, PayMethods, PayNote,
  PayPackage, PayProvider, PayProviderMark, PayProviders, PayRecipient, PayRecipientActions, PayRewards,
  PayTextAction, PayTransfer, PayTransferHeading, PayTransferOverview, PayTransferSlot, PayWallet,
} from "./checkout-pay-styles";

const providers = [{ method: "mtn", name: "MTN Mobile Money", shortName: "MTN", transferName: "MTN MoMo" },
  { method: "airtel", name: "Airtel Money", shortName: "Airtel", transferName: "Airtel Money" }] as const;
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
    <Button type="submit" disabled={!canContinue}>{m.text("subscribe.wizard.continue")}</Button>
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
  const methodReady = ordinarySalesOpen && (walletOnly || !!selectedProvider && !manualPaymentProvider(settings, selectedProvider.method).reason);
  const walletAvailable = ordinarySalesOpen && !!plan && availableWalletUgx > 0 &&
    (availableWalletUgx >= plan.priceUgx || manualReady);
  const [currency, amount] = plan ? formatUgx(plan.priceUgx).split(" ") : ["", "—"];
  return <PayLayout data-checkout-pay data-manual-provider-step={manualStep || undefined}>
    <PayPackage data-pay-package>
      <div>
        <strong data-pay-package-part="name">{plan?.name ?? "Choose a package"}</strong>
        <span data-pay-package-part="duration">{plan ? formatPlanLength(plan.durationDays) : "—"}</span>
      </div>
      <strong data-pay-package-part="amount">{currency && <span>{currency}</span>}{currency && " "}{amount}</strong>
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
    {(manualStep || walletOnly) && <PayFooter>
      <PayTextAction type="button" variant="quiet" disabled={disabled} onClick={manualStep ? onBackToPay : onChangePackage}><ChevronLeftIcon />Back</PayTextAction>
      <div><Button type="button" disabled={disabled || !plan || !methodReady} onClick={onContinue} data-pay-continue>
        {walletOnly ? "Review payment" : "I’ve paid — continue"}<ChevronRightIcon />
      </Button>{walletOnly && <PayNote>Confirm before using your wallet</PayNote>}</div>
    </PayFooter>}
  </PayLayout>;
}

/** Keep provider fields mounted while the caller revalidates current server-provided values. */
export function CheckoutPayTransfer({ quote, availableWalletUgx, pending, failed, copied, onCopy }: {
  quote: CheckoutPayPreview;
  availableWalletUgx: number;
  pending: boolean;
  failed: boolean;
  copied: boolean;
  onCopy: () => void;
}) {
  const walletOnly = quote.method === "wallet" && quote.amountToSend === 0;
  const provider = providers.find(item => item.method === quote.method);
  return <PayTransfer aria-label="Payment details" aria-live="polite" aria-atomic="true" aria-busy={pending} data-payment-destination>
    {walletOnly ? <>
      <PayTransferHeading><CardIcon />Pay from your wallet</PayTransferHeading>
      <PayAmount data-pay-amount>{formatUgx(quote.walletUgx)}</PayAmount>
      <PayNote>Your balance covers this package. No Mobile Money transfer is needed.</PayNote>
      <PayNote>{formatUgx(Math.max(0, availableWalletUgx - quote.walletUgx))} will remain in your wallet.</PayNote>
      {failed && <PayNote role="alert">Payment details could not be confirmed. Check your connection and try again.</PayNote>}
    </> : <>
      <PayTransferOverview data-pay-transfer-overview>
        <PayTransferHeading><PhoneIcon />{provider ? `Send with ${provider.transferName}` : "Amount to pay"}</PayTransferHeading>
        <PayEyebrow>Receiving number</PayEyebrow>
        <PayAmount data-pay-amount>{formatUgx(quote.amountToSend)}</PayAmount>
        <strong data-pay-recipient>{quote.recipient ? localUgandaPhone(quote.recipient) : "—"}</strong>
      </PayTransferOverview>
      {quote.walletUgx > 0 && <PayNote data-pay-wallet-breakdown>{formatUgx(quote.priceUgx)} package − {formatUgx(quote.walletUgx)} wallet</PayNote>}
      <PayRecipient>
        <PayRecipientActions>
          <strong>Names: {quote.recipientName ?? "—"}</strong>
          <Button type="button" variant="secondary" disabled={pending || failed || !provider || !quote.recipient} onClick={onCopy}
            aria-label={copied ? "Number copied" : `Copy ${provider?.transferName ?? "payment"} receiving number`}>
            {copied ? <CheckIcon /> : <CopyIcon />}{copied ? "Copied" : "Copy"}
          </Button>
        </PayRecipientActions>
        {failed && <PayNote role="alert">Payment details could not be confirmed. Check your connection and try again.</PayNote>}
        {!failed && (!provider || !quote.recipient) && <PayNote role="status">Choose an available payment method to view its receiving details.</PayNote>}
      </PayRecipient>
    </>}
  </PayTransfer>;
}
