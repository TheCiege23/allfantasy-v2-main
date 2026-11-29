// @vitest-environment node
/**
 * Sleeper's native Chopped league (`settings.type === 3`) must import as `guillotine`.
 *
 * Measured on production 2026-11-29 (read-only): 21 imported Sleeper leagues stored
 * `settings.sleeper_league_type = 3` and `leagueType = 'redraft'`, and 2 more stored `survivor`.
 * The mapper kept the type; the normalizer only read a STRING type, so 3 fell through to the name
 * heuristic — and its `redraft` fallback is unconfident, so no re-sync ever repaired the column.
 */
import { describe, expect, it } from 'vitest'

import { SleeperLeagueMapper } from '@/lib/league-import/adapters/sleeper/SleeperLeagueMapper'
import { buildCanonicalImportBundle } from '@/lib/league-import/canonicalImportNormalizer'
import { leagueTypeForUpdate } from '@/lib/league-import/leagueTypeWrite'
import type { NormalizedImportResult } from '@/lib/league-import/types'

function normalized(league: Record<string, unknown>): NormalizedImportResult {
  return {
    source: { source_provider: 'sleeper', source_league_id: 'abc', imported_at: new Date().toISOString() },
    league: { sport: 'NFL', season: 2026, leagueSize: 18, rosterSize: 16, scoring: 'PPR', isDynasty: false, ...league },
    rosters: [],
    scoring: { scoring_format: 'PPR', rules: [] },
    schedule: [],
    draft_picks: [],
    transactions: [],
    standings: [],
    player_map: {},
    coverage: {},
  } as never
}

/** The mapper's own output for a Sleeper league payload, so the test covers the real hand-off. */
function mapped(name: string, type: number) {
  const out = SleeperLeagueMapper.map({
    league: { name, sport: 'nfl', season: '2026', total_rosters: 18, roster_positions: ['QB'], settings: { type } },
  } as never)
  if (!out) throw new Error('mapper returned null')
  return out as unknown as Record<string, unknown>
}

describe('Sleeper settings.type 3 (Chopped) → guillotine', () => {
  it('the mapper carries the type through', () => {
    expect(mapped('🪓 Elimination Station 2', 3).sleeper_league_type).toBe(3)
  })

  it('a Chopped league whose name says nothing imports as guillotine, confidently', () => {
    const b = buildCanonicalImportBundle(normalized(mapped('🪓 Elimination Station 2', 3)))
    expect(b.leagueTypeColumn).toBe('guillotine')
    expect(b.leagueTypeConfident).toBe(true)
  })

  it('a re-sync repairs a row that was stored as redraft', () => {
    const b = buildCanonicalImportBundle(normalized(mapped('Chop or Be Chopped', 3)))
    expect(
      leagueTypeForUpdate({ existing: true, leagueTypeColumn: b.leagueTypeColumn, leagueTypeConfident: b.leagueTypeConfident }),
    ).toBe('guillotine')
  })

  it('a person-confirmed type still wins over the provider', () => {
    const b = buildCanonicalImportBundle(normalized(mapped('Chop or Be Chopped', 3)))
    expect(
      leagueTypeForUpdate({
        existing: true,
        leagueTypeColumn: b.leagueTypeColumn,
        leagueTypeConfident: b.leagueTypeConfident,
        existingSettings: { leagueTypeConfirmation: { type: 'redraft' } },
      }),
    ).toBeUndefined()
  })

  it('a survivor-named Chopped league keeps survivor but is NOT confident, so a re-sync leaves the row alone', () => {
    const b = buildCanonicalImportBundle(normalized(mapped('Survivor Classic', 3)))
    expect(b.leagueTypeColumn).toBe('survivor')
    expect(b.leagueTypeConfident).toBe(false)
    expect(b.reviewReasons).toContain('sleeper_chopped_name_conflict')
    expect(leagueTypeForUpdate({ existing: true, leagueTypeColumn: b.leagueTypeColumn, leagueTypeConfident: false })).toBeUndefined()
  })

  it('types 0, 1 and 2 are unaffected', () => {
    expect(buildCanonicalImportBundle(normalized(mapped('Plain League', 0))).leagueTypeColumn).toBe('redraft')
    expect(buildCanonicalImportBundle(normalized(mapped('Plain League', 2))).leagueTypeColumn).toBe('dynasty')
  })
})
