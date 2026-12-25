/**
 * Position limits: the most players of one position a team may hold ("at most 3 quarterbacks"). A
 * commissioner's rule, off until set, for leagues hosted on AllFantasy. An imported league's limits belong
 * to its own site and are never judged here.
 *
 * Stored in `League.settings.position_limits` as `{ QB: 3, K: 1 }`. A position that is not listed has no
 * limit. No table, so nothing to migrate and nothing changes for a league that never sets one.
 *
 * Every way a manager adds a player asks the same question here: free agents, waiver claims (when filed and
 * again when they run), trades (offer, acceptance and settlement), the Guilly chop auction, and drafts (live
 * picks, auction nominations and bids).
 *
 * ⚠ A MOVE IS REFUSED ONLY WHEN IT RAISES A POSITION ABOVE ITS LIMIT. A limit set mid-season can leave a team
 * already over it. That team can still drop, trade away or swap like for like; it just cannot add more.
 *
 * ⚠ IR AND TAXI DO NOT COUNT, the same as the roster size (lib/league/rosterLimit.ts): a team whose quarterback
 * is on IR can replace him. Bringing him back is never refused, even if that puts the team over.
 *
 * Left out on purpose: a commissioner's own roster moves, keepers, promoted devy players, rookie, college and
 * dispersal drafts, restricted free agent offers and Pirate steals.
 *
 * ⚠ A PLAYER WHOSE POSITION IS NOT ON FILE IS NOT COUNTED. Refusing a fair move over a gap in our data is worse
 * than counting one player too few.
 *
 * Pure and safe for the browser. The database half is ./positionLimitsServer.ts.
 */
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { REFERENCE_NFL_BUCKETS } from '@/lib/sports-data-gateway/canonical/canonicalPosition'

export const POSITION_LIMITS_SETTINGS_KEY = 'position_limits'
export const MAX_POSITION_LIMIT = 40

/** Position key → the most a team may hold. */
export type PositionLimits = Readonly<Record<string, number>>

/**
 * The positions a limit can be set on, per sport, in the order they are listed.
 *
 * Broad groups where the feeds disagree on the fine ones: a college guard is only ever "G", so NBA and NCAAB
 * limit guards, forwards and centers; a pitcher is SP, RP or just "P"; hockey wings are LW, RW or "W".
 */
const GROUPS: Readonly<Record<string, readonly string[]>> = {
  NFL: ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB'],
  NCAAF: ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB'],
  NBA: ['G', 'F', 'C'],
  NCAAB: ['G', 'F', 'C'],
  MLB: ['C', '1B', '2B', '3B', 'SS', 'OF', 'DH', 'P'],
  NHL: ['C', 'W', 'D', 'G'],
  SOCCER: ['GK', 'DEF', 'MID', 'FWD'],
}

/** Football's defensive groups are the app's own (canonicalPosition.ts), not a second copy of them here. */
const FOOTBALL: Readonly<Record<string, string>> = {
  HB: 'RB', FB: 'RB', PK: 'K', DST: 'DEF', 'D/ST': 'DEF', D: 'DEF', DEFENSE: 'DEF',
  ...Object.fromEntries(['DL', 'LB', 'DB'].flatMap((group) => REFERENCE_NFL_BUCKETS.buckets[group]!.map((position) => [position, group]))),
}
const BASKETBALL: Readonly<Record<string, string>> = { PG: 'G', SG: 'G', SF: 'F', PF: 'F' }
const ALIASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  NFL: FOOTBALL,
  NCAAF: FOOTBALL,
  NBA: BASKETBALL,
  NCAAB: BASKETBALL,
  MLB: { LF: 'OF', CF: 'OF', RF: 'OF', SP: 'P', RP: 'P', CP: 'P' },
  NHL: { LW: 'W', RW: 'W' },
  SOCCER: {
    GKP: 'GK', G: 'GK', GOALKEEPER: 'GK',
    D: 'DEF', DF: 'DEF', CB: 'DEF', LB: 'DEF', RB: 'DEF', LWB: 'DEF', RWB: 'DEF', DEFENDER: 'DEF',
    M: 'MID', MF: 'MID', CM: 'MID', CDM: 'MID', CAM: 'MID', DM: 'MID', LM: 'MID', RM: 'MID', AM: 'MID', MIDFIELDER: 'MID',
    F: 'FWD', FW: 'FWD', ST: 'FWD', CF: 'FWD', LW: 'FWD', RW: 'FWD', SS: 'FWD', FORWARD: 'FWD', ATTACKER: 'FWD',
  },
}

function sportKey(sport: string | null | undefined): string {
  return String(sport ?? '').trim().toUpperCase()
}

/** Every position this sport can limit. Empty for a sport we do not know. */
export function positionLimitGroups(sport: string | null | undefined): readonly string[] {
  return GROUPS[sportKey(sport)] ?? []
}

/**
 * The position a player counts at, or null when it is not one we can limit. A player listed at two positions
 * ("SS,2B", "G-F") counts once, at the first.
 */
export function positionLimitGroup(sport: string | null | undefined, position: string | null | undefined): string | null {
  const key = sportKey(sport)
  const groups = GROUPS[key]
  if (!groups) return null
  const whole = String(position ?? '').trim().toUpperCase()
  if (!whole) return null
  const aliases = ALIASES[key] ?? {}
  // "D/ST" is one position spelled with a slash, so the whole string is tried before it is split.
  for (const token of [whole, whole.split(/[-/,|\s]+/)[0]!]) {
    const group = aliases[token] ?? token
    if (groups.includes(group)) return group
  }
  return null
}

/**
 * Untrusted input to clean limits, or null when it is not a limits map for this sport. A blank, null or 0 entry
 * means "no limit" and is dropped.
 */
export function parsePositionLimits(sport: string | null | undefined, raw: unknown): PositionLimits | null {
  if (raw == null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) return null
  const groups = positionLimitGroups(sport)
  const out: Record<string, number> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const group = key.trim().toUpperCase()
    if (!groups.includes(group)) return null
    if (value === null || value === '' || value === 0) continue
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_POSITION_LIMIT) return null
    out[group] = value
  }
  // Listed in the sport's order, so the same limits always store and print the same way.
  return Object.fromEntries(groups.filter((g) => out[g] != null).map((g) => [g, out[g]!]))
}

/** The league's limits: none for an imported league, and none when what is stored cannot be read. */
export function leaguePositionLimits(league: { sport: unknown; platform: string | null; settings: unknown } | null | undefined): PositionLimits {
  if (!league || !isNativePlatform(league.platform)) return {}
  const settings = league.settings
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {}
  return parsePositionLimits(String(league.sport ?? 'NFL'), (settings as Record<string, unknown>)[POSITION_LIMITS_SETTINGS_KEY]) ?? {}
}

export function hasPositionLimits(limits: PositionLimits): boolean {
  return Object.keys(limits).length > 0
}

export function countByPositionGroup(sport: string | null | undefined, positions: Iterable<string | null | undefined>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const position of positions) {
    const group = positionLimitGroup(sport, position)
    if (group) counts.set(group, (counts.get(group) ?? 0) + 1)
  }
  return counts
}

export type PositionLimitBreach = { position: string; limit: number; count: number }

/** The first position this move pushes past its limit, or null. See the header: it must also go UP. */
export function positionLimitBreach(args: {
  sport: string | null | undefined
  limits: PositionLimits
  before: Iterable<string | null | undefined>
  after: Iterable<string | null | undefined>
}): PositionLimitBreach | null {
  if (!hasPositionLimits(args.limits)) return null
  const before = countByPositionGroup(args.sport, args.before)
  const after = countByPositionGroup(args.sport, args.after)
  for (const [position, limit] of Object.entries(args.limits)) {
    const count = after.get(position) ?? 0
    if (count > limit && count > (before.get(position) ?? 0)) return { position, limit, count }
  }
  return null
}

/** Whether one more player at `position` fits under the limit for a team already holding `held`. */
export function positionLimitAllows(args: {
  sport: string | null | undefined
  limits: PositionLimits
  held: readonly (string | null | undefined)[]
  position: string | null | undefined
}): boolean {
  return positionLimitBreach({ sport: args.sport, limits: args.limits, before: args.held, after: [...args.held, args.position] }) === null
}

/** For a refusal's text only; screens match on it to say the same thing in Spanish (positionLimitText.ts). */
export function positionLimitMessage(breach: PositionLimitBreach, team?: string | null): string {
  const who = team?.trim() ? `${team.trim()} would` : 'You would'
  return `Position limit: ${who} have ${breach.count} at ${breach.position}, and this league allows ${breach.limit}.`
}
