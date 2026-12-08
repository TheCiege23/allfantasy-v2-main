import 'server-only'

import { prisma } from '@/lib/prisma'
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
    afLeagueId: input.leagueId, platformLeagueId: input.platformLeagueId, rows: input.rows, freezeOriginal: false, includeSavedOriginal: true,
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

/** A prior provider season must be explicitly linked to the selected AllFantasy league. */
export async function linkedTradeSeasonId(leagueId: string, currentId: string, transactionRef: string) {
  const separator = transactionRef.indexOf(':')
  if (separator < 1) return { platformLeagueId: currentId, transactionId: transactionRef }
  const claimedId = transactionRef.slice(0, separator)
  const linked = claimedId === currentId || await prisma.leagueSeason.findFirst({
    where: { leagueId, platformLeagueId: claimedId },
    select: { id: true },
  })
  return linked ? { platformLeagueId: claimedId, transactionId: transactionRef.slice(separator + 1) } : null
}
