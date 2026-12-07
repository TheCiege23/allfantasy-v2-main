import type { YahooImportPayload } from './types'

export function yahooCategoryPlayoff(raw: YahooImportPayload) {
  const { settings, league, teams, schedule } = raw
  const firstWeek = settings?.playoffStartWeek
  const fieldSize = settings?.playoffTeamCount
  const currentWeek = league.currentWeek
  if (!['head', 'headone'].includes(settings?.scoringType ?? '') || !firstWeek || !fieldSize ||
    fieldSize < 2 || fieldSize > 32 || currentWeek == null || currentWeek < firstWeek || league.season == null) return null
  const seedRows = teams.filter(({ playoffSeed }) => playoffSeed != null && playoffSeed >= 1 && playoffSeed <= fieldSize)
  if (seedRows.length !== fieldSize || new Set(seedRows.map(({ playoffSeed }) => playoffSeed)).size !== fieldSize) return null
  const seedByKey = new Map(seedRows.map((team) => [team.teamKey, team.teamKey]))
  const seeds = seedRows.map(({ teamKey, playoffSeed }) => ({ id: teamKey, seed: playoffSeed }))
  const games = schedule.flatMap(({ week, matchups }) => week < firstWeek ? [] : matchups.flatMap((matchup) => {
    if (!matchup.championship) return []
    const home = seedByKey.get(matchup.teamKey1)
    const away = seedByKey.get(matchup.teamKey2)
    if (!home || !away || home === away) return []
    const winner = matchup.winnerTeamKey === matchup.teamKey1 ? 'HOME' : matchup.winnerTeamKey === matchup.teamKey2 ? 'AWAY' : null
    return [{ id: [week, ...[home, away].sort()].join(':'), week, home, away,
      winner: matchup.final ? winner : 'UNDECIDED', next: null, tier: 'WINNERS_BRACKET' }]
  }))
  // A first-round seed omitted from all confirmed title matchups is only a bye when
  // every played first-round matchup is present and the number of unused seeds agrees.
  const opening = games.filter(({ week }) => week === firstWeek)
  const expectedGames = fieldSize - 2 ** (Math.ceil(Math.log2(fieldSize)) - 1)
  const openingTeams = new Set(opening.flatMap(({ home, away }) => [home, away]))
  const byes = opening.length === expectedGames && openingTeams.size === expectedGames * 2
    ? seeds.filter(({ id }) => !openingTeams.has(id)).map(({ id }) => ({
      id: 'bye:' + id, week: firstWeek, home: id, away: null, winner: 'BYE', next: null, tier: 'WINNERS_BRACKET',
    })) : []
  return { season: league.season, firstWeek, currentWeek, fieldSize, seeds, games: [...games, ...byes] }
}
