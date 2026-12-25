ALTER TABLE `Bookmaker`
  ADD COLUMN `manageBetCodesKey` VARCHAR(64) NULL;

CREATE UNIQUE INDEX `Bookmaker_manageBetCodesKey_key`
  ON `Bookmaker`(`manageBetCodesKey`);
