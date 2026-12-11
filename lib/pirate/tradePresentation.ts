import { prisma } from '@/lib/prisma'
import { projectKeeperEligibility } from '@/lib/keeper/eligibilityEngine'
import { isProtectionLocked, pirateClaimsEnabled, protectedIds, readPirateRules } from './rules'
import { pirateScoringPeriod } from './period'
import { RESERVED_CLAIM_STATES } from './claimReservation'
import type { PirateKeeperCost, PirateTradePlayer } from './tradeViewTypes'

type PirateLeague = { sport: string; settings: unknown; leagueType?: string | null }

export async function latestPirateTradeSeason(leagueId: string) {
  return prisma.redraftSeason.findFirst({
    where: { leagueId },
    orderBy: { season: 'desc' },
    select: { id: true, season: true, currentWeek: true, totalWeeks: true, playoffStartWeek: true },
  })
}

export async function projectPirateTradeKeeperCosts(leagueId: string, season: { id: string; season: number }) {
  const rows = await projectKeeperEligibility(leagueId, season.id, true)
  return new Map<string, PirateKeeperCost>(rows.map(row => [row.playerId, {
    season: season.season + 1,
    label: row.projectedCost,
    canKeep: row.isEligible,
  }]))
}

export async function readPirateTradePresentation(leagueId: string, league: PirateLeague, includeKeeperCosts = true) {
  const rules = readPirateRules(league.settings)
  const keeper = league.leagueType === 'keeper'
  const season = await latestPirateTradeSeason(leagueId)
  const rosters = new Map<string, Map<string, PirateTradePlayer & { name: string; position: string; team: string | null }>>()
  if (!season) return { rosters, season, keeper, protectedOnly: false, disabled: rules.tradePolicy === 'disabled' }

  const [rows, listings, claims, period, keeperCosts] = await Promise.all([
    prisma.redraftRosterPlayer.findMany({
      where: { roster: { leagueId, seasonId: season.id }, droppedAt: null },
      select: { addedAt: true, rosterId: true, playerId: true, playerName: true, position: true, team: true, slotType: true },
    }),
    prisma.redraftTradeBlockItem.findMany({
      where: { leagueId, status: 'active', visibility: 'league', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      select: { rosterId: true, playerId: true },
    }),
    prisma.pirateClaim.findMany({
      where: { leagueId, seasonId: season.id, OR: [
        { status: { in: RESERVED_CLAIM_STATES } },
        { status: 'awaiting_selection', selectionDeadlineAt: { gt: new Date() } },
      ] },
      select: { week: true, offeredPlayerId: true, loserRosterId: true, winnerRosterId: true, playerId: true, settledReturnPlayerId: true, status: true },
    }),
    pirateScoringPeriod(league, season, prisma),
    keeper && includeKeeperCosts ? projectPirateTradeKeeperCosts(leagueId, season).catch(() => null) : null,
  ])
  const protectedOnly = rules.tradePolicy === 'protected_only_always' ||
    (rules.tradePolicy === 'protected_only' && pirateClaimsEnabled(period.week, season.playoffStartWeek, rules) && isProtectionLocked(period.lockAt))
  const selecting = claims.filter(c => c.status === 'awaiting_selection')
  const sets = await prisma.pirateProtectionSet.findMany({
    where: { seasonId: season.id, week: { in: [...new Set([period.week, ...selecting.map(c => c.week)])] } },
    select: { rosterId: true, week: true, lockAt: true, playerIds: true, status: true },
  })
  const protectedByRoster = new Map(sets.filter(s => s.week === period.week).map(set => [set.rosterId, new Set(protectedIds(set))]))
  const key = (rosterId: string, playerId: string) => rosterId + ':' + playerId
  const listed = new Set(listings.map(item => key(item.rosterId, item.playerId)))
  const reserved = new Set(claims.flatMap(claim => [
    ...(claim.playerId ? [key(claim.loserRosterId, claim.playerId)] : []),
    ...(claim.status === 'pending' && claim.offeredPlayerId ? [key(claim.winnerRosterId, claim.offeredPlayerId)] : []),
    ...(claim.status === 'queued' && claim.settledReturnPlayerId ? [key(claim.winnerRosterId, claim.settledReturnPlayerId)] : []),
  ]))
  const disabled = rules.tradePolicy === 'disabled'
  for (const row of rows) {
    const roster = rosters.get(row.rosterId) ?? new Map()
    const playerKey = key(row.rosterId, row.playerId)
    for (const claim of selecting) {
      if (claim.loserRosterId !== row.rosterId) continue
      const set = sets.find(s => s.rosterId === row.rosterId && s.week === claim.week)
      if (set?.lockAt && row.addedAt > set.lockAt) continue
      if (!protectedIds(set).includes(row.playerId)) reserved.add(playerKey)
    }
    const tradeHold = disabled ? 'Trading is disabled'
      : reserved.has(playerKey) ? 'Reserved for a Pirate claim'
      : protectedOnly && !protectedByRoster.get(row.rosterId)?.has(row.playerId) ? 'Unprotected during play'
      : null
    roster.set(row.playerId, {
      name: row.playerName, position: row.position, team: row.team, slotType: row.slotType,
      onTradeBlock: listed.has(playerKey), tradeHold, ...(keeper ? { keeperCost: keeperCosts?.get(row.playerId) ?? null } : {}),
    })
    rosters.set(row.rosterId, roster)
  }
  return { rosters, season, keeper, protectedOnly, disabled, protectedByRoster }
}

/** Server-only valuation input. Never publish a manager's private lock list in a trade snapshot. */
export async function pirateTradeState(leagueId: string, league: PirateLeague) {
  const rules = readPirateRules(league.settings)
  const state = await readPirateTradePresentation(leagueId, league, false)
  const protectedByRoster = state.protectedByRoster ?? new Map<string, Set<string>>()
  const ids = [...new Set([...protectedByRoster.values()].flatMap(set => [...set]))]
  const prices = ids.length && league.sport === 'NFL' ? await prisma.playerValueSnapshot.findMany({
    where: { source: 'FANTASYCALC', sleeperId: { in: ids } }, orderBy: { capturedAt: 'desc' },
    distinct: ['sleeperId'], select: { sleeperId: true, value: true },
  }) : []
  const values = new Map(prices.map(p => [p.sleeperId, p.value]))
  const teamStateByRosterId: Record<string, unknown> = {}
  const assetStateByPlayerId: Record<string, unknown> = {}
  for (const [rosterId, roster] of state.rosters) {
    const locks = protectedByRoster.get(rosterId) ?? new Set<string>()
    teamStateByRosterId[rosterId] = {
      tradePolicy: rules.tradePolicy, inLockWindow: state.protectedOnly, protectionLimit: rules.protectionLimit,
      protectedValues: [...locks].map(id => values.get(id) ?? null),
    }
    for (const [id, player] of roster) assetStateByPlayerId[id] = {
      protectedForThisPeriod: locks.has(id), reservedByPirateClaim: player.tradeHold === 'Reserved for a Pirate claim',
    }
  }
  return { teamStateByRosterId, assetStateByPlayerId }
}
