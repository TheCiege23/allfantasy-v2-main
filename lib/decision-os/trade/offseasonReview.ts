import { z } from 'zod'
import type { TradeGradeView } from './tradeGrade'

export const offseasonPickSchema = z.object({
  side: z.enum(['give', 'get']),
  label: z.string(),
  player: z.string().nullable(),
  value: z.number().finite().nullable().optional(),
  status: z.enum(['drafted', 'future', 'rerouted', 'unavailable']),
})

export const offseasonReviewSchema = z.object({
  version: z.literal(1),
  season: z.number().int(),
  capturedAt: z.string().datetime(),
  value: z.object({
    letter: z.string(),
    partnerLetter: z.string(),
    percentDiff: z.number().finite(),
    give: z.number().finite(),
    get: z.number().finite(),
    basis: z.string().nullable(),
  }).nullable(),
  reason: z.string().nullable(),
  original: z.object({ letter: z.string(), percentDiff: z.number().finite(), basis: z.enum(['trade_date', 'first_graded']).nullable(),
    pricedAsOf: z.string().nullable(), completedAt: z.string().nullable(), book: z.string().nullable() }).optional(),
  picks: z.array(offseasonPickSchema),
})

export type OffseasonPick = z.infer<typeof offseasonPickSchema>
export type OffseasonReview = z.infer<typeof offseasonReviewSchema>

export function offseasonReviewFor(input: {
  season: number
  now: Date
  grade: TradeGradeView | null
  original?: TradeGradeView | null
  picks: OffseasonPick[]
}): OffseasonReview {
  const { grade, picks } = input
  const unknown = picks.some(({ status }) => status === 'rerouted' || status === 'unavailable')
  const market = grade?.graded ? grade.market ?? grade : null
  const value = !unknown && market && [market.percentDiff, market.giveValue, market.getValue].every(Number.isFinite)
    ? { letter: market.letter, partnerLetter: market.partnerLetter, percentDiff: market.percentDiff,
      give: market.giveValue, get: market.getValue, basis: grade?.basis ?? null }
    : null
  const original = input.original?.graded && input.original.frozenAt ? input.original : null
  return {
    version: 1,
    season: input.season,
    capturedAt: input.now.toISOString(),
    value,
    reason: unknown ? 'A used or transferred pick could not be credited to the recipient.'
      : value ? null : grade && !grade.graded ? grade.reason : 'Current league values are missing.',
    ...(original ? { original: {
      letter: original.market?.letter ?? original.letter, percentDiff: original.market?.percentDiff ?? original.percentDiff,
      basis: original.frozenBasis ?? null, pricedAsOf: original.pricedAsOf ?? null,
      completedAt: original.tradeAt ?? null, book: original.pricedBook ?? null,
    } } : {}),
    picks,
  }
}
