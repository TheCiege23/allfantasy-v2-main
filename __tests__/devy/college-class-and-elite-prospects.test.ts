/**
 * College prospects in a trade, step 3 of the trade engine audit (2026-12-22).
 *
 * MEASURED IN PRODUCTION: 1,755 of 1,773 college skill players were stored as freshmen who cannot be drafted until 2029,
 * because the roster feed says `year: 1` for nearly everyone; the season production the price leans on was null for all of
 * them, because nothing wrote it; and the wait was counted from the season instead of the next draft. So a junior months
 * from the NFL was priced three years away, and the best player in college like a late-round pick.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  roster: [] as Array<Record<string, unknown>>,
  recruits: {} as Record<number, Array<Record<string, unknown>>>,
  ppa: {} as Record<number, Array<Record<string, unknown>>>,
  existing: [] as Array<Record<string, unknown>>,
  upsert: vi.fn(async (_: unknown) => ({})),
  update: vi.fn(async (_: unknown) => ({})),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/cfb-player-data', async (load) => ({
  ...(await load<object>()),
  hasCfbdApiKey: () => true,
  getCFBTeamRosterResult: vi.fn(async () => ({ ok: true, data: h.roster })),
  getCFBRecruits: vi.fn(async (year: number) => h.recruits[year] ?? []),
  getCFBPlayerUsage: vi.fn(async () => []),
  getCFBPlayerPPA: vi.fn(async (year: number) => h.ppa[year] ?? []),
  getCFBPlayerWEPAPassing: vi.fn(async () => []),
  getCFBPlayerWEPARushing: vi.fn(async () => []),
}))
vi.mock('@/lib/prisma', () => ({ prisma: { devyPlayer: { upsert: h.upsert, update: h.update, findFirst: vi.fn(async ({ where }: { where: { normalizedName: string; school: string } }) => h.existing.find((p) => p.normalizedName === where.normalizedName && p.school === where.school) ?? null) } } }))

import { collegeClassFor, recruitClassIndex, rosterYearsBelievable } from '@/lib/devy/collegeClassYear'
import { ingestCFBDRosters, ingestCFBDUsageAndPPA, TOP_CFB_TEAMS } from '@/lib/devy-classification'
import { devyOptionValue, draftsToWait } from '@/lib/devy/devyOptionValue'
import { projectDevyOutlook } from '@/lib/trade-intel/devyOutlook'
import { rookieFirstsFromChart } from '@/lib/devy/rookieFirsts'
import { applyDevyPricing, devyBasisNotes, devyPickBoard, DEVY_BASIS_NOTE, eliteProspectPick, heldDevyOptionValue, qbShareFor, type HeldDevyPlayer } from '@/lib/decision-os/trade/leagueAssetRules'

const TEAM = TOP_CFB_TEAMS[0]!
const norm = (s: string) => s.toLowerCase()
const recruit = (athleteId: number | null, name: string, year: number, committedTo: string | null = TEAM, recruitType = 'HighSchool') => ({ athleteId, name, year, committedTo, recruitType })
const rosterRow = (id: string, fullName: string, year: number | null, position = 'WR') => ({ id, fullName, position, year, height: 74, weight: 200, team: TEAM })

beforeEach(() => {
  h.roster = []; h.recruits = {}; h.ppa = {}; h.existing = []
  h.upsert.mockClear(); h.update.mockClear()
})

describe('his class comes from the year he signed', () => {
  const index = recruitClassIndex([
    recruit(1, 'Junior Star', 2024), recruit(2, 'Freshman', 2026), recruit(3, 'Fifth Year', 2022),
    recruit(null, 'No Id', 2025), recruit(null, 'Two Of Him', 2024), recruit(null, 'Two Of Him', 2026),
    recruit(9, 'Juco Man', 2026, TEAM, 'JUCO'),
  ], norm)
  const at = (id: string | null, name: string, feedYear: number | null = 1, feedBelievable = false) =>
    collegeClassFor({ player: { id, normalizedName: norm(name), school: TEAM, feedYear }, index, feedBelievable, season: 2026 })

  it('a 2024 signee is a junior who can enter the 2027 draft, whatever the feed says', () => {
    expect(at('1', 'Junior Star')).toEqual({ classYear: 3, draftEligibleYear: 2027 })
    expect(at('2', 'Freshman')).toEqual({ classYear: 1, draftEligibleYear: 2029 })
    // Never a draft already held, however long he has been there.
    expect(at('3', 'Fifth Year')).toEqual({ classYear: 5, draftEligibleYear: 2027 })
  })
  it('falls back to his name at his school, and refuses a name two signees share', () => {
    expect(at('77', 'No Id')).toEqual({ classYear: 2, draftEligibleYear: 2028 })
    expect(at('78', 'Two Of Him')).toEqual({ classYear: null, draftEligibleYear: null })
  })
  it('does not count a junior-college signing as leaving high school', () => {
    expect(at('9', 'Juco Man')).toEqual({ classYear: null, draftEligibleYear: null })
  })
  it('uses the roster feed only when it is believable, and never invents a freshman', () => {
    expect(rosterYearsBelievable([1, 1, 1, 1, 1, 1, 1, 1, 1, 2])).toBe(false)
    expect(rosterYearsBelievable([1, 1, 2, 2, 3, 3, 4])).toBe(true)
    expect(at('50', 'Unknown', 1, false)).toEqual({ classYear: null, draftEligibleYear: null })
    expect(at('50', 'Unknown', 1, true)).toEqual({ classYear: 1, draftEligibleYear: 2029 })
    expect(at('50', 'Unknown', 3, false)).toEqual({ classYear: 3, draftEligibleYear: 2027 })
  })

  it('the import writes the signed class over the feed’s, and leaves the stored one alone when no class can be read', async () => {
    h.roster = [rosterRow('1', 'Junior Star', 1), ...Array.from({ length: 9 }, (_, i) => rosterRow(String(20 + i), `Filler ${i}`, 1))]
    h.recruits = { 2024: [recruit(1, 'Junior Star', 2024)] }
    await ingestCFBDRosters(2026, { teams: [TEAM] })
    const first = h.upsert.mock.calls[0]![0] as { create: object; update: object }
    expect(first.create).toMatchObject({ classYear: 3, classYearLabel: 'JR', draftEligibleYear: 2027 })
    expect(first.update).toMatchObject({ classYear: 3, classYearLabel: 'JR', draftEligibleYear: 2027 })
    h.upsert.mockClear()
    h.recruits = {}
    await ingestCFBDRosters(2026, { teams: [TEAM] })
    expect((h.upsert.mock.calls[0]![0] as { update: object }).update).not.toHaveProperty('classYear')
  })
})

describe('his best season is saved', () => {
  it('writes the season total, the better of two years, and never replaces a bigger one', async () => {
    h.existing = [{ id: 'd1', cfbdId: '1', name: 'Junior Star', normalizedName: 'junior star', school: TEAM, position: 'WR', ppaSeasonTotal: null }]
    h.ppa = {
      2026: [{ id: 1, name: 'Junior Star', team: TEAM, totalPPAAll: 40, averagePPAAll: 0.5 }],
      2025: [{ id: 1, name: 'Junior Star', team: 'Elsewhere', totalPPAAll: 72, averagePPAAll: 0.7 }],
    }
    await ingestCFBDUsageAndPPA(2026)
    expect(h.update.mock.calls.map((c) => (c[0] as { data: object }).data)).toContainEqual(expect.objectContaining({ ppaSeasonTotal: 72 }))
    h.update.mockClear()
    h.existing = [{ ...h.existing[0]!, ppaSeasonTotal: 90 }]
    await ingestCFBDUsageAndPPA(2026)
    expect(h.update).toHaveBeenCalled()
    for (const call of h.update.mock.calls) expect((call[0] as { data: object }).data).not.toHaveProperty('ppaSeasonTotal')
  })
  it('a player who has not played this season keeps last season’s total', async () => {
    h.existing = [{ id: 'd2', cfbdId: '2', name: 'Hurt Star', normalizedName: 'hurt star', school: TEAM, position: 'RB', ppaSeasonTotal: null }]
    h.ppa = { 2025: [{ id: 2, name: 'Hurt Star', position: 'RB', team: TEAM, totalPPAAll: 55 }] }
    await ingestCFBDUsageAndPPA(2026)
    expect(h.update.mock.calls.map((c) => (c[0] as { data: object }).data)).toContainEqual(expect.objectContaining({ ppaSeasonTotal: 55 }))
  })
})

describe('the wait is counted from the next draft', () => {
  it('a player who can enter the next draft waits for nothing, on both devy scales', () => {
    expect([2025, 2027, 2028, 2029, null].map((y) => draftsToWait(y, 2026))).toEqual([0, 0, 1, 2, null])
    const at = (draftEligibleYear: number) => devyOptionValue({ position: 'WR', recruitingStars: 4, recruitingComposite: 0.96, draftEligibleYear, currentSeason: 2026 })
    expect(at(2027).horizonDiscount).toBe(1)
    expect(at(2028).value).toBe(Math.round(at(2027).value! * 0.75))
    expect(projectDevyOutlook({ player: { recruitingComposite: 0.96 }, draftEligibleYear: 2027, currentSeason: 2026 }).horizonYears).toBe(0)
  })
})

/** The first-round rows of the stored superflex 12-team chart on 2026-12-22. */
const CHART = [['2027 1st', 2898], ['2027 1st (Early)', 5200], ['2027 1st (Mid)', 3424], ['2027 1st (Late)', 2704], ['2027 2nd (Early)', 2229], ['2028 1st', 2374], ['2029 1st', 1998]]
  .map(([name, value]) => ({ player: { name: name as string, position: 'PICK' }, value: value as number }))
const rookieFirsts = rookieFirstsFromChart(CHART)
const SMITH: HeldDevyPlayer = { devyPlayerId: 'js', name: 'Elite Receiver', position: 'WR', ppaSeasonTotal: 90, recruitingComposite: 0.9995, recruitingStars: 5, recruitingRanking: 1, draftEligibleYear: 2027, rookieFirsts }

describe('an elite prospect is priced as a first-round pick', () => {
  it('reads each draft’s first from the chart, and splits a later year the way the next one is split', () => {
    expect(rookieFirsts.get(2027)).toEqual({ early: 5200, mid: 3424 })
    expect(rookieFirsts.get(2028)).toEqual({ early: Math.round((2374 * 5200) / 2898), mid: Math.round((2374 * 3424) / 2898) })
    expect(rookieFirstsFromChart([]).size).toBe(0)
  })
  it('a proven top-five recruit is an early first; another proven five-star is a middle one', () => {
    expect(heldDevyOptionValue(SMITH, 2026)).toMatchObject({ value: 5200, elite: true, basis: expect.stringMatching(/#1 in the country.*early first-round rookie pick in 2027/) })
    expect(heldDevyOptionValue({ ...SMITH, recruitingRanking: 22 }, 2026)).toMatchObject({ value: 3424, elite: true })
    // Two drafts away he is that year's first, which already costs less.
    expect(heldDevyOptionValue({ ...SMITH, draftEligibleYear: 2029 }, 2026).value).toBeLessThan(5200)
  })
  it('hype alone, one good year alone, or no production on file is not enough', () => {
    for (const change of [{ ppaSeasonTotal: null }, { ppaSeasonTotal: 5 }, { recruitingComposite: 0.95 }, { draftEligibleYear: null }, { sport: 'NCAAB' }]) {
      expect(eliteProspectPick({ ...SMITH, ...change }, 2026), JSON.stringify(change)).toBeNull()
    }
    // With no chart on file he keeps the cohort price, never nothing.
    const { rookieFirsts: _gone, ...noChart } = SMITH
    expect(heldDevyOptionValue(noChart, 2026).value).toBeGreaterThan(0)
    expect(heldDevyOptionValue(noChart, 2026).elite).toBeUndefined()
  })
  it('the grade says who and why, and drops the odds sentence when it describes nobody', () => {
    const line = { name: 'Elite Receiver', position: 'WR', marketValue: null, unpriced: true } as never
    const asset = { name: 'Elite Receiver', type: 'player', value: 0, assetValue: {}, unpriced: true } as never
    const out = applyDevyPricing({ inputs: [], lines: [line], priced: [asset], held: [SMITH], currentSeason: 2026, optionScale: 1.1 })
    expect(out).toMatchObject({ elite: ['Elite Receiver'], devyPriced: 1 })
    expect(out.priced[0]!.value).toBe(5720)
    expect(devyBasisNotes(out)).toEqual([expect.stringMatching(/^Elite Receiver is priced as a first-round rookie pick: he was a five-star recruit and has produced/)])
    expect(devyBasisNotes({ devyPriced: 2, elite: ['Elite Receiver'], floored: [] })[0]).toBe(DEVY_BASIS_NOTE)
    expect(devyBasisNotes({ devyPriced: 0 })).toEqual([])
  })
})

describe('a college quarterback in a one-QB league', () => {
  it('keeps only his share of the superflex price, and nobody else is touched', () => {
    expect([qbShareFor('QB', 0.4), qbShareFor('WR', 0.4), qbShareFor('QB', undefined), qbShareFor('QB', 0)]).toEqual([0.4, 1, 1, 1])
    const qb: HeldDevyPlayer = { ...SMITH, devyPlayerId: 'q', name: 'Elite Passer', position: 'QB', ppaSeasonTotal: 200 }
    const superflex = devyPickBoard([qb, SMITH], 2026)
    const oneQb = devyPickBoard([qb, SMITH], 2026, 0.4)
    expect(superflex).toEqual([5200, 5200])
    expect(oneQb).toEqual([5200, 2080])
  })
})
