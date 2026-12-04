-- Draft settings, step 4b (owner, 2026-11-29): reversal at any round, and a pick timer that changes by round.
-- Additive only: two nullable columns. Every existing draft reads NULL and behaves exactly as before
-- (3RR from thirdRoundReversal; one timerSeconds for every pick).
-- AlterTable
ALTER TABLE "draft_sessions" ADD COLUMN "reversalRound" INTEGER,
ADD COLUMN "timerRules" JSONB;
