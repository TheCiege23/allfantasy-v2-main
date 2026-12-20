ALTER TABLE "salary_cap_league_configs"
  ADD COLUMN IF NOT EXISTS "retentionAllowance" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "retentionDeadline" TIMESTAMP(3);
