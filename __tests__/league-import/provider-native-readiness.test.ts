// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { inferEspnSeasonFinished } from '@/lib/league-import/espn/EspnLeagueFetchService'
import { parseMflSettings, parseMflSourceInput } from '@/lib/league-import/mfl/MflLeagueFetchService'
import { parseFleaflickerSourceId } from '@/lib/league-import/fleaflicker/FleaflickerLeagueFetchService'
import { hostSeasonPhase } from '@/lib/league/hostSeasonPhase'
import { importedNflScoring } from '@/lib/league-creation/canonical/importedNflScoring'
import { planImportedRosterLayout } from '@/lib/league/nativeScaffolding'
import { normalizeFleaflickerScoringRules } from '@/lib/league-import/fleaflicker/fleaflickerScoringRules'
import rules from '../../contracts/fleaflicker/fixtures/rules.NFL.json'

vi.mock('@/lib/league-sync-core', () => ({ getDecryptedAuth: vi.fn() }))
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())

describe('NFL provider switchover', () => {
  it('keeps finals live in January, honors explicit years and waits for ESPN to finish', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2027-01-01T12:00:00Z'))
      expect(parseMflSourceInput('12345').season).toBe(2026)
      expect(parseMflSourceInput('https://www.myfantasyleague.com/2024/home/?L=12345').season).toBe(2024)
      expect(parseFleaflickerSourceId('NFL:12345').season).toBe(2026)
      const finished = (latestScoringPeriod: number, isActive = true) => inferEspnSeasonFinished({
        season: 2026, currentWeek: 16, raw: { status: { finalScoringPeriod: 17, latestScoringPeriod, isActive } },
      })
      expect(finished(17)).toBe(false)
      expect(finished(17, false)).toBe(true)
      expect(finished(18)).toBe(true)
      const league = { platform: 'fleaflicker', sport: 'NFL', lifecycleState: 'in_season' }
      expect(hostSeasonPhase({ ...league, season: 2026 })).toBe('playing')
      expect(hostSeasonPhase({ ...league, season: 2021 })).toBe('over')
      expect(hostSeasonPhase({ ...league, season: 2021, status: 'playoffs' })).toBe('playing')
    } finally {
      vi.useRealTimers()
    }
  })

  it('preserves the archived Fleaflicker lineup including defensive groups and all reserves', () => {
    expect(planImportedRosterLayout({ sport: 'NFL', platform: 'fleaflicker', leagueType: 'dynasty', settings: {
      roster_positions: ['QB:1', 'RB:2', 'WR:2', 'TE:1', 'FLEX:1', 'K:1', 'DB:2', 'EDR/IL:2', 'LB:2', 'DB/EDR/IL/LB:2', 'BN:24'],
      reserve_slots: 25, taxi_slots: 3,
    }, taxiSlots: 3 })).toMatchObject({ kind: 'mapped', slots: { DL: 2, IDP_FLEX: 2, LB: 2, DB: 2, BN: 24, IR: 25, TAXI: 3 } })
  })

  it('carries Fleaflicker rates and the TE premium, and flags tiers for review', () => {
    const rulesDetail = normalizeFleaflickerScoringRules(rules).map(rule => ({
      statKey: rule.stat_key, statName: rule.stat_name, pointsValue: rule.points_value,
      positions: rule.positions, conditional: rule.conditional,
    }))
    const mapped = importedNflScoring({ settings: { fleaflicker: {} }, scoringSettings: { rulesDetail } })
    expect(mapped?.rules).toMatchObject({ passing_td: 6, passing_yards: 0.04, reception: 0.5, te_premium: 0.5, idp_sack: 6 })
    expect(mapped?.notScored).toContain('QB Rating')
    expect(mapped?.notScored).toContain('Field Goal Made')
    expect(importedNflScoring({ scoringSettings: { rulesDetail } })).toBeNull()
  })

  it('derives an MFL bench only when the active roster limit and full starter counts are known', () => {
    const league = { rosterSize: '16', injuredReserve: '3', taxiSquad: '2', starters: { count: '3',
      position: [{ name: 'QB', count: '1' }, { name: 'WR', count: '2' }] } }
    expect(parseMflSettings(league)?.rosterPositions).toEqual([
      { position: 'QB', count: 1 }, { position: 'WR', count: 2 }, { position: 'BN', count: 13 },
      { position: 'IR', count: 3 }, { position: 'TAXI', count: 2 },
    ])
    league.starters.position[1]!.count = '1-3'
    expect(parseMflSettings(league)?.rosterPositions.some(p => p.position === 'BN')).toBe(false)
  })
})
