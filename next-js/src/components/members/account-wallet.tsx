"use client";

import styled from "styled-components";
import { ButtonLink } from "@/components/ui/controls";
import { PlusIcon } from "@/components/ui/icons";
import { Stack } from "@/components/ui/layout";
import { accountPaymentHref, walletTopUpHref } from "@/domain/account-navigation";
import { checkoutRequestLabel, type CheckoutRequest } from "@/domain/checkout";
import type { PaymentStatus } from "@/domain/payment";
import type { SubscriptionPlanView } from "@/domain/subscription-plans";
import { formatCredit, type CreditView } from "@/domain/wallet";
import { createMessages } from "@/i18n/messages";
import { AccountFine } from "./account-overview";
import { AccountPanel } from "./account-workspace";
import { WalletAutoRenewal, WalletHistory } from "./credit-controls";

const Balance = styled.p`
  font-size: ${({ theme }) => theme.typography.scale.section};
  font-weight: ${({ theme }) => theme.typography.weight.heavy};
  font-variant-numeric: tabular-nums;
`;

export function AccountWallet({ locale, credit, topUpStatus, providerTopUp, returnTo, topUpOpen, salesOpen, plans, acceptedTerms, active }: {
  locale: string; credit: CreditView | null; topUpStatus: PaymentStatus | null; providerTopUp: CheckoutRequest | null;
  returnTo: string | null; topUpOpen: boolean; salesOpen: boolean; plans: readonly SubscriptionPlanView[];
  acceptedTerms: boolean; active: boolean;
}) {
  const m = createMessages(locale);
  return <>
    <AccountPanel title={m.text("wallet.balance")} data-account-wallet-balance
      actions={topUpOpen && <ButtonLink href={walletTopUpHref(locale, returnTo)} prefetch={false} data-credit-add>
        <PlusIcon />{m.text("wallet.topUp")}
      </ButtonLink>}>
      <Stack $gap="sm">
        {credit ? <>
          <Balance>{formatCredit(credit.balanceUgx)}</Balance>
          {credit.balanceUgx < 0 && <AccountFine>{m.text("credit.negative")}</AccountFine>}
          {credit.balanceUgx > credit.availableBalanceUgx &&
            <AccountFine>{m.text("wallet.availableBalance", { amount: formatCredit(credit.availableBalanceUgx) })}</AccountFine>}
        </> : <AccountFine role="status">{m.text("wallet.unavailable")}</AccountFine>}
        <AccountFine>{m.text("wallet.noWithdrawals")}</AccountFine>
        {!topUpOpen && <AccountFine>{m.text("wallet.topUpUnavailable")}</AccountFine>}
      </Stack>
    </AccountPanel>
    {(providerTopUp || topUpStatus?.id) && <AccountPanel title="Top-up status">
      <Stack $gap="sm">
        <p>{providerTopUp ? checkoutRequestLabel(providerTopUp) : topUpStatus?.reference}</p>
        <div><ButtonLink href={accountPaymentHref(locale, providerTopUp?.id ?? topUpStatus!.id!, returnTo)} variant="secondary" prefetch={false}>
          View payment
        </ButtonLink></div>
      </Stack>
    </AccountPanel>}
    {credit && <>
      <AccountPanel title={m.text("wallet.autoRenewal")} data-wallet-auto-renewal>
        <WalletAutoRenewal locale={locale} credit={credit} plans={plans} salesOpen={salesOpen} acceptedTerms={acceptedTerms} active={active} />
      </AccountPanel>
      <WalletHistory locale={locale} credit={credit} />
    </>}
  </>;
}
