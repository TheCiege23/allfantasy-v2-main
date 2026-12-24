/**
 * PROMPT 3: Promotion flow — roster legality, max yearly promotions, commissioner timing, rookie draft exclusion.
 */

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { applyRedraftRosterMoves } from '@/lib/league-runtime/redraftRosterMoveSync'
import { withCollegePlayerPromoted, withCollegePlayerRestored } from '@/lib/league/collegePro/collegeRosterData'
import { rosterContainsPlayer } from '@/lib/waiver-wire/roster-utils'
import { getDevyConfig } from '../DevyLeagueConfig'
import { checkPromotionLimit } from '../graduation/DevyGraduationService'
import { appendDevyLifecycleEvent } from '../lifecycle/DevyAuditLog'
import { DEVY_LIFECYCLE_STATE } from '../types'
import { PROMOTION_LEAGUE_SELECT, proRosterSpace } from './proRosterSpace'

export interface PromotionEligibilityResult {
  canPromote: boolean
  reason?: string
  rosterLegal: boolean
  underPromotionCap: boolean
  rightsId?: string
}

/**
 * Check if a roster can promote a given devy rights record: roster has space and under max yearly promotions.
 */
export async function checkPromotionEligibility(args: {
  leagueId: string
  rosterId: string
  rightsId: string
  seasonYear: number
}): Promise<PromotionEligibilityResult> {
  const { leagueId, rosterId, rightsId, seasonYear } = args
  const [config, rights, roster, league, held] = await Promise.all([
    getDevyConfig(leagueId),
    prisma.devyRights.findUnique({ where: { id: rightsId } }),
    prisma.roster.findUnique({ where: { id: rosterId }, select: { playerData: true } }),
    prisma.league.findUnique({ where: { id: leagueId }, select: PROMOTION_LEAGUE_SELECT }),
    prisma.devyRights.findMany({
      where: { leagueId, rosterId, state: { not: DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO } },
      select: { devyPlayerId: true },
    }),
  ])

  if (!config) return { canPromote: false, reason: 'Not a devy league', rosterLegal: false, underPromotionCap: false }
  if (!rights || rights.leagueId !== leagueId || rights.rosterId !== rosterId) {
    return { canPromote: false, reason: 'Rights not found or wrong roster', rosterLegal: false, underPromotionCap: false }
  }
  if (rights.state !== DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE) {
    return { canPromote: false, reason: `Rights state is ${rights.state}, not PROMOTION_ELIGIBLE`, rosterLegal: false, underPromotionCap: false }
  }

  const { used, limit } = proRosterSpace(league, roster?.playerData, held.map((r) => r.devyPlayerId))
  const rosterLegal = used < limit
  if (!rosterLegal) {
    return {
      canPromote: false,
      reason: 'Roster full; create space before promoting',
      rosterLegal: false,
      underPromotionCap: true,
      rightsId,
    }
  }

  const promotionsThisYear = await countPromotionsThisYear(leagueId, rosterId, seasonYear)
  const capResult = await checkPromotionLimit({ leagueId, seasonYear, promotionsThisYear })
  const underPromotionCap = capResult.canPromote

  return {
    canPromote: rosterLegal && underPromotionCap,
    reason: !underPromotionCap ? capResult.reason : undefined,
    rosterLegal,
    underPromotionCap,
    rightsId,
  }
}

async function countPromotionsThisYear(leagueId: string, rosterId: string, seasonYear: number): Promise<number> {
  const yearStart = new Date(seasonYear, 0, 1)
  const yearEnd = new Date(seasonYear + 1, 0, 1)
  const count = await prisma.devyRights.count({
    where: {
      leagueId,
      rosterId,
      state: DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO,
      promotedAt: { gte: yearStart, lt: yearEnd },
    },
  })
  return count
}

type Outcome = { ok: boolean; error?: string }
type RightsRow = { id: string; leagueId: string; rosterId: string; devyPlayerId: string; state: string }

/** Undoes everything written so far and hands its message to the caller. */
class PromotionRefused extends Error {}

/** Promotions and their reversals in one league take turns, so two of them cannot place one player twice. */
async function inLeague(leagueId: string, work: (tx: Prisma.TransactionClient) => Promise<void>): Promise<Outcome> {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
      await work(tx)
    }, { timeout: 30_000 })
    return { ok: true }
  } catch (error) {
    if (error instanceof PromotionRefused) return { ok: false, error: error.message }
    throw error
  }
}

const leagueRosters = (tx: Prisma.TransactionClient, leagueId: string) =>
  tx.roster.findMany({ where: { leagueId }, select: { id: true, playerData: true, updatedAt: true } })

/** A lineup edit, claim or trade that lands in between is never written over. */
async function saveRoster(tx: Prisma.TransactionClient, row: { id: string; updatedAt: Date }, playerData: Prisma.JsonValue) {
  const saved = await tx.roster.updateMany({
    where: { id: row.id, updatedAt: row.updatedAt },
    data: { playerData: playerData as Prisma.InputJsonValue },
  })
  if (!saved.count) throw new PromotionRefused('That roster just changed. Try again.')
}

/**
 * The rights, the roster and the season roster (what lineups and scoring read) change together or not at all.
 *
 * His college row leaves the roster as his pro self arrives. Before 2026-12-23 both stayed, so he held two spots, and
 * the season roster never heard of him: he could be started and would have scored nothing.
 */
function promoteRights(
  right: RightsRow,
  args: { promotedProPlayerId: string; addToRoster?: boolean; byCommissioner?: boolean },
): Promise<Outcome> {
  const proId = args.promotedProPlayerId
  return inLeague(right.leagueId, async (tx) => {
    const now = new Date()
    const moved = await tx.devyRights.updateMany({
      where: { id: right.id, leagueId: right.leagueId, rosterId: right.rosterId, state: right.state },
      data: { state: DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO, promotedProPlayerId: proId, promotedAt: now, managerPromotedAt: now },
    })
    if (!moved.count) throw new PromotionRefused('These rights just changed. Try again.')

    if (args.addToRoster) {
      const rosters = await leagueRosters(tx, right.leagueId)
      if (rosters.some((r) => r.id !== right.rosterId && rosterContainsPlayer(r.playerData, proId))) {
        throw new PromotionRefused('Another team in this league already has this player.')
      }
      const own = rosters.find((r) => r.id === right.rosterId)
      if (!own) throw new PromotionRefused('Roster not found')
      const playerData = withCollegePlayerPromoted(own.playerData, right.devyPlayerId, proId)
      await saveRoster(tx, own, playerData)
      await applyRedraftRosterMoves(tx, {
        leagueId: right.leagueId,
        acquisitionType: 'college_promotion',
        moves: [{ playerId: proId, fromRosterId: null, toRosterId: own.id }],
        playerDataByRoster: new Map([[own.id, playerData]]),
      })
    }

    const event = { leagueId: right.leagueId, rosterId: right.rosterId, devyPlayerId: right.devyPlayerId, proPlayerId: proId }
    // One press can write two records. Times keep milliseconds, so stamped separately they could tie and swap.
    const at = Date.now()
    await appendDevyLifecycleEvent({
      ...event,
      eventType: 'promotion',
      payload: { rightsId: right.id, from: right.state, to: DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO },
      createdAt: new Date(at),
    }, tx)
    if (args.byCommissioner) await appendDevyLifecycleEvent({ ...event, eventType: 'force_promote', createdAt: new Date(at + 1) }, tx)
  })
}

/**
 * Execute promotion: transition rights to PROMOTED_TO_PRO and optionally move him onto the pro roster.
 * Caller should have verified eligibility.
 */
export async function executePromotion(args: {
  rightsId: string
  promotedProPlayerId: string
  addToRoster?: boolean
}): Promise<Outcome> {
  const right = await prisma.devyRights.findUnique({ where: { id: args.rightsId } })
  if (!right) return { ok: false, error: 'Rights not found' }
  if (right.state !== DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE) {
    return { ok: false, error: `Invalid state for promotion: ${right.state}` }
  }
  return promoteRights(right, args)
}

/**
 * Commissioner: force promote (bypass eligibility checks).
 */
export async function forcePromote(args: {
  leagueId: string
  rightsId: string
  promotedProPlayerId: string
  addToRoster?: boolean
}): Promise<Outcome> {
  const right = await prisma.devyRights.findUnique({ where: { id: args.rightsId } })
  if (!right) return { ok: false, error: 'Rights not found' }
  if (right.leagueId !== args.leagueId) return { ok: false, error: 'League mismatch' }

  const allowedStates: string[] = [DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE, DEVY_LIFECYCLE_STATE.DRAFTED_RIGHTS_HELD]
  if (!allowedStates.includes(right.state)) {
    return { ok: false, error: `Cannot force promote from state ${right.state}` }
  }
  return promoteRights(right, { ...args, byCommissioner: true })
}

/**
 * Commissioner: revoke promotion (back to PROMOTION_ELIGIBLE with no pro player matched).
 *
 * The roster goes back too: his pro self comes off and the college player returns to the devy section. If he has since
 * been traded his new team keeps him and nothing changes: the commissioner reverses that move first.
 */
export async function revokePromotion(args: { leagueId: string; rightsId: string }): Promise<Outcome> {
  const right = await prisma.devyRights.findUnique({ where: { id: args.rightsId } })
  if (!right) return { ok: false, error: 'Rights not found' }
  if (right.leagueId !== args.leagueId) return { ok: false, error: 'League mismatch' }
  if (right.state !== DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO) {
    return { ok: false, error: `Cannot revoke; state is ${right.state}` }
  }
  const proId = right.promotedProPlayerId

  return inLeague(args.leagueId, async (tx) => {
    const moved = await tx.devyRights.updateMany({
      where: { id: right.id, leagueId: args.leagueId, rosterId: right.rosterId, state: DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO },
      data: {
        state: DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE,
        promotedProPlayerId: null,
        promotedAt: null,
        managerPromotedAt: null,
      },
    })
    if (!moved.count) throw new PromotionRefused('These rights just changed. Try again.')

    if (proId) {
      const rosters = await leagueRosters(tx, args.leagueId)
      if (rosters.some((r) => r.id !== right.rosterId && rosterContainsPlayer(r.playerData, proId))) {
        throw new PromotionRefused('He is on another team now. Reverse that move first.')
      }
      const own = rosters.find((r) => r.id === right.rosterId)
      if (own) {
        const college = await tx.devyPlayer.findUnique({
          where: { id: right.devyPlayerId },
          select: { name: true, position: true, school: true },
        })
        await saveRoster(tx, own, withCollegePlayerRestored(own.playerData, proId, {
          id: right.devyPlayerId,
          name: college?.name ?? null,
          position: college?.position ?? null,
          team: college?.school ?? null,
        }))
        await applyRedraftRosterMoves(tx, {
          leagueId: args.leagueId,
          acquisitionType: 'college_promotion',
          moves: [{ playerId: proId, fromRosterId: own.id, toRosterId: null }],
        })
      }
    }

    await appendDevyLifecycleEvent({
      leagueId: args.leagueId,
      eventType: 'revoke_promotion',
      rosterId: right.rosterId,
      devyPlayerId: right.devyPlayerId,
      proPlayerId: proId ?? undefined,
    }, tx)
  })
}
