-- Two indexes from the work order 2026-12-12 §2f slow-query audit (pg_stat_statements, read-only, approved
-- by the owner 2026-12-12). Nothing depends on them: every query below returns the same rows without them.
--
-- 1. "platform_notifications" ("createdAt") — declared in schema.prisma.
--    lib/notifications/playerNewsDigest.ts, sendDuePlayerNewsDigests:
--      SELECT DISTINCT "userId" FROM platform_notifications
--      WHERE "createdAt" >= now() - 36h AND meta->'playerNews' IS NOT NULL
--    Every existing index leads with "userId", so this walks ("userId", "createdAt") on its second
--    column: 13,500 pages and 66 ms warm, 2.7 s mean over 1,013 calls (46 min of DB time).
--
-- 2. "redraft_roster_players" ("rosterId", "playerId") INCLUDE ("acquisitionType") WHERE "droppedAt" IS NULL
--    — partial and covering, so it lives here only (schema.prisma's model says so).
--    lib/import-os/collector/refreshRedraftRosterPlayersAfterSync.ts, findLeaguesNeedingWork: 2.9 s mean
--    over 3,835 calls (3.1 h). EXPLAIN ANALYZE 2026-12-12: 2.8 s, of which 2.26 s is the `stale` CTE
--    probing ("rosterId") 14,239 times and reading ~45 heap pages per probe (642k) just to test
--    "droppedAt", "acquisitionType" and "playerId". With all three answerable from this index the probe
--    can be index-only; the `missing` CTE's (rosterId, playerId) anti-join can use it as well.
--
-- COST. Plain CREATE INDEX, not CONCURRENTLY: Prisma Migrate wraps a migration in a transaction and
-- CONCURRENTLY refuses to run inside one (same choice as 20261114230000_trade_history_indexes). Each
-- build holds a write lock on its table for its duration. Sizes 2026-12-12: platform_notifications
-- 354k rows (688 MB with its JSON), redraft_roster_players 456k rows (122 MB, 378k matching the
-- predicate). Expect seconds; writes to those tables wait, they do not fail.

CREATE INDEX IF NOT EXISTS "platform_notifications_createdAt_idx"
  ON "platform_notifications" ("createdAt");

CREATE INDEX IF NOT EXISTS "redraft_roster_players_active_roster_player_idx"
  ON "redraft_roster_players" ("rosterId", "playerId") INCLUDE ("acquisitionType")
  WHERE "droppedAt" IS NULL;
