-- Legacy amount columns retain their names and integer representation. One currency per row.
-- Historical amounts were all UGX. No inference from current phone numbers, no FX.
ALTER TABLE TipsterSlipPurchase
  ADD COLUMN country CHAR(2) NOT NULL DEFAULT 'UG',
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'UGX',
  ADD COLUMN merchantId VARCHAR(24) NULL,
  ADD COLUMN checkoutProvider VARCHAR(16) NOT NULL DEFAULT 'flutterwave';
ALTER TABLE SubscriptionPlan
  ADD COLUMN country CHAR(2) NOT NULL DEFAULT 'UG',
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'UGX';
ALTER TABLE PaymentSubmission
  ADD COLUMN country CHAR(2) NOT NULL DEFAULT 'UG',
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'UGX',
  ADD COLUMN merchantId VARCHAR(24) NULL;
ALTER TABLE PaymentReceipt
  ADD COLUMN country CHAR(2) NOT NULL DEFAULT 'UG',
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'UGX';
ALTER TABLE AccessCode
  ADD COLUMN country CHAR(2) NOT NULL DEFAULT 'UG',
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'UGX';
ALTER TABLE WalletEntry
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'UGX';

CREATE INDEX WalletEntry_accountId_currency_entryNumber_idx ON WalletEntry(accountId, currency, entryNumber);
ALTER TABLE TipsterSlipPurchase
  DROP CHECK TipsterSlipPurchase_route_check,
  ADD CONSTRAINT TipsterSlipPurchase_route_check CHECK (payerRoute IN ('registered', 'alternate','card')
    AND checkoutProvider IN ('shulekeeper','flutterwave')
    AND (payerRoute <> 'card' OR checkoutProvider = 'flutterwave'));

ALTER TABLE PaymentSubmission
  DROP CHECK PaymentSubmission_hosted_check,
  ADD CONSTRAINT PaymentSubmission_hosted_check CHECK (
    (claimedNetwork = 'flw' AND workflowVersion = 2 AND source = 'checkout' AND method = 'flw' AND requestKey IS NOT NULL
      AND priceUgx > 0 AND claimedAmountUgx > 0 AND purpose IN ('plan','topup') AND receivingNumber IS NULL
      AND status IN ('provider-pending','pending','approved','reversed','rejected','cancelled','provider-credit')
      AND (
        (payerRoute IS NULL AND payerNetwork IS NULL AND claimedAmountUgx = priceUgx AND walletUgx = 0 AND referralDays = 0)
        OR (payerRoute IS NOT NULL AND payerRoute IN ('registered','alternate','card')
          AND (payerRoute <> 'alternate' OR country = 'UG')
          AND (payerRoute <> 'card' OR checkoutProvider IS NULL) AND (payerNetwork IS NULL OR payerNetwork IN ('mtn','airtel'))
          AND ((purpose = 'topup' AND walletUgx = 0 AND referralDays = 0 AND claimedAmountUgx = priceUgx)
            OR (purpose = 'plan' AND walletUgx < priceUgx AND claimedAmountUgx + walletUgx = priceUgx + IF(payerRoute = 'alternate', 100, 0))))
      ))
    OR (claimedNetwork <> 'flw' AND status NOT IN ('provider-pending','provider-credit') AND (network IS NULL OR network <> 'flw')
      AND checkoutUrl IS NULL AND checkoutLease IS NULL AND payerRoute IS NULL AND payerNetwork IS NULL)
  );
