import { isPirateLeague, isProtectionLocked, pirateClaimsEnabled, protectedIds, readPirateRules } from './rules'
import { pirateScoringPeriod } from './period'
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
        { winnerRosterId: rosterId, settledReturnPlayerId: playerId, status: 'queued' },
      ],
    },
    select: { id: true },
  })
  if (claim) throw new Error('This player is reserved by a Pirate claim until it settles.')
}

/** Drops share the selected-claim reservation, and preserve the exposed pool under the default rules. */
export async function assertPirateDropAllowed(db: Prisma.TransactionClient, rosterId: string, playerId: string, now = new Date()) {
  await assertNotReservedByPirateClaim(db, rosterId, playerId)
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

  const period = await pirateScoringPeriod(season.league, season, db)
  const pending = await db.pirateClaim.findMany({
    where: { seasonId: season.id, loserRosterId: rosterId, status: 'awaiting_selection', selectionDeadlineAt: { gt: now } },
    select: { week: true },
  })
  const activeWeek = pirateClaimsEnabled(period.week, season.playoffStartWeek, rules) && isProtectionLocked(period.lockAt, now)
    ? [period.week] : []
  const weeks = [...new Set([...activeWeek, ...pending.map((claim) => claim.week)])]
  if (!weeks.length) return

  const player = await db.redraftRosterPlayer.findFirst({
    where: { rosterId, playerId, droppedAt: null }, select: { addedAt: true },
  })
  const locks = await db.pirateProtectionSet.findMany({
    where: { seasonId: season.id, rosterId, week: { in: weeks } },
    select: { week: true, lockAt: true, status: true, playerIds: true },
  })
  const exposed = weeks.some((week) => {
    const lock = locks.find((item) => item.week === week)
    const lockAt = lock?.lockAt ?? (week === period.week ? period.lockAt : null)
    if (player && lockAt && player.addedAt > lockAt) return false
    return !protectedIds(lock).includes(playerId)
  })
  if (exposed) throw new Error('This unprotected player is eligible for a Pirate claim and cannot be dropped yet.')
}
