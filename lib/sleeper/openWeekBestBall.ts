/**
 * A Sleeper BEST BALL team's score in a week Sleeper has not closed yet.
 *
 * 🛑 UNTIL THE WEEK CLOSES, SLEEPER'S OWN `points` IS NOT A BEST BALL SCORE. It adds up whoever sits in the starter slots,
 * and the best lineup is only seated when the week is final. In a three-team Guilly final on 2026-12-27 it reported 0 for
 * the team whose best five had 81.20, the highest of the three, so that team was shown on the chop line. Every best ball
 * league from Sleeper (173 this season) had wrong totals from Thursday to Tuesday.
 *
 * So an open week is scored the way Sleeper will close it: the best legal lineup from every player on the roster. Checked
 * against Sleeper's own closed weeks 14 and 15 in all 173 leagues, 4,029 of 4,036 team scores were identical. Five of the
 * others were closed under different roster slots than the league has now, which is why a CLOSED week is never recomputed.
 */
import { computeBestBallLineup } from '@/lib/bestball/productionLineup'
import { displayPosition } from '@/lib/core-app/positionLabels'
import { importedBestBallSlots } from '@/lib/guillotine/bestBallOutlook'
import type { LineupSlotSpec } from '@/lib/lineup-optimizer/optimalLineup'
import { getAllPlayers, getLeagueInfo, type SleeperMatchup } from '@/lib/sleeper-client'

type TeamWeek = Pick<SleeperMatchup, 'points'> & Partial<Pick<SleeperMatchup, 'players' | 'players_points'>>

/** Pure: the best legal lineup's total, never below what Sleeper already shows (a player of unknown position has no seat). */
export function bestBallWeekPoints(
  team: TeamWeek,
  slots: readonly LineupSlotSpec[],
  positionOf: (playerId: string) => string | null,
): number {
  const shown = team.points ?? 0
  const points = team.players_points ?? {}
  const players = (team.players ?? []).map((playerId) => ({ playerId, position: positionOf(playerId), points: Number(points[playerId] ?? 0) }))
  if (players.length === 0) return shown
  return Math.max(shown, Math.round(computeBestBallLineup({ slots, players }).total * 100) / 100)
}

/** Every position a player can fill, as `DL/LB`: Sleeper seats a two-position player in either slot. */
function positionsOf(player: { position?: string | null; fantasy_positions?: string[] | null } | undefined): string | null {
  const all = player?.fantasy_positions?.length ? player.fantasy_positions : [player?.position]
  return all.map((p) => displayPosition(p)).filter(Boolean).join('/') || null
}

/**
 * How to score one league's teams, week by week. Null when Sleeper's own number is right for every week: not best ball,
 * not football, or a starting slot we do not know.
 *
 * Throws when Sleeper cannot be read, so the caller keeps the scores it has instead of dropping every team to a partial one.
 */
export async function openBestBallWeekScorer(leagueId: string): Promise<((week: number, team: TeamWeek) => number) | null> {
  const league = await getLeagueInfo(leagueId)
  if (!league) throw new Error('Sleeper league could not be read')
  if (!league.settings?.best_ball || String(league.sport ?? 'nfl').toLowerCase() !== 'nfl') return null
  const slots = importedBestBallSlots({ roster_positions: league.roster_positions }, 'NFL')
  if (!slots) return null
  const lastClosed = league.status === 'complete' ? Number.POSITIVE_INFINITY : Number(league.settings.last_scored_leg ?? 0) || 0
  const players = await getAllPlayers()
  if (Object.keys(players).length === 0) throw new Error('Sleeper player list could not be read')
  return (week, team) => (week <= lastClosed ? team.points ?? 0 : bestBallWeekPoints(team, slots, (id) => positionsOf(players[id])))
}
