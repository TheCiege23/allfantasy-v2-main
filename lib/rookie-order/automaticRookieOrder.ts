/** Standard rookie seating is available to every league. Paid live automation
 * and lottery draws are resolved independently before ordinary seating. */
import { isSeasonTotalBestBallLeague } from '@/lib/bestball/seasonTotalLeague'

export type AutomaticRookieOrderMethod = 'max_pf' | 'reverse_standings' | 'reverse_points'

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

/** PURE: what the league's toggle says. `unset` is a league that never saved one. */
export function automaticRookieOrderSwitch(settings: unknown): 'on' | 'off' | 'unset' {
  const enabled = record(record(settings).rookie_draft_order).enabled
  return enabled === true ? 'on' : enabled === false ? 'off' : 'unset'
}

/**
 * PURE: the standings method the league asks for, or null when it seats its own order. `configMethod`
 * is the dynasty settings' order method (`DynastyLeagueConfig.rookiePickOrderMethod`), when known.
 */
export function automaticRookieOrderFromSettings(
  settings: unknown,
  configMethod?: string | null,
): AutomaticRookieOrderMethod | null {
  const state = automaticRookieOrderSwitch(settings)
  if (state === 'off') return null
  const mode = record(record(settings).rookie_draft_order).mode
  if (state === 'on') return mode === 'worst_to_first' ? 'reverse_standings' : 'max_pf'
  if (configMethod === 'commissioner' || configMethod === 'weighted_lottery' || configMethod === 'lottery') return null
  return configMethod === 'reverse_standings' || configMethod === 'worst_to_first' ? 'reverse_standings' : 'max_pf'
}

export async function automaticRookieOrderMethod(
  league: { userId: string | null; settings: unknown; leagueType?: string | null; bestBallMode?: boolean | null },
  deps: { isEntitled?: (userId: string) => Promise<boolean>; configMethod?: string | null } = {},
): Promise<AutomaticRookieOrderMethod | null> {
  const method = automaticRookieOrderFromSettings(league.settings, deps.configMethod)
  // In cumulative best ball every lineup is already optimal, so PF equals Max PF.
  if (method && isSeasonTotalBestBallLeague(league) &&
      (method === 'reverse_standings' || (automaticRookieOrderSwitch(league.settings) === 'unset' && !deps.configMethod))) {
    return 'reverse_points'
  }
  return method
}
