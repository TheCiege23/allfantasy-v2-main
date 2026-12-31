import { fromZonedTime } from 'date-fns-tz'
import type { BigBrotherWeekPhase } from './types'

export const BB_DEADLINES = [
  { key: 'hoh', label: 'HOH challenge', phase: 'HOH_OPEN', prefix: 'hohChallenge', action: 'auto_hoh' },
  { key: 'nomination', label: 'Nominations due', phase: 'NOMINATION_OPEN', prefix: 'nominationDeadline', action: 'auto_nominate' },
  { key: 'veto_draw', label: 'Veto draw', phase: 'VETO_DRAW', prefix: 'vetoDraw', action: 'veto_draw' },
  { key: 'veto_decision', label: 'Veto decision due', phase: 'VETO_DECISION_OPEN', prefix: 'vetoDecisionDeadline', action: 'veto_decision_timeout' },
  { key: 'replacement', label: 'Replacement due if veto is used', phase: 'REPLACEMENT_NOMINATION_OPEN', prefix: 'replacementNomineeDeadline', action: 'auto_replacement' },
  { key: 'voting_open', label: 'Voting opens', phase: 'VOTING_OPEN', prefix: 'evictionVoteOpen', action: null },
  { key: 'eviction', label: 'Voting closes / eviction', phase: 'VOTING_OPEN', prefix: 'evictionVoteClose', action: 'close_eviction' },
] as const
type DeadlineKey = typeof BB_DEADLINES[number]['key']
export type DeadlineConfig = Partial<Record<`${typeof BB_DEADLINES[number]['prefix']}DayOfWeek`, number | null> & Record<`${typeof BB_DEADLINES[number]['prefix']}TimeUtc`, string | null>>
type ScheduleCycle = { createdAt: Date | string; voteDeadlineAt?: Date | string | null; voteOpenedAt?: Date | string | null }

/**
 * When each step of a round really opened, for a league playing its season (./seasonPlan.ts). With it, every step's
 * deadline is measured from the moment the step opened; without it the round's creation time is all there is.
 */
export interface BigBrotherRoundTiming {
  opened: Partial<Record<BigBrotherWeekPhase, Date>>
  /** One of two rounds decided by the same fantasy week: shorter deadlines, so both finish in time. */
  doubleEviction: boolean
}

const HOUR_MS = 3_600_000
const EASTERN = 'America/New_York'
/** Nobody has less than this long to act, however the commissioner's own times fall. */
const MIN_WINDOW_MS = 4 * HOUR_MS

/**
 * The deadline for a step nobody set a time for: the next 9 PM Eastern that leaves at least twelve hours. In a double
 * eviction week noon counts too, and six hours are enough.
 *
 * 🛑 THE GAME HAD NO DEADLINES UNLESS THE COMMISSIONER SET SEVEN OF THEM. Every step's day and time starts out empty,
 * an empty deadline never comes due, and the first Head of Household who forgot to nominate stopped the season.
 */
export function automaticBigBrotherDeadline(openedAt: Date, doubleEviction = false): Date {
  const earliest = openedAt.getTime() + (doubleEviction ? 6 : 12) * HOUR_MS
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: EASTERN, year: 'numeric', month: '2-digit', day: '2-digit' }).format(openedAt)
  const clocks = doubleEviction ? ['12:00', '21:00'] : ['21:00']
  for (let offset = 0; offset < 4; offset++) {
    const date = new Date(`${day}T12:00:00Z`)
    date.setUTCDate(date.getUTCDate() + offset)
    for (const clock of clocks) {
      const at = fromZonedTime(`${date.toISOString().slice(0, 10)}T${clock}:00`, EASTERN)
      if (at.getTime() >= earliest) return at
    }
  }
  return new Date(earliest)
}

/** The next time the commissioner's own day and time come round, at or after `from`; null when they set none. */
function configuredOccurrence(day: number | null | undefined, time: string | null | undefined, from: Date): Date | null {
  if (!Number.isInteger(day) || day! < 1 || day! > 7 || typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null
  const [hour, minute] = time.split(':').map(Number)
  const at = new Date(from)
  at.setUTCHours(hour, minute, 0, 0)
  at.setUTCDate(at.getUTCDate() + (day! % 7 - at.getUTCDay() + 7) % 7)
  if (at < from) at.setUTCDate(at.getUTCDate() + 7)
  return at
}

function resolvePlannedDeadlines(config: DeadlineConfig, cycle: ScheduleCycle, timing: BigBrotherRoundTiming): Record<DeadlineKey, Date | null> {
  const result = {} as Record<DeadlineKey, Date | null>
  // The latest moment the step before this one ends: where a step that has not opened yet is projected from.
  let previous: Date | null = null
  for (const event of BB_DEADLINES) {
    // Scores decide the Head of Household, not a clock: the round moves when its fantasy week is final.
    if (event.key === 'hoh') { result.hoh = null; continue }
    let start: Date | null = timing.opened[event.phase] ?? previous
    // A commissioner can open the vote later than the round reaches it; the vote then closes counted from there.
    if (event.key === 'eviction' && start && result.voting_open && result.voting_open > start) start = result.voting_open
    const override = event.key === 'eviction' ? cycle.voteDeadlineAt : event.key === 'voting_open' ? cycle.voteOpenedAt : null
    const day = config[`${event.prefix}DayOfWeek`]
    const time = config[`${event.prefix}TimeUtc`]
    let at: Date | null = null
    if (override && Number.isFinite(new Date(override).getTime())) at = new Date(override)
    else if (start) {
      // The draw and the opening of the vote are not decisions: they happen at once unless a time was set for them.
      const instant = event.key === 'veto_draw' || event.key === 'voting_open'
      at = instant
        ? (timing.doubleEviction ? null : configuredOccurrence(day, time, start)) ?? start
        // Two rounds do not fit a weekly timetable, so a double eviction week always runs on the short one.
        : (timing.doubleEviction ? null : configuredOccurrence(day, time, new Date(start.getTime() + MIN_WINDOW_MS))) ??
          automaticBigBrotherDeadline(start, timing.doubleEviction)
    }
    result[event.key] = at
    // A replacement is only needed when the Veto is used, so it delays the vote only once it is really open.
    if (at && (event.key !== 'replacement' || timing.opened.REPLACEMENT_NOMINATION_OPEN)) previous = at
  }
  return result
}

/** Resolve an occurrence from the cycle's fixed anchor, never from the sweep time.
 * Later milestones wrap forward across Sunday. Missing fields stay unscheduled.
 */
export function resolveBigBrotherDeadlines(config: DeadlineConfig, cycle: ScheduleCycle, timing?: BigBrotherRoundTiming | null): Record<DeadlineKey, Date | null> {
  if (timing) return resolvePlannedDeadlines(config, cycle, timing)
  let cursor = new Date(cycle.createdAt)
  const result = {} as Record<DeadlineKey, Date | null>
  for (const event of BB_DEADLINES) {
    const day = config[`${event.prefix}DayOfWeek`]
    const time = config[`${event.prefix}TimeUtc`]
    let deadline: Date | null = null
    if (Number.isFinite(cursor.getTime()) && Number.isInteger(day) && day! >= 1 && day! <= 7 && typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      const [hour, minute] = time.split(':').map(Number)
      deadline = new Date(cursor)
      deadline.setUTCHours(hour, minute, 0, 0)
      deadline.setUTCDate(deadline.getUTCDate() + (day! % 7 - deadline.getUTCDay() + 7) % 7)
      if (deadline < cursor) deadline.setUTCDate(deadline.getUTCDate() + 7)
    }
    if (deadline && deadline > cursor) cursor = deadline
    const override = event.key === 'eviction' ? cycle.voteDeadlineAt : event.key === 'voting_open' ? cycle.voteOpenedAt : null
    if (override && Number.isFinite(new Date(override).getTime())) deadline = new Date(override)
    result[event.key] = deadline
  }
  return result
}

export function deadlineForPhase(config: DeadlineConfig, cycle: ScheduleCycle, phase: BigBrotherWeekPhase, timing?: BigBrotherRoundTiming | null): Date | null {
  const event = BB_DEADLINES.find(e => e.phase === phase && e.action)
  return event ? resolveBigBrotherDeadlines(config, cycle, timing)[event.key] : null
}
