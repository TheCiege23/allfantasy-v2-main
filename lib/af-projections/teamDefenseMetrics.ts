import 'server-only'

import { nflTeamCodeOf, teamDefenseSleeperId } from '@/lib/core-app/teamDefenseCrosswalk'
import { scoreTeamDefenseLine } from '@/lib/projections/leagueScoring'
import type { LeaguePlayerMetric } from './leaguePlayerMetrics'
import { projectionTeamKey, type TeamProjectionSchedule } from './leagueProjectionSchedule'
import { loadNflSpecialistRates } from './nflSpecialistRates'
import { teamDefenseWeekLine } from './nflSpecialistRatesModel'

/** The club a roster id names when it is a team defense: Sleeper's id IS the club code, ESPN's is `-16000 - team`. */
function clubOf(platform: string | null, rosterId: string): string | null {
  return /^[A-Z]{2,4}$/.test(rosterId) ? nflTeamCodeOf(rosterId) : teamDefenseSleeperId(platform, { playerId: rosterId })
}

/**
 * This week's line for each team defense on a roster, in the league's own scoring.
 *
 * 🛑 A LINEUP WITH A TEAM DEFENSE HAD NO WIN CHANCE AT ALL (2026-12-27). The season snapshot these metrics are built from
 * has no team defense in it, so the starter came back unpriced, and one unpriced starter makes the whole matchup
 * unanswerable. 194 of 1,175 Sleeper leagues start one. Chimmy's lineup check has priced them from the same season
 * averages since 2026-11-22 (`loadAfNflDefenseLines`).
 *
 * A club on a bye, or a league whose rules cannot price a defense, gets no row and stays unpriced. A failed read does
 * the same, and never fails the players beside it. No season totals: only the week is read from these.
 */
export async function teamDefenseMetrics(args: {
  platform: string | null
  settings: unknown
  season: number
  rosterIds: readonly string[]
  schedule: ReadonlyMap<string, TeamProjectionSchedule>
  /** How many players are ranked above these, which are listed after them. */
  ranked: number
}): Promise<LeaguePlayerMetric[]> {
  const clubs = [...new Set(args.rosterIds)].flatMap((rosterId) => {
    const club = clubOf(args.platform, rosterId)
    return club ? [{ rosterId, club }] : []
  })
  if (clubs.length === 0) return []
  const rates = await loadNflSpecialistRates(args.season).catch(() => null)
  if (!rates) return []
  const out: LeaguePlayerMetric[] = []
  for (const { rosterId, club } of clubs) {
    const weekGames = args.schedule.get(projectionTeamKey('NFL', club) ?? '')?.weekGames ?? null
    const line = teamDefenseWeekLine(rates.get(club), weekGames)
    const weekly = line ? scoreTeamDefenseLine(line, args.settings) : null
    if (weekly == null || !weekGames) continue
    out.push({
      playerId: club, playerName: club, position: 'DEF', perGame: Math.round((weekly / weekGames) * 100) / 100,
      rosterPlayerId: rosterId, team: club, availabilityId: club,
      rank: args.ranked + out.length + 1, positionRank: out.length + 1, positionCount: clubs.length,
      weekGames, weekly, fullSeason: null, fullSeasonBasis: null, restOfSeason: null,
      tradeValue: null, tradeValueUnit: null, dynastyTradeValue: null,
    })
  }
  return out
}
