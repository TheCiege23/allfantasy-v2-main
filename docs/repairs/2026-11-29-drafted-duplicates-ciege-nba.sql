-- Production repair — RUN 2026-11-29 at the owner's explicit request ("fix the drafted duplicates in
-- The Ciege NBA Redraft"). Kept here as the record.
--
-- League 9626adca-bda9-4be6-9f24-0737f36841da "The Ciege NBA Redraft" (native, NBA, 16 teams, 9 rounds).
-- Cause: overlapping runs of syncCompletedDraftToRedraftSeason right after the draft completed on
-- 2026-11-25 (fixed in lib/redraft/finalizeDraftToRedraftSeason.ts: check + create in one transaction
-- behind pg_advisory_xact_lock on (season, player)).
--
-- Measured before (read-only): 284 live rows for 144 drafted players. 70 had one row, 8 had two,
-- 66 had three; every copy 0-4 ms apart. One season; no drops, trades or waiver rows since the
-- draft; no player live on two different rosters. Every duplicated player was a starter; 8 pairs
-- disagreed only on the starter LABEL (C vs UTIL), which relabelSeasonStarters re-normalizes on the
-- next roster view. Weeks 1-5 final at 0 (before the draft), week 6 live, nothing final since the
-- draft — so no settled result was affected; the live week recomputes from the corrected rows.
--
-- Kept the oldest row of each (roster, player); soft-dropped the rest.

DO $$
DECLARE dropped int; live int; players int; dupes int;
BEGIN
  WITH ranked AS (
    SELECT p.id, row_number() OVER (PARTITION BY p."rosterId", p."playerId" ORDER BY p."addedAt", p.id) rn
    FROM redraft_roster_players p JOIN redraft_rosters rr ON rr.id = p."rosterId"
    WHERE rr."leagueId" = '9626adca-bda9-4be6-9f24-0737f36841da' AND p."droppedAt" IS NULL)
  UPDATE redraft_roster_players p SET "droppedAt" = now()
  FROM ranked r WHERE r.id = p.id AND r.rn > 1;
  GET DIAGNOSTICS dropped = ROW_COUNT;

  SELECT count(*), count(DISTINCT (p."rosterId", p."playerId")) INTO live, players
  FROM redraft_roster_players p JOIN redraft_rosters rr ON rr.id = p."rosterId"
  WHERE rr."leagueId" = '9626adca-bda9-4be6-9f24-0737f36841da' AND p."droppedAt" IS NULL;
  SELECT count(*) INTO dupes FROM (
    SELECT p."playerId" FROM redraft_roster_players p JOIN redraft_rosters rr ON rr.id = p."rosterId"
    WHERE rr."leagueId" = '9626adca-bda9-4be6-9f24-0737f36841da' AND p."droppedAt" IS NULL
    GROUP BY rr."seasonId", p."playerId" HAVING count(*) > 1) x;

  IF dropped <> 140 OR live <> 144 OR players <> 144 OR dupes <> 0 THEN
    RAISE EXCEPTION 'aborted, rolled back: dropped=% live=% players=% dupes=%', dropped, live, players, dupes;
  END IF;
END $$;

-- RUN RECORD: committed 2026-11-29 19:12:20Z (droppedAt, to the second). 140 rows soft-dropped; after: 144 live rows, 144 players, 0 duplicates,
-- every one of the 16 teams at exactly 9 players.
