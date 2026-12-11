import { isPirateLeague, isProtectionLocked, pirateClaimsEnabled, protectedIds, readPirateRules } from './rules'
import { pirateLockAt, pirateScoringPeriod } from './period'
import type { Prisma } from '@prisma/client'

export const RESERVED_CLAIM_STATES = ['pending', 'countered', 'processing', 'queued']

/** Once selected, the player and any agreed return stay available until the claim resolves. */
export async function assertNotReservedByPirateClaim(
  db: Prisma.TransactionClient,
  rosterId: string,
  playerId: string,
): Promise<void> {
  const claim = await db.pirateClaim.findFirst({
    where: {
      OR: [
        { loserRosterId: rosterId, playerId, status: { in: RESERVED_CLAIM_STATES } },
        // The winner's offered return player stays put until the loser answers or the window closes.
        { winnerRosterId: rosterId, offeredPlayerId: playerId, status: 'pending' },
        { winnerRosterId: rosterId, settledReturnPlayerId: playerId, status: 'queued' },
      ],
    },
    select: { id: true },
  })
  if (claim) throw new Error('This player is reserved by a Pirate claim until it settles.')
}

/**
 * After a loss, the loser's unprotected players stay on the roster until the winner picks or the
 * selection window closes. This holds under EVERY trade policy: otherwise the loser could trade or
 * drop the best unprotected player before the winner chooses.
 */
export async function assertNotOpenToPirateSelection(
  db: Prisma.TransactionClient,
  rosterId: string,
  playerId: string,
  now = new Date(),
): Promise<void> {
  const pending = await db.pirateClaim.findMany({
    where: { loserRosterId: rosterId, status: 'awaiting_selection', selectionDeadlineAt: { gt: now } },
    select: { leagueId: true, seasonId: true, week: true },
  })
  if (!pending.length) return
  const [player, locks] = await Promise.all([
    db.redraftRosterPlayer.findFirst({ where: { rosterId, playerId, droppedAt: null }, select: { addedAt: true } }),
    db.pirateProtectionSet.findMany({
      where: { rosterId, OR: pending.map(({ seasonId, week }) => ({ seasonId, week })) },
      select: { seasonId: true, week: true, lockAt: true, status: true, playerIds: true },
    }),
  ])
  for (const claim of pending) {
    const lock = locks.find((item) => item.seasonId === claim.seasonId && item.week === claim.week)
    if (protectedIds(lock).includes(playerId)) continue
    // A player added after that week's lock was never in the losing lineup, so the winner cannot take him.
    const lockAt = lock?.lockAt ?? await claimWeekLockAt(db, claim)
    if (player && lockAt && player.addedAt > lockAt) continue
    throw new Error('The manager who beat you can still claim this unprotected player. You can move him once they pick or their window closes.')
  }
}

async function claimWeekLockAt(db: Prisma.TransactionClient, claim: { leagueId: string; seasonId: string; week: number }) {
  const [league, season] = await Promise.all([
    db.league.findUnique({ where: { id: claim.leagueId }, select: { sport: true } }),
    db.redraftSeason.findUnique({ where: { id: claim.seasonId }, select: { season: true } }),
  ])
  return league && season ? pirateLockAt(league.sport, season.season, claim.week, db) : null
}

/** Drops share the selected-claim reservation, and preserve the exposed pool under the default rules. */
export async function assertPirateDropAllowed(db: Prisma.TransactionClient, rosterId: string, playerId: string, now = new Date()) {
  await assertNotReservedByPirateClaim(db, rosterId, playerId)
  await assertNotOpenToPirateSelection(db, rosterId, playerId, now)
  const roster = await db.redraftRoster.findUnique({
    where: { id: rosterId },
    select: { season: { select: {
      id: true, season: true, currentWeek: true, totalWeeks: true, playoffStartWeek: true, status: true,
      league: { select: { id: true, sport: true, leagueType: true, leagueVariant: true, settings: true } },
    } } },
  })
  const season = roster?.season
  if (!season || !isPirateLeague(season.league) || season.status === 'complete') return
  const rules = readPirateRules(season.league.settings)
  if (rules.tradePolicy !== 'protected_only') return

  // During games the default rules also keep this week's unprotected pool in place.
  const period = await pirateScoringPeriod(season.league, season, db)
  if (!pirateClaimsEnabled(period.week, season.playoffStartWeek, rules) || !isProtectionLocked(period.lockAt, now)) return
  const [player, lock] = await Promise.all([
    db.redraftRosterPlayer.findFirst({ where: { rosterId, playerId, droppedAt: null }, select: { addedAt: true } }),
    db.pirateProtectionSet.findFirst({
      where: { seasonId: season.id, rosterId, week: period.week },
      select: { lockAt: true, status: true, playerIds: true },
    }),
  ])
  const lockAt = lock?.lockAt ?? period.lockAt
  if (player && lockAt && player.addedAt > lockAt) return
  if (!protectedIds(lock).includes(playerId)) {
    throw new Error('This unprotected player is eligible for a Pirate claim and cannot be dropped yet.')
  }
}
