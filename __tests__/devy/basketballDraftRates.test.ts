// @vitest-environment node
/**
 * The basketball devy measurement (contracts/cbbd GAPS B-02, B-05): P(drafted | rank band, position) and the
 * drafted slot, from STORED rows only. Every measurement input here is synthetic and lives in this file. The
 * committed generated table was measured on 2026-12-21 from classes 2017-2021; its shape is asserted too.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  basketballDraftRateFor,
  BasketballMeasurementAbort,
  BASKETBALL_MIN_DRAFTED,
  BASKETBALL_MIN_RECRUITS,
  classIdCoverage,
  measureBasketballDraftRates,
  MIN_WINDOW_ID_SHARE,
  recruitLinkCheck,
  renderBasketballDraftRatesFile,
  type BasketballDraftRateCell,
} from '@/lib/devy/basketballDraftRates'
import { BASKETBALL_DRAFT_RATES, BASKETBALL_DRAFT_RATE_PROVENANCE } from '@/lib/devy/basketballDraftRates.generated'
import { parseStoredRecruitClass, type StoredBasketballRecruitClass } from '@/lib/devy/cbbdRecruitsStore'
import type { StoredCbbdDraftHistory, StoredCbbdHistoryPick } from '@/lib/devy/cbbdDraftHistoryIngest'

const pick = (athleteId: number | null, overall: number, college = true): StoredCbbdHistoryPick => ({
  athleteId, name: `P${athleteId}`, position: 'G', overall, round: overall > 30 ? 2 : 1, pick: ((overall - 1) % 30) + 1,
  overallRank: null, positionRank: null, college, sourceTeamCollegeId: college ? 1 : null, sourceTeamLocation: college ? 'U' : null,
  sourceTeamLeagueAffiliation: null, draftTeam: 'T',
})
const draft = (year: number, picks: StoredCbbdHistoryPick[]): StoredCbbdDraftHistory => ({
  year, fetchedAt: `${year}-08-01T00:00:00.000Z`, final: true, picks,
  counts: { picks: picks.length, college: picks.filter((p) => p.college).length, collegeWithAthleteId: picks.filter((p) => p.college && p.athleteId != null).length },
})
const recruitClass = (classYear: number, recruits: StoredBasketballRecruitClass['recruits']): StoredBasketballRecruitClass => ({ classYear, fetchedAt: 'x', source: 'synthetic', recruits })

/**
 * Class 2015: 60 guards ranked 1-10 (6 per rank, ids 1..60); ids 1-12 drafted in 2016 at picks 1-12, id 13 in 2020
 * at pick 40, id 14 in 2021 (OUTSIDE the C+1..C+5 window). One centre ranked 30 drafted in 2017 at pick 20.
 */
function fixture() {
  const recruits = [
    ...Array.from({ length: 60 }, (_, i) => ({ athleteId: i + 1, name: `G${i + 1}`, position: 'G' as const, nationalRank: Math.floor(i / 6) + 1 })),
    { athleteId: 500, name: 'C500', position: 'C' as const, nationalRank: 30 },
    { athleteId: 600, name: 'Unranked', position: 'F' as const, nationalRank: null },
  ]
  const drafts = new Map<number, StoredCbbdDraftHistory>([
    [2016, draft(2016, [...Array.from({ length: 12 }, (_, i) => pick(i + 1, i + 1)), pick(null, 13, false)])],
    [2017, draft(2017, [pick(500, 20), pick(999, 21)])],
    [2018, draft(2018, [pick(998, 5)])],
    [2019, draft(2019, [pick(997, 5)])],
    [2020, draft(2020, [pick(13, 40)])],
    [2021, draft(2021, [pick(14, 3)])],
  ])
  return { classes: new Map([[2015, recruitClass(2015, recruits)]]), drafts }
}

describe('measureBasketballDraftRates', () => {
  it('counts drafted recruits inside the five-draft window, by band and position, with the slots they went at', () => {
    const { cells, provenance } = measureBasketballDraftRates(fixture())
    const guards = cells.find((c) => c.position === 'G' && c.rankMin === 1)!
    expect(guards).toMatchObject({ rankMax: 11, recruits: 60, drafted: 13, rate: Number((13 / 60).toFixed(6)) })
    expect(guards.slots).toEqual([...Array.from({ length: 12 }, (_, i) => ({ overall: i + 1, count: 1 })), { overall: 40, count: 1 }])
    // Id 14 was drafted in 2021 = C+6: outside the window, so not drafted for this cohort.
    expect(guards.slots.some((s) => s.overall === 3 && s.count > 1)).toBe(false)
    expect(cells.find((c) => c.position === 'C')).toMatchObject({ rankMin: 26, recruits: 1, drafted: 1, slots: [{ overall: 20, count: 1 }] })
    // An unranked recruit is in no band.
    expect(cells.some((c) => c.position === 'F')).toBe(false)
    expect(provenance).toMatchObject({ measured: true, recruitClasses: [2015], draftYears: [2016, 2017, 2018, 2019, 2020], totalRecruits: 61, totalDrafted: 14 })
    // Join: college picks with an id in 2016-2020 = 12 + 2 + 1 + 1 + 1 = 17; of them 14 are stored recruits.
    expect(provenance.join).toEqual({ collegePicksInWindow: 17, matchedToRecruit: 14, matchRate: Number((14 / 17).toFixed(4)) })
  })

  it('aborts rather than measuring a class whose outcome window is not fully stored', () => {
    const f = fixture()
    f.drafts.delete(2019)
    expect(() => measureBasketballDraftRates(f)).toThrow(BasketballMeasurementAbort)
    expect(() => measureBasketballDraftRates(f)).toThrow(/2019 draft, which is not stored/)
    expect(() => measureBasketballDraftRates({ classes: new Map(), drafts: f.drafts })).toThrow(/no stored recruiting classes/)
  })

  it('renders a table the lookup reads back', () => {
    const measured = measureBasketballDraftRates(fixture())
    const text = renderBasketballDraftRatesFile(measured)
    expect(text).toContain('"measured": true')
    expect(text).toContain('"rankMin": 1')
  })
})

describe('the minimum-n rule', () => {
  const cell = (recruits: number, drafted: number): BasketballDraftRateCell => ({ position: 'G', rankMin: 1, rankMax: 11, recruits, drafted, rate: drafted / recruits, slots: [{ overall: 1, count: drafted }] })

  it('prices a cell only at the floor on BOTH counts', () => {
    expect(basketballDraftRateFor('G', 5, [cell(BASKETBALL_MIN_RECRUITS, BASKETBALL_MIN_DRAFTED)])).not.toBeNull()
    expect(basketballDraftRateFor('G', 5, [cell(BASKETBALL_MIN_RECRUITS - 1, BASKETBALL_MIN_DRAFTED)])).toBeNull()
    expect(basketballDraftRateFor('G', 5, [cell(BASKETBALL_MIN_RECRUITS, BASKETBALL_MIN_DRAFTED - 1)])).toBeNull()
  })

  it('needs a matching band and position, and a rank', () => {
    const ok = [cell(80, 20)]
    expect(basketballDraftRateFor('g', 10, ok)).not.toBeNull()
    expect(basketballDraftRateFor('G', 11, ok)).toBeNull()
    expect(basketballDraftRateFor('F', 5, ok)).toBeNull()
    expect(basketballDraftRateFor('G', null, ok)).toBeNull()
  })
})

describe('the committed table', () => {
  it('is measured from classes whose drafts carry athlete ids, and nothing older', () => {
    const p = BASKETBALL_DRAFT_RATE_PROVENANCE
    expect(p).toMatchObject({ measured: true, status: 'measured', minWindowIdShare: MIN_WINDOW_ID_SHARE })
    expect(p.recruitClasses.length).toBeGreaterThan(0)
    // GAPS B-06: no class from before 2017 may be in it, and each one left out says why.
    expect(Math.min(...p.recruitClasses)).toBeGreaterThanOrEqual(2017)
    expect(p.excludedClasses!.map((c) => c.classYear)).toEqual([2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016])
    for (const c of p.excludedClasses!) expect(c.reason.length).toBeGreaterThan(10)
    // The id link was checked and held.
    expect(p.link!.matchRate).toBeGreaterThanOrEqual(0.5)
    expect(p.totalDrafted).toBe(BASKETBALL_DRAFT_RATES.reduce((a, c) => a + c.drafted, 0))
    expect(p.totalRecruits).toBe(BASKETBALL_DRAFT_RATES.reduce((a, c) => a + c.recruits, 0))
  })

  it('was generated, not hand-filled: it is exactly what the renderer writes for its own contents', () => {
    const committed = readFileSync(join(process.cwd(), 'lib/devy/basketballDraftRates.generated.ts'), 'utf8')
    expect(committed).toBe(renderBasketballDraftRatesFile({ cells: BASKETBALL_DRAFT_RATES, provenance: BASKETBALL_DRAFT_RATE_PROVENANCE }))
  })

  it('every cell is internally consistent, and only a cell at the floor prices', () => {
    for (const c of BASKETBALL_DRAFT_RATES) {
      expect(c.drafted).toBeLessThanOrEqual(c.recruits)
      expect(c.rate).toBeCloseTo(c.drafted / c.recruits, 5)
      expect(c.slots.reduce((a, x) => a + x.count, 0)).toBe(c.drafted)
      const priced = basketballDraftRateFor(c.position, c.rankMin) != null
      expect(priced).toBe(c.recruits >= BASKETBALL_MIN_RECRUITS && c.drafted >= BASKETBALL_MIN_DRAFTED)
    }
    // A better rank band is never drafted less often than the worst one, within a position.
    for (const position of ['G', 'F', 'C'] as const) {
      const cells = BASKETBALL_DRAFT_RATES.filter((c) => c.position === position).sort((x, y) => x.rankMin - y.rankMin)
      if (cells.length > 1) expect(cells[0].rate).toBeGreaterThan(cells[cells.length - 1].rate)
    }
  })
})

describe('classIdCoverage: a class whose drafts lack athlete ids is left out (GAPS B-06)', () => {
  /** A class with five drafts of ten college picks each; `withId` of every ten carry an athlete id. */
  const world = (classYear: number, withId: number, recruitIds = true) => ({
    classes: new Map([[classYear, recruitClass(classYear, [{ athleteId: recruitIds ? 1 : null, name: 'R', position: 'G' as const, nationalRank: 1 }])]]),
    drafts: new Map([1, 2, 3, 4, 5].map((d) => [classYear + d, draft(classYear + d, Array.from({ length: 10 }, (_, i) => pick(i < withId ? 1000 + d * 10 + i : null, i + 1)))])),
  })

  it('keeps a class at or above the share and reports the counts', () => {
    expect(classIdCoverage(world(2018, 10))).toEqual([{ classYear: 2018, collegePicks: 50, withAthleteId: 50, windowIdShare: 1, recruitsWithId: 1, excluded: null }])
    expect(classIdCoverage({ ...world(2018, 9), minShare: 0.9 })[0].excluded).toBeNull()
  })

  it('leaves out a class under the share, and says the share', () => {
    const [c] = classIdCoverage(world(2012, 3))
    expect(c).toMatchObject({ windowIdShare: 0.3, withAthleteId: 15 })
    expect(c.excluded).toBe("only 30% of its drafts' college picks carry an athlete id (needs 95%)")
    // 92% is not 95%: the 2016 class is out by default.
    expect(classIdCoverage({ ...world(2016, 9) })[0].excluded).toMatch(/only 90%/)
  })

  it('leaves out a class none of whose recruits carries an id, whatever its drafts look like', () => {
    expect(classIdCoverage(world(2012, 10, false))[0].excluded).toBe('no recruit in the class carries an athlete id')
  })

  it('leaves out a class with a draft missing from its window', () => {
    const w = world(2018, 10)
    w.drafts.delete(2021)
    expect(classIdCoverage(w)[0].excluded).toBe('the 2021 draft is not stored')
  })

  it('a non-college pick with no id does not count against the class', () => {
    const w = world(2018, 10)
    w.drafts.set(2019, draft(2019, [...w.drafts.get(2019)!.picks, pick(null, 40, false), pick(null, 41, false)]))
    expect(classIdCoverage(w)[0]).toMatchObject({ collegePicks: 50, windowIdShare: 1, excluded: null })
  })
})

describe('recruitLinkCheck: the id link, asked only of drafts whose feeder classes are all stored', () => {
  const classes = new Map([2014, 2015, 2016, 2017, 2018].map((y) => [y, recruitClass(y, [{ athleteId: y, name: `R${y}`, position: 'G' as const, nationalRank: 1 }])]))
  const drafts = new Map([
    // 2019 draws on classes 2014-2018, all stored: three of its four id-carrying college picks are recruits.
    [2019, draft(2019, [pick(2014, 1), pick(2016, 2), pick(2018, 3), pick(777, 4), pick(null, 5), pick(2015, 6, false)])],
    // 2020 draws on 2015-2019, and 2019 is not stored: its picks say nothing about the link.
    [2020, draft(2020, [pick(9001, 1), pick(9002, 2)])],
  ])

  it('counts only the fully fed draft, against every stored class', () => {
    expect(recruitLinkCheck({ classes, drafts, draftYears: [2019, 2020] })).toEqual({ draftYears: [2019], collegePicksInWindow: 4, matchedToRecruit: 3, matchRate: 0.75 })
  })

  it('is null when no draft has its whole feeder window stored', () => {
    expect(recruitLinkCheck({ classes, drafts, draftYears: [2020] })).toBeNull()
  })

  it('a class with no ids does not feed a draft', () => {
    const noIds = new Map(classes)
    noIds.set(2016, recruitClass(2016, [{ athleteId: null, name: 'R', position: 'G', nationalRank: 1 }]))
    expect(recruitLinkCheck({ classes: noIds, drafts, draftYears: [2019] })).toBeNull()
  })
})

describe('stored recruiting rows', () => {
  it('keeps only rows in the stored shape and never coerces one', () => {
    const parsed = parseStoredRecruitClass({
      classYear: 2019, fetchedAt: 'x', source: 's',
      recruits: [
        { athleteId: 1, name: 'A', position: 'G', nationalRank: 3 },
        { athleteId: 2, name: 'B', position: 'Guard', nationalRank: 3 },
        { athleteId: '3', name: 'C', position: 'F', nationalRank: 3 },
        { athleteId: null, name: 'D', position: null, nationalRank: null },
        { athleteId: 5, name: 'E', position: 'C', nationalRank: 0 },
      ],
    })
    expect(parsed?.recruits.map((r) => r.name)).toEqual(['A', 'D'])
    expect(parseStoredRecruitClass({ classYear: 2019 })).toBeNull()
  })
})
