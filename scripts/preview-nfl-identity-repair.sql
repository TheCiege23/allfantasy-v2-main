-- Read-only. A proposed alias connects two local keys without changing either provider ID.
-- Review dependent records before applying anything. The result contains no birth dates.
WITH pools AS (
  SELECT DISTINCT ON (league_id) payload, league_id FROM draft_pool_cache
  WHERE sport = 'NFL' AND cache_key LIKE 'draft_pool:%' AND synced_at > now() - interval '14 days'
  ORDER BY league_id, synced_at DESC, id DESC
), cache_ids AS (
  SELECT DISTINCT lower(regexp_replace(e->>'name', '[^a-zA-Z0-9]', '', 'g')) AS nm,
    upper(e->>'position') AS pos, upper(e->>'team') AS team,
    coalesce(e->>'sleeperId', e->>'playerId') AS sid
  FROM pools, LATERAL jsonb_array_elements(payload->'entries') e
  WHERE coalesce(e->>'sleeperId', e->>'playerId') ~ '^[0-9]{3,}$'
), evidence AS (
  SELECT DISTINCT x.id AS source_id, y.id AS target_id, x."canonicalName" AS player,
    x."rollingInsightsId" AS ri_id, y."sleeperId" AS sleeper_id,
    (x."rollingInsightsId" IS NOT NULL AND y."rollingInsightsId" IS NULL
      AND ri.dob::date = s.dob::date
      AND (ri."sleeperId" IS NULL OR ri."sleeperId" = y."sleeperId")
      AND (y."currentTeam" IS NULL OR y."currentTeam" = x."currentTeam")
      AND x."position" = y."position" AND x."position" = ri.position AND x."position" = s.position
      AND lower(x."canonicalName") = lower(y."canonicalName")
      AND lower(x."canonicalName") = lower(s.name) AND lower(x."canonicalName") = lower(ri.name)
      AND NOT EXISTS (
        SELECT 1 FROM "PlayerIdentityMap" other WHERE other.sport = 'NFL'
          AND other."rollingInsightsId" = x."rollingInsightsId" AND other.id <> x.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM unnest(ARRAY['apiSportsId','espnId','mflId','fantraxId','fantasyCalcId','fleaflickerId','clearSportsId']) k
        WHERE to_jsonb(x)->>k <> to_jsonb(y)->>k
      )) IS TRUE AS verified
  FROM cache_ids c
  JOIN "PlayerIdentityMap" x ON x.sport = 'NFL' AND x."sleeperId" IS NULL
    AND lower(regexp_replace(x."canonicalName", '[^a-zA-Z0-9]', '', 'g')) = c.nm
    AND upper(x."position") = c.pos AND upper(x."currentTeam") = c.team
  JOIN "PlayerIdentityMap" y ON y.sport = 'NFL' AND y."sleeperId" = c.sid
  LEFT JOIN "SportsPlayer" ri ON ri.sport = 'NFL' AND ri.source = 'rolling_insights'
    AND ri."externalId" = x."rollingInsightsId"
  LEFT JOIN "SportsPlayer" s ON s.sport = 'NFL' AND s.source = 'sleeper' AND s."sleeperId" = y."sleeperId"
), classified AS (
  SELECT *, CASE
    WHEN count(*) OVER (PARTITION BY source_id) <> 1 OR count(*) OVER (PARTITION BY target_id) <> 1 THEN 'ambiguous'
    WHEN verified THEN 'preview_alias'
    ELSE 'review'
  END AS decision
  FROM evidence
)
SELECT * FROM classified ORDER BY source_id, target_id;
