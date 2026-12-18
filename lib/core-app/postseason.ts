import { storedBracketGames, type SleeperBracketGame } from '@/lib/league-import/sleeper/bracketPlacements'
import { sleeperBracketStatus, type PlayoffBracketStatus } from './playoffBracketStatus'

export type Game = {
  id?: string
  complete?: boolean
  bye?: boolean
  sources?: string[]
  placement?: number | null
  round: number
  label: string
  teams: { source?: string; result?: 'win' | 'loss'; name: string; seed?: number | null; winner?: boolean; mine?: boolean; score?: number | null }[]
}
export type Postseason = {
  championship: Game[]
  consolation: Game[]
  status: PlayoffBracketStatus | null
  deadline: number | null
  week: number | null
  spots: number | null
  start: number | null
  seed: number | null
}

export function importedBrackets(structure: unknown, names: Map<string, string>, mine: string | null) {
  const data = structure as { losersBracket?: unknown } | null
  const upper = storedBracketGames(structure)
  const lower = storedBracketGames({ winnersBracket: data?.losersBracket })
  const games = (rows: SleeperBracketGame[], title: boolean): Game[] => rows.map(g => {
    const team = (id: number | null | undefined, from: SleeperBracketGame['t1_from']) => ({
      name: id != null ? names.get(String(id)) ?? 'Roster ' + id :
        from?.w != null ? 'Winner of game ' + from.w : from?.l != null ? 'Loser of game ' + from.l : 'To be decided',
      ...(id == null && from?.w != null ? { source: String(from.w), result: 'win' as const } :
        id == null && from?.l != null ? { source: String(from.l), result: 'loss' as const } : {}),
      mine: id != null && String(id) === mine,
      winner: id != null && id === g.w,
    })
    const name = g.p === 1 ? (title ? 'Championship final' : 'Consolation final') : g.p ? 'Place ' + g.p : ''
    const sources = [g.t1_from, g.t2_from].flatMap(from => {
      const source = from?.w ?? from?.l
      return source == null ? [] : [String(source)]
    })
    return { id: g.m == null ? undefined : String(g.m), sources, placement: g.p, round: g.r ?? 1, label: ['Game ' + (g.m ?? '–'), name].filter(Boolean).join(' · '),
      teams: [team(g.t1, g.t1_from), team(g.t2, g.t2_from)] }
  })
  const consolation = lower.some(g => mine != null && [g.t1, g.t2].some(id => String(id) === mine))
  return {
    championship: games(upper, true),
    consolation: games(lower, false),
    status: mine ? sleeperBracketStatus(Number(mine), upper) ?? (consolation ? 'eliminated' as const : null) : null,
  }
}

// A title elimination can coexist with an active consolation or placement game.
function activeGame(games: Game[]) {
  const latest = games.filter(g => g.teams.some(t => t.mine)).sort((a, b) => b.round - a.round)[0]
  return latest && !latest.complete && !latest.teams.some(t => t.winner) ? latest : null
}

function pathAfter(game: Game, games: Game[]) {
  if (!game.id) return ''
  return (['win', 'loss'] as const).flatMap(result => {
    const next = games.find(g => g.round > game.round && g.teams.some(t => t.source === game.id && t.result === result))
    if (!next) return []
    const other = next.teams.find(t => t.source !== game.id)
    const opponent = other && other.name !== 'To be decided' ? ' vs ' + other.name : ''
    return [(result === 'win' ? 'Win' : 'Loss') + ' → ' + next.label + opponent + '.']
  }).join(' ')
}

export function warPlan(data: Postseason) {
  const { status, week, start, spots, seed } = data
  if (status === 'champion') return ['Championship won', 'Review expiring roster decisions.', 'Protect your core and inventory rookie picks.']
  const lower = activeGame(data.consolation)
  const game = lower ?? activeGame(data.championship)
  if (game) {
    const placement = game.placement && game.placement > 1
    const draw = lower ? 'Consolation' : placement || status === 'eliminated' ? 'Placement' : 'Championship'
    const stage = placement ? 'Place ' + game.placement : game.placement === 1 || (!lower && status === 'contention') ? 'Final' : 'Round ' + game.round
    const opponent = game.teams.find(t => !t.mine)?.name
    const bye = game.bye
    const pending = !opponent || opponent === 'To be decided'
    const path = pathAfter(game, lower ? data.consolation : data.championship)
    return [
      draw + ' · ' + stage + (bye ? ' · Bye' : pending ? ' · Opponent pending' : ' vs ' + opponent),
      bye ? 'Check injuries and upcoming matchups before your next game.' :
        'Fill empty slots and check injury reports. Keep a backup ready for each questionable starter before lock.',
      lower || placement || status === 'eliminated'
        ? 'Cover starting gaps from your bench first. Favor young waiver options worth keeping next season.'
        : 'Prioritize players who can start this round and cover your highest-risk positions.',
      path || (lower || placement ? 'Check placement rules before assuming how this result affects rookie draft order.' :
        'Check the bracket for results and confirmed pairings.'),
    ]
  }
  if (status === 'eliminated') return ['Build for next season', 'Set a legal lineup for remaining games and check consolation rules.', 'Review rookie picks, taxi eligibility and young waiver targets before cutting depth.']
  if (status === 'clinched') return ['Playoff berth secured', 'Check your bye and next opponent before spending waiver budget.', 'Cover injuries and late kickoffs on your playoff roster.']
  if (status === 'competing' || status === 'contention') return [
    status === 'contention' ? 'Win the championship' : 'Advance this round',
    'Replace unavailable starters and keep a late-game flex option.',
    'Use remaining waiver budget on immediate starters and backups for your highest-risk positions.',
  ]
  if (week && start && week >= start) return ['Confirm your playoff path', 'Check the bracket before assuming a bye or elimination.', 'Set your lineup while playoff results are pending.']
  return [seed && spots ? 'Seed #' + seed + ' · Top ' + spots + ' qualify' : 'Prepare for the next matchup',
    'Check the standings and tiebreakers, then fill every starting slot.',
    'Compare available replacements with your bench before spending waiver budget.']
}
