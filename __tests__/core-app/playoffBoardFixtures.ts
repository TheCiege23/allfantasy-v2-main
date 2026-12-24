import {
  assembleBracket, projectedGames, yourPathIn, type BoardGameInput, type BoardTeam, type PlayoffBoard, type WeekState,
} from '@/lib/core-app/playoffBoardModel'

/** Ten teams, six in the playoffs, weeks 15 to 17, one week a round: Sleeper's most common league. */
export function board(which: 'projected' | 'playing' | 'missed'): PlayoffBoard {
  const you = { projected: '2', playing: '3', missed: '8' }[which]
  const teams = new Map<string, BoardTeam>(Array.from({ length: 10 }, (_, i) => String(i + 1)).map((id) => [
    id, { id, name: `Team ${id}`, avatarUrl: null, record: null, seed: Number(id), isYou: id === you },
  ]))
  const ids = [...teams.keys()]
  const weekState = (): WeekState => 'upcoming'
  const common = { teams, weekState, scoreOf: () => null }
  const draw = (games: BoardGameInput[], advanceFromScores: boolean) => assembleBracket({ ...common, games, advanceFromScores })!
  const championship = draw(projectedGames(ids.slice(0, 6), 15, [1, 1, 1]), true)
  const consolation = draw(projectedGames(ids.slice(6), 15, [1, 1]), false)
  return {
    season: 2026, currentWeek: which === 'projected' ? 11 : 15, startWeek: 15, endWeek: 17, teamCount: 6,
    state: which === 'projected' ? 'projected' : 'live', published: which !== 'projected',
    championship, consolation, you: yourPathIn({ championship, consolation, you: teams.get(you)! }),
  }
}
