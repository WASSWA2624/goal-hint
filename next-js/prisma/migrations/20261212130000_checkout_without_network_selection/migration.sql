-- Resolve the provider network from the payer number for subscription purchases.
ALTER TABLE CheckoutPayerChallenge MODIFY COLUMN network VARCHAR(8) NULL;

ALTER TABLE PaymentSubmission
  DROP CHECK PaymentSubmission_hosted_check,
  ADD CONSTRAINT PaymentSubmission_hosted_check CHECK (
    (claimedNetwork = 'flw' AND workflowVersion = 2 AND source = 'checkout' AND method = 'flw' AND requestKey IS NOT NULL
      AND priceUgx > 0 AND claimedAmountUgx > 0 AND purpose IN ('plan','topup') AND receivingNumber IS NULL
      AND status IN ('provider-pending','pending','approved','reversed','rejected','cancelled','provider-credit')
      AND (
        (payerRoute IS NULL AND payerNetwork IS NULL AND claimedAmountUgx = priceUgx AND walletUgx = 0 AND referralDays = 0)
        OR (payerRoute IS NOT NULL AND payerRoute IN ('registered','alternate') AND (payerNetwork IS NULL OR payerNetwork IN ('mtn','airtel'))
          AND ((purpose = 'topup' AND payerNetwork IS NOT NULL AND walletUgx = 0 AND referralDays = 0 AND claimedAmountUgx = priceUgx)
            OR (purpose = 'plan' AND walletUgx < priceUgx AND claimedAmountUgx + walletUgx = priceUgx + IF(payerRoute = 'alternate', 100, 0))))
      ))
    OR (claimedNetwork <> 'flw' AND status NOT IN ('provider-pending','provider-credit') AND (network IS NULL OR network <> 'flw')
      AND checkoutUrl IS NULL AND checkoutLease IS NULL AND payerRoute IS NULL AND payerNetwork IS NULL)
  );
