-- PROPOSED production repair — NOT RUN. Owner's decision.
-- League f53dc62a-1322-4f75-b0df-524491cbaa42 ("$20 Guillotine/Chopped 2026", Sleeper Chopped, type 3)
-- Season cmur82yeb5t3w6vjue7mtdzrh.
--
-- Read-only measurements taken 2026-11-29 (rosters synced 17:00Z that day):
--   11 of 18 rosters have playerData.players = [] (all-"0" starters); 8 of them still hold 14 live
--   imported rows each = 112 rows. 54 players are live on >1 roster now; 0 after these 112 drop.
--   0 of 18 RedraftRoster rows are isEliminated.
--
-- Once the code fix deploys, the next sync + refresh pass does both of these itself (the refresh pass
-- drops the rows; the sync marks eliminated IF Sleeper sends roster.settings.eliminated). This script
-- is only for fixing the league now rather than waiting.
--
-- ⚠ "chopped" here = an empty roster in a league whose other rosters are populated. Re-run the SELECTs
-- first: if any of the 11 has players again, stop.

BEGIN;

-- 0. Preview — expect 11 rosters; live_imported 14 on 8 of them, 0 on 3.
SELECT g."playerData"->>'source_team_id' AS team, rr."teamName", rr."isEliminated",
       (SELECT count(*) FROM redraft_roster_players p
         WHERE p."rosterId" = rr.id AND p."droppedAt" IS NULL AND p."acquisitionType" = 'imported') AS live_imported
FROM rosters g JOIN redraft_rosters rr ON rr.id = g."redraftRosterId"
WHERE g."leagueId" = 'f53dc62a-1322-4f75-b0df-524491cbaa42'
  AND jsonb_typeof(g."playerData"->'players') = 'array'
  AND jsonb_array_length(g."playerData"->'players') = 0;

-- 1. Soft-drop the released players on chopped rosters — expect UPDATE 112.
UPDATE redraft_roster_players p
SET "droppedAt" = now()
FROM rosters g
WHERE g."leagueId" = 'f53dc62a-1322-4f75-b0df-524491cbaa42'
  AND g."redraftRosterId" = p."rosterId"
  AND jsonb_typeof(g."playerData"->'players') = 'array'
  AND jsonb_array_length(g."playerData"->'players') = 0
  AND p."droppedAt" IS NULL
  AND p."acquisitionType" = 'imported';

-- 2. Mark the 11 chopped teams eliminated — expect UPDATE 11.
UPDATE redraft_rosters rr
SET "isEliminated" = true
FROM rosters g
WHERE g."leagueId" = 'f53dc62a-1322-4f75-b0df-524491cbaa42'
  AND g."redraftRosterId" = rr.id
  AND rr."seasonId" = 'cmur82yeb5t3w6vjue7mtdzrh'
  AND rr."isEliminated" = false
  AND jsonb_typeof(g."playerData"->'players') = 'array'
  AND jsonb_array_length(g."playerData"->'players') = 0;

-- 3. Verify — expect 0.
SELECT count(*) AS players_on_multiple_rosters FROM (
  SELECT p."playerId" FROM redraft_roster_players p JOIN redraft_rosters rr ON rr.id = p."rosterId"
  WHERE rr."seasonId" = 'cmur82yeb5t3w6vjue7mtdzrh' AND p."droppedAt" IS NULL
  GROUP BY 1 HAVING count(*) > 1) x;

-- COMMIT only if 1 = 112, 2 = 11, 3 = 0. Otherwise ROLLBACK.
ROLLBACK;
