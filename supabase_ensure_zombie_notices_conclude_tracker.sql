-- =============================================================================
-- supabase_ensure_zombie_notices_conclude_tracker.sql
-- Idempotent ensure script for prisma/migrations/20261210120000_zombie_notices_conclude_tracker.
-- One-time item notices, soft "Conclude league", Universe Tracker overrides.
-- =============================================================================

ALTER TABLE "zombie_leagues" ADD COLUMN IF NOT EXISTS "concludedAt" TIMESTAMP(3);
ALTER TABLE "zombie_leagues" ADD COLUMN IF NOT EXISTS "concludedByUserId" TEXT;
ALTER TABLE "zombie_leagues" ADD COLUMN IF NOT EXISTS "concludeReason" VARCHAR(40);
ALTER TABLE "zombie_leagues" ADD COLUMN IF NOT EXISTS "concludeUndoUntil" TIMESTAMP(3);
ALTER TABLE "zombie_league_teams" ADD COLUMN IF NOT EXISTS "trackerOverrides" JSONB;

CREATE TABLE IF NOT EXISTS "zombie_item_notices" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "noticeKey" TEXT NOT NULL,
  "zombieLeagueId" TEXT NOT NULL,
  "leagueId" VARCHAR(64) NOT NULL,
  "userId" TEXT NOT NULL,
  "week" INTEGER NOT NULL,
  "kind" VARCHAR(16) NOT NULL,
  "itemType" VARCHAR(32) NOT NULL,
  "reason" VARCHAR(40),
  "otherUserId" TEXT,
  "otherTeamName" TEXT,
  "seenAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "zombie_item_notices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "zombie_item_notices_noticeKey_key" ON "zombie_item_notices"("noticeKey");
CREATE INDEX IF NOT EXISTS "zombie_item_notices_leagueId_userId_seenAt_idx" ON "zombie_item_notices"("leagueId", "userId", "seenAt");
