import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  drafts: vi.fn(),
  seasonState: vi.fn(),
  matchups: vi.fn(),
  transactions: vi.fn(),
  backfill: vi.fn(),
  graph: vi.fn(),
  hallOfFame: vi.fn(),
  guillyChampions: vi.fn(async (): Promise<{ recorded: number }> => ({ recorded: 0 })),
}))

vi.mock('@/lib/league-import/sleeper/SleeperHistoricalDraftSyncService', () => ({
  syncSleeperHistoricalDraftFactsAfterImport: mocks.drafts,
}))
vi.mock('@/lib/league-import/sleeper/SleeperHistoricalSeasonStateSyncService', () => ({
  syncSleeperHistoricalSeasonStateAfterImport: mocks.seasonState,
}))
vi.mock('@/lib/league-import/sleeper/SleeperHistoricalMatchupSyncService', () => ({
  syncSleeperHistoricalMatchupsAfterImport: mocks.matchups,
}))
vi.mock('@/lib/league-import/sleeper/SleeperHistoricalTransactionSyncService', () => ({
  syncSleeperHistoricalTransactionsAfterImport: mocks.transactions,
}))
vi.mock('@/lib/guillotine/recordImportedGuillyChampions', () => ({ recordImportedGuillyChampions: mocks.guillyChampions }))
vi.mock('@/lib/dynasty-import', () => ({ runDynastyBackfill: mocks.backfill }))
vi.mock('@/lib/league-intelligence-graph', () => ({ buildLeagueGraph: mocks.graph }))
vi.mock('@/lib/rankings-engine/hall-of-fame', () => ({ rebuildHallOfFame: mocks.hallOfFame }))

import { syncSleeperHistoricalBackfillAfterImport } from '@/lib/league-import/sleeper/SleeperHistoricalBackfillService'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Lets everything that can already run, run: a count of ticks would break with each step added to the chain. */
async function flushPromises() {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('Sleeper historical backfill orchestration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('overlaps independent syncs while protecting shared season metadata', async () => {
    const drafts = deferred<Record<string, never>>()
    const seasonState = deferred<Record<string, never>>()
    const matchups = deferred<Record<string, never>>()
    const transactions = deferred<Record<string, never>>()
    const graph = deferred<{ nodeCount: number; edgeCount: number; snapshotId: string }>()
    const hallOfFame = deferred<{ count: number }>()
    const guillyChampions = deferred<{ recorded: number }>()
    mocks.guillyChampions.mockReturnValueOnce(guillyChampions.promise)

    mocks.drafts.mockReturnValue(drafts.promise)
    mocks.seasonState.mockReturnValue(seasonState.promise)
    mocks.matchups.mockReturnValue(matchups.promise)
    mocks.transactions.mockReturnValue(transactions.promise)
    mocks.backfill.mockResolvedValue({
      success: true,
      status: 'complete',
      seasonsDiscovered: 2,
      seasonsImported: 2,
      seasonsSkipped: 0,
      tradesPersisted: 4,
    })
    mocks.graph.mockReturnValue(graph.promise)
    mocks.hallOfFame.mockReturnValue(hallOfFame.promise)

    const resultPromise = syncSleeperHistoricalBackfillAfterImport({
      leagueId: 'league-1',
      isDynasty: true,
    })

    await flushPromises()
    expect(mocks.drafts).toHaveBeenCalledOnce()
    expect(mocks.seasonState).toHaveBeenCalledOnce()
    expect(mocks.transactions).toHaveBeenCalledOnce()
    expect(mocks.matchups).not.toHaveBeenCalled()

    seasonState.resolve({})
    await flushPromises()
    expect(mocks.matchups).toHaveBeenCalledOnce()
    expect(mocks.backfill).not.toHaveBeenCalled()

    drafts.resolve({})
    transactions.resolve({})
    matchups.resolve({})
    await flushPromises()
    expect(mocks.backfill).toHaveBeenCalledOnce()
    // The Hall of Fame reads the winners, so a Guilly league's are on file before it is rebuilt.
    expect(mocks.guillyChampions).toHaveBeenCalledWith('league-1')
    expect(mocks.hallOfFame).not.toHaveBeenCalled()
    guillyChampions.resolve({ recorded: 1 })
    await flushPromises()
    expect(mocks.graph).toHaveBeenCalledOnce()
    expect(mocks.hallOfFame).toHaveBeenCalledOnce()

    graph.resolve({ nodeCount: 3, edgeCount: 2, snapshotId: 'snapshot-1' })
    hallOfFame.resolve({ count: 5 })

    await expect(resultPromise).resolves.toMatchObject({
      graph: { refreshed: true, nodeCount: 3, edgeCount: 2, snapshotId: 'snapshot-1' },
      hallOfFame: { refreshed: true, count: 5 },
    })
  })

  it('keeps one derived rebuild failure from blocking the other result', async () => {
    // Nor does a failure to name a Guilly winner.
    mocks.guillyChampions.mockRejectedValueOnce(new Error('scores unavailable'))
    mocks.drafts.mockResolvedValue({})
    mocks.seasonState.mockResolvedValue({})
    mocks.matchups.mockResolvedValue({})
    mocks.transactions.mockResolvedValue({})
    mocks.backfill.mockResolvedValue({
      success: true,
      status: 'complete',
      seasonsDiscovered: 1,
      seasonsImported: 1,
      seasonsSkipped: 0,
      tradesPersisted: 0,
    })
    mocks.graph.mockRejectedValue(new Error('graph unavailable'))
    mocks.hallOfFame.mockResolvedValue({ count: 7 })

    await expect(
      syncSleeperHistoricalBackfillAfterImport({ leagueId: 'league-1', isDynasty: true }),
    ).resolves.toMatchObject({
      graph: { refreshed: false, error: 'graph unavailable' },
      hallOfFame: { refreshed: true, count: 7 },
    })
  })
})

const proof = vi.hoisted(() => ({ read: vi.fn(), publish: vi.fn() }))
vi.mock('@/lib/league-import/sleeper/SleeperHistoryVerification', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/league-import/sleeper/SleeperHistoryVerification')>(),
  readHistoryProof: proof.read,
}))
vi.mock('@/lib/league-import/sleeper/SleeperWeeklyArchive', () => ({ publishSleeperCoverage: proof.publish }))

it.each([0, 4])('keeps verified scopes when a draft is empty and %i trades are unresolved', async unresolved => {
  mocks.drafts.mockResolvedValue({ seasonsConsidered: 1, unavailableSeasons: [2025], error: 'Sleeper selections unavailable for 2025' })
  mocks.seasonState.mockResolvedValue({ seasonsProcessed: 1 })
  mocks.matchups.mockResolvedValue({ seasonsProcessed: 1 })
  mocks.transactions.mockImplementation(async ({ archive }) => {
    archive.set('old', { season: 2025, sport: 'nfl', status: 'complete' })
    return { attempted: true }
  })
  mocks.backfill.mockResolvedValue({ success: true, seasonsImported: 0, seasonsSkipped: 0, seasonsDiscovered: 1 })
  proof.read.mockResolvedValue([{ ext: 'old', season: 2025, players: 90, trades: 10, teams: 12, standings: 12,
    hs: 's', hp: 'p', hl: 'l', ht: 't', ha: 'a', standingHash: 'st', managerHash: 'm',
    weeks: { id: 'old', hs: 's', hp: 'p', hl: 'l', eliminatedSlots: 19, issues: [] },
    proof: { id: 'old', teams: 12, standingHash: 'st', managerHash: 'm', ht: 't', ha: 'a', unresolved } }])
  const result = await syncSleeperHistoricalBackfillAfterImport({ leagueId: 'lg', isDynasty: true })
  expect(result.historyStatus).toBe(unresolved ? 'partial' : 'source_unavailable')
  expect(result.historyCoverage).toEqual({ verifiedLineups: 90, verifiedTradeIds: 10, unresolvedTrades: unresolved,
    eliminatedSlots: 19, unavailableDraftSeasons: [2025] })
  expect(result.backfill?.success).toBe(false)
})

describe('what the refresh reports as a gap and not a failure', () => {
  const setup = (sport: string, over: { drafts?: object; matchups?: object; row?: object } = {}) => {
    mocks.drafts.mockResolvedValue({ seasonsConsidered: 1, ...over.drafts })
    mocks.seasonState.mockResolvedValue({ seasonsProcessed: 1 })
    mocks.matchups.mockResolvedValue({ seasonsProcessed: 1, ...over.matchups })
    mocks.transactions.mockImplementation(async ({ archive }) => {
      archive.set('old', { season: 2025, sport, status: 'complete' })
      return { attempted: true }
    })
    mocks.backfill.mockResolvedValue({ success: true, seasonsImported: 0, seasonsSkipped: 0, seasonsDiscovered: 1 })
    proof.read.mockResolvedValue([{ ext: 'old', season: 2025, players: 90, trades: 10, teams: 12, standings: 12,
      hs: 's', hp: 'p', hl: 'l', ht: 't', ha: 'a', standingHash: 'st', managerHash: 'm',
      weeks: { id: 'old', hs: 's', hp: 'p', hl: 'l', eliminatedSlots: 0, issues: ['missing week 6'] },
      proof: { id: 'old', teams: 12, standingHash: 'st', managerHash: 'm', ht: 't', ha: 'a', unresolved: 0 }, ...over.row }])
    return syncSleeperHistoricalBackfillAfterImport({ leagueId: 'lg', isDynasty: true })
  }
  const lostWeek = { seasonsProcessed: 0, error: '2025: missing week 6', sourceGapSeasons: [2025] }

  it('a week Sleeper has no scores for, once everything it does have is proved saved', async () => {
    const result = await setup('nfl', { matchups: lostWeek })
    expect(result).toMatchObject({ providerGap: 'history', historyStatus: 'partial', backfill: { success: false } })
  })

  it('still fails when what is saved is not what Sleeper sent', async () => {
    const result = await setup('nfl', { matchups: lostWeek, row: { hs: 'other scores' } })
    expect(result.providerGap).toBeUndefined()
    expect(result.backfill?.failureMessage).toContain('2025: history verification incomplete')
  })

  const noSelections = { unavailableSeasons: [2025], error: 'Sleeper selections unavailable for 2025' }

  it('a basketball league whose finished draft has no selections', async () => {
    const result = await setup('nba', { drafts: noSelections })
    expect(result).toMatchObject({ providerGap: 'history', historyStatus: 'source_unavailable', backfill: { success: false } })
  })

  it('still fails a basketball league when another step did', async () => {
    const result = await setup('nba', { drafts: noSelections, matchups: { error: 'timeout' } })
    expect(result.providerGap).toBeUndefined()
    expect(result.backfill?.failureMessage).toContain('timeout')
  })
})
