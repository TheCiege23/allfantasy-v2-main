import { z } from 'zod'

const dimension = z.enum(['lineup', 'category', 'playoffs', 'pick_slot', 'market_value'])
const measured = z.object({ value: z.number().finite(), at: z.string(), window: z.string().min(1), rules: z.string().min(1) })
export const tradeReviewBacktestRow = z.object({
  sport: z.string().min(1),
  format: z.string().min(1),
  metric: dimension,
  unit: z.string().min(1),
  tradeAt: z.string(),
  prediction: measured,
  actual: measured.nullable(),
})

type BacktestRow = z.infer<typeof tradeReviewBacktestRow>
type Summary = { measured: number; withheld: number; absoluteError: number; squaredError: number; directionMatches: number }

function beforeTrade(priceAt: string, tradedAt: number) {
  const time = Date.parse(priceAt)
  // Day-only archives do not prove what time that day's quote was published.
  return Number.isFinite(time) && (/^\d{4}-\d{2}-\d{2}$/.test(priceAt) ? time + 86_400_000 <= tradedAt : time <= tradedAt)
}

export function backtestTradeReviews(records: readonly BacktestRow[]) {
  const groups = new Map<string, Summary>()
  const round = (number: number) => Math.round(number * 10_000) / 10_000
  for (const { sport, format, metric, unit, tradeAt, prediction, actual } of records) {
    const key = [sport.toUpperCase(), format, metric, unit].join(' · ')
    const row = groups.get(key) ?? { measured: 0, withheld: 0, absoluteError: 0, squaredError: 0, directionMatches: 0 }
    groups.set(key, row)
    const traded = Date.parse(tradeAt)
    if (!actual || !beforeTrade(prediction.at, traded) || !(Date.parse(actual.at) > traded) ||
      prediction.window !== actual.window || prediction.rules !== actual.rules ||
      (metric === 'playoffs' && (prediction.value < 0 || prediction.value > 1 || ![0, 1].includes(actual.value)))) {
      row.withheld++
      continue
    }
    const error = prediction.value - actual.value
    row.measured++
    row.absoluteError += Math.abs(error)
    row.squaredError += error ** 2
    const predicted = metric === 'playoffs' ? Number(prediction.value >= 0.5)
      : metric === 'pick_slot' ? Math.round(prediction.value) : Math.sign(prediction.value)
    const observed = metric === 'playoffs' || metric === 'pick_slot' ? actual.value : Math.sign(actual.value)
    row.directionMatches += Number(predicted === observed)
  }
  return [...groups].sort(([left], [right]) => left.localeCompare(right)).map(([group, row]) => ({
    group, measured: row.measured, withheld: row.withheld,
    meanAbsoluteError: row.measured ? round(row.absoluteError / row.measured) : null,
    meanSquaredError: row.measured ? round(row.squaredError / row.measured) : null,
    directionMatchRate: row.measured ? round(row.directionMatches / row.measured) : null,
  }))
}
