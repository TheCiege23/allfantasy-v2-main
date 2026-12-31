/**
 * The games a rest-of-season total is counted over, for the sports played by date (NBA, NHL, MLB, NCAAB).
 *
 * Until 2026-12-30 every sport's stored total was `per game × 17`, football's season. On that day Denver had
 * 51 games left, Edmonton 43 and Duke 19, so a basketball or hockey star's total was a third of the truth.
 *
 * ── TWO NUMBERS, BECAUSE THE PER-GAME FIGURE MEANS TWO THINGS ───────────────────────────────
 *   - `games`: the games the player's CLUB has left. Stored as the total's divisor.
 *   - `share`: how many of those he plays. 1 for almost everyone: a healthy season is what is valued. A
 *     baseball pitcher's figure is per APPEARANCE and a goalie's per game he PLAYED, so theirs is the share
 *     of club games they really take. Without it a starter would be counted about five times over. The rule is
 *     the trade board's own (`mlbTeamGame.ts`, `nhlTeamGame.ts`), so the two cannot disagree.
 *
 * ⚠ UNKNOWN IS NULL, NEVER 17 AND NEVER 0. A total nobody can count is left out, and readers fall back.
 */

import { toTeamGameLines } from '@/lib/decision-os/trade/mlbTeamGame'
import { isGoalie, toNhlTeamGameLines } from '@/lib/decision-os/trade/nhlTeamGame'
import { seasonCouldHaveStarted } from '@/lib/season-week/seasonCouldHaveStarted'

import { extractSeasonAggregate, mlbPerGameRates } from './core'
import { loadProjectionSchedule, projectionTeamKey, standardLeagueSeasonGames } from './leagueProjectionSchedule'
import { readSeasonBlend } from './seasonBlend'

type PlannedLine = { playerId: string; stats: unknown; season: number }

/**
 * Each pitcher's or goalie's share of his club's games. A player missing from the map plays them all; null
 * means he is one of them and his share cannot be told.
 *
 * ⚠ Needs the WHOLE sport's lines: a club's games are read as the most any everyday player has played.
 */
export function roleShares(sport: string, lines: readonly PlannedLine[]): Map<string, number | null> {
  const out = new Map<string, number | null>()
  if (sport !== 'MLB' && sport !== 'NHL') return out
  const measured = lines.flatMap((line) => {
    const aggregate = extractSeasonAggregate(line.stats)
    if (!aggregate) return []
    return [{
      id: line.playerId,
      position: aggregate.position ?? '',
      sampleGames: aggregate.gamesPlayed,
      sourceSeason: line.season,
      seasonBlend: readSeasonBlend(line.stats),
      stats: sport === 'MLB' ? mlbPerGameRates(aggregate) ?? {} : {},
    }]
  })
  if (sport === 'NHL') {
    for (const line of measured) if (isGoalie(line.position)) out.set(line.id, null)
    for (const line of toNhlTeamGameLines(measured)) if (isGoalie(line.position)) out.set(line.id, line.share)
    return out
  }
  for (const line of measured) if (/^(P|SP|RP)$/i.test(line.position.trim())) out.set(line.id, null)
  for (const line of toTeamGameLines(measured)) {
    if (line.hitter) out.delete(line.id)
    else out.set(line.id, line.share)
  }
  return out
}

/** Games a club has left, given every name it might be filed under. Null when that cannot be counted. */
export type ClubGamesLeft = (clubs: ReadonlyArray<string | null | undefined>) => number | null

/**
 * Reads the season's schedule once and answers for every club.
 *
 * Before a season opens its schedule is often posted in part (2,108 of baseball's 2,430 games for 2027 on
 * 2026-12-30), so a club without a full count gets the sport's standard season: all of it is still ahead.
 * College basketball has no standard length, so there a club without a schedule stays unknown.
 */
export async function loadClubGamesLeft(args: { sport: string; season: number; now: Date }): Promise<ClubGamesLeft> {
  const { sport, season, now } = args
  const schedule = await loadProjectionSchedule({ sport, season, week: null, now })
  const wholeSeason = seasonCouldHaveStarted(sport, season, now) ? null : standardLeagueSeasonGames(sport)
  return (clubs) => {
    let named = false
    for (const club of clubs) {
      const key = projectionTeamKey(sport, club ?? null)
      if (!key) continue
      named = true
      const games = schedule.get(key)?.remainingGames
      if (games != null) return games
    }
    return named ? wholeSeason : null
  }
}
