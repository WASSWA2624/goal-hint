-- Allow staged slips to use the shared slip snapshot capacity.
ALTER TABLE PublishedSlip
  DROP CHECK PublishedSlip_snapshot_shape_v2,
  ADD CONSTRAINT PublishedSlip_snapshot_shape_v3 CHECK (COALESCE(
    JSON_LENGTH(JSON_EXTRACT(snapshotJson, '$.slip.selections')) BETWEEN 1 AND IF(appendBatchId IS NULL, 8, 800) AND
    ((appendBatchId IS NULL AND JSON_EXTRACT(snapshotJson, '$.estimatedProbability') BETWEEN 0 AND 1)
      OR (appendBatchId IS NOT NULL AND JSON_EXTRACT(snapshotJson, '$.estimatedProbability') IS NULL)), FALSE) = TRUE);
