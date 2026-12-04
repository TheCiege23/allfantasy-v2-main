/**
 * The chop-night auction's HOLD on waivers and free agency (./chopAuction.ts).
 *
 * 🛑 TWO PATHS MUST NEVER BOTH AWARD ONE PLAYER. While a league's auction is scheduled or live, each of its players
 * not yet sold or passed is held: a waiver claim on him is refused when it is filed (lib/waiver-wire/
 * transaction-eligibility.ts) and FAILS with CHOP_AUCTION_WAIVER_MESSAGE at the waiver run (lib/waiver-wire/
 * process-engine.ts), and a free-agent add is refused. Once his lot closes unsold he is released to the normal rules
 * (the chop's own waiver hold, then free agency).
 *
 * ⚠ THE GAP BETWEEN THE CHOP AND THE AUCTION OPENING IS HELD TOO. The chop lands in score-sync and the auction is
 * opened by the step right after it — and if that step fails, by the next tick. Between the two, the chop's players
 * are listed in GuillotineWaiverRelease but no auction row exists yet. So when the rule is on, the latest chop's
 * players with no auction recorded for that week are held as "opening", for OPEN_WINDOW_MS after the chop at most
 * (a chop that never gets its auction must not hold its players forever).
 *
 * Cheap for every other league: nothing is read unless the league's settings have the rule on, or `force` is set.
 */
import { prisma } from '@/lib/prisma'
import { auctionHeldPlayerIds, CHOP_AUCTION_EVENT, OPEN_WINDOW_MS, readAuctionState, readChopAuctionRule } from './chopAuction'

export const CHOP_AUCTION_WAIVER_MESSAGE =
  "This player is in the league's live chop-night auction. Bid on him in the auction room; if nobody buys him he goes to waivers when his turn ends."

type HoldDb = Pick<typeof prisma, 'guillotineEventLog' | 'guillotineWaiverRelease'>

/**
 * The player ids held by the league's chop-night auction right now. Throws when the state cannot be read (a caller
 * that settles players must not settle them on a guess; one that only lists them may catch).
 */
export async function loadChopAuctionHeldPlayerIds(
  leagueId: string,
  settings: unknown,
  opts: { now?: Date; db?: HoldDb } = {},
): Promise<Set<string>> {
  if (!readChopAuctionRule(settings).enabled) return new Set()
  const db = opts.db ?? prisma
  const now = opts.now ?? new Date()
  const latestRelease = await db.guillotineWaiverRelease.findFirst({
    where: { leagueId },
    orderBy: [{ availableAt: 'desc' }],
    select: { scoringPeriod: true, seasonId: true, availableAt: true },
  })
  const rows = await db.guillotineEventLog.findMany({
    where: { leagueId, eventType: CHOP_AUCTION_EVENT },
    orderBy: { createdAt: 'desc' },
    take: 3,
    select: { metadata: true },
  })
  const states = rows.map((r) => readAuctionState(r.metadata)).filter((s): s is NonNullable<typeof s> => s != null)
  const held = new Set<string>()
  for (const s of states) for (const id of auctionHeldPlayerIds(s)) held.add(id)
  if (
    latestRelease &&
    now.getTime() - new Date(latestRelease.availableAt).getTime() < OPEN_WINDOW_MS &&
    !states.some((s) => s.week === latestRelease.scoringPeriod && s.guillotineSeasonId === latestRelease.seasonId)
  ) {
    const opening = await db.guillotineWaiverRelease.findMany({
      where: { leagueId, seasonId: latestRelease.seasonId, scoringPeriod: latestRelease.scoringPeriod },
      select: { playerId: true },
    })
    for (const r of opening) held.add(r.playerId)
  }
  return held
}

/** Throws CHOP_AUCTION_WAIVER_MESSAGE when `playerId` is held by the league's auction. A read failure holds nothing. */
export async function assertNotInChopAuction(leagueId: string, playerId: string, settings: unknown): Promise<void> {
  if (!readChopAuctionRule(settings).enabled) return
  let held: Set<string>
  try {
    held = await loadChopAuctionHeldPlayerIds(leagueId, settings)
  } catch (error) {
    // A claim filed now is still refused at the waiver run if he is held then (process-engine fails closed).
    console.warn('[guillotine] chop auction hold unreadable at claim time', { leagueId, error: error instanceof Error ? error.message : String(error) })
    return
  }
  if (held.has(playerId)) throw new Error(CHOP_AUCTION_WAIVER_MESSAGE)
}
