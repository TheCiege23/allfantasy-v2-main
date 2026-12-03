// @vitest-environment node
/**
 * The Chopped Hall of Fame model (lib/guillotine/hallOfFame.ts): records across seasons, joined by owner.
 */
import { describe, expect, it } from 'vitest'
import { buildHallOfFame, dangerZoneFor, type HofSeasonInput, type HofWeekRow } from '@/lib/guillotine/hallOfFame'

const w = (ownerKey: string, period: number, score: number, chopped = false, inDangerZone: boolean | null = null): HofWeekRow => ({
  ownerKey, period, score, chopped, inDangerZone,
})
const names = new Map([['ann', 'Ann'], ['bo', 'Bo'], ['cy', 'Cy'], ['di', 'Di']])

/** 2025: four managers, chops in weeks 1-3; Ann wins. */
const s2025: HofSeasonInput = {
  season: 2025,
  finished: true,
  champion: { ownerKey: 'ann', pointsFor: 400 },
  weeks: [
    w('ann', 1, 120), w('bo', 1, 110), w('cy', 1, 101.5), w('di', 1, 100, true),
    w('ann', 2, 130), w('bo', 2, 140), w('cy', 2, 60, true),
    w('ann', 3, 150), w('bo', 3, 80, true),
  ],
}
/** 2026 in progress: the same people, different season rosters, already keyed by owner. */
const s2026: HofSeasonInput = {
  season: 2026,
  finished: false,
  champion: null,
  weeks: [
    w('ann', 1, 90, false, false), w('bo', 1, 70.2, false, true), w('cy', 1, 70, true, false), w('di', 1, 150, false, false),
    w('ann', 2, 40, true, false), w('bo', 2, 99, false, true), w('di', 2, 120, false, false),
  ],
}

describe('buildHallOfFame', () => {
  const h = buildHallOfFame({ seasons: [s2026, s2025], names })

  it('lists champions newest first and counts finished seasons', () => {
    expect(h.champions).toEqual([{ ownerKey: 'ann', name: 'Ann', season: 2025, pointsFor: 400 }])
    expect(h.seasonsTracked).toBe(2)
    expect(h.finishedSeasons).toBe(1)
    expect(h.isEmpty).toBe(false)
  })

  it('longest survivor: most weeks alive in one season, the champion on a same-season tie', () => {
    expect(h.longestSurvivor).toMatchObject({ ownerKey: 'ann', season: 2025, weeks: 3, champion: true })
  })

  it('🛑 closest escape is measured from the chopped score, not the lowest survivor', () => {
    // 2026 week 1: Bo 70.2 vs Cy's chopped 70 -> 0.2. (Against the lowest survivor everyone's margin would be 0.)
    expect(h.closestEscape).toMatchObject({ ownerKey: 'bo', season: 2026, week: 1, margin: 0.2, choppedScore: 70 })
  })

  it('biggest collapse: the largest drop from the week before into the chop week', () => {
    // Ann 2026: 90 -> 40 (50). Bo 2025: 140 -> 80 (60). Cy 2025: 101.5 -> 60 (41.5).
    expect(h.biggestCollapse).toMatchObject({ ownerKey: 'bo', season: 2025, week: 3, priorWeek: 2, priorScore: 140, choppedScore: 80, drop: 60 })
  })

  it('danger-zone escapes add up across seasons by owner, using the stored flag where there is one', () => {
    // 2025 (no flags, bottom quarter): wk1 4 teams -> idx 3 is Di (chopped) => none; wk2 3 teams -> idx 2 Cy chopped; wk3 none.
    // 2026 (stored): Bo in the zone in weeks 1 and 2.
    expect(h.dangerZoneEscapes).toEqual({ ownerKey: 'bo', name: 'Bo', escapes: 2 })
  })

  it('pick\'em: all-time correct calls, latest pick per week counts, across seasons', () => {
    const picks = [
      { season: 2025, week: 1, pickerKey: 'di', pickedKey: 'cy', at: '2025-09-01T00:00:00Z' },
      { season: 2025, week: 1, pickerKey: 'di', pickedKey: 'di', at: '2025-09-02T00:00:00Z' }, // changed: wrong week id -> right
      { season: 2025, week: 2, pickerKey: 'di', pickedKey: 'cy', at: '2025-09-08T00:00:00Z' },
      { season: 2026, week: 2, pickerKey: 'cy', pickedKey: 'ann', at: '2026-09-08T00:00:00Z' },
      { season: 2026, week: 9, pickerKey: 'cy', pickedKey: 'bo', at: '2026-11-08T00:00:00Z' }, // unsettled
    ]
    const withPicks = buildHallOfFame({ seasons: [s2025, s2026], names, picks })
    expect(withPicks.pickemLeader).toEqual({ ownerKey: 'di', name: 'Di', correct: 2, settled: 2 })
  })

  it('comebacks are listed newest first, named by owner', () => {
    const c = buildHallOfFame({ seasons: [s2026], names, comebacks: [{ ownerKey: 'cy', season: 2025, week: 6 }, { ownerKey: 'ann', season: 2026, week: 4 }] })
    expect(c.comebacks.map((x) => `${x.name}:${x.season}:${x.week}`)).toEqual(['Ann:2026:4', 'Cy:2025:6'])
  })

  it('dynasties need two titles', () => {
    const two = buildHallOfFame({
      seasons: [s2025, { season: 2024, finished: true, champion: { ownerKey: 'ann', pointsFor: null }, weeks: [] }],
      names,
    })
    expect(two.dynasties).toEqual([{ ownerKey: 'ann', name: 'Ann', titles: 2, seasons: [2024, 2025] }])
    expect(h.dynasties).toEqual([])
  })

  it('one season, none finished: records so far, no champions', () => {
    const one = buildHallOfFame({ seasons: [s2026], names })
    expect(one.champions).toEqual([])
    expect(one.finishedSeasons).toBe(0)
    expect(one.longestSurvivor).toMatchObject({ season: 2026, weeks: 2 })
  })

  it('no seasons at all is an empty Hall of Fame, not an error', () => {
    const none = buildHallOfFame({ seasons: [] })
    expect(none.isEmpty).toBe(true)
    expect([none.longestSurvivor, none.closestEscape, none.biggestCollapse, none.dangerZoneEscapes, none.pickemLeader]).toEqual([null, null, null, null, null])
  })

  it('an unnamed owner falls back to a neutral label', () => {
    expect(buildHallOfFame({ seasons: [s2025] }).champions[0]!.name).toBe('A manager')
  })
})

describe('dangerZoneFor', () => {
  it('is the bottom quarter of the week, never a chopped team', () => {
    const week = [w('a', 1, 100), w('b', 1, 90), w('c', 1, 80), w('d', 1, 70), w('e', 1, 60), w('f', 1, 50), w('g', 1, 40), w('h', 1, 30, true)]
    expect([...dangerZoneFor(week)]).toEqual(['g'])
  })
})
