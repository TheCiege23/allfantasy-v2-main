-- Zombie step 3-6: one-time item notices, soft "Conclude league", tracker overrides.
ALTER TABLE "zombie_leagues" ADD COLUMN "concludedAt" TIMESTAMP(3);
ALTER TABLE "zombie_leagues" ADD COLUMN "concludedByUserId" TEXT;
ALTER TABLE "zombie_leagues" ADD COLUMN "concludeReason" VARCHAR(40);
ALTER TABLE "zombie_leagues" ADD COLUMN "concludeUndoUntil" TIMESTAMP(3);
ALTER TABLE "zombie_league_teams" ADD COLUMN "trackerOverrides" JSONB;

CREATE TABLE "zombie_item_notices" (
    "id" TEXT NOT NULL,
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
CREATE UNIQUE INDEX "zombie_item_notices_noticeKey_key" ON "zombie_item_notices"("noticeKey");
CREATE INDEX "zombie_item_notices_leagueId_userId_seenAt_idx" ON "zombie_item_notices"("leagueId", "userId", "seenAt");
