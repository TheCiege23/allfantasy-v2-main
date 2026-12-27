/** A player's stats link follows his birth date, not his name. Cases are real ones from 2026-12-27. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_REPAIRS_PER_RUN, planStatsLinkRepairs, repairNflStatsLinks, type LinkRow, type RiRecord } from '@/lib/player-match/nflStatsLinkRepair'
import { isDifferentBirthDate } from '@/lib/player-match/sleeperIdentitySync'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

const TODAY = new Date('2026-12-26T06:00:00Z')
const SEPTEMBER = new Date('2026-09-17T06:00:00Z')
const link = (id: string, sleeperId: string | null, rollingInsightsId: string, position: string, currentTeam: string): LinkRow =>
  ({ id, sleeperId, rollingInsightsId, position, currentTeam })
const ri = (externalId: string, name: string, dob: string | null, updatedAt = TODAY): RiRecord => ({ externalId, name, dob, updatedAt })

const KALEB = {
  links: [link('a', '12504', '3122', 'G', 'PIT'), link('b', null, '8793', 'RB', 'GB')],
  sleeper: [{ sleeperId: '12504', name: 'Kaleb Johnson', dob: '2003-08-14' }],
  ri: [ri('3122', 'Kaleb Johnson', '1993-02-22'), ri('8793', 'Kaleb Johnson', '2003-08-14')],
}
const GAINWELL = {
  links: [link('a', '7567', '9601', 'RB', 'TB'), link('b', null, '6383', 'RB', 'TB')],
  sleeper: [{ sleeperId: '7567', name: 'Kenny Gainwell', dob: '1999-03-14' }],
  ri: [ri('9601', 'Kenny Gainwell', '1999-03-14', SEPTEMBER), ri('6383', 'Kenny Gainwell', '1999-03-14')],
}
const moves = (input: Parameters<typeof planStatsLinkRepairs>[0]) =>
  planStatsLinkRepairs(input).repairs.map((r) => [r.sleeperId, r.fromRiId, r.toRiId, r.reason])

describe('which links move', () => {
  it('moves a player off a namesake with another birth date', () => {
    expect(moves(KALEB)).toEqual([['12504', '3122', '8793', 'wrong_person']])
  })

  it('moves a player off his own record once it has left the feed', () => {
    expect(moves(GAINWELL)).toEqual([['7567', '9601', '6383', 'abandoned_record']])
  })

  it('leaves a correct link alone when the spare copy is the abandoned one', () => {
    expect(moves({ ...GAINWELL, links: [link('a', '7567', '6383', 'RB', 'TB'), link('b', null, '9601', 'RB', 'TB')] })).toEqual([])
  })

  it('leaves two current records of one player alone: neither is wrong', () => {
    expect(moves({ ...GAINWELL, ri: GAINWELL.ri.map((r) => ({ ...r, updatedAt: TODAY })) })).toEqual([])
  })

  it('leaves a birth date typo alone when no record matches exactly', () => {
    expect(moves({ ...KALEB, ri: [KALEB.ri[0]!, ri('8793', 'Kaleb Johnson', '2003-08-15')] })).toEqual([])
    expect(moves({ ...KALEB, ri: [ri('3122', 'Kaleb Johnson', null), KALEB.ri[1]!] })).toEqual([])
    expect(moves({ ...KALEB, sleeper: [{ ...KALEB.sleeper[0]!, dob: 'S' }] })).toEqual([])
  })

  it('needs the same name as well as the same birth date', () => {
    expect(moves({ ...KALEB, ri: [KALEB.ri[0]!, ri('8793', 'Somebody Else', '2003-08-14')] })).toEqual([])
  })

  it('never takes a record already joined to another Sleeper player, and says so', () => {
    const plan = planStatsLinkRepairs({ ...KALEB, links: [KALEB.links[0]!, link('b', '999', '8793', 'RB', 'GB')] })
    expect(plan.repairs).toEqual([])
    expect(plan.needsReview).toHaveLength(1)
  })

  it('takes the current record when he has two, and refuses to guess between two current ones', () => {
    const third = link('c', null, '9582', 'RB', 'GB')
    const two = (updatedAt: Date) => ({ ...KALEB, links: [...KALEB.links, third], ri: [...KALEB.ri, ri('9582', 'Kaleb Johnson', '2003-08-14', updatedAt)] })
    expect(moves(two(SEPTEMBER))).toEqual([['12504', '3122', '8793', 'wrong_person']])
    expect(moves(two(TODAY))).toEqual([])
    expect(planStatsLinkRepairs(two(TODAY)).needsReview).toHaveLength(1)
  })
})

describe('writing the move', () => {
  const rows = new Map<string, LinkRow & { sport: string }>()
  const updateMany = vi.fn(async ({ where, data }: { where: Partial<LinkRow>; data: Partial<LinkRow> }) => {
    const row = rows.get(where.id!)
    if (!row || Object.entries(where).some(([k, v]) => row[k as keyof LinkRow] !== v)) return { count: 0 }
    if (data.rollingInsightsId && [...rows.values()].some((r) => r.id !== row.id && r.rollingInsightsId === data.rollingInsightsId)) throw new Error('unique constraint')
    Object.assign(row, data)
    return { count: 1 }
  })
  const db = {
    playerIdentityMap: { findMany: vi.fn(async () => [...rows.values()].map((r) => ({ ...r }))), updateMany },
    sportsPlayer: {
      findMany: vi.fn(async ({ where }: { where: { source: string } }) =>
        where.source === 'sleeper' ? [{ externalId: 'sleeper:12504', name: 'Kaleb Johnson', dob: '2003-08-14' }] : KALEB.ri),
    },
    $transaction: async (run: (tx: unknown) => Promise<void>) => run({ playerIdentityMap: { updateMany } }),
  }
  beforeEach(() => {
    vi.clearAllMocks()
    rows.clear()
    for (const l of KALEB.links) rows.set(l.id, { ...l, sport: 'NFL' })
  })

  it('trades the stats side of the two rows and leaves the Sleeper id where it was', async () => {
    const out = await repairNflStatsLinks(db as never, { write: true })
    expect(out).toMatchObject({ planned: 1, written: 1, repairs: ['Kaleb Johnson 12504 3122>8793 wrong_person'], errors: [] })
    expect(rows.get('a')).toMatchObject({ sleeperId: '12504', rollingInsightsId: '8793', position: 'RB', currentTeam: 'GB' })
    expect(rows.get('b')).toMatchObject({ sleeperId: null, rollingInsightsId: '3122', position: 'G', currentTeam: 'PIT' })
    // Settled: a second run finds nothing.
    expect((await repairNflStatsLinks(db as never, { write: true })).planned).toBe(0)
  })

  it('only lists the moves when not asked to write', async () => {
    expect(await repairNflStatsLinks(db as never, { write: false })).toMatchObject({ planned: 1, written: 0 })
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('refuses a row another job changed after it was read', async () => {
    db.playerIdentityMap.findMany.mockResolvedValueOnce(KALEB.links.map((l) => ({ ...l })))
    rows.get('b')!.sleeperId = '999'
    const out = await repairNflStatsLinks(db as never, { write: true })
    expect(out).toMatchObject({ written: 0 })
    expect(out.errors).toHaveLength(1)
  })

  it('changes nothing when far more links look wrong than ever should', async () => {
    const n = MAX_REPAIRS_PER_RUN + 1
    const many = Array.from({ length: n }, (_, i) => i)
    const name = (i: number) => `Player ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`
    db.playerIdentityMap.findMany.mockResolvedValueOnce(many.flatMap((i) => [link(`a${i}`, `s${i}`, `x${i}`, 'G', 'PIT'), link(`b${i}`, null, `y${i}`, 'RB', 'GB')]))
    db.sportsPlayer.findMany.mockImplementation(async ({ where }: { where: { source: string } }) => (where.source === 'sleeper'
      ? many.map((i) => ({ externalId: `sleeper:s${i}`, name: name(i), dob: '2003-08-14' }))
      : many.flatMap((i) => [ri(`x${i}`, name(i), '1993-02-22'), ri(`y${i}`, name(i), '2003-08-14')])) as never)
    const out = await repairNflStatsLinks(db as never, { write: true })
    expect(out).toMatchObject({ planned: n, written: 0 })
    expect(out.errors).toHaveLength(1)
    expect(updateMany).not.toHaveBeenCalled()
  })
})

describe('isDifferentBirthDate', () => {
  it('refuses a namesake born in another year, not a typo or an unknown', () => {
    expect(isDifferentBirthDate('1993-02-22', '2003-08-14')).toBe(true)
    expect(isDifferentBirthDate('1991-12-17', '1991-12-27')).toBe(false)
    expect(isDifferentBirthDate(null, '2003-08-14')).toBe(false)
    expect(isDifferentBirthDate('S', '2003-08-14')).toBe(false)
  })
})
