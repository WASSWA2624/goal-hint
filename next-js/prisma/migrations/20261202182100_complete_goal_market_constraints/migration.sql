-- Admit the versioned regulation goal catalogue to both sealed projections.
ALTER TABLE ExtendedMarketPublishedPick
  DROP CHECK ExtendedMarketPublishedPick_goal_shape,
  ADD CONSTRAINT ExtendedMarketPublishedPick_complete_shape CHECK (COALESCE(
    selectedProbability >= 0 AND selectedProbability <= 1 AND sortOrder <= 255
    AND JSON_EXTRACT(body, '$.version') = 1
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.revisionId')) = revisionId
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.cycleId')) = cycleId
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.fixtureId')) = fixtureId
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.key')) = marketKey
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.source')) = source
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.ruleVersion')) = ruleVersion
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.period')) = period
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.selection')) = selection
    AND CAST(JSON_EXTRACT(body, '$.selectedProbability') AS DOUBLE) = selectedProbability
    AND JSON_EXTRACT(body, '$.sortOrder') = sortOrder
    AND period IN ('full-time','half-time','second-half')
    AND ((source = 'ai-score-distribution' AND marketKey LIKE 'goal:%')
      OR (source = 'local-poisson' AND SUBSTRING_INDEX(marketKey, ':', 2) = CONCAT('goal:', period)
        AND (SUBSTRING_INDEX(SUBSTRING_INDEX(marketKey, ':', 3), ':', -1) IN ('totals','exact-count','count-range','odd-even')
          OR (period = 'full-time' AND SUBSTRING_INDEX(SUBSTRING_INDEX(marketKey, ':', 3), ':', -1) IN
            ('exact-score','draw-no-bet','asian-handicap','european-handicap','win-to-nil','goal-range','team-to-score','clean-sheet','combination'))))
      OR (source = 'market-implied' AND marketKey LIKE 'implied:%')),
    FALSE) = TRUE);

ALTER TABLE ExtendedMarketSettlementRevision
  DROP CHECK ExtendedMarketSettlementRevision_goal_shape,
  ADD CONSTRAINT ExtendedMarketSettlementRevision_complete_shape CHECK (COALESCE(
    JSON_UNQUOTE(JSON_EXTRACT(body, '$.id')) = id
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.fixtureId')) = fixtureId
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.cycleId')) = cycleId
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.marketKey')) = marketKey
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.predictionRevisionId')) = predictionRevisionId
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.batchId')) = batchId
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.inputHash')) = inputHash
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.source')) = source
    AND ((source = 'ai-score-distribution' AND marketKey LIKE 'goal:%')
      OR (source = 'local-poisson' AND SUBSTRING_INDEX(marketKey, ':', 1) = 'goal'
        AND SUBSTRING_INDEX(SUBSTRING_INDEX(marketKey, ':', 2), ':', -1) IN ('full-time','half-time','second-half')
        AND (SUBSTRING_INDEX(SUBSTRING_INDEX(marketKey, ':', 3), ':', -1) IN ('totals','exact-count','count-range','odd-even')
          OR (marketKey LIKE 'goal:full-time:%' AND SUBSTRING_INDEX(SUBSTRING_INDEX(marketKey, ':', 3), ':', -1) IN
            ('exact-score','draw-no-bet','asian-handicap','european-handicap','win-to-nil','goal-range','team-to-score','clean-sheet','combination'))))
      OR (source = 'market-implied' AND marketKey LIKE 'implied:%'))
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.status')) IN ('correct','incorrect','half-win','half-loss','push','pending','void','unavailable')
    AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.kind')) IN ('initial','transition','correction')
    AND ((JSON_TYPE(JSON_EXTRACT(body, '$.selection')) = 'NULL' AND JSON_UNQUOTE(JSON_EXTRACT(body, '$.status')) = 'unavailable')
      OR JSON_TYPE(JSON_EXTRACT(body, '$.selection')) = 'STRING'), FALSE) = TRUE);
