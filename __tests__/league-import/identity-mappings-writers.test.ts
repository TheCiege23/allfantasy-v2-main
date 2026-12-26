// @vitest-environment node
/**
 * The two writers that start from a league's STORED settings: importing into an existing league, and the
 * scheduled refresh. Both used to write the id list into `settings`. The first import and the forced
 * re-import are covered in tests/imported-league-commit-service.source-tracking.test.ts, and the SQL
 * itself in identity-mappings-db.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  $executeRaw: vi.fn(),
  league: { findUnique: vi.fn(), update: vi.fn() },
  leagueWaiverSettings: { updateMany: vi.fn() },
  leagueSeason: { upsert: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: h }))
vi.mock('@/lib/league-import/ImportedLeagueCommitService', () => ({
  buildTier0LeagueColumnPatch: () => ({}),
  buildImportedLeagueSettings: () => ({ scoring_settings: { rec: 1 } }),
  republishCanonicalSettingsForRefresh: (existing: object, fresh: object) => ({ ...existing, ...fresh }),
  refreshKeepsStoredScoring: () => false,
  mergeCanonicalBundleIntoLeagueSettingsJson: (settings: object) => settings,
  persistTradedPicks: vi.fn(),
  clearReturnedTradedPicks: vi.fn(),
}))
vi.mock('@/lib/league-import/canonicalImportNormalizer', () => ({ buildCanonicalImportBundle: () => ({}) }))
vi.mock('@/lib/league-import/sleeper/SleeperLeagueCreationBootstrapService', () => ({ bootstrapLeagueFromNormalizedImport: vi.fn() }))
vi.mock('@/lib/league-import/LeagueCreationBootstrapService', () => ({ bootstrapLeagueFromImport: vi.fn() }))
vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({ getOrCreateDraftSession: vi.fn() }))
vi.mock('@/lib/import-os/collector/persistLiveTrades', () => ({ persistLiveTrades: vi.fn() }))

import { applySleeperScopeToLeague } from '@/lib/import-os/collector/applySleeperLeagueSync'
import { applyImportedLeagueToExistingLeague } from '@/lib/league-import/LeagueImportToExistingService'

const player = (id: string) => ({
  source_provider: 'sleeper', source_id: id, entity_type: 'player', stable_key: `sleeper:player:${id}`,
})
const OLD_COPY = [player('old'), player('both')]
const STORED = { publicStandings: true, dues_tracker: { enabled: true }, identity_mappings: OLD_COPY }

const normalized = {
  source: { source_provider: 'sleeper', source_league_id: '123', imported_at: '2026-12-25T00:00:00.000Z' },
  league: { name: 'League', sport: 'NFL', season: 2026, leagueSize: 2, isDynasty: false },
  rosters: [], draft_picks: [], scoring: null,
  identity_mappings: [player('both'), player('new')],
} as never

/** What the one table write was given: the league, then the ids in it. */
function savedIds(): { leagueId: unknown; ids: string[] } {
  expect(h.$executeRaw).toHaveBeenCalledTimes(1)
  const [sql, leagueId, rows] = h.$executeRaw.mock.calls[0] as [string[], string, string]
  expect(sql.join('?')).toContain('INSERT INTO "external_entity_mappings"')
  return { leagueId, ids: (JSON.parse(rows) as { sourceId: string }[]).map((row) => row.sourceId) }
}
const writtenSettings = () => h.league.update.mock.calls[0][0].data.settings as Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
  h.$executeRaw.mockResolvedValue(1)
  h.league.findUnique.mockResolvedValue({ id: 'L1', name: 'League', settings: STORED })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('importing into an existing league', () => {
  const run = () => applyImportedLeagueToExistingLeague({
    leagueId: 'L1', provider: 'sleeper', normalized, apply: { rosters: false, draftPicks: false },
  })

  it('saves the old copy and the new list to the table, and drops only that key', async () => {
    await run()
    expect(savedIds()).toEqual({ leagueId: 'L1', ids: ['old', 'both', 'new'] })
    expect(Object.keys(writtenSettings()).sort()).toEqual([
      'dues_tracker', 'imported_scoring_rules', 'league_import_last_summary', 'playoff_team_count',
      'publicStandings', 'regular_season_length', 'roster_positions', 'scoring_settings', 'source_tracking',
    ])
    expect(writtenSettings()).toMatchObject({ publicStandings: true, dues_tracker: { enabled: true } })
  })

  it('keeps the old copy when the table could not be written', async () => {
    h.$executeRaw.mockRejectedValue(new Error('down'))
    await run()
    expect(writtenSettings().identity_mappings).toEqual(OLD_COPY)
  })
})

describe('the scheduled refresh', () => {
  const run = () => applySleeperScopeToLeague({ leagueId: 'L1', scope: 'league_state', normalized })

  it('saves the fresh list to the table and leaves an old copy for the cleanup script', async () => {
    const result = await run()
    expect(savedIds()).toEqual({ leagueId: 'L1', ids: ['both', 'new'] })
    expect(writtenSettings()).toEqual({ ...STORED, scoring_settings: { rec: 1 } })
    expect(result.notes).toEqual([])
  })

  it('adds no list to a league that has none', async () => {
    h.league.findUnique.mockResolvedValue({ name: 'League', settings: { publicStandings: true } })
    await run()
    expect(writtenSettings()).toEqual({ publicStandings: true, scoring_settings: { rec: 1 } })
  })

  it('still refreshes the league when the table could not be written, and says so', async () => {
    h.$executeRaw.mockRejectedValue(new Error('down'))
    const result = await run()
    expect(h.league.update).toHaveBeenCalledTimes(1)
    expect(result.notes).toEqual([expect.stringContaining('identity mappings not saved')])
  })
})
