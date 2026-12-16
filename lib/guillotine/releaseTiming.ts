import { effectiveReleaseTiming, readFreeAgencyFromWeek } from './freeAgencyFromWeek'

/**
 * A league that adds free agents first come, first served. It has no waiver run and holds no dropped player
 * (lib/waiver-wire/hold-by-position.ts), so a chopped team's players are free agents the moment the chop is final,
 * whatever its release setting says. Unreadable = no, the fair default every reader of the hold keeps.
 */
export async function isFirstComeLeague(leagueId: string): Promise<boolean> {
  try {
    const { getEffectiveLeagueWaiverSettings } = await import('@/lib/waiver-wire/settings-service')
    return (await getEffectiveLeagueWaiverSettings(leagueId)).normalizedWaiverType === 'fcfs'
  } catch {
    return false
  }
}

/**
 * When a chop in `week` lets its players be picked up, for everything that SAYS so: the chop alert, the commissioner's
 * preview and the event log. 2026-12-16: in a first-come league they all said "at the next waiver run", a run that
 * league never has, while the players were there to add.
 */
export async function leagueReleaseTiming<T extends string>(input: { leagueId: string; timing: T; settings: unknown; week: number }): Promise<T | 'immediate'> {
  const timing = effectiveReleaseTiming(input.timing, readFreeAgencyFromWeek(input.settings), input.week)
  if (timing === 'immediate') return timing
  return (await isFirstComeLeague(input.leagueId)) ? 'immediate' : timing
}
