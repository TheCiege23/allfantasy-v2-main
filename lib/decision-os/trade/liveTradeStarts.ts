import 'server-only'

import { prisma } from '@/lib/prisma'

import { proTeamCode } from '@/lib/player-identity/proFantraxIdentityPlan'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import type { ScheduleGame } from '@/lib/sports-data/riScheduleCache'

export type StartSport = 'MLB' | 'NHL'
export type TradeStart = {
  name: string; team: string; opponent: string; day: string; gameId: string; startTime: string | null
  status: 'confirmed' | 'projected' | 'probable'; source: 'MLB' | 'NHL' | 'SportsDataIO'
}
type Obj = Record<string, unknown>
export const tradeStartRecord = (value: unknown): Obj => value != null && typeof value === 'object' && !Array.isArray(value) ? value as Obj : {}
export const tradeStartRows = (value: unknown): Obj[] => Array.isArray(value) ? value.filter((item): item is Obj => Object.keys(tradeStartRecord(item)).length > 0) : []
export const tradeStartText = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null
export const isTradeStartDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
export const tradeStartId = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : null

export function mlbFixtures(payload: unknown) {
  return tradeStartRows(tradeStartRecord(payload).dates).flatMap(({ games }) => tradeStartRows(games).flatMap((game) => {
    const gameId = tradeStartId(game.gamePk)
    const day = game.officialDate
    const status = tradeStartRecord(game.status)
    if (!gameId || !isTradeStartDay(day) || game.gameType !== 'R' ||
      /postpon|cancel|suspend/i.test(String(status.detailedState ?? ''))) return []
    const home = tradeStartRecord(tradeStartRecord(game.teams).home)
    const away = tradeStartRecord(tradeStartRecord(game.teams).away)
    const club = (side: Obj) => proTeamCode('MLB', tradeStartText(tradeStartRecord(side.team).abbreviation) ?? tradeStartText(tradeStartRecord(side.team).name))
    const homeCode = club(home), awayCode = club(away)
    if (!homeCode || !awayCode || homeCode === awayCode) return []
    return [{ day, gameId, startTime: tradeStartText(game.gameDate), liveOrFinal: ['Live', 'Final'].includes(String(status.abstractGameState)),
      teams: [['home', home, homeCode, awayCode], ['away', away, awayCode, homeCode]] as const }]
  }))
}

export function parseMlbProbablePitchers(payload: unknown): TradeStart[] {
  return mlbFixtures(payload).flatMap(({ day, gameId, startTime, teams }) =>
    teams.flatMap(([, side, team, opponent]) => {
      const player = tradeStartRecord(side.probablePitcher)
      const name = tradeStartText(player.fullName)
      return name && tradeStartId(player.id) ? [{ name, team, opponent, day, gameId, startTime,
        status: 'probable' as const, source: 'MLB' as const }] : []
    }))
}

export function parseMlbConfirmedPitchers(payload: unknown, fixture: ReturnType<typeof mlbFixtures>[number]): TradeStart[] {
  if (!fixture.liveOrFinal) return []
  const clubs = tradeStartRecord(tradeStartRecord(payload).teams)
  return fixture.teams.flatMap(([side, , team, opponent]) => {
    const box = tradeStartRecord(clubs[side])
    const identity = tradeStartRecord(box.team)
    if (proTeamCode('MLB', tradeStartText(identity.abbreviation) ?? tradeStartText(identity.name)) !== team) return []
    const pitchers = Array.isArray(box.pitchers) ? box.pitchers : []
    const players = tradeStartRecord(box.players)
    const starters = pitchers.flatMap((value: unknown) => {
      const id = tradeStartId(value)
      const player = id ? tradeStartRecord(players['ID' + id]) : {}
      const person = tradeStartRecord(player.person)
      const pitching = tradeStartRecord(tradeStartRecord(player.stats).pitching)
      const name = id && tradeStartId(person.id) === id ? tradeStartText(person.fullName) : null
      return name && pitching.gamesStarted === 1 ? [name] : []
    })
    return starters.length === 1 ? [{ name: starters[0]!, team, opponent, day: fixture.day, gameId: fixture.gameId,
      startTime: fixture.startTime, status: 'confirmed' as const, source: 'MLB' as const }] : []
  })
}

export function parseSportsDataGoalies(payload: unknown, day: string): TradeStart[] {
  return tradeStartRows(payload).flatMap((game) => {
    const gameId = tradeStartId(game.GameID)
    const start = tradeStartText(game.Day) ?? tradeStartText(game.DateTime)
    const home = proTeamCode('NHL', tradeStartText(game.HomeTeam)), away = proTeamCode('NHL', tradeStartText(game.AwayTeam))
    if (!gameId || !home || !away || home === away || game.SeasonType !== 1 || !start?.startsWith(day) ||
      /postpon|cancel|notnecessary/i.test(String(game.Status ?? ''))) return []
    return ([[game.HomeGoaltender, home, away], [game.AwayGoaltender, away, home]] as const).flatMap(([raw, team, opponent]) => {
      const goalie = tradeStartRecord(raw)
      const first = tradeStartText(goalie.FirstName), last = tradeStartText(goalie.LastName)
      if (!tradeStartId(goalie.PlayerID) || !first || !last || proTeamCode('NHL', tradeStartText(goalie.Team)) !== team || typeof goalie.Confirmed !== 'boolean') return []
      return [{ name: first + ' ' + last, team, opponent, day, gameId, startTime: null,
        status: goalie.Confirmed ? 'confirmed' as const : 'projected' as const, source: 'SportsDataIO' as const }]
    })
  })
}

export function nhlBoxscoreStarterRows(payload: unknown, gameId: string, day: string) {
  const box = tradeStartRecord(payload)
  if (tradeStartId(box.id) !== gameId || box.gameType !== 2 || box.gameDate !== day ||
    !['LIVE', 'CRIT', 'FINAL', 'OFF'].includes(String(box.gameState))) return []
  const home = proTeamCode('NHL', tradeStartText(tradeStartRecord(box.homeTeam).abbrev)), away = proTeamCode('NHL', tradeStartText(tradeStartRecord(box.awayTeam).abbrev))
  if (!home || !away || home === away) return []
  const stats = tradeStartRecord(box.playerByGameStats)
  return ([['homeTeam', home, away], ['awayTeam', away, home]] as const).flatMap(([side, team, opponent]) => {
    const starters = tradeStartRows(tradeStartRecord(stats[side]).goalies).filter((row) => row.starter === true)
    if (starters.length !== 1) return []
    const player = starters[0]!
    const first = tradeStartText(tradeStartRecord(player.firstName).default), last = tradeStartText(tradeStartRecord(player.lastName).default)
    const playerId = tradeStartId(player.playerId)
    if (!playerId) return []
    const name = first && last && first.length >= 2 ? first + ' ' + last : null
    return [{ playerId, name, team, opponent, day, gameId, startTime: tradeStartText(box.startTimeUTC),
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

export function tradeStartsCacheKey(sport: StartSport) {
  return 'trade-starts:v1:' + sport
}

export async function loadLiveTradeStarts(sport: StartSport, firstDay: string, lastDay: string, today: string): Promise<TradeStart[]> {
  if (!isTradeStartDay(firstDay) || !isTradeStartDay(lastDay) || !isTradeStartDay(today) || firstDay > lastDay) return []
  const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey: tradeStartsCacheKey(sport) }, select: { data: true, expiresAt: true } })
  if (!row || row.expiresAt <= new Date()) return []
  const saved = tradeStartRecord(row.data)
  if (saved.sport !== sport || !Array.isArray(saved.starts)) return []
  const reports = saved.starts as TradeStart[]
  return reports.filter((start) => start.day >= firstDay && start.day <= lastDay && (start.day >= today || start.status === 'confirmed'))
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
