CREATE UNIQUE INDEX PredictionRefreshResult_pick_identity_key
  ON PredictionRefreshResult (id, fixtureId, cycleId);

CREATE TABLE FixturePickPrediction (
  refreshResultId CHAR(64) NOT NULL,
  revisionId CHAR(36) NULL,
  cycleId CHAR(36) NOT NULL,
  fixtureId CHAR(36) NOT NULL,
  marketKey VARCHAR(128) NOT NULL,
  pickKey VARCHAR(64) NOT NULL,
  family VARCHAR(32) NOT NULL,
  period VARCHAR(16) NOT NULL,
  line DOUBLE NULL,
  side VARCHAR(4) NULL,
  status VARCHAR(16) NOT NULL,
  probability DOUBLE NULL,
  confidence TINYINT UNSIGNED NULL,
  source VARCHAR(32) NULL,
  modelVersion VARCHAR(512) NULL,
  calibrationVersion VARCHAR(512) NULL,
  ruleVersion VARCHAR(64) NOT NULL,
  lossProbability DOUBLE NULL,
  pushProbability DOUBLE NULL,
  halfWinProbability DOUBLE NULL,
  halfLossProbability DOUBLE NULL,
  unavailableReason VARCHAR(128) NULL,
  sortOrder INT UNSIGNED NOT NULL,
  PRIMARY KEY (refreshResultId, marketKey, pickKey),
  UNIQUE KEY FixturePickPrediction_revision_key (revisionId, marketKey, pickKey),
  KEY FixturePickPrediction_refresh_idx (refreshResultId, fixtureId, cycleId),
  KEY FixturePickPrediction_prediction_idx (revisionId, cycleId, fixtureId),
  KEY FixturePickPrediction_probability_idx (marketKey, pickKey, probability),
  CONSTRAINT FixturePickPrediction_prediction_fkey FOREIGN KEY (revisionId, cycleId, fixtureId)
    REFERENCES PredictionSet (id, cycleId, fixtureId) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT FixturePickPrediction_refresh_fkey FOREIGN KEY (refreshResultId, fixtureId, cycleId)
    REFERENCES PredictionRefreshResult (id, fixtureId, cycleId) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT FixturePickPrediction_shape CHECK (COALESCE(
    period IN ('full-time', 'half-time', 'second-half') AND (side IS NULL OR side IN ('home', 'away'))
    AND (
      (status = 'estimated' AND revisionId IS NOT NULL AND unavailableReason IS NULL
        AND probability BETWEEN 0 AND 1 AND confidence BETWEEN 0 AND 100
        AND source IN ('local-engine', 'api-football', 'ai') AND modelVersion IS NOT NULL
        AND lossProbability BETWEEN 0 AND 1 AND pushProbability BETWEEN 0 AND 1
        AND halfWinProbability BETWEEN 0 AND 1 AND halfLossProbability BETWEEN 0 AND 1
        AND ABS(probability + lossProbability + pushProbability + halfWinProbability + halfLossProbability - 1) <= 0.000001)
      OR (status = 'unavailable' AND unavailableReason IS NOT NULL AND probability IS NULL
        AND confidence IS NULL AND source IS NULL AND modelVersion IS NULL AND calibrationVersion IS NULL
        AND lossProbability IS NULL AND pushProbability IS NULL AND halfWinProbability IS NULL AND halfLossProbability IS NULL)
    ), FALSE) = TRUE)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TRIGGER FixturePickPrediction_no_update BEFORE UPDATE ON FixturePickPrediction FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Prediction picks are immutable';
CREATE TRIGGER FixturePickPrediction_no_delete BEFORE DELETE ON FixturePickPrediction FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Prediction picks are immutable';
