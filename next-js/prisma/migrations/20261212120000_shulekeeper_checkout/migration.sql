-- Bind new ShuleKeeper attempts to a provider transaction without relabeling historical attempts.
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
  DROP CHECK PaymentReceipt_shape,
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
