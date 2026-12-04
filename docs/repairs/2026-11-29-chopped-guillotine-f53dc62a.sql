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

-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
-- RUN RECORD — both repairs were run on production 2026-11-29 at the owner's explicit request.
--
-- 18:12:42Z  this league, as one DO block that rolled itself back unless the counts were 112 / 11 / 0.
--            Result: 112 rows soft-dropped, 11 rosters isEliminated, 0 players live on >1 roster.
--
-- 18:14:34Z  every other affected imported league, as one DO block asserting 4,986 / 667:
--   - drop: imported rows on any linked imported roster whose `players` is an empty array, that names
--     no real id on any list (Sleeper "0" slot markers ignored), in a league where another roster is
--     populated, excluding leagues made official on AllFantasy. Same rule as `rosterObservedEmpty`.
--     4,986 rows across 65 leagues; 0 non-imported (engine) rows were in scope.
--   - mark eliminated: those same rosters, ONLY in leagues where an empty roster means "chopped":
--     settings.sleeper_league_type = '3' (Sleeper native Chopped) OR leagueType = 'guillotine'.
--     667 rosters across 61 leagues; every one of those leagues kept at least one team alive.
--     NOT marked: ordinary redraft (type 0/1) and type-0 survivor leagues, where an empty roster may
--     be an orphaned team rather than a chop.
--   Result: 0 live imported rows left on empty rosters; 678 eliminated rosters in imported chop leagues.
--
-- To find what these runs changed: droppedAt = 2026-11-29 18:12:42Z / 18:14:34Z (to the second).
-- Out of scope and untouched: 6 players with TWO live rows on the same roster in
-- "2026 BB Guilly League!" — a pre-existing duplicate-row issue, not an empty-roster one.
