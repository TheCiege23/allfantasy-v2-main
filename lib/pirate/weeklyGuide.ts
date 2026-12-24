import type { PirateDashboard } from '@/components/pirate/PirateHome'

type Team = PirateDashboard['rosters'][number]
type Player = Team['players'][number]
type Claim = PirateDashboard['claims'][number]
// Native redraft writes positions (FLEX, QB, UTIL) instead of the generic starter tag.
export function isStartingSlot(slot: string) {
  const key = slot.trim().toLowerCase()
  return Boolean(key) && !['bench','bn','be','ir','ir+','il','il+','il_plus','reserve','injured_reserve','taxi'].includes(key)
}
export const teamLabel = (team?: Team) => team?.teamName || team?.ownerName || 'Opponent'
export function samePicks(a: string[], b: string[]) {
  return a.length === b.length && a.every(id => b.includes(id))
}
export function myTask(c: Claim, id: string | null, now: number) {
  if (!id) return null
  const pick = c.status === 'awaiting_selection' && c.winnerRosterId === id
  const reply = (c.status === 'pending' && c.loserRosterId === id) || (c.status === 'countered' && c.winnerRosterId === id)
  const due = pick ? c.selectionDeadlineAt : c.deadlineAt
  if ((!pick && !reply) || (due && Date.parse(due) <= now)) return null
  return { label: pick ? 'Choose your steal' : 'Respond to offer', due }
}
export function reviewReasonFor(data: PirateDashboard, c: Claim, now: number) {
  if (c.status === 'transferred' && c.scoreCorrectionNeedsReversal) return 'Score changed'
  if (c.status === 'selection_expired') return 'Pick expired'
  // Only the newest week asks for a look. Older ones stay listed under Claims without nagging.
  if (c.missedSteal) return c.week >= data.week - 1 ? 'Missed pick' : null
  if (!['pending', 'countered', 'awaiting_selection'].includes(c.status)) return null
  if (c.status !== 'awaiting_selection' && c.deadlineAt && Date.parse(c.deadlineAt) < now - 15 * 60_000) return 'Transfer overdue'
  const ruling = data.lineupRulings?.find(r => r.claimId === c.id)
  if (ruling) return ruling.source === 'automatic' && ruling.decision === 'forfeit' ? 'Verify dropped locks' : null
  const evidence = data.lineupEvidence?.[c.id]
  if (evidence && ['legal', 'excused'].includes(evidence.decision)) return null
  if (evidence || data.lineupPreviews?.[c.id]?.issues.length) return 'Check lineup'
  return null
}

// The dashboard already has final scores. Never substitute a missing score with zero.
export function recentScore(data: PirateDashboard, player: Player, through: number) {
  const points = Object.entries(data.playerPresentation?.[player.playerId]?.weeks ?? {})
    .filter(([week]) => Number(week) <= through && Number(week) > through - 3)
    .map(([, w]) => w.points).filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
  return points.length ? { avg: points.reduce((a, b) => a + b, 0) / points.length, count: points.length } : null
}
export function protectionAdvice(data: PirateDashboard, team: Team) {
  const limit = data.protectionLimitForViewer ?? data.rules.protectionLimit
  return team.players.map(player => {
    const score = recentScore(data, player, data.week - 1)
    const starter = isStartingSlot(player.slotType)
    const thin = team.players.filter(p => p.position === player.position).length === 1
    const risk = thin ? 'Only ' + player.position + ' on your roster' : starter ? 'Losing a starter would open a lineup spot' : 'Depth at ' + player.position
    const form = score ? score.avg.toFixed(1) + ' pts per week · ' + score.count + (score.count === 1 ? ' result' : ' results') : 'No recent score'
    return { player, score, starter, thin, reason: risk + ' · ' + form }
  }).sort((a, b) => Number(b.starter) - Number(a.starter)
    || (b.score?.avg ?? -Infinity) - (a.score?.avg ?? -Infinity) || Number(b.thin) - Number(a.thin) || a.player.playerName.localeCompare(b.player.playerName))
    .slice(0, limit)
}

export function stealImpact(data: PirateDashboard, team: Team, incoming: Player, outgoing: Player | undefined, week: number) {
  const peers = team.players.filter(p => p.position === incoming.position)
  const starters = peers.filter(p => isStartingSlot(p.slotType) && p !== outgoing)
  const ref = starters.map(p => recentScore(data, p, week)?.avg).filter((v): v is number => v != null)
  const form = recentScore(data, incoming, week)
  const delta = form && ref.length ? form.avg - Math.min(...ref) : null
  const size = team.players.length + (outgoing ? 0 : 1)
  return { before: peers.length, after: peers.length + 1 - Number(outgoing?.position === incoming.position),
    delta, form, size, excess: data.league.rosterLimit > 0 ? Math.max(0, size - data.league.rosterLimit) : 0 }
}

export function balanceWatch(data: PirateDashboard) {
  const latest = Math.max(0, ...data.claims.filter(c => c.status === 'transferred').map(c => c.week))
  const first = Math.max(1, latest - 3)
  const moves = data.claims.filter(c => c.status === 'transferred' && !c.scoreCorrectionNeedsReversal && c.week >= first)
  const rows = data.rosters.map(team => {
    const wins = moves.filter(c => c.winnerRosterId === team.id)
    const lost = moves.filter(c => c.loserRosterId === team.id)
    return { team, wins: wins.length, weeks: new Set(wins.map(c => c.week)).size,
      net: wins.filter(c => !c.settledReturnPlayerId).length - lost.filter(c => !c.settledReturnPlayerId).length }
  }).sort((a,b) => b.weeks - a.weeks || b.net - a.net || b.wins - a.wins)
  return { rows, latest, first, total: moves.length, alert: rows.some(row => row.weeks >= 3 || row.net >= 3) }
}
