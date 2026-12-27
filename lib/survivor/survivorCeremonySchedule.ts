import { fromZonedTime } from 'date-fns-tz'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { normalizeSurvivorFoundationSettings } from './survivorSettings'
import { readSurvivorFinaleSettings } from './survivorFinaleSettings'
import { planWeekGamesOver } from './survivorPlanCalendar'
import type { SurvivorFullSeasonPlan } from './survivorFullSeasonPlan'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const HOUR_MS = 3_600_000
const WEEK_MS = 7 * 24 * HOUR_MS
/** An extra vote day still leaves managers at least this long to vote before ballots are due. */
const MOVED_UP_VOTING_HOURS = 12

const settingsRecord = (raw: unknown): Record<string, unknown> => raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}

/** The first ceremony time at least `leadMs` away: on the league's ceremony day, or on any day. */
function firstCeremony(now: Date, rawSettings: unknown, leadMs: number, anyDay: boolean): Date {
  const settings = normalizeSurvivorFoundationSettings(settingsRecord(rawSettings))
  const targetDay = DAYS.indexOf(settings.tribalCouncilDay)
  const time = /^([01]\d|2[0-3]):([0-5]\d)$/.test(settings.tribalCouncilTime) ? settings.tribalCouncilTime : '20:00'
  const day = easternCalendarDay(now)
  if (!day || targetDay < 0) throw new Error('A valid Eastern Torch Ceremony schedule is required.')
  for (let offset = 0; offset <= 7; offset++) {
    const candidateDay = new Date(day.getTime() + offset * 86400000)
    if (!anyDay && candidateDay.getUTCDay() !== targetDay) continue
    const instant = fromZonedTime(`${candidateDay.toISOString().slice(0, 10)}T${time}:00`, 'America/New_York')
    if (instant.getTime() >= now.getTime() + leadMs) return instant
  }
  throw new Error('The next Torch Ceremony deadline could not be resolved.')
}

/** Next published Torch Ceremony time in Eastern time, with at least an hour to vote. */
export function nextTorchCeremonyDeadline(now: Date, rawSettings: unknown): Date {
  return firstCeremony(now, rawSettings, HOUR_MS, false)
}

/**
 * When a planned council's votes are due. Normally that is the league's own ceremony day. When waiting
 * for that day would run past the end of the NEXT week's games, the league is behind the schedule, and
 * one vote a week never catches up: the games move on a week for every vote. So that vote moves up to
 * the next day at the usual time (with 12 clear hours before ballots are due) and the season gains
 * ground, one vote a day, until the usual day fits again.
 *
 * It covers all three ways a council ends up late: an island that fell weeks behind, the second vote of
 * a double-elimination week, and final scores that land after the ceremony hour.
 */
export function councilVoteDeadline(
  now: Date,
  rawSettings: unknown,
  plan: Pick<SurvivorFullSeasonPlan, 'sport' | 'season'>,
  week: number,
): { deadline: Date; usual: Date; movedUp: boolean } {
  const usual = nextTorchCeremonyDeadline(now, rawSettings)
  const thisWeekOver = planWeekGamesOver(plan.sport, plan.season, week)
  // Past the last scheduled week there is no next window to read; it would have been seven days long.
  const nextWeekOver = planWeekGamesOver(plan.sport, plan.season, week + 1) ?? (thisWeekOver ? new Date(thisWeekOver.getTime() + WEEK_MS) : null)
  if (!nextWeekOver || usual < nextWeekOver) return { deadline: usual, usual, movedUp: false }
  const leadHours = MOVED_UP_VOTING_HOURS + readSurvivorFinaleSettings(settingsRecord(rawSettings)).votesDueHoursBeforeCeremony
  const soonest = firstCeremony(now, rawSettings, leadHours * HOUR_MS, true)
  return soonest < usual ? { deadline: soonest, usual, movedUp: true } : { deadline: usual, usual, movedUp: false }
}

/**
 * When Tribal votes are due, as the rulebook shows it: the settings screen's vote day and time
 * (the Torch Ceremony, Eastern — the values nextTorchCeremonyDeadline schedules from) and the finale
 * rule "ballots due N hours before the ceremony". The summary and the commissioner dashboard both
 * send this, so an edit on the settings screen shows on the rulebook at once.
 */
export function tribalVotesDueFromSettings(rawSettings: unknown): { day: string; timeEt: string; hoursBefore: number } {
  const record = settingsRecord(rawSettings)
  const settings = normalizeSurvivorFoundationSettings(record)
  const day = DAYS.includes(settings.tribalCouncilDay) ? settings.tribalCouncilDay : 'Tuesday'
  const timeEt = /^([01]\d|2[0-3]):([0-5]\d)$/.test(settings.tribalCouncilTime) ? settings.tribalCouncilTime : '20:00'
  return { day, timeEt, hoursBefore: readSurvivorFinaleSettings(record).votesDueHoursBeforeCeremony }
}
