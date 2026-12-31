/**
 * Verified opening boundary for NCAAF fantasy Week 1, at 06:00 Eastern on Tuesday.
 * ESPN and CFBD can both label the preceding Week Zero games as Week 1.
 * From 2027 there is no Week Zero: the last Saturday of August is Week 1 (lib/survivor/survivorPlanCalendar.ts).
 */
const NCAAF_WEEK_ONE_START: Readonly<Record<number, string>> = {
  2026: '2026-09-01T10:00:00.000Z',
  2027: '2027-08-24T10:00:00.000Z',
}

export function ncaafWeekOneStart(season: number): Date | null {
  const start = NCAAF_WEEK_ONE_START[season]
  return start ? new Date(start) : null
}
