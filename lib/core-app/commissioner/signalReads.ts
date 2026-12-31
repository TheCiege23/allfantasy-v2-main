import 'server-only'

import { prisma } from '@/lib/prisma'
import { EntitlementResolver } from '@/lib/subscription/EntitlementResolver'
import { resolveLeagueStage } from '@/lib/league-stage/leagueStage'
import { countWideGapAudits } from '@/lib/integrity/tradeValueAudit'
import { NO_REVIEW_SIGNALS, OVERDUE_CLAIM_DAYS, WIDE_GAP_PCT, WIDE_GAP_TRADE_DAYS, type LeagueReviewSignals } from './signals'

const BEFORE_DRAFT = new Set(['setup', 'pre_draft', 'predraft'])

/**
 * The reads behind `LeagueReviewSignals`, batched across leagues — one grouped
 * count per signal whether the caller asks about one league or sixty.
 *
 * Trades, waivers and draft dates live in tables only leagues AllFantasy runs
 * write, so those three are read for native leagues only; an imported league's
 * zero there is "not ours to count", not "none". Every read settles on its own and
 * reports `partial` rather than throwing.
 */

export type SignalLeague = {
  id: string
  native: boolean
  status: string | null
  lifecycleState?: string | null
}

type CountRow = { leagueId: string; _count: { _all: number } }

function toMap(rows: CountRow[]): Map<string, number> {
  return new Map(rows.map((r) => [r.leagueId, r._count._all]))
}

export async function readReviewSignals(
  leagues: SignalLeague[],
  now: Date,
  viewerUserId?: string,
): Promise<{ byLeague: Map<string, LeagueReviewSignals>; partial: boolean }> {
  const byLeague = new Map<string, LeagueReviewSignals>()
  if (leagues.length === 0) return { byLeague, partial: false }

  let partial = false
  const settle = <T>(p: Promise<T>, fallback: T): Promise<T> =>
    p.catch((err: unknown) => {
      partial = true
      console.warn('[commissioner/signals] read failed', err instanceof Error ? err.message : err)
      return fallback
    })

  const ids = leagues.map((l) => l.id)
  const nativeIds = leagues.filter((l) => l.native).map((l) => l.id)
  // Before the draft only: a league already drafting has a date whether or not one was saved.
  const preDraftIds = leagues
    .filter((l) => l.native && BEFORE_DRAFT.has(resolveLeagueStage(l) ?? ''))
    .map((l) => l.id)
  const overdueBefore = new Date(now.getTime() - OVERDUE_CLAIM_DAYS * 24 * 60 * 60 * 1000)

  /*
   * Each query is built inside its own arrow, never as an argument to a typed helper: a
   * contextual return type there is fed into `groupBy`'s generic inference and breaks it.
   */
  const readAlerts = () =>
    prisma.aiCommissionerAlert
      .groupBy({ by: ['leagueId'], where: { leagueId: { in: ids }, status: 'open' }, _count: { _all: true } })
      .then(toMap)
  // Accepted by the receiver, not yet settled, and waiting on a commissioner — see signals.ts.
  const readTrades = () =>
    prisma.redraftTradeProposal
      .groupBy({
        by: ['leagueId'],
        where: { leagueId: { in: nativeIds }, status: 'pending', acceptedAt: { not: null }, vetoMode: 'commissioner' },
        _count: { _all: true },
      })
      .then(toMap)
  /*
   * The trade flow and the waiver wire a league uses today write `AfLeagueTrade` and `WaiverClaim`; the redraft
   * tables above and below stay for the older routes. Each trade or claim lives in exactly one of the two, so the
   * counts add up. (Until 2026-12-30 only the redraft tables were read, and both cards could only say zero.)
   */
  const readLeagueTrades = () =>
    prisma.afLeagueTrade
      .groupBy({
        by: ['leagueId'],
        where: { leagueId: { in: nativeIds }, status: 'awaiting_commissioner' },
        _count: { _all: true },
      })
      .then(toMap)
  const readWireClaims = () =>
    prisma.waiverClaim
      .groupBy({
        by: ['leagueId'],
        where: { leagueId: { in: nativeIds }, status: 'pending', createdAt: { lt: overdueBefore } },
        _count: { _all: true },
      })
      .then(toMap)
  const readClaims = () =>
    prisma.redraftWaiverClaim
      .groupBy({
        by: ['leagueId'],
        where: { leagueId: { in: nativeIds }, status: 'pending', submittedAt: { lt: overdueBefore } },
        _count: { _all: true },
      })
      .then(toMap)
  const readDrafts = () =>
    prisma.leagueSettings.findMany({
      where: { leagueId: { in: preDraftIds } },
      select: { leagueId: true, draftDateUtc: true },
    })

  // Every league, not only native ones: the trade audit also prices trades in leagues imported from Sleeper.
  const readGaps = () => countWideGapAudits(ids, new Date(now.getTime() - WIDE_GAP_TRADE_DAYS * 24 * 60 * 60 * 1000), WIDE_GAP_PCT)

  const readTradeFlags = async () => {
    if (!viewerUserId || !(await new EntitlementResolver().resolveForUser(viewerUserId, 'commissioner_integrity_monitoring')).hasAccess) return []
    return prisma.integrityFlag.findMany({
      where: { leagueId: { in: ids }, flagType: 'collusion', status: 'open' },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      select: { leagueId: true, id: true, severity: true, summary: true, affectedTeamNames: true, evidenceJson: true, createdAt: true },
    })
  }

  const none = new Map<string, number>()
  const [alertMap, tradeMap, claimMap, drafts, gapMap, tradeFlags, leagueTradeMap, wireClaimMap] = await Promise.all([
    settle(readAlerts(), none),
    nativeIds.length === 0 ? none : settle(readTrades(), none),
    nativeIds.length === 0 ? none : settle(readClaims(), none),
    preDraftIds.length === 0 ? null : settle<Awaited<ReturnType<typeof readDrafts>> | null>(readDrafts(), null),
    settle(readGaps(), none),
    settle(readTradeFlags(), []),
    nativeIds.length === 0 ? none : settle(readLeagueTrades(), none),
    nativeIds.length === 0 ? none : settle(readWireClaims(), none),
  ])
  const flagsByLeague = new Map<string, NonNullable<LeagueReviewSignals['tradeFlags']>>()
  for (const flag of tradeFlags) {
    const list = flagsByLeague.get(flag.leagueId) ?? []
    list.push(toReviewFlag(flag))
    flagsByLeague.set(flag.leagueId, list)
  }

  // A failed settings read says nothing about draft dates, so no league is flagged from it.
  const dated = drafts ? new Set(drafts.filter((d) => d.draftDateUtc).map((d) => d.leagueId)) : null
  const preDraft = new Set(preDraftIds)

  for (const l of leagues) {
    byLeague.set(l.id, {
      ...NO_REVIEW_SIGNALS,
      tradeFlags: flagsByLeague.get(l.id) ?? [],
      integrityAlerts: alertMap.get(l.id) ?? 0,
      tradesAwaitingReview: (tradeMap.get(l.id) ?? 0) + (leagueTradeMap.get(l.id) ?? 0),
      overdueWaiverClaims: (claimMap.get(l.id) ?? 0) + (wireClaimMap.get(l.id) ?? 0),
      draftDateMissing: dated != null && preDraft.has(l.id) && !dated.has(l.id),
      wideGapTrades: gapMap.get(l.id) ?? 0,
    })
  }
  return { byLeague, partial }
}

function toReviewFlag(flag: { id: string; severity: string; summary: string | null; affectedTeamNames: string[]; evidenceJson: unknown; createdAt: Date }) {
  const { evidenceJson, createdAt, ...base } = flag
  const names = Array.isArray(base.affectedTeamNames) ? base.affectedTeamNames : []
  if (names.length !== 2 || !(createdAt instanceof Date) || !Number.isFinite(createdAt.getTime()) || !evidenceJson || typeof evidenceJson !== 'object') return base
  const evidence = evidenceJson as { team1TotalValue?: number; team2TotalValue?: number; valuation?: { status?: string } }
  const { team1TotalValue: first, team2TotalValue: second } = evidence
  if (evidence.valuation?.status !== 'priced' || typeof first !== 'number' || typeof second !== 'number' ||
    !Number.isFinite(first) || !Number.isFinite(second) || first < 0 || second < 0) return base
  return { ...base, comparison: { measuredAt: createdAt.toISOString(), amounts: [
    { label: names[0] + ' received', value: second },
    { label: names[1] + ' received', value: first },
  ] } }
}
