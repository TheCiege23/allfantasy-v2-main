import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { finishedWeekKey, loadFinishedNflWeeks } from '@/lib/core-app/finishedNflWeeks'
import { scoringPeriods } from './scoringPeriods'
import type { ForecastGradeCell } from './forecastAccuracy'

export type GradeCell = ForecastGradeCell & {
  metric: 'playoff' | 'matchup' | 'title'
  sport?: string
  prospective?: boolean
  halfSquaredError?: number
  model: string
  format: string
  absoluteError: number
}

export type TitleCoverage = {
  fields: number
  awaitingChampion: number
  unmatchedChampion: number
  awaitingPeriod: number
  graded: number
}

const aggregate = (weekly = false) => Prisma.sql`
    SELECT metric, model, format, week, LEAST(9, floor(stated*10))::int AS band,
      COUNT(*)::int AS teams, SUM(stated)::float8 AS stated, SUM(made)::float8 AS happened,
      SUM(power(stated-made,2))::float8 AS "squaredError",
      SUM(power(guess-made,2))::float8 AS "guessSquaredError",
      SUM(abs_error)::float8 AS "absoluteError"
      ${weekly ? Prisma.sql`, sport, prospective,
        SUM(power((stated+0.5)/2-made,2))::float8 AS "halfSquaredError"` : Prisma.empty}
    FROM graded GROUP BY 1,2,3,4,5 ${weekly ? Prisma.sql`, sport, prospective` : Prisma.empty}`

/** NFL period numbers here refer to the regular schedule. Never apply that calendar to other sports. */
export async function readAccuracyInputs(season: number, now = new Date()) {
  const weeks = Array.from({ length: 18 }, (_, i) => ({ season, week: i + 1 }))
  const done = await loadFinishedNflWeeks(weeks)
  const finished = weeks.filter(w => done.has(finishedWeekKey(season, w.week))).map(w => w.week)
  // One unambiguous platform identity per snapshot. Only points leagues with
  // an explicit period clock can be compared with the stored points model.
  const hosts = await prisma.$queryRaw<Array<{ pid: string; sport: string; periods: unknown }>>`
    SELECT DISTINCT ON (l."platformLeagueId") l."platformLeagueId" AS pid,l.sport::text AS sport,
      CASE WHEN l.settings#>>'{fantrax_settings,scoringSystem,type}' IN
          ('HEAD_TO_HEAD_POINTS_BASED','HEAD_TO_HEAD_POINTS','H2H_POINTS')
        THEN coalesce(l.settings#>'{fantrax_settings,scoringPeriods}',l.settings->'fantrax_scoring_periods') END AS periods
    FROM leagues l WHERE l.season=${season} AND l.platform='fantrax'
      AND l.sport IN ('NBA','NHL','NCAAF','NCAAB','MLB','SOCCER')
      AND NOT EXISTS (SELECT 1 FROM leagues x WHERE x.season=l.season
        AND x."platformLeagueId"=l."platformLeagueId" AND (x.platform<>l.platform OR x.sport<>l.sport))
      AND EXISTS (SELECT 1 FROM matchup_odds_snapshots s WHERE s.season=l.season AND s.league_id=l."platformLeagueId")
    ORDER BY l."platformLeagueId",l."lastSyncedAt" DESC NULLS LAST,l.id`
  const windows = hosts.flatMap(h => scoringPeriods(h.periods)
    .filter(p => p.end < now.toISOString())
    .map(p => ({ ...p, pid: h.pid, sport: h.sport })))
  if (!finished.length && !windows.length) return { finished, cells: [] as GradeCell[], titles: undefined }

  const base = Prisma.sql`
    WITH calendar AS (
      SELECT week, min("startTime") AS kickoff
      FROM "SportsGame" WHERE sport='NFL' AND season=${season} AND "seasonType"='regular'
        AND week BETWEEN 1 AND 18 AND "startTime" IS NOT NULL
      GROUP BY week
    ), candidates AS (
      SELECT l.id,l."platformLeagueId",l."playoffTeams",l.platform,l."playoffStartWeek",l."leagueSize",l."lastSyncedAt",l."medianGame",
        l.settings->>'standings_divisions' AS divisions,l.settings->>'league_average_match' AS league_average, CASE
          WHEN l."leagueType" IS NULL AND l."leagueVariant" IS NULL AND NOT l."isDynasty" THEN 'unknown'
          WHEN lower(coalesce(l."leagueType",'')) NOT IN ('','standard','redraft','dynasty','keeper') THEN 'specialty'
          WHEN lower(coalesce(l."leagueVariant",'')) NOT IN ('','standard','redraft','dynasty','keeper')
            THEN 'specialty'
          WHEN lower(l."leagueVariant")='dynasty' OR l."isDynasty" OR lower(coalesce(l."leagueType",''))='dynasty' THEN 'dynasty'
          WHEN lower(coalesce(l."leagueType",''))='keeper' OR lower(l."leagueVariant")='keeper' THEN 'keeper'
          ELSE 'redraft' END AS format
      FROM leagues l WHERE l.season=${season} AND l.sport='NFL'
        AND NOT EXISTS (SELECT 1 FROM leagues other WHERE other.season=l.season
          AND other."platformLeagueId"=l."platformLeagueId" AND other.sport<>l.sport)
    ), league AS (
      SELECT DISTINCT ON ("platformLeagueId") id, "platformLeagueId" AS pid, format, platform,
        "playoffTeams" AS spots, "playoffStartWeek" AS start_week, "leagueSize" AS size,
        coalesce(divisions, '0') IN ('0','1','') AS supported,
        coalesce(league_average,'0') IN ('1','true') OR "medianGame" AS median
      FROM candidates
      WHERE "platformLeagueId" NOT IN (SELECT "platformLeagueId" FROM candidates
        GROUP BY 1 HAVING count(distinct platform)>1 OR count(distinct format)>1)
      ORDER BY "platformLeagueId","lastSyncedAt" DESC NULLS LAST,id
    )`

  // Fully settled, unambiguous regular-season fields only. An edge tie, missing
  // roster or a snapshot taken after the next week's kickoff invalidates the field.
  const playoffs = Prisma.sql`
    ${base}, standings AS MATERIALIZED (
      SELECT l.*,t."externalId" AS team,
        t.wins+t.losses+t.ties AS played,
        rank() OVER (PARTITION BY l.id ORDER BY t.wins+t.ties*0.5 DESC,t."pointsFor" DESC) AS seed
      FROM league l JOIN league_teams t ON t."leagueId"=l.id
      WHERE l.start_week-1=ANY(${finished}::int[]) AND l.spots>0 AND l.spots<l.size
        AND l.supported AND l.format<>'specialty'
    ), complete AS (
      SELECT id FROM standings GROUP BY id
      HAVING count(*)=max(size) AND count(distinct team)=max(size)
        AND bool_and(played=(start_week-1)*CASE WHEN median THEN 2 ELSE 1 END)
        AND count(*) FILTER(WHERE seed<=spots)=max(spots)
    ), forecasts AS MATERIALIZED (
      SELECT s."leagueId" AS pid,s.week,s.id,
        x->>'teamId' AS team, coalesce(x->>'forecastVersion','unversioned') AS model,
        CASE WHEN jsonb_typeof(x->'playoffProbability')='number'
          THEN (x->>'playoffProbability')::numeric/100 END AS chance
      FROM season_forecast_snapshots s
      JOIN calendar c ON c.week=s.week+1
      JOIN calendar w ON w.week=s.week
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s."teamForecasts")='array'
        THEN s."teamForecasts" ELSE '[]'::jsonb END) x
      WHERE s.season=${season} AND upper(s."sportType")='NFL'
        AND s."generatedAt"<c.kickoff AND s."generatedAt">=w.kickoff-interval '7 days'
    ), field AS MATERIALIZED (
      SELECT x.* FROM standings x JOIN complete ok ON x.id=ok.id
    ), paired AS MATERIALIZED (
      SELECT f.id,f.team,f.model,x.format,f.week,f.chance::float8 AS stated,x.size,
        (x.seed<=x.spots)::int AS made,x.spots::float8/x.size AS guess
      FROM forecasts f JOIN field x ON x.pid=f.pid AND x.team=f.team
      WHERE f.chance BETWEEN 0 AND 1 AND f.week<x.start_week-1
    ), eligible AS (
      SELECT id FROM paired GROUP BY id
      HAVING count(*)=max(size) AND count(distinct team)=max(size) AND count(distinct model)=1
    ), graded AS (
      SELECT 'playoff' AS metric,model,format,week,stated,made,guess,0 AS abs_error
      FROM paired JOIN eligible USING(id)
    )
    ${aggregate()}`

  // The writer stores both directions. Count one decision and both projection
  // errors. Reciprocal scores and probabilities must agree. Reject multi-game
  // weeks because the forecast does not identify a particular game in them.
  const matchups = Prisma.sql`
    ${base}, periods AS (
      SELECT l.pid,c.week,'NFL' AS sport,l.format,c.kickoff,NULL::timestamp AS ended
      FROM league l CROSS JOIN calendar c WHERE c.week=ANY(${finished}::int[])
      UNION ALL
      SELECT pid,week,sport,'fantrax points',"start" AT TIME ZONE 'UTC',"end" AT TIME ZONE 'UTC'
      FROM jsonb_to_recordset(${JSON.stringify(windows)}::jsonb)
        AS w(pid text,week integer,sport text,"start" timestamptz,"end" timestamptz)
    ), paired AS (
      SELECT m.league_id,m.week,m.model,l.format,l.sport,
        (l.sport='NFL' AND m.season=2026 AND m.week BETWEEN 16 AND 18
          AND least(m.captured_at,n.captured_at)>=timestamp '2026-12-19 00:00:00') AS prospective,
        m.win_probability AS p,a."pointsFor" AS left_score,b."pointsFor" AS right_score,
        abs(a."pointsFor"-m.projected_points)+abs(b."pointsFor"-m.opponent_projected_points) AS err
      FROM matchup_odds_snapshots m
      JOIN periods l ON l.pid=m.league_id AND l.week=m.week
      JOIN matchup_odds_snapshots n ON n.league_id=m.league_id AND n.season=m.season AND n.week=m.week
        AND n.roster_id=m.opponent_roster_id AND n.opponent_roster_id=m.roster_id AND n.model=m.model
      JOIN "WeeklyMatchup" a ON a."leagueId"=m.league_id AND a."seasonYear"=m.season
        AND a.week=m.week AND a."rosterId"=m.roster_id AND a.game=1
      JOIN "WeeklyMatchup" b ON b."leagueId"=m.league_id AND b."seasonYear"=m.season
        AND b.week=m.week AND b."rosterId"=n.roster_id AND b.game=1 AND a."matchupId"=b."matchupId"
      WHERE m.season=${season}
        AND m.roster_id<n.roster_id AND m.captured_at<l.kickoff AND n.captured_at<l.kickoff
        AND (l.ended IS NULL OR least(a."updatedAt",b."updatedAt")>l.ended)
        AND m.win_probability BETWEEN 0 AND 1 AND n.win_probability BETWEEN 0 AND 1
        AND abs(m.win_probability+n.win_probability-1)<0.000001
        AND m.projected_points=n.opponent_projected_points AND n.projected_points=m.opponent_projected_points
        AND m.projected_points BETWEEN 0 AND 100000 AND n.projected_points BETWEEN 0 AND 100000
        AND a."pointsFor"=b."pointsAgainst" AND b."pointsFor"=a."pointsAgainst"
        AND a."pointsFor" BETWEEN -100000 AND 100000 AND b."pointsFor" BETWEEN -100000 AND 100000
        AND a."pointsFor"<>b."pointsFor"
        AND NOT EXISTS (SELECT 1 FROM "WeeklyMatchup" z WHERE z."leagueId"=m.league_id
          AND z."seasonYear"=m.season AND z.week=m.week AND z.game>1)
    ), graded AS (
      SELECT 'matchup' AS metric,model,format,sport,prospective,week,greatest(p,1-p) AS stated,
        ((p>=0.5)=(left_score>right_score))::int AS made,0.5 AS guess,err AS abs_error FROM paired
    )
    ${aggregate(true)}`

  // One complete pre-playoff field per league. No champion means no outcome.
  const titles = Prisma.sql`
    ${base}, predictions AS (
      SELECT l.id,l.format,s.week,l.size,t.id AS team_id,result."championTeamId" AS winner,
        s.title_pct/100.0 AS chance,s.computed_at,l.start_week=ANY(${finished}::int[]) AS settled
      FROM league l JOIN calendar cutoff ON cutoff.week=l.start_week
      LEFT JOIN league_seasons result ON result."leagueId"=l.id AND result.season=${season}
      JOIN league_odds_snapshots s ON s.league_id=CASE WHEN lower(l.platform) IN ('manual','native','af','allfantasy')
        THEN 'native:'||l.id ELSE lower(l.platform)||':'||l.pid END AND s.season=result.season
      JOIN league_teams t ON t."leagueId"=l.id AND t."externalId"=s.team_external_id
      WHERE cutoff.kickoff<=${now} AND s.computed_at<cutoff.kickoff
        AND s.week BETWEEN 1 AND l.start_week-1 AND s.title_pct BETWEEN 0 AND 100
        AND l.size>1
    ), last_full AS (
      -- Pick the last intact simulation before consulting the winner. Never
      -- combine leftover rows from different runs of the same league-week.
      SELECT DISTINCT ON(id) id,week,computed_at,
        CASE WHEN count(winner)=0 THEN 'awaitingChampion'
          WHEN count(*) FILTER(WHERE team_id=winner)<>1 THEN 'unmatchedChampion'
          WHEN NOT bool_and(settled) THEN 'awaitingPeriod'
          ELSE 'graded' END AS state
      FROM predictions GROUP BY id,week,computed_at
      HAVING count(*)=max(size) AND count(distinct team_id)=max(size) AND abs(sum(chance)-1)<0.01
      ORDER BY id,week DESC,computed_at DESC
    ), graded AS (
      SELECT 'title' AS metric,'outlook-unversioned' AS model,format,week,chance AS stated,
        (team_id=winner)::int AS made,1.0/size AS guess,0 AS abs_error
      FROM predictions JOIN last_full USING(id,week,computed_at) WHERE state='graded'
    ), scores AS (${aggregate()})
    SELECT count(*)::int AS fields,
      count(*) FILTER(WHERE state='awaitingChampion')::int AS "awaitingChampion",
      count(*) FILTER(WHERE state='unmatchedChampion')::int AS "unmatchedChampion",
      count(*) FILTER(WHERE state='awaitingPeriod')::int AS "awaitingPeriod",
      count(*) FILTER(WHERE state='graded')::int AS graded,
      coalesce((SELECT jsonb_agg(scores) FROM scores),'[]'::jsonb) AS cells
    FROM last_full`

  const study = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SET LOCAL statement_timeout = '10s'`
    // PostgreSQL estimates a single row after expanding the JSON arrays. Avoid
    // repeatedly scanning the whole field for each of the tens of thousands of
    // forecasts. These settings expire with this read transaction.
    await tx.$executeRaw`SET LOCAL jit = off`
    await tx.$executeRaw`SET LOCAL enable_nestloop = off`
    const playoff = finished.length ? await tx.$queryRaw<GradeCell[]>(playoffs) : []
    await tx.$executeRaw`SET LOCAL enable_nestloop = on`
    const weekly = await tx.$queryRaw<GradeCell[]>(matchups)
    const [summary] = await tx.$queryRaw<(TitleCoverage & { cells: GradeCell[] })[]>(titles)
    if (!summary) throw new Error('Missing title coverage')
    const { cells, ...coverage } = summary
    if (cells.reduce((n,c) => n+c.happened,0) !== coverage.graded) throw new Error('Unbalanced title outcomes')
    return { cells: [...playoff, ...weekly, ...cells], titles: coverage }
  }, { timeout: 32000, isolationLevel: 'RepeatableRead' })
  return { finished, ...study }
}
