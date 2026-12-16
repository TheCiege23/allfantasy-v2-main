WITH
-- Read only. All counts cover the stored history. No manager or player IDs are returned.
formats AS (
  SELECT id FROM leagues
  WHERE lower("leagueType"::text) = 'pirate' OR lower("leagueVariant"::text) = 'pirate'
),
receipts AS (
  SELECT "leagueId", "seasonId", metadata->>'pirateClaimId' AS claim_id,
         count(*) FILTER (WHERE type = 'pirate_claim') AS wins,
         count(*) FILTER (WHERE type = 'pirate_loss') AS losses,
         count(*) FILTER (WHERE type = 'pirate_reversal') AS reversals
  FROM redraft_league_transactions
  WHERE type IN ('pirate_claim', 'pirate_loss', 'pirate_reversal')
  GROUP BY 1, 2, 3
),
claims AS (
  SELECT c.*, m.type AS game_type, m.status AS game_status,
         c.status IN ('pending', 'countered', 'processing', 'queued') AS reserved,
         EXISTS (
           SELECT FROM pirate_protection_sets p
           WHERE p."seasonId" = c."seasonId" AND p.week = c.week AND p.status = 'active'
             AND ((p."rosterId" = c."loserRosterId" AND to_jsonb(p."playerIds") ? c."playerId")
               OR (p."rosterId" = c."winnerRosterId" AND c."counterPlayerId" IS NOT NULL
                 AND to_jsonb(p."playerIds") ? c."counterPlayerId"
                 AND (c.status = 'countered' OR c."settledReturnPlayerId" = c."counterPlayerId")))
         ) AS protected_conflict,
         r.wins, r.losses, r.reversals
  FROM pirate_claims c
  LEFT JOIN redraft_matchups m ON m.id = c."matchupId"
  LEFT JOIN receipts r ON r.claim_id = c.id AND r."leagueId" = c."leagueId" AND r."seasonId" = c."seasonId"
),
duplicates AS (
  SELECT "seasonId", "matchupId", "playoffMatchupId"
  FROM claims WHERE status NOT IN ('score_corrected', 'reversed', 'void', 'passed')
  GROUP BY 1, 2, 3 HAVING count(*) > 1
)
SELECT now() AS checked_at,
       (SELECT count(*) FROM formats) AS pirate_leagues,
       (SELECT count(*) FROM pirate_protection_sets) AS protection_sets,
       count(*) AS claims,
       count(*) FILTER (WHERE status = 'awaiting_selection' AND "selectionDeadlineAt" <= now()) AS expired_selections,
       count(*) FILTER (WHERE status IN ('pending', 'countered') AND "deadlineAt" <= now()) AS overdue_responses,
       count(*) FILTER (WHERE status = 'queued') AS queued,
       count(*) FILTER (WHERE status = 'queued' AND "deadlineAt" <= now()) AS overdue_queue,
       count(*) FILTER (WHERE reserved AND "deadlineAt" IS NULL) AS missing_deadlines,
       count(*) FILTER (WHERE status IN ('processing', 'reversing')) AS in_progress,
       count(*) FILTER (WHERE reserved AND protected_conflict) AS protected_conflicts,
       count(*) FILTER (WHERE reserved AND "matchupId" IS NOT NULL AND game_status IS DISTINCT FROM 'final') AS regular_game_unfinalized,
       count(*) FILTER (WHERE game_type = 'pre_league') AS pre_league_claims,
       (SELECT count(*) FROM duplicates) AS overlapping_claims,
       count(*) FILTER (WHERE status = 'transferred') AS transferred,
       count(*) FILTER (WHERE status IN ('transferred', 'reversed') AND
         ("transferredAt" IS NULL OR wins IS DISTINCT FROM 1 OR losses IS DISTINCT FROM 1
          OR (status = 'reversed' AND reversals IS DISTINCT FROM 2))) AS incomplete_or_duplicate_receipts,
       count(*) FILTER (WHERE status = 'transferred' AND "overflowGraceUntil" <= now()) AS elapsed_grace_windows
FROM claims;
