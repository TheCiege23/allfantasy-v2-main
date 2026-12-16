import { assertStealThreeWaiverHoldCleared } from '@/lib/survivor/survivorStealThreeWaivers'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { assertWaiverClaimEligibility } from './transaction-eligibility'
import { addPlayerToRosterData, removePlayerFromRosterData, getRosterPlayerIds } from './roster-utils'
import { applyRedraftRosterMoves } from '@/lib/league-runtime/redraftRosterMoveSync'
import { WAIVER_RUN_IN_PROGRESS_MESSAGE, withLeagueWaiverLock } from './leagueWaiverLock'
import { redraftHolderOtherThan } from './redraftRosterHolder'
import { ensureSeasonRosterLinksBeforeMove } from '@/lib/league-runtime/reconcileRosterRedraftLinks'

/**
 * Immediate free-agent add/drop (Step 3B).
 *
 * Performs a SINGLE-ROSTER add/drop directly — it does NOT invoke the league-wide waiver
 * processor, so it never disturbs other teams' pending claims. It reuses the existing eligibility
 * gate (roster limits, locks, availability, drop legality) and writes the same `waiverTransaction`
 * row the processor writes, so the move appears in the existing history/transaction feed.
 *
 * Caller is responsible for deciding whether the league allows an immediate add (FCFS or
 * instant-free-agent). If the player must go through waivers, do not call this — return
 * WAIVER_REQUIRED upstream.
 */
export interface ImmediateAddDropResult {
  ok: true
  transaction: {
    id: string
    addPlayerId: string
    dropPlayerId: string | null
    faabSpent: number | null
    processedAt: string
    source: 'free_agent'
  }
  rosterId: string
  rosterPlayerIds: string[]
}

/** Refusal while a waiver run (or another instant add) holds the league's lock past the short wait. */
export { WAIVER_RUN_IN_PROGRESS_MESSAGE }

/**
 * 🛑 AN INSTANT ADD AND A WAIVER RUN COULD BOTH TAKE ONE PLAYER. The availability check runs in
 * `assertWaiverClaimEligibility`, BEFORE this function's transaction, and the transaction re-checks only
 * that the player is not already on THIS roster — so two teams' simultaneous adds, or an add racing a
 * waiver run's award, could each see him free and each write him. The whole check-then-write now holds
 * the league's waiver lock (leagueWaiverLock.ts), the same one every waiver run holds.
 */
export async function executeImmediateAddDrop(
  leagueId: string,
  rosterId: string,
  input: { addPlayerId: string; dropPlayerId?: string | null },
  opts: {
    /** The commissioner opened the offseason as first-come free agency (season-phase-policy.ts). */
    offseasonFreeAgency?: boolean
  } = {},
): Promise<ImmediateAddDropResult> {
  const out = await withLeagueWaiverLock(leagueId, 'instant-add', () => executeImmediateAddDropLocked(leagueId, rosterId, input, opts))
  if (!out.ran) throw new Error(WAIVER_RUN_IN_PROGRESS_MESSAGE)
  return out.value
}

async function executeImmediateAddDropLocked(
  leagueId: string,
  rosterId: string,
  input: { addPlayerId: string; dropPlayerId?: string | null },
  opts: { offseasonFreeAgency?: boolean },
): Promise<ImmediateAddDropResult> {
  const addPlayerId = String(input.addPlayerId)
  const dropPlayerId = input.dropPlayerId ? String(input.dropPlayerId) : null

  // Validate first (throws on any illegal state; the route maps the message to a code).
  await assertWaiverClaimEligibility({
    leagueId,
    rosterId,
    addPlayerId,
    dropPlayerId,
    faabBid: null,
    claimMetadata: { source: 'free_agent_immediate' },
    freeAgent: true,
    ...(opts.offseasonFreeAgency ? { offseasonFreeAgency: true } : {}),
  })

  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, leagueType: true, leagueVariant: true } })
  // Outside the transaction (it writes the Roster rows this one locks): an unlinked team's add/drop
  // would never reach the season roster lineups and scoring read.
  await ensureSeasonRosterLinksBeforeMove(leagueId)

  // The redraft engine awards into `RedraftRosterPlayer` only, which the check above never reads
  // (redraftRosterHolder.ts). Read outside the transaction, still inside the league lock.
  if (await redraftHolderOtherThan(prisma, { leagueId, genericRosterId: rosterId, playerId: addPlayerId })) {
    throw new Error('This player is already on another roster in this league.')
  }

  const salaryCap = league?.leagueType === 'salary_cap' || league?.leagueVariant === 'salary_cap'
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const roster = await tx.roster.findFirst({ where: { id: rosterId, leagueId }, select: { id: true, playerData: true } })
    if (!roster) throw new Error('Roster not found or does not belong to this league.')

    await assertStealThreeWaiverHoldCleared(tx, leagueId, addPlayerId)

    // Re-check inside the transaction to avoid a race that double-adds or drops a missing player.
    const currentIds = getRosterPlayerIds(roster.playerData)
    if (currentIds.includes(addPlayerId)) throw new Error('This player is already on your roster.')
    if (dropPlayerId && !currentIds.includes(dropPlayerId)) throw new Error('Drop player is not on your roster.')

    let nextData: unknown = roster.playerData
    if (dropPlayerId) nextData = removePlayerFromRosterData(nextData, dropPlayerId)
    nextData = addPlayerToRosterData(nextData, addPlayerId)

    if (salaryCap) {
      const { settleSalaryCapAcquisition } = await import('@/lib/salary-cap/ContractBidService')
      await settleSalaryCapAcquisition(tx, { leagueId, rosterId, addPlayerId, dropPlayerId, bid: null, previousRosterData: roster.playerData })
    }
    await tx.roster.update({ where: { id: rosterId }, data: { playerData: nextData as Prisma.InputJsonValue } })
    // Native scoring reads `RedraftRosterPlayer`; see `redraftRosterMoveSync` for why this is needed.
    await applyRedraftRosterMoves(tx, {
      leagueId,
      acquisitionType: 'free_agent',
      moves: [
        { playerId: addPlayerId, fromRosterId: null, toRosterId: rosterId },
        ...(dropPlayerId ? [{ playerId: dropPlayerId, fromRosterId: rosterId, toRosterId: null }] : []),
      ],
      playerDataByRoster: new Map([[rosterId, nextData]]),
    })

    const txnRow = await tx.waiverTransaction.create({
      data: {
        leagueId,
        sportType: league?.sport ?? null,
        rosterId,
        claimId: null,
        waiverRunId: null,
        addPlayerId,
        dropPlayerId,
        faabSpent: null,
      },
      select: { id: true, addPlayerId: true, dropPlayerId: true, faabSpent: true, processedAt: true },
    })

    return {
      ok: true as const,
      transaction: {
        id: txnRow.id,
        addPlayerId: txnRow.addPlayerId,
        dropPlayerId: txnRow.dropPlayerId,
        faabSpent: txnRow.faabSpent,
        processedAt: (txnRow.processedAt ?? new Date()).toISOString(),
        source: 'free_agent' as const,
      },
      rosterId,
      rosterPlayerIds: getRosterPlayerIds(nextData),
    }
  }, salaryCap ? { isolationLevel: 'Serializable', timeout: 20_000 } : undefined)
}
