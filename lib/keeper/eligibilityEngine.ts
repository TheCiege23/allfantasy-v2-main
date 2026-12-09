import { isPirateLeague, readPirateRules } from '@/lib/pirate/rules'
import type { League } from '@prisma/client'
import { countKeeperYears, keeperNameKey, keeperPlayerKeys } from '@/lib/keeper/keeperPlayerKey'
import { prisma } from '@/lib/prisma'
import type { KeeperEligibilityRow } from './types'
import { keeperCostRound, resolveKeeperRules } from './keeperRules'
import { auctionKeeperCost } from './auctionKeeperCost'

function computeCost(
  league: Pick<
    League,
    | 'keeperCostSystem'
    | 'keeperRoundPenalty'
    | 'keeperInflationRate'
    | 'keeperAuctionPctIncrease'
    | 'keeperConflictRule'
    | 'settings'
  >,
  lastRound: number | null,
  yearsKept: number,
  totalRounds: number,
  auction: { wonFor: number | null; lastKeeperCost: number | null } = { wonFor: null, lastKeeperCost: null },
): { costRound: number | null; costLabel: string | null; costAuction: number | null; ineligibleReason: string | null } {
  const rules = resolveKeeperRules(league)

  if (rules.costSystem === 'free') {
    return { costRound: null, costLabel: 'Free', costAuction: null, ineligibleReason: null }
  }

  if (rules.costSystem === 'auction_value') {
    // What he was won for (or cost as a keeper last season) plus the league's yearly raise: ./auctionKeeperCost.
    const cost = auctionKeeperCost({ ...auction, pctIncrease: league.keeperAuctionPctIncrease })
    return { costRound: null, costLabel: `$${cost.toFixed(0)}`, costAuction: cost, ineligibleReason: null }
  }

  // Round costs, waiver-pickup cost and the round floor: lib/keeper/keeperRules.ts.
  const cost = keeperCostRound(rules, { lastRound, yearsKept, totalRounds })
  return cost.ok
    ? { costRound: cost.costRound, costLabel: cost.label, costAuction: null, ineligibleReason: null }
    : { costRound: cost.costRound, costLabel: cost.label, costAuction: null, ineligibleReason: cost.reason }
}

type KeeperProjection = Pick<KeeperEligibilityRow, 'leagueId' | 'seasonId' | 'rosterId' | 'playerId' | 'isEligible' | 'ineligibleReason' | 'yearsKept' | 'projectedCost' | 'projectedCostRound' | 'projectedCostAuction'>

/** Read-only pricing from the same inputs as the offseason. A received player is recorded as a trade acquisition. */
export async function projectKeeperEligibility(
  leagueId: string,
  outgoingSeasonId: string,
  asTradeAcquisition = false,
): Promise<KeeperProjection[]> {
  const league = await prisma.league.findFirst({ where: { id: leagueId } })
  if (!league) throw new Error('League not found')

  const rosters = await prisma.redraftRoster.findMany({
    where: { seasonId: outgoingSeasonId, leagueId },
    include: { players: true },
  })

  /*
   * 🛑 BOTH INPUTS TO A KEEPER'S COST WERE CONSTANTS: `yearsKept = 0` and `originalRound = 8`
   * for every player. A first-round pick and a waiver pickup cost the same round, and the
   * max-years rule could never trip. The league's own history answers both.
   */
  const [picks, keeps, latestDraft] = await Promise.all([
    prisma.draftPick.findMany({
      where: { session: { leagueId } },
      select: { playerId: true, playerName: true, position: true, round: true, amount: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.keeperRecord.findMany({
      where: { leagueId, status: 'locked' },
      select: { playerId: true, playerName: true, position: true, costRound: true, costAuctionValue: true, seasonId: true, lockedAt: true },
      orderBy: { lockedAt: 'desc' },
    }),
    prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { rounds: true },
    }),
  ])
  // One key rule with the draft room's "Yr N" (lib/keeper/keeperPlayerKey).
  const nameKey = keeperNameKey
  const draftedRound = new Map<string, number>()
  // His winning bid in the league's latest auction (`DraftPick.amount`); a snake pick has none.
  const wonFor = new Map<string, number>()
  for (const pick of picks) {
    for (const key of [pick.playerId?.trim(), nameKey(pick.playerName, pick.position)]) {
      if (key && !draftedRound.has(key)) {
        draftedRound.set(key, pick.round)
        if (typeof pick.amount === 'number' && pick.amount > 0) wonFor.set(key, pick.amount)
      }
    }
  }
  const keptCount = countKeeperYears(keeps)
  const lastKeptCost = new Map<string, number>()
  const lastKeptAuction = new Map<string, number>()
  for (const keep of keeps) {
    for (const key of keeperPlayerKeys(keep)) {
      if (keep.costRound != null && !lastKeptCost.has(key)) lastKeptCost.set(key, keep.costRound)
      if (typeof keep.costAuctionValue === 'number' && keep.costAuctionValue > 0 && !lastKeptAuction.has(key)) lastKeptAuction.set(key, keep.costAuctionValue)
    }
  }
  // Rounds in the draft: the last draft's, else the deepest round anyone was drafted in.
  const totalRounds = latestDraft?.rounds ?? Math.max(15, ...picks.map((p) => p.round))

  const blockStolen = isPirateLeague(league) && !readPirateRules(league.settings).stolenPlayersCanBeKept
  const out: KeeperProjection[] = []

  for (const roster of rosters) {
    for (const p of roster.players) {
      if (p.droppedAt) continue

      const acquisitionType = asTradeAcquisition ? 'trade' : p.acquisitionType
      const idKey = p.playerId?.trim()
      const nKey = nameKey(p.playerName, p.position)
      const yearsKept = (idKey ? keptCount.get(idKey) : undefined) ?? keptCount.get(nKey) ?? 0
      let ineligibleReason: string | null = null
      let isEligible = true

      const maxY = league.keeperMaxYears ?? 3
      if (maxY > 0 && yearsKept >= maxY) {
        isEligible = false
        ineligibleReason = 'max_years_reached'
      }

      // "Drafted players only" covers every pickup: a free-agent add was let through where a waiver claim was not.
      if (isEligible && league.keeperWaiverAllowed === false && (acquisitionType === 'waiver' || acquisitionType === 'free_agent')) {
        isEligible = false
        ineligibleReason = 'not_drafted'
      }

      if (isEligible && blockStolen && acquisitionType === 'pirate') {
        isEligible = false
        ineligibleReason = 'pirate_steal_not_keepable'
      }

      // The round he last cost: his keeper round if kept last year, else where he was drafted.
      // Null — a free-agent pickup — costs the league's waiver round (default: the last round).
      const lastRound =
        (idKey ? lastKeptCost.get(idKey) : undefined) ??
        lastKeptCost.get(nKey) ??
        (idKey ? draftedRound.get(idKey) : undefined) ??
        draftedRound.get(nKey) ??
        null
      const { costRound, costLabel, costAuction, ineligibleReason: costRefusal } = computeCost(league, lastRound, yearsKept, totalRounds, {
        wonFor: (idKey ? wonFor.get(idKey) : undefined) ?? wonFor.get(nKey) ?? null,
        lastKeeperCost: (idKey ? lastKeptAuction.get(idKey) : undefined) ?? lastKeptAuction.get(nKey) ?? null,
      })

      if (isEligible && costRefusal) {
        isEligible = false
        ineligibleReason = costRefusal
      }

      out.push({
        leagueId, seasonId: outgoingSeasonId, rosterId: roster.id, playerId: p.playerId,
        isEligible, ineligibleReason, yearsKept, projectedCost: costLabel,
        projectedCostRound: costRound, projectedCostAuction: costAuction,
      })
    }
  }

  return out
}

export async function computeKeeperEligibility(leagueId: string, outgoingSeasonId: string): Promise<KeeperEligibilityRow[]> {
  const projections = await projectKeeperEligibility(leagueId, outgoingSeasonId)
  const out: KeeperEligibilityRow[] = []
  for (const projection of projections) {
    const { leagueId, seasonId, rosterId, playerId, ...cost } = projection
    out.push(await prisma.keeperEligibility.upsert({
      where: { seasonId_rosterId_playerId: { seasonId, rosterId, playerId } },
      create: projection,
      update: { ...cost, computedAt: new Date() },
    }))
  }
  return out
}
