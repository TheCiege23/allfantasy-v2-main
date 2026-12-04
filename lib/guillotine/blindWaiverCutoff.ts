/**
 * The guillotine blind FAAB auction: during the blind window before the sport's scheduled waiver run
 * (and the hold anchored on a chop), claims are HELD, so every bid on a chopped team's players is
 * settled together, highest bid first, instead of first-come-first-served.
 *
 * ⚠ ONE RULE, TWO WAIVER ENGINES. This lived privately in lib/redraft/waiverEngine.ts, which settles
 * `RedraftWaiverClaim` — but the native league's waiver screen files `WaiverClaim` rows, settled by
 * lib/waiver-wire/process-engine.ts, which never held anything. So a native Guilly league's claims on
 * a chopped roster went out in claim order. Both engines now read the cutoff here.
 */
import { prisma } from '@/lib/prisma'
import { getChopHoldStart, getWaiverBlindWindowStart } from './sportConfig'
import { byeDayEnabled, byeDayHoldEndsAt, supportsByeDay } from './byeDay'
import { guillotineByeDayKey } from './byeDayLoad'

/**
 * NBA and NFL (owner's decision, 2026-10-17); MLB and NHL added 2026-10-27, once their Guilly schedules
 * were re-timed to their real week windows (lib/guillotine/sportConfig.ts) so the window covers the
 * chop. Other sports settle every run until their schedules are checked.
 */
export const BLIND_WAIVER_GUILLOTINE_SPORTS: ReadonlySet<string> = new Set(['NBA', 'NFL', 'MLB', 'NHL'])

export type BlindWaiverLeague = { sport: string | null; guillotineMode: boolean | null; leagueVariant: string | null }

/**
 * Pure. Claims submitted BEFORE the returned instant are due; later ones wait for the run. Null when
 * nothing is held (not a blind-auction Guilly league, or outside every window).
 */
export function isBlindAuctionLeague(league: BlindWaiverLeague): boolean {
  const isGuillotine = league.guillotineMode === true || String(league.leagueVariant ?? '').toLowerCase() === 'guillotine'
  return isGuillotine && BLIND_WAIVER_GUILLOTINE_SPORTS.has(String(league.sport ?? '').toUpperCase())
}

export function blindWaiverCutoff(league: BlindWaiverLeague, lastChopAt: Date | null | undefined, now: Date): Date | null {
  if (!isBlindAuctionLeague(league)) return null
  const sport = String(league.sport ?? '').toUpperCase()
  // The earlier of the calendar window and a hold anchored on the chop itself (an early or late chop).
  const starts = [getWaiverBlindWindowStart(sport, now), getChopHoldStart(sport, lastChopAt, now)].filter((d): d is Date => d != null)
  if (starts.length === 0) return null
  return new Date(Math.min(...starts.map((d) => d.getTime())))
}

/** Reads the league and its latest chop. Never throws: an unreadable row means no hold, as before. */
export async function guillotineClaimsCutoff(leagueId: string, now: Date, known?: BlindWaiverLeague | null): Promise<Date | null> {
  let league: BlindWaiverLeague | null = known ?? null
  if (!league) {
    try {
      league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, guillotineMode: true, leagueVariant: true } })
    } catch {
      return null
    }
  }
  if (!league) return null
  const isGuillotine = league.guillotineMode === true || String(league.leagueVariant ?? '').toLowerCase() === 'guillotine'
  // Skip the chop read for every league the rule cannot apply to.
  if (!isGuillotine || (!isBlindAuctionLeague(league) && !supportsByeDay(league.sport))) return null
  let lastChop: { choppedAt: Date | null; choppedInPeriod: number | null } | null = null
  try {
    lastChop = await prisma.guillotineRosterState.findFirst({
      where: { leagueId, choppedAt: { not: null } },
      orderBy: { choppedAt: 'desc' },
      select: { choppedAt: true, choppedInPeriod: true },
    })
  } catch {
    lastChop = null
  }
  /*
   * A bye-day league (./byeDay.ts): every claim made after the chop waits for the run the morning after the bye day,
   * so all bids on the chopped team's players are settled together, before the next counting game. That replaces the
   * sport's calendar window, which was set for a chop that lands a day into the new week.
   */
  const bye = await byeDayHold(leagueId, league.sport, lastChop, now)
  if (bye !== undefined) return bye
  return isBlindAuctionLeague(league) ? blindWaiverCutoff(league, lastChop?.choppedAt, now) : null
}

/**
 * Pure. In a bye-day league after a chop: the chop instant while the award is still ahead (claims after it wait),
 * null once the award time has come (the run settles them all). Undefined when the bye-day rule does not apply.
 */
export function byeDayClaimsCutoff(args: { choppedAt: Date | null | undefined; byeDayKey: string | null; now: Date }): Date | null | undefined {
  if (!args.byeDayKey || !args.choppedAt) return undefined
  return args.now < byeDayHoldEndsAt(args.byeDayKey) ? args.choppedAt : null
}

async function byeDayHold(
  leagueId: string,
  sport: string | null,
  lastChop: { choppedAt: Date | null; choppedInPeriod: number | null } | null,
  now: Date,
): Promise<Date | null | undefined> {
  if (!lastChop?.choppedAt || lastChop.choppedInPeriod == null || !supportsByeDay(sport)) return undefined
  let row: { settings: unknown; season: number | null } | null = null
  try {
    row = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, season: true } })
  } catch {
    return undefined
  }
  if (!row?.season || !byeDayEnabled(row.settings, sport)) return undefined
  const byeDayKey = await guillotineByeDayKey({ leagueId, sport, settings: row.settings, season: row.season, week: lastChop.choppedInPeriod + 1 }).catch(() => null)
  return byeDayClaimsCutoff({ choppedAt: lastChop.choppedAt, byeDayKey, now })
}
