import { prisma } from '@/lib/prisma'

export type DataWindow = { sport: string; season: number; week: number; asOf: Date }
type Observed = { source: string; fetchedAt: Date; updatedAt: Date; expiresAt: Date }
type Weekly = Omit<Observed, 'expiresAt'> & { expiresAt?: Date } & { playerId: string; week: number; stats: unknown }
type Lookup<T> = (window: DataWindow, ids: string[]) => Promise<T[]>

/** Each feed can be replaced independently. The IDs passed to a feed belong to its own namespace. */
export interface DataFeeds {
  players: Lookup<Observed & { externalId: string; name: string; team: string | null; position: string | null; status?: string | null }>
  games: Lookup<Observed & { externalId: string; startTime: Date | null; homeTeam: string; awayTeam: string }>
  lines: Lookup<Weekly>
  projections: Lookup<Weekly>
  injuries: Lookup<Observed & { playerId: string | null; status: string | null; date: Date | null }>
  depthCharts: Lookup<Observed & { team: string; position: string; players: unknown }>
  news: Lookup<{ playerId: string | null; source: string; publishedAt: Date; createdAt: Date; headline: string }>
}

const observed = { source: true, fetchedAt: true, updatedAt: true, expiresAt: true }
const weekly = { ...observed, playerId: true, week: true, stats: true }

/** Current tables overwrite old versions. Missing old evidence stays missing even if the game predates asOf. */
export function storedFeeds(source: string): DataFeeds {
  if (!source.trim()) throw new Error('Missing source')
  const scope = ({ sport, asOf }: DataWindow) => ({
    source, sport, fetchedAt: { lte: asOf }, createdAt: { lte: asOf }, updatedAt: { lte: asOf },
  })
  return {
    async players(w, ids) {
      // Sleeper's bare provider ID lives in sleeperId. Its externalId is prefixed.
      const rows = await prisma.sportsPlayer.findMany({
        where: {
          sport: w.sport, source: source,
          createdAt: { lte: w.asOf }, fetchedAt: { lte: w.asOf }, updatedAt: { lte: w.asOf }, expiresAt: { gt: w.asOf },
          ...(source === 'sleeper' ? { sleeperId: { in: ids } } : { externalId: { in: ids } }),
        },
        select: { ...observed, externalId: true, sleeperId: true, name: true, team: true, position: true, status: true },
      })
      return rows.map(({ sleeperId, ...row }) => ({
        ...row, externalId: source === 'sleeper' ? sleeperId! : row.externalId,
      }))
    },
    games: (w, ids) => prisma.sportsGame.findMany({
      where: { ...scope(w), externalId: { in: ids }, season: w.season, week: w.week },
      select: { ...observed, externalId: true, startTime: true, homeTeam: true, awayTeam: true },
    }),
    lines: (w, ids) => prisma.fantasyStatLine.findMany({
      where: { ...scope(w), playerId: { in: ids }, season: String(w.season), week: { gt: 0, lt: w.week } },
      select: weekly, orderBy: [{ week: 'asc' }, { playerId: 'asc' }],
    }),
    projections: (w, ids) => prisma.fantasyProjection.findMany({
      where: { ...scope(w), playerId: { in: ids }, season: String(w.season), week: w.week,
        scoringPresetId: 'ppr', expiresAt: { gt: w.asOf } },
      select: weekly, orderBy: { playerId: 'asc' },
    }),
    injuries: (w, ids) => prisma.sportsInjury.findMany({
      where: { ...scope(w), playerId: { in: ids }, expiresAt: { gt: w.asOf },
        OR: [{ date: null }, { date: { lte: w.asOf } }] },
      select: { ...observed, playerId: true, date: true, status: true },
    }),
    depthCharts: (w, teams) => prisma.depthChart.findMany({
      where: { ...scope(w), team: { in: teams }, season: String(w.season), expiresAt: { gt: w.asOf } },
      select: { ...observed, team: true, position: true, players: true },
    }),
    news: (w, ids) => prisma.playerNewsRecord.findMany({
      where: { source, sport: w.sport, playerId: { in: ids }, publishedAt: { lte: w.asOf }, createdAt: { lte: w.asOf } },
      select: { playerId: true, source: true, headline: true, createdAt: true, publishedAt: true },
      orderBy: { publishedAt: 'desc' }, take: 100,
    }),
  }
}

function numericStats(payload: unknown, projection: boolean) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {}
  const data = projection ? (payload as { stats?: unknown }).stats : payload
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
  return Object.fromEntries(Object.entries(data).filter(([key, value]) =>
    !/^(?:pts_|adp_|pos_adp_|week$|gameId$|projectedPoints$)/i.test(key) &&
    typeof value === 'number' && Number.isFinite(value))) as Record<string, number>
}

function spread(values: number[]) {
  if (values.length < 2) return null
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length
  return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1))
}

/** Use only same-namespace observations. A spread is a sample SD of observed performance, not a forecast error. */
export async function weeklyInputs(feeds: Pick<DataFeeds, 'lines' | 'projections'>, w: DataWindow, ids: string[]) {
  const [lines, projections] = await Promise.all([feeds.lines(w, ids), feeds.projections(w, ids)])
  const requested = new Set(ids)
  const visible = (row: Weekly) => requested.has(row.playerId) && row.updatedAt <= w.asOf && row.fetchedAt <= w.asOf
  const history = new Map<string, Map<number, Record<string, number>>>()
  const sources = new Map<string, Set<string>>()
  for (const row of lines) {
    if (!visible(row) || row.week >= w.week || row.week < 1) continue
    const weeks = history.get(row.playerId) ?? new Map<number, Record<string, number>>()
    weeks.set(row.week, numericStats(row.stats, false))
    history.set(row.playerId, weeks)
    const known = sources.get(row.playerId) ?? new Set<string>()
    known.add(row.source)
    sources.set(row.playerId, known)
  }
  return projections.flatMap(row => {
    if (!visible(row) || row.week !== w.week || !row.expiresAt || row.expiresAt <= w.asOf) return []
    const stats = Object.entries(numericStats(row.stats, true))
    if (!stats.length) return []
    const previous = Array.from(history.get(row.playerId)?.values() ?? [])
    return [{
      version: 1, sport: w.sport, season: w.season, week: w.week, playerId: row.playerId,
      source: row.source, fetchedAt: row.fetchedAt.toISOString(), asOf: w.asOf.toISOString(),
      historySources: [...(sources.get(row.playerId) ?? [])].sort(),
      components: Object.fromEntries(stats.map(([key, mean]) => {
        const samples = previous.map(s => s[key]).filter(Number.isFinite)
        return [key, { mean, sd: spread(samples), observations: samples.length }]
      })),
    }]
  })
}

// NFL weekly scoring stores Sleeper IDs. Rolling Insights play-by-play has its own
// numeric namespace, so only use finalized league scores for these projections.
export function nflFeeds(): Pick<DataFeeds, 'projections' | 'lines'> {
  return {
    projections: storedFeeds('sleeper').projections,
    async lines(w, ids) {
      if (w.sport !== 'NFL') return []
      const lines = await prisma.playerWeeklyScore.findMany({
        where: { sport: 'NFL', playerId: { in: ids }, season: w.season, week: { gt: 0, lt: w.week },
          isFinalized: true, updatedAt: { lte: w.asOf } },
        select: { playerId: true, week: true, stats: true, updatedAt: true },
        orderBy: [{ week: 'asc' }, { playerId: 'asc' }],
      })
      return lines.map(row => {
        const stats = numericStats(row.stats, false)
        for (const name of ['pass', 'rush', 'rec']) {
          if (stats[name + '_yds'] !== undefined) stats[name + '_yd'] = stats[name + '_yds']
        }
        return { ...row, stats, source: 'player_weekly_scores', fetchedAt: row.updatedAt }
      })
    },
  }
}
