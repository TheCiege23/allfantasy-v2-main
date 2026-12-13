/**
 * The trade panel's "has the board moved?" key. When it changes, the panel drops every in-flight
 * Chimmy answer (review, analyze, suggestions) and clears its suggestions, because they were
 * computed for the old board.
 *
 * 🛑 Build it ONLY from what moves the board: the session version, the pick count, the traded-pick
 * count and the pick on the clock. It used to include `session.updatedAt`, and Prisma bumps that on
 * every write to the draft session, board or not. Opening the draft room is one such write
 * (`app/league/[leagueId]/draft/page.tsx` writes `sportType` on every load), so one manager opening
 * or reloading the room threw away every other manager's in-flight trade review and suggestions.
 * Auction bids and the progress pointer also write without bumping `version`.
 *
 * Every write that does move the board bumps `version`: picks, undo, trades
 * (`DraftPickTradeService`), order changes, pause and resume. So `version` already covers them.
 */
export function tradeDraftStateFingerprint(
  session: {
    version: number
    picks: ReadonlyArray<unknown>
    tradedPicks?: ReadonlyArray<unknown> | null
  } | null | undefined,
  currentPickOverall?: number | null,
): string {
  if (!session) return ''
  const traded = Array.isArray(session.tradedPicks) ? session.tradedPicks.length : 0
  const onClock =
    currentPickOverall != null && Number.isFinite(currentPickOverall) ? `-o${currentPickOverall}` : ''
  return `${session.version}-${session.picks.length}-${traded}${onClock}`
}
