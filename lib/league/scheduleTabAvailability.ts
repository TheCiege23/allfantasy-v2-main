/**
 * Which leagues have no Schedule tab because nobody in them has a weekly opponent (2026-12-24).
 *
 * The Schedule tab lists who plays whom, week by week. Two formats never have that: a Guillotine team
 * plays the chop line, and a Survivor league hosted here plays for immunity and votes. No matchups are ever
 * written for either (`ensureScheduleForNewSeason`), so their tab could only ever refuse. The week lives on
 * another tab in both, which is what this returns: a `?view=schedule` link opens that one instead.
 *
 * An imported Survivor league keeps the tab: its own platform pairs the teams, and we store those weeks.
 *
 * Zombie, tournament and Big Brother leagues do have opponents and keep it. Pure and client-safe.
 */
import { guillyTabKind } from '@/lib/guillotine/importedGuillyView'

type LeagueRow = Parameters<typeof guillyTabKind>[0]

/** The tab that shows the week in a league with no opponents, or null when the league has a schedule. */
export function leagueWithoutOpponentsTab(league: LeagueRow, native: boolean): 'guillotine' | 'survivor' | null {
  if (guillyTabKind(league, native)) return 'guillotine'
  const survivor = [league.leagueVariant, league.leagueType].some((value) => String(value ?? '').trim().toLowerCase() === 'survivor')
  return native && survivor ? 'survivor' : null
}

/** The tabs without Schedule when another tab shows the week; otherwise the same array. */
export function withoutScheduleTab<T extends { id: string }>(tabs: T[], weekTab: string | null): T[] {
  return weekTab ? tabs.filter((tab) => tab.id !== 'schedule') : tabs
}
