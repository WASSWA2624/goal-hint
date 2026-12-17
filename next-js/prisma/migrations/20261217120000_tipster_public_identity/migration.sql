CREATE TABLE TipsterPublicIdentity (
  profileId CHAR(36) NOT NULL,
  publicId CHAR(6) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (profileId),
  UNIQUE INDEX TipsterPublicIdentity_publicId_key (publicId),
  CONSTRAINT TipsterPublicIdentity_publicId_check CHECK (publicId REGEXP '^[A-Z]{2}[0-9]{4}$' AND RIGHT(publicId, 4) <> '0000'),
  CONSTRAINT TipsterPublicIdentity_profile_fkey FOREIGN KEY (profileId) REFERENCES TipsterProfile(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- Existing published identity codes remain immutable. Assign their new public IDs
-- in a deterministic approval-age order without updating TipsterProfile rows.
INSERT INTO TipsterPublicIdentity (profileId, publicId, createdAt)
SELECT profileId,
  CONCAT(
    CHAR(65 + FLOOR(FLOOR((ordinal - 1) / 9999) / 26)),
    CHAR(65 + MOD(FLOOR((ordinal - 1) / 9999), 26)),
    LPAD(MOD(ordinal - 1, 9999) + 1, 4, '0')
  ),
  createdAt
FROM (
  SELECT id AS profileId, createdAt, ROW_NUMBER() OVER (ORDER BY createdAt, id) AS ordinal
  FROM TipsterProfile
) AS ordered_profiles;

CREATE TRIGGER TipsterPublicIdentity_no_update BEFORE UPDATE ON TipsterPublicIdentity FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster public identities are permanent';
CREATE TRIGGER TipsterPublicIdentity_no_delete BEFORE DELETE ON TipsterPublicIdentity FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster public identities are permanent';
