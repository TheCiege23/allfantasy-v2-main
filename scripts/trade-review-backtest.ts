import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { backtestTradeReviews, tradeReviewBacktestRow } from '@/lib/decision-os/trade/tradeReviewBacktest'
import { offseasonReviewSchema } from '@/lib/decision-os/trade/offseasonReview'

const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)

async function archivedReviews() {
  const { resolveDatabaseUrl } = await import('@/lib/env/database-url')
  const url = resolveDatabaseUrl() ?? process.env.DATABASE_URL
  const host = url ? new URL(url).hostname : null
  if (!host || option('confirm-host') !== host) throw new Error('Use --input=<file> or supply --confirm-host for the intended database.')
  const { prisma } = await import('@/lib/prisma')
  try {
    const rows = await prisma.$queryRaw<Array<{ sport: string; format: string; data: unknown }>>`
      SELECT DISTINCT ON (l."id", t."transactionId", c."data"->>'season')
        l."sport"::text AS sport, COALESCE(t."leagueFormat", l."leagueType", 'unknown') AS format, c."data"
      FROM "SportsDataCache" c
      JOIN "leagues" l ON l."id" = split_part(c."key", ':', 3)
      JOIN "LeagueTrade" t ON t."id" = split_part(c."key", ':', 4)
      WHERE c."key" LIKE 'trade-offseason-review:v1:%'
      ORDER BY l."id", t."transactionId", c."data"->>'season', t."id"
      LIMIT 25000
    `
    return rows.flatMap(({ sport, format, data }) => {
      const parsed = offseasonReviewSchema.safeParse(data)
      if (!parsed.success) return []
      const { original, season, value, capturedAt } = parsed.data
      if (!original?.completedAt) return []
      const rules = 'league-market'
      const window = String(season)
      return [tradeReviewBacktestRow.parse({
        sport, format, metric: 'market_value', unit: 'league value gap in percentage points', tradeAt: original.completedAt,
        prediction: { value: original.percentDiff, at: original.pricedAsOf ?? '', window,
          rules: original.basis === 'trade_date' && (original.book === 'league_live' || original.book === 'league_profile') ? rules : 'unverified-original' },
        actual: value ? { value: value.percentDiff, at: capturedAt, window, rules } : null,
      })]
    })
  } finally {
    await prisma.$disconnect()
  }
}

async function main() {
  const path = option('input')
  const records = path ? z.array(tradeReviewBacktestRow).parse(JSON.parse(await readFile(path, 'utf-8'))) : await archivedReviews()
  console.log(JSON.stringify({
    observations: records.length,
    coverage: path ? 'Supplied forecast and settled outcomes' : 'Archived market-value checkpoints',
    results: backtestTradeReviews(records),
  }, null, 2))
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
