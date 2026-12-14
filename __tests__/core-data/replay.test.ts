import { normalizeLeagueScoring } from '@/lib/league-context-engine/normalizeScoring'
import { describe, it, expect, vi } from 'vitest'
import { IMPORT_PROVIDERS, type ImportProvider, type NormalizedImportResult, type CanonicalImportBundle } from '@/lib/league-import/types'
import { importSnapshot, replayImport, rulesVersion } from '@/lib/core/data/importSnapshot'
import { weeklyInputs, nflFeeds } from '@/lib/core/data/feeds'
import { availablePlayers, rosterMembership } from '@/lib/core/data/liveLeagueInputs'
import { loadImportAt } from '@/lib/core/data/archive'

const db = vi.hoisted(() => ({ find: vi.fn(), scores: vi.fn(), projections: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { importRunAttempt: { findFirst: db.find },
  playerWeeklyScore: { findMany: db.scores }, fantasyProjection: { findMany: db.projections } } }))
vi.mock('@/lib/league-context-engine/resolveNormalizedLeagueContext', () => ({ resolveNormalizedLeagueContext: vi.fn() }))

const observed = new Date('2026-09-08T00:00:00Z')
const later = new Date('2026-09-09T00:00:00Z')
const future = new Date('2026-09-10T00:00:00Z')
const bundle = { settingsSnapshot: { playoffSettings: { playoffTeams: 4 } },
  inferredConcept: 'dynasty', inferredLeagueType: 'dynasty' } as CanonicalImportBundle
function fixture(provider: ImportProvider) {
  return {
    source: { source_provider: provider }, league: { sport: 'NFL', season: 2026, leagueSize: 12, isDynasty: true },
    rosters: [{ source_team_id: '0001', player_ids: ['1'], starter_ids: ['1'], taxi_ids: ['2'],
      owner_name: 'Private Owner', waiver_priority: 3, faab_remaining: 0 }],
    scoring: { rules: [{ stat_key: 'rec', points_value: 0.5, positions: ['RB'] }] },
    schedule: [{ season: 2026, week: 2, matchups: [{ roster_id_1: '0001', roster_id_2: '0002', points_1: 120 }] }],
    draft_picks: [{ source_roster_id: '0001', source_player_id: '1', round: 1, pick_no: 1 }],
    transactions: [
      { type: 'waiver', created_at: observed.toISOString(), status: 'complete', roster_ids: ['0001'] },
      { type: 'trade', created_at: observed.toISOString(), completed_at: future.toISOString(), status: 'complete' },
      { type: 'drop', created_at: 'bad' },
    ],
  } as unknown as NormalizedImportResult
}

describe('versioned import replay', () => {
  it.each(IMPORT_PROVIDERS)('retains source semantics for %s and excludes future evidence', provider => {
    const raw = fixture(provider)
    const snap = importSnapshot('A', raw, bundle, [], observed)
    expect(snap.provider).toBe(provider)
    expect(snap.rosters[0]).toMatchObject({ team: '0001', faab: 0, priority: 3 })
    expect(snap.players.map(p => p.id)).toEqual(['1', '2'])
    expect(snap.rules.statRules[0].positions).toEqual(['RB'])
    expect(snap.schedule[0]).not.toHaveProperty('points_1')
    expect(JSON.stringify(snap)).not.toContain('Private Owner')
    expect(snap.picks[0].draftStartedAt).toBeNull()
    expect(replayImport(snap, later, observed)).toBeNull()
    expect(replayImport(snap, later, later)?.transactions.map(t => t.type)).toEqual(['waiver'])
    expect(replayImport(snap, later, future)?.transactions.length).toBe(2)
    expect(replayImport({ ...snap, rules: { ...snap.rules, season: 2025 } }, later, later)).toBeNull()
  })
  it('reads canonical settings without dropping position-specific scoring', () => {
    const scoring = normalizeLeagueScoring({ sport: 'NFL', scoringColumn: null, starters: ['RB','TE'],
      settings: { scoringSettings: { rules: { 'rec@RB': 0, 'rec@TE': 1.5, pass_int: -2 } } } })
    expect(scoring.pointsByStat).toEqual({ 'rec@RB': 0, 'rec@TE': 1.5, pass_int: -2 })
  })
  it('preserves key order independence without collapsing slot order or changing years', () => {
    expect(rulesVersion({ a: 1, b: 2 })).toEqual(rulesVersion({ b: 2, a: 1 }))
    expect(rulesVersion(['RB', 'QB'])).not.toEqual(rulesVersion(['QB', 'RB']))
  })
  it('scopes the read to the importer and immutable league ID, with no fallback', async () => {
    const snap = importSnapshot('old', fixture('mfl'), bundle, [], observed)
    db.find.mockResolvedValueOnce({ completedAt: later, canonicalSummary: { dataSnapshot: snap } })
    expect(await loadImportAt({ leagueId: 'new', userId: 'U', season: 2026, asOf: later })).toBeNull()
    expect(db.find.mock.calls[0][0].where.run).toEqual({ leagueId: 'new', userId: 'U', league: { userId: 'U' }, season: 2026 })
  })
  it('respects native sections and never invents free agents from incomplete data', () => {
    const roster = rosterMembership({ players: ['1'], lineup_sections: { bench: [{ id: '2' }] } })
    expect(roster.players).toEqual(['1', '2'])
    const pool = { platform: 'manual', sport: 'NFL', ids: ['1','2','3'] }
    expect(availablePlayers([roster], 1, pool, 'manual','NFL')).toEqual(['3'])
    expect(availablePlayers([roster], 2, pool, 'manual','NFL')).toBeNull()
    expect(availablePlayers([roster], 1, pool, 'espn','NFL')).toBeNull()
  })
})

describe('weekly components', () => {
  const window = { sport: 'NFL', season: 2026, week: 3, asOf: later }
  const row = { source: 'sleeper', fetchedAt: observed, updatedAt: observed, expiresAt: future, playerId: 'p', week: 3 }
  it('accepts another adapter and ignores scalar totals, future revisions and stale snapshots', async () => {
    const forecast = { ...row, stats: { stats: { rec: 5, pts_ppr: 42, adp_dd_ppr: 3 } } }
    const feeds = {
      projections: async () => [forecast, { ...forecast, updatedAt: future }, { ...forecast, expiresAt: later },
        { ...row, stats: { projectedPoints: 17, week: 3 } }],
      lines: async () => [{ ...row, week: 2, stats: { rec: 1 } }, { ...row, week: 1, stats: { rec: 3 } },
        { ...row, week: 3, stats: { rec: 200 } }],
    }
    const result = await weeklyInputs(feeds, window, ['p'])
    expect(result).toHaveLength(1)
    expect(result[0].components).toEqual({ rec: { mean: 5, sd: Math.sqrt(2), observations: 2 } })
  })
  it('uses finalized scores in the right namespace, keeps missing variance unknown', async () => {
    db.scores.mockResolvedValue([{ ...row, week: 1, stats: { pass_yds: 120 } }])
    db.projections.mockResolvedValue([{ ...row, stats: { stats: { pass_yd: 234 } } }])
    const [result] = await weeklyInputs(nflFeeds(), window, ['p'])
    expect(db.scores.mock.calls[0][0].where).toMatchObject({ isFinalized: true, updatedAt: { lte: later } })
    expect(result.components.pass_yd).toEqual({ mean: 234, sd: null, observations: 1 })
  })
})
