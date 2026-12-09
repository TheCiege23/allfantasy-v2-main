import type { SGCalendarEntry } from './operations'

/** Member-safe calendar data for the challenge board. */
export function publicSGRundown(calendar: Record<number, SGCalendarEntry>) {
  return Object.fromEntries(Object.entries(calendar).filter(([, row]) => row && typeof row === 'object').map(([period, row]) => [period, {
    scoringStartsAt: row.scoringStartsAt ?? null,
    scoringEndsAt: row.scoringEndsAt ?? null,
    ceremonyAt: row.ceremonyAt,
    selectionDeadlineAt: row.selectionDeadlineAt ?? null,
    selectionStages: (Array.isArray(row.selectionStages) ? row.selectionStages : []).filter(stage => stage && typeof stage === 'object').map(({ tribeId, count, deadlineAt }) => ({ tribeId, count, deadlineAt })),
  }]))
}

export type SGRundown = ReturnType<typeof publicSGRundown>
