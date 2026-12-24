/**
 * The league page's finished trades: this season's, plus the league's graded history from earlier seasons.
 *
 * The trades panel sends two lists. `historyTrades` is this season's finished trades in the panel's own row shape.
 * `importedHistory` is the league's graded history (`importedTradeTimelineRows`), which reaches back through earlier
 * seasons and includes trades between two other teams. Until 2026-12-23 the league page asked for the second list
 * and never drew it, so a trade from last season could not be found there at all. Pure and client-safe.
 */
import type { LeagueTradeAsset, LeagueTradeHistoryItem } from '@/components/league/types'
import type { importedTradeTimelineRows, TimelineAsset } from '@/lib/core-app/importedTradeTimeline'
import type { DealGrades } from './teamGrades'

/** One finished trade from the league's graded history, as the panel sends it. */
export type GradedHistoryRow = ReturnType<typeof importedTradeTimelineRows>[number] & { dealGrades?: DealGrades | null }

const asset = (a: TimelineAsset, accent: LeagueTradeAsset['accent']): LeagueTradeAsset => ({
  id: a.id,
  label: a.label,
  sublabel: a.sublabel ?? null,
  headshotUrl: a.headshotUrl ?? null,
  ...(a.teamLogoUrl ? { teamLogoUrl: a.teamLogoUrl } : {}),
  ...(a.seasonStatsSummary?.length ? { seasonStatsSummary: a.seasonStatsSummary } : {}),
  // A pick's id is `pick:<n>:<label>`. Anything else is a player, drawn with a face or initials.
  ...(a.id.startsWith('pick:') ? {} : { playerId: a.id }),
  ...(a.gradedAs ? { drafted: a.gradedAs } : {}),
  accent,
})

/**
 * A graded-history row in the panel's row shape. Its first team is `you` and its second `them`, the ids its letters
 * are filed under (`finishedDealGrades.ts`); the first team is the reader whenever the reader is in the trade.
 * `sent` is what the first team gave up and `received` what it got, as on every other row.
 */
export function finishedRowFromHistory(row: GradedHistoryRow): LeagueTradeHistoryItem {
  const mine = row.sideAYou === true
  const sent = row.sent.map((a) => asset(a, 'blue'))
  const received = row.received.map((a) => asset(a, 'teal'))
  return {
    id: row.id,
    impactRef: row.impactRef,
    direction: 'complete',
    status: row.status,
    partnerName: row.sideBName,
    proposerName: row.sideAName,
    receiverName: row.sideBName,
    timestamp: row.timestamp,
    executedAt: row.timestamp || undefined,
    sent,
    received,
    viewerIsParticipant: mine,
    participantSides: [
      { rosterId: 'you', name: row.sideAName, avatarUrl: null, isViewer: mine, assets: sent, received, grade: null, reason: null },
      { rosterId: 'them', name: row.sideBName, avatarUrl: null, isViewer: false, assets: received, received: sent, grade: null, reason: null },
    ],
    leagueGrade: row.leagueGrade,
    leagueGradeSide: 'viewer',
    dealGrades: row.dealGrades ?? null,
  }
}

/** The trade a row is about, whichever list it came from: `sleeper:<tx>` and `sleeper:<league>:<tx>` are one trade. */
const tradeKey = (id: string) => (/^[a-z]+:/.test(id) ? id.split(':').at(-1)! : id)

/**
 * One row for each finished trade, newest first. This season's row wins where both lists hold a trade: it is already
 * in the panel's shape with faces, and it carries the same letters. The history adds what that list cannot reach.
 */
export function mergeFinishedTrades(
  live: readonly LeagueTradeHistoryItem[],
  history: readonly GradedHistoryRow[] | null | undefined,
): LeagueTradeHistoryItem[] {
  const seen = new Set(live.map((t) => tradeKey(t.id)))
  const older = (history ?? []).filter((row) => !seen.has(tradeKey(row.id))).map(finishedRowFromHistory)
  return [...live, ...older].sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))
}
