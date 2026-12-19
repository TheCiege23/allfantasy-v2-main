import 'server-only'

import { isDeepStrictEqual } from 'node:util'
import { REFRESH_INTERVAL, scheduledChecks, type ScheduledCheck } from './forecastVerification'
import { readAccuracyInputs, type GradeCell, type TitleCoverage } from './accuracyInputs'
import { readTradeAccuracy } from './tradeAccuracy'
import { prisma } from '@/lib/prisma'

/** Private grading record. No user, roster or league identifiers are stored. */

const KEY = (season: number) => `forecast_accuracy:${season}`
/** A season's grades are read long after it ends. */
const KEEP_MS = 5 * 365 * 24 * 60 * 60 * 1000

/** One week and one ten-point band of stated chance (0 is 0 to 10%, 9 is 90 to 100%). */
export interface ForecastGradeCell {
  week: number
  band: number
  teams: number
  stated: number
  happened: number
  squaredError: number
  /** The same error if every team were given its league's average chance. */
  guessSquaredError: number
}

export interface ForecastSummary {
  version: 2
  season: number
  gradedAt: string
  /** Brier score: the average squared gap between the stated chance and what happened. 0 is perfect. */
  byWeek: Array<{ week: number; teams: number; brier: number; guessBrier: number }>
  /** When we said about this much, how often did it happen? Percentages. */
  byChance: Array<{ from: number; teams: number; stated: number; happened: number }>
}

const round = (value: number, places: number) => Number(value.toFixed(places))

function total(cells: ForecastGradeCell[], key: 'teams' | 'stated' | 'happened' | 'squaredError' | 'guessSquaredError') {
  return cells.reduce((sum, cell) => sum + cell[key], 0)
}

export function summarizeForecastGrades(season: number, cells: ForecastGradeCell[], now: Date): ForecastSummary {
  const group = (key: 'week' | 'band') =>
    [...new Set(cells.map((c) => c[key]))].sort((a, b) => a - b).map((value) => [value, cells.filter((c) => c[key] === value)] as const)
  return {
    version: 2,
    season,
    gradedAt: now.toISOString(),
    byWeek: group('week').map(([week, rows]) => {
      const teams = total(rows, 'teams')
      return {
        week,
        teams,
        brier: round(total(rows, 'squaredError') / teams, 4),
        guessBrier: round(total(rows, 'guessSquaredError') / teams, 4),
      }
    }),
    byChance: group('band').map(([band, rows]) => {
      const teams = total(rows, 'teams')
      return {
        from: band * 10,
        teams,
        stated: round((total(rows, 'stated') / teams) * 100, 1),
        happened: round((total(rows, 'happened') / teams) * 100, 1),
      }
    }),
  }
}

export interface ForecastAccuracyRecord extends ForecastSummary {
  refresh?: { source: 'scheduled' | 'manual'; previous: string | null; eligibleAfter: string }
  scheduledChecks?: ScheduledCheck[]
  titles?: TitleCoverage
  keeperReview?: ReturnType<typeof keeperReview>
  finished: number[]
  cohorts: ReturnType<typeof summarizeCohorts>
  coverage: Awaited<ReturnType<typeof readCoverage>>
  trades: Awaited<ReturnType<typeof readTradeAccuracy>>
}

export function summarizeCohorts(cells: GradeCell[]) {
  const groups = new Map<string, GradeCell[]>()
  for (const c of cells) {
    if (!Number.isInteger(c.teams) || c.teams <= 0 || c.band < 0 || c.band > 9 ||
        ![c.stated, c.happened, c.squaredError, c.guessSquaredError, c.absoluteError].every(v => Number.isFinite(v) && v >= 0) ||
        c.stated > c.teams || c.happened > c.teams) throw new Error('Invalid accuracy cell')
    const key = JSON.stringify([c.sport ?? 'NFL', c.metric, c.model, c.format])
    const group = groups.get(key) ?? []
    group.push(c)
    groups.set(key, group)
  }
  return [...groups.keys()].sort().map(key => {
    const group = groups.get(key)!
    const { metric, model, format } = group[0]!
    const n = total(group, 'teams')
    const { byWeek, byChance } = summarizeForecastGrades(0, group, new Date(0))
    return {
      sport: group[0]!.sport ?? 'NFL', metric, model, format, n,
      expectedPct: round(100 * total(group, 'stated') / n, 1),
      observedPct: round(100 * total(group, 'happened') / n, 1),
      brier: round(total(group, 'squaredError') / n, 4),
      baseline: round(total(group, 'guessSquaredError') / n, 4),
      mae: metric === 'matchup' ? round(group.reduce((sum, c) => sum + c.absoluteError, 0) / (2 * n), 2) : null,
      byWeek, byChance,
    }
  })
}

/** Score the same pairs twice. Halfway moves 80% to 65%, with no change to live odds. */
export function compareKeeperOdds(cells: GradeCell[]) {
  if (!cells.length) return null
  const n = total(cells, 'teams')
  const expected = total(cells, 'stated') / n
  const actual = total(cells, 'happened') / n
  const halfError = cells.reduce((sum,c) => sum + (c.halfSquaredError ?? NaN), 0)
  return {
    n, expected: round(100*expected,2), actual: round(100*actual,2),
    gap: round(100*(expected-actual),2),
    brier: round(total(cells, 'squaredError') / n,4),
    halfway: Number.isFinite(halfError) && halfError >= 0 && halfError <= n ? round(halfError/n,4) : null,
  }
}

/** Fixed before Week 16 starts. Keep earlier games and future model changes out. */
export function keeperReview(season: number, cells: GradeCell[], finished: number[]) {
  if (season !== 2026) return null
  const weeks = [16, 17, 18]
  const settled = weeks.filter(w => finished.includes(w))
  const keepers = cells.filter(c => c.sport === 'NFL' && c.metric === 'matchup' &&
    c.format === 'keeper' && c.model === 'history_normal_v2' && finished.includes(c.week))
  const sample = keepers.filter(c => c.prospective && settled.includes(c.week))
  const history = keepers.filter(c => c.week >= 1 && c.week <= 14)
  const result = summarizeCohorts(sample)[0] ?? null
  const included = [...history,...sample]
  return { weeks, settled, result,
    historical: compareKeeperOdds(history), reserved: compareKeeperOdds(sample),
    weekly: [...new Set(included.map(c => c.week))].sort((a,b) => a-b)
      .map(week => ({ week, score: compareKeeperOdds(included.filter(c => c.week === week))! })),
  }
}

/** Inventory counts are raw stored rows. Matchups store both sides. */
export async function readCoverage(season: number) {
  return prisma.$queryRaw<Array<{ sport: string; source: string; rows: number }>>`
    WITH links AS (
      SELECT "platformLeagueId" AS pid,
        CASE WHEN count(distinct sport)=1 THEN min(sport::text) ELSE 'unresolved' END AS sport
      FROM leagues WHERE season=${season} GROUP BY 1
    ), scopes AS (
      SELECT CASE WHEN lower(platform) IN ('manual','native','af','allfantasy') THEN 'native:'||id
        ELSE lower(platform)||':'||"platformLeagueId" END AS scope,
        CASE WHEN count(distinct sport)=1 THEN min(sport::text) ELSE 'unresolved' END AS sport
      FROM leagues WHERE season=${season} GROUP BY 1
    )
    SELECT coalesce(l.sport,'unresolved') AS sport,'matchup sides' AS source,count(*)::int AS rows
    FROM matchup_odds_snapshots m LEFT JOIN links l ON m.league_id=l.pid
    WHERE m.season=${season} GROUP BY 1
    UNION ALL
    SELECT coalesce(l.sport,'unresolved'),'title chances',count(*)::int
    FROM league_odds_snapshots s LEFT JOIN scopes l ON s.league_id=l.scope
    WHERE s.season=${season} GROUP BY 1
    UNION ALL
    SELECT upper(coalesce("sportType",'unresolved')),'playoff fields',count(*)::int
    FROM season_forecast_snapshots WHERE season=${season} GROUP BY 1
    UNION ALL
    SELECT coalesce(l.sport::text,'unresolved'),'trade receipts',count(*)::int
    FROM trade_decision_snapshots s LEFT JOIN leagues l ON l.id=s."leagueId"
    WHERE s."capturedAt">=${new Date(Date.UTC(season,7,1))}
      AND s."capturedAt"<${new Date(Date.UTC(season+1,1,15))} AND s."evaluationReceipt" IS NOT NULL GROUP BY 1
    ORDER BY 1,2`
}

/** Read-only replay for the scheduled writer and the private report. */
export async function previewForecastAccuracy(season: number, now = new Date()): Promise<ForecastAccuracyRecord | null> {
  const { cells, finished, titles } = await readAccuracyInputs(season, now)
  if (!cells.length) return null
  const trades = await readTradeAccuracy(season, finished, now)
  return {
    ...summarizeForecastGrades(season, cells.filter(c => c.metric === 'playoff'), now),
    finished, titles, keeperReview: keeperReview(season, cells, finished), cohorts: summarizeCohorts(cells), trades, coverage: await readCoverage(season),
  }
}

/** Grades a season at most once a week. Returns null when nothing new was graded. */
export async function gradeSeasonForecasts(season: number, now = new Date(), source: 'scheduled' | 'manual' = 'manual'): Promise<ForecastAccuracyRecord | null> {
  const cacheKey = KEY(season)
  const stored = await prisma.sportsDataCache.findUnique({ where: { cacheKey }, select: { data: true } })
  const prior = stored?.data as { gradedAt?: string; version?: number; finished?: number[] } | null
  const age = now.getTime() - Date.parse(prior?.gradedAt ?? '')
  if (prior?.version === 2 && age < REFRESH_INTERVAL) return null

  const record = await previewForecastAccuracy(season, now)
  if (!record) return null
  // A failed NFL schedule read can return an empty set even when other sports have results.
  if (prior?.version === 2 && prior.finished?.some(w => !record.finished.includes(w))) {
    throw new Error('Refusing to replace a report with missing finished NFL weeks')
  }
  record.refresh = {
    source, previous: prior?.gradedAt && Number.isFinite(age) ? prior.gradedAt : null,
    eligibleAfter: new Date(now.getTime() + REFRESH_INTERVAL).toISOString(),
  }
  record.scheduledChecks = scheduledChecks(stored?.data as unknown as ForecastAccuracyRecord | null, record)
  const data = record as unknown as object
  const expiresAt = new Date(now.getTime() + KEEP_MS)
  // Keep the long replay outside the transaction. Refuse to replace another
  // writer's result and roll back if the aggregate fails its readback.
  await prisma.$transaction(async tx => {
    const select = { where: { cacheKey }, select: { data: true } }
    const latest = await tx.sportsDataCache.findUnique(select)
    if (!isDeepStrictEqual(latest?.data, stored?.data)) throw new Error('Forecast changed during grading')
    await tx.sportsDataCache.upsert({
      where: { cacheKey },
      update: { data, expiresAt },
      create: { cacheKey, data, expiresAt },
    })
    const saved = await tx.sportsDataCache.findUnique(select)
    if (!isDeepStrictEqual(saved?.data, JSON.parse(JSON.stringify(data)))) {
      throw new Error('Forecast readback mismatch')
    }
  }, { isolationLevel: 'Serializable' })
  return record
}
