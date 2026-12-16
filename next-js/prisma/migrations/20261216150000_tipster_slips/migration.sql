CREATE TABLE TipsterApplication (
  id CHAR(36) NOT NULL,
  accountId CHAR(36) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'not_applied',
  nickname VARCHAR(48) NULL,
  payoutProvider VARCHAR(24) NULL,
  payoutPhone VARCHAR(15) NULL,
  payoutAccountHolder VARCHAR(100) NULL,
  payoutVerifiedAt DATETIME(3) NULL,
  payoutVerifiedBy CHAR(36) NULL,
  submittedAt DATETIME(3) NULL,
  decidedAt DATETIME(3) NULL,
  decidedBy CHAR(36) NULL,
  decisionReason VARCHAR(500) NULL,
  PRIMARY KEY (id),
  UNIQUE INDEX TipsterApplication_accountId_key (accountId),
  INDEX TipsterApplication_status_submittedAt_idx (status, submittedAt),
  CONSTRAINT TipsterApplication_status_check CHECK (status IN ('not_applied', 'pending', 'approved', 'rejected', 'suspended')),
  CONSTRAINT TipsterApplication_details_check CHECK (
    (status = 'not_applied' AND submittedAt IS NULL) OR
    (status <> 'not_applied' AND nickname IS NOT NULL AND CHAR_LENGTH(TRIM(nickname)) BETWEEN 2 AND 48)
  ),
  CONSTRAINT TipsterApplication_account_fkey FOREIGN KEY (accountId) REFERENCES MemberAccount(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE TipsterApplicationEvent (
  id CHAR(36) NOT NULL,
  applicationId CHAR(36) NOT NULL,
  action VARCHAR(24) NOT NULL,
  actorId CHAR(36) NULL,
  reason VARCHAR(500) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  INDEX TipsterApplicationEvent_applicationId_createdAt_idx (applicationId, createdAt),
  CONSTRAINT TipsterApplicationEvent_action_check CHECK (action IN ('applied', 'updated', 'approved', 'rejected', 'suspended', 'reapplied', 'payout-verified')),
  CONSTRAINT TipsterApplicationEvent_application_fkey FOREIGN KEY (applicationId) REFERENCES TipsterApplication(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE TipsterProfile (
  id CHAR(36) NOT NULL,
  applicationId CHAR(36) NOT NULL,
  accountId CHAR(36) NOT NULL,
  code VARCHAR(32) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE INDEX TipsterProfile_applicationId_key (applicationId),
  UNIQUE INDEX TipsterProfile_accountId_key (accountId),
  UNIQUE INDEX TipsterProfile_code_key (code),
  CONSTRAINT TipsterProfile_code_check CHECK (code REGEXP '^KT[A-F0-9]{24}$'),
  CONSTRAINT TipsterProfile_application_fkey FOREIGN KEY (applicationId) REFERENCES TipsterApplication(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT TipsterProfile_account_fkey FOREIGN KEY (accountId) REFERENCES MemberAccount(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE TipsterAuditEvent (
  id CHAR(36) NOT NULL,
  accountId CHAR(36) NOT NULL,
  actorId CHAR(36) NULL,
  action VARCHAR(32) NOT NULL,
  subjectId CHAR(36) NULL,
  details JSON NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  INDEX TipsterAuditEvent_accountId_createdAt_idx (accountId, createdAt),
  INDEX TipsterAuditEvent_action_createdAt_idx (action, createdAt),
  INDEX TipsterAuditEvent_subjectId_idx (subjectId)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE TipsterSlip (
  id CHAR(36) NOT NULL,
  profileId CHAR(36) NOT NULL,
  code VARCHAR(24) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'draft',
  draftJson JSON NOT NULL,
  moderatedAt DATETIME(3) NULL,
  moderatedBy CHAR(36) NULL,
  moderationReason VARCHAR(500) NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE INDEX TipsterSlip_code_key (code),
  INDEX TipsterSlip_profileId_status_updatedAt_idx (profileId, status, updatedAt),
  INDEX TipsterSlip_status_updatedAt_idx (status, updatedAt),
  CONSTRAINT TipsterSlip_status_check CHECK (status IN ('draft', 'published', 'hidden', 'suspended')),
  CONSTRAINT TipsterSlip_profile_fkey FOREIGN KEY (profileId) REFERENCES TipsterProfile(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE TipsterSlipPublication (
  slipId CHAR(36) NOT NULL,
  priceUgx INT UNSIGNED NOT NULL,
  totalOdds DECIMAL(10,4) NULL,
  selectionCount SMALLINT UNSIGNED NOT NULL,
  snapshotJson JSON NOT NULL,
  integrity CHAR(64) NOT NULL,
  publishedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (slipId),
  INDEX TipsterSlipPublication_publishedAt_idx (publishedAt),
  CONSTRAINT TipsterSlipPublication_price_check CHECK (priceUgx <= 100000 AND selectionCount BETWEEN 1 AND 100),
  CONSTRAINT TipsterSlipPublication_odds_check CHECK (totalOdds IS NULL OR totalOdds > 1),
  CONSTRAINT TipsterSlipPublication_slip_fkey FOREIGN KEY (slipId) REFERENCES TipsterSlip(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE TipsterSlipSelection (
  id CHAR(36) NOT NULL,
  slipId CHAR(36) NOT NULL,
  position SMALLINT UNSIGNED NOT NULL,
  fixtureId CHAR(36) NOT NULL,
  kickoffAt DATETIME(3) NOT NULL,
  homeTeam VARCHAR(100) NOT NULL,
  awayTeam VARCHAR(100) NOT NULL,
  competition VARCHAR(160) NOT NULL,
  marketFamily VARCHAR(32) NOT NULL,
  outcome VARCHAR(32) NOT NULL,
  line DECIMAL(6,2) NULL,
  oddsDecimal DECIMAL(10,4) NULL,
  probability DECIMAL(7,6) NULL,
  PRIMARY KEY (id),
  UNIQUE INDEX TipsterSlipSelection_slipId_position_key (slipId, position),
  INDEX TipsterSlipSelection_fixtureId_idx (fixtureId),
  CONSTRAINT TipsterSlipSelection_position_check CHECK (position < 100),
  CONSTRAINT TipsterSlipSelection_odds_check CHECK (oddsDecimal IS NULL OR oddsDecimal > 1),
  CONSTRAINT TipsterSlipSelection_probability_check CHECK (probability IS NULL OR probability BETWEEN 0 AND 1),
  CONSTRAINT TipsterSlipSelection_publication_fkey FOREIGN KEY (slipId) REFERENCES TipsterSlipPublication(slipId) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT TipsterSlipSelection_fixture_fkey FOREIGN KEY (fixtureId) REFERENCES FootballFixture(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE TipsterSlipPurchase (
  id CHAR(36) NOT NULL,
  accountId CHAR(36) NOT NULL,
  slipId CHAR(36) NOT NULL,
  amountUgx INT UNSIGNED NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  payerRoute VARCHAR(10) NOT NULL,
  payerPhone VARCHAR(15) NOT NULL,
  requestKey CHAR(36) NOT NULL,
  providerTransactionId VARCHAR(40) NULL,
  checkoutUrl VARCHAR(255) NULL,
  checkoutLease CHAR(36) NULL,
  checkoutLeaseUntil DATETIME(3) NULL,
  transactionRef VARCHAR(40) NULL,
  termsVersion VARCHAR(24) NOT NULL,
  acceptedAt DATETIME(3) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  confirmedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE INDEX TipsterSlipPurchase_requestKey_key (requestKey),
  UNIQUE INDEX TipsterSlipPurchase_providerTransactionId_key (providerTransactionId),
  INDEX TipsterSlipPurchase_status_createdAt_idx (status, createdAt),
  INDEX TipsterSlipPurchase_accountId_slipId_createdAt_idx (accountId, slipId, createdAt),
  CONSTRAINT TipsterSlipPurchase_status_check CHECK (status IN ('pending', 'confirmed', 'failed', 'refunded', 'reconciled')),
  CONSTRAINT TipsterSlipPurchase_route_check CHECK (payerRoute IN ('registered', 'alternate')),
  CONSTRAINT TipsterSlipPurchase_account_fkey FOREIGN KEY (accountId) REFERENCES MemberAccount(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT TipsterSlipPurchase_slip_fkey FOREIGN KEY (slipId) REFERENCES TipsterSlip(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE TipsterPayoutRequest (
  id CHAR(36) NOT NULL,
  profileId CHAR(36) NOT NULL,
  amountUgx INT UNSIGNED NOT NULL,
  recipient VARCHAR(15) NOT NULL,
  provider VARCHAR(24) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'requested',
  requestedAt DATETIME(3) NOT NULL,
  decidedAt DATETIME(3) NULL,
  decidedBy CHAR(36) NULL,
  transactionRef VARCHAR(64) NULL,
  reason VARCHAR(500) NULL,
  PRIMARY KEY (id),
  INDEX TipsterPayoutRequest_status_requestedAt_idx (status, requestedAt),
  INDEX TipsterPayoutRequest_profileId_requestedAt_idx (profileId, requestedAt),
  CONSTRAINT TipsterPayoutRequest_status_check CHECK (status IN ('requested', 'approved', 'processing', 'paid', 'failed', 'cancelled')),
  CONSTRAINT TipsterPayoutRequest_amount_check CHECK (amountUgx > 0),
  CONSTRAINT TipsterPayoutRequest_profile_fkey FOREIGN KEY (profileId) REFERENCES TipsterProfile(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE TipsterLedgerEntry (
  id CHAR(36) NOT NULL,
  profileId CHAR(36) NOT NULL,
  purchaseId CHAR(36) NULL,
  payoutId CHAR(36) NULL,
  kind VARCHAR(24) NOT NULL,
  bucket VARCHAR(16) NOT NULL,
  amountUgx INT NOT NULL,
  feeUgx INT UNSIGNED NOT NULL DEFAULT 0,
  providerRef VARCHAR(64) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE INDEX TipsterLedgerEntry_profileId_kind_providerRef_key (profileId, kind, providerRef),
  INDEX TipsterLedgerEntry_profileId_bucket_createdAt_idx (profileId, bucket, createdAt),
  INDEX TipsterLedgerEntry_purchaseId_idx (purchaseId),
  CONSTRAINT TipsterLedgerEntry_bucket_check CHECK (bucket IN ('pending', 'available', 'paid-out')),
  CONSTRAINT TipsterLedgerEntry_kind_check CHECK (kind IN ('sale', 'release', 'reversal', 'payout-reserve', 'payout-paid', 'payout-release', 'fee-correction')),
  CONSTRAINT TipsterLedgerEntry_profile_fkey FOREIGN KEY (profileId) REFERENCES TipsterProfile(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT TipsterLedgerEntry_purchase_fkey FOREIGN KEY (purchaseId) REFERENCES TipsterSlipPurchase(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT TipsterLedgerEntry_payout_fkey FOREIGN KEY (payoutId) REFERENCES TipsterPayoutRequest(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE TipsterPlatformLedgerEntry (
  id CHAR(36) NOT NULL,
  purchaseId CHAR(36) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  grossShareUgx INT NOT NULL,
  providerFeeUgx INT NULL,
  providerFeeVerifiedAt DATETIME(3) NULL,
  netUgx INT NULL,
  providerRef VARCHAR(64) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE INDEX TipsterPlatformLedgerEntry_providerRef_key (providerRef),
  INDEX TipsterPlatformLedgerEntry_purchaseId_createdAt_idx (purchaseId, createdAt),
  INDEX TipsterPlatformLedgerEntry_createdAt_idx (createdAt),
  CONSTRAINT TipsterPlatformLedgerEntry_kind_check CHECK (kind IN ('sale', 'reversal', 'fee-correction')),
  CONSTRAINT TipsterPlatformLedgerEntry_net_check CHECK (
    (providerFeeVerifiedAt IS NULL AND providerFeeUgx IS NULL AND netUgx IS NULL) OR
    (providerFeeVerifiedAt IS NOT NULL AND providerFeeUgx IS NOT NULL AND netUgx = grossShareUgx - providerFeeUgx)
  ),
  CONSTRAINT TipsterPlatformLedgerEntry_purchase_fkey FOREIGN KEY (purchaseId) REFERENCES TipsterSlipPurchase(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE TipsterSettings (
  id TINYINT UNSIGNED NOT NULL,
  applicationsEnabled BOOLEAN NOT NULL DEFAULT TRUE,
  reapplicationEnabled BOOLEAN NOT NULL DEFAULT FALSE,
  applicationFeeUgx INT UNSIGNED NOT NULL DEFAULT 0,
  freeAccessPolicy VARCHAR(16) NOT NULL DEFAULT 'members',
  dailyPublishLimit SMALLINT UNSIGNED NOT NULL DEFAULT 3,
  minimumPriceUgx INT UNSIGNED NOT NULL DEFAULT 0,
  priceIncrementUgx INT UNSIGNED NOT NULL DEFAULT 500,
  maximumPriceUgx INT UNSIGNED NOT NULL DEFAULT 100000,
  tipsterShareBasisPoints SMALLINT UNSIGNED NOT NULL DEFAULT 6000,
  clearingDays SMALLINT UNSIGNED NOT NULL DEFAULT 7,
  minimumPayoutUgx INT UNSIGNED NOT NULL DEFAULT 0,
  updatedAt DATETIME(3) NOT NULL,
  updatedBy CHAR(36) NULL,
  PRIMARY KEY (id),
  CONSTRAINT TipsterSettings_singleton_check CHECK (id = 1),
  CONSTRAINT TipsterSettings_policy_check CHECK (freeAccessPolicy IN ('members', 'public')),
  CONSTRAINT TipsterSettings_prices_check CHECK (priceIncrementUgx > 0 AND minimumPriceUgx <= maximumPriceUgx),
  CONSTRAINT TipsterSettings_share_check CHECK (tipsterShareBasisPoints <= 10000)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

INSERT INTO TipsterSettings (id, updatedAt) VALUES (1, UTC_TIMESTAMP(3));

CREATE TRIGGER TipsterApplicationEvent_no_update BEFORE UPDATE ON TipsterApplicationEvent FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster application events are append-only';
CREATE TRIGGER TipsterApplicationEvent_no_delete BEFORE DELETE ON TipsterApplicationEvent FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster application events are append-only';
CREATE TRIGGER TipsterAuditEvent_no_update BEFORE UPDATE ON TipsterAuditEvent FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster audit events are append-only';
CREATE TRIGGER TipsterAuditEvent_no_delete BEFORE DELETE ON TipsterAuditEvent FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster audit events are append-only';
CREATE TRIGGER TipsterProfile_immutable_code BEFORE UPDATE ON TipsterProfile FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster identity is permanent';
CREATE TRIGGER TipsterProfile_no_delete BEFORE DELETE ON TipsterProfile FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster identity is permanent';
CREATE TRIGGER TipsterSlipPublication_no_update BEFORE UPDATE ON TipsterSlipPublication FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Published tipster slips are immutable';
CREATE TRIGGER TipsterSlipPublication_no_delete BEFORE DELETE ON TipsterSlipPublication FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Published tipster slips are immutable';
CREATE TRIGGER TipsterSlipSelection_no_update BEFORE UPDATE ON TipsterSlipSelection FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Published tipster selections are immutable';
CREATE TRIGGER TipsterSlipSelection_no_delete BEFORE DELETE ON TipsterSlipSelection FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Published tipster selections are immutable';
CREATE TRIGGER TipsterLedgerEntry_no_update BEFORE UPDATE ON TipsterLedgerEntry FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster earnings ledger is append-only';
CREATE TRIGGER TipsterLedgerEntry_no_delete BEFORE DELETE ON TipsterLedgerEntry FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster earnings ledger is append-only';
CREATE TRIGGER TipsterPlatformLedgerEntry_no_update BEFORE UPDATE ON TipsterPlatformLedgerEntry FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Platform earnings ledger is append-only';
CREATE TRIGGER TipsterPlatformLedgerEntry_no_delete BEFORE DELETE ON TipsterPlatformLedgerEntry FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Platform earnings ledger is append-only';
