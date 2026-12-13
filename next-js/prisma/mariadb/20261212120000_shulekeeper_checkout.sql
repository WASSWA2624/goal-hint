DELIMITER //
BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name = '20261122210000_flutterwave_outcomes'
      AND finished_at IS NOT NULL AND rolled_back_at IS NULL) <> 1
    OR EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261212120000_shulekeeper_checkout')
    OR EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'PaymentSubmission' AND COLUMN_NAME IN ('checkoutProvider', 'providerTransactionId'))
    OR NOT EXISTS (SELECT 1 FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME = 'PaymentReceipt' AND CONSTRAINT_NAME = 'PaymentReceipt_shape'
      AND CHECK_CLAUSE LIKE '%flw%' AND CHECK_CLAUSE NOT LIKE '%skp%') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ShuleKeeper checkout prerequisites are missing or already partly installed.';
  END IF;
END //
DELIMITER ;

ALTER TABLE PaymentSubmission
  ADD COLUMN checkoutProvider VARCHAR(16) NULL,
  ADD COLUMN providerTransactionId VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD UNIQUE INDEX PaymentSubmission_checkoutProvider_providerTransactionId_key (checkoutProvider, providerTransactionId),
  ADD CONSTRAINT PaymentSubmission_checkout_provider_check CHECK (
    (checkoutProvider IS NULL AND providerTransactionId IS NULL)
    OR (checkoutProvider IS NOT NULL AND checkoutProvider = 'shulekeeper' AND workflowVersion = 2 AND source = 'checkout'
      AND method IS NOT NULL AND method = 'flw' AND claimedNetwork = 'flw' AND checkoutUrl IS NULL
      AND (providerTransactionId IS NULL OR CHAR_LENGTH(providerTransactionId) > 0)
      AND (status NOT IN ('approved', 'provider-credit', 'reversed') OR providerTransactionId IS NOT NULL))
  );

ALTER TABLE PaymentReceipt
  DROP CONSTRAINT PaymentReceipt_shape,
  ADD CONSTRAINT PaymentReceipt_shape CHECK (
    provider IN ('mtn', 'airtel', 'flw', 'skp') AND CHAR_LENGTH(transactionKey) > 0
    AND (verifiedAt IS NULL OR (verifiedBy IS NOT NULL AND amountUgx IS NOT NULL AND receivedAt IS NOT NULL
      AND (provider IN ('flw', 'skp') OR recipient IS NOT NULL)))
    AND (provider <> 'flw' OR (verifiedAt IS NOT NULL AND intendedSubmissionId IS NOT NULL
      AND recipient IS NULL AND senderPhone IS NULL AND disputed = FALSE))
    AND (provider <> 'skp' OR (verifiedAt IS NOT NULL AND intendedSubmissionId IS NOT NULL
      AND (allocatedSubmissionId IS NOT NULL OR allocatedAt IS NULL)
      AND (allocatedSubmissionId IS NULL OR allocatedSubmissionId = intendedSubmissionId)
      AND CHAR_LENGTH(transactionId) > 0 AND recipient IS NULL AND disputed = FALSE))
    AND (allocatedSubmissionId IS NULL OR (verifiedAt IS NOT NULL AND allocatedAt IS NOT NULL))
  );

DELIMITER //
BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'PaymentSubmission' AND IS_NULLABLE = 'YES' AND DATA_TYPE = 'varchar'
      AND ((COLUMN_NAME = 'checkoutProvider' AND CHARACTER_MAXIMUM_LENGTH = 16)
        OR (COLUMN_NAME = 'providerTransactionId' AND CHARACTER_MAXIMUM_LENGTH = 40
          AND CHARACTER_SET_NAME = 'ascii' AND COLLATION_NAME = 'ascii_bin'))) <> 2
    OR (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'PaymentSubmission' AND INDEX_NAME = 'PaymentSubmission_checkoutProvider_providerTransactionId_key'
      AND NON_UNIQUE = 0 AND ((SEQ_IN_INDEX = 1 AND COLUMN_NAME = 'checkoutProvider')
        OR (SEQ_IN_INDEX = 2 AND COLUMN_NAME = 'providerTransactionId'))) <> 2
    OR NOT EXISTS (SELECT 1 FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME = 'PaymentSubmission' AND CONSTRAINT_NAME = 'PaymentSubmission_checkout_provider_check'
      AND CHECK_CLAUSE LIKE '%shulekeeper%')
    OR NOT EXISTS (SELECT 1 FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME = 'PaymentReceipt' AND CONSTRAINT_NAME = 'PaymentReceipt_shape'
      AND CHECK_CLAUSE LIKE '%flw%' AND CHECK_CLAUSE LIKE '%skp%') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ShuleKeeper checkout schema verification failed.';
  END IF;
END //
DELIMITER ;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
VALUES (UUID(), '4ad3f01c1bdb41c775b90491da258ccdd69cb11bbc76fdf5c623beb1f8b13ce7', UTC_TIMESTAMP(3),
  '20261212120000_shulekeeper_checkout', UTC_TIMESTAMP(3), 1);
