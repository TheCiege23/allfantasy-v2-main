import type { TradeRecord } from './trades'
import { mirrorTradeGrade, type TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { oneGradeBreakdown } from '@/lib/decision-os/trade/tradeGradeBreakdown'

/** One asset on a timeline row, as the Trade Center renders it. */
export type TimelineAsset = {
  id: string
  label: string
  sublabel?: string | null
  headshotUrl?: string | null
  teamLogoUrl?: string | null
  seasonStatsSummary?: string[]
  /** The name the grader priced this asset under, when it is not `label` — a used pick is the player drafted with it. */
  gradedAs?: string | null
}

/**
 * Completed import history already read for the page, as timeline rows.
 *
 * 🛑 THE GRADE RIDES ALONG (2026-09-27). This used to say "no second feed or grade" and carry only
 * the realized-points letter, so every archived trade rendered "— → —": no letter for either team,
 * no value on any asset, no reason. The record already held THE grade's inputs; the row threw them
 * away. `leagueGrade` is now attached server-side (`sleeperTradeHistory.ts`) and re-oriented here.
 *
 * ⚠ `leagueGrade` IS GRADED FROM `players[0]`'S SIDE, and the row reads from `first`, which is the
 * viewer when they are in the deal. When `first` is `players[1]` the grade is mirrored — exact, not
 * an estimate (see `mirrorLetter`) — so `sent` is always the grade's `give`.
 */
export function importedTradeTimelineRows(trades: readonly TradeRecord[]) {
  return trades.flatMap(trade => {
    // Received assets identify the opposite side's sends only in a two-party deal.
    if (trade.players.length !== 2 || trade.rosterIds.length !== 2) return []
    const first = trade.players.find(side => side.isYou) ?? trade.players[0]
    const second = trade.players.find(side => side !== first)!
    const assets = (side: typeof first): TimelineAsset[] => [
      ...side.received.map(player => ({
        id: player.sleeperId,
        label: player.name,
        sublabel: [player.position, player.team].filter(Boolean).join(' · ') || null,
        headshotUrl: player.headshotUrl ?? null,
        ...(player.teamLogoUrl ? { teamLogoUrl: player.teamLogoUrl } : {}),
      })),
      ...(side.picks ?? []).map((label, i) => {
        const drafted = side.pickDrafted?.[i]?.trim() || null
        return { id: `pick:${i}:${label}`, label, sublabel: drafted ? `Drafted ${drafted}` : null, headshotUrl: null, gradedAs: drafted }
      }),
    ]
    const raw = trade.leagueGrade ?? null
    const leagueGrade: TradeGradeView | null = raw ? (first === trade.players[0] ? raw : mirrorTradeGrade(raw)) : null
    const date = new Date(trade.at)
    return [{
      id: `sleeper:${trade.transactionId.split(':').at(-1)}`,
      impactRef: first.isYou ? {kind:'archive' as const,transactionId:trade.transactionId} : undefined,
      direction: 'complete' as const, status: 'completed_on_sleeper',
      partnerName: `${first.manager ?? 'Side A'} ↔ ${second.manager ?? 'Side B'}`,
      sideAName: first.manager ?? 'Side A', sideBName: second.manager ?? 'Side B',
      sideAYou: first.isYou, sideBYou: second.isYou,
      // Each column is named for the team that RECEIVED it — the card lists side A's `received` first.
      sideALabel: `${first.manager ?? 'Side A'} received`, sideBLabel: `${second.manager ?? 'Side B'} received`,
      sent: assets(second), received: assets(first),
      timestamp: Number.isFinite(date.getTime()) ? date.toISOString() : '',
      leagueGrade,
      leagueGradeSide: 'viewer' as const,
      // "Current" is TODAY's grade: the re-evaluation beside a frozen original, else the letter itself.
      currentGrade: leagueGrade?.graded ? leagueGrade.current?.letter ?? leagueGrade.letter : null,
      currentValueGiven: leagueGrade?.graded ? leagueGrade.current?.giveValue ?? leagueGrade.giveValue : null,
      currentValueReceived: leagueGrade?.graded ? leagueGrade.current?.getValue ?? leagueGrade.getValue : null,
      realizedGrade: first.gradeBasis === 'Realized' ? first.grade ?? null : null,
      realizedNote: first.gradeBasis === 'Realized' ? first.gradeNote ?? null : null,
    }]
  })
}

/*
 * The value-to-asset matcher lives with the grade (`gradeLineValues.ts`) so the email and the boards
 * use the same one; re-exported here for the surfaces that already import it from this module.
 */
export { assetValues, pickKey } from '@/lib/decision-os/trade/gradeLineValues'

/** A live completed feed has unresolved picks. Preserve its metadata, but use
 * the graded ledger's resolved assets and values when both describe the same deal. */
export function mergeImportedTradeTimelineRows<T extends { id: string }>(
  imported: ReturnType<typeof importedTradeTimelineRows>, current: T[],
) {
  const rows = new Map<string, T | (typeof imported)[number]>(current.map(row => [row.id, row]))
  for (const original of imported) {
    const live = rows.get(original.id)
    rows.set(original.id, live ? {
      ...live,
      impactRef: original.impactRef,
      status: original.status, direction: original.direction,
      sent: original.sent, received: original.received,
      leagueGrade: original.leagueGrade, leagueGradeSide: original.leagueGradeSide,
      currentGrade: original.currentGrade, currentValueGiven: original.currentValueGiven,
      currentValueReceived: original.currentValueReceived,
      sideAName: original.sideAName, sideBName: original.sideBName,
      sideAYou: original.sideAYou, sideBYou: original.sideBYou,
      sideALabel: original.sideALabel, sideBLabel: original.sideBLabel,
      realizedGrade: original.realizedGrade, realizedNote: original.realizedNote,
    } : original)
  }
  return [...rows.values()]
}


/**
 * Why the deal graded that way, from the side that SENT `give` — THE grade's own sentences, so no
 * number here can disagree with the letter. The per-player moves are left to the value chips.
 */
export function gradeReasons(grade: TradeGradeView | null | undefined, giveLabel: string, otherLabel: string): string[] {
  if (!grade?.graded) return []
  const all = oneGradeBreakdown({ grade, receiverLabel: giveLabel, partnerLabel: otherLabel })
  return all.length > 2 ? [all[0]!, all[1]!, all[all.length - 1]!] : all
}
