CREATE TABLE RiskPolicyRevision (
  revision INT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor VARCHAR(64) NOT NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  policy JSON NOT NULL,
  PRIMARY KEY (revision)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE SelectionRiskAudit (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  kind VARCHAR(20) NOT NULL,
  referenceId VARCHAR(64) NOT NULL,
  policyRevision INT UNSIGNED NOT NULL,
  assessedAt DATETIME(3) NOT NULL,
  details JSON NOT NULL,
  PRIMARY KEY (id),
  INDEX SelectionRiskAudit_reference_idx (referenceId, kind)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
