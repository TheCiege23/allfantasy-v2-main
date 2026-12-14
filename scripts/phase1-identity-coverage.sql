-- Strict registry coverage, 2026. Count listed roster slots once per roster.
-- Pasted names, unknown ID spaces, units and unresolved IDs remain in the denominator.
WITH slots AS MATERIALIZED (
 SELECT l.id AS league, l.sport::text AS sport, lower(l.platform) AS platform,
        r.id AS roster, p.id AS player
 FROM leagues l
 LEFT JOIN rosters r ON r."leagueId" = l.id
 LEFT JOIN LATERAL (
   SELECT DISTINCT trim(value) AS id
   FROM unnest(ARRAY['players','starters','reserve','taxi','bench','ir']) k
   CROSS JOIN LATERAL jsonb_array_elements_text(
     CASE WHEN jsonb_typeof(r."playerData"->k)='array' THEN r."playerData"->k ELSE '[]'::jsonb END
   ) v(value)
   WHERE trim(value) NOT IN ('','0','null')
 ) p ON true
 WHERE l.season=2026 AND l.platform <> 'allfantasy_test_adp_seed'
), registry AS MATERIALIZED (
 SELECT m.sport, p.platform, p.player, count(*) AS claims
 FROM "PlayerIdentityMap" m
 CROSS JOIN LATERAL (VALUES
  ('sleeper', CASE m.sport WHEN 'NBA' THEN m."sleeperNbaId" WHEN 'NFL' THEN m."sleeperId" END),
  ('espn',m."espnId"),('mfl',m."mflId"),('fantrax',m."fantraxId"),('fleaflicker',m."fleaflickerId")
 ) p(platform,player)
 WHERE p.player IS NOT NULL GROUP BY 1,2,3
)
SELECT sport, platform, count(DISTINCT league) AS leagues, count(DISTINCT roster) AS rosters,
 count(DISTINCT roster) FILTER (WHERE player IS NULL) AS empty_or_other_shape,
 count(player) AS slots, count(*) FILTER (WHERE claims=1) AS matched,
 count(*) FILTER (WHERE claims>1) AS ambiguous,
 count(player) FILTER (WHERE claims IS NULL) AS unmapped,
 round(100.0*count(*) FILTER (WHERE claims=1)/nullif(count(player),0),2) AS pct
FROM slots LEFT JOIN registry USING(sport,platform,player)
GROUP BY 1,2 ORDER BY slots DESC;
