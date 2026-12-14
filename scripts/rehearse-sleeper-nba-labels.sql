-- Read only. Rebuild affected JSON in memory, then restore the old labels and compare.
-- Require a unique, fresh NBA catalog row and a demonstrably misplaced NFL label.
WITH targets AS MATERIALIZED (
 SELECT r.id, r."playerData" AS old_data FROM rosters r JOIN leagues l ON l.id=r."leagueId"
 WHERE l.sport='NBA' AND l.platform='sleeper' AND l.season=2026
), slots AS MATERIALIZED (
 SELECT t.id, p.player, t.old_data->'player_metadata'->p.player AS label
 FROM targets t CROSS JOIN LATERAL (
   SELECT DISTINCT value AS player FROM jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(t.old_data->'players')='array' THEN t.old_data->'players' ELSE '[]'::jsonb END)
   WHERE value NOT IN ('','0')
 ) p
), catalog AS MATERIALIZED (
 SELECT "sleeperId" player, count(*) claims, min(name) name, min(position) pos, min(team) team
 FROM "SportsPlayer" WHERE sport='NBA' AND source='sleeper' AND "expiresAt">now()
 AND "sleeperId" IS NOT NULL GROUP BY 1
), decisions AS MATERIALIZED (
 SELECT s.*, c.name, c.pos, c.team,
 CASE WHEN c.claims IS DISTINCT FROM 1 OR nullif(trim(c.name),'') IS NULL
           OR jsonb_typeof(label) IS DISTINCT FROM 'object' THEN 'review'
      WHEN lower(label->>'name')=lower(c.name) THEN 'already_correct'
      WHEN lower(label->>'name')=lower(f."canonicalName") OR EXISTS (
        SELECT 1 FROM "SportsPlayer" football WHERE football.sport='NFL' AND football.source='sleeper'
        AND football."sleeperId"=s.player AND lower(football.name)=lower(label->>'name')
      ) THEN 'replace'
      ELSE 'review' END AS decision
 FROM slots s LEFT JOIN catalog c USING(player)
 LEFT JOIN "PlayerIdentityMap" f ON f.sport='NFL' AND f."sleeperId"=s.player
), patches AS (
 SELECT id, jsonb_object_agg(player,label) previous,
   jsonb_object_agg(player,label || jsonb_build_object('name',name,
     'position',nullif(upper(trim(pos)),''),'team',nullif(trim(team),''))) proposed
 FROM decisions WHERE decision='replace' GROUP BY id
), copies AS (
 SELECT old_data,previous,proposed,
 jsonb_set(old_data,'{player_metadata}',(old_data->'player_metadata') || proposed,false) simulated
 FROM targets JOIN patches USING(id)
)
SELECT count(*) slots, count(*) FILTER(WHERE decision='already_correct') already_correct,
 count(*) FILTER(WHERE decision='replace') replacements, count(*) FILTER(WHERE decision='review') review,
 (SELECT count(*) FROM copies) affected_rosters,
 (SELECT count(*) FROM copies WHERE NOT (simulated->'player_metadata' @> proposed)) patch_failures,
 (SELECT count(*) FROM copies WHERE (old_data - 'player_metadata') IS DISTINCT FROM
    (simulated - 'player_metadata')) changed_roster_fields,
 (SELECT count(*) FROM copies WHERE old_data IS DISTINCT FROM
   jsonb_set(simulated,'{player_metadata}',(simulated->'player_metadata') || previous,false)) rollback_failures
FROM decisions;
