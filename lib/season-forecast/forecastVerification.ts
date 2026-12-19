import type { ForecastAccuracyRecord } from './forecastAccuracy'

export const REFRESH_INTERVAL = 6 * 86400000
export const nextEligible = (gradedAt: string) => new Date(Date.parse(gradedAt) + REFRESH_INTERVAL).toISOString()

/** Attribution for an already authenticated request, never an authorization check. */
export function gradingSource(agent: string | null, query: string) {
  return !query && agent === 'allfantasy-cron-dispatch/1' ? 'scheduled' : 'manual'
}

export function outcomeCounts(data: ForecastAccuracyRecord) {
  const total = (metric: 'matchup' | 'title', nfl: boolean) => data.cohorts
    .filter(c => c.metric === metric && (c.sport === 'NFL') === nfl)
    .reduce((n,c) => n + c.n, 0)
  return {
    nfl: total('matchup', true), other: total('matchup', false),
    trades: data.trades.completed, titleForecasts: total('title', true),
  }
}

/** Preserve the comparison even after the current record is replaced again. */
export interface ScheduledCheck {
  previous: string
  gradedAt: string
  before: ReturnType<typeof outcomeCounts>
  after: ReturnType<typeof outcomeCounts>
  addedWeeks: number[]
}

export function scheduledChecks(previous: ForecastAccuracyRecord | null, current: ForecastAccuracyRecord) {
  if (!previous || previous.version !== 2) return []
  if (previous.season !== current.season) throw new Error('Forecast season mismatch')
  const checks = previous.scheduledChecks ?? []
  if (current.refresh?.source !== 'scheduled') return checks
  if (current.refresh.previous !== previous.gradedAt || current.gradedAt < nextEligible(previous.gradedAt)) {
    throw new Error('Invalid scheduled forecast interval')
  }
  return [...checks, {
    previous: previous.gradedAt, gradedAt: current.gradedAt,
    before: outcomeCounts(previous), after: outcomeCounts(current),
    addedWeeks: current.finished.filter(w => !previous.finished.includes(w)),
  }].slice(-64)
}

/** Match the original observation exactly. A preview or later unrelated run proves nothing. */
export function verifyRefresh(stored: ForecastAccuracyRecord, previous: string, now: Date) {
  if (!Number.isFinite(Date.parse(previous)) || new Date(previous).toISOString() !== previous) {
    throw new Error('Expected the prior UTC gradedAt value including milliseconds')
  }
  const eligible = nextEligible(previous)
  const check = stored.scheduledChecks?.find(c => c.previous === previous)
  if (check) {
    const at = Date.parse(check.gradedAt)
    if (!Number.isFinite(at) || at < Date.parse(eligible) || at > now.getTime() ||
      !(at <= Date.parse(stored.gradedAt))) throw new Error('Invalid scheduled verification time')
    return { status: 'verified', eligible, check } as const
  }
  if (stored.gradedAt !== previous) return { status: 'unverified', eligible } as const
  return { status: now.getTime() < Date.parse(eligible) ? 'waiting' : 'due', eligible } as const
}

export function keeperCoverage(review: NonNullable<ForecastAccuracyRecord['keeperReview']>) {
  const periods = review.weeks.map(week => {
    const n = review.result?.byWeek.find(row => row.week === week)?.teams ?? 0
    return { week, n, status: !review.settled.includes(week) ? 'Waiting' : n > 0 ? 'Graded' : 'No sample' }
  })
  return { periods, complete: periods.length === 3 && periods.every(p => p.status === 'Graded') }
}
