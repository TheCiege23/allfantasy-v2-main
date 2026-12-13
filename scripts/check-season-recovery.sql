-- Read-only worker recovery evidence. Compare release_sha to the actual healthy
-- worker revision before accepting any rows. Invoke after two scoring ticks
-- and the next hourly roll. Never skip over a failure or a missing job.
WITH expected(job_name, needed, freshness) AS (
  VALUES ('cron-redraft-score-sync', 2, interval '15 minutes'),
         ('cron-survivor-guillotine-provider-nfl', 2, interval '15 minutes'),
         ('cron-survivor-guillotine-provider-nba', 2, interval '15 minutes'),
         ('cron-season-week-roll', 1, interval '80 minutes')
), runs AS (
  SELECT e.job_name, e.needed, e.freshness, j.started_at, j.status, j.rows_read, j.rows_written,
         j.metadata->>'releaseSha' AS release_sha, j.metadata,
         row_number() OVER (PARTITION BY e.job_name ORDER BY j.started_at DESC, j.id DESC) AS recency
  FROM expected e LEFT JOIN sync_job_runs j ON j.job_name=e.job_name
    AND j.trigger='cron' AND j.started_at >= (now() AT TIME ZONE 'UTC') - interval '3 hours'
    AND j.status <> 'running'
), recent AS (
  SELECT * FROM runs WHERE recency <= needed
)
SELECT job_name, max(started_at) AS last_start_utc, count(started_at) AS runs,
  CASE WHEN count(started_at) < needed THEN 'missing'
       WHEN bool_or(status IN ('failed','partial')) THEN 'investigate'
       WHEN count(release_sha) < needed THEN 'unversioned'
       WHEN count(DISTINCT release_sha) <> 1 THEN 'mixed releases'
       WHEN max(started_at) < (now() AT TIME ZONE 'UTC') - freshness THEN 'stale'
       WHEN needed = 2 AND max(started_at)-min(started_at) NOT BETWEEN interval '2 minutes' AND interval '8 minutes'
         THEN 'check cadence'
       WHEN bool_or(status <> 'success') THEN 'waiting or idle'
       WHEN job_name LIKE 'cron-survivor-guillotine-provider-%' AND min(rows_read) = 0 AND max(rows_written) = 0
         THEN 'verify feed activity'
       WHEN job_name='cron-redraft-score-sync' AND bool_or(
         coalesce(metadata->>'zombieResolutionFailed','unknown') <> '0'
         OR coalesce(metadata->>'survivorFailed','unknown') <> '0') THEN 'check settlement errors'
       ELSE 'check revision and outcomes' END AS next_check,
  jsonb_agg(jsonb_build_object(
    'release_sha',release_sha,'status',status,'read',rows_read,'written',rows_written,
    'weeks',metadata->'weeks','waiting',metadata->'waiting','zombieFailed',metadata->'zombieResolutionFailed',
    'survivorFailed',metadata->'survivorFailed','survivorSynced',metadata->'survivorSynced',
    'seasonActions',metadata->'seasonActions'
  ) ORDER BY recency) FILTER (WHERE started_at IS NOT NULL) AS evidence
FROM recent GROUP BY job_name, needed, freshness ORDER BY job_name;

-- Compare the affected season and week with the original unresolved count.
SELECT z.season, r.week, r.status, count(*) AS resolutions, max(r."resolvedAt") AS last_resolution
FROM zombie_weekly_resolutions r JOIN zombie_leagues z ON z.id=r."zombieLeagueId"
WHERE z.sport='NFL' AND z.season=2026 AND r.week=12
GROUP BY z.season,r.week,r.status;

-- A live week can have unfinalized lines. Check corrections separately.
SELECT week, count(*) AS players, count(*) FILTER (WHERE "isFinalized") AS finalized,
       max("updatedAt") AS last_change
FROM player_weekly_scores WHERE sport='NFL' AND season=2026 AND week BETWEEN 12 AND 14
GROUP BY week ORDER BY week;
