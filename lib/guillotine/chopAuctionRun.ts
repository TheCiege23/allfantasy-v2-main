import 'server-only'

/**
 * The chop-night auction's server side (rules in ./chopAuction.ts, the waiver hold in ./chopAuctionHold.ts).
 *
 *   OPEN    score-sync, right after the chop engine (app/api/redraft/score-sync): the latest chop's released players,
 *           ordered by the league's draft board, become one auction row. Once per chop week; a failed tick retries.
 *   CLOCK   the every-minute cron (app/api/cron/draft-tick → advanceDueChopAuctions) and, lazily, every read of the
 *           room: opens the first lot when the start time comes, and closes each lot whose clock ran out.
 *   AWARD   a closed lot goes to the best bid that can still be honoured, through the same writes a waiver run makes
 *           (lib/waiver-wire/process-engine.ts): Roster.playerData + faabRemaining, RedraftRosterPlayer
 *           (applyRedraftRosterMoves), a WaiverTransaction row for the transaction history, the FAAB mirror
 *           (copyGenericFaabToRedraft) and the chop release row's winner (recordChopReleaseClaim).
 *   BID     a surviving team's manager, through the Guilly summary route (`POST { action: 'chop_auction_bid' }`).
 *
 * 🛑 RACE SAFETY. Every write of the auction state — a bid, a lot closing — happens inside one transaction that holds
 * the league row lock (`SELECT … FROM leagues … FOR UPDATE`, as every League.settings writer does), so a bid and the
 * close of the same lot are serialized: the close sees the bid or the bid sees the lot closed. The award also holds
 * the league's waiver lock (lib/waiver-wire/leagueWaiverLock.ts), the one every path that adds a free agent takes,
 * so a waiver run or an instant add can never write a roster in the middle of it. If that lock is busy the clock
 * simply waits for the next tick: nothing is lost, the lot stays open until it is closed.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { copyGenericFaabToRedraft } from '@/lib/league/faabMirror'
import { countTowardRosterLimit, leagueRosterLimit } from '@/lib/league/rosterLimit'
import { positionLimitRefusal } from '@/lib/league/positionLimitsServer'
import { applyRedraftRosterMoves } from '@/lib/league-runtime/redraftRosterMoveSync'
import { ensureSeasonRosterLinksBeforeMove } from '@/lib/league-runtime/reconcileRosterRedraftLinks'
import { addPlayerToRosterData, getRosterPlayerIds, removePlayerFromRosterData, rosterContainsPlayer } from '@/lib/waiver-wire/roster-utils'
import { withLeagueWaiverLock } from '@/lib/waiver-wire/leagueWaiverLock'
import { redraftHolderOtherThan } from '@/lib/waiver-wire/redraftRosterHolder'
import { getEffectiveLeagueWaiverSettings } from '@/lib/waiver-wire/settings-service'
import { waiverRunDropRefusal } from '@/lib/waiver-wire/transaction-eligibility'
import { isOrphanPlatformUserId } from '@/lib/orphan-ai-manager/orphanRosterResolver'
import {
  auctionNeedsAdvance,
  auctionSummaryLine,
  BID_REFUSAL_MESSAGES,
  buildChopAuction,
  cancelAuction,
  CHOP_AUCTION_EVENT,
  closeLot,
  highBid,
  lotDueToClose,
  minimumNextBid,
  OPEN_WINDOW_MS,
  orderAuctionPlayers,
  placeBid,
  rankBids,
  readAuctionState,
  readChopAuctionRule,
  startIfDue,
  type AuctionPlayer,
  type ChopAuctionBid,
  type ChopAuctionLot,
  type ChopAuctionState,
} from './chopAuction'
import { claimedPlayerIds, recordChopReleaseClaim } from './choppedReleases'
import { findViewerRosterId } from './guillotineCurrentWeek'
import { isImportedLeague } from './importedLeagueGuard'
import { resolveRosterDisplayNames } from './rosterDisplayNames'

type Tx = Prisma.TransactionClient
type Db = Prisma.TransactionClient | typeof prisma

export const chopAuctionHref = (leagueId: string) => `/league/${leagueId}/chop-auction`

type AuctionRow = { id: string; state: ChopAuctionState }

/** The league's auction rows, newest first (an auction per chop week). */
async function loadAuctionRows(leagueId: string, db: Db = prisma, take = 5): Promise<AuctionRow[]> {
  const rows = await db.guillotineEventLog.findMany({
    where: { leagueId, eventType: CHOP_AUCTION_EVENT },
    orderBy: { createdAt: 'desc' },
    take,
    select: { id: true, metadata: true },
  })
  return rows.map((r) => ({ id: r.id, state: readAuctionState(r.metadata) })).filter((r): r is AuctionRow => r.state != null)
}

/** The auction a screen shows: one still running, else the latest. */
export async function loadLatestChopAuction(leagueId: string): Promise<AuctionRow | null> {
  const rows = await loadAuctionRows(leagueId)
  return rows.find((r) => r.state.status !== 'done') ?? rows[0] ?? null
}

async function lockLeague(tx: Tx, leagueId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
}

const toJson = (state: ChopAuctionState) => JSON.parse(JSON.stringify(state)) as Prisma.InputJsonValue

/** The lowest opening bid: the league's minimum FAAB bid, and at least $1 unless it allows $0 bids. */
function openingMinimum(eff: { faabMinBid?: number | null; allowZeroFaabBid?: boolean | null }): number {
  const min = Math.max(0, Math.trunc(Number(eff.faabMinBid ?? 0)) || 0)
  return eff.allowZeroFaabBid ? min : Math.max(1, min)
}

// ─── OPEN ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type ChopAuctionOpenOutcome =
  | { outcome: 'off' | 'wait' | 'done' | 'stale' }
  | { outcome: 'opened'; week: number; lots: number }
  | { outcome: 'skipped'; week: number; reason: string }
  | { outcome: 'failed'; error: string }

/** The released players' board order: playerId → index on the league's draft board (best = 0). Never throws. */
async function boardRank(leagueId: string): Promise<Map<string, number>> {
  try {
    const { getResolvedDraftPoolForLeague } = await import('@/lib/draft-room/getResolvedDraftPoolForLeague')
    const board = await getResolvedDraftPoolForLeague(leagueId, { limit: 500, modeOverride: { draftModeLabel: 'supplemental', playerPool: 'all' } })
    const rank = new Map<string, number>()
    board.entries.forEach((e, i) => {
      const id = String(e.playerId ?? '').trim()
      if (id && !rank.has(id)) rank.set(id, i)
    })
    return rank
  } catch (error) {
    console.warn('[guillotine] chop auction: board order unavailable, ordering by position', { leagueId, error: error instanceof Error ? error.message : String(error) })
    return new Map()
  }
}

/** Writes the auction row for (season, week) unless one exists; under the league row lock. */
async function createAuctionRow(leagueId: string, state: ChopAuctionState): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await lockLeague(tx, leagueId)
    const existing = await loadAuctionRows(leagueId, tx, 10)
    if (existing.some((r) => r.state.week === state.week && r.state.guillotineSeasonId === state.guillotineSeasonId)) return false
    await tx.guillotineEventLog.create({ data: { leagueId, eventType: CHOP_AUCTION_EVENT, metadata: toJson(state) } })
    return true
  })
}

/**
 * After the chop engine (score-sync): open the auction for the latest chop if the league has the rule on and it has
 * not been opened. Cheap for every other league (one settings read). Never throws.
 */
export async function openChopAuctionForSeason(args: { seasonId: string; now?: Date }): Promise<ChopAuctionOpenOutcome> {
  const now = args.now ?? new Date()
  try {
    const season = await prisma.redraftSeason.findUnique({ where: { id: args.seasonId }, select: { leagueId: true, status: true } })
    if (!season) return { outcome: 'off' }
    const leagueId = season.leagueId
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, name: true, userId: true } })
    const rule = readChopAuctionRule(league?.settings)
    if (!league || !rule.enabled) return { outcome: 'off' }
    if (season.status === 'complete') return { outcome: 'off' }
    if (await isImportedLeague(leagueId)) return { outcome: 'off' }
    const gSeason = await prisma.guillotineSeason.findFirst({ where: { leagueId }, orderBy: { createdAt: 'desc' }, select: { id: true } })
    if (!gSeason) return { outcome: 'wait' }
    const latest = await prisma.guillotineWaiverRelease.findFirst({
      where: { leagueId, seasonId: gSeason.id },
      orderBy: [{ availableAt: 'desc' }],
      select: { scoringPeriod: true, availableAt: true },
    })
    if (!latest) return { outcome: 'wait' }
    const week = latest.scoringPeriod
    const rows = await loadAuctionRows(leagueId, prisma, 10)
    if (rows.some((r) => r.state.week === week && r.state.guillotineSeasonId === gSeason.id)) return { outcome: 'done' }
    if (now.getTime() - new Date(latest.availableAt).getTime() >= OPEN_WINDOW_MS) return { outcome: 'stale' }

    // FAAB only: an auction needs a currency. A league on rolling or reverse-standings waivers records the week as
    // skipped (so its players are not held) and its chopped players go to waivers as before.
    const eff = await getEffectiveLeagueWaiverSettings(leagueId)
    if (eff.normalizedWaiverType !== 'faab') {
      const skipped = { ...buildChopAuction({ week, guillotineSeasonId: gSeason.id, rule, players: [], now }), cancelledReason: 'not_faab' }
      await createAuctionRow(leagueId, skipped)
      return { outcome: 'skipped', week, reason: 'not_faab' }
    }

    const released = await prisma.guillotineWaiverRelease.findMany({
      where: { leagueId, seasonId: gSeason.id, scoringPeriod: week },
      select: { playerId: true, playerName: true, position: true, team: true },
    })
    const taken = await claimedPlayerIds(leagueId, released.map((r) => r.playerId))
    const players: AuctionPlayer[] = released
      .filter((r) => !taken.has(r.playerId))
      .map((r) => ({ playerId: r.playerId, playerName: r.playerName, position: r.position || null, team: r.team ?? null }))
    const ordered = orderAuctionPlayers(players, players.length ? await boardRank(leagueId) : new Map())
    const state = buildChopAuction({ week, guillotineSeasonId: gSeason.id, rule, players: ordered, now })
    if (!(await createAuctionRow(leagueId, state))) return { outcome: 'done' }
    if (state.lots.length) await announceOpen({ leagueId, leagueName: league.name, ownerUserId: league.userId, state, now })
    return { outcome: 'opened', week, lots: state.lots.length }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[guillotine] chop auction did not open', { seasonId: args.seasonId, error: message })
    return { outcome: 'failed', error: message.slice(0, 200) }
  }
}

// ─── AWARD ─────────────────────────────────────────────────────────────────────────────────────────────────────

type AwardContext = {
  leagueId: string
  league: {
    sport: string | null
    settings: unknown
    rosterSize: number | null
    platform: string | null
    irSlots: number | null
    leagueVariant: string | null
    leagueType: string | null
    season: number | null
    name: string | null
    bestBallMode: boolean | null
  }
  engineConfig: Record<string, unknown>
  maxDropsPerWeek: number | null
}

async function loadAwardContext(leagueId: string): Promise<AwardContext> {
  const [league, eff] = await Promise.all([
    prisma.league.findUnique({
      where: { id: leagueId },
      select: { sport: true, settings: true, rosterSize: true, platform: true, irSlots: true, leagueVariant: true, leagueType: true, season: true, name: true, bestBallMode: true },
    }),
    getEffectiveLeagueWaiverSettings(leagueId),
  ])
  if (!league) throw new Error('League not found.')
  return {
    leagueId,
    league: league as unknown as AwardContext['league'],
    engineConfig: ((eff as { waiverEngineConfig?: unknown }).waiverEngineConfig ?? {}) as Record<string, unknown>,
    maxDropsPerWeek: (eff as { maxDropsPerWeek?: number | null }).maxDropsPerWeek ?? null,
  }
}

/** The team's roster if this bid wins: the player in, the named drop out. */
function rosterAfterBid(playerData: unknown, playerId: string, dropPlayerId: string | null): unknown {
  const withPlayer = addPlayerToRosterData(playerData, playerId)
  return dropPlayerId ? removePlayerFromRosterData(withPlayer, dropPlayerId) : withPlayer
}

/** Is this generic roster still in the league (not chopped)? */
async function rosterIsAlive(db: Db, leagueId: string, rosterId: string): Promise<boolean> {
  const [chopped, roster] = await Promise.all([
    db.guillotineRosterState.findFirst({ where: { leagueId, rosterId, choppedAt: { not: null } }, select: { rosterId: true } }),
    db.roster.findFirst({ where: { id: rosterId, leagueId }, select: { redraftRosterId: true } }),
  ])
  if (chopped || !roster) return false
  if (!roster.redraftRosterId) return true
  const rr = await db.redraftRoster.findUnique({ where: { id: roster.redraftRosterId }, select: { isEliminated: true } })
  return rr?.isEliminated !== true
}

/**
 * Why one bid cannot be honoured now, or null when it can. Reads under the caller's transaction.
 */
async function bidRefusalAtAward(tx: Tx, ctx: AwardContext, bid: ChopAuctionBid, roster: { playerData: unknown; faabRemaining: number | null }): Promise<string | null> {
  if (!(await rosterIsAlive(tx, ctx.leagueId, bid.rosterId))) return 'team no longer alive'
  if ((roster.faabRemaining ?? 0) < bid.amount) return 'not enough FAAB left'
  const { limit, counts } = leagueRosterLimit(ctx.league as never, 20)
  if (bid.dropPlayerId && !rosterContainsPlayer(roster.playerData, bid.dropPlayerId)) return 'the player named to drop is no longer on the roster'
  if (!bid.dropPlayerId && countTowardRosterLimit(roster.playerData, counts) >= limit) return 'roster full with no drop named'
  if (bid.dropPlayerId) {
    const refusal = await waiverRunDropRefusal({
      leagueId: ctx.leagueId,
      rosterId: bid.rosterId,
      dropPlayerId: bid.dropPlayerId,
      playerData: roster.playerData,
      league: ctx.league,
      engineConfig: ctx.engineConfig,
      maxDropsPerWeek: ctx.maxDropsPerWeek,
    }).catch(() => null)
    if (refusal) return refusal
  }
  return null
}

/**
 * Awards a closed lot to the best bid that can still be honoured, writing exactly what a waiver award writes. Runs
 * inside the advance transaction (league row lock + the league's waiver lock).
 */
export async function awardLot(
  tx: Tx,
  ctx: AwardContext,
  lot: ChopAuctionLot,
  now: Date,
): Promise<{ winner: { rosterId: string; amount: number; dropPlayerId: string | null } | null; note: string | null }> {
  const ranked = rankBids(lot)
  if (!ranked.length) return { winner: null, note: 'No bids' }
  // Somebody has him already (a commissioner's move): nobody can win him here.
  const rosters = await tx.roster.findMany({ where: { leagueId: ctx.leagueId }, select: { id: true, playerData: true, faabRemaining: true } })
  if (rosters.some((r) => rosterContainsPlayer(r.playerData, lot.playerId))) return { winner: null, note: 'Already on a roster' }
  const passed: string[] = []
  for (const bid of ranked) {
    const roster = rosters.find((r) => r.id === bid.rosterId)
    if (!roster) {
      passed.push(`a $${bid.amount} bid (team not found)`)
      continue
    }
    if (await redraftHolderOtherThan(tx, { leagueId: ctx.leagueId, genericRosterId: bid.rosterId, playerId: lot.playerId })) {
      return { winner: null, note: 'Already on a roster' }
    }
    const refusal =
      (await bidRefusalAtAward(tx, ctx, bid, roster)) ??
      (await positionLimitRefusal(ctx.league, roster.playerData, rosterAfterBid(roster.playerData, lot.playerId, bid.dropPlayerId)))
    if (refusal) {
      passed.push(`a $${bid.amount} bid (${refusal})`)
      continue
    }
    const playerData = rosterAfterBid(roster.playerData, lot.playerId, bid.dropPlayerId)
    const faabAfter = Math.max(0, (roster.faabRemaining ?? 0) - bid.amount)
    await tx.roster.update({ where: { id: bid.rosterId }, data: { playerData: playerData as Prisma.InputJsonValue, faabRemaining: faabAfter } })
    // Native scoring reads RedraftRosterPlayer (lib/league-runtime/redraftRosterMoveSync.ts), as a waiver award does.
    if (ctx.league.leagueVariant !== 'survivor_guillotine') {
      await applyRedraftRosterMoves(tx, {
        leagueId: ctx.leagueId,
        acquisitionType: 'waiver',
        moves: [
          { playerId: lot.playerId, fromRosterId: null, toRosterId: bid.rosterId },
          ...(bid.dropPlayerId ? [{ playerId: bid.dropPlayerId, fromRosterId: bid.rosterId, toRosterId: null }] : []),
        ],
        playerDataByRoster: new Map([[bid.rosterId, playerData]]),
      })
    }
    // The transaction history every waiver screen reads, and the drop's own waiver hold (dropped-player-waivers.ts).
    await tx.waiverTransaction.create({
      data: {
        leagueId: ctx.leagueId,
        sportType: (ctx.league.sport as never) ?? null,
        rosterId: bid.rosterId,
        claimId: null,
        waiverRunId: null,
        addPlayerId: lot.playerId,
        dropPlayerId: bid.dropPlayerId,
        faabSpent: bid.amount,
      },
    })
    await copyGenericFaabToRedraft(tx as never, [bid.rosterId])
    await recordChopReleaseClaim({ leagueId: ctx.leagueId, playerId: lot.playerId, rosterId: bid.rosterId, winningBid: bid.amount, at: now }, tx as never)
    return { winner: { rosterId: bid.rosterId, amount: bid.amount, dropPlayerId: bid.dropPlayerId }, note: passed.length ? `Passed over ${passed.join('; ')}` : null }
  }
  return { winner: null, note: `No bid could be honoured: ${passed.join('; ')}` }
}

// ─── CLOCK ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type ChopAuctionAdvance = { advanced: boolean; state: ChopAuctionState | null; finished: boolean }

/**
 * Moves the league's running auction on: opens the first lot when due, closes the lot whose clock ran out (awarding
 * it) and opens the next. Takes no lock unless something is due. Never throws.
 */
export async function advanceChopAuction(leagueId: string, now: Date = new Date()): Promise<ChopAuctionAdvance> {
  try {
    const live = (await loadAuctionRows(leagueId)).find((r) => r.state.status !== 'done')
    if (!live || !auctionNeedsAdvance(live.state, now)) return { advanced: false, state: live?.state ?? null, finished: false }
    const closing = lotDueToClose(startIfDue(live.state, now), now) != null
    if (closing) await ensureSeasonRosterLinksBeforeMove(leagueId)
    const ctx = closing ? await loadAwardContext(leagueId) : null
    const out = await withLeagueWaiverLock(leagueId, 'chop-auction', () =>
      prisma.$transaction(
        async (tx) => {
          await lockLeague(tx, leagueId)
          const row = await tx.guillotineEventLog.findUnique({ where: { id: live.id }, select: { metadata: true } })
          const before = readAuctionState(row?.metadata)
          if (!before || before.status === 'done') return { state: before, finished: false }
          let state = startIfDue(before, now)
          const idx = lotDueToClose(state, now)
          if (idx != null && ctx) {
            // A chop undone since the auction opened (./chopUndoService.ts deletes its release rows): stop selling.
            const stillReleased = await tx.guillotineWaiverRelease.findFirst({
              where: { leagueId, seasonId: state.guillotineSeasonId, scoringPeriod: state.week, playerId: state.lots[idx]!.playerId },
              select: { id: true },
            })
            if (!stillReleased) state = cancelAuction(state, 'chop_undone', now)
            else state = closeLot(state, idx, await awardLot(tx, ctx, state.lots[idx]!, now), now)
          }
          await tx.guillotineEventLog.update({ where: { id: live.id }, data: { metadata: toJson(state) } })
          return { state, finished: state.status === 'done' }
        },
        { timeout: 30_000, maxWait: 10_000 },
      ),
    )
    if (!out.ran) return { advanced: false, state: live.state, finished: false }
    const { state, finished } = out.value
    if (finished && state) await announceEnd(leagueId, state)
    return { advanced: true, state, finished }
  } catch (error) {
    console.error('[guillotine] chop auction clock failed; the next tick retries', { leagueId, error: error instanceof Error ? error.message : String(error) })
    return { advanced: false, state: null, finished: false }
  }
}

export type ChopAuctionTickSummary = { scanned: number; advanced: number; finished: number; errors: Array<{ leagueId: string; error: string }> }

/** The every-minute cron: every running auction whose clock has something to do. */
export async function advanceDueChopAuctions(opts: { maxLeagues?: number; now?: Date } = {}): Promise<ChopAuctionTickSummary> {
  const now = opts.now ?? new Date()
  const summary: ChopAuctionTickSummary = { scanned: 0, advanced: 0, finished: 0, errors: [] }
  // An auction lasts hours at most; a three-day window covers a long start delay and any stalled tick.
  const rows = await prisma.guillotineEventLog.findMany({
    where: { eventType: CHOP_AUCTION_EVENT, createdAt: { gte: new Date(now.getTime() - 3 * 24 * 3_600_000) } },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: { leagueId: true, metadata: true },
  })
  const due = new Set<string>()
  for (const r of rows) {
    const s = readAuctionState(r.metadata)
    if (s && s.status !== 'done' && auctionNeedsAdvance(s, now)) due.add(r.leagueId)
  }
  summary.scanned = due.size
  for (const leagueId of [...due].slice(0, opts.maxLeagues ?? 25)) {
    try {
      const out = await advanceChopAuction(leagueId, now)
      if (out.advanced) summary.advanced += 1
      if (out.finished) summary.finished += 1
    } catch (error) {
      summary.errors.push({ leagueId, error: error instanceof Error ? error.message.slice(0, 200) : String(error) })
    }
  }
  return summary
}

// ─── BID ───────────────────────────────────────────────────────────────────────────────────────────────────────

export type ChopAuctionBidResult = { ok: true; view: ChopAuctionView } | { ok: false; status: number; error: string; code: string }

export async function placeChopAuctionBid(args: {
  leagueId: string
  userId: string
  playerId: unknown
  amount: unknown
  dropPlayerId?: unknown
  now?: Date
}): Promise<ChopAuctionBidResult> {
  const now = args.now ?? new Date()
  const { leagueId } = args
  if (typeof args.playerId !== 'string' || !args.playerId) return { ok: false, status: 400, error: 'Say which player you are bidding on.', code: 'bad_request' }
  const playerId = args.playerId
  const dropPlayerId = typeof args.dropPlayerId === 'string' && args.dropPlayerId.trim() ? args.dropPlayerId.trim() : null
  const rosterId = await findViewerRosterId(leagueId, args.userId)
  if (!rosterId) return { ok: false, status: 403, error: 'Only a manager in this league can bid.', code: 'not_manager' }
  if (!(await rosterIsAlive(prisma, leagueId, rosterId))) return { ok: false, status: 403, error: 'Only a team still alive can bid in the chop-night auction.', code: 'not_alive' }
  const live = (await loadAuctionRows(leagueId)).find((r) => r.state.status !== 'done')
  if (!live) return { ok: false, status: 409, error: BID_REFUSAL_MESSAGES.not_live, code: 'not_live' }

  // The roster check (a full roster must name a drop), outside the lock: it reads lineups and game locks.
  const ctx = await loadAwardContext(leagueId)
  const roster = await prisma.roster.findFirst({ where: { id: rosterId, leagueId }, select: { playerData: true } })
  if (!roster) return { ok: false, status: 403, error: 'Only a manager in this league can bid.', code: 'not_manager' }
  const { limit, counts } = leagueRosterLimit(ctx.league as never, 20)
  if (dropPlayerId && !rosterContainsPlayer(roster.playerData, dropPlayerId)) return { ok: false, status: 400, error: 'The player you named to drop is not on your roster.', code: 'bad_drop' }
  if (!dropPlayerId && countTowardRosterLimit(roster.playerData, counts) >= limit) {
    return { ok: false, status: 400, error: 'Your roster is full. Pick a player to drop if you win.', code: 'drop_required' }
  }
  if (dropPlayerId) {
    const refusal = await waiverRunDropRefusal({ leagueId, rosterId, dropPlayerId, playerData: roster.playerData, league: ctx.league, engineConfig: ctx.engineConfig, maxDropsPerWeek: ctx.maxDropsPerWeek }).catch(() => null)
    if (refusal) return { ok: false, status: 400, error: refusal, code: 'bad_drop' }
  }
  const overPosition = await positionLimitRefusal(ctx.league, roster.playerData, rosterAfterBid(roster.playerData, playerId, dropPlayerId))
  if (overPosition) return { ok: false, status: 400, error: overPosition, code: 'position_limit' }
  const eff = await getEffectiveLeagueWaiverSettings(leagueId)
  const openingMin = openingMinimum(eff as { faabMinBid?: number | null; allowZeroFaabBid?: boolean | null })

  const result = await prisma.$transaction(async (tx) => {
    await lockLeague(tx, leagueId)
    const row = await tx.guillotineEventLog.findUnique({ where: { id: live.id }, select: { metadata: true } })
    const state = readAuctionState(row?.metadata)
    if (!state) return { ok: false as const, reason: 'not_live' as const }
    const mine = await tx.roster.findFirst({ where: { id: rosterId, leagueId }, select: { faabRemaining: true } })
    const placed = placeBid(state, { rosterId, playerId, amount: args.amount, dropPlayerId, faabRemaining: mine?.faabRemaining ?? 0, openingMin }, now)
    if (!placed.ok) return placed
    await tx.guillotineEventLog.update({ where: { id: live.id }, data: { metadata: toJson(placed.state) } })
    return { ok: true as const }
  })
  if (!result.ok) {
    const status = result.reason === 'bad_amount' || result.reason === 'too_low' || result.reason === 'over_faab' ? 400 : 409
    return { ok: false, status, error: BID_REFUSAL_MESSAGES[result.reason], code: result.reason }
  }
  const view = await loadChopAuctionView(leagueId, args.userId, { now, advance: false })
  return view ? { ok: true, view } : { ok: false, status: 404, error: 'No chop-night auction in this league.', code: 'none' }
}

// ─── VIEW ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type ChopAuctionView = {
  serverNow: string
  status: ChopAuctionState['status']
  week: number
  startsAt: string
  finishedAt: string | null
  minutesPerPlayer: number
  cancelledReason: string | null
  current: {
    playerId: string
    playerName: string
    position: string | null
    team: string | null
    endsAt: string | null
    highBid: { amount: number; name: string; isMe: boolean } | null
    minNextBid: number
    bidCount: number
    recentBids: Array<{ name: string; amount: number; at: string; isMe: boolean }>
  } | null
  upcoming: Array<{ playerId: string; playerName: string; position: string | null; team: string | null }>
  results: Array<{ playerId: string; playerName: string; position: string | null; team: string | null; sold: boolean; winner: { name: string; amount: number; isMe: boolean } | null; note: string | null }>
  me: {
    rosterId: string
    canBid: boolean
    reason: string | null
    faabRemaining: number
    rosterFull: boolean
    dropOptions: Array<{ playerId: string; name: string; position: string | null }>
  } | null
}

/** The room's read (polled every few seconds). Moves the clock first when something is due, unless `advance` is false. */
export async function loadChopAuctionView(leagueId: string, userId: string, opts: { now?: Date; advance?: boolean } = {}): Promise<ChopAuctionView | null> {
  const now = opts.now ?? new Date()
  if (opts.advance !== false) await advanceChopAuction(leagueId, now)
  const row = await loadLatestChopAuction(leagueId)
  if (!row) return null
  const s = row.state
  const myRosterId = await findViewerRosterId(leagueId, userId).catch(() => null)
  const bidderIds = new Set<string>()
  for (const l of s.lots) {
    for (const b of l.bids) bidderIds.add(b.rosterId)
    if (l.winner) bidderIds.add(l.winner.rosterId)
  }
  const names = bidderIds.size ? await resolveRosterDisplayNames(leagueId, [...bidderIds]).catch(() => new Map<string, string>()) : new Map<string, string>()
  const nameOf = (id: string) => names.get(id) ?? 'A team'
  const eff = await getEffectiveLeagueWaiverSettings(leagueId).catch(() => null)
  const openingMin = openingMinimum((eff ?? {}) as { faabMinBid?: number | null; allowZeroFaabBid?: boolean | null })
  const lot = s.current != null ? s.lots[s.current] : null
  const high = lot ? highBid(lot) : null

  let me: ChopAuctionView['me'] = null
  if (myRosterId) {
    const [alive, roster, ctxLeague] = await Promise.all([
      rosterIsAlive(prisma, leagueId, myRosterId).catch(() => false),
      prisma.roster.findFirst({ where: { id: myRosterId, leagueId }, select: { playerData: true, faabRemaining: true, redraftRosterId: true } }),
      prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, settings: true, rosterSize: true, platform: true, irSlots: true } }),
    ])
    const { limit, counts } = leagueRosterLimit((ctxLeague ?? {}) as never, 20)
    const full = roster ? countTowardRosterLimit(roster.playerData, counts) >= limit : false
    let dropOptions: Array<{ playerId: string; name: string; position: string | null }> = []
    if (roster && full) {
      const ids = getRosterPlayerIds(roster.playerData)
      const rows = roster.redraftRosterId
        ? await prisma.redraftRosterPlayer.findMany({ where: { rosterId: roster.redraftRosterId, droppedAt: null }, select: { playerId: true, playerName: true, position: true } }).catch(() => [])
        : []
      const byId = new Map(rows.map((r) => [r.playerId, r]))
      dropOptions = ids.map((id) => ({ playerId: id, name: byId.get(id)?.playerName ?? id, position: byId.get(id)?.position ?? null })).sort((a, b) => a.name.localeCompare(b.name))
    }
    me = {
      rosterId: myRosterId,
      canBid: alive && s.status === 'live',
      reason: !alive ? 'Only teams still alive can bid.' : s.status === 'scheduled' ? 'Bidding opens when the auction starts.' : s.status === 'done' ? 'The auction is over.' : null,
      faabRemaining: Math.max(0, Math.floor(roster?.faabRemaining ?? 0)),
      rosterFull: full,
      dropOptions,
    }
  }

  return {
    serverNow: now.toISOString(),
    status: s.status,
    week: s.week,
    startsAt: s.startsAt,
    finishedAt: s.finishedAt,
    minutesPerPlayer: s.minutesPerPlayer,
    cancelledReason: s.cancelledReason,
    current: lot
      ? {
          playerId: lot.playerId,
          playerName: lot.playerName,
          position: lot.position,
          team: lot.team,
          endsAt: lot.endsAt,
          highBid: high ? { amount: high.amount, name: nameOf(high.rosterId), isMe: high.rosterId === myRosterId } : null,
          minNextBid: minimumNextBid(lot, openingMin),
          bidCount: lot.bids.length,
          recentBids: lot.bids.slice(-8).reverse().map((b) => ({ name: nameOf(b.rosterId), amount: b.amount, at: b.at, isMe: b.rosterId === myRosterId })),
        }
      : null,
    upcoming: s.lots.filter((l) => l.status === 'upcoming').map((l) => ({ playerId: l.playerId, playerName: l.playerName, position: l.position, team: l.team })),
    results: s.lots
      .filter((l) => l.status === 'sold' || l.status === 'unsold')
      .map((l) => ({
        playerId: l.playerId,
        playerName: l.playerName,
        position: l.position,
        team: l.team,
        sold: l.status === 'sold',
        winner: l.winner ? { name: nameOf(l.winner.rosterId), amount: l.winner.amount, isMe: l.winner.rosterId === myRosterId } : null,
        note: l.note,
      })),
    me,
  }
}

export type ChopAuctionCard = {
  status: ChopAuctionState['status']
  week: number
  href: string
  startsAt: string
  currentPlayer: string | null
  endsAt: string | null
  lots: number
  sold: number
}

/** The Chop page's card: a running auction, or one that ended in the last day. Null otherwise. Never throws. */
export async function loadChopAuctionCard(leagueId: string, settings: unknown, now: Date = new Date()): Promise<ChopAuctionCard | null> {
  if (!readChopAuctionRule(settings).enabled) return null
  try {
    const row = await loadLatestChopAuction(leagueId)
    if (!row || !row.state.lots.length) return null
    const s = row.state
    if (s.status === 'done' && (!s.finishedAt || now.getTime() - Date.parse(s.finishedAt) > 24 * 3_600_000)) return null
    const lot = s.current != null ? s.lots[s.current] : null
    return {
      status: s.status,
      week: s.week,
      href: chopAuctionHref(leagueId),
      startsAt: s.startsAt,
      currentPlayer: lot?.playerName ?? null,
      endsAt: lot?.endsAt ?? null,
      lots: s.lots.length,
      sold: s.lots.filter((l) => l.status === 'sold').length,
    }
  } catch {
    return null
  }
}

// ─── ANNOUNCE ──────────────────────────────────────────────────────────────────────────────────────────────────

async function survivorUserIds(leagueId: string): Promise<string[]> {
  const [rosters, chopped] = await Promise.all([
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } }),
    prisma.guillotineRosterState.findMany({ where: { leagueId, choppedAt: { not: null } }, select: { rosterId: true } }),
  ])
  const out = new Set(chopped.map((c) => c.rosterId))
  return rosters
    .filter((r) => !out.has(r.id) && r.platformUserId && !isOrphanPlatformUserId(r.platformUserId) && !r.platformUserId.startsWith('open-slot-'))
    .map((r) => r.platformUserId!)
}

async function announceOpen(args: { leagueId: string; leagueName: string | null; ownerUserId: string; state: ChopAuctionState; now: Date }): Promise<void> {
  const { leagueId, state } = args
  try {
    const href = chopAuctionHref(leagueId)
    const n = state.lots.length
    const delayMin = Math.round((Date.parse(state.startsAt) - args.now.getTime()) / 60_000)
    const when = delayMin <= 0 ? 'now' : `in ${delayMin} minutes`
    const top = state.lots.slice(0, 3).map((l) => l.playerName).join(', ')
    const key = `guillotine-chop-auction:${leagueId}:${state.guillotineSeasonId}:w${state.week}`
    const { createLeagueChatMessage } = await import('@/lib/league-chat/LeagueChatMessageService')
    await createLeagueChatMessage(
      leagueId,
      args.ownerUserId,
      `🔨 Chop-night auction! The ${n} player${n === 1 ? '' : 's'} released in the week ${state.week} chop go up for live FAAB bids ${when}, one at a time, ${state.minutesPerPlayer} min each. First up: ${top}.`,
      { idempotencyKey: `${key}:open`, type: 'host_announcement', metadata: { senderIsHost: true, guillotineChopAuction: true, week: state.week } },
    )
    const platformIds = await survivorUserIds(leagueId)
    const { resolveRecipients } = await import('@/lib/notifications/resolveAppUserIds')
    const { userIds } = await resolveRecipients(platformIds)
    if (userIds.length) {
      const { dispatchNotification } = await import('@/lib/notifications/NotificationDispatcher')
      await dispatchNotification({
        userIds,
        category: 'matchup_results',
        type: 'guillotine_chop_auction',
        title: `Chop-night auction ${when === 'now' ? 'is open' : `starts ${when}`} in ${args.leagueName?.trim() || 'your league'}`,
        body: `Bid FAAB live on the chopped team's ${n} player${n === 1 ? '' : 's'}. Highest bid wins each one.`,
        actionHref: href,
        actionLabel: 'Open the auction room',
        leagueId,
        meta: { week: state.week },
        severity: 'high',
        dedupePrefix: key,
      })
    }
  } catch (error) {
    console.warn('[guillotine] chop auction announcement failed; the auction stands', { leagueId, error: error instanceof Error ? error.message : String(error) })
  }
}

async function announceEnd(leagueId: string, state: ChopAuctionState): Promise<void> {
  try {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true } })
    if (!league) return
    const winners = [...new Set(state.lots.flatMap((l) => (l.winner ? [l.winner.rosterId] : [])))]
    const names = winners.length ? await resolveRosterDisplayNames(leagueId, winners).catch(() => new Map<string, string>()) : new Map<string, string>()
    const { createLeagueChatMessage } = await import('@/lib/league-chat/LeagueChatMessageService')
    await createLeagueChatMessage(leagueId, league.userId, auctionSummaryLine(state, (id) => names.get(id) ?? 'a team'), {
      idempotencyKey: `guillotine-chop-auction:${leagueId}:${state.guillotineSeasonId}:w${state.week}:end`,
      type: 'host_announcement',
      metadata: { senderIsHost: true, guillotineChopAuction: true, week: state.week },
    })
  } catch (error) {
    console.warn('[guillotine] chop auction summary not posted', { leagueId, error: error instanceof Error ? error.message : String(error) })
  }
}
