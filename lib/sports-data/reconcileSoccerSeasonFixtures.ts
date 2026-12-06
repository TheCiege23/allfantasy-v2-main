import type { ScheduleGame } from './riScheduleCache'

// Rolling Insights can retain both a provisional fixture and its confirmed kickoff.
// The home and away IDs are ordered: the return fixture is a different match.
export const soccerFixtureKey = (game: ScheduleGame): string | null =>
  game.homeTeamId && game.awayTeamId && game.homeTeamId !== game.awayTeamId
    ? JSON.stringify([game.homeTeamId, game.awayTeamId])
    : null

export const isReplacedSoccerFixture = (game: ScheduleGame): boolean =>
  Boolean(game.replacedBy) || game.status?.toLowerCase() === 'replaced'

const status = (game: ScheduleGame) => game.status?.toLowerCase() ?? ''
const isFinal = (game: ScheduleGame) => ['completed', 'final'].includes(status(game))
const isInactive = (game: ScheduleGame) =>
  ['postponed', 'abandoned', 'cancelled', 'canceled'].includes(status(game))

// League-confirmed Dec 5 kickoffs where both RI rows can still say 'scheduled'.
// https://www.laliga.com/en-GB/laliga-easports/results/2026-27/gameweek-15
// https://www.legaseriea.it/serie-a/news/le-designazioni-arbitrali-della-14a
const confirmedDecemberKickoffs: Readonly<Record<string, readonly string[]>> = {
  LALIGA: ['33-32', '39-45', '70-37', '76-75'],
  SERIEA: ['52-60', '56-80', '66-59'],
}

const villaFulham = '20261031-9-21'
const staleVillaFulham = '20261101-9-21'
const villaFulhamReport = 'https://www.premierleague.com/en/news/4753458/aston-villa-1-1-fulham'

export function reconcileSoccerSeasonFixtures(
  season: number,
  league: string,
  rows: readonly ScheduleGame[],
): { games: ScheduleGame[]; error: null } | { games: null; error: string } {
  const groups = new Map<string, ScheduleGame[]>()
  const seen = new Set<string>()
  const changes = new Map<string, ScheduleGame>()
  for (const row of rows) {
    if (row.seasonType !== 'regular') continue
    const key = soccerFixtureKey(row)
    if (!key || seen.has(row.gameId)) {
      return { games: null, error: `${league}: invalid or repeated fixture ID ${row.gameId}` }
    }
    seen.add(row.gameId)
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    const active = group.filter((game) => !isReplacedSoccerFixture(game))
    let confirmed = active.length === 1 ? active[0] : undefined
    if (active.length > 1) {
      const viable = active.filter((game) => !isInactive(game))
      const finals = viable.filter(isFinal)
      if (viable.length === 1) confirmed = viable[0]
      else if (finals.length === 1 && viable.every((game) => isFinal(game) || status(game) === 'scheduled')) {
        confirmed = finals[0]
      } else if (season === 2026 && viable.length === 2 && viable.every((game) => status(game) === 'scheduled')) {
        const suffix = confirmedDecemberKickoffs[league]?.find((pair) =>
          viable.some((game) => game.gameId === `20261205-${pair}`) &&
          viable.some((game) => game.gameId === `20261206-${pair}`),
        )
        if (suffix) confirmed = viable.find((game) => game.gameId === `20261205-${suffix}`)
      }
    }
    if (season === 2026 && league === 'EPL') {
      const original = group.find((game) => game.gameId === villaFulham)
      const stale = group.find((game) => game.gameId === staleVillaFulham)
      if (original && stale && active.length === 0 && group.length === 2 &&
          original.replacedBy === stale.gameId && stale.replacedBy === original.gameId &&
          status(original) === 'replaced' && status(stale) === 'replaced') {
        confirmed = { ...original, status: 'completed', replacedBy: null, resultSource: villaFulhamReport }
      } else if (confirmed?.gameId === villaFulham && isFinal(confirmed)) {
        confirmed = { ...confirmed, resultSource: villaFulhamReport }
      }
    }
    if (!confirmed) {
      return { games: null, error: `${league}: unresolved fixture dates or results for ${group.map((game) => game.gameId).join(', ')}` }
    }
    for (const game of group) {
      if (game.gameId === confirmed.gameId) {
        if (game !== confirmed) changes.set(game.gameId, confirmed)
      } else if (!isReplacedSoccerFixture(game) || game.replacedBy !== confirmed.gameId) {
        changes.set(game.gameId, { ...game, status: 'replaced', replacedBy: confirmed.gameId })
      }
    }
  }
  return { games: rows.map((game) => game.seasonType === 'regular' ? changes.get(game.gameId) ?? game : game), error: null }
}
