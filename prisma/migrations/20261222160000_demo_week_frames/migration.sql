-- Demo week timeline: how one NFL week unfolded in the demo source league, kept for a later replay.
-- A new table only. Nothing writes to it until an admin switches recording on (off by default),
-- and nothing a visitor sees reads it.
CREATE TABLE IF NOT EXISTS "demo_week_frames" (
  "id" TEXT NOT NULL,
  "leagueId" VARCHAR(64) NOT NULL,
  "season" INTEGER NOT NULL,
  "week" INTEGER NOT NULL,
  "kind" VARCHAR(8) NOT NULL,
  "capturedAt" TIMESTAMP(3) NOT NULL,
  "contentHash" VARCHAR(64) NOT NULL,
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "demo_week_frames_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "demo_week_frames_leagueId_season_week_kind_capturedAt_idx"
  ON "demo_week_frames"("leagueId", "season", "week", "kind", "capturedAt");
