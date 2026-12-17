-- Salary Cap S3: optional contract rules. Every default keeps today's behaviour for existing leagues.
ALTER TABLE "salary_cap_league_configs"
  ADD COLUMN IF NOT EXISTS "bidDiscountPercentPerYear" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "practiceSquadCapPercent" INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS "deadMoneyCurrentPercent" INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS "practiceSquadDeadPercent" INTEGER NOT NULL DEFAULT 25,
  ADD COLUMN IF NOT EXISTS "holdbackUntilDraftsFinish" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "extensionWindowEndsAt" TIMESTAMP(3);
