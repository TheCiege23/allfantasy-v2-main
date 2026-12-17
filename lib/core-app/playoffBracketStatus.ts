import { rosterIdOf, type SleeperBracketGame } from '@/lib/league-import/sleeper/bracketPlacements'

export type PlayoffBracketStatus = 'clinched' | 'competing' | 'contention' | 'eliminated' | 'champion'

type TitleGame = {
  teams: ReadonlyArray<string | null>
  winner: string | null
  title: boolean
}

export function bracketTeamStatus(team: string, qualified: boolean, games: readonly TitleGame[]): PlayoffBracketStatus | null {
  const mine = games.filter(game => game.teams.includes(team))
  const final = mine.find(game => game.title)
  if (final?.winner === team) return 'champion'
  if (mine.some(game => game.winner && game.winner !== team)) return 'eliminated'
  if (final?.teams.every(Boolean)) return 'contention'
  if (mine.some(game => game.teams.every(Boolean))) return 'competing'
  return qualified || mine.length > 0 ? 'clinched' : null
}

/** Follow only winner links from the explicit first-place game. Placement paths may include their own semifinals. */
export function sleeperBracketStatus(team: number, games: readonly SleeperBracketGame[]): PlayoffBracketStatus | null {
  const finals = games.filter(game => game.p === 1)
  if (finals.length !== 1) return null
  const final = finals[0]
  const byId = new Map(games.flatMap(game => game.m == null ? [] : [[game.m, game] as const]))
  const path = new Set<SleeperBracketGame>()
  function visit(game: SleeperBracketGame) {
    if (path.has(game) || (game !== final && game.p != null)) return
    path.add(game)
    for (const source of [game.t1_from, game.t2_from]) {
      const feeder = source?.w == null ? undefined : byId.get(source.w)
      if (feeder) visit(feeder)
    }
  }
  visit(final)
  const titleGames = [...path].map(game => {
    const teams = [rosterIdOf(game.t1), rosterIdOf(game.t2)]
    const winner = rosterIdOf(game.w)
    return {
      teams: teams.map(id => id == null ? null : String(id)),
      winner: winner != null && teams.every(id => id != null) && teams.includes(winner) ? String(winner) : null,
      title: game === final,
    }
  })
  return bracketTeamStatus(String(team), false, titleGames)
}
