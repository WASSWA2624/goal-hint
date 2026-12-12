DELIMITER //
BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name = '20261212120000_shulekeeper_checkout'
      AND finished_at IS NOT NULL AND rolled_back_at IS NULL) <> 1
    OR EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261212130000_checkout_without_network_selection')
    OR NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'CheckoutPayerChallenge' AND COLUMN_NAME = 'network' AND IS_NULLABLE = 'NO')
    OR NOT EXISTS (SELECT 1 FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME = 'PaymentSubmission' AND CONSTRAINT_NAME = 'PaymentSubmission_hosted_check') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Checkout network prerequisites are missing or already partly installed.';
  END IF;
END //
DELIMITER ;

ALTER TABLE CheckoutPayerChallenge MODIFY COLUMN network VARCHAR(8) NULL;

ALTER TABLE PaymentSubmission
  DROP CONSTRAINT PaymentSubmission_hosted_check,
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

DELIMITER //
BEGIN NOT ATOMIC
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'CheckoutPayerChallenge' AND COLUMN_NAME = 'network' AND IS_NULLABLE = 'YES')
    OR NOT EXISTS (SELECT 1 FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME = 'PaymentSubmission' AND CONSTRAINT_NAME = 'PaymentSubmission_hosted_check'
      AND LOWER(CHECK_CLAUSE) LIKE '%payernetwork%is null%or%payernetwork%in%') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Checkout network schema verification failed.';
  END IF;
END //
DELIMITER ;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
VALUES (UUID(), 'b1f82d73a4237c1dd49d21e6e454a1a605ce1a4fa702d12ed2128e72d70347ae', UTC_TIMESTAMP(3),
  '20261212130000_checkout_without_network_selection', UTC_TIMESTAMP(3), 1);
