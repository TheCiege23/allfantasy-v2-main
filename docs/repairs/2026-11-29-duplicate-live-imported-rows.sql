-- PROPOSED production repair — NOT RUN. Owner's decision.
--
-- Duplicate LIVE imported rows: the same player with two live `redraft_roster_players` rows on the
-- SAME roster, written by two overlapping materializer runs (fixed in
-- lib/league-runtime/materializeRedraftRosterPlayers.ts `createLiveRowIfAbsent`).
--
-- Read-only measurement, 2026-11-29: 33 pairs across 18 leagues, 33 extra rows, each pair created
-- 2-951 ms apart (first 2026-10-07, newest that day). 6 of them in "2026 BB Guilly League!".
--
-- Keeps the OLDEST row of each pair (earliest addedAt, then id) and soft-drops the rest. Imported rows
-- only: a waiver/trade/draft row is never touched here.
--
-- ⚠ OUT OF SCOPE: 74 duplicated DRAFTED players (214 rows, up to 3 copies, created within 7 ms on
-- 2026-11-25) in the native league "The Ciege NBA Redraft". That is a different writer — draft
-- finalization — and needs its own fix before its rows are repaired.

DO $$
DECLARE dropped int; remaining int;
BEGIN
  WITH ranked AS (
    SELECT p.id, row_number() OVER (PARTITION BY p."rosterId", p."playerId" ORDER BY p."addedAt", p.id) rn
    FROM redraft_roster_players p
    WHERE p."droppedAt" IS NULL AND p."acquisitionType" = 'imported')
  UPDATE redraft_roster_players p SET "droppedAt" = now()
  FROM ranked r WHERE r.id = p.id AND r.rn > 1;
  GET DIAGNOSTICS dropped = ROW_COUNT;

  SELECT count(*) INTO remaining FROM (
    SELECT "rosterId", "playerId" FROM redraft_roster_players
    WHERE "droppedAt" IS NULL AND "acquisitionType" = 'imported'
    GROUP BY 1, 2 HAVING count(*) > 1) x;

  -- Re-measure first: the race is live until the fix deploys, so the number can grow. Set EXPECTED
  -- to the measured row count; the block rolls itself back on any other.
  IF dropped <> 33 /* EXPECTED */ OR remaining <> 0 THEN
    RAISE EXCEPTION 'aborted, rolled back: dropped=% remaining=%', dropped, remaining;
  END IF;
END $$;

-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
-- RUN RECORD — run on production 2026-11-29 at the owner's explicit request, re-measured first
-- (still 33 rows / 33 pairs / 18 leagues, never more than 2 copies).
--
-- 19:03:38Z  33 rows soft-dropped, the newer row of each pair; the oldest kept.
--            Result: 0 live imported duplicates left; "2026 BB Guilly League!" 0 duplicates, its six
--            players with exactly one live row each.
--            To find what this run changed: droppedAt = 2026-11-29 19:03:38Z (to the second).
--
-- Still out of scope and untouched: the drafted duplicates in "The Ciege NBA Redraft".
