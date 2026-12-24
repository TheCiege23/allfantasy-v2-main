import { prisma } from '@/lib/prisma'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { checkSurvivorTradeRules, type SurvivorTradeRuleCheck } from '@/lib/survivor/survivorTradeRuleHook'
import { governanceCopy } from '@/lib/survivor/survivorGovernanceCopy'
import { survivorLeagueLanguage } from '@/lib/survivor/survivorTradeCheckHold'
import { redeemSurvivorTradeBypass, survivorBypassSourceToRedeem } from '@/lib/survivor/survivorTradeRuleBypass'
import type { Prisma } from '@prisma/client'
import { resolveCanonicalLeagueRules } from '@/lib/league-runtime'
import type { CanonicalLeagueRuntimeEvent } from '@/lib/league-runtime/leagueRuntimeEvents'
import { isReserveRosterSlot, resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { resolveRedraftTradeGovernance } from '@/lib/redraft/tradeGovernance'
import { evaluateRedraftTradeDeadline, tradeDeadlinePassedMessage } from '@/lib/trade-deadline/tradeDeadlineWindow'
import { applyRedraftFaabDeltasInTransaction } from '@/lib/redraft/faabTransfer'
import { hydrateRedraftLineupLocksForRosters } from '@/lib/redraft/lineupLock'
import { resolveCurrentLockTeams } from '@/lib/redraft/lineupLockCurrentTeam'
import { transferNbaSurvivorRosterPlayer } from '@/lib/survivor/transferNbaSurvivorRosterPlayer'
import {
  validateRedraftLineup,
  type RedraftLineupPlayer,
  type RedraftLineupValidationIssue,
} from '@/lib/redraft/lineupValidation'
import {
  buildNflRedraftTradeRuntimeState,
  buildTradeLifecycleEvents,
  buildTradeRuntimeEvent,
  executeNflRedraftTrade,
  validateNflRedraftTradeProposal,
  type NflRedraftTradeAssetInput,
  type NflRedraftTradeAssetState,
  type NflRedraftTradeProposalInput,
  type NflRedraftTradeProposalState,
  type NflRedraftTradeRuntimeState,
  type NflRedraftTradeTransactionInput,
  type NflRedraftTradeVoteInput,
} from './canonicalNflRedraftTradeRuntime'

export type NflRedraftTradeRuntimeResolved =
  | {
      ok: true
      state: NflRedraftTradeRuntimeState
      season: { id: string; leagueId: string; sport: string; season: number; currentWeek: number; status: string }
    }
  | { ok: false; reason: 'season_not_found' | 'league_not_found' | 'not_nfl_redraft' }

export type CreateNflRedraftTradeProposalInput = {
  seasonId?: string | null
  leagueId?: string | null
  proposerRosterId: string
  receiverRosterId: string
  assets: NflRedraftTradeAssetInput[]
  reason?: string | null
  expiresInHours?: number | null
  actorUserId?: string | null
  commissionerOverride?: boolean
}

type RuntimeActionResult = {
  state: NflRedraftTradeRuntimeState
  proposal: NflRedraftTradeProposalState | null
  events: CanonicalLeagueRuntimeEvent[]
  resolved: boolean
  voteCounts?: { approve: number; veto: number; threshold: number }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {}
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function positiveWeek(value: unknown, fallback: number): number {
  const parsed = numberOrNull(value)
  return parsed == null ? Math.max(1, fallback) : Math.max(1, Math.floor(parsed))
}

function positiveHours(value: unknown, fallback: number): number {
  const parsed = numberOrNull(value)
  return parsed == null || parsed <= 0 ? fallback : Math.max(1, Math.floor(parsed))
}

async function resolveSeason(input: { seasonId?: string | null; leagueId?: string | null }) {
  return prisma.redraftSeason.findFirst({
    where: input.seasonId ? { id: input.seasonId } : { leagueId: input.leagueId ?? undefined },
    orderBy: input.seasonId ? undefined : { createdAt: 'desc' },
  })
}

function eventTitle(event: CanonicalLeagueRuntimeEvent): string {
  switch (event.type) {
    case 'trade.proposed':
      return 'Trade proposed'
    case 'trade.accepted':
      return 'Trade accepted'
    case 'trade.rejected':
      return 'Trade rejected'
    case 'trade.cancelled':
      return 'Trade cancelled'
    case 'trade.expired':
      return 'Trade expired'
    case 'trade.vetoed':
      return 'Trade vetoed'
    case 'trade.league_vote.opened':
      return 'Trade vote opened'
    case 'trade.league_vote.cast':
      return 'Trade vote cast'
    case 'trade.league_vote.passed':
      return 'Trade vote passed'
    case 'trade.league_vote.failed':
      return 'Trade vote failed'
    case 'trade.executed':
    case 'trade.processed':
      return 'Trade processed'
    case 'trade.roster.updated':
      return 'Roster updated by trade'
    case 'trade.transaction.recorded':
      return 'Trade transaction recorded'
    case 'commissioner.trade_override':
      return 'Commissioner trade override'
    default:
      return event.type.replace(/\./g, ' ')
  }
}

async function recordTradeLeagueEvents(events: CanonicalLeagueRuntimeEvent[]) {
  if (!events.length) return
  try {
    await prisma.leagueEvent.createMany({
      data: events.map((event) => ({
        leagueId: event.leagueId,
        eventType: event.type,
        title: eventTitle(event),
        description: null,
        payload: toPrismaJsonInput(event.payload),
        visibility: 'league',
        createdAt: new Date(event.occurredAtIso),
      })),
    })
  } catch {
    // Trade settlement should not fail if an older local schema lacks event rows.
  }
}

async function recordTradeAudit(input: {
  actorUserId: string
  action: string
  seasonId: string
  details: Record<string, unknown>
}) {
  try {
    await (prisma as any).adminAuditLog?.create({
      data: {
        adminUserId: input.actorUserId,
        action: input.action,
        targetType: 'redraft_trade_proposal',
        targetId: input.seasonId,
        details: input.details,
      },
    })
  } catch {
    // Best effort for local/test runtimes.
  }
}

function assetFaabAmount(asset: Pick<NflRedraftTradeAssetInput, 'faabAmount' | 'metadata'>): number | null {
  const metadata = asRecord(asset.metadata)
  const parsed = numberOrNull(asset.faabAmount ?? metadata.amount ?? metadata.faab ?? metadata.faabAmount)
  return parsed == null ? null : Math.floor(parsed)
}

function toAssetInput(row: {
  id: string
  fromRosterId: string
  toRosterId: string
  assetType: string
  playerId: string | null
  playerName: string | null
  pickSeason: number | null
  pickRound: number | null
  pickNumber: number | null
  metadata: unknown
}): NflRedraftTradeAssetInput {
  const metadata = asRecord(row.metadata)
  return {
    assetId: row.id,
    fromRosterId: row.fromRosterId,
    toRosterId: row.toRosterId,
    assetType: row.assetType,
    playerId: row.playerId,
    playerName: row.playerName,
    pickSeason: row.pickSeason,
    pickRound: row.pickRound,
    pickNumber: row.pickNumber,
    faabAmount: row.assetType === 'faab' ? assetFaabAmount({ metadata }) : null,
    metadata,
  }
}

function toProposalInput(row: {
  id: string
  proposerRosterId: string
  receiverRosterId: string
  status: string
  vetoMode: string
  vetoThreshold: number | null
  reason: string | null
  expiresAt: Date | null
  createdAt: Date
  acceptedAt: Date | null
  rejectedAt: Date | null
  cancelledAt: Date | null
  processedAt: Date | null
  assets: Array<Parameters<typeof toAssetInput>[0]>
  votes?: Array<{ id: string; rosterId: string; vote: string; reason: string | null; createdAt: Date }>
}): NflRedraftTradeProposalInput {
  const votes: NflRedraftTradeVoteInput[] = (row.votes ?? []).map((vote) => ({
    voteId: vote.id,
    rosterId: vote.rosterId,
    vote: vote.vote,
    reason: vote.reason,
    createdAtIso: vote.createdAt.toISOString(),
  }))
  return {
    proposalId: row.id,
    proposerRosterId: row.proposerRosterId,
    receiverRosterId: row.receiverRosterId,
    status: row.status,
    vetoMode: row.vetoMode,
    vetoThreshold: row.vetoThreshold,
    reason: row.reason,
    expiresAtIso: row.expiresAt?.toISOString() ?? null,
    createdAtIso: row.createdAt.toISOString(),
    acceptedAtIso: row.acceptedAt?.toISOString() ?? null,
    rejectedAtIso: row.rejectedAt?.toISOString() ?? null,
    cancelledAtIso: row.cancelledAt?.toISOString() ?? null,
    processedAtIso: row.processedAt?.toISOString() ?? null,
    assets: row.assets.map(toAssetInput),
    votes,
  }
}

function toTransactionInput(row: {
  id: string
  rosterId: string
  type: string
  createdAt: Date
  metadata: unknown
}): NflRedraftTradeTransactionInput {
  const metadata = asRecord(row.metadata)
  return {
    transactionId: row.id,
    rosterId: row.rosterId,
    type: row.type,
    createdAtIso: row.createdAt.toISOString(),
    proposalId: textOrNull(metadata.proposalId),
    metadata,
  }
}

/**
 * Where a READ path gets the league ruleset (2026-11-21 re-score: this read went around League OS). A GET route passes
 * League OS's `loadRules` (`createLeagueOsLoaders`), which holds the ruleset for 60 s; every other caller — proposal
 * validation, roster limits, move sync, matchup completion, anything that PERSISTS on the result — passes nothing and
 * keeps reading it live, as League OS's own header requires.
 */
export type TradeRuntimeRulesDeps = { loadRules?: (leagueId: string) => ReturnType<typeof resolveCanonicalLeagueRules> }

export async function resolveNflRedraftTradeRuntime(input: {
  seasonId?: string | null
  leagueId?: string | null
  week?: number | null
  now?: Date
}, deps: TradeRuntimeRulesDeps = {}): Promise<NflRedraftTradeRuntimeResolved> {
  const season = await resolveSeason(input)
  if (!season) return { ok: false, reason: 'season_not_found' }
  if (String(season.sport).toUpperCase() !== 'NFL') return { ok: false, reason: 'not_nfl_redraft' }

  const rules = await (deps.loadRules ?? resolveCanonicalLeagueRules)(season.leagueId)
  if (!rules) return { ok: false, reason: 'league_not_found' }
  if (rules.general.sport !== 'NFL' || rules.general.format !== 'redraft') return { ok: false, reason: 'not_nfl_redraft' }

  return buildResolvedTradeRuntime(season, rules, input, {})
}

/**
 * The same runtime for ANY sport and format — what proposal validation uses where the NFL redraft
 * runtime declines (`lib/redraft/tradeProposalValidation.ts`).
 *
 * 🛑 BEFORE THIS, EVERY DYNASTY LEAGUE (NFL INCLUDED) AND EVERY NBA / NHL / MLB LEAGUE got an
 * ownership-only check: no lineup lock, no roster limit, no league-wide move lock. Nothing below is
 * NFL-specific — the lock is derived from each sport's own schedule (`lineupLock.ts`: NFL and NCAAF
 * weeks, NBA / NHL / MLB date-windowed weeks), and the roster config is resolved per sport — so the
 * checks are the runtime's own, not a second copy of them.
 *
 * One difference, and only here: players in a reserve slot (IR, taxi…) are not counted against the
 * active roster limit, which is computed with those slots already subtracted. The NFL redraft runtime
 * keeps its count exactly as it was.
 *
 * ⚠ OUTSIDE THE SEASON THERE IS NO LINEUP LOCK (`inSeason: false`). The lock is "his game this week
 * has kicked off", and it never unlocks within the week — so read against a finished season's last
 * week, every player who played it is locked, and an offseason trade could never be made.
 *
 * ⚠ `state.sport` still reads 'NFL' — the state type's literal. Nothing on the validation path reads it.
 */
export async function resolveRedraftTradeRuntime(input: {
  seasonId?: string | null
  leagueId?: string | null
  /** The server's week (lib/trade-deadline/tradeDeadlineWindow.ts). Null falls back to the stored week. */
  week?: number | null
  /** False when the league is between seasons: no lineup lock is derived. Defaults to true. */
  inSeason?: boolean
  now?: Date
}): Promise<NflRedraftTradeRuntimeResolved> {
  const season = await resolveSeason(input)
  if (!season) return { ok: false, reason: 'season_not_found' }
  const rules = await resolveCanonicalLeagueRules(season.leagueId)
  if (!rules) return { ok: false, reason: 'league_not_found' }
  return buildResolvedTradeRuntime(season, rules, input, {
    isRosterLimitExemptSlot: isReserveRosterSlot,
    skipLineupLock: input.inSeason === false,
  })
}

async function buildResolvedTradeRuntime(
  season: NonNullable<Awaited<ReturnType<typeof resolveSeason>>>,
  rules: NonNullable<Awaited<ReturnType<typeof resolveCanonicalLeagueRules>>>,
  input: { week?: number | null; now?: Date },
  opts: { isRosterLimitExemptSlot?: (slotType: string | null | undefined) => boolean; skipLineupLock?: boolean },
): Promise<NflRedraftTradeRuntimeResolved> {
  const week = positiveWeek(input.week, season.currentWeek || 1)
  const league = await prisma.league.findUnique({ where: { id: season.leagueId }, select: { settings: true, platform: true } })
  const rosterConfig = resolveRedraftRosterConfig(season.sport, league?.settings ?? null)
  const activeRosterLimit = Math.max(1, rosterConfig.maxRosterSize - rosterConfig.irSlots - rosterConfig.taxiSlots)
  const rosters = await prisma.redraftRoster.findMany({
    where: { seasonId: season.id, leagueId: season.leagueId },
    orderBy: [{ playoffSeed: 'asc' }, { id: 'asc' }],
  })
  const storedRosterPlayers = await prisma.redraftRosterPlayer.findMany({
    where: { roster: { seasonId: season.id, leagueId: season.leagueId }, droppedAt: null },
    orderBy: { addedAt: 'asc' },
  })
  // `RedraftRosterPlayer.isLocked` is never stored as true: the lineup lock is derived from the
  // game schedule at read time (lib/redraft/lineupLock.ts), so it is only meaningful after this.
  const { players: rosterPlayers } = opts.skipLineupLock
    ? { players: storedRosterPlayers.map((player) => ({ ...player, isLocked: false })) }
    : await hydrateRedraftLineupLocksForRosters(prisma, {
        sport: season.sport,
        season: season.season,
        week,
        leagueSettings: league?.settings ?? null,
        players: storedRosterPlayers,
        now: input.now,
        // Lock on each player's current club, not the team stored when he was added (lineupLockCurrentTeam.ts).
        currentTeamByPlayerId: await resolveCurrentLockTeams(prisma, {
          sport: season.sport,
          platform: league?.platform ?? null,
          playerIds: storedRosterPlayers.map((p) => p.playerId),
        }),
      })
  const playersByRosterId = new Map<string, typeof rosterPlayers>()
  for (const player of rosterPlayers) {
    const list = playersByRosterId.get(player.rosterId) ?? []
    list.push(player)
    playersByRosterId.set(player.rosterId, list)
  }
  const proposals = await prisma.redraftTradeProposal.findMany({
    where: { seasonId: season.id, leagueId: season.leagueId },
    include: {
      assets: true,
      votes: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 150,
  })
  const transactions = await prisma.redraftLeagueTransaction.findMany({
    where: {
      seasonId: season.id,
      leagueId: season.leagueId,
      type: { in: ['trade_proposed', 'trade_rejected', 'trade_cancelled', 'trade_vetoed', 'trade_expired', 'trade_vote_cast', 'trade_processed'] },
    },
    orderBy: { createdAt: 'desc' },
    take: 150,
  })

  const rosterInputs = rosters.map((roster) => {
    const rosterPlayerRows = playersByRosterId.get(roster.id) ?? []
    const players = rosterPlayerRows.map((player) => ({
      playerId: player.playerId,
      playerName: player.playerName,
      position: player.position,
      team: player.team,
      sport: player.sport ?? season.sport,
      slotType: player.slotType ?? 'BENCH',
      isLocked: player.isLocked,
      injuryStatus: player.injuryStatus,
      byeWeek: player.byeWeek,
      acquisitionType: player.acquisitionType,
    }))
    const lineupPlayers: RedraftLineupPlayer[] = players.map(({ acquisitionType: _acquisitionType, ...player }) => player)
    const validation = validateRedraftLineup({
      sport: season.sport,
      week,
      players: lineupPlayers,
      rosterConfig,
    })
    return {
      rosterId: roster.id,
      displayName: roster.teamName ?? roster.ownerName ?? null,
      ownerName: roster.ownerName,
      ownerId: roster.ownerId,
      faabBalance: roster.faabBalance,
      waiverPriority: roster.waiverPriority,
      players,
      validationIssues: validation.issues.map((issue: RedraftLineupValidationIssue) => ({
        code: issue.code,
        severity: issue.severity,
        message: issue.message,
        playerId: issue.playerId ?? null,
      })),
    }
  })

  const state = buildNflRedraftTradeRuntimeState({
    leagueId: season.leagueId,
    seasonId: season.id,
    season: season.season,
    week,
    rules,
    rosters: rosterInputs,
    proposals: proposals.map(toProposalInput),
    transactions: transactions.map(toTransactionInput),
    activeRosterLimit,
    pickInventorySupported: false,
    now: input.now,
    isRosterLimitExemptSlot: opts.isRosterLimitExemptSlot,
  })

  return {
    ok: true,
    state,
    season: {
      id: season.id,
      leagueId: season.leagueId,
      sport: season.sport,
      season: season.season,
      currentWeek: season.currentWeek,
      status: season.status,
    },
  }
}

async function recordTransaction(input: {
  leagueId: string
  seasonId: string
  rosterId: string
  type: string
  metadata: Record<string, unknown>
}) {
  return prisma.redraftLeagueTransaction.create({
    data: {
      leagueId: input.leagueId,
      seasonId: input.seasonId,
      rosterId: input.rosterId,
      type: input.type,
      metadata: toPrismaJsonInput(input.metadata),
    },
  })
}

async function upsertDecision(input: {
  proposalId: string
  decision: 'accepted' | 'rejected' | 'vetoed' | 'cancelled' | 'expired' | 'processed'
  actorUserId?: string | null
  reason?: string | null
  snapshot?: Record<string, unknown>
}) {
  return prisma.redraftTradeDecision.upsert({
    where: { proposalId: input.proposalId },
    create: {
      id: crypto.randomUUID(),
      proposalId: input.proposalId,
      decision: input.decision,
      decidedByUserId: input.actorUserId ?? null,
      decisionReason: input.reason ?? null,
      snapshot: toPrismaJsonInput(input.snapshot ?? {}),
    },
    update: {
      decision: input.decision,
      decidedByUserId: input.actorUserId ?? null,
      decisionReason: input.reason ?? null,
      snapshot: toPrismaJsonInput(input.snapshot ?? {}),
    },
  })
}

function persistedAssetData(proposalId: string, assets: NflRedraftTradeAssetInput[]) {
  return assets.map((asset) => {
    const metadata = asRecord(asset.metadata)
    const assetType = String(asset.assetType ?? '').trim() || 'future_consideration'
    return {
      id: crypto.randomUUID(),
      proposalId,
      fromRosterId: asset.fromRosterId,
      toRosterId: asset.toRosterId,
      assetType,
      playerId: asset.playerId ?? null,
      playerName: asset.playerName ?? null,
      pickSeason: asset.pickSeason ?? null,
      pickRound: asset.pickRound ?? null,
      pickNumber: asset.pickNumber ?? null,
      metadata: {
        ...metadata,
        ...(assetType === 'faab' ? { amount: assetFaabAmount(asset) ?? 0 } : {}),
      },
    }
  })
}

/**
 * The deadline against the SERVER'S week and the commissioner's close time. The runtime's own
 * `deadlinePassed` reads the season's stored week and knows nothing about a close time, so this route
 * (`/api/redraft/trade-runtime`) admitted what every other trade path refuses. A commissioner override
 * still forces past it, exactly as it forces past the runtime's own check.
 */
async function assertRedraftDeadlineOpen(leagueId: string, commissionerOverride: boolean | undefined): Promise<void> {
  if (commissionerOverride) return
  const deadline = await evaluateRedraftTradeDeadline(leagueId)
  if (deadline.passed) throw new Error(tradeDeadlinePassedMessage(deadline))
}

/**
 * Guilly (lib/guillotine/guillotineTrades.ts), bound at proposal and acceptance like the deadline. A commissioner
 * override forces past a closed window, as it forces past the deadline; never past a chopped team.
 */
async function assertGuillotineTradesOpen(leagueId: string, redraftRosterIds: string[], commissionerOverride: boolean | undefined): Promise<void> {
  const { guillotineTradeRefusal } = await import('@/lib/guillotine/guillotineTrades')
  const refusal = await guillotineTradeRefusal(leagueId, redraftRosterIds, { ignoreClosed: commissionerOverride === true })
  if (refusal) throw new Error(refusal)
}

/**
 * Survivor trade rules (lib/survivor/survivorTradeRuleHook.ts), bound at proposal and at execution
 * like the deadline. A commissioner override forces past them, exactly as it forces past the deadline.
 */
async function assertSurvivorTradeRulesOpen(
  leagueId: string,
  trade: { proposerRosterId: string; receiverRosterId: string; assets: ReadonlyArray<{ assetType: string; playerId?: string | null; playerName?: string | null; fromRosterId: string; toRosterId: string }> },
  commissionerOverride: boolean | undefined,
  /** Settlement (not a proposal): a Survivor "hold for the commissioner" stops it here, unexecuted. */
  atSettlement = false,
): Promise<SurvivorTradeRuleCheck | null> {
  if (commissionerOverride) return null
  const check = await checkSurvivorTradeRules({
    leagueId,
    rosterIds: [trade.proposerRosterId, trade.receiverRosterId, ...trade.assets.flatMap((a) => [a.fromRosterId, a.toRosterId])],
    rosterIdSpace: 'redraft',
    players: trade.assets.filter((a) => a.assetType === 'player' && a.playerId).map((a) => ({ playerId: String(a.playerId), playerName: a.playerName ?? null, fromRosterId: a.fromRosterId })),
  })
  if (!check.ok) throw new Error(check.message)
  // The check could not run and the league holds such trades: it stays pending for the commissioner,
  // whose override (commissionerOverride) executes it. Never settled on an unchecked read.
  if (atSettlement && check.holdForCommissioner) throw new Error(governanceCopy(await survivorLeagueLanguage(leagueId)).tradeHeldForCommissioner)
  return check
}

export async function createNflRedraftTradeProposal(input: CreateNflRedraftTradeProposalInput) {
  const resolved = await resolveNflRedraftTradeRuntime({ seasonId: input.seasonId, leagueId: input.leagueId })
  if (!resolved.ok) throw new Error(resolved.reason)
  await assertRedraftDeadlineOpen(resolved.state.leagueId, input.commissionerOverride)
  await assertGuillotineTradesOpen(resolved.state.leagueId, [input.proposerRosterId, input.receiverRosterId], input.commissionerOverride)
  await assertSurvivorTradeRulesOpen(resolved.state.leagueId, input, input.commissionerOverride)
  const validation = validateNflRedraftTradeProposal({
    state: resolved.state,
    proposerRosterId: input.proposerRosterId,
    receiverRosterId: input.receiverRosterId,
    assets: input.assets,
    commissionerOverride: input.commissionerOverride,
  })
  if (!validation.ok) throw new Error(validation.message)

  const proposalId = crypto.randomUUID()
  // Governance is the league's decision, never the caller's: see lib/redraft/tradeGovernance.ts.
  const { vetoMode, vetoThreshold } = await resolveRedraftTradeGovernance(prisma, resolved.state.leagueId)
  const expiresAt = new Date(Date.now() + positiveHours(input.expiresInHours, resolved.state.settings.reviewHours) * 3600 * 1000)
  const created = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const proposal = await tx.redraftTradeProposal.create({
      data: {
        id: proposalId,
        leagueId: resolved.state.leagueId,
        seasonId: resolved.state.seasonId,
        proposerRosterId: input.proposerRosterId,
        receiverRosterId: input.receiverRosterId,
        status: 'pending',
        vetoMode,
        vetoThreshold,
        reason: input.reason?.trim() || null,
        expiresAt,
      },
    })
    await tx.redraftTradeAsset.createMany({
      data: persistedAssetData(proposal.id, input.assets),
    })
    await tx.redraftLeagueTransaction.create({
      data: {
        leagueId: resolved.state.leagueId,
        seasonId: resolved.state.seasonId,
        rosterId: input.proposerRosterId,
        type: 'trade_proposed',
        metadata: {
          proposalId: proposal.id,
          proposerRosterId: input.proposerRosterId,
          receiverRosterId: input.receiverRosterId,
          vetoMode,
          vetoThreshold,
          warnings: validation.warnings,
          rosterImpact: validation.rosterImpact,
          actorUserId: input.actorUserId ?? null,
        },
      },
    })
    return tx.redraftTradeProposal.findUnique({
      where: { id: proposal.id },
      include: { assets: true, votes: true, decision: true },
    })
  })

  const events = buildTradeLifecycleEvents({
    state: resolved.state,
    proposalId,
    type: 'proposed',
    actorUserId: input.actorUserId,
    payload: { proposerRosterId: input.proposerRosterId, receiverRosterId: input.receiverRosterId, vetoMode },
  })
  if (vetoMode === 'league_vote') {
    events.push(
      ...buildTradeLifecycleEvents({
        state: resolved.state,
        proposalId,
        type: 'league_vote_opened',
        actorUserId: input.actorUserId,
        payload: { vetoThreshold },
      }),
    )
  }
  await recordTradeLeagueEvents(events)
  return { proposal: created, validation, events }
}

function proposalAssetsForDb(assets: NflRedraftTradeAssetState[]): Prisma.InputJsonArray {
  return assets.map((asset) => ({
    fromRosterId: asset.fromRosterId,
    toRosterId: asset.toRosterId,
    assetType: asset.assetType,
    playerId: asset.playerId,
    playerName: asset.playerName,
    metadata: asset.metadata as Prisma.InputJsonObject,
  })) as Prisma.InputJsonArray
}

async function applyExecutedTrade(input: {
  state: NflRedraftTradeRuntimeState
  proposalId: string
  actorUserId?: string | null
  commissionerOverride?: boolean
}) {
  const execution = executeNflRedraftTrade({
    state: input.state,
    proposalId: input.proposalId,
    actorUserId: input.actorUserId,
    commissionerOverride: input.commissionerOverride,
  })
  if (!execution.ok) throw new Error(execution.validation.ok ? 'trade_execution_failed' : execution.validation.message)

  const proposal = input.state.proposals.find((row) => row.proposalId === input.proposalId)
  if (!proposal) throw new Error('proposal_not_found')
  const survivorCheck = await assertSurvivorTradeRulesOpen(input.state.leagueId, proposal, input.commissionerOverride, true)
  const now = new Date()
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const claimed = await tx.redraftTradeProposal.updateMany({
      where: { id: input.proposalId, status: 'pending' },
      data: { status: 'accepted', acceptedAt: now, processedAt: now },
    })
    if (claimed.count === 0) throw new Error('PROPOSAL_ALREADY_RESOLVED')

    const faabDelta = new Map<string, number>()
    for (const asset of proposal.assets) {
      if (asset.assetType === 'player' && asset.playerId) {
        // Close his row here and open one there, as lib/redraft/tradeSettlement.ts does. Moving the row whole erased who
        // held him before, so a week re-scored after the trade gave the new team points it never had.
        const moved = await transferNbaSurvivorRosterPlayer(tx, {
          playerId: asset.playerId, fromRosterId: asset.fromRosterId, toRosterId: asset.toRosterId, acquisitionType: 'trade', slotType: 'BENCH',
        })
        if (moved === 0) throw new Error(`Traded player ${asset.playerId} is no longer on the sending roster`)
      }
      if (asset.assetType === 'faab' && asset.faabAmount) {
        faabDelta.set(asset.fromRosterId, (faabDelta.get(asset.fromRosterId) ?? 0) - asset.faabAmount)
        faabDelta.set(asset.toRosterId, (faabDelta.get(asset.toRosterId) ?? 0) + asset.faabAmount)
      }
    }

    // Conditional in-database arithmetic: no lost debit between concurrent trades, and no clamping a short
    // sender to 0 while crediting the receiver in full. See lib/redraft/faabTransfer.ts.
    await applyRedraftFaabDeltasInTransaction(tx, faabDelta)

    for (const rosterId of [proposal.proposerRosterId, proposal.receiverRosterId]) {
      await tx.redraftLeagueTransaction.create({
        data: {
          leagueId: input.state.leagueId,
          seasonId: input.state.seasonId,
          rosterId,
          type: 'trade_processed',
          metadata: {
            proposalId: input.proposalId,
            transactionId: execution.transaction.transactionId,
            proposerRosterId: proposal.proposerRosterId,
            receiverRosterId: proposal.receiverRosterId,
            assets: proposalAssetsForDb(proposal.assets),
            rosterImpact: execution.rosterImpact as unknown as Prisma.InputJsonValue,
            actorUserId: input.actorUserId ?? null,
            commissionerOverride: input.commissionerOverride === true,
          } as Prisma.InputJsonObject,
        },
      })
    }

    await tx.redraftTradeDecision.upsert({
      where: { proposalId: input.proposalId },
      create: {
        id: crypto.randomUUID(),
        proposalId: input.proposalId,
        decision: 'accepted',
        decidedByUserId: input.actorUserId ?? null,
        decisionReason: input.commissionerOverride ? 'Commissioner override' : null,
        snapshot: { rosterImpact: execution.rosterImpact },
      },
      update: {
        decision: 'accepted',
        decidedByUserId: input.actorUserId ?? null,
        decisionReason: input.commissionerOverride ? 'Commissioner override' : null,
        snapshot: { rosterImpact: execution.rosterImpact },
      },
    })
  })

  await recordTradeLeagueEvents(execution.events)
  await recordTradeAudit({
    actorUserId: input.actorUserId ?? 'system',
    action: input.commissionerOverride ? 'redraft_trade_commissioner_override_execute' : 'redraft_trade_execute',
    seasonId: input.state.seasonId,
    details: { proposalId: input.proposalId, rosterImpact: execution.rosterImpact },
  })
  // Survivor: the free-trade token this trade needed is spent now that it has executed. Never throws.
  // A commissioner override (force or approve) never spends a held token: survivorBypassSourceToRedeem.
  const survivorRedeemSource = survivorBypassSourceToRedeem(survivorCheck, { commissionerOverride: input.commissionerOverride === true })
  if (survivorRedeemSource && survivorCheck?.ok) {
    await redeemSurvivorTradeBypass({ leagueId: input.state.leagueId, week: survivorCheck.week ?? 0, tradeRef: `redraft:${input.proposalId}`, source: survivorRedeemSource, actorUserId: input.actorUserId ?? null })
  }
  const next = await resolveNflRedraftTradeRuntime({ seasonId: input.state.seasonId, week: input.state.week })
  if (!next.ok) throw new Error(next.reason)
  return { state: next.state, proposal: execution.proposal, events: execution.events, resolved: true }
}

async function updateTerminalProposal(input: {
  state: NflRedraftTradeRuntimeState
  proposal: NflRedraftTradeProposalState
  status: 'rejected' | 'cancelled' | 'vetoed' | 'expired'
  actorUserId?: string | null
  reason?: string | null
  commissionerOverride?: boolean
}): Promise<RuntimeActionResult> {
  const now = new Date()
  const timestampField =
    input.status === 'rejected'
      ? { rejectedAt: now, processedAt: now }
      : input.status === 'cancelled'
        ? { cancelledAt: now, processedAt: now }
        : { processedAt: now }
  await prisma.redraftTradeProposal.update({
    where: { id: input.proposal.proposalId },
    data: { status: input.status, ...timestampField },
    include: { assets: true, votes: true, decision: true },
  })
  await upsertDecision({
    proposalId: input.proposal.proposalId,
    decision: input.status,
    actorUserId: input.actorUserId,
    reason: input.reason,
  })
  await recordTransaction({
    leagueId: input.state.leagueId,
    seasonId: input.state.seasonId,
    rosterId: input.proposal.proposerRosterId,
    type: `trade_${input.status}`,
    metadata: {
      proposalId: input.proposal.proposalId,
      proposerRosterId: input.proposal.proposerRosterId,
      receiverRosterId: input.proposal.receiverRosterId,
      reason: input.reason ?? null,
      actorUserId: input.actorUserId ?? null,
      commissionerOverride: input.commissionerOverride === true,
    },
  })
  const lifecycleType =
    input.status === 'cancelled'
      ? 'cancelled'
      : input.status === 'expired'
        ? 'expired'
        : input.status === 'vetoed'
          ? 'vetoed'
          : 'rejected'
  const events = buildTradeLifecycleEvents({
    state: input.state,
    proposalId: input.proposal.proposalId,
    type: lifecycleType,
    actorUserId: input.actorUserId,
    payload: { reason: input.reason ?? null },
  })
  if (input.commissionerOverride) {
    events.push(
      buildTradeRuntimeEvent({
        leagueId: input.state.leagueId,
        type: 'commissioner.trade_override',
        actorUserId: input.actorUserId ?? null,
        payload: { seasonId: input.state.seasonId, proposalId: input.proposal.proposalId, action: input.status },
      }),
    )
  }
  await recordTradeLeagueEvents(events)
  const next = await resolveNflRedraftTradeRuntime({ seasonId: input.state.seasonId, week: input.state.week })
  if (!next.ok) throw new Error(next.reason)
  return {
    state: next.state,
    proposal: next.state.proposals.find((row) => row.proposalId === input.proposal.proposalId) ?? null,
    events,
    resolved: true,
  }
}

export async function actOnNflRedraftTradeProposal(input: {
  proposalId: string
  action: 'accept' | 'reject' | 'cancel' | 'commissioner_veto' | 'commissioner_approve' | 'expire'
  actorUserId?: string | null
  reason?: string | null
  commissionerOverride?: boolean
}): Promise<RuntimeActionResult> {
  const proposalRow = await prisma.redraftTradeProposal.findUnique({
    where: { id: input.proposalId },
    select: { seasonId: true },
  })
  if (!proposalRow) throw new Error('proposal_not_found')
  const resolved = await resolveNflRedraftTradeRuntime({ seasonId: proposalRow.seasonId })
  if (!resolved.ok) throw new Error(resolved.reason)
  const proposal = resolved.state.proposals.find((row) => row.proposalId === input.proposalId)
  if (!proposal) throw new Error('proposal_not_found')
  if (proposal.status !== 'pending') throw new Error('proposal_not_pending')
  if (proposal.expiresAtIso && Date.parse(proposal.expiresAtIso) < Date.now()) {
    return updateTerminalProposal({
      state: resolved.state,
      proposal,
      status: 'expired',
      actorUserId: input.actorUserId,
      reason: 'Proposal expired before action',
    })
  }

  if (input.action === 'accept' || input.action === 'commissioner_approve') {
    // Acceptance binds the deadline; a commissioner approval is the override convention.
    await assertRedraftDeadlineOpen(resolved.state.leagueId, input.action === 'commissioner_approve' || input.commissionerOverride === true)
    await assertGuillotineTradesOpen(
      resolved.state.leagueId,
      [proposal.proposerRosterId, proposal.receiverRosterId],
      input.action === 'commissioner_approve' || input.commissionerOverride === true,
    )
    return applyExecutedTrade({
      state: resolved.state,
      proposalId: input.proposalId,
      actorUserId: input.actorUserId,
      commissionerOverride: input.action === 'commissioner_approve' || input.commissionerOverride === true,
    })
  }
  if (input.action === 'reject') {
    return updateTerminalProposal({
      state: resolved.state,
      proposal,
      status: 'rejected',
      actorUserId: input.actorUserId,
      reason: input.reason,
    })
  }
  if (input.action === 'cancel') {
    return updateTerminalProposal({
      state: resolved.state,
      proposal,
      status: 'cancelled',
      actorUserId: input.actorUserId,
      reason: input.reason,
    })
  }
  if (input.action === 'commissioner_veto') {
    return updateTerminalProposal({
      state: resolved.state,
      proposal,
      status: 'vetoed',
      actorUserId: input.actorUserId,
      reason: input.reason,
      commissionerOverride: true,
    })
  }
  return updateTerminalProposal({
    state: resolved.state,
    proposal,
    status: 'expired',
    actorUserId: input.actorUserId,
    reason: input.reason ?? 'Proposal expired',
  })
}

export async function castNflRedraftTradeVote(input: {
  proposalId: string
  voterRosterId: string
  vote: 'approve' | 'veto'
  actorUserId?: string | null
  reason?: string | null
}): Promise<RuntimeActionResult> {
  const proposalRow = await prisma.redraftTradeProposal.findUnique({
    where: { id: input.proposalId },
    select: { seasonId: true },
  })
  if (!proposalRow) throw new Error('proposal_not_found')
  const resolved = await resolveNflRedraftTradeRuntime({ seasonId: proposalRow.seasonId })
  if (!resolved.ok) throw new Error(resolved.reason)
  const proposal = resolved.state.proposals.find((row) => row.proposalId === input.proposalId)
  if (!proposal) throw new Error('proposal_not_found')
  if (proposal.status !== 'pending') throw new Error('proposal_not_pending')
  if (proposal.vetoMode !== 'league_vote') throw new Error('league_vote_not_enabled')
  if (input.voterRosterId === proposal.proposerRosterId || input.voterRosterId === proposal.receiverRosterId) {
    throw new Error('trade_parties_cannot_vote')
  }

  await prisma.redraftTradeVote.upsert({
    where: { proposalId_rosterId: { proposalId: input.proposalId, rosterId: input.voterRosterId } },
    create: {
      id: crypto.randomUUID(),
      proposalId: input.proposalId,
      rosterId: input.voterRosterId,
      vote: input.vote,
      reason: input.reason?.trim() || null,
    },
    update: {
      vote: input.vote,
      reason: input.reason?.trim() || null,
    },
  })
  await recordTransaction({
    leagueId: resolved.state.leagueId,
    seasonId: resolved.state.seasonId,
    rosterId: input.voterRosterId,
    type: 'trade_vote_cast',
    metadata: {
      proposalId: input.proposalId,
      vote: input.vote,
      actorUserId: input.actorUserId ?? null,
    },
  })

  const fresh = await resolveNflRedraftTradeRuntime({ seasonId: resolved.state.seasonId })
  if (!fresh.ok) throw new Error(fresh.reason)
  const freshProposal = fresh.state.proposals.find((row) => row.proposalId === input.proposalId)
  if (!freshProposal) throw new Error('proposal_not_found')
  const voteEvents = buildTradeLifecycleEvents({
    state: fresh.state,
    proposalId: input.proposalId,
    type: 'league_vote_cast',
    actorUserId: input.actorUserId,
    payload: { voterRosterId: input.voterRosterId, vote: input.vote, voteCounts: freshProposal.voteCounts },
  })
  await recordTradeLeagueEvents(voteEvents)

  if (freshProposal.voteCounts.veto >= freshProposal.voteCounts.threshold) {
    const failedEvents = buildTradeLifecycleEvents({
      state: fresh.state,
      proposalId: input.proposalId,
      type: 'league_vote_failed',
      actorUserId: input.actorUserId,
      payload: { voteCounts: freshProposal.voteCounts },
    })
    await recordTradeLeagueEvents(failedEvents)
    const vetoed = await updateTerminalProposal({
      state: fresh.state,
      proposal: freshProposal,
      status: 'vetoed',
      actorUserId: input.actorUserId,
      reason: `League vote veto threshold reached (${freshProposal.voteCounts.veto}/${freshProposal.voteCounts.threshold})`,
    })
    vetoed.events.unshift(...failedEvents)
    return { ...vetoed, voteCounts: freshProposal.voteCounts }
  }

  if (freshProposal.voteCounts.approve >= freshProposal.voteCounts.threshold) {
    const passedEvents = buildTradeLifecycleEvents({
      state: fresh.state,
      proposalId: input.proposalId,
      type: 'league_vote_passed',
      actorUserId: input.actorUserId,
      payload: { voteCounts: freshProposal.voteCounts },
    })
    await recordTradeLeagueEvents(passedEvents)
    const approved = await applyExecutedTrade({
      state: fresh.state,
      proposalId: input.proposalId,
      actorUserId: input.actorUserId,
    })
    approved.events.unshift(...passedEvents)
    return { ...approved, voteCounts: freshProposal.voteCounts }
  }

  return { state: fresh.state, proposal: freshProposal, events: voteEvents, resolved: false, voteCounts: freshProposal.voteCounts }
}
