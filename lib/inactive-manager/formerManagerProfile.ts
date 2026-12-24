import { MAX_FAAB_BUDGET } from '@/lib/waiver-wire/faabBudgetLimit'
import { z } from 'zod'

/** Written to the league's audit log when a manager's seat is emptied: who left, and when. */
export const FORMER_MANAGER_RELEASE_ACTION = 'chimmy.former_manager_seat_released'

const history = z.object({
  lineupWeeks: z.number().int().min(0).max(60),
  preferredStarters: z.array(z.string().min(1).max(128)).max(30),
  waiverClaims: z.number().int().min(0).max(80),
  medianBid: z.number().finite().min(0).max(MAX_FAAB_BUDGET).nullable(),
  completedTrades: z.number().int().min(0).max(50),
  preferredTradePositions: z.array(z.string().regex(/^[A-Z0-9\/-]{1,12}$/)).max(3),
})

export type FormerManagerHistory = z.infer<typeof history>

export function readFormerManagerHistory(raw: unknown): FormerManagerHistory | undefined {
  const result = history.safeParse(raw)
  return result.success ? result.data : undefined
}

/** A nudge toward the last manager's regulars, never more than half a point: a clearly better player still starts. */
export function formerLineupProjection(history: FormerManagerHistory | undefined, playerId: string, points: number | null) {
  if (points == null || points <= 0 || !history?.preferredStarters.includes(playerId)) return points
  return points + Math.min(0.5, points * 0.025)
}
