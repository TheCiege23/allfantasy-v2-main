-- Salary Cap S3: restricted free agency. Off by default, so existing leagues are unchanged.
ALTER TABLE "salary_cap_league_configs"
  ADD COLUMN IF NOT EXISTS "restrictedFreeAgencyEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "tenderRaisePercent" DOUBLE PRECISION NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS "tenderCompensationRound" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "tenderMatchDays" INTEGER NOT NULL DEFAULT 3;

CREATE TABLE IF NOT EXISTS "salary_cap_tenders" (
  "id" TEXT NOT NULL,
  "leagueId" VARCHAR(64) NOT NULL,
  "configId" TEXT NOT NULL,
  "capYear" INTEGER NOT NULL,
  "rosterId" VARCHAR(64) NOT NULL,
  "playerId" VARCHAR(64) NOT NULL,
  "playerName" VARCHAR(128),
  "position" VARCHAR(16),
  "contractId" VARCHAR(64) NOT NULL,
  "tenderContractId" VARCHAR(64) NOT NULL,
  "salary" INTEGER NOT NULL,
  "compensationRound" INTEGER NOT NULL DEFAULT 0,
  "status" VARCHAR(16) NOT NULL DEFAULT 'open',
  "offerRosterId" VARCHAR(64),
  "offerSalary" INTEGER,
  "offerYears" INTEGER,
  "offerPickRef" VARCHAR(128),
  "offeredAt" TIMESTAMP(3),
  "matchDeadline" TIMESTAMP(3),
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "salary_cap_tenders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "salary_cap_tenders_configId_fkey" FOREIGN KEY ("configId")
    REFERENCES "salary_cap_league_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "salary_cap_tenders_tenderContractId_key" ON "salary_cap_tenders"("tenderContractId");
CREATE INDEX IF NOT EXISTS "salary_cap_tenders_leagueId_capYear_idx" ON "salary_cap_tenders"("leagueId", "capYear");
CREATE INDEX IF NOT EXISTS "salary_cap_tenders_configId_status_idx" ON "salary_cap_tenders"("configId", "status");
CREATE INDEX IF NOT EXISTS "salary_cap_tenders_status_matchDeadline_idx" ON "salary_cap_tenders"("status", "matchDeadline");
