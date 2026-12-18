-- D3.3. Anonymous evidence only. A matching identifier is a lead, never permission to relink.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
WITH missing AS (
  SELECT g."leagueId", g.season, g."rosterId", g."createdAt",
    CASE WHEN jsonb_typeof(g.breakdown->'picks') = 'array'
      THEN g.breakdown->'picks' ELSE '[]'::jsonb END AS picks
  FROM draft_grades g
  WHERE NOT EXISTS (SELECT 1 FROM leagues l WHERE l.id = g."leagueId")
), cohorts AS (
  SELECT "leagueId", season, min("createdAt") AS first_seen,
    count(*)::int AS grades,
    count(*) FILTER (WHERE jsonb_array_length(picks) = 0)::int AS empty_grades,
    sum(jsonb_array_length(picks))::int AS saved_picks,
    count(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM rosters r WHERE r.id = m."rosterId"
    ))::int AS surviving_roster_ids,
    count(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM "LegacyRoster" r JOIN "LegacyLeague" l ON l.id = r."leagueId"
      WHERE l."sleeperLeagueId" = m."leagueId" AND l.season::text = m.season
        AND r."rosterId"::text = m."rosterId"
    ))::int AS legacy_pairs
  FROM missing m GROUP BY "leagueId", season
), pick_links AS (
  SELECT m."leagueId", m.season, count(p.id)::int AS surviving_pick_ids
  FROM missing m CROSS JOIN LATERAL jsonb_array_elements(m.picks) x
  JOIN draft_picks p ON p.id = x->>'id'
  GROUP BY m."leagueId", m.season
), historical_sequences AS (
  SELECT m."leagueId", m.season,
    jsonb_agg(jsonb_build_array(x->>'overall', lower(trim(x->>'playerName')), x->>'position')
      ORDER BY (x->>'overall')::int) AS picks_in_order
  FROM missing m CROSS JOIN LATERAL jsonb_array_elements(m.picks) x
  WHERE x->>'overall' ~ '^[1-9][0-9]{0,8}$'
  GROUP BY m."leagueId", m.season
), live_sequences AS (
  SELECT jsonb_agg(jsonb_build_array(overall::text, lower(trim("playerName")), position)
    ORDER BY overall) AS picks_in_order
  FROM draft_picks GROUP BY "sessionId"
  HAVING count(*) IN (SELECT saved_picks FROM cohorts)
)
SELECT (row_number() OVER (ORDER BY first_seen, c."leagueId", c.season))::int AS cohort,
  c.season, to_char(first_seen, 'YYYY-MM-DD') AS first_day,
  grades, empty_grades, saved_picks, surviving_roster_ids, legacy_pairs,
  coalesce(surviving_pick_ids, 0) AS surviving_pick_ids,
  (SELECT count(*)::int FROM live_sequences s
    WHERE s.picks_in_order = h.picks_in_order AND jsonb_array_length(h.picks_in_order) = saved_picks
  ) AS similar_sessions,
  EXISTS (SELECT 1 FROM draft_sessions d WHERE d."leagueId" = c."leagueId") AS has_session,
  EXISTS (SELECT 1 FROM leagues l WHERE l."platformLeagueId" = c."leagueId"
    OR l."legacyLeagueId" = c."leagueId") AS has_alias,
  EXISTS (SELECT 1 FROM domain_events e WHERE e."leagueId" = c."leagueId"
    AND e.type = 'draft.session.completed') AS has_completion_event
FROM cohorts c LEFT JOIN pick_links USING ("leagueId", season)
LEFT JOIN historical_sequences h USING ("leagueId", season)
ORDER BY cohort;
ROLLBACK;
