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
      select: { rosterId: true, playerId: true, playerName: true, position: true, team: true, slotType: true },
    }),
    prisma.redraftTradeBlockItem.findMany({
      where: { leagueId, status: 'active', visibility: 'league', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      select: { rosterId: true, playerId: true },
    }),
    prisma.pirateClaim.findMany({
      where: { leagueId, seasonId: season.id, status: { in: RESERVED_CLAIM_STATES } },
      select: { loserRosterId: true, winnerRosterId: true, playerId: true, settledReturnPlayerId: true, status: true },
    }),
    rules.tradePolicy === 'protected_only' ? pirateScoringPeriod(league, season, prisma) : null,
    keeper && includeKeeperCosts ? projectPirateTradeKeeperCosts(leagueId, season).catch(() => null) : null,
  ])
  const protectedOnly = Boolean(period && pirateClaimsEnabled(period.week, season.playoffStartWeek, rules) && isProtectionLocked(period.lockAt))
  const sets = protectedOnly && period ? await prisma.pirateProtectionSet.findMany({
    where: { seasonId: season.id, week: period.week },
    select: { rosterId: true, playerIds: true, status: true },
  }) : []
  const protectedByRoster = new Map(sets.map(set => [set.rosterId, new Set(protectedIds(set))]))
  const key = (rosterId: string, playerId: string) => rosterId + ':' + playerId
  const listed = new Set(listings.map(item => key(item.rosterId, item.playerId)))
  const reserved = new Set(claims.flatMap(claim => [
    ...(claim.playerId ? [key(claim.loserRosterId, claim.playerId)] : []),
    ...(claim.status === 'queued' && claim.settledReturnPlayerId ? [key(claim.winnerRosterId, claim.settledReturnPlayerId)] : []),
  ]))
  const disabled = rules.tradePolicy === 'disabled'
  for (const row of rows) {
    const roster = rosters.get(row.rosterId) ?? new Map()
    const playerKey = key(row.rosterId, row.playerId)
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
  return { rosters, season, keeper, protectedOnly, disabled }
}
