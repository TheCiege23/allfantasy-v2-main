-- Latest 24 hours, UTC. Aggregate only. An empty sample cannot establish live acceptance.
WITH samples AS (
  SELECT status, "completedAt", "canonicalSummary"->'dataSnapshot' AS snap
  FROM import_run_attempts
  WHERE "startedAt" >= (now() AT TIME ZONE 'UTC') - interval '24 hours'
), checked AS (
  SELECT status, "completedAt", snap,
    CASE WHEN jsonb_typeof(snap->'rosters') = 'array' THEN jsonb_array_length(snap->'rosters') END AS rosters,
    CASE WHEN jsonb_typeof(snap->'players') = 'array' THEN snap->'players' ELSE '[]'::jsonb END AS players
  FROM samples
)
SELECT count(*) AS attempts,
  count(*) FILTER (WHERE status = 'completed') AS completed,
  max("completedAt") FILTER (WHERE status = 'completed') AS latest_completed_utc,
  count(*) FILTER (WHERE status = 'completed' AND snap->>'version' = '1'
    AND snap->>'use' = 'league_only' AND snap->'aggregateConsent' = 'false'::jsonb
    AND snap->>'rulesVersion' ~ '^[a-f0-9]{64}$'
    AND nullif(snap->'rules'->>'sport', '') IS NOT NULL
    AND snap->'rules'->>'season' ~ '^[0-9]{4}$'
    AND rosters > 0 AND rosters::text = snap->'rules'->>'teams'
    AND jsonb_array_length(players) > 0
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(players) p
      WHERE nullif(p->>'id', '') IS NULL OR
        (p->>'canonicalId' IS NOT NULL AND p->>'confidence' IS DISTINCT FROM 'direct')
    )
  ) AS populated_snapshots_passing_structure_checks
FROM checked;

-- Compare scoring jobs on the old and new worker revisions separately.
-- NULL evidence fields indicate that a worker did not report the counter.
SELECT metadata->>'releaseSha' AS revision, status, count(*) AS cycles,
  max(started_at) AS last_started_utc,
  round((percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) / 1000)::numeric, 1) AS p95_seconds,
  sum((metadata->>'survivorReady')::int) AS ready_observations,
  sum((metadata->>'survivorPending')::int) AS pending_observations,
  sum((metadata->>'survivorSkipped')::int) AS skipped_observations,
  sum((metadata->>'survivorFailed')::int) AS failed_observations,
  max((metadata#>>'{redraft,collegeEvidence,offWeek}')::int) AS max_off_week,
  max((metadata#>>'{redraft,collegeEvidence,noAppearance}')::int) AS max_no_appearance,
  max((metadata#>>'{redraft,collegeEvidence,held}')::int) AS max_held
FROM sync_job_runs
WHERE job_name = 'cron-redraft-score-sync' AND trigger = 'cron'
  AND started_at >= (now() AT TIME ZONE 'UTC') - interval '24 hours'
GROUP BY 1, 2
ORDER BY last_started_utc DESC;
