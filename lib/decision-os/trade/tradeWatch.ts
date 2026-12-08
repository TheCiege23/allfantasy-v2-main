import { z } from 'zod'
import type { TradeAdvice } from './tradeAdvice'
import type { TradeGradeView } from './tradeGrade'

export const watchTradeRef = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('af'), tradeId: z.string().min(1).max(128) }),
  z.object({ kind: z.literal('redraft'), proposalId: z.string().min(1).max(128) }),
  z.object({ kind: z.literal('provider'), provider: z.enum(['sleeper', 'espn', 'yahoo']), providerTradeId: z.string().min(1).max(128) }),
])
const metric = z.number().finite().nullable()
const sampleSchema = z.object({
  action: z.string(), value: metric, lineup: metric, playoff: metric, campus: metric, roto: metric,
  picks: z.array(z.object({ name: z.string(), value: metric })),
  injuries: z.array(z.object({ key: z.string(), name: z.string(), status: z.string() })).nullable().optional(),
})
export const tradeWatchSchema = z.object({
  userId: z.string(), leagueId: z.string(), trade: watchTradeRef,
  state: z.enum(['watching', 'closed']),
  startedAt: z.string().datetime(), checkedAt: z.string().datetime(),
  sample: sampleSchema, baseline: sampleSchema.optional(), changes: z.array(z.string()),
})
export type TradeWatch = z.infer<typeof tradeWatchSchema>
type Sample = z.infer<typeof sampleSchema>

export function tradeWatchSample(advice: TradeAdvice, grade: TradeGradeView, injuries?: Sample['injuries']): Sample {
  const team = advice.you
  return {
    action: advice.action, value: advice.leagueValuePct, ...(injuries === undefined ? {} : { injuries }), lineup: team?.lineup?.missingProjectionCount ? null : team?.lineup?.delta ?? null,
    playoff: team?.season?.offerPlayoffPct ?? null,
    campus: team?.divisionForecasts?.find(({ division }) => division === 'Campus')?.offerPlayoffPct ?? null,
    roto: team?.roto?.delta ?? null,
    picks: grade.graded ? grade.lines.filter(({ assetKind }) => assetKind === 'pick').map(({ name, leagueValue }) => ({ name, value: leagueValue })) : [],
  }
}

export function tradeWatchChanges(before: Sample, after: Sample) {
  const changed: string[] = []
  if (before.action !== after.action) changed.push(`Recommendation changed from ${before.action} to ${after.action}.`)
  const check = (label: string, a: number | null, b: number | null, minimum: number, unit = '') => {
    if (a === b) return
    if (a == null || b == null) changed.push(`${label} is ${b == null ? 'now unavailable' : 'now available'}.`)
    else if (Math.abs(b - a) >= minimum) changed.push(`${label} changed from ${a}${unit} to ${b}${unit}.`)
  }
  check('League value gap', before.value, after.value, 5, '%')
  check('Projected lineup change', before.lineup, after.lineup, 1)
  check('Projected playoff chance after the trade', before.playoff, after.playoff, 3, '%')
  check('Projected Campus playoff chance after the trade', before.campus, after.campus, 3, '%')
  check('Projected roto standings impact', before.roto, after.roto, 1)
  if (before.picks.length !== after.picks.length) changed.push('Draft-pick pricing coverage changed.')
  else for (const [index, pick] of after.picks.entries()) {
    const previous = before.picks[index]!
    if (previous.name !== pick.name) changed.push('A draft-pick quote changed.')
    else check(`Value of ${pick.name}`, previous.value, pick.value, Math.max(1, (previous.value ?? 0) * 0.1))
  }
  if (before.injuries && after.injuries) {
    const known = new Map(before.injuries.map((player) => [player.key, player]))
    const current = new Map(after.injuries.map((player) => [player.key, player]))
    for (const [key, { name, status }] of current) {
      if (known.get(key)?.status !== status) changed.push(`${name} is now listed as ${status}.`)
    }
  }
  return [...new Set(changed)]
}
