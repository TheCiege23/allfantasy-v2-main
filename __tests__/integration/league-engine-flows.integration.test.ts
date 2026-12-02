/**
 * Integration-style tests: composed engines without DB (preset → draft plan → validation → import bundle).
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateFullPickOrder } from '@/lib/draft-engine/order/generateFullPickOrder'
import { LEAGUE_ENGINE_SCENARIO_FIXTURES } from '@/lib/engine-testing/fixtures/leagueScenarioFixtures'
import { runExtendedLeagueEngineSimulation } from '@/lib/engine-testing/simulation/extendedLeagueSimulation'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import type { SlotOrderEntry } from '@/lib/live-draft-engine/types'
import { buildCanonicalImportBundle } from '@/lib/league-import/canonicalImportNormalizer'
import { buildMinimalNormalizedImport } from '@/lib/engine-testing/fixtures/importNormalizationFixtures'
import { runFullLeagueEngineDryRun } from '@/lib/engine-testing/simulation/fullEngineDryRun'

function slots(n: number): SlotOrderEntry[] {
  return Array.from({ length: n }, (_, i) => ({
    slot: i + 1,
    rosterId: `roster-${i + 1}`,
    displayName: `Team ${i + 1}`,
  }))
}

describe('league engine integration (no DB)', () => {
  it('create payload validates then preset engine accepts same shape', () => {
    const payload = {
      concept: 'dynasty',
      sport: 'NFL' as const,
      teamCount: 12,
      draftType: 'snake',
      scoringPreset: 'dynasty_ppr',
      leagueName: 'Integration',
    }
    const v = validateCreatePayload(payload)
    expect(v.ok).toBe(true)
    if (!v.ok) throw new Error('validation failed')
    const out = runPresetEngine({
      concept: v.data.concept,
      sport: v.data.sport,
      teamCount: v.data.teamCount,
      draftType: v.data.draftType,
      scoringPreset: v.data.scoringPreset,
      leagueName: v.data.leagueName,
      commissionerId: 'comm-1',
    })
    expect(out.formatResolution).toBeTruthy()
  })

  it('weekly scoring path: preset → draft plan length matches invariant', () => {
    const fixture = LEAGUE_ENGINE_SCENARIO_FIXTURES.find((f) => f.id === 'standard_redraft_nfl')!
    const preset = runPresetEngine(fixture.preset)
    const rounds = preset.formatResolution.draftDefaults.rounds_default ?? 16
    const teamCount = fixture.preset.teamCount
    const plan = generateFullPickOrder({
      teamCount,
      rounds,
      draftType: 'snake',
      thirdRoundReversal: false,
      slotOrder: slots(teamCount),
    })
    expect(plan.length).toBe(teamCount * rounds)
  })

  it('import normalization → canonical bundle has snapshot + provider metadata', () => {
    const bundle = buildCanonicalImportBundle(buildMinimalNormalizedImport())
    expect(bundle.settingsSnapshot.snapshotVersion).toBeTruthy()
    expect(bundle.settingsSnapshot.scoringSettings?.source).toBe('sleeper')
    expect(bundle.meta.provider).toBe('sleeper')
  })

  /*
   * ⚠ THE CALENDAR MUST NOT DECIDE THESE TWO (2026-12-02). Survivor creation refuses a cast the rest of the
   * season cannot finish, and `survivor_nfl` asks for 16: from late November no NFL Survivor cast fits, so
   * both went red on main with no code change. __tests__/engine/league-engine-extended-simulation.test.ts
   * already pins its own run of every fixture to an early-season date (and tests the late-season gate on its
   * own); these pin the same date.
   */
  afterEach(() => {
    vi.useRealTimers()
  })

  it('extended simulation: all fixtures stay green end-to-end (no DB)', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-02T16:00:00Z') })
    for (const fx of LEAGUE_ENGINE_SCENARIO_FIXTURES) {
      const r = runExtendedLeagueEngineSimulation(fx)
      expect(r.ok, fx.id).toBe(true)
      expect(r.extendedOk, fx.id).toBe(true)
    }
  })

  it('full dry-run + consistency probe: all fixtures (no DB)', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-02T16:00:00Z') })
    for (const fx of LEAGUE_ENGINE_SCENARIO_FIXTURES) {
      const r = runFullLeagueEngineDryRun(fx)
      expect(r.fullOk, fx.id).toBe(true)
      expect(r.consistencyProbe.allPass, fx.id).toBe(true)
    }
  })
})
