import 'server-only'

import { prisma } from '@/lib/prisma'
import { getGuillotineConfig } from './GuillotineLeagueConfig'
import { calendarReturning, type CalendarFitInput } from './calendarFit'
import { readAdvanced } from './chopSchedule'
import { readPeriodWeeks } from './eliminationPeriods'
import { resolveGuillotineEndgame } from './endgameRules'
import { readRedemption, type GuillotineRedemption } from './redemption'
import { readGuillotineMode } from './wipeout'

export type LeagueCalendar = {
  /** What `guillotineCalendarFit` walks, as the league is saved now. */
  calendar: CalendarFitInput & { periodWeeks: number }
  redemption: GuillotineRedemption
  /** Wipeout (./wipeout.ts) eliminates nobody: there is no field to shrink, so the calendar always fits. */
  wipeout: boolean
}

/**
 * A league's saved chop calendar, for the editors that have to refuse a change the season cannot finish with: the chop
 * schedule (./guillotineAdvancedSettings.ts) and the first chop week (./guillotineFirstChopWeek.ts). Null when any part
 * of it cannot be read, and then no check is made.
 */
export async function loadLeagueCalendar(leagueId: string): Promise<LeagueCalendar | null> {
  // allSettled, not all: with Promise.all one failed read rejects the batch and the OTHER failed reads
  // become unhandled rejections, even though the caller catches. A read that fails means no check.
  // Each read starts inside a promise, so a synchronous throw settles too instead of escaping mid-array.
  const settle = <T,>(read: () => Promise<T>) => Promise.resolve().then(read)
  const [configRead, leagueRead, countRead] = await Promise.allSettled([
    settle(() => getGuillotineConfig(leagueId)),
    settle(() => prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, guillotineEndgame: true } })),
    settle(() => prisma.roster.count({ where: { leagueId } })),
  ])
  if (configRead.status !== 'fulfilled' || leagueRead.status !== 'fulfilled' || countRead.status !== 'fulfilled') return null
  const config = configRead.value
  const league = leagueRead.value
  const teamCount = countRead.value
  if (!config || !league || !(teamCount > 0) || config.eliminationEndWeek == null) return null
  const endgame = resolveGuillotineEndgame(league)
  const redemption = readRedemption(league.settings)
  return {
    calendar: {
      teamCount,
      startWeek: config.eliminationStartWeek,
      endWeek: config.eliminationEndWeek,
      baseChops: config.teamsPerChop,
      advanced: readAdvanced(league.settings),
      threshold: endgame.threshold,
      finalPeriods: endgame.cumulativePeriods,
      periodWeeks: readPeriodWeeks(league.settings),
      returning: calendarReturning(redemption),
    },
    redemption,
    wipeout: readGuillotineMode(league.settings) === 'wipeout',
  }
}
