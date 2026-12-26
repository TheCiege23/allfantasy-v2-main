/**
 * This week's game for one team of a league played on another platform, for the Season Hub's matchup card (2026-12-26).
 *
 * The card read `RedraftMatchup`, which an imported season has no rows in, so it said nothing was scheduled and showed
 * 0.00 to 0.00 above a schedule listing the real game. This picks the game out of the schedule answer already on the
 * page (`lib/schedule-runtime/importedLeagueWeeks.ts`), so the card and the schedule cannot disagree.
 *
 * No game is always a sentence, never a score.
 */
import { importedPlatformLabel } from '@/lib/dashboard/platform-label'
import type { RedraftMatchupClient, RedraftRosterRow, RedraftScheduleClient } from './client'

export type PlatformWeekGame = {
  week: number
  game: RedraftMatchupClient | null
  /** With no game: why, to show in its place. */
  note: string | null
}

export type PlatformWeekGameInput = {
  schedule: RedraftScheduleClient | null
  /** Why the server sent no schedule. Null when it did, or when the request failed. */
  refusal: { code: string; message: string } | null
  /** The schedule request has been answered, or has failed. */
  settled: boolean
  /** The season's week, until the schedule says its own. */
  week: number
  rosterId: string | null
  rosters: readonly RedraftRosterRow[]
  platform: string | null | undefined
}

const emptyRow = (id: string): RedraftRosterRow => ({ id, teamName: null, wins: 0, losses: 0, pointsFor: 0 })

export function platformWeekGame(input: PlatformWeekGameInput): PlatformWeekGame {
  const { schedule, refusal, rosterId, rosters } = input
  const week = schedule?.currentWeek || input.week
  const none = (note: string): PlatformWeekGame => ({ week, game: null, note })
  const host = importedPlatformLabel(input.platform) ?? 'its own platform'

  if (!schedule) {
    if (!input.settled) return none("Getting this week's game...")
    if (refusal) return none(refusal.code === 'schedule_on_platform' ? `We do not have this week's game. You can see it on ${host}.` : refusal.message)
    return none("We could not load this week's game. Refresh to try again.")
  }

  const games = schedule.weeks.find((item) => item.week === week)?.matchups ?? []
  const mine = games.find((game) => !game.bye && (game.homeRosterId === rosterId || game.awayRosterId === rosterId))
  if (mine) {
    const side = (id: string, teamName: string): RedraftRosterRow => ({ ...(rosters.find((row) => row.id === id) ?? emptyRow(id)), teamName })
    return {
      week,
      note: null,
      game: {
        id: mine.id,
        week,
        status: mine.status,
        readOnly: true,
        homeScore: mine.homeScore,
        awayScore: mine.awayScore,
        homeRosterId: mine.homeRosterId,
        awayRosterId: mine.awayRosterId,
        homeRoster: side(mine.homeRosterId, mine.homeName),
        awayRoster: mine.awayRosterId ? side(mine.awayRosterId, mine.awayName ?? 'Opponent') : null,
      },
    }
  }

  // Past the last week we have. Not "the playoffs have started": an ESPN import carries a playoff week of 14 that
  // nobody chose, so its regular season can run on past the weeks read here.
  if (week > schedule.regularSeasonWeeks) {
    if (schedule.status === 'complete' || schedule.status === 'completed') return none('The season is over.')
    return none(`We only have games through week ${schedule.regularSeasonWeeks}. You can see this week's game on ${host}.`)
  }
  if (!games.length) return none(`No games in week ${week}.`)
  const team = rosters.find((row) => row.id === rosterId)
  return none(`${team?.teamName ?? team?.ownerName ?? 'This team'} has no game in week ${week}.`)
}
