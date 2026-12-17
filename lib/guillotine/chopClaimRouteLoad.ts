import 'server-only'

/** Server half of ./chopClaimRoute.ts: which way a league's released players can be had after one chop. */
import { byeDayAwardAt } from './byeDay'
import { guillotineByeDayKey } from './byeDayLoad'
import { readChopAuctionRule } from './chopAuction'
import type { ChopClaimRoute } from './chopClaimRoute'

export type ChopClaimRouteInput = {
  leagueId: string
  sport: string | null | undefined
  season: number | null | undefined
  settings: unknown
  /** The chop's week (the last week of its period). */
  week: number
  /** The release timing the chop actually has (./releaseTiming.ts `leagueReleaseTiming`). */
  timing: string | null | undefined
}

export type ChopClaimRouteDeps = {
  /** `faab` / `fcfs` / `rolling` …; an auction needs FAAB, as `openChopAuctionForSeason` does. */
  waiverType?: (leagueId: string) => Promise<string | null>
  byeDayKey?: typeof guillotineByeDayKey
  now?: Date
}

async function loadWaiverType(leagueId: string): Promise<string | null> {
  const { getEffectiveLeagueWaiverSettings } = await import('@/lib/waiver-wire/settings-service')
  return (await getEffectiveLeagueWaiverSettings(leagueId)).normalizedWaiverType ?? null
}

/** Never throws: a read that fails falls back to the league's own release setting, as before. */
export async function chopClaimRoute(input: ChopClaimRouteInput, deps: ChopClaimRouteDeps = {}): Promise<ChopClaimRoute> {
  const auction = readChopAuctionRule(input.settings)
  if (auction.enabled) {
    // Off FAAB the auction is skipped and its players go to waivers (./chopAuctionRun.ts).
    const type = await (deps.waiverType ?? loadWaiverType)(input.leagueId).catch(() => null)
    if (type === 'faab') return { kind: 'auction', startDelayMinutes: auction.startDelayMinutes }
  }
  if (input.timing === 'immediate') return { kind: 'free_agents' }
  if (input.season != null) {
    // The bye day opens the week AFTER the chop.
    const key = await (deps.byeDayKey ?? guillotineByeDayKey)({
      leagueId: input.leagueId,
      sport: input.sport,
      settings: input.settings,
      season: input.season,
      week: input.week + 1,
    }).catch(() => null)
    const awardAt = key ? byeDayAwardAt(key) : null
    // A chop that landed after the hold has already lifted waits for the next run like any other.
    if (awardAt && awardAt.getTime() > (deps.now ?? new Date()).getTime()) return { kind: 'bye_day', awardAt }
  }
  return { kind: 'waivers' }
}
