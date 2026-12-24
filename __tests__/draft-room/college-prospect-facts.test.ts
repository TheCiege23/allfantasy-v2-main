import { describe, expect, it } from 'vitest'

import { applyPoolSort, defaultSortDirectionForKey, sortKeyForColumn, sortValueForKey } from '@/components/app/draft-room/SleeperPoolSort'
import { getPositionFilterOptionsForSport } from '@/lib/draft-room'
import { compareDraftEntriesByStableRank } from '@/lib/draft-room/adp-ordering'
import {
  collegeClassSortValue,
  collegeProspectFactLabels,
  formatNbaDraftChance,
  formatRecruitRank,
  hasCollegeProspectFacts,
  isCollegeBasketballBoard,
  nbaDraftChanceTitle,
} from '@/lib/draft-room/collegeProspectFacts'
import { buildSleeperPoolTableLayout, PROSPECT_COLUMNS } from '@/lib/draft-room/sleeperPoolTableLayout'

/**
 * A devy league's college basketball board. It listed by recruiting rank alone, which put a top-ten recruit of
 * four years ago (passed over in three drafts) above this year's sophomores, and tied ranks fell to the name.
 * The list itself showed neither figure, so nothing on screen explained the order, and four of its five position
 * filters could not match a single player.
 */

type Prospect = {
  name: string
  position: string
  team: string
  adp?: number | null
  recruitingRank?: number | null
  draftOutlookPct?: number | null
  draftOutlookFloor?: boolean
  classYearLabel?: string | null
}
const prospect = (name: string, recruitingRank: number | null, draftOutlookPct: number | null, extra: Partial<Prospect> = {}): Prospect => ({
  name, position: 'G', team: 'DUKE', recruitingRank, draftOutlookPct, ...extra,
})
const serverOrder = (entries: Prospect[]) =>
  entries.map((entry, index) => ({ entry, index })).sort((a, b) => compareDraftEntriesByStableRank(a.entry, b.entry, a.index, b.index)).map((x) => x.entry.name)
const roomOrder = (entries: Prospect[]) =>
  applyPoolSort(entries as never[], { key: 'adp', direction: 'asc' }, 'NBA').map((p: { name: string }) => p.name)

const BOARD: Prospect[] = [
  prospect('Old Top Ten', 4, 6.5, { classYearLabel: 'Senior' }),
  prospect('Abe Unranked', null, null),
  prospect('Young Thirtieth', 30, 18.9, { classYearLabel: 'Sophomore' }),
  prospect('Young Top Ten', 6, 18.9, { classYearLabel: 'Sophomore', draftOutlookFloor: true }),
  prospect('Ranked No Figure', 2, null),
]
const EXPECTED = ['Young Top Ten', 'Young Thirtieth', 'Old Top Ten', 'Ranked No Figure', 'Abe Unranked']

describe('a devy basketball board lists the likelier draftee first, then the better recruit', () => {
  it('server order', () => {
    expect(serverOrder(BOARD)).toEqual(EXPECTED)
  })

  it("the room's list: the same order", () => {
    expect(roomOrder(BOARD)).toEqual(EXPECTED)
  })

  it('control: by rank alone the senior passed over in three drafts was listed above both sophomores', () => {
    const rankOnly = BOARD.map((p) => ({ ...p, draftOutlookPct: null }))
    expect(serverOrder(rankOnly)).toEqual(['Ranked No Figure', 'Old Top Ten', 'Young Top Ten', 'Young Thirtieth', 'Abe Unranked'])
  })

  it('equal figures fall to the rank, and equal ranks to the name', () => {
    const tied = [prospect('Zed Twelfth', 12, 10), prospect('Bo Twelfth', 12, 10), prospect('Al Ninth', 9, 10)]
    expect(serverOrder(tied)).toEqual(['Al Ninth', 'Bo Twelfth', 'Zed Twelfth'])
    expect(roomOrder(tied)).toEqual(['Al Ninth', 'Bo Twelfth', 'Zed Twelfth'])
  })

  it('never outranks an ADP, and a zero or junk figure is no figure', () => {
    expect(serverOrder([prospect('Big Figure', 1, 90), prospect('Has Adp', null, null, { adp: 40 })])).toEqual(['Has Adp', 'Big Figure'])
    expect(serverOrder([prospect('Abe Zero', 5, 0), prospect('Bo Junk', 3, Number.NaN), prospect('Cy Real', 200, 2.1)])).toEqual(['Cy Real', 'Bo Junk', 'Abe Zero'])
  })
})

describe('what the list shows about a prospect', () => {
  it('the draft chance: whole percent, "+" for a floor, never a rounded zero', () => {
    expect(formatNbaDraftChance(18.9)).toBe('19%')
    expect(formatNbaDraftChance(18.9, true)).toBe('19%+')
    expect(formatNbaDraftChance(2.1)).toBe('2%')
    expect(formatNbaDraftChance(0.4)).toBe('<1%')
    expect(formatNbaDraftChance(null)).toBeNull()
    expect(formatNbaDraftChance(0)).toBeNull()
  })

  it('the tooltip says what the figure is, and that a floor is a lower group\'s', () => {
    expect(nbaDraftChanceTitle('Cy Real', 18.9)).toContain('about a 19% chance of being picked in the NBA drafts he has left')
    expect(nbaDraftChanceTitle('Cy Real', 18.9, true)).toContain('at least a 19% chance')
    expect(nbaDraftChanceTitle('Cy Real', 18.9, true)).toContain('next rank group down')
    expect(nbaDraftChanceTitle('Cy Real', null)).toContain('no measured NBA draft chance')
  })

  it('the recruiting rank', () => {
    expect(formatRecruitRank(12)).toBe('#12')
    expect(formatRecruitRank(null)).toBeNull()
    expect(formatRecruitRank(0)).toBeNull()
  })

  it("the phone card's facts, in reading order", () => {
    expect(collegeProspectFactLabels({ recruitingRank: 12, draftOutlookPct: 18.9, draftOutlookFloor: true })).toEqual(['#12 recruit', '19%+ NBA draft chance'])
    expect(collegeProspectFactLabels({ recruitingRank: 150, draftOutlookPct: null })).toEqual(['#150 recruit'])
    expect(collegeProspectFactLabels({})).toEqual([])
  })

  it('says whether a row has anything to show', () => {
    expect(hasCollegeProspectFacts({ recruitingRank: 12 })).toBe(true)
    expect(hasCollegeProspectFacts({ draftOutlookPct: 3 })).toBe(true)
    expect(hasCollegeProspectFacts({ classYearLabel: 'Senior' })).toBe(false)
  })
})

describe("the desktop table's prospect columns", () => {
  const keys = (extras?: Parameters<typeof buildSleeperPoolTableLayout>[2]) => buildSleeperPoolTableLayout('NBA', undefined, { hideAfAdp: true, ...extras }).columns.map((c) => c.key)

  it('follow ADP, in the order the board is sorted by', () => {
    const cols = keys({ prospectColumns: true })
    expect(cols.slice(0, 6)).toEqual(['actions', 'rk', 'player', 'adp', 'draftChance', 'recruitRank'])
    expect(cols[6]).toBe('classYear')
    expect(PROSPECT_COLUMNS.map((c) => c.label)).toEqual(['NBA DRAFT', 'RECRUIT', 'CLASS'])
  })

  it('control: no other board gets them, and the table is no wider there', () => {
    expect(keys()).not.toContain('draftChance')
    expect(keys()).not.toContain('recruitRank')
    expect(keys()).not.toContain('classYear')
    const without = buildSleeperPoolTableLayout('NBA', undefined, { hideAfAdp: true }).minWidth
    const withThem = buildSleeperPoolTableLayout('NBA', undefined, { hideAfAdp: true, prospectColumns: true }).minWidth
    expect(withThem - without).toBe(PROSPECT_COLUMNS.reduce((sum, c) => sum + c.width, 0))
  })

  it('each sorts by its own value: best rank first, freshman first, likeliest first', () => {
    const p = prospect('Cy Real', 12, 18.9, { classYearLabel: 'Junior' })
    expect(sortKeyForColumn('draftChance', 'NBA')).toBe('draftChance')
    expect(sortValueForKey(p as never, 'draftChance', 'NBA')).toBe(18.9)
    expect(sortValueForKey(p as never, 'recruitRank', 'NBA')).toBe(12)
    expect(sortValueForKey(p as never, 'classYear', 'NBA')).toBe(3)
    expect(defaultSortDirectionForKey('draftChance')).toBe('desc')
    expect(defaultSortDirectionForKey('recruitRank')).toBe('asc')
    expect(defaultSortDirectionForKey('classYear')).toBe('asc')
    expect(collegeClassSortValue('freshman')).toBe(1)
    expect(collegeClassSortValue('Graduate')).toBeNull()
  })
})

describe('position filters on a college basketball board', () => {
  const college = (position: string) => ({ position, isDevy: true })
  const pro = (position: string) => ({ position, isDevy: false, poolType: 'pro' })
  const values = (sport: string) => getPositionFilterOptionsForSport(sport, 'standard').map((o) => String(o.value))

  it('an NBA league whose board is all college prospects', () => {
    expect(isCollegeBasketballBoard('NBA', [college('G'), college('F'), college('C')])).toBe(true)
    expect(isCollegeBasketballBoard('nba', [{ position: 'G', poolType: 'college' }])).toBe(true)
  })

  it('not a mixed board, an empty one, or another sport', () => {
    expect(isCollegeBasketballBoard('NBA', [college('G'), pro('PG')])).toBe(false)
    expect(isCollegeBasketballBoard('NBA', [])).toBe(false)
    expect(isCollegeBasketballBoard('NFL', [college('QB')])).toBe(false)
  })

  it('there the filters are G, F and C, which every college player matches one of', () => {
    const ncaab = values('NCAAB')
    for (const p of ['All', 'G', 'F', 'C']) expect(ncaab).toContain(p)
    for (const p of ['PG', 'SG', 'SF', 'PF']) expect(ncaab).not.toContain(p)
  })

  it('control: the NBA filters name four positions no college player is listed at', () => {
    const nba = values('NBA')
    for (const p of ['PG', 'SG', 'SF', 'PF']) expect(nba).toContain(p)
    expect(nba).not.toContain('G')
    expect(nba).not.toContain('F')
  })
})
