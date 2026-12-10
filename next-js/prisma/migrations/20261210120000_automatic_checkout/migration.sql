ALTER TABLE `PaymentSubmission`
  ADD COLUMN `payerRoute` VARCHAR(10) NULL,
  ADD COLUMN `payerNetwork` VARCHAR(8) NULL;

ALTER TABLE PaymentSubmission DROP CONSTRAINT PaymentSubmission_state_check;
ALTER TABLE PaymentSubmission ADD CONSTRAINT PaymentSubmission_state_check CHECK (
  source IN ('report','owner','checkout')
  AND status IN ('pending','superseded','approved','rejected','reversed','remaining','disputed','correction','reconfirm','cancelled','provider-pending','provider-credit')
  AND (claimedNetwork IN ('mtn','airtel') OR (workflowVersion = 2 AND claimedNetwork IN ('wallet','referral','flw')))
  AND (network IS NULL OR network IN ('mtn','airtel','flw'))
  AND (durationDays BETWEEN 1 AND 366 OR (workflowVersion = 2 AND purpose = 'referral' AND durationDays = 0) OR purpose = 'topup')
  AND (rejectReason IS NULL OR rejectReason IN ('unreadable','amount-mismatch','not-received','duplicate','wrong-number','other'))
  AND (reverseReason IS NULL OR reverseReason IN ('network-reversal','wrong-account'))
  AND (source IN ('report','checkout') OR (status IN ('approved','reversed') AND imageSha256 IS NULL AND submittedSessionHash IS NULL AND termsVersion IS NULL))
  AND (workflowVersion = 1 OR (workflowVersion = 2 AND source IN ('checkout','report') AND method = claimedNetwork AND walletUgx <= priceUgx AND referralDays <= 365))
);

ALTER TABLE PaymentSubmission
  DROP CHECK PaymentSubmission_hosted_check,
  ADD CONSTRAINT PaymentSubmission_hosted_check CHECK (
    (claimedNetwork = 'flw' AND workflowVersion = 2 AND source = 'checkout' AND method = 'flw' AND requestKey IS NOT NULL
      AND priceUgx > 0 AND claimedAmountUgx > 0 AND purpose IN ('plan','topup') AND receivingNumber IS NULL
      AND status IN ('provider-pending','pending','approved','reversed','rejected','cancelled','provider-credit')
      AND (
        (payerRoute IS NULL AND payerNetwork IS NULL AND claimedAmountUgx = priceUgx AND walletUgx = 0 AND referralDays = 0)
        OR (payerRoute IS NOT NULL AND payerRoute IN ('registered','alternate') AND payerNetwork IS NOT NULL AND payerNetwork IN ('mtn','airtel')
          AND ((purpose = 'topup' AND walletUgx = 0 AND referralDays = 0 AND claimedAmountUgx = priceUgx)
            OR (purpose = 'plan' AND walletUgx < priceUgx AND claimedAmountUgx + walletUgx = priceUgx + IF(payerRoute = 'alternate', 100, 0))))
      ))
    OR (claimedNetwork <> 'flw' AND status NOT IN ('provider-pending','provider-credit') AND (network IS NULL OR network <> 'flw')
      AND checkoutUrl IS NULL AND checkoutLease IS NULL AND payerRoute IS NULL AND payerNetwork IS NULL)
  );

ALTER TABLE WalletEntry
  DROP CHECK WalletEntry_actor_check,
  ADD CONSTRAINT WalletEntry_actor_check CHECK (
    (kind = 'purchase' AND actor = 'member') OR (kind = 'renewal' AND actor = 'system')
    OR (kind IN ('topup','overpayment','reversal','adjustment','transfer') AND actor = 'admin')
    OR (kind IN ('topup','overpayment') AND actor = 'system' AND requestKey IS NOT NULL AND requestKey LIKE 'checkout-topup:%')
  );

CREATE TABLE `CheckoutPayerChallenge` (
  `id` CHAR(36) NOT NULL,
  `requestKey` CHAR(36) NOT NULL,
  `accountId` CHAR(36) NOT NULL,
  `sessionHash` CHAR(64) NOT NULL,
  `phone` VARCHAR(15) NOT NULL,
  `quoteKey` CHAR(64) NOT NULL,
  `network` VARCHAR(8) NOT NULL,
  `codeHash` CHAR(64) NOT NULL,
  `attempts` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `sentAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `CheckoutPayerChallenge_requestKey_key` (`requestKey`),
  INDEX `CheckoutPayerChallenge_accountId_idx` (`accountId`),
  INDEX `CheckoutPayerChallenge_expiresAt_idx` (`expiresAt`),
  CONSTRAINT `CheckoutPayerChallenge_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `MemberAccount` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
