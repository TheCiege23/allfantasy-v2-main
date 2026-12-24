import { describe, expect, it } from 'vitest'
import { includesRow, clearFilters, needsAttention, orderPlatforms, summarize } from '@/components/core-app/import/importStatus'
import type { Existing } from '@/components/core-app/import/useImportHistory'

const row: Existing = {
  name: 'Sunday', id: 'l1', syncKey: null, sourceId: '123', platform: 'sleeper', season: 2026,
  sport: 'NFL', paused: false, freshness: { state: 'fresh', lastSyncedAt: '2026-12-01T11:00:00Z' },
}

describe('import overview', () => {
  it('gives pause priority and never counts an expired ESPN connection as fresh', () => {
    const espn = { ...row, platform: 'espn' as const }
    expect(summarize([row, espn, { ...espn, paused: true }], 'expired')).toEqual({
      fresh: 1, issues: 1, paused: 1, other: 0, last: Date.parse(row.freshness.lastSyncedAt!),
    })
    expect(summarize([espn], 'unknown').fresh).toBe(0)
    expect(summarize([espn], 'ok').fresh).toBe(1)
  })
  it('uses actual timestamps and preserves pending sync states', () => {
    const pending = { ...row, freshness: { state: 'never_synced' as const, lastSyncedAt: null } }
    expect(summarize([pending], 'ok')).toEqual({ fresh: 0, issues: 0, paused: 0, other: 1, last: 0 })
  })
  it('a pasted copy is neither fresh nor a problem, however old it is', () => {
    const pasted = { ...row, platform: 'yahoo' as const, pasted: true }
    const old = { ...pasted, freshness: { state: 'stale' as const, lastSyncedAt: row.freshness.lastSyncedAt } }
    expect(summarize([pasted, old], 'ok')).toMatchObject({ fresh: 0, issues: 0, other: 2 })
    expect(needsAttention(old, 'ok')).toBe(false)
    expect(needsAttention({ ...old, pasted: false }, 'ok')).toBe(true)
  })
  it('orders available providers by history and never recommends an unavailable platform', () => {
    const options = [{ provider: 'mfl' }, { provider: 'yahoo' }, { provider: 'sleeper' }]
    const enabled = (option: { provider: string }) => option.provider !== 'yahoo'
    const result = orderPlatforms(options, [row, { ...row, platform: 'yahoo' }], enabled)
    expect(result.recommended).toBe('sleeper')
    expect(result.sorted.map(p => p.provider)).toEqual(['sleeper', 'mfl', 'yahoo'])
    expect(orderPlatforms(options, [], enabled).recommended).toBe(null)
  })
  it('combines season and type without classifying removed or imported leagues as new', () => {
    const filters = { season: '2026', kind: 'Dynasty', status: 'new' }
    const league = { season: '2026', leagueType: 'Dynasty' }
    expect(includesRow(league, filters)).toBe(true)
    expect(includesRow(league, filters, true)).toBe(false)
    expect(includesRow({ ...league, previouslyDeleted: true }, filters)).toBe(false)
    expect(includesRow(league, { ...filters, season: '2025' })).toBe(false)
    expect(includesRow(league, { ...filters, kind: 'Keeper' })).toBe(false)
    expect(includesRow(league, { ...clearFilters, status: 'imported' }, true)).toBe(true)
  })
})
