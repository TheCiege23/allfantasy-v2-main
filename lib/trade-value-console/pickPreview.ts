/** A server price book belongs to one league, including during a league switch. */
export type TradePickPreviewBook = {
  leagueId: string
  values: Record<string, number | null>
}

/** `originalRosterId`: whose pick it is, for a pick priced by where that team is projected to finish. */
export function pickPreviewKey(year: number, round: number, originalRosterId?: string | null): string {
  return originalRosterId ? `${year}:${round}:${originalRosterId}` : `${year}:${round}`
}

export function readPickPreviewValue(args: {
  leagueId: string | null | undefined
  book: TradePickPreviewBook | null | undefined
  year: number
  round: number
  originalRosterId?: string | null
}): number | null {
  if (!args.leagueId || args.book?.leagueId !== args.leagueId
    || !Number.isInteger(args.year) || !Number.isInteger(args.round) || args.round < 1) return null
  // A team's own price where the book has one, else the round's.
  const own = args.originalRosterId ? args.book.values[pickPreviewKey(args.year, args.round, args.originalRosterId)] : undefined
  const value = own !== undefined ? own : args.book.values[pickPreviewKey(args.year, args.round)]
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}
