-- A separate board of observed picks. Never import this as a multi-platform vendor feed.
-- Edit the context together, keeping roster size, scoring, season and draft kind explicit.
-- lastUpdatedAt is the snapshot build time, not the date of each draft.
SELECT "playerName" AS player, "playerKey" AS player_key, "sampleSize" AS drafts,
       round("averageOverallPick"::numeric, 2) AS adp, "lastUpdatedAt" AS snapshot_utc,
       sport, season, "leagueType", "draftType", "draftMode", "scoringFormat", "rosterFormat", "teamCount"
FROM allfantasy_adp_snapshots
WHERE sport = 'NFL' AND season = '2026'
  AND "leagueType" = 'dynasty_idp' AND "draftType" = 'imported' AND "draftMode" = 'real'
  AND "scoringFormat" = 'ppr superflex tep' AND "rosterFormat" = 'superflex' AND "teamCount" = 12
  AND "lastUpdatedAt" > now() - interval '7 days'
  AND "sampleSize" >= 5 AND "averageOverallPick" > 0
ORDER BY "averageOverallPick", "playerKey";
