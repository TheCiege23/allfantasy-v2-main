/**
 * PURE: is this a season-total (cumulative) Best Ball league? Its standings are points, never a head-to-head
 * record (audit findings 6 and 8, docs/audits/best-ball-season-end-audit-2026-12-04.md), so anything that ranks
 * its teams — renewal's playoffs, next season's draft order — reads points.
 *
 * Kept free of imports so rookie-order code and the renewal can both use it without pulling the other in.
 */
type Obj = Record<string, unknown>

function record(value: unknown): Obj | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null
}

export type SeasonTotalLeagueLike = {
  sport?: string | null
  leagueType?: string | null
  bestBallMode?: boolean | null
  settings?: unknown
}

/** A season-total (cumulative) Best Ball league that is not a tournament. */
export function isSeasonTotalBestBallLeague(league: SeasonTotalLeagueLike | null | undefined): boolean {
  const settings = record(league?.settings)
  const bb = record(settings?.best_ball_settings)
  if (!league || !settings || !bb) return false
  const isBestBall =
    league.bestBallMode === true ||
    league.leagueType === 'best_ball' ||
    settings.league_type === 'best_ball' ||
    settings.leagueType === 'best_ball'
  if (!isBestBall) return false
  if (bb.contestStructure === 'tournament' || bb.tournamentEnabled === true) return false
  // As `normalizeBestBallSettings` reads it: a stated format wins; otherwise cumulative scoring decides.
  return bb.matchupFormat === 'cumulative' || (bb.matchupFormat !== 'h2h' && bb.cumulativeScoring === true)
}
