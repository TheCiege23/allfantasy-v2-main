import 'server-only'

import { proTeamCode } from '@/lib/player-identity/proFantraxIdentityPlan'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import type { ScheduleGame } from '@/lib/sports-data/riScheduleCache'

export type StartSport = 'MLB' | 'NHL'
export type TradeStart = {
  name: string; team: string; opponent: string; day: string; gameId: string; startTime: string | null
  status: 'confirmed' | 'projected' | 'probable'; source: 'MLB' | 'NHL' | 'SportsDataIO'
}
type Obj = Record<string, unknown>
const asObj = (value: unknown): Obj => value != null && typeof value === 'object' && !Array.isArray(value) ? value as Obj : {}
const rows = (value: unknown): Obj[] => Array.isArray(value) ? value.filter((item): item is Obj => Object.keys(asObj(item)).length > 0) : []
const str = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null
const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
const idOf = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : null

function mlbFixtures(payload: unknown) {
  return rows(asObj(payload).dates).flatMap(({ games }) => rows(games).flatMap((game) => {
    const gameId = idOf(game.gamePk)
    const day = game.officialDate
    const status = asObj(game.status)
    if (!gameId || !isDay(day) || game.gameType !== 'R' ||
      /postpon|cancel|suspend/i.test(String(status.detailedState ?? ''))) return []
    const home = asObj(asObj(game.teams).home)
    const away = asObj(asObj(game.teams).away)
    const club = (side: Obj) => proTeamCode('MLB', str(asObj(side.team).abbreviation) ?? str(asObj(side.team).name))
    const homeCode = club(home), awayCode = club(away)
    if (!homeCode || !awayCode || homeCode === awayCode) return []
    return [{ day, gameId, startTime: str(game.gameDate), liveOrFinal: ['Live', 'Final'].includes(String(status.abstractGameState)),
      teams: [['home', home, homeCode, awayCode], ['away', away, awayCode, homeCode]] as const }]
  }))
}

export function parseMlbProbablePitchers(payload: unknown): TradeStart[] {
  return mlbFixtures(payload).flatMap(({ day, gameId, startTime, teams }) =>
    teams.flatMap(([, side, team, opponent]) => {
      const player = asObj(side.probablePitcher)
      const name = str(player.fullName)
      return name && idOf(player.id) ? [{ name, team, opponent, day, gameId, startTime,
        status: 'probable' as const, source: 'MLB' as const }] : []
    }))
}

export function parseMlbConfirmedPitchers(payload: unknown, fixture: ReturnType<typeof mlbFixtures>[number]): TradeStart[] {
  if (!fixture.liveOrFinal) return []
  const clubs = asObj(asObj(payload).teams)
  return fixture.teams.flatMap(([side, , team, opponent]) => {
    const box = asObj(clubs[side])
    const identity = asObj(box.team)
    if (proTeamCode('MLB', str(identity.abbreviation) ?? str(identity.name)) !== team) return []
    const pitchers = Array.isArray(box.pitchers) ? box.pitchers : []
    const players = asObj(box.players)
    const starters = pitchers.flatMap((value: unknown) => {
      const id = idOf(value)
      const player = id ? asObj(players['ID' + id]) : {}
      const person = asObj(player.person)
      const pitching = asObj(asObj(player.stats).pitching)
      const name = id && idOf(person.id) === id ? str(person.fullName) : null
      return name && pitching.gamesStarted === 1 ? [name] : []
    })
    return starters.length === 1 ? [{ name: starters[0]!, team, opponent, day: fixture.day, gameId: fixture.gameId,
      startTime: fixture.startTime, status: 'confirmed' as const, source: 'MLB' as const }] : []
  })
}

export function parseSportsDataGoalies(payload: unknown, day: string): TradeStart[] {
  return rows(payload).flatMap((game) => {
    const gameId = idOf(game.GameID)
    const start = str(game.Day) ?? str(game.DateTime)
    const home = proTeamCode('NHL', str(game.HomeTeam)), away = proTeamCode('NHL', str(game.AwayTeam))
    if (!gameId || !home || !away || home === away || game.SeasonType !== 1 || !start?.startsWith(day) ||
      /postpon|cancel|notnecessary/i.test(String(game.Status ?? ''))) return []
    return ([[game.HomeGoaltender, home, away], [game.AwayGoaltender, away, home]] as const).flatMap(([raw, team, opponent]) => {
      const goalie = asObj(raw)
      const first = str(goalie.FirstName), last = str(goalie.LastName)
      if (!idOf(goalie.PlayerID) || !first || !last || proTeamCode('NHL', str(goalie.Team)) !== team || typeof goalie.Confirmed !== 'boolean') return []
      return [{ name: first + ' ' + last, team, opponent, day, gameId, startTime: null,
        status: goalie.Confirmed ? 'confirmed' as const : 'projected' as const, source: 'SportsDataIO' as const }]
    })
  })
}

function nhlBoxscoreStarterRows(payload: unknown, gameId: string, day: string) {
  const box = asObj(payload)
  if (idOf(box.id) !== gameId || box.gameType !== 2 || box.gameDate !== day ||
    !['LIVE', 'CRIT', 'FINAL', 'OFF'].includes(String(box.gameState))) return []
  const home = proTeamCode('NHL', str(asObj(box.homeTeam).abbrev)), away = proTeamCode('NHL', str(asObj(box.awayTeam).abbrev))
  if (!home || !away || home === away) return []
  const stats = asObj(box.playerByGameStats)
  return ([['homeTeam', home, away], ['awayTeam', away, home]] as const).flatMap(([side, team, opponent]) => {
    const starters = rows(asObj(stats[side]).goalies).filter((row) => row.starter === true)
    if (starters.length !== 1) return []
    const player = starters[0]!
    const first = str(asObj(player.firstName).default), last = str(asObj(player.lastName).default)
    const playerId = idOf(player.playerId)
    if (!playerId) return []
    const name = first && last && first.length >= 2 ? first + ' ' + last : null
    return [{ playerId, name, team, opponent, day, gameId, startTime: str(box.startTimeUTC),
      status: 'confirmed' as const, source: 'NHL' as const }]
  })
}

export function parseNhlBoxscoreStarts(payload: unknown, gameId: string, day: string,
  fullNames: ReadonlyMap<string, string> = new Map()): TradeStart[] {
  return nhlBoxscoreStarterRows(payload, gameId, day).flatMap(({ playerId, name, ...start }) => {
    const fullName = name ?? fullNames.get(playerId)
    return fullName ? [{ ...start, name: fullName }] : []
  })
}

async function json(url: URL | string, fetcher: typeof fetch, headers: Record<string, string>, ttl = 180) {
  try {
    const response = await fetcher(url, { headers: { Accept: 'application/json', ...headers }, redirect: 'error',
      next: { revalidate: ttl }, signal: AbortSignal.timeout(2500) })
    return response.ok ? await response.json() : null
  } catch { return null }
}

export async function loadLiveTradeStarts(sport: StartSport, firstDay: string, lastDay: string, today: string,
  fetcher: typeof fetch = fetch): Promise<TradeStart[]> {
  if (!isDay(firstDay) || !isDay(lastDay) || !isDay(today) || firstDay > lastDay || !Number.isFinite(Date.parse(today))) return []
  if (sport === 'MLB') {
    const url = new URL('https://statsapi.mlb.com/api/v1/schedule')
    url.search = new URLSearchParams({ sportId: '1', startDate: firstDay, endDate: lastDay, hydrate: 'probablePitcher,team' }).toString()
    const data = await json(url, fetcher, {})
    const probable = parseMlbProbablePitchers(data).filter((start) => start.day >= firstDay && start.day <= lastDay)
    const live = mlbFixtures(data).filter((game) => game.liveOrFinal && game.day === today).slice(0, 20)
    const confirmed = (await Promise.all(live.map(async (game) => parseMlbConfirmedPitchers(
      await json(`https://statsapi.mlb.com/api/v1/game/${game.gameId}/boxscore`, fetcher, {}), game)))).flat()
    return [...confirmed, ...probable.filter((row) => !confirmed.some((fact) => fact.gameId === row.gameId && fact.team === row.team))]
  }
  const nhlKey = process.env.SPORTSDATAIO_NHL_API_KEY?.trim()
  const tomorrow = new Date(Date.parse(today + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10)
  const official = async () => {
    const score = asObj(await json('https://api-web.nhle.com/v1/score/' + today, fetcher, {}, 90))
    const liveIds = rows(score.games).filter((game) => game.gameDate === today &&
      ['LIVE', 'CRIT', 'FINAL', 'OFF'].includes(String(game.gameState))).flatMap((game) => idOf(game.id) ?? [])
    const boxscores = await Promise.all(liveIds.slice(0, 17).map(async (id) => ({ id,
      box: await json(`https://api-web.nhle.com/v1/gamecenter/${id}/boxscore`, fetcher, {}, 180) })))
    const ids = new Set(boxscores.flatMap(({ box, id }) => nhlBoxscoreStarterRows(box, id, today)
      .flatMap((starter) => starter.name ? [] : [starter.playerId])))
    const fullNames = new Map<string, string>()
    await Promise.all([...ids].map(async (id) => {
      const player = asObj(await json(`https://api-web.nhle.com/v1/player/${id}/landing`, fetcher, {}, 3600))
      const first = str(asObj(player.firstName).default), last = str(asObj(player.lastName).default)
      if (idOf(player.playerId) === id && first && last) fullNames.set(id, first + ' ' + last)
    }))
    return boxscores.flatMap(({ id, box }) => parseNhlBoxscoreStarts(box, id, today, fullNames))
  }
  const projected = nhlKey ? Promise.all([today, tomorrow].filter((day) => day >= firstDay && day <= lastDay).map(async (day) =>
    parseSportsDataGoalies(await json('https://api.sportsdata.io/v3/nhl/projections/json/StartingGoaltendersByDate/' + day,
      fetcher, { 'Ocp-Apim-Subscription-Key': nhlKey }), day))) : Promise.resolve([])
  const [actual, reports] = await Promise.all([today >= firstDay && today <= lastDay ? official() : [], projected])
  return [...actual, ...reports.flat().filter((row) => !actual.some((fact) => fact.day === row.day && fact.team === row.team && fact.opponent === row.opponent))]
}

export function startsForFixture(sport: StartSport, fixture: ScheduleGame, calendar: ScheduleGame[], starts: TradeStart[]) {
  const home = proTeamCode(sport, fixture.homeTeam), away = proTeamCode(sport, fixture.awayTeam)
  if (!home || !away) return []
  const matching = starts.filter((row) => row.day === fixture.day &&
    ((row.team === home && row.opponent === away) || (row.team === away && row.opponent === home)))
  const repeated = calendar.filter((game) => game.day === fixture.day && proTeamCode(sport, game.homeTeam) === home &&
    proTeamCode(sport, game.awayTeam) === away).length > 1
  return [home, away].flatMap((team) => {
    const options = matching.filter((row) => row.team === team).filter((row) => !repeated ||
      (row.startTime && fixture.startTime && Date.parse(row.startTime) === Date.parse(fixture.startTime)))
    return options.length === 1 && normalizeMatchName(options[0]!.name) ? options : []
  })
}
