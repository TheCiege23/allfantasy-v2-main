import type { SleeperTradeArchive } from '@/lib/dynasty-import/sleeper-historical'
import { runDynastyBackfill } from '@/lib/dynasty-import'
import { refreshHistoricalDerivedData } from '@/lib/league-import/refreshHistoricalDerivedData'
import { recordImportedGuillyChampions } from '@/lib/guillotine/recordImportedGuillyChampions'
import {
  syncSleeperHistoricalDraftFactsAfterImport,
  type SleeperHistoricalDraftSyncSummary,
} from './SleeperHistoricalDraftSyncService'
import {
  syncSleeperHistoricalSeasonStateAfterImport,
  type SleeperHistoricalSeasonStateSyncSummary,
} from './SleeperHistoricalSeasonStateSyncService'
import {
  syncSleeperHistoricalMatchupsAfterImport,
  type SleeperHistoricalMatchupSyncSummary,
} from './SleeperHistoricalMatchupSyncService'
import {
  syncSleeperHistoricalTransactionsAfterImport,
  type SleeperHistoricalTransactionSyncSummary,
} from './SleeperHistoricalTransactionSyncService'

export interface SleeperHistoricalBackfillSummary {
  /** The refresh ran successfully, but the provider cannot supply all history. */
  providerGap?: 'league' | 'history'
  historyCoverage?: import('./historyHealth').HistoryCoverage
  historyStatus?: 'partial' | 'source_unavailable'
  attempted: boolean
  skipped: boolean
  reason?: string
  drafts?: SleeperHistoricalDraftSyncSummary
  seasonState?: SleeperHistoricalSeasonStateSyncSummary
  matchups?: SleeperHistoricalMatchupSyncSummary
  transactions?: SleeperHistoricalTransactionSyncSummary
  backfill?: {
    success: boolean
    status: string
    seasonsDiscovered: number
    seasonsImported: number
    seasonsSkipped: number
    tradesPersisted: number
    failureMessage?: string
  }
  graph?: {
    refreshed: boolean
    nodeCount?: number
    edgeCount?: number
    snapshotId?: string
    error?: string
  }
  hallOfFame?: {
    refreshed: boolean
    count?: number
    error?: string
  }
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message
  }

  return 'Unknown error'
}

/**
 * Reuse the existing dynasty backfill pipeline after a Sleeper league import so
 * standings/trades history actually lands in the core models used by the app.
 * This now runs for all Sleeper imports; non-dynasty leagues use the backfill
 * force flag so prior records and trades are still captured when history exists.
 */
export async function syncSleeperHistoricalBackfillAfterImport(args: {
  leagueId: string
  isDynasty: boolean
  /** Admin/internal-only escape hatch to force a full refetch of already-imported seasons. */
  force?: boolean
}): Promise<SleeperHistoricalBackfillSummary> {
  /*
   * Drafts, season snapshots and transactions own separate warehouse tables, so making each
   * one wait for the previous service only stretches the import's critical path. Start them
   * together. Matchups deliberately wait for seasonState: both services merge fields into the
   * same LeagueDynastySeason.metadata row, and overlapping those read/merge/write cycles can
   * lose one service's metadata.
   */
  const draftsPromise = syncSleeperHistoricalDraftFactsAfterImport({
    verify: true,
    maxPreviousSeasons: 32,
    leagueId: args.leagueId,
    force: args.force,
  })
  const seasonStatePromise = syncSleeperHistoricalSeasonStateAfterImport({
    maxPreviousSeasons: 32,
    leagueId: args.leagueId,
    force: args.force,
  })
  /*
   * The fourth sibling, added 2026-09-01. Draft, season state and matchups were built and this
   * one never was — so the import fetched 18 weeks of `/transactions/{week}` per league and threw
   * the result away. Waivers and free agents reached NO table at all; trades reached
   * `TransactionFact` only via the psych-profile rotation, which laps 543 leagues in ~45 days.
   *
   * Carries `force` like the draft and season-state siblings so the completion gate can be
   * overridden deliberately rather than by accident.
   */
  const archive: SleeperTradeArchive = new Map()
  const transactionsPromise = syncSleeperHistoricalTransactionsAfterImport({
    maxPreviousSeasons: 32,
    archive,
    leagueId: args.leagueId,
    force: args.force,
  })

  const seasonState = await seasonStatePromise
  const matchupsPromise = syncSleeperHistoricalMatchupsAfterImport({
    maxPreviousSeasons: 32,
    archiveWeekly: true,
    loadMoves: async id => {
      await transactionsPromise
      const feed = archive.get(id)?.evidence
      if (feed) return feed
      // A settled trade receipt may have skipped the transaction fetch.
      const { fetchSleeperTransactionWeeks } = await import('./SleeperHistoricalTransactionSyncService')
      const { getLeagueTransactions } = await import('@/lib/sleeper-client')
      const weeks = await fetchSleeperTransactionWeeks({
        externalLeagueId: id, firstWeek: 1,
        fetchWeek: (key, week) => getLeagueTransactions(key, week, { strict: true, requireWeek: true }),
      }).catch(() => [])
      return weeks.length === 18 ? weeks.flatMap(w => w.transactions) : null
    },
    force: args.force,
    leagueId: args.leagueId,
  })
  const [drafts, matchups, transactions] = await Promise.all([
    draftsPromise,
    matchupsPromise,
    transactionsPromise,
  ])

  try {
    const backfill = await runDynastyBackfill({
      leagueId: args.leagueId,
      force: !args.isDynasty,
      skipExistingSeasons: !args.force,
      archive,
      canSealArchive: !transactions.error,
    })

    let historyCoverage: SleeperHistoricalBackfillSummary['historyCoverage']
    const unavailableDraftSeasons = drafts.unavailableSeasons ?? []
    const lineupGaps = matchups.sourceGapSeasons ?? []
    let providerOnly = false
    const gaps = [unavailableDraftSeasons.length ? null : drafts.error, drafts.seasonsSkippedNoRosters ? 'Missing draft rosters' : null, transactions.error, matchups.error, seasonState.error,
      matchups.seasonsSkippedNoRosters ? 'Missing historical rosters' : null,
      matchups.attempted === false ? matchups.reason : null].filter(Boolean)
    if (archive.size && archive.values().next().value?.sport === 'nfl') {
      if (drafts.seasonsConsidered !== archive.size) gaps.push('Incomplete draft season chain')
      if ((!matchups.error && (matchups.seasonsProcessed ?? 0) + (matchups.seasonsSkippedComplete ?? 0) !== archive.size) ||
          (seasonState.seasonsProcessed ?? 0) + (seasonState.seasonsSkippedAlreadyComplete ?? 0) !== archive.size) {
        gaps.push('Incomplete Sleeper season chain')
      }
      const { readHistoryProof, weekMatches, tradesMatch, saveDraftOrders } = await import('./SleeperHistoryVerification')
      if (drafts.recoveredOrders?.length && !(await saveDraftOrders(args.leagueId, drafts.recoveredOrders))) {
        gaps.push('Draft order could not be verified')
      }
      const saved = (await readHistoryProof(args.leagueId)).filter(r => archive.get(r.ext)?.season === r.season)
      // Missing coverage stays visible on the import. Suppress an operational
      // alarm only after re-reading the persisted scores, players and ledger.
      providerOnly = backfill.success && !transactions.error && !seasonState.error &&
        !matchups.seasonsSkippedNoRosters && !drafts.seasonsSkippedNoRosters &&
        (!matchups.error || lineupGaps.length > 0) &&
        gaps.length === (matchups.error ? 1 : 0) &&
        (matchups.seasonsProcessed ?? 0) + (matchups.seasonsSkippedComplete ?? 0) + lineupGaps.length === archive.size
      let weeksVerified = !matchups.error && !matchups.seasonsSkippedNoRosters &&
        (matchups.seasonsProcessed ?? 0) + (matchups.seasonsSkippedComplete ?? 0) === archive.size
      let idsVerified = !transactions.error
      let managersChecked = idsVerified
      for (const [id, source] of archive) {
        const row = saved.find(r => r.season === source.season && r.ext === id)
        if (!weekMatches(row, id) || !tradesMatch(row, id) || row?.proof?.unresolved == null ||
            (!!row.weeks?.issues?.length !== lineupGaps.includes(source.season))) providerOnly = false
        if (!weekMatches(row, id) || row?.weeks?.issues?.length) weeksVerified = false
        if (!row || row.proof?.id !== id || row.ht !== row.proof.ht) idsVerified = false
        if (!tradesMatch(row, id) || row?.proof?.unresolved == null) managersChecked = false
        if (!weekMatches(row, id) || row?.weeks?.issues?.length || !tradesMatch(row, id)) gaps.push(source.season + ': history verification incomplete')
        if (row?.proof?.unresolved) gaps.push(source.season + ': ' + row.proof.unresolved + (row.proof.unresolved === 1 ? ' trade lacks a verified manager' : ' trades lack a verified manager'))
      }
      const { publishSleeperCoverage } = await import('./SleeperWeeklyArchive')
      const totals = {
        snapshots: saved.reduce((n, r) => n + (r.players ?? 0), 0),
        trades: saved.reduce((n, r) => n + (r.trades ?? 0), 0),
      }
      const orders = saved.flatMap(row => Object.values(row.orders ?? {}).filter(o =>
        o.leagueId === row.ext && o.season === row.season && unavailableDraftSeasons.includes(row.season)))
      const emptyWeeks = saved.flatMap(r => r.weeks?.vacancies ?? [])
        .reduce((n, v) => n + v.through - v.from + 1, 0)
      const inactiveSeasons = saved.filter(r => r.weeks?.inactive && weekMatches(r, r.ext) &&
        !r.scores && !r.players && !r.trades).map(r => r.season)
      const openingManagers = saved.flatMap(r => r.opening && weekMatches(r, r.ext)
        ? [{ season: r.season, rosterId: r.opening.rosterId, matched: r.opening.matched }] : [])
      historyCoverage = {
        ...(inactiveSeasons.length ? { inactiveSeasons } : {}),
        ...(openingManagers.length ? { openingManagers } : {}),
        ...(emptyWeeks ? { emptyWeeks } : {}),
        ...(orders.length ? { draftOrders: orders.map(o => ({
          season: o.season, draftId: o.draftId, rosters: o.slots.map(x => x.rosterId),
          accounts: o.slots.filter(x => x.accountId).length,
        })) } : {}),
        verifiedLineups: weeksVerified ? totals.snapshots : null,
        verifiedTradeIds: idsVerified ? totals.trades : null,
        unresolvedTrades: managersChecked && idsVerified ? saved.reduce((n, r) => n + (r.proof?.unresolved ?? 0), 0) : null,
        eliminatedSlots: weeksVerified && saved.every(r => r.weeks?.eliminatedSlots != null)
          ? saved.reduce((n, r) => n + (r.weeks?.eliminatedSlots ?? 0), 0) : null,
        unavailableDraftSeasons,
      }
      const verified = await publishSleeperCoverage(args.leagueId, archive, backfill.success && !gaps.length && !unavailableDraftSeasons.length, {
        ...totals, weeksVerified, tradesVerified: historyCoverage.unresolvedTrades === 0,
      })
      if (!verified && backfill.success && !gaps.length && !unavailableDraftSeasons.length) {
        providerOnly = false
        gaps.push('Unverified Sleeper archive')
      }
    } else {
      // The proof above reads football weeks only. In any other sport every step reports for itself.
      providerOnly = archive.size > 0 && backfill.success && !gaps.length
    }
    const onlyDraftGap = unavailableDraftSeasons.length > 0 && !gaps.length && backfill.success
    if (unavailableDraftSeasons.length) gaps.push(drafts.error ?? 'Sleeper selections unavailable')
    const summary: SleeperHistoricalBackfillSummary = {
      ...(transactions.unavailable && !drafts.error && !matchups.error && !seasonState.error
        ? { providerGap: 'league' as const }
        : providerOnly && gaps.length ? { providerGap: 'history' as const } : {}),
      historyCoverage,
      historyStatus: transactions.unavailable || onlyDraftGap ? 'source_unavailable' :
        archive.size && (gaps.length || !backfill.success) ? 'partial' : undefined,
      attempted: true,
      skipped: false,
      drafts,
      seasonState,
      matchups,
      transactions,
      backfill: {
        success: backfill.success && !gaps.length,
        status: gaps.length ? 'partial' : backfill.status,
        seasonsDiscovered: backfill.seasonsDiscovered,
        seasonsImported: backfill.seasonsImported,
        seasonsSkipped: backfill.seasonsSkipped,
        tradesPersisted: backfill.tradesPersisted,
        failureMessage: gaps.length ? gaps.join('; ') : backfill.failureMessage,
      },
    }

    const shouldRefreshDerivedData =
      backfill.seasonsImported > 0 || backfill.seasonsSkipped > 0

    if (!shouldRefreshDerivedData) {
      summary.graph = {
        refreshed: false,
        error: 'No historical seasons were imported or detected, so graph refresh was skipped.',
      }
      summary.hallOfFame = {
        refreshed: false,
        error: 'No historical seasons were imported or detected, so hall of fame refresh was skipped.',
      }
      return summary
    }

    // A Guilly league has no bracket, so its seasons arrive without a winner. The scores just stored name one.
    await recordImportedGuillyChampions(args.leagueId).catch((error) => {
      console.warn('[sleeper-backfill] Guilly champions not recorded:', getErrorMessage(error))
    })

    /*
     * These derived rebuilds only read the now-complete history and write independent outputs.
     * Run them together so a slow graph rebuild does not hold the Hall of Fame refresh behind it.
     */
    const derived = await refreshHistoricalDerivedData({ leagueId: args.leagueId })
    summary.graph = derived.graph
    summary.hallOfFame = derived.hallOfFame

    return summary
  } catch (error) {
    return {
      ...(transactions.unavailable ? { historyStatus: "source_unavailable" as const } : {}),
      attempted: true,
      skipped: false,
      backfill: {
        success: false,
        status: 'failed',
        seasonsDiscovered: 0,
        seasonsImported: 0,
        seasonsSkipped: 0,
        tradesPersisted: 0,
        failureMessage: transactions.unavailable ? transactions.error : getErrorMessage(error),
      },
      drafts,
      seasonState,
      matchups,
      transactions,
      graph: {
        refreshed: false,
      },
      hallOfFame: {
        refreshed: false,
      },
    }
  }
}
