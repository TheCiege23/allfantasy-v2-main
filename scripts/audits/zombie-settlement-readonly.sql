WITH
-- Edit only this range for the active free NFL beta leagues under review.
params(season, first_week, last_week) AS (VALUES (2026, 12, 14)),
scope AS (
  SELECT row_number() OVER (ORDER BY z.id) AS league_no, z.id, z."leagueId",
         z."currentWeek" AS zombie_week, s.id AS season_id, s."currentWeek" AS redraft_week,
         z."correctionHoldFromWeek" AS hold_from, p.first_week, p.last_week
  FROM params p JOIN zombie_leagues z ON z.season = p.season
  LEFT JOIN redraft_seasons s ON s."leagueId" = z."leagueId" AND s.season = z.season
  WHERE z.sport = 'NFL' AND z.status = 'active' AND NOT z."isPaid"
),
weeks AS (
  SELECT z.*, n.week, r.status, r."resolvedAt", r."requiresStatCorrection", r."infectionCount",
         r."weeklyWinningsPool" AS pool, r."settlementSnapshot" IS NOT NULL AS snapshot,
         CASE WHEN jsonb_typeof(r."matchupResults") = 'array' THEN r."matchupResults" END AS results,
         CASE WHEN jsonb_typeof(r."winningsDistribution") = 'object' THEN r."winningsDistribution" END AS payouts,
         CASE WHEN jsonb_typeof(r."itemEvents"->'awards') = 'array' THEN r."itemEvents"->'awards' END AS awards
  FROM scope z CROSS JOIN LATERAL generate_series(z.first_week, z.last_week) n(week)
  LEFT JOIN zombie_weekly_resolutions r ON r."zombieLeagueId" = z.id AND r.week = n.week
)
SELECT w.league_no, w.zombie_week, w.redraft_week, w.week, w.status, w."resolvedAt",
       w.hold_from, w."requiresStatCorrection", w.snapshot, games.*,
       jsonb_array_length(w.results) AS saved_games,
       w.pool, ledger.*, (SELECT count(*) FROM jsonb_object_keys(w.payouts)) AS saved_entries,
       (SELECT count(*) FROM zombie_league_teams t WHERE t."zombieLeagueId" = w.id
          AND abs(t."totalWinnings" - (SELECT coalesce(sum(l.amount), 0) FROM zombie_weekly_winnings l
            WHERE l."zombieLeagueId" = w.id AND l."rosterId" = t."rosterId")) > 0.001) AS balance_differences,
       jsonb_array_length(w.awards) AS saved_awards, inventory.*,
       w."infectionCount", infections.*,
       (SELECT count(*) FROM zombie_infection_logs l WHERE l."zombieLeagueId" = w.id
          AND l.week = w.week AND l."reversedAt" IS NULL) AS infection_logs,
       (SELECT count(*) FROM zombie_audit_entries a WHERE a."zombieLeagueId" = w.id
          AND a.week = w.week AND a.action = 'RESOLUTION_STARTED') AS attempts,
       (SELECT count(*) FROM zombie_bashing_events b WHERE b."leagueId" = w."leagueId" AND b.week = w.week) AS bashes,
       (SELECT count(*) FROM zombie_role_workflows f WHERE f."zombieLeagueId" = w.id
          AND f.week = w.week AND f."deadlineAt" < f."createdAt") AS late_choices,
       (SELECT count(*) FROM zombie_role_workflows f WHERE f."zombieLeagueId" = w.id
          AND f.week = w.week AND f.kind = 'combat_receipt') AS combat_receipts,
       notices.*,
       (SELECT count(*) FROM zombie_commissioner_notifications c WHERE c."leagueId" = w."leagueId"
          AND c.week = w.week AND c.type = 'weekly_resolution_summary') AS summaries
FROM weeks w
CROSS JOIN LATERAL (
  SELECT count(*) AS games, count(*) FILTER (WHERE m.status = 'final') AS finals,
         count(DISTINCT (m."homeRosterId", m."awayRosterId")) AS pairs,
         count(*) FILTER (WHERE m.status = 'final'
           AND m."lineupSnapshots"->'redraftScoring' @> '{"isComplete":true}'
           AND m."lineupSnapshots"#>'{redraftScoring,missingPlayerIds}' = '[]'::jsonb
           AND nullif(m."lineupSnapshots"#>>'{redraftScoring,finalizedAt}', '') IS NOT NULL
           AND m."lineupSnapshots"->'zombieItems' @> '{"policy":"beta_2025","home":{"frozen":true},"away":{"frozen":true}}'
         ) AS sealed_games,
         count(*) FILTER (WHERE EXISTS (
           SELECT FROM jsonb_array_elements(w.results) a
           WHERE a->>'homeUserId' = m."homeRosterId" AND a->>'awayUserId' = m."awayRosterId"
             AND a->'homeScore' = to_jsonb(m."homeScore") AND a->'awayScore' = to_jsonb(m."awayScore")
         )) AS matching_games
  FROM redraft_matchups m WHERE m."seasonId" = w.season_id AND m.week = w.week AND m."awayRosterId" IS NOT NULL
) games
CROSS JOIN LATERAL (
  SELECT count(*) AS entries, count(DISTINCT l."rosterId") AS recipients, sum(l.amount) AS points,
         count(*) FILTER (WHERE w.payouts->l."rosterId" = to_jsonb(l.amount)) AS matching_entries
  FROM zombie_weekly_winnings l WHERE l."zombieLeagueId" = w.id AND l.week = w.week
) ledger
CROSS JOIN LATERAL (
  SELECT count(*) AS items, count(DISTINCT i."awardKey") AS award_keys,
         count(*) FILTER (WHERE EXISTS (
           SELECT FROM jsonb_array_elements(w.awards) a
           WHERE i."awardKey" = concat('item2025:', w.id, ':', w.week, ':', a->>'reason', ':', a->>'rosterId')
             AND i."itemType" = a->>'itemType'
         )) AS matching_awards
  FROM zombie_team_items i WHERE i."zombieLeagueId" = w.id AND i."acquiredAtWeek" = w.week
) inventory
CROSS JOIN LATERAL (
  SELECT count(*) AS infection_events, count(DISTINCT e."victimUserId") AS victims
  FROM zombie_infection_events e WHERE e."zombieLeagueId" = w.id AND e.week = w.week
) infections
CROSS JOIN LATERAL (
  SELECT count(*) FILTER (WHERE a.type = 'weekly_recap') AS recaps,
         count(*) FILTER (WHERE a.type = 'weekly_update') AS updates,
         count(*) FILTER (WHERE a.type = 'weekly_update' AND a."isPosted") AS posted_updates
  FROM zombie_announcements a WHERE a."zombieLeagueId" = w.id AND a.week = w.week
) notices
ORDER BY w.league_no, w.week;
