ALTER TABLE `FixtureLifecycleObservation` DROP CHECK `FixtureLifecycleObservation_shape`;
ALTER TABLE `FixtureLifecycleObservation` ADD CONSTRAINT `FixtureLifecycleObservation_shape` CHECK (COALESCE(
  id REGEXP '^[a-f0-9]{64}$' AND fixtureVersion > 0 AND at >= retrievedAt
  AND outcome IN ('accepted','unchanged','stale','conflict') AND CHAR_LENGTH(reason) > 0
  AND JSON_UNQUOTE(JSON_EXTRACT(receiptJson, '$.id')) = id
  AND JSON_UNQUOTE(JSON_EXTRACT(receiptJson, '$.fixtureId')) = fixtureId
  AND JSON_UNQUOTE(JSON_EXTRACT(receiptJson, '$.outcome')) = outcome
  AND (
    JSON_UNQUOTE(JSON_EXTRACT(receiptJson, '$.observation.fixtureId')) = fixtureId
    OR (
      JSON_UNQUOTE(JSON_EXTRACT(receiptJson, '$.storageVersion')) = '2'
      AND JSON_UNQUOTE(JSON_EXTRACT(receiptJson, '$.observationRef.batchId')) REGEXP '^[a-f0-9]{64}$'
      AND JSON_UNQUOTE(JSON_EXTRACT(receiptJson, '$.observationRef.fixtureId')) = fixtureId
      AND CHAR_LENGTH(JSON_UNQUOTE(JSON_EXTRACT(receiptJson, '$.status'))) > 0
    )
  ), FALSE) = TRUE);

ALTER TABLE `ResultProviderObservation` DROP CHECK `ResultProviderObservation_shape`;
ALTER TABLE `ResultProviderObservation` ADD CONSTRAINT `ResultProviderObservation_shape` CHECK (COALESCE(
  JSON_UNQUOTE(JSON_EXTRACT(body, '$.lifecycleId')) = lifecycleId
  AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.outcome')) IN ('accepted','unchanged','stale','conflict')
  AND (
    JSON_UNQUOTE(JSON_EXTRACT(body, '$.observation.fixtureId')) = fixtureId
    OR (
      JSON_UNQUOTE(JSON_EXTRACT(body, '$.storageVersion')) = '2'
      AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.batchId')) = batchId
      AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.fixtureId')) = fixtureId
      AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.lifecycleOutcome')) IN ('accepted','unchanged','stale','conflict')
    )
  ), FALSE) = TRUE);
