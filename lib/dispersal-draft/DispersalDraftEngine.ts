/**
 * Dispersal draft state machine (configure → in progress → complete).
 * Server-only: uses Prisma + crypto.
 */

import { randomBytes } from 'node:crypto'

import { Prisma } from '@prisma/client'

import { getLeagueRole } from '@/lib/league/permissions'
import { prisma } from '@/lib/prisma'
import { isOrphanPlatformUserId } from '@/lib/orphan-ai-manager/orphanRosterResolver'
import { isSeatPlaceholderUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { leagueRosterLimit } from '@/lib/league/rosterLimit'
import { WAIVER_RUN_IN_PROGRESS_MESSAGE, withLeagueWaiverLock } from '@/lib/waiver-wire/leagueWaiverLock'

import { buildAssetPoolFromRosters } from './assetPoolBuilder'
import { orderReentryAutoPicks } from './reentryAutoPick'
import { applyNativeDispersal, isNativeDispersalLeague, settleNativeClaimAtPick, settleReplacementFaab, worstFirstDispersalOrder } from './nativeDispersal'
import { DispersalPickError, EXPANSION_DRAFT_MAX_ROUNDS, isFreeAgentDraftScenario, isReplacementDispersal, type DispersalAsset, type DispersalDraftConfig, type DispersalDraftState } from './types'

/**
 * The dispersal draft's own delegates. These were `any` while the models were missing from
 * prisma/schema.prisma — which hid that the generated client had no `dispersalDraft` at all, so every
 * call threw. They are the real delegates now, so typecheck covers every call below.
 */
type DispersalModelClient = Pick<
  Prisma.TransactionClient,
  'dispersalAssetPool' | 'dispersalDraft' | 'dispersalDraftParticipant' | 'dispersalDraftPick' | 'dispersalDraftRoster'
>

/** Transaction client for nested writes in dispersal draft seeding. */
type DispersalTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0] & DispersalModelClient

const dispersalPrisma = prisma as typeof prisma & DispersalModelClient

function withDispersalModels<T extends object>(client: T): T & DispersalModelClient {
  return client as T & DispersalModelClient
}

function assetDisplayNameForPool(a: DispersalAsset): string {
  if (a.assetType === 'player') return a.playerName ?? a.playerId ?? 'Player'
  if (a.assetType === 'draft_pick') return a.pickLabel ?? 'Draft pick'
  if (a.assetType === 'faab') return `FAAB $${a.faabAmount ?? 0}`
  return 'Asset'
}

async function seedDispersalDraftSecondaryTables(
  tx: DispersalTx,
  draft: { id: string; leagueId: string },
  assets: DispersalAsset[],
  participantRosterIds: string[],
  commissionerUserId: string
): Promise<void> {
  if (assets.length > 0) {
    await tx.dispersalAssetPool.createMany({
      data: assets.map((a) => ({
        draftId: draft.id,
        leagueId: draft.leagueId,
        playerId: a.id,
        playerName: assetDisplayNameForPool(a),
        playerPosition: a.playerPosition ?? null,
        playerTeam: a.playerTeam ?? null,
        sourceRosterId: a.sourceRosterId,
        isAvailable: a.isAvailable,
        metadata: {
          assetType: a.assetType,
          pickId: a.pickId,
          faabAmount: a.faabAmount,
        } as Prisma.InputJsonValue,
      })),
    })
  }

  let slot = 0
  for (const rosterId of participantRosterIds) {
    const team = await tx.leagueTeam.findFirst({
      where: { leagueId: draft.leagueId, externalId: rosterId },
      select: {
        id: true,
        teamName: true,
        claimedByUserId: true,
        isCommissioner: true,
      },
    })
    const userId = team?.claimedByUserId?.trim() || `unclaimed-${rosterId}`
    await tx.dispersalDraftParticipant.create({
      data: {
        draftId: draft.id,
        leagueId: draft.leagueId,
        userId,
        displayName: null,
        teamName: team?.teamName ?? null,
        draftSlot: slot++,
        isCommissioner: userId === commissionerUserId || Boolean(team?.isCommissioner),
      },
    })
    await tx.dispersalDraftRoster.create({
      data: {
        draftId: draft.id,
        leagueId: draft.leagueId,
        userId,
        teamId: team?.id ?? null,
        players: [],
      },
    })
  }
}

async function syncParticipantOnClockFlags(
  tx: DispersalTx | typeof prisma,
  draftId: string,
  leagueId: string,
  pickIndex: number
): Promise<void> {
  const dispersalClient = withDispersalModels(tx)

  await dispersalClient.dispersalDraftParticipant.updateMany({
    where: { draftId },
    data: { isOnTheClock: false },
  })
  const row = await dispersalClient.dispersalDraft.findUnique({
    where: { id: draftId },
    select: { draftOrder: true, passedRosterIds: true, currentPickIndex: true },
  })
  if (!row) return
  const rosterId = getCurrentRosterId(row.draftOrder, pickIndex, row.passedRosterIds)
  if (!rosterId) return
  const team = await dispersalClient.leagueTeam.findFirst({
    where: { leagueId, externalId: rosterId },
    select: { claimedByUserId: true },
  })
  const uid = team?.claimedByUserId?.trim()
  if (!uid) return
  await dispersalClient.dispersalDraftParticipant.updateMany({
    where: { draftId, userId: uid },
    data: { isOnTheClock: true },
  })
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor((randomBytes(4).readUInt32BE(0) / 0x1_0000_0000) * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

function parseAssetPool(raw: unknown): DispersalAsset[] {
  if (!Array.isArray(raw)) return []
  return raw as DispersalAsset[]
}

export function buildDispersalDraftOrder(baseOrder: readonly string[], rounds: number, draftType: string): string[] {
  const reverseOrder = [...baseOrder].reverse()
  return Array.from({ length: rounds }, (_, round) => draftType === 'snake' && round % 2 === 1 ? reverseOrder : baseOrder).flat()
}

/** Rounds from spec: countable = players + draft picks (exclude FAAB from divisor); ensure enough slots for FAAB too. */
function computeRoundsPicksPerRound(
  assets: DispersalAsset[],
  participantCount: number
): { totalRounds: number; picksPerRound: number } {
  const n = Math.max(1, participantCount)
  const countable = assets.filter((a) => a.assetType !== 'faab').length
  let totalRounds = Math.max(1, Math.ceil(countable / n))
  while (totalRounds * n < assets.length) {
    totalRounds += 1
  }
  return { totalRounds, picksPerRound: n }
}

/**
 * When the current pick's clock runs out, or null when no clock runs.
 *
 * 🛑 THE CLOCK USED TO LIVE ONLY IN THE ON-THE-CLOCK MANAGER'S BROWSER, AND IT NEVER RAN OUT. The draft page
 * set its deadline to `now + pickTimeSeconds` in an effect keyed on the whole state object, so every 3-second
 * poll restarted it; only that manager's page could auto-pick, and nothing on the server did. A dispersal
 * draft — the one draft that exists because a manager left — stalled on the first absent manager.
 *
 * The clock starts when the draft row was last written: every write that moves the pick (a pick, a pass, a
 * timeout, the start) updates the row, so `updatedAt` is when the current pick began. The only other writes
 * (a manager passing out or a commissioner letting them back in) can only lengthen a clock, never shorten it.
 */
export function pickDeadlineFor(row: { status: string; pickTimeSeconds: number; updatedAt: Date }): Date | null {
  if (row.status !== 'in_progress' || !(row.pickTimeSeconds > 0)) return null
  return new Date(row.updatedAt.getTime() + row.pickTimeSeconds * 1000)
}

async function rowToState(row: {
  id: string
  leagueId: string
  scenario: string
  status: string
  participantRosterIds: string[]
  passedRosterIds: string[]
  draftOrder: string[]
  currentPickIndex: number
  totalRounds: number
  picksPerRound: number
  assetPool: unknown
  sourceRosterIds: string[]
  pickTimeSeconds: number
  autoPickOnTimeout: boolean
  startedAt: Date | null
  completedAt: Date | null
  updatedAt: Date
  picks: {
    pickNumber: number
    round: number
    pickInRound: number
    rosterId: string
    assetType: string | null
    assetId: string | null
    assetDisplayName: string | null
    isPassed: boolean
    pickedAt: Date | null
    isAutoPick?: boolean
  }[]
}): Promise<DispersalDraftState> {
  const assetPool = parseAssetPool(row.assetPool)
  const draftOrder = row.draftOrder
  const currentRosterId = getCurrentRosterId(draftOrder, row.currentPickIndex, row.passedRosterIds)
  const isComplete = row.status === 'completed' || row.status === 'cancelled'
  const lastPick = row.picks[row.picks.length - 1]
  const currentPickNumber = lastPick ? lastPick.pickNumber + 1 : 1

  return {
    id: row.id,
    leagueId: row.leagueId,
    scenario: row.scenario as DispersalDraftState['scenario'],
    status: row.status as DispersalDraftState['status'],
    participantRosterIds: row.participantRosterIds,
    passedRosterIds: row.passedRosterIds,
    draftOrder: row.draftOrder,
    currentPickIndex: row.currentPickIndex,
    totalRounds: row.totalRounds,
    picksPerRound: row.picksPerRound,
    assetPool,
    sourceRosterIds: row.sourceRosterIds,
    picks: row.picks.map((p) => ({
      pickNumber: p.pickNumber,
      round: p.round,
      pickInRound: p.pickInRound,
      rosterId: p.rosterId,
      assetType: p.assetType ?? undefined,
      assetId: p.assetId ?? undefined,
      assetDisplayName: p.assetDisplayName ?? undefined,
      isPassed: p.isPassed,
      pickedAt: p.pickedAt?.toISOString(),
      isAutoPick: p.isAutoPick === true,
    })),
    currentRosterId,
    currentPickNumber,
    isComplete,
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    pickTimeSeconds: row.pickTimeSeconds,
    autoPickOnTimeout: row.autoPickOnTimeout,
    pickDeadlineAt: pickDeadlineFor(row)?.toISOString() ?? null,
  }
}

function getCurrentRosterId(
  draftOrder: string[],
  startIndex: number,
  passedRosterIds: string[]
): string | null {
  const passed = new Set(passedRosterIds)
  let i = startIndex
  while (i < draftOrder.length) {
    const rid = draftOrder[i]!
    if (!passed.has(rid)) return rid
    i++
  }
  return null
}

function advanceToNextSlot(
  draftOrder: string[],
  startIndex: number,
  passedRosterIds: string[]
): number {
  const passed = new Set(passedRosterIds)
  let i = startIndex + 1
  while (i < draftOrder.length) {
    if (!passed.has(draftOrder[i]!)) return i
    i++
  }
  return i
}

function allAssetsClaimed(assets: DispersalAsset[]): boolean {
  if (assets.length === 0) return true
  return assets.every((a) => !a.isAvailable)
}

function allParticipantsPassed(participantRosterIds: string[], passedRosterIds: string[]): boolean {
  if (participantRosterIds.length === 0) return false
  const passed = new Set(passedRosterIds)
  return participantRosterIds.every((id) => passed.has(id))
}

function asJsonRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function nextRoundReentryPickIndex(
  draftOrder: string[],
  picksPerRound: number,
  rosterId: string,
  currentPickIndex: number
): number | null {
  const p = Math.max(1, picksPerRound)
  const curRound = Math.floor(Math.max(0, currentPickIndex) / p)
  let best: number | null = null
  for (let i = 0; i < draftOrder.length; i++) {
    if (draftOrder[i] !== rosterId) continue
    const rr = Math.floor(i / p)
    if (rr > curRound) {
      if (best === null || i < best) best = i
    }
  }
  return best
}

function readPlayerDataRoot(playerData: unknown): Record<string, unknown> {
  if (playerData == null) return { players: [] as unknown[] }
  if (Array.isArray(playerData)) return { players: [...playerData] }
  const r = asJsonRecord(playerData)
  return r && Object.keys(r).length > 0 ? { ...r } : { players: [] as unknown[] }
}

function draftPickMatchesAsset(raw: unknown, pickId: string): boolean {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
  if (!o) return false
  const id =
    (typeof o.id === 'string' && o.id) ||
    (typeof o.pick_id === 'string' && o.pick_id) ||
    (typeof o.pickId === 'string' && o.pickId) ||
    (typeof o.draft_pick_id === 'string' && o.draft_pick_id) ||
    ''
  return id === pickId
}

export class DispersalDraftEngine {
  static async createDraft(
    config: DispersalDraftConfig,
    commissionerUserId: string
  ): Promise<DispersalDraftState> {
    const supplemental = isFreeAgentDraftScenario(config.scenario)
    // A re-entry draft (lib/guillotine/reentryDraftRun.ts) rebuilds whole rosters, and may be one returning team.
    const reentry = config.scenario === 'reentry'
    // A supplemental draft brings its own free-agent pool (supplementalPool.ts); a dispersal reads the orphans'.
    const assets = supplemental
      ? (config.assets ?? [])
      : (await buildAssetPoolFromRosters(config.leagueId, config.sourceRosterIds)).assets
    if (assets.length === 0) {
      throw new Error(
        supplemental
          ? 'No eligible free agents for a supplemental draft right now.'
          : 'No assets in pool — orphan rosters must include players, draft picks, or FAAB.',
      )
    }
    const participants = [...new Set(config.participantRosterIds)]
    if (participants.length === 0) {
      throw new Error('Dispersal draft requires at least one participant roster')
    }
    if (participants.length < 2 && !reentry) {
      throw new Error('Dispersal draft requires at least two participating teams')
    }

    let baseOrder: string[] = []
    if (config.orderMode === 'commissioner_set') {
      const manual = config.manualOrder?.filter((id) => participants.includes(id)) ?? []
      baseOrder = manual.length > 0 ? manual : participants
      for (const p of participants) {
        if (!baseOrder.includes(p)) baseOrder.push(p)
      }
    } else if (config.orderMode === 'worst_first') {
      // Worst record first (owner's default, 2026-11-30); a league with no season to read is shuffled.
      baseOrder = (await worstFirstDispersalOrder(prisma as never, config.leagueId, participants)) ?? shuffle(participants)
    } else {
      baseOrder = shuffle(participants)
    }

    // A supplemental draft runs the rounds the commissioner chose; a dispersal runs until its pool is gone.
    const { totalRounds, picksPerRound } = supplemental
      ? { totalRounds: Math.max(1, Math.min(config.expansion || reentry ? EXPANSION_DRAFT_MAX_ROUNDS : 10, Math.floor(config.rounds ?? 2))), picksPerRound: baseOrder.length }
      : computeRoundsPicksPerRound(assets, baseOrder.length)
    const draftTypeStored =
      typeof config.draftType === 'string' && config.draftType.trim()
        ? config.draftType.trim().slice(0, 16)
        : 'linear'
    const draftOrder = buildDispersalDraftOrder(baseOrder, totalRounds, draftTypeStored)

    const created = await prisma.$transaction(async (rawTx) => {
      const tx = withDispersalModels(rawTx)
      const draft = await tx.dispersalDraft.create({
        data: {
          leagueId: config.leagueId,
          scenario: config.scenario,
          status: 'configuring',
          participantRosterIds: participants,
          passedRosterIds: [],
          draftOrder,
          currentPickIndex: 0,
          totalRounds,
          picksPerRound,
          sourceRosterIds: config.sourceRosterIds,
          assetPool: JSON.parse(JSON.stringify(assets)) as Prisma.InputJsonValue,
          orderMode: config.orderMode,
          draftType: draftTypeStored,
          pickTimeSeconds: config.pickTimeSeconds,
          autoPickOnTimeout: config.autoPickOnTimeout,
          createdByUserId: commissionerUserId,
        },
        include: { picks: { orderBy: { pickNumber: 'asc' } } },
      })
      await seedDispersalDraftSecondaryTables(tx, draft, assets, participants, commissionerUserId)
      return draft
    })

    return rowToState(created)
  }

  static async startDraft(draftId: string, commissionerUserId: string): Promise<DispersalDraftState> {
    const row = await dispersalPrisma.dispersalDraft.findFirst({
      where: { id: draftId },
      include: { picks: { orderBy: { pickNumber: 'asc' } } },
    })
    if (!row) throw new Error('Draft not found')
    const role = await getLeagueRole(row.leagueId, commissionerUserId)
    const canStart =
      role === 'commissioner' ||
      role === 'co_commissioner' ||
      row.createdByUserId === commissionerUserId
    if (!canStart) {
      throw new Error('Only a league commissioner can start this draft')
    }
    if (row.status !== 'configuring') throw new Error('Draft is not in configuring status')

    const participants = await prisma.roster.findMany({
      where: { id: { in: row.participantRosterIds }, leagueId: row.leagueId },
      select: { id: true, platformUserId: true, managerUserId: true },
    })
    if (participants.length !== row.participantRosterIds.length) {
      throw new Error('One or more participant rosters are invalid for this league')
    }
    for (const p of participants) {
      if (isOrphanPlatformUserId(p.platformUserId)) {
        throw new Error('Cannot start dispersal draft while a participant slot is still orphaned')
      }
    }

    if (isReplacementDispersal(row.scenario, row.sourceRosterIds, row.participantRosterIds)) {
      const owners = participants.map((participant) => participant.managerUserId ?? participant.platformUserId)
      const incumbentTeams = await prisma.roster.findMany({
        where: { leagueId: row.leagueId, id: { notIn: row.participantRosterIds } },
        select: { platformUserId: true, managerUserId: true },
      })
      const incumbentOwners = new Set(incumbentTeams.map((team) => team.managerUserId ?? team.platformUserId))
      if (new Set(owners).size !== participants.length || owners.some((id) => !id || isSeatPlaceholderUserId(id) || incumbentOwners.has(id))) {
        throw new Error('Assign each participating team to a different replacement manager before starting.')
      }
    }

    let nextIndex = row.currentPickIndex
    const passed = new Set(row.passedRosterIds)
    while (nextIndex < row.draftOrder.length && passed.has(row.draftOrder[nextIndex]!)) {
      nextIndex++
    }

    const updated = await dispersalPrisma.dispersalDraft.update({
      where: { id: draftId },
      data: {
        status: 'in_progress',
        startedAt: new Date(),
        currentPickIndex: nextIndex,
      },
      include: { picks: { orderBy: { pickNumber: 'asc' } } },
    })

    const state = rowToState(updated)
    await syncParticipantOnClockFlags(prisma, draftId, row.leagueId, nextIndex)
    return state
  }

  static async makePick(
    draftId: string,
    rosterId: string,
    assetId: string,
    opts?: { isAutoPick?: boolean; dropPlayerId?: string | null }
  ): Promise<DispersalDraftState> {
    const applyPick = () => prisma.$transaction(
      async (rawTx) => {
        const tx = withDispersalModels(rawTx)
        const row = await tx.dispersalDraft.findUnique({
          where: { id: draftId },
          include: { picks: { orderBy: { pickNumber: 'asc' } } },
        })
        if (!row) throw new Error('Draft not found')
        if (row.status !== 'in_progress') throw new Error('Draft is not active')
        if (!row.participantRosterIds.includes(rosterId)) throw new Error('Roster is not a participant in this draft')
        if (row.passedRosterIds.includes(rosterId)) {
          throw new Error('You have passed out of this dispersal draft')
        }

        const assets = parseAssetPool(row.assetPool)
        const currentRoster = getCurrentRosterId(row.draftOrder, row.currentPickIndex, row.passedRosterIds)
        if (!currentRoster || currentRoster !== rosterId) {
          throw new Error('Not your pick')
        }

        const pickNo =
          row.picks.length > 0
            ? Math.max(...row.picks.map((p: { pickNumber: number }) => p.pickNumber)) + 1
            : 1
        const round = Math.ceil(pickNo / Math.max(1, row.picksPerRound))
        const pickInRound = ((pickNo - 1) % Math.max(1, row.picksPerRound)) + 1

        if (assetId === 'PASS' || assetId === 'pass') {
          const passed = [...new Set([...row.passedRosterIds, rosterId])]
          const nextIndex = advanceToNextSlot(row.draftOrder, row.currentPickIndex, passed)

          await tx.dispersalDraftPick.create({
            data: {
              dispersalDraftId: draftId,
              pickNumber: pickNo,
              round,
              pickInRound,
              rosterId,
              isPassed: true,
              pickedAt: new Date(),
            },
          })
          await tx.roster.updateMany({
            where: { id: rosterId, leagueId: row.leagueId },
            data: { dispersalDraftPasses: true },
          })

          let status: string = row.status
          let completedAt: Date | null = row.completedAt
          if (
            allParticipantsPassed(row.participantRosterIds, passed) ||
            allAssetsClaimed(assets) ||
            nextIndex >= row.draftOrder.length
          ) {
            status = 'completed'
            completedAt = new Date()
          }

          await tx.dispersalDraft.update({
            where: { id: draftId },
            data: {
              passedRosterIds: passed,
              currentPickIndex: nextIndex,
              status: status as never,
              completedAt,
            },
          })
          await syncParticipantOnClockFlags(tx, draftId, row.leagueId, nextIndex)
        } else {
          const asset =
            assets.find((a) => a.id === assetId && a.isAvailable) ||
            assets.find((a) => (a.playerId === assetId || a.id === assetId) && a.isAvailable)
          if (!asset || !asset.isAvailable) throw new Error('Asset not available')

          const replacement = isReplacementDispersal(row.scenario, row.sourceRosterIds, row.participantRosterIds)
          const native = await isNativeDispersalLeague(rawTx, row.leagueId)
          if (replacement && asset.assetType === 'faab') {
            await settleReplacementFaab(rawTx, { leagueId: row.leagueId, asset, claimerRosterId: rosterId, native })
            asset.settled = true
          } else if (replacement && asset.assetType === 'player') {
            // The vacated rosters are the pool itself. Judge the new roster by what its manager
            // has drafted, and apply player moves together on completion.
            const league = await tx.league.findUnique({
              where: { id: row.leagueId },
              select: { sport: true, settings: true, rosterSize: true, platform: true, irSlots: true },
            })
            const assigned = assets.filter((item) => item.assetType === 'player' && item.claimedByRosterId === rosterId).length
            if (league && assigned >= leagueRosterLimit(league, 20).limit) {
              throw new DispersalPickError('ROSTER_FULL', 'Your new roster is full. Choose a future pick or FAAB, or pass.')
            }
          } else if (native && (!replacement || asset.sourceRosterId !== rosterId)) {
            const settled = await settleNativeClaimAtPick(rawTx, {
              leagueId: row.leagueId,
              asset,
              claimerRosterId: rosterId,
              dropPlayerId: opts?.dropPlayerId ?? null,
            })
            asset.settled = settled.settled
            asset.droppedPlayerId = settled.droppedPlayerId
          }

          asset.isAvailable = false
          asset.claimedByRosterId = rosterId
          asset.claimedAt = new Date().toISOString()

          const display =
            asset.assetType === 'player'
              ? asset.playerName ?? asset.playerId ?? 'Player'
              : asset.assetType === 'draft_pick'
                ? asset.pickLabel ?? 'Draft pick'
                : asset.assetType === 'faab'
                  ? `FAAB $${asset.faabAmount ?? 0}`
                  : 'Asset'

          const nextIndex = advanceToNextSlot(row.draftOrder, row.currentPickIndex, row.passedRosterIds)

          const createdPick = await tx.dispersalDraftPick.create({
            data: {
              dispersalDraftId: draftId,
              pickNumber: pickNo,
              round,
              pickInRound,
              rosterId,
              assetType: asset.assetType,
              assetId: asset.playerId ?? asset.pickId ?? asset.id,
              assetDisplayName: display,
              isPassed: false,
              pickedAt: new Date(),
              isAutoPick: opts?.isAutoPick ?? false,
            },
          })

          await tx.dispersalAssetPool.updateMany({
            where: { draftId, playerId: asset.id },
            data: { isAvailable: false, pickedInPickId: createdPick.id },
          })

          let status: string = row.status
          let completedAt: Date | null = row.completedAt
          if (allAssetsClaimed(assets) || nextIndex >= row.draftOrder.length) {
            status = 'completed'
            completedAt = new Date()
          }

          await tx.dispersalDraft.update({
            where: { id: draftId },
            data: {
              assetPool: JSON.parse(JSON.stringify(assets)) as Prisma.InputJsonValue,
              currentPickIndex: nextIndex,
              status: status as never,
              completedAt,
            },
          })

          await syncParticipantOnClockFlags(tx, draftId, row.leagueId, nextIndex)
        }

        return tx.dispersalDraft.findUnique({
          where: { id: draftId },
          include: { picks: { orderBy: { pickNumber: 'asc' } } },
        })
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5000,
        timeout: 15000,
      }
    )

    /*
     * A supplemental or re-entry pick takes a FREE AGENT, so it takes turns with waiver runs and instant adds
     * (lib/waiver-wire/leagueWaiverLock.ts). Without the lock a run could award the player between this pick's read
     * and its write, and two teams held him. It goes around the transaction so it outlives the commit. Busy throws a
     * plain Error, never a DispersalPickError: the auto-pick passes over those and then skips the turn.
     */
    const draft = assetId === 'PASS' || assetId === 'pass'
      ? null
      : await dispersalPrisma.dispersalDraft.findUnique({ where: { id: draftId }, select: { leagueId: true, scenario: true } })
    let after: Awaited<ReturnType<typeof applyPick>>
    if (draft && isFreeAgentDraftScenario(draft.scenario)) {
      const locked = await withLeagueWaiverLock(draft.leagueId, 'draft-pick', applyPick)
      if (!locked.ran) throw new Error(WAIVER_RUN_IN_PROGRESS_MESSAGE)
      after = locked.value
    } else {
      after = await applyPick()
    }

    if (!after) throw new Error('Draft not found')
    if (after.status === 'completed') {
      await DispersalDraftEngine.completeDraft(draftId)
    }
    return rowToState(after)
  }

  /**
   * Auto-pick when the pick timer expires: claims the best available asset (player first), else advances.
   */
  static async advancePickOnTimeout(
    draftId: string,
    rosterId: string,
    /** The pick whose clock ran out; a pick made since then moved the draft on, and nothing is auto-picked. */
    opts: { expectedPickIndex?: number } = {},
  ): Promise<DispersalDraftState> {
    const row = await dispersalPrisma.dispersalDraft.findUnique({
      where: { id: draftId },
      include: { picks: { orderBy: { pickNumber: 'asc' } } },
    })
    if (!row) throw new Error('Draft not found')
    if (row.status !== 'in_progress') throw new Error('Draft is not active')
    if (!row.autoPickOnTimeout) throw new Error('Auto-pick on timeout is off')
    if (row.pickTimeSeconds <= 0) throw new Error('No pick timer configured')
    const current = getCurrentRosterId(row.draftOrder, row.currentPickIndex, row.passedRosterIds)
    if (!current || current !== rosterId) throw new Error('Not your pick')
    if (opts.expectedPickIndex != null && row.currentPickIndex !== opts.expectedPickIndex) throw new Error('Not your pick')
    if (row.passedRosterIds.includes(rosterId)) throw new Error('You have passed out of this dispersal draft')

    const assets = parseAssetPool(row.assetPool)
    // A re-entry draft builds a whole roster, so the clock takes the best player at a position the team still
    // needs rather than the best player left (./reentryAutoPick.ts).
    const availablePlayers = assets.filter((a) => a.isAvailable && a.assetType === 'player')
    const players = row.scenario === 'reentry' ? await orderReentryAutoPicks(row.leagueId, rosterId, availablePlayers) : availablePlayers
    // Players first, then picks, then FAAB. A team whose roster is full never has a player dropped for it by
    // the clock (owner, 2026-11-30): a refused player is passed over for a pick or FAAB, and a turn with
    // nothing it can take is skipped below — the team stays in the draft.
    const ordered = [
      ...players,
      ...assets.filter((a) => a.isAvailable && a.assetType === 'draft_pick'),
      ...assets.filter((a) => a.isAvailable && a.assetType !== 'player' && a.assetType !== 'draft_pick'),
    ]
    let blockedBy: DispersalPickError | null = null
    for (const candidate of ordered) {
      if ((blockedBy?.code === 'DROP_REQUIRED' || blockedBy?.code === 'ROSTER_FULL') && candidate.assetType === 'player') continue
      try {
        return await DispersalDraftEngine.makePick(draftId, rosterId, candidate.id, { isAutoPick: true })
      } catch (error) {
        if (!(error instanceof DispersalPickError)) throw error
        blockedBy = blockedBy ?? error
      }
    }

    const after = await prisma.$transaction(
      async (rawTx) => {
        const tx = withDispersalModels(rawTx)
        const r = await tx.dispersalDraft.findUnique({
          where: { id: draftId },
          include: { picks: { orderBy: { pickNumber: 'asc' } } },
        })
        if (!r) throw new Error('Draft not found')
        const pool = parseAssetPool(r.assetPool)
        const pickNo =
          r.picks.length > 0
            ? Math.max(...r.picks.map((p: { pickNumber: number }) => p.pickNumber)) + 1
            : 1
        const round = Math.ceil(pickNo / Math.max(1, r.picksPerRound))
        const pickInRound = ((pickNo - 1) % Math.max(1, r.picksPerRound)) + 1
        const nextIndex = advanceToNextSlot(r.draftOrder, r.currentPickIndex, r.passedRosterIds)

        await tx.dispersalDraftPick.create({
          data: {
            dispersalDraftId: draftId,
            pickNumber: pickNo,
            round,
            pickInRound,
            rosterId,
            assetDisplayName: blockedBy?.code === 'DROP_REQUIRED' ? 'Roster full — turn skipped' : 'No assets left — turn skipped',
            isPassed: false,
            pickedAt: new Date(),
            isAutoPick: true,
          },
        })

        let status: string = r.status
        let completedAt: Date | null = r.completedAt
        if (allAssetsClaimed(pool) || nextIndex >= r.draftOrder.length) {
          status = 'completed'
          completedAt = new Date()
        }

        await tx.dispersalDraft.update({
          where: { id: draftId },
          data: {
            currentPickIndex: nextIndex,
            status: status as never,
            completedAt,
          },
        })
        await syncParticipantOnClockFlags(tx, draftId, r.leagueId, nextIndex)

        return tx.dispersalDraft.findUnique({
          where: { id: draftId },
          include: { picks: { orderBy: { pickNumber: 'asc' } } },
        })
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5000,
        timeout: 15000,
      }
    )

    if (!after) throw new Error('Draft not found')
    if (after.status === 'completed') {
      await DispersalDraftEngine.completeDraft(draftId)
    }
    return rowToState(after)
  }

  /**
   * The current pick, if its clock has run out and the draft auto-picks on timeout: the same auto-pick as
   * `advancePickOnTimeout`, for whoever is on the clock. Anyone may ask (the server's sweep, any member's
   * page) because nothing here depends on who asks — the expiry is read from the row, never taken on trust.
   * Returns null, and writes nothing, when there is nothing to do.
   */
  static async advanceExpiredPick(draftId: string, now: Date = new Date()): Promise<DispersalDraftState | null> {
    const row = await dispersalPrisma.dispersalDraft.findUnique({ where: { id: draftId } })
    if (!row || !row.autoPickOnTimeout) return null
    const deadline = pickDeadlineFor(row)
    if (!deadline || now.getTime() < deadline.getTime()) return null
    const current = getCurrentRosterId(row.draftOrder, row.currentPickIndex, row.passedRosterIds)
    if (!current) return null
    return DispersalDraftEngine.advancePickOnTimeout(draftId, current, { expectedPickIndex: row.currentPickIndex })
  }

  /**
   * Commissioner removes a manager from `passedRosterIds` — they re-enter at the next round’s pick
   * (not the current round). May advance `currentPickIndex` if the clock would otherwise land on them too soon.
   */
  static async removePassByCommissioner(draftId: string, rosterId: string): Promise<void> {
    await prisma.$transaction(async (rawTx) => {
      const tx = withDispersalModels(rawTx)
      const row = await tx.dispersalDraft.findUnique({ where: { id: draftId } })
      if (!row) throw new Error('Draft not found')
      if (row.status !== 'in_progress' && row.status !== 'configuring') {
        throw new Error('Draft is not active')
      }

      const passed = row.passedRosterIds.filter((id: string) => id !== rosterId)

      if (row.status !== 'in_progress') {
        await tx.dispersalDraft.update({
          where: { id: draftId },
          data: { passedRosterIds: passed },
        })
        await tx.roster.updateMany({
          where: { id: rosterId, leagueId: row.leagueId },
          data: { dispersalDraftPasses: false },
        })
        return
      }

      const ppr = Math.max(1, row.picksPerRound)
      const cur = row.currentPickIndex

      let nextIndex = cur
      let firstR: number | null = null
      for (let i = cur; i < row.draftOrder.length; i++) {
        if (row.draftOrder[i] === rosterId) {
          firstR = i
          break
        }
      }
      if (firstR != null) {
        const sameRound = Math.floor(firstR / ppr) === Math.floor(cur / ppr)
        if (sameRound) {
          const jump = nextRoundReentryPickIndex(row.draftOrder, ppr, rosterId, cur)
          if (jump != null) nextIndex = jump
        }
      }

      await tx.dispersalDraft.update({
        where: { id: draftId },
        data: {
          passedRosterIds: passed,
          ...(nextIndex !== cur ? { currentPickIndex: nextIndex } : {}),
        },
      })
      await tx.roster.updateMany({
        where: { id: rosterId, leagueId: row.leagueId },
        data: { dispersalDraftPasses: false },
      })
    })
  }

  /** @deprecated Prefer `makePick(..., 'PASS')` or `removePassByCommissioner` */
  static async passManager(
    draftId: string,
    rosterId: string,
    commissionerOverride: boolean = false
  ): Promise<void> {
    if (commissionerOverride) {
      await DispersalDraftEngine.removePassByCommissioner(draftId, rosterId)
      return
    }
    const row = await dispersalPrisma.dispersalDraft.findUnique({ where: { id: draftId } })
    if (!row) throw new Error('Draft not found')

    const passed = row.passedRosterIds.includes(rosterId)
      ? [...row.passedRosterIds]
      : [...row.passedRosterIds, rosterId]

    await prisma.$transaction([
      dispersalPrisma.dispersalDraft.update({
        where: { id: draftId },
        data: { passedRosterIds: passed },
      }),
      prisma.roster.updateMany({
        where: { id: rosterId, leagueId: row.leagueId },
        data: { dispersalDraftPasses: true },
      }),
    ])
  }

  /**
   * The commissioner's "force complete". 🛑 It marked ANY draft completed, a `configuring` one with no picks
   * too, and completion drops every unclaimed orphan player to free agency and zeroes the orphan's FAAB — so
   * one click on a draft nobody had started wiped the orphaned team. Now only a draft that is running can be
   * forced; one not started yet is cancelled instead (`cancelDraft`), which moves nothing. Idempotent.
   */
  static async forceComplete(draftId: string, leagueId: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const claimed = await dispersalPrisma.dispersalDraft.updateMany({
      where: { id: draftId, leagueId, status: 'in_progress' },
      data: { status: 'completed', completedAt: new Date() },
    })
    if (claimed.count === 0) {
      const row = await dispersalPrisma.dispersalDraft.findUnique({ where: { id: draftId }, select: { status: true } })
      if (row?.status !== 'completed') {
        return { ok: false, error: 'Only a draft that has started can be completed. Start it, or cancel it to change nothing.' }
      }
    }
    await DispersalDraftEngine.completeDraft(draftId)
    return { ok: true }
  }

  /** Cancel a draft that has not started: nothing has moved, so nothing is undone. */
  static async cancelDraft(draftId: string, leagueId: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const cancelled = await dispersalPrisma.dispersalDraft.updateMany({
      where: { id: draftId, leagueId, status: { in: ['pending', 'configuring'] } },
      data: { status: 'cancelled' },
    })
    return cancelled.count === 1 ? { ok: true } : { ok: false, error: 'Only a draft that has not started can be cancelled.' }
  }

  static async completeDraft(draftId: string): Promise<void> {
    const row = await dispersalPrisma.dispersalDraft.findUnique({ where: { id: draftId } })
    if (!row || row.status !== 'completed') return

    const assets = parseAssetPool(row.assetPool)
    const participantSet = new Set(row.participantRosterIds)
    const replacementDraft = isReplacementDispersal(row.scenario, row.sourceRosterIds, row.participantRosterIds)

    await prisma.$transaction(async (rawTx) => {
      const tx = withDispersalModels(rawTx)
      const unclaimedPlayerIds: string[] = []
      const unclaimedPickAuction: {
        assetId: string
        pickId?: string
        round?: number
        year?: number
        originalOwnerRosterId?: string
        tradedToRosterId?: string
        isTradedPick?: boolean
      }[] = []

      // A league AllFantasy runs keeps its rosters in RedraftRosterPlayer, its picks in
      // future_draft_picks and its FAAB on RedraftRoster (./nativeDispersal.ts); the JSON edits below
      // are for every other league. The unclaimed lists are recorded the same way for both.
      const native = await isNativeDispersalLeague(rawTx, row.leagueId)
      if (native) {
        for (const asset of assets) {
          // A supplemental draft's unpicked free agents simply stay free agents: nothing to list.
          if (asset.claimedByRosterId || asset.freeAgent) continue
          if (asset.assetType === 'player' && asset.playerId) unclaimedPlayerIds.push(String(asset.playerId))
          if (!replacementDraft && asset.assetType === 'draft_pick') {
            unclaimedPickAuction.push({
              assetId: asset.id,
              pickId: asset.pickId,
              round: asset.pickRound,
              year: asset.pickYear,
              originalOwnerRosterId: asset.originalOwnerRosterId ?? asset.sourceRosterId,
              tradedToRosterId: asset.tradedToRosterId ?? asset.sourceRosterId,
              isTradedPick: asset.isTradedPick,
            })
          }
        }
        await applyNativeDispersal(rawTx, { leagueId: row.leagueId, assets, ...(replacementDraft ? { replacementDraft } : {}) })
      }

      for (const asset of native ? [] : assets) {
        if (replacementDraft && (asset.assetType === 'faab' || asset.claimedByRosterId === asset.sourceRosterId)) continue
        if (!asset.claimedByRosterId) {
          if (asset.assetType === 'faab' && asset.sourceRosterId) {
            await tx.roster.updateMany({
              where: { id: asset.sourceRosterId, leagueId: row.leagueId },
              data: { faabRemaining: 0 },
            })
          }
          if (asset.assetType === 'player' && asset.playerId) {
            unclaimedPlayerIds.push(String(asset.playerId))
            if (asset.sourceRosterId) {
              const src = await tx.roster.findFirst({
                where: { id: asset.sourceRosterId, leagueId: row.leagueId },
                select: { playerData: true },
              })
              if (src) {
                if (Array.isArray(src.playerData)) {
                  const filtered = src.playerData.filter((p: unknown) => {
                    const o = p && typeof p === 'object' ? (p as Record<string, unknown>) : null
                    const pid = o?.playerId ?? o?.player_id ?? o?.id
                    return String(pid) !== String(asset.playerId)
                  })
                  await tx.roster.update({
                    where: { id: asset.sourceRosterId },
                    data: { playerData: filtered },
                  })
                } else {
                  const root = readPlayerDataRoot(src.playerData)
                  const players = Array.isArray(root.players) ? root.players : []
                  root.players = players.filter((p: unknown) => {
                    const o = p && typeof p === 'object' ? (p as Record<string, unknown>) : null
                    const pid = o?.playerId ?? o?.player_id ?? o?.id
                    return String(pid) !== String(asset.playerId)
                  })
                  await tx.roster.update({
                    where: { id: asset.sourceRosterId },
                    data: { playerData: root as Prisma.InputJsonValue },
                  })
                }
              }
            }
          }
          if (!replacementDraft && asset.assetType === 'draft_pick') {
            unclaimedPickAuction.push({
              assetId: asset.id,
              pickId: asset.pickId,
              round: asset.pickRound,
              year: asset.pickYear,
              originalOwnerRosterId: asset.originalOwnerRosterId ?? asset.sourceRosterId,
              tradedToRosterId: asset.tradedToRosterId ?? asset.sourceRosterId,
              isTradedPick: asset.isTradedPick,
            })
          }
          continue
        }

        if (asset.assetType === 'faab' && asset.sourceRosterId) {
          await tx.roster.updateMany({
            where: { id: asset.sourceRosterId, leagueId: row.leagueId },
            data: { faabRemaining: 0 },
          })
          // QA: do NOT credit faabAmount to the claiming manager — the FAAB lot is consumed as a draft asset only.
          continue
        }

        if (asset.assetType === 'player' && asset.playerId) {
          const destId = asset.claimedByRosterId
          const dest = await tx.roster.findFirst({
            where: { id: destId, leagueId: row.leagueId },
            select: { playerData: true },
          })
          if (dest) {
            const root = readPlayerDataRoot(dest.playerData)
            const players = Array.isArray(root.players) ? root.players : []
            const already = players.some((p: unknown) => {
              const o = p && typeof p === 'object' ? (p as Record<string, unknown>) : null
              const pid = o?.playerId ?? o?.player_id ?? o?.id
              return String(pid) === String(asset.playerId)
            })
            if (!already) {
              players.push({
                playerId: asset.playerId,
                name: asset.playerName,
                position: asset.playerPosition,
                team: asset.playerTeam,
                source: 'dispersal_draft',
              })
            }
            root.players = players
            await tx.roster.update({
              where: { id: destId },
              data: { playerData: root as Prisma.InputJsonValue },
            })
          }

          const src = await tx.roster.findFirst({
            where: { id: asset.sourceRosterId, leagueId: row.leagueId },
            select: { playerData: true },
          })
          if (src) {
            if (Array.isArray(src.playerData)) {
              const filtered = src.playerData.filter((p: unknown) => {
                const o = p && typeof p === 'object' ? (p as Record<string, unknown>) : null
                const pid = o?.playerId ?? o?.player_id ?? o?.id
                return String(pid) !== String(asset.playerId)
              })
              await tx.roster.update({
                where: { id: asset.sourceRosterId },
                data: { playerData: filtered },
              })
            } else {
              const root = readPlayerDataRoot(src.playerData)
              const players = Array.isArray(root.players) ? root.players : []
              root.players = players.filter((p: unknown) => {
                const o = p && typeof p === 'object' ? (p as Record<string, unknown>) : null
                const pid = o?.playerId ?? o?.player_id ?? o?.id
                return String(pid) !== String(asset.playerId)
              })
              await tx.roster.update({
                where: { id: asset.sourceRosterId },
                data: { playerData: root as Prisma.InputJsonValue },
              })
            }
          }
        }

        if (asset.assetType === 'draft_pick' && asset.claimedByRosterId && asset.pickId) {
          const pickId = asset.pickId
          const destId = asset.claimedByRosterId
          const origOwner = asset.originalOwnerRosterId ?? asset.sourceRosterId
          const dest = await tx.roster.findFirst({
            where: { id: destId, leagueId: row.leagueId },
            select: { playerData: true },
          })
          if (dest) {
            const root = readPlayerDataRoot(dest.playerData)
            const rootRec = root as Record<string, unknown>
            const primaryKey = (['draftPicks', 'futurePicks', 'draft_picks', 'picks'] as const).find((k) =>
              Array.isArray(rootRec[k])
            )
            const key = primaryKey ?? 'draftPicks'
            const rawArr = rootRec[key]
            const draftPicks = Array.isArray(rawArr) ? [...rawArr] : []
            const row = {
              id: asset.pickId,
              pick_id: asset.pickId,
              season: asset.pickYear,
              year: asset.pickYear,
              pickYear: asset.pickYear,
              round: asset.pickRound,
              originalOwnerRosterId: origOwner,
              original_owner_id: origOwner,
              tradedToRosterId: destId,
              roster_id: destId,
              isTradedPick: asset.isTradedPick ?? false,
              is_traded: asset.isTradedPick ?? false,
              label: asset.pickLabel,
              source: 'dispersal_draft',
            }
            if (!draftPicks.some((raw) => draftPickMatchesAsset(raw, pickId))) {
              draftPicks.push(row)
            }
            rootRec[key] = draftPicks
            await tx.roster.update({
              where: { id: destId },
              data: {
                playerData: root as Prisma.InputJsonValue,
              },
            })
          }

          const src = await tx.roster.findFirst({
            where: { id: asset.sourceRosterId, leagueId: row.leagueId },
            select: { playerData: true },
          })
          if (src) {
            const root = readPlayerDataRoot(src.playerData)
            for (const pk of ['draftPicks', 'futurePicks', 'draft_picks', 'picks'] as const) {
              const v = root[pk]
              if (Array.isArray(v)) {
                root[pk] = v.filter((raw: unknown) => !draftPickMatchesAsset(raw, pickId))
              }
            }
            await tx.roster.update({
              where: { id: asset.sourceRosterId },
              data: { playerData: root as Prisma.InputJsonValue },
            })
          }
        }
      }

      const leagueRow = await tx.league.findFirst({
        where: { id: row.leagueId },
        select: { settings: true },
      })
      const prev = asJsonRecord(leagueRow?.settings ?? {})
      const eligibleBidders = (await tx.roster.findMany({
        where: { leagueId: row.leagueId },
        select: { id: true },
      }))
        .map((r: { id: string }) => r.id)
        .filter((id: string) => !participantSet.has(id))

      await tx.league.update({
        where: { id: row.leagueId },
        data: {
          settings: {
            ...prev,
            dispersalDraftLastCompletion: {
              draftId,
              completedAt: new Date().toISOString(),
              waiverWirePlayerIds: unclaimedPlayerIds,
              faabAuctionForNonParticipants: unclaimedPickAuction.map((p: {
                assetId: string
                pickId?: string
                round?: number
                year?: number
                originalOwnerRosterId?: string
                tradedToRosterId?: string
                isTradedPick?: boolean
              }) => ({
                ...p,
                eligibleBidderRosterIds: eligibleBidders,
              })),
            },
          } as Prisma.InputJsonValue,
        },
      })

      await tx.roster.updateMany({
        where: { leagueId: row.leagueId },
        data: { dispersalDraftPasses: false },
      })
    })

    // Teams removed from a dynasty league (lib/redraft/offseason/dynastyContraction.ts) leave next season once
    // their dispersal draft is over. Never fails a completed draft; the rookie draft finishes it otherwise.
    // A Guilly re-entry draft (lib/guillotine/reentryDraftRun.ts): every pick landed on the bench, so each returning
    // team's lineup is filled from its new roster (lib/guillotine/reentryAutoLineup.ts). Never fails a completed draft.
    if (row.scenario === 'reentry') {
      await import('@/lib/guillotine/reentryAutoLineup')
        .then((m) => m.onReentryDraftComplete(row.leagueId, row.participantRosterIds))
        .catch((e) => console.error('[dispersal] re-entry lineups not set', { leagueId: row.leagueId, error: e instanceof Error ? e.message : String(e) }))
    }
    if (row.scenario === 'league_downsizing') {
      await import('@/lib/redraft/offseason/dynastyContraction')
        .then((m) => m.finalizeDynastyContraction(row.leagueId))
        .catch((e) => console.error('[dispersal] dynasty contraction not finalized', { leagueId: row.leagueId, error: e instanceof Error ? e.message : String(e) }))
    }
  }

  static async getDraftState(draftId: string): Promise<DispersalDraftState | null> {
    const row = await dispersalPrisma.dispersalDraft.findUnique({
      where: { id: draftId },
      include: { picks: { orderBy: { pickNumber: 'asc' } } },
    })
    if (!row) return null
    return rowToState(row)
  }

  static async getActiveDraftForLeague(leagueId: string): Promise<DispersalDraftState | null> {
    const row = await dispersalPrisma.dispersalDraft.findFirst({
      where: {
        leagueId,
        status: { in: ['pending', 'configuring', 'in_progress'] },
      },
      orderBy: { updatedAt: 'desc' },
      include: { picks: { orderBy: { pickNumber: 'asc' } } },
    })
    if (!row) return null
    return rowToState(row)
  }
}
