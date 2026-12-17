WITH population AS (
  SELECT l.id, l.platform, l.sport, c.id AS config_id, c."minimumSalary", c."contractMinYears",
         c."contractMaxYears", c."startupCap"
  FROM leagues l LEFT JOIN salary_cap_league_configs c ON c."leagueId" = l.id
  WHERE c.id IS NOT NULL OR lower(l."leagueType") = 'salary_cap' OR lower(l."leagueVariant") = 'salary_cap'
), repeated AS (
  SELECT "configId", metadata->>'rosterId', metadata->>'capYear'
  FROM salary_cap_event_logs WHERE "eventType" = 'contract_extended'
  GROUP BY 1, 2, 3 HAVING count(*) > 1
), active AS (
  SELECT * FROM player_contracts WHERE status IN ('active', 'option_exercised', 'tagged')
)
SELECT
  (SELECT count(*) FROM population) AS leagues,
  (SELECT count(*) FROM population WHERE platform = 'sleeper') AS sleeper,
  (SELECT count(*) FROM population WHERE sport = 'NFL') AS nfl,
  (SELECT count(*) FROM population WHERE sport = 'NBA') AS nba,
  (SELECT count(*) FROM population WHERE config_id IS NULL) AS missing_rules,
  (SELECT count(*) FROM population WHERE "minimumSalary" < 0 OR "minimumSalary" >= "startupCap"
    OR "contractMinYears" < 1 OR "contractMaxYears" < "contractMinYears") AS invalid_terms,
  (SELECT count(*) FROM population p WHERE EXISTS (SELECT 1 FROM rosters r WHERE r."leagueId" = p.id)) AS with_rosters,
  (SELECT count(*) FROM population p WHERE NOT EXISTS (SELECT 1 FROM player_contracts c WHERE c."leagueId" = p.id)) AS without_contracts,
  (SELECT count(*) FROM player_contracts) AS contracts,
  (SELECT count(*) FROM active a JOIN active b ON a."configId" = b."configId"
    AND a."playerId" = b."playerId" AND a.id < b.id
    AND a."yearSigned" < b."yearSigned" + b."yearsTotal"
    AND b."yearSigned" < a."yearSigned" + a."yearsTotal") AS overlapping_pairs,
  (SELECT count(*) FROM salary_cap_team_ledgers) AS ledgers,
  (SELECT count(*) FROM salary_cap_team_ledgers t JOIN salary_cap_league_configs c ON c.id = t."configId"
    WHERE c."leagueId" <> t."leagueId" OR t."rolloverUsed" < 0) AS suspect_ledgers,
  (SELECT count(*) FROM salary_cap_event_logs) AS events,
  (SELECT count(*) FROM salary_cap_event_logs WHERE "eventType" = 'cap_expiring_notice') AS expiry_notices,
  (SELECT count(*) FROM salary_cap_event_logs WHERE "eventType" = 'contract_extended') AS extension_events,
  (SELECT count(*) FROM repeated) AS duplicate_extension_groups;
