import { readContractYears, resolveContractYears } from "@/lib/salary-cap/contractTerms"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { recordAfLearningEvent } from "@/lib/ai-learning-system/recordEvent"
import { normalizeToSupportedSport } from "@/lib/sport-scope"
import type { WaiverClaimInput } from "./types"
import { isRosterChopped } from "@/lib/guillotine/guillotineGuard"
import { isEliminated as isEvictedFromHouse } from "@/lib/big-brother/bigBrotherGuard"
import { isRosterCurrentlyEliminated } from "@/lib/survivor/SurvivorRosterState"
import { validateDevyWaiverClaim } from "@/lib/devy/waiver/DevyWaiverRules"
import { isWaiverFrozenForRoster } from "@/lib/survivor/SurvivorEffectEngine"
import { getEffectiveLeagueWaiverSettings } from "./settings-service"
import {
  assertClaimWithinLimits,
  assertClaimWithinPerRunLimit,
  assertWaiverSubmissionWindow,
  assertDailyScheduleAllowsClaim,
  conceptOverridesBlockWaivers,
} from "./waiver-validation"
import { getLeagueWaiverState } from "./waiver-state-service"
import { assertWaiverClaimEligibility } from "./transaction-eligibility"
import { loadDailyTransactionPolicy } from "./daily-schedule-gate"
import { loadWaiverPhasePolicy } from "./season-phase-gate"
import { DROPPER_RECLAIM_MESSAGE, droppedPlayerHoldPolicy, loadDroppedPlayerHold, maxHoldHours } from "./dropped-player-waivers"

/** Read-only checks shared by recommendation previews and the actual write. */
export async function checkClaimSubmission(
  leagueId: string,
  rosterId: string,
  input: WaiverClaimInput
) {
  const roster = await (prisma as any).roster.findFirst({
    where: { id: rosterId, leagueId },
    select: { id: true, platformUserId: true },
  })
  if (!roster) {
    throw new Error("Roster not found or does not belong to this league")
  }

  const chopped = await isRosterChopped(leagueId, rosterId)
  if (chopped) {
    throw new Error("This team has been eliminated and cannot submit waiver claims")
  }

  const survivorEliminated = await isRosterCurrentlyEliminated(leagueId, rosterId).catch(() => false)
  if (survivorEliminated) {
    throw new Error("This Survivor manager has been eliminated and cannot submit waiver claims")
  }
  const evicted = await isEvictedFromHouse(leagueId, rosterId).catch(() => false)
  if (evicted) {
    throw new Error("This team was evicted from the house and cannot submit waiver claims")
  }

  const waiversFrozen = await isWaiverFrozenForRoster(leagueId, rosterId).catch(() => false)
  if (waiversFrozen) {
    throw new Error("This roster's waiver moves are frozen by an active Survivor idol effect")
  }

  const leagueLock = await getLeagueWaiverState(leagueId).catch(() => null)
  if (leagueLock?.processingLocked) {
    throw new Error("Waiver adds and edits are locked until the commissioner unlocks processing.")
  }

  // Season phase (season-phase-policy.ts): a closed or first-come offseason, rosters locked for the
  // playoffs, or a team out of the title bracket under the alive-only rule takes no claims.
  const phase = await loadWaiverPhasePolicy(leagueId, rosterId)
  if (!phase.claimsAllowed) {
    throw new Error(phase.reason ?? "Waiver claims are closed right now.")
  }

  const devyCheck = await validateDevyWaiverClaim({ leagueId, addPlayerId: input.addPlayerId })
  if (!devyCheck.allowed) {
    throw new Error(devyCheck.reason ?? "This player cannot be claimed via waivers.")
  }

  const settings = await getEffectiveLeagueWaiverSettings(leagueId)
  const conceptBlock = conceptOverridesBlockWaivers(settings.specialtyConceptOverrides)
  if (conceptBlock) {
    throw new Error(conceptBlock)
  }
  const limitCheck = await assertClaimWithinLimits(
    leagueId,
    rosterId,
    settings.claimLimitPerWeek,
    settings.claimLimitPerPeriod,
  )
  if (!limitCheck.ok) {
    throw new Error(limitCheck.message)
  }
  const perRunCheck = await assertClaimWithinPerRunLimit(leagueId, rosterId, settings.claimLimitPerRun)
  if (!perRunCheck.ok) {
    throw new Error(perRunCheck.message)
  }
  const windowCheck = assertWaiverSubmissionWindow({
    freeAgentWindowRules: settings.freeAgentWindowRules ?? null,
    processingDays: settings.processingDays ?? null,
    lockType: settings.lockType ?? null,
  })
  if (!windowCheck.ok) {
    throw new Error(windowCheck.message)
  }
  // Commissioner's per-day schedule: a Locked day refuses claims (null = no schedule, unchanged).
  const daily = await loadDailyTransactionPolicy(leagueId).catch(() => null)
  const dailyCheck = assertDailyScheduleAllowsClaim(daily?.policy)
  if (!dailyCheck.ok) {
    throw new Error(dailyCheck.message)
  }

  await assertWaiverClaimEligibility({
    leagueId,
    rosterId,
    addPlayerId: input.addPlayerId,
    dropPlayerId: input.dropPlayerId ?? null,
    faabBid: input.faabBid ?? null,
    claimMetadata: input.metadata ?? null,
  })

  const league = await (prisma as any).league.findUnique({
    where: { id: leagueId },
    select: { sport: true, waiverHours: true },
  })

  // A player this team dropped is on waivers for the league's waiver period (or his position's);
  // it cannot claim him back until he clears (dropped-player-waivers.ts). A failed read lets the
  // claim through — the processor checks again at the run.
  const holdPolicy = droppedPlayerHoldPolicy({
    normalizedWaiverType: settings.normalizedWaiverType,
    waiverHours: league?.waiverHours ?? null,
    waiverEngineConfig: settings.waiverEngineConfig,
    sport: league?.sport ? String(league.sport) : null,
  })
  if (maxHoldHours(holdPolicy) > 0) {
    const hold = await loadDroppedPlayerHold(leagueId, String(input.addPlayerId), holdPolicy).catch(() => null)
    if (hold && hold.droppedByRosterId === rosterId) throw new Error(DROPPER_RECLAIM_MESSAGE)
  }

  return { league, roster, waiverType: settings.normalizedWaiverType }
}

/** A Salary Cap bid is a salary and a length. Refused here so the manager hears it now, not when waivers run. */
async function assertClaimContractYears(leagueId: string, years: number | undefined, bid: number | null | undefined) {
  if (years === undefined) return
  const { getSalaryCapConfig } = await import("@/lib/salary-cap/SalaryCapLeagueConfig")
  const config = await getSalaryCapConfig(leagueId)
  if (!config) throw new Error("This league does not use contracts.")
  if (bid == null) throw new Error("Enter a bid to offer contract years.")
  if (resolveContractYears(config, years, config.contractMinYears) == null) {
    throw new Error(`Contract length must be ${config.contractMinYears} to ${config.contractMaxYears} seasons.`)
  }
}

/**
 * `authorizeAutopilot` is Chimmy's: it re-checks, inside the write's own transaction, that Chimmy may still
 * act for this team. A throw files nothing.
 */
export async function createClaim(
  leagueId: string,
  rosterId: string,
  input: WaiverClaimInput,
  authorizeAutopilot?: (tx: Prisma.TransactionClient) => Promise<void>,
) {
  const { league, roster } = await checkClaimSubmission(leagueId, rosterId, input)
  const contractYears = input.contractYears ?? readContractYears(input.metadata)
  await assertClaimContractYears(leagueId, contractYears, input.faabBid)
  const metadata = contractYears === undefined ? input.metadata : { ...(input.metadata ?? {}), contractYears }
  const maxOrder = await (prisma as any).waiverClaim.aggregate({
    where: { leagueId, status: "pending" },
    _max: { priorityOrder: true },
  })
  const priorityOrder = (maxOrder?._max?.priorityOrder ?? -1) + 1
  const submitterId =
    typeof input.userId === "string" && input.userId.trim() ? input.userId.trim() : null
  const data: Prisma.WaiverClaimUncheckedCreateInput = {
    leagueId,
    sportType: league?.sport ?? null,
    rosterId,
    userId: submitterId,
    addPlayerId: input.addPlayerId,
    dropPlayerId: input.dropPlayerId ?? null,
    faabBid: input.faabBid ?? null,
    priorityOrder: input.priorityOrder ?? priorityOrder,
    claimType: input.claimType ?? "add_drop",
    status: "pending",
    metadata: metadata === undefined || metadata === null ? undefined : (metadata as Prisma.InputJsonValue),
  }
  const created = authorizeAutopilot
    ? await prisma.$transaction(async tx => {
        await authorizeAutopilot(tx)
        return tx.waiverClaim.create({ data })
      })
    : await prisma.waiverClaim.create({ data })

  const uid = typeof roster.platformUserId === "string" ? roster.platformUserId.trim() : ""
  // Chimmy's claim says nothing about how the team's manager plays the wire.
  if (uid && !authorizeAutopilot) {
    const sport = normalizeToSupportedSport(league?.sport ?? undefined)
    void recordAfLearningEvent({
      eventType: "waiver_claim_submitted",
      sport,
      leagueId,
      userId: uid,
      source: "waiver_claim_service",
      payload: {
        claimId: created.id,
        faabBid: input.faabBid ?? null,
        hasDrop: input.dropPlayerId != null && String(input.dropPlayerId).length > 0,
      },
    })
  }

  return created
}

export async function getPendingClaims(leagueId: string) {
  const list = await (prisma as any).waiverClaim.findMany({
    where: { leagueId, status: "pending" },
    orderBy: [{ priorityOrder: "asc" }],
    include: { roster: { select: { id: true, platformUserId: true, playerData: true, faabRemaining: true, waiverPriority: true } } },
  })
  return list
}

export async function getClaimsByRoster(rosterId: string, status?: string) {
  const where: any = { rosterId }
  if (status) where.status = status
  return (prisma as any).waiverClaim.findMany({
    where,
    orderBy: [{ priorityOrder: "asc" }, { createdAt: "asc" }],
  })
}

export async function updateClaim(
  claimId: string,
  leagueId: string,
  rosterId: string,
  input: Partial<WaiverClaimInput>
) {
  const existing = await (prisma as any).waiverClaim.findFirst({
    where: { id: claimId, leagueId, rosterId, status: "pending" },
  })
  if (!existing) return null
  const leagueLock = await getLeagueWaiverState(leagueId).catch(() => null)
  if (leagueLock?.processingLocked) {
    throw new Error("Waiver adds and edits are locked until the commissioner unlocks processing.")
  }
  // A chopped Guilly team cannot file a claim (createClaim above), and until 2026-12-15 it could still
  // rewrite one it filed before the chop — a new player, a higher bid. Refused the same way, read the
  // same way. Cancelling stays open below: a chopped team may always withdraw.
  const chopped = await isRosterChopped(leagueId, rosterId)
  if (chopped) {
    throw new Error("This team has been eliminated and cannot edit waiver claims")
  }
  const survivorEliminated = await isRosterCurrentlyEliminated(leagueId, rosterId).catch(() => false)
  if (survivorEliminated) {
    throw new Error("This Survivor manager has been eliminated and cannot edit waiver claims")
  }
  const evicted = await isEvictedFromHouse(leagueId, rosterId).catch(() => false)
  if (evicted) {
    throw new Error("This team was evicted from the house and cannot edit waiver claims")
  }
  const waiversFrozen = await isWaiverFrozenForRoster(leagueId, rosterId).catch(() => false)
  if (waiversFrozen) {
    throw new Error("This roster's waiver moves are frozen by an active Survivor idol effect")
  }

  const nextAdd = input.addPlayerId != null ? input.addPlayerId : existing.addPlayerId
  const nextDrop = input.dropPlayerId !== undefined ? input.dropPlayerId : existing.dropPlayerId
  const nextFaab = input.faabBid !== undefined ? input.faabBid : existing.faabBid
  await assertWaiverClaimEligibility({
    leagueId,
    rosterId,
    addPlayerId: nextAdd,
    dropPlayerId: nextDrop ?? null,
    faabBid: nextFaab ?? null,
    claimMetadata: existing.metadata ?? null,
    excludeClaimId: claimId,
  })

  await assertClaimContractYears(leagueId, input.contractYears, nextFaab)

  // 🛑 Guarded on `pending` IN THE WRITE (2026-11-26): an edit that lands after a run settled the claim
  // used to rewrite a processed claim. Zero rows means the run won; the caller sees "not found".
  const written = await (prisma as any).waiverClaim.updateMany({
    where: { id: claimId, leagueId, rosterId, status: "pending" },
    data: {
      ...(input.addPlayerId != null && { addPlayerId: input.addPlayerId }),
      ...(input.dropPlayerId !== undefined && { dropPlayerId: input.dropPlayerId }),
      ...(input.faabBid !== undefined && { faabBid: input.faabBid }),
      ...(input.priorityOrder !== undefined && { priorityOrder: input.priorityOrder }),
      ...(input.contractYears !== undefined && { metadata: { ...((existing.metadata as object | null) ?? {}), contractYears: input.contractYears } }),
    },
  })
  if (!written || written.count !== 1) return null
  return (prisma as any).waiverClaim.findUnique({ where: { id: claimId } })
}

export async function cancelClaim(claimId: string, leagueId: string, rosterId: string) {
  const existing = await (prisma as any).waiverClaim.findFirst({
    where: { id: claimId, leagueId, rosterId, status: "pending" },
  })
  if (!existing) return false
  const leagueLock = await getLeagueWaiverState(leagueId).catch(() => null)
  if (leagueLock?.processingLocked) {
    throw new Error("Waiver adds and edits are locked until the commissioner unlocks processing.")
  }
  // 🛑 Guarded on `pending` IN THE WRITE: a cancel racing the run used to turn an awarded claim into
  // "cancelled" while the player stayed on the roster. Zero rows means the run settled it first.
  const written = await (prisma as any).waiverClaim.updateMany({
    where: { id: claimId, leagueId, rosterId, status: "pending" },
    data: { status: "cancelled" },
  })
  return Boolean(written && written.count === 1)
}

export async function getProcessedClaimsAndTransactions(leagueId: string, limit: number) {
  const [claims, transactions] = await Promise.all([
    (prisma as any).waiverClaim.findMany({
      where: { leagueId, status: { in: ["processed", "failed"] } },
      orderBy: { processedAt: "desc" },
      take: limit,
      include: { roster: { select: { id: true, platformUserId: true } } },
    }),
    (prisma as any).waiverTransaction.findMany({
      where: { leagueId },
      orderBy: { processedAt: "desc" },
      take: limit,
      include: { roster: { select: { id: true, platformUserId: true } } },
    }),
  ])
  const enriched = await enrichTransactionsWithPositions(transactions)
  return { claims, transactions: enriched }
}

const IDP_POSITIONS = new Set(["DE", "DT", "LB", "CB", "S", "SS", "FS"])

async function enrichTransactionsWithPositions(
  transactions: { addPlayerId: string; dropPlayerId: string | null }[]
): Promise<{ addPlayerId: string; dropPlayerId: string | null; addPlayerPosition?: string; dropPlayerPosition?: string; isDefensiveAdd?: boolean; isDefensiveDrop?: boolean }[]> {
  const ids = new Set<string>()
  for (const t of transactions) {
    if (t.addPlayerId) ids.add(t.addPlayerId)
    if (t.dropPlayerId) ids.add(t.dropPlayerId)
  }
  if (ids.size === 0) return transactions.map((t) => ({ ...t, isDefensiveAdd: false, isDefensiveDrop: false }))
  const players = await (prisma as any).sportsPlayer.findMany({
    where: { id: { in: Array.from(ids) } },
    select: { id: true, position: true },
  })
  const posById = new Map<string, string>(players.map((p: { id: string; position: string | null }) => [p.id, (p.position ?? "").toUpperCase()]))
  return transactions.map((t) => {
    const addPos = posById.get(t.addPlayerId) ?? ""
    const dropPos = posById.get(t.dropPlayerId ?? "") ?? ""
    return {
      ...t,
      addPlayerPosition: addPos || undefined,
      dropPlayerPosition: dropPos || undefined,
      isDefensiveAdd: addPos ? IDP_POSITIONS.has(addPos) : false,
      isDefensiveDrop: dropPos ? IDP_POSITIONS.has(dropPos) : false,
    }
  })
}
