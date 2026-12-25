/**
 * Which leagues have a Schedule tab (2026-12-24): never one where nobody has a weekly opponent, always a Zombie one.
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

const MATCHUP_TAB_IDS = ['matchups', 'matchup', 'fixtures']

/**
 * A Zombie league's tabs, with Schedule next to its Matchup tab. Football's list already has it, and the same array
 * comes back.
 *
 * Zombie pairs every team every week in every sport (`ensureScheduleForNewSeason`), and who you face decides who
 * infects whom, so the weeks ahead matter. The NBA, MLB, NHL, college basketball and soccer lists carry no Schedule
 * tab, so those leagues had the weeks stored and no way to read them. Only Zombie gains it: the other formats in
 * those sports keep the list they had.
 */
export function withZombieScheduleTab<T extends { id: string; label: string }>(tabs: T[]): Array<T | { id: string; label: string }> {
  if (tabs.some((tab) => tab.id === 'schedule')) return tabs
  const matchup = tabs.findIndex((tab) => MATCHUP_TAB_IDS.includes(tab.id))
  const at = matchup < 0 ? tabs.length : matchup + 1
  return [...tabs.slice(0, at), { id: 'schedule', label: 'Schedule' }, ...tabs.slice(at)]
}
