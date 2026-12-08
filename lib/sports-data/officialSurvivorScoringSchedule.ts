import { easternCalendarDay } from './easternGameDay'
import { isoDay, mlbOfficialSchedulePrefix, type ScheduleGame } from './riScheduleCache'

const MLB_TEAMS = 30
const MLB_GAMES_PER_TEAM = 162
const MLB_SEASON_GAMES = MLB_TEAMS * MLB_GAMES_PER_TEAM / 2

export function officialMlbSeasonCacheKey(season: number) {
  return mlbOfficialSchedulePrefix(season) + 'tournament-calendar-v1'
}

export function readOfficialMlbSeasonSnapshot(data: unknown): ScheduleGame[] | null {
  const snapshot = data as { source?: string; games?: ScheduleGame[] } | null
  if (snapshot?.source !== 'mlb_statsapi' || !Array.isArray(snapshot.games) || snapshot.games.length !== MLB_SEASON_GAMES) return null
  return snapshot.games
}
const NCAAF_WEEK_13_KEY = 'NCAAF:official-scoreboard:2026:13'
const NCAAF_WEEK_13_GAMES = 69

type MlbGame = {
  gamePk?: number
  gameType?: string
  season?: string
  gameDate?: string
  officialDate?: string
  status?: { startTimeTBD?: boolean; detailedState?: string }
  teams?: Record<'home' | 'away', { team?: { id?: number; name?: string } }>
}

type EspnTeam = {
  homeAway?: string
  score?: string
  team?: { id?: string; displayName?: string }
}

type EspnGame = {
  id?: string
  date?: string
  season?: { year?: number; type?: number }
  week?: { number?: number }
  status?: { type?: { name?: string; completed?: boolean } }
  competitions?: Array<{ competitors?: EspnTeam[] }>
}

export function parsePublishedMlbSchedule(payload: unknown, season: number): ScheduleGame[] {
  const collection = payload as { dates?: Array<{ games?: MlbGame[] }> } | null
  const grouped = collection?.dates
  if (!Array.isArray(grouped)) throw new Error('MLB did not supply a season schedule.')
  const ids = new Set<number>()
  const teamCounts = new Map<number, number>()
  const games: ScheduleGame[] = []
  for (const group of grouped) {
    for (const row of group.games ?? []) {
      const { gamePk, gameType, officialDate, gameDate, teams } = row
      const home = teams?.home?.team
      const away = teams?.away?.team
      const start = gameDate ? new Date(gameDate) : null
      if (gameType !== 'R' || row.season !== String(season) || !gamePk || ids.has(gamePk) ||
        !officialDate?.startsWith(String(season) + '-') || !/^\d{4}-\d{2}-\d{2}$/.test(officialDate) ||
        !start || !Number.isFinite(start.getTime()) || !home?.id || !away?.id ||
        home.id === away.id || !home.name || !away.name) {
        throw new Error('MLB returned invalid or duplicate regular-season fixtures.')
      }
      ids.add(gamePk)
      for (const team of [home.id, away.id]) teamCounts.set(team, (teamCounts.get(team) ?? 0) + 1)
      games.push({
        gameId: 'mlb-' + gamePk, day: officialDate, startTime: row.status?.startTimeTBD ? null : start.toISOString(),
        // Preserve schedule holds. A schedule status alone does not prove that a box is final.
        status: /^(postponed|cancell?ed|delayed|suspended)$/i.test(row.status?.detailedState ?? '')
          ? row.status!.detailedState!.toLowerCase() : 'scheduled',
        seasonType: 'regular', eventName: null, replacedBy: null,
        homeTeam: home.name, awayTeam: away.name, homeTeamId: String(home.id), awayTeamId: String(away.id),
      })
    }
  }
  if (teamCounts.size !== MLB_TEAMS || games.length !== MLB_SEASON_GAMES ||
    [...teamCounts.values()].some(total => total !== MLB_GAMES_PER_TEAM)) {
    throw new Error('The official MLB schedule does not contain every regular-season game.')
  }
  return games
}

export function parseNcaafWeek13Scoreboard(payload: unknown): ScheduleGame[] {
  const source = payload as { week?: { number?: number }; season?: { year?: number; type?: number }; events?: EspnGame[] } | null
  if (source?.week?.number !== 13 || source.season?.year !== 2026 || source.season.type !== 2 ||
    !Array.isArray(source.events) || source.events.length !== NCAAF_WEEK_13_GAMES) {
    throw new Error('ESPN did not supply the complete 2026 FBS Week 13 slate.')
  }
  const keys = new Set<string>()
  const matchups = new Set<string>()
  return source.events.map(game => {
    const id = game.id
    const start = game.date ? new Date(game.date) : null
    const date = start ? easternCalendarDay(start) : null
    const day = date ? isoDay(date) : ''
    const teams = game.competitions?.[0]?.competitors
    const home = teams?.find(team => team.homeAway === 'home')
    const away = teams?.find(team => team.homeAway === 'away')
    const homeId = home?.team?.id
    const awayId = away?.team?.id
    const homeName = home?.team?.displayName
    const awayName = away?.team?.displayName
    const matchup = [homeId, awayId].sort().join(':')
    if (!id || keys.has(id) || !start || day < '2026-11-24' || day > '2026-11-29' ||
      game.status?.type?.name !== 'STATUS_FINAL' || !game.status.type.completed ||
      !homeId || !awayId || homeId === awayId || matchups.has(matchup) || !homeName || !awayName ||
      !/^\d+$/.test(home?.score ?? '') || !/^\d+$/.test(away?.score ?? '')) {
      throw new Error('ESPN returned incomplete or duplicate NCAAF Week 13 results.')
    }
    keys.add(id)
    matchups.add(matchup)
    return {
      gameId: 'espn-' + id, day, startTime: start.toISOString(), status: 'final',
      seasonType: 'regular', eventName: null, replacedBy: null, homeTeam: homeName, awayTeam: awayName,
      homeTeamId: homeId, awayTeamId: awayId,
    }
  })
}

type OfficialScheduleWriter = { sportsDataCache: { upsert(args: unknown): Promise<unknown> } }

/** Call inside one transaction so an incomplete official slate never becomes visible. */
export async function saveOfficialSurvivorSchedules(db: OfficialScheduleWriter, inputs: {
  mlbSeason: number; mlb: unknown; ncaaf: unknown; now?: Date
}): Promise<{ mlbGames: number; ncaafGames: number }> {
  const mlb = parsePublishedMlbSchedule(inputs.mlb, inputs.mlbSeason)
  const ncaaf = parseNcaafWeek13Scoreboard(inputs.ncaaf)
  const now = inputs.now ?? new Date()
  const expiresAt = new Date(now.getTime() + 400 * 86_400_000)
  const days = new Map<string, ScheduleGame[]>()
  for (const game of mlb) {
    const list = days.get(game.day) ?? []
    list.push(game)
    days.set(game.day, list)
  }
  const prefix = mlbOfficialSchedulePrefix(inputs.mlbSeason)
  const put = (cacheKey: string, data: unknown) => db.sportsDataCache.upsert({
    where: { cacheKey }, create: { cacheKey, data, expiresAt }, update: { data, expiresAt },
  })
  for (const [day, games] of days) await put(prefix + day, { games })
  await put(prefix + 'meta', { games: mlb.length, source: 'mlb_statsapi', verifiedAt: now.toISOString() })
  await put(NCAAF_WEEK_13_KEY, { games: ncaaf, source: 'espn_fbs_scoreboard', verifiedAt: now.toISOString() })
  return { mlbGames: mlb.length, ncaafGames: ncaaf.length }
}

export async function readVerifiedNcaafWeek13(db: {
  sportsDataCache?: { findUnique(args: unknown): Promise<{ data: unknown } | null> }
}): Promise<ScheduleGame[] | null> {
  const row = await db.sportsDataCache?.findUnique({ where: { cacheKey: NCAAF_WEEK_13_KEY } })
  const data = row?.data as { games?: ScheduleGame[]; source?: string } | undefined
  if (data?.source !== 'espn_fbs_scoreboard' || data.games?.length !== NCAAF_WEEK_13_GAMES) return null
  return data.games
}
