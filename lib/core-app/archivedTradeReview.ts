import 'server-only'

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { TRADE_GRADES_CACHE_PREFIX } from '@/lib/trade-intel/sleeperTradeGradeService'
import { playerIdSpaceFor, resolveTradePlayers } from '@/lib/decision-os/trade/tradePlayers'
import { offseasonReviewFor, type OffseasonPick } from '@/lib/decision-os/trade/offseasonReview'
import { gradeArchivedTradeRows, type ArchivedTradeRow, type ArchivedTradeGrade } from './archivedTradeGrade'
import { pickAssets } from './tradePicks'

export const archivedTradeReviewSelect = {
  id: true, season: true, tradeDate: true, transactionId: true, playersGiven: true, playersReceived: true,
  picksGiven: true, picksReceived: true, partnerRosterId: true, budgetGiven: true, budgetReceived: true,
} as const

export const archivedTradePlayerIds = (value: unknown): string[] => Array.isArray(value) ? value.map(String) : []

export async function reviewArchivedTrades(input: {
  leagueId: string
  platformLeagueId: string
  /** The league's newest season, when these rows are from an earlier one (see `ArchivedPickRequest.ledgerLeagueId`). */
  ledgerLeagueId?: string | null
  platform: string | null
  sport: string | null
  rows: ReadonlyArray<ArchivedTradeRow>
}) {
  const sport = input.sport ?? 'NFL'
  const space = playerIdSpaceFor({ platform: input.platform, sport })
  const ids = [...new Set(input.rows.flatMap((row) => [
    ...archivedTradePlayerIds(row.playersGiven), ...archivedTradePlayerIds(row.playersReceived),
  ]))]
  const players = await resolveTradePlayers(ids, { space, sport })
  const names = new Map([...players].flatMap(([id, player]) => player.ok ? [[id, player.name] as const] : []))
  const grades = await gradeArchivedTradeRows({
    afLeagueId: input.leagueId, platformLeagueId: input.platformLeagueId, ledgerLeagueId: input.ledgerLeagueId ?? null,
    rows: input.rows, freezeOriginal: false, includeSavedOriginal: true,
    nameOf: (id) => names.get(id) ?? null,
    ...(space !== 'sleeper' ? { sleeperIdOf: (id: string) => {
      const player = players.get(id)
      return player?.ok ? player.sleeperId ?? null : null
    } } : {}),
  })
  return { names, grades }
}

export function archiveLookback(input: {
  row: ArchivedTradeRow
  review: ArchivedTradeGrade | undefined
  season: number
  now: Date
}) {
  const { review, row, season } = input
  const picks: OffseasonPick[] = (['give', 'get'] as const).flatMap((side) =>
    pickAssets(side === 'give' ? row.picksGiven : row.picksReceived).map((pick, index): OffseasonPick => {
      const asset = (side === 'give' ? review?.picksOut : review?.picksIn)?.[index]
      const player = asset?.rerouted ? null : asset?.drafted ?? null
      const year = Number(pick.pickSeason)
      const lines = review?.grade.graded && player ? review.grade.lines.filter((line) =>
        line.side === side && line.name.trim().toLowerCase() === player.toLowerCase()) : []
      return { side, label: pick.name, player, value: lines.length === 1 ? lines[0]?.leagueValue ?? null : null,
        status: asset?.rerouted ? 'rerouted'
        : player ? 'drafted' : Number.isInteger(year) && year > season ? 'future' : 'unavailable' }
    }))
  return offseasonReviewFor({ season, now: input.now, grade: review?.grade ?? null,
    original: review?.savedOriginal ?? null, picks })
}

/**
 * Is this exact trade recorded, under the claimed earlier season, in the league's OWN graded ledger?
 *
 * The ledger for a league's newest season is built by walking the provider's own season chain backwards from
 * it (`sleeperTradeGradeService.ts`), and it stores every earlier season's trades under that season's league
 * id. So a trade found there under `<claimed season>:<transaction>` is the provider saying that season is this
 * league's. A ledger that cannot be read proves nothing: the answer is then no.
 */
async function ledgerRecordsTrade(currentId: string, claimedId: string, transactionId: string): Promise<boolean> {
  try {
    const rows = await prisma.$queryRaw<Array<{ found: boolean }>>(Prisma.sql`
      SELECT true AS "found" FROM "SportsDataCache" c
      WHERE c."key" = ${TRADE_GRADES_CACHE_PREFIX + currentId}
        AND c.data->>'sleeperLeagueId' = ${currentId}
        AND jsonb_typeof(c.data->'trades') = 'array'
        AND c.data->'trades' @> ${JSON.stringify([{ id: `${claimedId}:${transactionId}` }])}::jsonb
      LIMIT 1
    `)
    return rows.length > 0
  } catch {
    return false
  }
}

/**
 * A prior provider season must belong to the selected AllFantasy league.
 *
 * Two proofs, either is enough: the season is linked on the league (`league_seasons`), or the league's own
 * ledger records this exact trade under it (`ledgerRecordsTrade`). The second was added 2026-12-23 because
 * the first is mostly missing: of 24,221 earlier-season trades with a saved row for one of their managers,
 * 3,346 had the season linked, so "Review trade over time" refused the other six in every seven as
 * "an unlinked league season". The caller still reads only the viewer's OWN row for that season, so neither
 * proof shows anyone another manager's trade.
 */
export async function linkedTradeSeasonId(leagueId: string, currentId: string, transactionRef: string) {
  const separator = transactionRef.indexOf(':')
  if (separator < 1) return { platformLeagueId: currentId, transactionId: transactionRef }
  const claimedId = transactionRef.slice(0, separator)
  const transactionId = transactionRef.slice(separator + 1)
  const linked = claimedId === currentId || await prisma.leagueSeason.findFirst({
    where: { leagueId, platformLeagueId: claimedId },
    select: { id: true },
  }) || await ledgerRecordsTrade(currentId, claimedId, transactionId)
  return linked ? { platformLeagueId: claimedId, transactionId } : null
}
