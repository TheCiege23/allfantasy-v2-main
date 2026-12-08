import 'server-only'

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { checkLeagueCommissionerEntitlement } from '@/lib/integrity/leagueEntitlement'
import { readCompletedYahooTrade } from './completedYahooTrades'
import { scanTradeForCollusion } from '@/lib/integrity/CollusionDetectionEngine'

/** Long enough to outlive any season; the row is a "this trade was scanned" marker, not a lock. */
const SCANNED_MARKER_MS = 400 * 24 * 60 * 60 * 1000

export function importedTradeScanMarkerKey(leagueId: string, providerTradeId: string, provider: 'sleeper' | 'yahoo' = 'sleeper'): string {
  return `integrity-collusion-scan:${leagueId}:${provider}:${providerTradeId}`
}

export type ImportedTradeScanDeps = {
  entitled: (leagueId: string) => Promise<boolean>
  /** True when the stored trade ledger holds this trade as completed for this AF league. */
  onLedger: (leagueId: string, providerTradeId: string) => Promise<boolean>
  claim: (key: string) => Promise<boolean>
  release: (key: string) => Promise<void>
  scan: (leagueId: string, providerTradeId: string) => Promise<unknown>
}

const defaultDeps: ImportedTradeScanDeps = {
  entitled: checkLeagueCommissionerEntitlement,
  onLedger: async (leagueId, providerTradeId) =>
    Boolean(
      await prisma.providerTradeOffer.findFirst({
        where: { leagueId, provider: 'sleeper', providerTradeId, status: 'accepted' },
        select: { id: true },
      }),
    ),
  claim: async (lockKey) => {
    try {
      await prisma.automationLock.create({
        data: { lockKey, owner: 'integrity-collusion-scan', expiresAt: new Date(Date.now() + SCANNED_MARKER_MS) },
      })
      return true
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return false
      throw e
    }
  },
  release: async (lockKey) => {
    await prisma.automationLock.delete({ where: { lockKey } }).catch(() => undefined)
  },
  scan: (leagueId, providerTradeId) =>
    scanTradeForCollusion(leagueId, providerTradeId, { kind: 'provider', provider: 'sleeper', providerTradeId }),
}

export type ImportedTradeScanResult = { scanned: number; skipped: number; failed: number }

/**
 * The post-trade collusion scan for IMPORTED Sleeper leagues — the same review, the same flags and the
 * same commissioner alert a league created in AllFantasy gets when a trade settles.
 *
 * Called by the Sleeper trade sweep (lib/trade-intel/tradeNotifyService.ts) with the trades it has just
 * seen complete, after it has written them to the trade ledger the review reads. A Sleeper league
 * imported by three people is three AF leagues; each is scanned only when its OWN owner has AF
 * Commissioner, because the flag and the alert belong to that copy.
 *
 * ⚠ ONCE PER TRADE PER LEAGUE, BY MARKER. A scan can ask the model for a note, and the sweep can
 * report a completion again after a delivery retry. The marker is claimed only once the trade is on the
 * ledger (a scan before that would review nothing and never retry), and released if the scan throws.
 *
 * Never throws: trade alerts must not be lost to an integrity scan.
 */
export async function scanCompletedImportedTrades(
  args: { leagueIds: readonly string[]; providerTradeIds: readonly string[] },
  deps: Partial<ImportedTradeScanDeps> = {},
): Promise<ImportedTradeScanResult> {
  const d = { ...defaultDeps, ...deps }
  const out: ImportedTradeScanResult = { scanned: 0, skipped: 0, failed: 0 }
  if (args.providerTradeIds.length === 0) return out

  for (const leagueId of new Set(args.leagueIds)) {
    const entitled = await d.entitled(leagueId).catch(() => false)
    if (!entitled) {
      out.skipped += args.providerTradeIds.length
      continue
    }
    for (const providerTradeId of new Set(args.providerTradeIds)) {
      const key = importedTradeScanMarkerKey(leagueId, providerTradeId)
      try {
        if (!(await d.onLedger(leagueId, providerTradeId)) || !(await d.claim(key))) {
          out.skipped += 1
          continue
        }
      } catch (error) {
        out.failed += 1
        console.error('[integrity] imported trade scan could not start', { leagueId, providerTradeId, error })
        continue
      }
      try {
        await d.scan(leagueId, providerTradeId)
        out.scanned += 1
      } catch (error) {
        await d.release(key)
        out.failed += 1
        console.error('[integrity] imported trade scan failed', { leagueId, providerTradeId, error })
      }
    }
  }
  return out
}

/** Scan on the existing integrity schedule, with the same write-once markers as Sleeper. */
export async function scanYahooTradeHistory(leagueId: string, now: Date, deadline = Date.now() + 1800) {
  const rows = await prisma.transactionFact.findMany({ where: { leagueId, type: 'trade', createdAt: { gte: new Date(now.getTime() - 30 * 86_400_000), lte: now } },
    select: { payload: true }, orderBy: { createdAt: 'desc' }, take: 180 });
  const ids = new Set(rows.flatMap(({ payload }) => {
    const id = (payload as { yahooTransactionId?: unknown } | null)?.yahooTransactionId
    return typeof id === 'string' && id.length <= 128 ? [id] : []
  }))
  let scanned = 0
  let attempted = 0
  for (const id of ids) {
    if (attempted >= 3 || Date.now() >= deadline) break
    const result = await reviewYahooArchiveTrade(leagueId, id)
    if (result === 'priced' || result === 'unpriced') attempted++
    if (result === 'priced') scanned++
  }
  return scanned
}

async function reviewYahooArchiveTrade(leagueId: string, id: string) {
  const key = importedTradeScanMarkerKey(leagueId, id, 'yahoo')
  if (await prisma.automationLock.findUnique({ where: { lockKey: key }, select: { lockKey: true } })) return 'alreadyReviewed' as const
  if (!(await readCompletedYahooTrade(leagueId, id))) return 'unverified' as const
  if (!(await defaultDeps.claim(key))) return 'alreadyReviewed' as const
  try {
    const outcome = await scanTradeForCollusion(leagueId, id, { kind: 'provider', provider: 'yahoo', providerTradeId: id, completed: true })
    if (outcome.valuation?.status === 'priced') return 'priced' as const
    await defaultDeps.release(key)
    return 'unpriced' as const
  } catch (error) {
    await defaultDeps.release(key)
    throw error
  }
}

export type YahooArchiveCursor = { at: string; id: string }
type ArchivedTrade = { atMs: bigint; id: string }
const YAHOO_ARCHIVE_BATCH = 6

/** Page verified provider IDs, not player rows, so the same trade cannot crowd out a batch. */
export async function reviewYahooTradeArchive(
  leagueId: string, start: Date, end: Date, cursor: YahooArchiveCursor | null, deadline = Date.now() + 6000,
) {
  const afterMs = BigInt((cursor ? new Date(cursor.at) : end).getTime())
  const key = cursor?.id ?? ''
  const rows = await prisma.$queryRaw<ArchivedTrade[]>`
    WITH candidates AS (
      SELECT payload->>'yahooTransactionId' AS id, (extract(epoch FROM max("createdAt")) * 1000)::bigint AS "atMs"
      FROM dw_transaction_facts
      WHERE "leagueId" = ${leagueId} AND type = 'trade' AND "createdAt" >= ${start} AND "createdAt" <= ${end}
        AND jsonb_typeof(payload->'yahooTransactionId') = 'string'
        AND length(payload->>'yahooTransactionId') BETWEEN 1 AND 128
      GROUP BY payload->>'yahooTransactionId'
    )
    SELECT id, "atMs" FROM candidates
    WHERE ("atMs" < ${afterMs} OR ("atMs" = ${afterMs} AND id > ${key}))
    ORDER BY "atMs" DESC, id ASC LIMIT ${YAHOO_ARCHIVE_BATCH + 1}
  `
  const result = { priced: 0, alreadyReviewed: 0, unverified: 0, unpriced: 0, failed: 0, next: null as YahooArchiveCursor | null }
  let examined = 0
  for (const { id, atMs } of rows.slice(0, YAHOO_ARCHIVE_BATCH)) {
    if (examined > 0 && Date.now() > deadline) break
    try {
      result[await reviewYahooArchiveTrade(leagueId, id)]++
    } catch {
      result.failed++
    }
    examined++
    result.next = { at: new Date(Number(atMs)).toISOString(), id }
  }
  if (examined === rows.length) result.next = null
  return result
}
