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
import { LATE_CHOP_HOLD_HOURS, getChopHoldStart, getNextWaiverTime, getWaiverBlindWindowStart } from './sportConfig'
import { byeDayAwardAt, byeDayEnabled, supportsByeDay } from './byeDay'
import { guillotineByeDayKey } from './byeDayLoad'

/**
 * NBA and NFL (owner's decision, 2026-10-17); MLB and NHL added 2026-10-27, once their Guilly schedules
 * were re-timed to their real week windows (lib/guillotine/sportConfig.ts) so the window covers the
 * chop; NCAAF added 2026-12-15 (owner's decision) the same way, and NCAAB and soccer 2026-12-27. That is every sport.
 */
export const BLIND_WAIVER_GUILLOTINE_SPORTS: ReadonlySet<string> = new Set(['NBA', 'NFL', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'])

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

/**
 * Pure. When the hold `blindWaiverCutoff` reports at `now` lets its claims go: the sport's scheduled run for the
 * calendar window and for an early chop, LATE_CHOP_HOLD_HOURS after a late chop. Null when nothing is held.
 *
 * Added 2026-12-15 for the waiver run that has to plan the NEXT run around a hold (lib/waiver-wire/
 * guilly-held-claims.ts). It asks the cutoff itself at each instant a hold can end rather than repeating the
 * early/late rule, so the hold and its end can never disagree.
 */
export function blindWaiverReleaseAt(league: BlindWaiverLeague, lastChopAt: Date | null | undefined, now: Date): Date | null {
  const held = blindWaiverCutoff(league, lastChopAt, now)
  if (!held) return null
  const sport = String(league.sport ?? '').toUpperCase()
  const ends = [getNextWaiverTime(sport, now), lastChopAt ? new Date(lastChopAt.getTime() + LATE_CHOP_HOLD_HOURS * 60 * 60 * 1000) : null]
    .filter((d): d is Date => d != null && d.getTime() > now.getTime())
    .sort((a, b) => a.getTime() - b.getTime())
  for (const end of ends) {
    const then = blindWaiverCutoff(league, lastChopAt, end)
    // Released: nothing is held any more, or the cutoff moved on and the oldest held claims are now due.
    if (!then || then.getTime() > held.getTime()) return end
  }
  return null
}

/** What the readers below need: the league, its latest chop, and the bye-day hold (undefined = no bye-day rule). */
type ClaimsHoldRead = { league: BlindWaiverLeague; lastChopAt: Date | null; bye: { cutoff: Date; awardAt: Date } | null | undefined }

/** Reads the league and its latest chop. Never throws: an unreadable row means no hold, as before. */
export async function guillotineClaimsCutoff(leagueId: string, now: Date, known?: BlindWaiverLeague | null): Promise<Date | null> {
  const read = await readClaimsHold(leagueId, now, known)
  if (!read) return null
  if (read.bye !== undefined) return read.bye?.cutoff ?? null
  return isBlindAuctionLeague(read.league) ? blindWaiverCutoff(read.league, read.lastChopAt, now) : null
}

/**
 * When the hold `guillotineClaimsCutoff` reports at `now` releases its claims (2026-12-15). Never throws.
 *
 * A bye-day hold ends at the award time the league page shows (./byeDay.ts `byeDayAwardAt`), so a run planned
 * around the hold lands on that time and not before it.
 */
export async function guillotineClaimsReleaseAt(leagueId: string, now: Date, known?: BlindWaiverLeague | null): Promise<Date | null> {
  const read = await readClaimsHold(leagueId, now, known)
  if (!read) return null
  if (read.bye !== undefined) return read.bye?.awardAt ?? null
  return isBlindAuctionLeague(read.league) ? blindWaiverReleaseAt(read.league, read.lastChopAt, now) : null
}

/**
 * A bye-day league between its chop and its award (2026-12-16): the cron runs no waivers for it until the award.
 *
 * The cron runs a league once per UTC day (lib/waiver-wire/guilly-held-claims.ts). A run in between, for a claim made
 * before the chop, can spend the award day, and the bids on the chopped team's players would then wait until after
 * the next day's games. Nothing is lost by waiting: the day in between counts for no one.
 */
export async function byeDayAwardPending(leagueId: string, now: Date, known?: BlindWaiverLeague | null): Promise<boolean> {
  const read = await readClaimsHold(leagueId, now, known)
  return read?.bye != null
}

async function readClaimsHold(leagueId: string, now: Date, known?: BlindWaiverLeague | null): Promise<ClaimsHoldRead | null> {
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
  return { league, lastChopAt: lastChop?.choppedAt ?? null, bye }
}

/**
 * Pure. In a bye-day league after a chop: the chop instant while the award is still ahead (claims after it wait),
 * null once the award time has come (the run settles them all). Undefined when the bye-day rule does not apply.
 */
export function byeDayClaimsCutoff(args: { choppedAt: Date | null | undefined; byeDayKey: string | null; now: Date }): Date | null | undefined {
  if (!args.byeDayKey || !args.choppedAt) return undefined
  return args.now < byeDayAwardAt(args.byeDayKey) ? args.choppedAt : null
}

async function byeDayHold(
  leagueId: string,
  sport: string | null,
  lastChop: { choppedAt: Date | null; choppedInPeriod: number | null } | null,
  now: Date,
): Promise<ClaimsHoldRead['bye']> {
  if (!lastChop?.choppedAt || lastChop.choppedInPeriod == null || !supportsByeDay(sport)) return undefined
  let row: { settings: unknown; season: number | null } | null = null
  try {
    row = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, season: true } })
  } catch {
    return undefined
  }
  if (!row?.season || !byeDayEnabled(row.settings, sport)) return undefined
  const byeDayKey = await guillotineByeDayKey({ leagueId, sport, settings: row.settings, season: row.season, week: lastChop.choppedInPeriod + 1 }).catch(() => null)
  const cutoff = byeDayClaimsCutoff({ choppedAt: lastChop.choppedAt, byeDayKey, now })
  return cutoff && byeDayKey ? { cutoff, awardAt: byeDayAwardAt(byeDayKey) } : cutoff === undefined ? undefined : null
}
