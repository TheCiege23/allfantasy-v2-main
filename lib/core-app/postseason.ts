import { storedBracketGames, type SleeperBracketGame } from '@/lib/league-import/sleeper/bracketPlacements'
import { sleeperBracketStatus, type PlayoffBracketStatus } from './playoffBracketStatus'

export type Game = {
  id?: string
  sources?: string[]
  placement?: number | null
  round: number
  label: string
  teams: { name: string; seed?: number | null; winner?: boolean; mine?: boolean; score?: number | null }[]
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

export function warPlan(data: Postseason) {
  const { status, week, start, spots, seed } = data
  if (status === 'champion') return ['Championship won', 'Review expiring roster decisions.', 'Protect your core and inventory rookie picks.']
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
