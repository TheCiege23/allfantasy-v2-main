import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isPirateLeague, isProtectionLocked, pirateClaimsEnabled, protectedIds, readPirateRules } from './rules'
import { pirateScoringPeriod } from './period'
import { assertNotReservedByPirateClaim, assertPirateSelectionAvailable } from './claimReservation'

type PirateTradeAsset = {
  fromRosterId: string
  assetType: string
  playerId?: string | null
}

export async function assertPirateTradeAllowed(
  leagueId: string,
  assets: PirateTradeAsset[],
  db: Prisma.TransactionClient = prisma,
  now = new Date(),
  options: { genericRosterIds?: boolean; settle?: boolean } = {},
): Promise<void> {
  const league = await db.league.findUnique({
    where: { id: leagueId },
    select: { leagueType: true, leagueVariant: true, sport: true, settings: true },
  })
  if (!league || !isPirateLeague(league)) return
  if (assets.some(({ assetType }) => assetType === 'pick' || assetType.endsWith('_pick'))) {
    throw new Error('Draft picks cannot be traded in Pirate leagues.')
  }
  const rules = readPirateRules(league.settings)
  if (rules.tradePolicy === 'disabled') throw new Error('Voluntary trades are disabled in this Pirate League.')
  let players = assets.flatMap((asset) => asset.assetType === 'player' && asset.playerId
    ? [{ rosterId: asset.fromRosterId, playerId: asset.playerId }]
    : [])
  if (!players.length) return
  if (options.genericRosterIds) {
    const links = await db.roster.findMany({
      where: { leagueId, id: { in: [...new Set(players.map(({ rosterId }) => rosterId))] } },
      select: { id: true, redraftRosterId: true },
    })
    const nativeRosterById = new Map(links.map(({ id, redraftRosterId }) => [id, redraftRosterId]))
    players = players.map(({ rosterId, playerId }) => {
      const nativeId = nativeRosterById.get(rosterId)
      if (!nativeId) throw new Error('Both Pirate teams need a linked scoring roster to trade.')
      return { rosterId: nativeId, playerId }
    })
  }
  await Promise.all(players.map(({ rosterId, playerId }) => assertNotReservedByPirateClaim(db, rosterId, playerId)))
  await Promise.all(players.map(({ rosterId, playerId }) => assertPirateSelectionAvailable(db, rosterId, playerId, now)))
  if (rules.tradePolicy === 'open') return

  const season = await db.redraftSeason.findFirst({
    where: { leagueId },
    orderBy: [{ season: 'desc' }, { createdAt: 'desc' }],
    select: { id: true, season: true, currentWeek: true, totalWeeks: true, playoffStartWeek: true },
  })
  if (!season) throw new Error('Pirate trade cannot be verified without a league season.')
  const { week, lockAt } = await pirateScoringPeriod(league, season, db)
  const duringPlay = pirateClaimsEnabled(week, season.playoffStartWeek, rules) && isProtectionLocked(lockAt, now)
  if (rules.tradePolicy !== 'protected_only_always' && !duringPlay) return

  const fromIds = [...new Set(players.map((asset) => asset.rosterId))]
  if (fromIds.length !== 2 || players.filter((asset) => asset.rosterId === fromIds[0]).length !== players.length / 2) {
    throw new Error('Under the current trade rules, a Pirate trade must exchange the same number of protected players on both sides.')
  }
  const sets = await db.pirateProtectionSet.findMany({
    where: { leagueId, seasonId: season.id, week, rosterId: { in: fromIds } },
    select: { rosterId: true, status: true, playerIds: true },
  })
  const protectedByRoster = new Map(sets.map((set) => [set.rosterId, new Set(protectedIds(set))]))
  if (players.some((asset) => !protectedByRoster.get(asset.rosterId)?.has(asset.playerId))) {
    throw new Error('Under the current trade rules, only protected-for-protected player trades are allowed.')
  }
  if (options.settle) {
    for (const rosterId of fromIds) {
      const outgoing = new Set(players.filter((player) => player.rosterId === rosterId).map((player) => player.playerId))
      const incoming = players.filter((player) => player.rosterId !== rosterId).map((player) => player.playerId)
      const unchanged = [...(protectedByRoster.get(rosterId) ?? [])].filter((id) => !outgoing.has(id))
      await db.pirateProtectionSet.update({
        where: { leagueId_seasonId_week_rosterId: { leagueId, seasonId: season.id, week, rosterId } },
        data: { playerIds: [...unchanged, ...incoming] },
      })
    }
  }
}
