/**
 * A King of the Hill league stays on FAAB waivers.
 *
 * The rule the league is created with: a dethroned King's top scorers go to waivers, "where the previous King
 * or any other manager can bid on them using FAAB". The league is created on FAAB
 * (createCanonicalLeagueInTransaction) and every screen says FAAB, so a later switch to rolling or
 * first-come waivers would leave the league playing something none of its rules describe.
 *
 * The budget, the minimum bid and when waivers run stay the commissioner's to set. Only the TYPE is fixed,
 * and only while the league plays for a crown.
 *
 * Checked by the three places a commissioner can save a waiver type: the settings patch
 * (lib/league/execute-league-settings-patch.ts) and the two waiver settings routes.
 */
import { normalizeWaiverTypeForEngine } from '@/lib/waiver-wire/waiver-engine-config'
import { isKingOfTheHillLeague } from './rules'

export const KOTH_FAAB_ONLY_CODE = 'king_of_the_hill_faab_only'
export const KOTH_FAAB_ONLY_MESSAGE =
  'King of the Hill leagues use FAAB waivers: a dethroned King’s players go to waivers for the whole league to bid on. You can still change the FAAB budget, the minimum bid and when waivers run.'

/**
 * True when a request names a waiver type that is not FAAB. Not sent, empty or FAAB: false, so a caller that
 * has to load the league to ask the question below can skip the read for the saves that cannot be refused.
 */
export function waiverTypeLeavesFaab(requestedWaiverType: unknown): boolean {
  if (typeof requestedWaiverType !== 'string' || requestedWaiverType.trim() === '') return false
  return normalizeWaiverTypeForEngine(requestedWaiverType) !== 'faab'
}

/** True when this request would move a King of the Hill league off FAAB. Not sent, empty or FAAB: never. */
export function kothRefusesWaiverType(
  league: { leagueType?: string | null; leagueVariant?: string | null; settings?: unknown } | null | undefined,
  requestedWaiverType: unknown,
): boolean {
  return waiverTypeLeavesFaab(requestedWaiverType) && isKingOfTheHillLeague(league)
}
