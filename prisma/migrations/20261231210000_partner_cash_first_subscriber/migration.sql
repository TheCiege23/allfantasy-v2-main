-- Partner cash starts with a commissioner's first paid subscriber, with a $10 minimum payout
-- (owner's decision 2026-12-31; was 10 paid subscribers and $25).
ALTER TABLE "PartnerProgramSettings"
  ALTER COLUMN "cashThresholdPaidSubs" SET DEFAULT 1,
  ALTER COLUMN "minPayoutCents" SET DEFAULT 1000;

-- The live row, only where it still holds the old numbers. A number an admin has since changed is left alone.
UPDATE "PartnerProgramSettings" SET "cashThresholdPaidSubs" = 1 WHERE "id" = 'singleton' AND "cashThresholdPaidSubs" = 10;
UPDATE "PartnerProgramSettings" SET "minPayoutCents" = 1000 WHERE "id" = 'singleton' AND "minPayoutCents" = 2500;
