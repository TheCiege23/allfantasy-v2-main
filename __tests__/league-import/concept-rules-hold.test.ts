// @vitest-environment node
/**
 * `settings.conceptRules.concept` follows the same rule as the `leagueType` column: an unconfident
 * import, or any import over a person's confirmation, must not rewrite it.
 *
 * Measured 2026-11-29: 23 Sleeper Chopped leagues were hand-repaired to `concept: 'guillotine'`, and
 * the scheduled refresh put four of them back to `redraft` within minutes, because
 * `republishCanonicalSettingsForRefresh` replaced `conceptRules` wholesale. "🪓 KBI Commish Chopped",
 * CONFIRMED as guillotine by a person, still carried `concept: 'redraft'` for the same reason.
 */
import { describe, expect, it } from 'vitest'

import { buildCanonicalImportBundle } from '@/lib/league-import/canonicalImportNormalizer'
import {
  mergeCanonicalBundleIntoLeagueSettingsJson,
  republishCanonicalSettingsForRefresh,
} from '@/lib/league-import/ImportedLeagueCommitService'
import { holdStoredConceptWhenUnconfident } from '@/lib/league-import/leagueTypeWrite'
import type { NormalizedImportResult } from '@/lib/league-import/types'

function normalized(league: Record<string, unknown>): NormalizedImportResult {
  return {
    source: { source_provider: 'sleeper', source_league_id: 'abc', imported_at: new Date().toISOString() },
    league: { sport: 'NFL', season: 2026, leagueSize: 12, rosterSize: 16, scoring: 'PPR', isDynasty: false, ...league },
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

/** A bundle whose concept is the unconfident `redraft` shrug — what the deployed code computes today. */
const unconfident = () => buildCanonicalImportBundle(normalized({ name: 'Chop or Be Chopped' }))
/** A bundle with a confident concept. */
const confidentDynasty = () => buildCanonicalImportBundle(normalized({ name: 'No Signal', isDynasty: true }))

const repaired = { conceptRules: { concept: 'guillotine', version: 1, extensions: { aliasTags: ['old'] } } }

describe('scheduled refresh (republishCanonicalSettingsForRefresh)', () => {
  it('keeps a stored concept when the refresh is unconfident', () => {
    const b = unconfident()
    expect(b.leagueTypeConfident).toBe(false)
    const merged = republishCanonicalSettingsForRefresh(repaired, {}, b)
    expect((merged.conceptRules as Record<string, unknown>).concept).toBe('guillotine')
  })

  it('still takes the rest of the block from the provider', () => {
    const merged = republishCanonicalSettingsForRefresh(repaired, {}, unconfident())
    const rules = merged.conceptRules as { extensions: { aliasTags: string[]; importSource?: string } }
    expect(rules.extensions.importSource).toBe('sleeper')
    expect(rules.extensions.aliasTags).not.toEqual(['old'])
  })

  it('writes a confident concept over the stored one', () => {
    const merged = republishCanonicalSettingsForRefresh(repaired, {}, confidentDynasty())
    expect((merged.conceptRules as Record<string, unknown>).concept).toBe('dynasty')
  })

  it('keeps a stored concept over a CONFIDENT refresh when a person confirmed the type', () => {
    const stored = { ...repaired, leagueTypeConfirmation: { type: 'guillotine' } }
    const merged = republishCanonicalSettingsForRefresh(stored, {}, confidentDynasty())
    expect((merged.conceptRules as Record<string, unknown>).concept).toBe('guillotine')
  })

  it("a person's confirmation decides the concept, over a stale stored one in either direction", () => {
    const conceptAfter = (stored: Record<string, unknown>, bundle = unconfident()) =>
      (republishCanonicalSettingsForRefresh(stored, {}, bundle).conceptRules as Record<string, unknown>).concept
    // The ESPN knockout league on production: confirmed guillotine, stored concept still the import's `redraft`.
    const stale = { conceptRules: { concept: 'redraft', version: 1 }, leagueTypeConfirmation: { type: 'guillotine' } }
    expect(conceptAfter(stale)).toBe('guillotine')
    expect(conceptAfter(stale, confidentDynasty())).toBe('guillotine')
    // A label over another format stores its base, exactly as the column does.
    expect(conceptAfter({ conceptRules: { concept: 'redraft' }, leagueTypeConfirmation: { type: 'pirate', baseFormat: 'dynasty' } })).toBe('dynasty')
    expect(conceptAfter({ conceptRules: { concept: 'redraft' }, leagueTypeConfirmation: { type: 'survivor_guillotine' } })).toBe('guillotine')
    // The other way: a stored specialty guess does not outlive a person saying "redraft".
    expect(conceptAfter({ conceptRules: { concept: 'guillotine' }, leagueTypeConfirmation: { type: 'redraft' } })).toBe('redraft')
    // A malformed confirmation is nobody's answer: the stored concept stands, as before.
    expect(conceptAfter({ conceptRules: { concept: 'guillotine' }, leagueTypeConfirmation: { type: 'not-a-format' } })).toBe('guillotine')
  })

  it('writes the fresh concept when nothing is stored', () => {
    const merged = republishCanonicalSettingsForRefresh({}, {}, unconfident())
    expect((merged.conceptRules as Record<string, unknown>).concept).toBe('redraft')
  })
})

describe('holdStoredConceptWhenUnconfident (re-import and import-to-existing)', () => {
  it('a first import writes whatever the bundle says', () => {
    const merged = mergeCanonicalBundleIntoLeagueSettingsJson({}, unconfident())
    expect(holdStoredConceptWhenUnconfident({ existing: false, merged, existingSettings: repaired, leagueTypeConfident: false })).toBe(merged)
  })

  it('a re-import over an existing league keeps the stored concept when unconfident', () => {
    const merged = mergeCanonicalBundleIntoLeagueSettingsJson({}, unconfident())
    const held = holdStoredConceptWhenUnconfident({ existing: true, merged, existingSettings: repaired, leagueTypeConfident: false })
    expect((held.conceptRules as Record<string, unknown>).concept).toBe('guillotine')
  })
})
