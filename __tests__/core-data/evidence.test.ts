import { describe, expect, it, vi } from 'vitest'
import { storedFeeds } from '@/lib/core/data/feeds'
import { eventTimeline } from '@/lib/core/data/eventTimeline'
import { captureImport, loadImportAt } from '@/lib/core/data/archive'
import type { NormalizedImportResult, CanonicalImportBundle } from '@/lib/league-import/types'

const db = vi.hoisted(() => ({
  players: vi.fn(), statuses: vi.fn(), attempt: vi.fn(), audit: vi.fn(), map: vi.fn(), queue: vi.fn(),
  forecasts: vi.fn(), scores: vi.fn(),
}))
vi.mock('@/lib/player-identity/playerIdReviewQueue', () => ({ queueUnmatchedPlayerIds: db.queue }))
vi.mock('@/lib/prisma', () => ({ prisma: {
  sportsPlayer: { findMany: db.players }, playerStatusEvent: { findMany: db.statuses }, importRunAttempt: { findFirst: db.attempt },
  leagueAuditLog: { findFirst: db.audit }, playerIdentityMap: { findMany: db.map },
  fantasyProjection: { findMany: db.forecasts }, playerWeeklyScore: { findMany: db.scores },
} }))

describe('stored provider evidence', () => {
  it('looks up the same number in separate provider namespaces', async () => {
    const w = { sport: 'NFL', season: 2026, week: 4, asOf: new Date() }
    db.players.mockResolvedValueOnce([{ sleeperId: '7', externalId: 'sleeper:7' }]).mockResolvedValueOnce([])
    const [row] = await storedFeeds('sleeper').players(w, ['7'])
    await storedFeeds('rolling_insights').players(w, ['7'])
    expect(row.externalId).toBe('7')
    expect(db.players.mock.calls[0][0].where).toMatchObject({ sport: 'NFL', source: 'sleeper', sleeperId: { in: ['7'] } })
    expect(db.players.mock.calls[1][0].where).toMatchObject({ sport: 'NFL', source: 'rolling_insights', externalId: { in: ['7'] } })
  })

  it('keeps publication and observation dates distinct and excludes later corrections', async () => {
    const asOf = new Date('2026-10-05T10:00:00Z')
    const previous = new Date('2026-10-04T00:00:00Z')
    const future = new Date('2026-10-06T00:00:00Z')
    const source = 'fixture'
    const news = { source, playerId: 'P', headline: 'New starter', publishedAt: previous, createdAt: asOf }
    db.statuses.mockResolvedValueOnce([{ source, detectedAt: previous, externalId: 'P',
      sourceUrl: 'https://example.org/status', teamAbbrev: 'H', newStatus: 'OUT' }])
    const events = await eventTimeline({
      news: async () => [news, { ...news, createdAt: future }, { ...news, source: 'another' }],
      depthCharts: async () => [],
      injuries: async () => [{ source, fetchedAt: previous, updatedAt: future, expiresAt: future,
        playerId: 'P', status: 'Active', date: previous }],
    }, { week: 4, sport: 'NFL', season: 2026, asOf }, source, ['P'], [])
    expect(events.map(e => e.type)).toEqual(['news','status'])
    expect(events[0].observedAt).toBe(asOf.toISOString())
    expect(events[0].occurredAt).toBe(previous.toISOString())
    expect(events[1].sourceUrl).toBe('https://example.org/status')
  })

  it('archives a direct match, queues conflicts and scopes later settings to the replay cutoff', async () => {
    const row = { id: 'af1', sport: 'NFL', espnId: '11', sleeperId: '34', normalizedName: 'one' }
    db.map.mockResolvedValueOnce([row, { ...row, espnId: '12', id: 'af2' }, { ...row, espnId: '12', id: 'af3' }])
    db.queue.mockResolvedValueOnce({ ok: true })
    db.forecasts.mockResolvedValueOnce([])
    db.scores.mockResolvedValueOnce([])
    const input = {
      source: { source_provider: 'espn' }, league: { sport: 'NFL', season: 2026, current_week: 4 },
      rosters: [{ source_team_id: 'A', player_ids: ['11','12'], starter_ids: [] }],
    } as unknown as NormalizedImportResult
    const summary = await captureImport('league', input, { settingsSnapshot: {} } as CanonicalImportBundle)
    expect(summary.dataSnapshot.players.map(p => p.canonicalId)).toEqual(['af1',null])
    expect(db.queue).toHaveBeenCalledWith('espn','NFL',[{ id: '12', name: null }])
    expect(db.forecasts.mock.calls[0][0].where.playerId.in).toEqual(['34'])
    const cutoff = new Date()
    db.attempt.mockResolvedValueOnce({ canonicalSummary: JSON.parse(JSON.stringify(summary)), completedAt: cutoff })
    db.audit.mockResolvedValueOnce({ afterState: { type: 'dynasty' } }).mockResolvedValueOnce(null)
    const result = await loadImportAt({ userId: 'user', leagueId: 'league', season: 2026, asOf: cutoff })
    expect(result?.confirmation?.afterState).toEqual({ type: 'dynasty' })
    expect(db.audit.mock.calls[0][0].where.createdAt.lte).toEqual(cutoff)
    expect(db.audit.mock.calls[1][0].where.afterState.equals).toBe(2026)
  })
})
