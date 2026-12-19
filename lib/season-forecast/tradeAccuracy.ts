import 'server-only'
import { prisma } from '@/lib/prisma'
import { letterHeld, tradeLedgerRow } from '@/lib/decision-os/trade/tradeLedger'
import { TRADE_CONFIDENCE_MIN_SAMPLE } from '@/lib/decision-os/trade/letterCalibration'
import { placePlayerIds, readPprByWeek } from '@/lib/chimmy-outcomes/ledgerGrading'

type Receipt = {
  policy: string
  receipt: unknown
  week: number | null
  awaitingProcessing?: boolean
  linked: boolean
  completed: boolean
}
type Deal = { policy: string; letter: string; week: number; completed: boolean; get: string[]; give: string[] }

export function eligibleDeal(r: Receipt, finished: number[]): Deal | null {
  if (!r.week || !finished.includes(r.week) || (r.linked && !r.completed)) return null
  const row = tradeLedgerRow({ receipt: r.receipt, isTrade: r.linked, surface: null, fromWeek: r.week })
  if ('skip' in row || row.format !== 'redraft' || row.nonPlayerAssets ||
    !row.getPlayerIds.length || !row.givePlayerIds.length) return null
  return { policy: r.policy, letter: row.letter, week: r.week, completed: r.completed,
    get: row.getPlayerIds, give: row.givePlayerIds }
}

/** First full week after processing a deal or saving a scenario. Missing player lines are unknown, never zero. */
export function tradeScorecard(deals: Deal[], ids: Map<string, string>, feed: Map<string, Map<number, number>>) {
  const groups = new Map<string, {
    policy: string; letter: string; completed: boolean; held: number; missed: number; neutral: number; missing: number
  }>()
  for (const deal of deals) {
    const { policy, letter, completed } = deal
    const key = JSON.stringify([policy, letter, completed])
    const bucket = groups.get(key) ?? { policy, letter, completed, held: 0, missed: 0, neutral: 0, missing: 0 }
    groups.set(key, bucket)
    const players = [...deal.get, ...deal.give].map(id => ids.get(id))
    const points = players.map(id => id ? feed.get(id)?.get(deal.week) : undefined)
    if (new Set(players).size !== players.length || !points.every((n): n is number => Number.isFinite(n))) {
      bucket.missing++
      continue
    }
    const net = points.reduce((sum, p, i) => sum + (i < deal.get.length ? p : -p), 0)
    const held = letterHeld(letter, Math.round(net * 100) / 100)
    if (held == null) bucket.neutral++
    else if (held) bucket.held++
    else bucket.missed++
  }
  return [...groups.values()].map(g => ({
    ...g, decided: g.held + g.missed,
    heldPct: g.completed && g.held + g.missed >= TRADE_CONFIDENCE_MIN_SAMPLE
      ? Number((100 * g.held / (g.held + g.missed)).toFixed(1)) : null,
  }))
}

/** Reconcile every saved evaluation once. A linked receipt can be waiting,
 * excluded, or have a measurable full week. Unlinked scenarios stay separate. */
export function tradeCoverage(receipts: Receipt[], finished: number[]) {
  const totals = { scenarios: 0, pending: 0, excluded: 0, noPeriod: 0, waiting: 0, unsupported: 0, eligible: 0 }
  for (const r of receipts) {
    if (!r.linked) totals.scenarios++
    else if (r.awaitingProcessing) totals.pending++
    else if (!r.completed) totals.excluded++
    else if (r.week == null) totals.noPeriod++
    else if (!finished.includes(r.week)) totals.waiting++
    else if (!eligibleDeal(r,finished)) totals.unsupported++
    else totals.eligible++
  }
  return totals
}

export async function readTradeAccuracy(season: number, finished: number[], now: Date) {
  const receipts = await prisma.$queryRaw<Receipt[]>`
    WITH weeks AS (
      SELECT week,min("startTime") AS kickoff FROM "SportsGame"
      WHERE sport='NFL' AND season=${season} AND "seasonType"='regular' AND week BETWEEN 1 AND 18
      GROUP BY week
    ), first_calls AS (
      SELECT DISTINCT ON (s."leagueId",s."tradeId",CASE WHEN s."tradeId" IS NULL THEN coalesce(s."inputHash",s.id) END)
        s."capturedAt",s."evaluationReceipt" AS receipt,s."policyVersion" AS policy,
        s."tradeId" IS NOT NULL AS linked,
        CASE WHEN s."tradeId" IS NULL THEN s."capturedAt"
          WHEN t.status IN ('completed','processed') AND t."processedAt"<=${now}
            AND ((t."acceptedAt">s."capturedAt" AND t."processedAt">=t."acceptedAt")
              OR (t."reviewType"='instant' AND t."acceptedAt" IS NULL AND t."processedAt">s."capturedAt"))
            AND t."cancelledAt" IS NULL AND t."rejectedAt" IS NULL THEN t."processedAt" END AS effective,
        coalesce(t."acceptedAt">s."capturedAt" AND t."acceptedAt"<=${now}
          AND t."processedAt" IS NULL AND t."cancelledAt" IS NULL AND t."rejectedAt" IS NULL
          AND t.status IN ('accepted','awaiting_commissioner','awaiting_votes','scheduled','processing'),false) AS "awaitingProcessing"
      FROM trade_decision_snapshots s JOIN leagues l ON l.id=s."leagueId"
      LEFT JOIN af_league_trades t ON t.id=s."tradeId" AND t."leagueId"=l.id
      WHERE l.sport='NFL' AND l.season=${season} AND s."capturedAt"<${now}
        AND s."capturedAt">=${new Date(Date.UTC(season,7,1))}
        AND s."evaluationReceipt"#>>'{grade,leagueType,type}'='redraft'
      ORDER BY s."leagueId",s."tradeId",CASE WHEN s."tradeId" IS NULL THEN coalesce(s."inputHash",s.id) END,s."capturedAt",s.id
    )
    SELECT policy,receipt,linked,"awaitingProcessing",linked AND effective IS NOT NULL AS completed,
      (SELECT week FROM weeks WHERE kickoff>f.effective ORDER BY kickoff LIMIT 1) AS week
    FROM first_calls f ORDER BY f."capturedAt"`
  const deals = receipts.flatMap(r => {
    const d = eligibleDeal(r, finished)
    return d ? [d] : []
  })
  const ids = await placePlayerIds([...new Set(deals.flatMap(d => [...d.give, ...d.get]))])
  const feed = await readPprByWeek(season, [...new Set(ids.values())])
  const coverage = tradeCoverage(receipts, finished)
  const byLetter = tradeScorecard(deals, ids, feed)
  const accounted = byLetter.filter(g => g.completed).reduce((n,g) => n+g.decided+g.neutral+g.missing,0)
  if (accounted !== coverage.eligible) throw new Error('Unbalanced trade outcomes')
  return { sport: 'NFL', format: 'redraft', receipts: receipts.length, eligible: deals.length,
    awaitingProcessing: coverage.pending, awaitingPeriod: coverage.waiting,
    completed: coverage.eligible, coverage, byLetter }
}
