/**
 * Verified opening boundary for NCAAF fantasy Week 1, at 06:00 Eastern on Tuesday.
 * ESPN and CFBD can both label the preceding Week Zero games as Week 1.
 */
const NCAAF_WEEK_ONE_START: Readonly<Record<number, string>> = {
  2026: '2026-09-01T10:00:00.000Z',
}

export function ncaafWeekOneStart(season: number): Date | null {
  const start = NCAAF_WEEK_ONE_START[season]
  return start ? new Date(start) : null
}
