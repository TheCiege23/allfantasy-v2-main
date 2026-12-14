/**
 * Record Books — types for historical records (longest streak, biggest comeback, etc.).
 * Supports NFL, NHL, NBA, MLB, NCAAB, NCAAF, SOCCER.
 */

export const RECORD_TYPES = [
  'longest_win_streak',
  'biggest_comeback',
  'most_trades_season',
  'best_draft_class',
  'most_championships',
] as const

export type RecordType = (typeof RECORD_TYPES)[number]

export const RECORD_LABELS: Record<RecordType, string> = {
  longest_win_streak: 'Longest Win Streak',
  biggest_comeback: 'Biggest Comeback',
  most_trades_season: 'Most Trades (Season)',
  best_draft_class: 'Best Draft Class',
  most_championships: 'Most Championships',
}

/**
 * Record types this engine no longer writes, and that no read path returns as a record.
 *
 * `highest_score` (retired 2026-12-14) was never a highest score. The detector built it from
 * `SeasonResult.pointsFor`, a team's points for a whole season, so a league that had finished a
 * season showed a four-figure "Highest Score".
 *
 * Rows written before the retirement stay in `record_book_entries`. Nothing deletes them, and plain
 * counts (wallet earnings, career record totals) still include them, so nobody loses what they had
 * already earned. They are never listed, opened, explained or named: every read that returns rows
 * goes through `activeRecordTypeFilter` or `isRetiredRecordType`.
 *
 * The honest numbers live elsewhere. Weekly highs come from final game results
 * (lib/league-settings-hub/recordBookModel.ts), and "Most points in a season" from
 * `aggregateH2HSeasons` (lib/league-history/sleeperH2HService.ts).
 */
export const RETIRED_RECORD_TYPES = ['highest_score'] as const

export function isRetiredRecordType(recordType: string): boolean {
  return (RETIRED_RECORD_TYPES as readonly string[]).includes(recordType)
}

/** Prisma `where` value for `recordBookEntry.recordType` on reads that return rows. */
export function activeRecordTypeFilter(): { notIn: string[] } {
  return { notIn: [...RETIRED_RECORD_TYPES] }
}

export interface RecordCandidate {
  recordType: RecordType
  holderId: string
  value: number
  season: string
  /** Optional context for explain */
  context?: string
}

export interface RecordBookEntryView {
  recordId: string
  sport: string
  leagueId: string
  recordType: string
  recordLabel: string
  holderId: string
  value: number
  season: string
  createdAt: Date
}
