/**
 * Reversing an executed generic (`AfLeagueTrade`) trade from its execution snapshot.
 *
 * 🛑 `TradeReversal` HAD NO WRITER AND NO PREFLIGHT — the model existed, the FK to
 * `TradeExecutionSnapshot` existed, `onDelete: Restrict` protected a snapshot no reversal could
 * ever reference, and not one line of code created a row. Writing the snapshots (#748, #751) was
 * the prerequisite; this is the part that makes them pay for themselves.
 *
 * ⚠ THIS IS THE MOST DESTRUCTIVE OPERATION IN THE TRADE STACK. It overwrites two rosters with
 * recorded state. Everything here is built so that it refuses far more readily than it acts:
 *
 *   - it restores ONLY from a snapshot this codebase wrote, never from reconstructed state
 *   - it refuses unless the rosters still look exactly as the trade LEFT them
 *   - the readiness verdict is recomputed INSIDE the transaction, not trusted from the preflight
 *   - it is idempotent by unique key, so a double-click cannot reverse twice
 *
 * ⚠ GENERIC PATH ONLY. Native redraft trades (`RedraftTradeProposal`) also write snapshots now, but
 * their state is ROWS — `RedraftRosterPlayer`, with `droppedAt` deciding membership and an IDP cap
 * ledger alongside. Restoring rows is a different and harder problem than overwriting a JSON blob,
 * and pretending one function does both is how a reversal half-applies. That path is untouched and
 * `reverseGenericTrade` refuses anything whose snapshot is not `af_league_generic`.
 */

import { clearPickTermsForTrade } from '@/lib/league-trade-engine/pickTermsService'
import type { Prisma } from '@prisma/client'

import { prisma } from '@/lib/prisma'
import { EVENT, getPlatformEvents } from '@/lib/events'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import type { GenericRosterStateSnapshot } from '@/lib/league-trade-engine/tradeExecutionSnapshot'
import { getSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { contractStateFingerprint, readTradeContracts, settleTradeContracts, SalaryCapSettlementRefused,
  type TradeContractState } from '@/lib/salary-cap/TradeContractSettlement'
import {
  loadNativeFuturePicks,
  parseInventoryPickId,
  transferNativeFuturePick,
} from '@/lib/league-trade-engine/nativeFuturePicks'
import { applyRedraftRosterMoves } from '@/lib/league-runtime/redraftRosterMoveSync'
import {
  loadRedraftPickBook,
  parseRedraftPickId,
  transferRedraftDraftPick,
} from '@/lib/league-trade-engine/redraftDraftPicks'
import { copyGenericFaabToRedraft } from '@/lib/league/faabMirror'
import { collegeTradeMoves, moveCollegeRights } from '@/lib/devy/tradeRights'
import { ensureSeasonRosterLinksBeforeMove } from '@/lib/league-runtime/reconcileRosterRedraftLinks'

export type ReversalBlocker =
  | 'TRADE_NOT_FOUND'
  | 'TRADE_NOT_PROCESSED'
  | 'NO_EXECUTION_SNAPSHOT'
  | 'SNAPSHOT_NOT_GENERIC'
  | 'ALREADY_REVERSED'
  | 'ROSTER_MISSING'
  | 'ROSTER_CHANGED_SINCE_EXECUTION'
  | 'PICK_CHANGED_SINCE_EXECUTION'
  | 'CONTRACT_SNAPSHOT_MISSING'
  | 'CONTRACT_CHANGED_SINCE_EXECUTION'
  | 'CONTRACT_RESTORATION_ILLEGAL'

type TradeItemRef = { itemReference: string | null; fromRosterId: string; toRosterId: string }

/**
 * The trade's native dynasty future picks. They live in `future_draft_picks`, not in the roster
 * JSON the snapshot restores — so without moving them back, a reversal returns the players and
 * leaves the pick with the team that received it.
 */
function nativePickItems(items: TradeItemRef[] | null | undefined): Array<TradeItemRef & { itemReference: string }> {
  return (items ?? []).filter(
    (i): i is TradeItemRef & { itemReference: string } => parseInventoryPickId(String(i.itemReference ?? '')) != null,
  )
}

/** The trade's redraft current-draft picks; they live in `DraftSession.tradedPicks`, not roster JSON. */
function redraftPickItems(items: TradeItemRef[] | null | undefined): Array<TradeItemRef & { itemReference: string }> {
  return (items ?? []).filter(
    (i): i is TradeItemRef & { itemReference: string } => parseRedraftPickId(String(i.itemReference ?? '')) != null,
  )
}

export type ReversalReadiness = {
  ok: boolean
  blockers: ReversalBlocker[]
  /** Per-roster comparison, kept in the row so a refusal can be explained after the fact. */
  drift: { rosterId: string; expected: string; actual: string }[]
}

/**
 * A roster reduced to the two things a reversal actually depends on: WHO is on it and how much
 * FAAB it holds.
 *
 * ⚠ DELIBERATELY NOT A WHOLE-BLOB COMPARISON. `playerData` carries lineup slots, timestamps and
 * provider scratch that legitimately change without anyone trading — comparing it byte for byte
 * would refuse almost every real reversal, and a guard that always refuses gets switched off. The
 * sorted player-id set plus FAAB is what a trade moves, so it is what has to be unchanged.
 */
function rosterFingerprint(playerData: unknown, faabRemaining: number | null): string {
  const ids = [...getRosterPlayerIds(playerData)].sort()
  return JSON.stringify({ ids, faab: faabRemaining ?? 0 })
}

function snapshotFingerprint(state: GenericRosterStateSnapshot): string {
  return rosterFingerprint(state.playerData, state.faabRemaining)
}

type SnapshotRosters = { rosters: GenericRosterStateSnapshot[] }

function readRosters(value: unknown): GenericRosterStateSnapshot[] {
  const v = value as SnapshotRosters | null
  return Array.isArray(v?.rosters) ? v.rosters : []
}

/**
 * Can this trade be reversed right now, and if not, exactly why.
 *
 * Runs on a transaction client when given one so the settlement path can re-check under the same
 * lock it writes with; falls back to `prisma` for a read-only preflight.
 */
export async function evaluateGenericTradeReversalReadiness(
  db: Prisma.TransactionClient | typeof prisma,
  tradeId: string,
): Promise<ReversalReadiness> {
  const blockers: ReversalBlocker[] = []
  const drift: ReversalReadiness['drift'] = []

  const trade = await db.afLeagueTrade.findUnique({
    where: { id: tradeId },
    select: {
      id: true,
      leagueId: true,
      status: true,
      proposerRosterId: true,
      receiverRosterId: true,
      items: { select: { itemReference: true, fromRosterId: true, toRosterId: true } },
    },
  })
  if (!trade) return { ok: false, blockers: ['TRADE_NOT_FOUND'], drift }
  if (trade.status !== 'processed') blockers.push('TRADE_NOT_PROCESSED')

  // Each native pick must still sit with the team that received it, and its draft must not exist
  // yet — otherwise moving it back would undo a later trade, or change a draft already built.
  const picks = nativePickItems(trade.items)
  if (picks.length > 0) {
    const inventory = await loadNativeFuturePicks(trade.leagueId, db)
    for (const p of picks) {
      if (inventory?.ownerByPickId.get(p.itemReference) !== p.toRosterId) blockers.push('PICK_CHANGED_SINCE_EXECUTION')
    }
  }
  // A redraft pick moves back only while it is unmade and still held by the team that received it.
  const draftPicks = redraftPickItems(trade.items)
  if (draftPicks.length > 0) {
    const book = await loadRedraftPickBook(trade.leagueId, db).catch(() => null)
    for (const p of draftPicks) {
      if (book?.ownerByPickId.get(p.itemReference) !== p.toRosterId) blockers.push('PICK_CHANGED_SINCE_EXECUTION')
    }
  }

  const snapshot = await db.tradeExecutionSnapshot.findUnique({
    where: { tradeId },
    select: { id: true, tradeSource: true, afterState: true },
  })
  if (!snapshot) {
    // The common case for anything executed before the snapshot writers landed. There is no
    // reconstruction path and there should not be one: a guessed "before" is not evidence.
    blockers.push('NO_EXECUTION_SNAPSHOT')
    return { ok: false, blockers, drift }
  }
  if (snapshot.tradeSource !== 'af_league_generic') blockers.push('SNAPSHOT_NOT_GENERIC')

  const existing = await db.tradeReversal.findUnique({ where: { tradeId }, select: { id: true } })
  if (existing) blockers.push('ALREADY_REVERSED')

  // Has anything touched these rosters since the trade left them? A later trade, a waiver claim or
  // a commissioner edit all make the recorded "before" the wrong thing to write back — restoring it
  // would silently undo whatever came after.
  const after = readRosters(snapshot.afterState)
  const savedContracts = (snapshot.afterState as { salaryContracts?: TradeContractState[] } | null)?.salaryContracts
  const config = await getSalaryCapConfig(trade.leagueId, db)
  if (config || savedContracts !== undefined) {
    if (!config?.configId || !Array.isArray(savedContracts)) {
      blockers.push('CONTRACT_SNAPSHOT_MISSING')
    } else {
      const current = await readTradeContracts(db, trade.leagueId, config.configId, after.map(r => r.rosterId))
      if (contractStateFingerprint(current) !== contractStateFingerprint(savedContracts)) {
        blockers.push('CONTRACT_CHANGED_SINCE_EXECUTION')
      }
    }
  }
  for (const expected of after) {
    const current = await db.roster.findUnique({
      where: { id: expected.rosterId },
      select: { playerData: true, faabRemaining: true },
    })
    if (!current) {
      blockers.push('ROSTER_MISSING')
      continue
    }
    const actualFp = rosterFingerprint(current.playerData, current.faabRemaining)
    const expectedFp = snapshotFingerprint(expected)
    if (actualFp !== expectedFp) {
      blockers.push('ROSTER_CHANGED_SINCE_EXECUTION')
      drift.push({ rosterId: expected.rosterId, expected: expectedFp, actual: actualFp })
    }
  }

  return { ok: blockers.length === 0, blockers: [...new Set(blockers)], drift }
}

export type ReverseGenericTradeInput = {
  tradeId: string
  actorUserId: string
  actorRole: string
  reason: string
}

export type ReverseGenericTradeResult =
  | { ok: true; reversalId: string; eventId: string; rostersRestored: number; noticeKey: string }
  | { ok: false; readiness: ReversalReadiness }

export async function reverseGenericTrade(
  input: ReverseGenericTradeInput,
): Promise<ReverseGenericTradeResult> {
  // Cheap refusal before opening a transaction. The verdict is NOT trusted — it is recomputed
  // below inside the transaction, because everything it checked can change in between.
  const preflight = await evaluateGenericTradeReversalReadiness(prisma, input.tradeId)
  if (!preflight.ok) return { ok: false, readiness: preflight }

  // Outside the transaction (it writes the Roster rows the reversal locks): an unlinked team would skip
  // the season-roster half of the reversal below.
  const reversalLeague = await prisma.afLeagueTrade.findUnique({ where: { id: input.tradeId }, select: { leagueId: true } })
  if (reversalLeague?.leagueId) await ensureSeasonRosterLinksBeforeMove(reversalLeague.leagueId)

  try {
    return await prisma.$transaction(async (tx) => {
      // ⚠ RE-EVALUATED UNDER THE TRANSACTION. The preflight above is a courtesy to the caller; this
      // is the one that decides. A reversal authorised by a stale read is exactly the clobber this
      // whole module exists to prevent.
      const readiness = await evaluateGenericTradeReversalReadiness(tx, input.tradeId)
      if (!readiness.ok) throw new ReversalRefused(readiness)

      const trade = await tx.afLeagueTrade.findUniqueOrThrow({
        where: { id: input.tradeId },
        select: {
          id: true,
          leagueId: true,
          status: true,
          league: { select: { sport: true } },
          items: { select: { itemReference: true, fromRosterId: true, toRosterId: true } },
        },
      })
      const snapshot = await tx.tradeExecutionSnapshot.findUniqueOrThrow({
        where: { tradeId: input.tradeId },
        select: { id: true, beforeState: true, afterState: true },
      })

      const before = readRosters(snapshot.beforeState)
      const beforeContracts = (snapshot.beforeState as { salaryContracts?: TradeContractState[] } | null)?.salaryContracts
      const afterContracts = (snapshot.afterState as { salaryContracts?: TradeContractState[] } | null)?.salaryContracts
      if (Array.isArray(afterContracts)) {
        if (!Array.isArray(beforeContracts) || beforeContracts.length !== afterContracts.length) {
          throw new ReversalRefused({ ok: false, blockers: ['CONTRACT_SNAPSHOT_MISSING'], drift: [] })
        }
        const moves = beforeContracts.flatMap(c => {
          const current = afterContracts.find(a => a.id === c.id)
          if (!current) throw new ReversalRefused({ ok: false, blockers: ['CONTRACT_SNAPSHOT_MISSING'], drift: [] })
          return current.rosterId === c.rosterId ? []
            : [{ playerId: c.playerId, fromRosterId: current.rosterId, toRosterId: c.rosterId }]
        })
        // Recompute under today's league rules. Invalid restoration rolls back contracts and ledgers.
        try {
          await settleTradeContracts(tx, trade.leagueId, before.map(r => r.rosterId), moves)
        } catch (error) {
          if (error instanceof SalaryCapSettlementRefused) {
            throw new ReversalRefused({ ok: false, blockers: ['CONTRACT_RESTORATION_ILLEGAL'], drift: [] })
          }
          throw error
        }
      }
      const after = readRosters(snapshot.afterState)
      const afterIds = new Map(after.map((r) => [r.rosterId, new Set(getRosterPlayerIds(r.playerData))]))
      const movesBack = before.flatMap((b) => getRosterPlayerIds(b.playerData)
        .filter((pid) => !afterIds.get(b.rosterId)?.has(pid))
        .map((pid) => ({
          playerId: pid,
          fromRosterId: after.find((r) => afterIds.get(r.rosterId)?.has(pid))?.rosterId ?? null,
          toRosterId: b.rosterId,
        })))
      // The snapshot holds rosters only, so the right to promote a college player is moved back here.
      await moveCollegeRights(tx, {
        leagueId: trade.leagueId,
        moves: collegeTradeMoves(movesBack, {
          sport: trade.league?.sport,
          holdingData: (move) => before.find((b) => b.rosterId === move.toRosterId)?.playerData,
        }),
        reason: 'trade_reversed',
        tradeId: trade.id,
      })
      for (const state of before) {
        await tx.roster.update({
          where: { id: state.rosterId },
          data: {
            playerData: state.playerData as Prisma.InputJsonValue,
            faabRemaining: state.faabRemaining,
          },
        })
      }
      await copyGenericFaabToRedraft(tx, before.map((state) => state.rosterId))
      // Native scoring reads `RedraftRosterPlayer`; move the players' rows back with their JSON.
      await applyRedraftRosterMoves(tx, {
        leagueId: trade.leagueId,
        acquisitionType: 'trade',
        moves: movesBack,
        playerDataByRoster: new Map(before.map((b) => [b.rosterId, b.playerData])),
      })
      // The snapshot restores roster JSON only; a native future pick is moved back here, under
      // the readiness check just re-run in this transaction.
      for (const p of nativePickItems(trade.items)) {
        await transferNativeFuturePick(tx, {
          leagueId: trade.leagueId,
          ref: p.itemReference,
          fromRosterId: p.toRosterId,
          toRosterId: p.fromRosterId,
          tradeId: trade.id,
        })
      }
      // The pick terms this trade gave (./pickTerms.ts) go back with the picks.
      if (nativePickItems(trade.items).length) await clearPickTermsForTrade(tx, { leagueId: trade.leagueId, tradeId: trade.id })
      for (const p of redraftPickItems(trade.items)) {
        await transferRedraftDraftPick(tx, {
          leagueId: trade.leagueId,
          ref: p.itemReference,
          fromRosterId: p.toRosterId,
          toRosterId: p.fromRosterId,
          tradeId: trade.id,
        })
      }

      // Claim conditionally, same shape as the settlement path: two reversals racing must not both
      // write, and `status` is what decides.
      const claimed = await tx.afLeagueTrade.updateMany({
        where: { id: trade.id, status: 'processed' },
        data: { status: 'reversed' },
      })
      if (claimed.count === 0) {
        throw new ReversalRefused({ ok: false, blockers: ['ALREADY_REVERSED'], drift: [] })
      }

      const event = await getPlatformEvents().emitInTx(tx, EVENT.TRADE_CANCELED, {
        leagueId: trade.leagueId,
        leagueConcept: null,
        actor: { type: 'user' as const, id: input.actorUserId ?? null },
        source: 'lib:league-trade-engine',
        subjects: [{ kind: 'trade', id: trade.id }],
        idempotencyKey: `af-trade.reversed:${trade.id}`,
        // `{ tradeId }` only — the TRADE_CANCELED payload schema in the event catalog admits nothing
        // else. The reason is not lost: it is a NOT NULL column on the TradeReversal row below.
        payload: { tradeId: trade.id },
      })

      // Computed once: the row stores it and the caller dispatches the league notice with it.
      const noticeKey = `af_trade:${trade.id}:reversed`
      const reversal = await tx.tradeReversal.create({
        data: {
          tradeId: trade.id,
          snapshotId: snapshot.id,
          leagueId: trade.leagueId,
          // `TradeReversal.seasonId` is a nullable FK to `RedraftSeason`, which this path has
          // nothing to do with — the same reason the generic snapshot leaves it null.
          seasonId: null,
          actorId: input.actorUserId,
          actorRole: input.actorRole,
          reason: input.reason,
          idempotencyKey: `af-league-trade-reversal:${trade.id}`,
          readiness: readiness as unknown as Prisma.InputJsonValue,
          restoredState: { rosters: before,
            ...(beforeContracts && { salaryContracts: beforeContracts }) } as unknown as Prisma.InputJsonValue,
          eventId: event.eventId,
          noticeKey,
          reversedAt: new Date(),
        },
        select: { id: true },
      })

      return {
        ok: true as const,
        reversalId: reversal.id,
        eventId: event.eventId,
        rostersRestored: before.length,
        noticeKey,
      }
    }, { isolationLevel: 'Serializable', timeout: 20_000 })
  } catch (e) {
    if (e instanceof ReversalRefused) return { ok: false, readiness: e.readiness }
    throw e
  }
}

/** Carries a readiness verdict out of the transaction as a refusal rather than a crash. */
class ReversalRefused extends Error {
  readonly readiness: ReversalReadiness
  constructor(readiness: ReversalReadiness) {
    super(`Trade reversal refused: ${readiness.blockers.join(', ')}`)
    this.name = 'ReversalRefused'
    this.readiness = readiness
  }
}
