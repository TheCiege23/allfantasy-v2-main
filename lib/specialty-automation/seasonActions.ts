import { z } from 'zod'
import { CROWN_PENALTY_PLAYERS } from '@/lib/trade-intel/kingOfTheHill'

const id = z.string().trim().min(1).max(64)
const week = z.number().int().min(1).max(18)
const season = z.number().int().min(2000).max(2100)
export const seasonAction = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('cap_expiration'), season }).strict(),
  z.object({ kind: z.literal('cap_rollover'), season }).strict(),
  z.object({ kind: z.literal('cap_advance'), season }).strict(),
  z.object({ kind: z.literal('devy_sync'), season, expireRights: z.boolean() }).strict(),
  z.object({ kind: z.literal('crown_release'), season, week, rule: z.literal('top_three_to_waivers') }).strict(),
  z.object({ kind: z.literal('vampire_swap'), season, week, vampireRosterId: id, opponentRosterId: id,
    takePlayerId: id, givePlayerId: id, rule: z.literal('same_position_on_win') }).strict(),
  z.object({ kind: z.literal('royal_standings'), season, rule: z.literal('weighted_finish'),
    legs: z.array(z.object({ leagueId: id, weight: z.number().int().min(1).max(100) }).strict()).min(2).max(7) }).strict(),
])
export type SeasonAction = z.infer<typeof seasonAction>
export const scheduleRequest = z.object({
  scheduledFor: z.string().datetime({ offset: true }), action: seasonAction,
}).strict()

export class ReviewRequired extends Error {}

export function requireEvidence(value: unknown, reason: string): asserts value {
  if (!value) throw new ReviewRequired(reason)
}

export function actionKey(leagueId: string, action: SeasonAction, scheduledFor: Date) {
  const period = 'week' in action ? action.week : action.kind === 'devy_sync' ? scheduledFor.toISOString().slice(0, 10) : 'season'
  return JSON.stringify(['season-action', leagueId, action.season, action.kind, period])
}

type Finish = { userId: string | null; finalRank: number | null }
export function royalStandings(legs: { sport: string; weight: number; finishes: Finish[] }[]) {
  const totals = new Map<string, number>()
  requireEvidence(legs.length >= 2 && new Set(legs.map(l => l.sport)).size === legs.length, 'Distinct sports required')
  const size = legs[0]!.finishes.length
  for (const [index, leg] of legs.entries()) {
    const { finishes, weight } = leg
    requireEvidence(size >= 2 && finishes.length === size && new Set(finishes.map(f => f.userId)).size === size &&
      new Set(finishes.map(f => f.finalRank)).size === size, 'Incomplete or ambiguous finishing order')
    for (const { userId, finalRank } of finishes) {
      requireEvidence(userId && (index === 0 || totals.has(userId)) && finalRank != null &&
        Number.isInteger(finalRank) && finalRank >= 1 && finalRank <= size, 'Unmatched manager or invalid rank')
      totals.set(userId, (totals.get(userId) ?? 0) + weight * (size + 1 - finalRank))
    }
  }
  const ranking = [...totals].map(([userId, points]) => ({ userId, points })).sort((a, b) => b.points - a.points)
  requireEvidence(new Set(ranking.map(r => r.points)).size === size, 'Tied Royal standings need commissioner review')
  return ranking
}

export function crownDrops(lines: { playerId: string; points: number; isFinalized: boolean }[], active: string[]) {
  const n = CROWN_PENALTY_PLAYERS
  requireEvidence(lines.length >= n && lines.length === active.length && new Set(lines.map(l => l.playerId)).size === active.length &&
    lines.every(l => l.isFinalized && Number.isFinite(l.points) && active.includes(l.playerId)), 'Incomplete final box or changed roster')
  const sorted = [...lines].sort((a, b) => b.points - a.points)
  requireEvidence(sorted[n - 1]!.points !== sorted[n]?.points, 'Tied release boundary')
  return sorted.slice(0, n).map(l => l.playerId)
}
