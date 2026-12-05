CREATE TABLE StagedBestSlipPlan (
  reportingDate DATE PRIMARY KEY,
  processJobId CHAR(64) NOT NULL,
  preparedAt DATETIME(3) NOT NULL,
  deadlineAt DATETIME(3) NOT NULL,
  releaseAt DATETIME(3) NOT NULL,
  planText LONGTEXT NOT NULL,
  integrity CHAR(64) NOT NULL,
  UNIQUE INDEX StagedBestSlipPlan_processJobId_key (processJobId),
  CONSTRAINT StagedBestSlipPlan_clocks_chk CHECK (preparedAt < deadlineAt AND deadlineAt <= releaseAt),
  CONSTRAINT StagedBestSlipPlan_json_chk CHECK (JSON_VALID(planText) AND OCTET_LENGTH(planText) <= 4194304)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TRIGGER StagedBestSlipPlan_no_update BEFORE UPDATE ON StagedBestSlipPlan FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Staged best slip plans are append-only';
END;

CREATE TRIGGER StagedBestSlipPlan_no_delete BEFORE DELETE ON StagedBestSlipPlan FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Staged best slip plans are append-only';
END;
