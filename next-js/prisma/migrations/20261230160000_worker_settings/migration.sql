-- The web writer and publishers coordinate edits without giving the web role
-- permission to update provider budgets or read private booking proposals.
CREATE TABLE WorkerSettingsLock (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY
) ENGINE=InnoDB;
INSERT INTO WorkerSettingsLock (id) VALUES (1);

CREATE TABLE BookmakerObservation (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  targetId INT UNSIGNED NOT NULL,
  country VARCHAR(2) NOT NULL,
  providerKey VARCHAR(64) NOT NULL,
  version SMALLINT UNSIGNED NOT NULL,
  fixtureId CHAR(36) NOT NULL,
  kickoff DATETIME(3) NOT NULL,
  checkedAt DATETIME(3) NOT NULL,
  runId VARCHAR(64) NOT NULL,
  outcomes JSON NOT NULL,
  INDEX BookmakerObservation_occurrence_idx (targetId,fixtureId,kickoff,checkedAt)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE WorkerSettingsRevision (
  revision INT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor VARCHAR(64) NOT NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  settings JSON NOT NULL,
  PRIMARY KEY (revision)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
