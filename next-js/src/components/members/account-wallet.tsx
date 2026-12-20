"use client";

import styled from "styled-components";
import { ButtonLink } from "@/components/ui/controls";
import { PlusIcon } from "@/components/ui/icons";
import { Stack } from "@/components/ui/layout";
import { accountPaymentHref, walletTopUpHref } from "@/domain/account-navigation";
import type { SubscriptionPlanView } from "@/domain/subscription-plans";
import { formatMoney } from "@/domain/payment-markets";
import { type CreditView } from "@/domain/wallet";
import { createMessages } from "@/i18n/messages";
import { AccountFine } from "./account-overview";
import { AccountPanel } from "./account-workspace";
import { WalletAutoRenewal, WalletHistory } from "./credit-controls";

const Balance = styled.p`
  font-size: ${({ theme }) => theme.typography.scale.section};
  font-weight: ${({ theme }) => theme.typography.weight.heavy};
  font-variant-numeric: tabular-nums;
`;

export function AccountWallet({ locale, credit, topUpPaymentId, returnTo, topUpOpen, salesOpen, plans, acceptedTerms, active }: {
  locale: string; credit: CreditView | null; topUpPaymentId: string | null;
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
          <Balance>{formatMoney(credit.balanceUgx, credit.currency)}</Balance>
          {credit.balanceUgx < 0 && <AccountFine>{m.text("credit.negative")}</AccountFine>}
          {credit.balanceUgx > credit.availableBalanceUgx &&
            <AccountFine>{m.text("wallet.availableBalance", { amount: formatMoney(credit.availableBalanceUgx, credit.currency) })}</AccountFine>}
        </> : <AccountFine role="status">{m.text("wallet.unavailable")}</AccountFine>}
        <AccountFine>{m.text("wallet.noWithdrawals")}</AccountFine>
        {!topUpOpen && <AccountFine>{m.text("wallet.topUpUnavailable")}</AccountFine>}
      </Stack>
    </AccountPanel>
    {topUpPaymentId && <div>
      <ButtonLink href={accountPaymentHref(locale, topUpPaymentId, returnTo)} variant="secondary" prefetch={false}>View top-up payment</ButtonLink>
    </div>}
    {credit && <>
      <AccountPanel title={m.text("wallet.autoRenewal")} data-wallet-auto-renewal>
        {credit.currency && credit.currency !== "UGX" ? <AccountFine>Automatic renewal is available for UGX plans only.</AccountFine> : <WalletAutoRenewal locale={locale} credit={credit} plans={plans} salesOpen={salesOpen} acceptedTerms={acceptedTerms} active={active} />}
      </AccountPanel>
      <WalletHistory locale={locale} credit={credit} />
    </>}
  </>;
}
