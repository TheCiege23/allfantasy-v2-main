WITH cap AS (
  SELECT l.id, c.id AS config_id FROM leagues l
  LEFT JOIN salary_cap_league_configs c ON c."leagueId" = l.id
  WHERE c.id IS NOT NULL OR lower(l."leagueType") = 'salary_cap' OR lower(l."leagueVariant") = 'salary_cap'
), rooms AS (
  SELECT s.id, s."leagueId", c.config_id
  FROM draft_sessions s JOIN cap c ON c.id = s."leagueId"
  WHERE s."draftType" = 'auction' AND s."sessionKind" = 'live'
    AND coalesce(s."draftModeLabel",'') NOT IN ('rookie','dispersal','supplemental')
), awards AS (
  SELECT p.id, p."playerId", p."rosterId", p.amount, r."leagueId", r.config_id,
         p."pickMetadata"->'salaryCap'->>'contractId' AS signed_id
  FROM draft_picks p JOIN rooms r ON r.id = p."sessionId" WHERE p.amount > 0
), evidence AS (
  SELECT a.*,
    (SELECT count(*) FROM player_contracts c WHERE c."leagueId" = a."leagueId" AND c.source = 'startup_auction'
      AND c.metadata->>'draftPickId' = a.id) AS linked,
    (SELECT count(*) FROM player_contracts c WHERE c."leagueId" = a."leagueId" AND c.source = 'startup_auction'
      AND c."playerId" = a."playerId" AND c."rosterId" = a."rosterId" AND c.salary = a.amount
      AND c.metadata->>'draftPickId' IS NULL) AS legacy_candidates
  FROM awards a
)
SELECT (SELECT count(*) FROM cap) AS salary_leagues,
       (SELECT count(*) FROM rooms) AS startup_rooms,
       count(*) AS paid_picks,
       count(*) FILTER (WHERE nullif(trim("playerId"),'') IS NULL) AS missing_player_id,
       count(*) FILTER (WHERE linked = 0 AND legacy_candidates = 0) AS no_match,
       count(*) FILTER (WHERE linked = 0 AND legacy_candidates = 1) AS unlinked_candidate,
       count(*) FILTER (WHERE linked + legacy_candidates > 1) AS multiple_candidates,
       count(*) FILTER (WHERE signed_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM player_contracts c WHERE c.id = signed_id AND c."configId" = e.config_id
           AND c.metadata->>'draftPickId' = e.id AND c.source = 'startup_auction'
       )) AS broken_links,
       (SELECT count(*) FROM player_contracts c WHERE c.source = 'startup_auction' AND c.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM awards a WHERE a.id = c.metadata->>'draftPickId'
           AND a."leagueId" = c."leagueId")) AS active_without_link
FROM evidence e;
