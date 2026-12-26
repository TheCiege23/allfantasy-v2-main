/**
 * When a league scores individual defenders, and for whom.
 *
 * 🛑 EVERY DEFENDER SCORED 0 (2026-12-25). The defender rules are only counted in a league with IDP on, and the one switch
 * that turned it on (`sportConfig.enableIDP`) was written by nothing: an IDP league saved its tackle, sack and interception
 * points and then never used them. A league that starts defenders scores them, so the lineup itself is now the switch.
 *
 * Pure, and free of `@/lib/prisma`: the scoring runtime imports it.
 */
import { sideOfBall } from '@/lib/player-match/verifiedNameMatch'
import type { ScoringCategory } from '@/lib/sportConfig/types'
import { idpStarterSlotsOf, savedIdpLineup } from './idpLineup'
import type { LeagueScoringRules } from '@/lib/redraft/leagueScoringRules'

/**
 * Whether the league's own lineup has a spot for an individual defender.
 *
 * Reads `<sport>_roster_config`, the lineup AllFantasy runs, and not the `roster_positions` an import carries: an imported
 * league is scored by its host, and its rules here stay as they were.
 */
export function leagueStartsDefenders(sport: string, settings: unknown): boolean {
  if (sport !== 'NFL' && sport !== 'NCAAF') return false
  return Object.keys(idpStarterSlotsOf(savedIdpLineup(sport, settings)?.starters)).length > 0
}

/**
 * A stat line without its defender stats when the player is not a defender.
 *
 * The feeds put one player's own fumble recovery and a defender's in the same field, so without this a running back who falls
 * on his own fumble would be paid for a defensive fumble recovery. A position we do not know keeps its whole line.
 */
export function withoutDefenderStatsForOffense(
  categories: readonly ScoringCategory[],
  stats: Record<string, number>,
  position: string | null | undefined,
): Record<string, number> {
  const side = sideOfBall(position)
  if (side !== 'O' && side !== 'ST') return stats
  const drop = categories.filter((category) => category.group === 'idp' && category.key in stats)
  if (drop.length === 0) return stats
  const kept = { ...stats }
  for (const { key } of drop) delete kept[key]
  return kept
}

/** The scorer's defender categories, in the names the IDP pages' weekly stat lines use (lib/idp/statIngestionEngine.ts). */
const STAT_LINE_KEYS: Readonly<Record<string, readonly string[]>> = {
  idp_solo: ['idp_solo_tackle'],
  idp_assist: ['idp_assist_tackle'],
  // Those lines split every tackle into solo or assisted and carry no total.
  idp_tkl: ['idp_solo_tackle', 'idp_assist_tackle'],
  idp_tackle: ['idp_solo_tackle', 'idp_assist_tackle'],
  idp_sack: ['idp_sack'],
  idp_int: ['idp_interception'],
  idp_pd: ['idp_pass_defended'],
  idp_ff: ['idp_forced_fumble'],
  idp_fr: ['idp_fumble_recovery'],
  idp_td: ['idp_defensive_touchdown'],
  idp_safety: ['idp_safety'],
  idp_tfl: ['idp_tackle_for_loss'],
  idp_qb_hit: ['idp_qb_hit'],
  idp_blk_kick: ['idp_blocked_kick'],
  idp_sack_yd: ['idp_sack_yardage'],
}

/** What each defensive play is worth in the league's own scoring, keyed for the IDP pages' stat lines. */
export function defenderPointsByStatLine(rules: Pick<LeagueScoringRules, 'categories' | 'overrides'>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const category of rules.categories) {
    if (category.group !== 'idp') continue
    const points = rules.overrides[category.key] ?? category.defaultPoints
    for (const key of STAT_LINE_KEYS[category.key] ?? []) if (points) out[key] = (out[key] ?? 0) + points
  }
  return out
}
