import { eliminationFormat } from './railMatchupMode'
export type State = 'playing' | 'bye' | 'out' | 'won' | 'advanced' | 'active'
export type Progress = { label: string; format: string; state: State; detail?: string }
export const progress = (format: string, label: string, state: State, detail?: string): Progress =>
  ({ format, label, state, ...(detail ? { detail } : {}) })

export function formatOf(l: {
  settings?: unknown; leagueType?: string | null; leagueVariant?: string | null; isDynasty?: boolean
  guillotineMode?: boolean | null; bestBallMode?: boolean | null
  bigBrotherConfig?: unknown; survivorConfig?: unknown; zombieConfig?: unknown
}) {
  const keys = [l.leagueVariant, l.leagueType].map(v => v?.toLowerCase().replace(/[ -]/g, '_'))
  if (l.bigBrotherConfig || keys.some(k => k === 'big_brother' || k === 'bigbrother')) return 'big_brother'
  if (l.zombieConfig || keys.includes('zombie')) return 'zombie'
  const elimination = eliminationFormat(l)
  if (elimination) return elimination
  if (keys.includes('survivor_guillotine')) return 'survivor_guillotine'
  if (l.survivorConfig || keys.includes('survivor')) return 'survivor'
  if (l.guillotineMode || keys.includes('guillotine')) return 'guillotine'
  if (l.bestBallMode || keys.includes('best_ball')) return 'best_ball'
  return keys.find(k => k && !['redraft', 'standard', 'default'].includes(k)) || (l.isDynasty ? 'dynasty' : 'redraft')
}

export const weekText = (week?: number | null) => week && week > 0 ? 'Week ' + week : undefined
export function out(format: string, detail?: string) {
  const word = format === 'guillotine' || format === 'survivor_guillotine' ? 'Chopped'
    : format === 'survivor' ? 'Voted Out' : format === 'big_brother' ? 'Evicted'
    : format === 'best_ball' ? 'Knocked Out' : 'Eliminated'
  return progress(format, word, 'out', detail)
}

export function survivor(p: { playerState: string; eliminatedWeek: number | null; hasImmunityThisWeek: boolean }) {
  const state = p.playerState.toLowerCase()
  if (state === 'survivor_winner') return progress('survivor', 'Sole Survivor', 'won')
  if (['eliminated', 'jury', 'voted_out', 'exile'].includes(state))
    return out('survivor', weekText(p.eliminatedWeek))
  if (state === 'active' && p.hasImmunityThisWeek) return progress('survivor', 'Immune', 'active')
  if (state === 'finalist') return progress('survivor', 'Finalist', 'playing')
  return null
}

export function tournament(status: string, round: number, phase: string) {
  const detail = 'Round ' + round
  if (status === 'eliminated') return out('tournament', detail)
  if (status === 'qualified' || status === 'advanced') return progress('tournament', 'Advanced', 'advanced', detail)
  if (status === 'champion') return progress('tournament', 'Champion', 'won')
  if (status === 'bubble' || status === 'wildcard_eligible') return progress('tournament', status === 'bubble' ? 'Bubble' : 'Wild Card', 'active', detail)
  return status === 'competing' && ['active', 'in_progress', 'live'].includes(phase)
    ? progress('tournament', detail, 'playing') : null
}

export type Game = {
  round: number; home: string | null; away: string | null; winner?: string | null
  bye?: boolean; bowl?: boolean; placement?: number; title?: boolean; active?: boolean
}
const ordinal = (n: number) => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th')
export function bracket(format: string, roster: string, games: Game[], current: number) {
  if (!roster || current < 1) return null
  const mine = games.filter(g => g.home === roster || g.away === roster)
    .sort((a, b) => b.round - a.round)
  const game = mine.find(g => g.round <= current)
  if (!game) return null
  const { round, bowl, winner, placement } = game
  const detail = 'Round ' + round
  if (game.bye) return round === current ? progress(format, 'Bye Week', 'bye') : progress(format, 'Advanced', 'advanced', detail)
  // An empty slot may still be waiting for the previous game to finish.
  if (!game.home || !game.away || game.home === game.away) return null
  if (winner && winner !== game.home && winner !== game.away) return null
  const title = game.title || placement === 1
  if (winner) {
    if (placement && placement > 1) return progress(format, ordinal(placement + Number(winner !== roster)) + ' Place', 'out')
    if (winner !== roster) return bowl ? progress(format, 'Bowl Out', 'out', detail) : out(format, detail)
    if (title) return progress(format, bowl ? 'Bowl Winner' : 'Champion', 'won')
    return progress(format, 'Advanced', 'advanced', detail)
  }
  if (round !== current && !game.active) return null
  const label = placement && placement > 1 ? ordinal(placement) + ' Place'
    : title ? (bowl ? 'Bowl Final' : 'Championship')
    : (bowl ? 'Bowl ' : '') + ordinal(round) + ' Round'
  return progress(format, label, 'playing')
}

// A score gap alone cannot establish that the commissioner cleared this team.
export function commissionerRemoval(games: unknown, actions: unknown, id: string, owner: string, week: number) {
  if (!Array.isArray(games) || !Array.isArray(actions)) return false
  const players = games.find(m => String(m?.roster_id) === id)?.players
  if (!Array.isArray(players) || !players.length) return false
  return actions.some(t => {
    const drops = record(t?.drops)
    return t?.type === 'commissioner' && t.status === 'complete' && t.leg === week &&
      t.creator && t.creator !== owner && Array.isArray(t.roster_ids) && t.roster_ids.length === 1 &&
      String(t.roster_ids[0]) === id && !Object.keys(record(t.adds)).length &&
      players.every(player => String(drops[player]) === id)
  })
}

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
export function sleeperBracket(format: string, roster: string, raw: unknown, bowl: boolean, current: number) {
  if (!Array.isArray(raw) || !roster || current < 1) return null
  const games = raw.map(value => {
    const g = record(value)
    return { round: Number(g.r ?? g.round), home: String(g.t1 ?? g.team1 ?? ''), away: String(g.t2 ?? g.team2 ?? ''),
      winner: String(g.w ?? g.winner ?? ''), placement: Number(g.p ?? g.placement) || undefined, bowl,
      fromHome: g.t1_from ?? g.team1From, fromAway: g.t2_from ?? g.team2From }
  }).filter(g => g.round > 0)
  const mine = games.filter(g => g.home === roster || g.away === roster)
  // A direct seed in round two, never the winner of an earlier fixture.
  if (current === 1 && !mine.some(g => g.round === 1) &&
      mine.some(g => g.round === 2 && !(g.home === roster ? g.fromHome : g.fromAway)) &&
      games.some(g => g.round === 1)) return progress(format, 'Bye Week', 'bye')
  return bracket(format, roster, games, current)
}

type Standing = { wins: number; losses: number; ties: number }

export function seasonRecord(team: Standing) {
  return team.wins + team.losses + team.ties > 0
    ? [team.wins, team.losses, ...(team.ties ? [team.ties] : [])].join('-') : ''
}

// A team can empty its roster for other reasons. Require prior participation,
// a completed field, and a continuing score cutoff before inferring a chop.
export function scoreCutoff(rows: { week: number; rosterId: string; pointsFor: number }[], id: string, week: number) {
  const past = rows.filter(r => r.week < week)
  const last = Math.max(0, ...past.filter(r => r.rosterId === id && r.pointsFor > 0).map(r => r.week))
  if (!last) return null
  const field = past.filter(r => r.week === last && r.pointsFor > 0)
  const me = field.find(r => r.rosterId === id)
  if (!me || field.length < 2 || new Set(field.map(r => r.rosterId)).size !== field.length) return null
  for (let w = last + 1; w < week; w++) {
    if (!past.some(r => r.week === w && r.rosterId === id && r.pointsFor === 0) ||
        !past.some(r => r.week === w && r.pointsFor > 0)) return null
  }
  return { last, lowest: field.every(r => r === me || r.pointsFor > me.pointsFor) }
}
