/**
 * Season stat lines no player could have. PURE.
 *
 * ── WHAT THIS STOPS ─────────────────────────────────────────────────────────────────────────
 * The feed filed the 2026 preseason of three hockey clubs (Ottawa, Montreal, Toronto) as regular-season
 * lines, with one exhibition game counted 4, 11 or 15 times over: a defenseman with 1 game and 216 minutes
 * of ice time. 38 such lines were never refreshed, and the writer projected 15 of the players from them.
 * Christian Kyrou, 2 games, came out at 53.7 points a game; Connor McDavid is at 17.6 (measured 2026-12-30).
 *
 * ── THE RULE ────────────────────────────────────────────────────────────────────────────────
 * A season average cannot be more than one player can do in ONE game. So every limit below is a single
 * game's: the longest a player can be on the ice or the floor, and counts at or above the most anyone has
 * recorded in one game. It names no player and no club, so it also catches the next feed error of this kind.
 *
 * A line that fails is not trimmed to the limit. Its games, minutes and counts are wrong together, so
 * there is no true part to keep.
 *
 * Checked against every stored line for 2025 and 2026 (NBA, NHL, MLB, NCAAB): the highest honest averages
 * are 28.4 minutes for a skater, 65.5 for a goalie, 38.0 for the NBA and 39.8 for college.
 *
 * Football is left out on purpose: its lines have not shown this fault, and its projections must not move.
 */

import { extractSeasonAggregate } from './core'
import type { SeasonAggregate } from './types'

/** Stat → the most one player can record in one game, in the unit the feed sends. */
type Limits = Readonly<Record<string, number>>

const MINUTE = 60

/** Ice time arrives in seconds. A regular-season game is at most 65 minutes, overtime included. */
const NHL_SKATER: Limits = {
  time_on_ice: 40 * MINUTE,
  goals: 7,
  assists: 7,
  shots_on_goal: 20,
  blocks: 16,
  hits: 25,
}

const NHL_GOALIE: Limits = {
  time_on_ice: 70 * MINUTE,
  saves: 85,
  shots_against: 90,
}

/** NBA minutes arrive in seconds. The longest any player has been on the floor is 69 minutes. */
const NBA: Limits = {
  minutes: 70 * MINUTE,
  points: 100,
  total_rebounds: 55,
  assists: 30,
  steals: 12,
  blocks: 17,
}

/** College minutes arrive in minutes. The longest game went to seven overtimes: 75. */
const NCAAB: Limits = {
  minutes: 75,
  points: 100,
  total_rebounds: 51,
  assists: 24,
  steals: 14,
  blocks: 16,
}

/** Baseball nests its counts by side of the ball, and sends no playing time. */
const MLB: Limits = {
  'batting.AB': 12,
  'batting.H': 9,
  'batting.HR': 4,
  'batting.RBI': 12,
  'batting.R': 7,
  'batting.SB': 7,
  'batting.BB': 6,
  'pitching.IP': 26,
  'pitching.K': 21,
}

function limitsFor(sport: string, aggregate: SeasonAggregate): Limits | null {
  switch (sport.trim().toUpperCase()) {
    case 'NHL':
      return aggregate.position?.toUpperCase() === 'G' ? NHL_GOALIE : NHL_SKATER
    case 'NBA':
      return NBA
    case 'NCAAB':
      return NCAAB
    case 'MLB':
      return MLB
    default:
      return null
  }
}

/**
 * Why this line cannot be real, or null when nothing in it is impossible. A line with no games is not
 * judged here: the writer already refuses it as `no_games_played`.
 */
export function impossibleStatLine(sport: string, stats: unknown): string | null {
  const aggregate = extractSeasonAggregate(stats)
  if (!aggregate) return null
  const limits = limitsFor(sport, aggregate)
  if (!limits) return null
  for (const [stat, limit] of Object.entries(limits)) {
    const total = aggregate.components[stat] ?? aggregate.groupedComponents?.[stat]
    if (total == null) continue
    const perGame = total / aggregate.gamesPlayed
    if (perGame > limit) return `${stat} ${perGame.toFixed(1)} a game, limit ${limit}`
  }
  return null
}
