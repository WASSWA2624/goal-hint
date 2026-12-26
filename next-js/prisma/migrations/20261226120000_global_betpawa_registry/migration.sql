-- The country default needs a registry entry for its global provider key.
-- Retain existing operator metadata when the bookmaker was already synced.
INSERT INTO Bookmaker (id,manageBetCodesKey,name,shortName,logoKey,active,createdAt,updatedAt)
SELECT UUID(),'betpawa','betPawa',NULL,NULL,TRUE,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3)
WHERE NOT EXISTS (SELECT 1 FROM Bookmaker WHERE manageBetCodesKey='betpawa');
