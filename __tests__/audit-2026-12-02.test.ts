import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { leaguesForThisRun } from '@/lib/inactive-manager/inactiveManagerService'
import { buildGeneralGroups, buildTypeRuleGroups } from '@/lib/league-settings-hub/hubModel'
import { getDefaultDynastySetup, getDefaultKeeperSetup } from '@/lib/create-league-v2/state'

/** Fixes from the redraft / dynasty / keeper / guillotine audit (2026-12-02). */
describe('Chimmy reaches every managed league, not only the first 20', () => {
  const all = Array.from({ length: 50 }, (_, i) => i)
  const HOUR = 3_600_000

  it('takes them all when they fit in one run', () => {
    expect(leaguesForThisRun([1, 2, 3], 20, 0)).toEqual([1, 2, 3])
  })

  it('each hour starts one window further along, and wraps', () => {
    expect(leaguesForThisRun(all, 20, 0)).toEqual(all.slice(0, 20))
    expect(leaguesForThisRun(all, 20, HOUR)).toEqual(all.slice(20, 40))
    expect(leaguesForThisRun(all, 20, 2 * HOUR)).toEqual([...all.slice(40), ...all.slice(0, 10)])
  })

  it('every league is reached within a few hours', () => {
    const seen = new Set<number>()
    for (let h = 0; h < 5; h += 1) for (const id of leaguesForThisRun(all, 20, h * HOUR)) seen.add(id)
    expect(seen.size).toBe(50)
  })
})

describe('the settings hub', () => {
  it('a Guilly league always has a rules card, so League Setup leads to the chop rules', () => {
    const groups = buildTypeRuleGroups({ league: {} }, 'guillotine')
    expect(groups.map((g) => g.key)).toEqual(['chop'])
    expect(buildTypeRuleGroups({ league: {} }, 'redraft')).toEqual([])
  })

  it('the NFL "Playoffs Start" list stops at week 17 (the season has 18 weeks)', () => {
    const rows = buildGeneralGroups({ league: { sport: 'NFL', playoffStartWeek: 15, playoffTeams: 6 } }, 'redraft').flatMap((g) => g.rows)
    const weeks = rows.find((r) => r.key === 'playoffStart')?.edit?.choices.map((c) => Number(c.value)) ?? []
    expect(Math.max(...weeks)).toBe(17)
  })
})

describe('the create wizard', () => {
  it('seeds the keeper count from the sport', () => {
    expect(getDefaultKeeperSetup('NFL').keeperMaxKeepers).toBe(3)
    expect(getDefaultKeeperSetup('MLB').keeperMaxKeepers).toBe(8)
    expect(getDefaultKeeperSetup('NHL').keeperMaxKeepers).toBe(8)
    expect(getDefaultKeeperSetup('NBA').keeperMaxKeepers).toBe(4)
    expect(getDefaultKeeperSetup().keeperMaxKeepers).toBe(3)
  })

  it('an NCAAF dynasty season ends by week 13: 11 weeks, then a two-round playoff', () => {
    expect(getDefaultDynastySetup('NCAAF').regularSeasonLength).toBe(11)
  })
})
