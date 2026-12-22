CREATE TABLE "draft_finalizations" (
  "sessionId" TEXT PRIMARY KEY REFERENCES "draft_sessions"("id") ON DELETE CASCADE,
  "leagueId" TEXT NOT NULL,
  "seasonId" TEXT,
  "state" TEXT NOT NULL DEFAULT 'pending',
  "step" TEXT NOT NULL DEFAULT 'board',
  "attempt" INTEGER NOT NULL DEFAULT 0,
  "lastAttempt" TIMESTAMP(3),
  "nextAttempt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
  "readyAt" TIMESTAMP(3),
  "issue" TEXT,
  "affectedRoster" TEXT,
  "gradeAttempts" INTEGER NOT NULL DEFAULT 0,
  "gradedAt" TIMESTAMP(3),
  "audit" JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX "draft_finalizations_nextAttempt_idx" ON "draft_finalizations" ("nextAttempt");

ALTER TABLE "draft_sessions" ADD COLUMN "playerCopies" INTEGER NOT NULL DEFAULT 1 CHECK ("playerCopies" >= 1);
