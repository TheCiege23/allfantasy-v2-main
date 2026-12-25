/**
 * A drafted college prospect's NBA player, by ESPN id (lib/devy/nbaProLink.ts), what it refuses, and the roster a
 * promotion writes (lib/league/collegePro/collegeRosterData.ts, lib/devy/promotion/proRosterSpace.ts).
 *
 * The whole path, in PostgreSQL, is __tests__/devy/nba-devy-draft-db.test.ts.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assertNotHeldNbaRookie, heldNbaRookies, resolveNbaProLinks } from '@/lib/devy/nbaProLink'
import { resolveNflProLinks } from '@/lib/devy/nflProLink'
import { proRosterSpace } from '@/lib/devy/promotion/proRosterSpace'
import { withCollegePlayerPromoted, withCollegePlayerRestored, withoutCollegePlayer } from '@/lib/league/collegePro/collegeRosterData'

type Identity = { sport: string; espnId: string | null; rollingInsightsId: string | null; canonicalName: string }
type Right = { leagueId: string; rosterId: string; devyPlayerId: string; state: string; promotedProPlayerId: string | null }
type Player = { id: string; name: string; sport: string; draftStatus: string | null; devyEligible: boolean }

/** Answers the real `where` clauses, so a query that forgot its sport or its state would show here. */
function fakeDb(input: { identities?: Identity[]; rights?: Right[]; players?: Player[] }) {
  return {
    playerIdentityMap: {
      findMany: async ({ where }: any) => (input.identities ?? []).filter((r) => r.sport === where.sport && where.espnId.in.includes(r.espnId)),
    },
    devyRights: {
      findMany: async ({ where }: any) => (input.rights ?? []).filter((r) =>
        r.leagueId === where.leagueId && where.state.in.includes(r.state) && r.devyPlayerId.startsWith(where.devyPlayerId.startsWith)),
    },
    devyPlayer: {
      findMany: async ({ where }: any) => (input.players ?? []).filter((p) =>
        where.id.in.includes(p.id) && p.sport === where.sport && where.draftStatus.in.includes(p.draftStatus) && p.devyEligible === where.devyEligible),
    },
  } as never
}
const nba = (espnId: string, name: string, ri: string | null = `ri-${espnId}`): Identity => ({ sport: 'NBA', espnId, rollingInsightsId: ri, canonicalName: name })
const prospect = (id: string, name: string) => ({ id: `espn:ncaab:${id}`, name })

describe('resolveNbaProLinks', () => {
  it('finds his NBA player by ESPN id and answers with the id our rosters use', async () => {
    const r = await resolveNbaProLinks(fakeDb({ identities: [nba('501', 'Sam Rivers')] }), [prospect('501', 'Sam Rivers')])
    expect([...r.proIdByProspect]).toEqual([['espn:ncaab:501', 'ri-501']])
    expect(r.refused.size).toBe(0)
  })

  it('a "Jr." on one side is the same man', async () => {
    const r = await resolveNbaProLinks(fakeDb({ identities: [nba('501', 'Sam Rivers Jr.')] }), [prospect('501', 'Sam Rivers')])
    expect(r.proIdByProspect.get('espn:ncaab:501')).toBe('ri-501')
  })

  it.each([
    ['no NBA row carries his id', [], 'no_nba_player'],
    ['only his college row does', [{ ...nba('501', 'Sam Rivers'), sport: 'NCAAB' }], 'no_nba_player'],
    ['somebody with his name has another id', [nba('777', 'Sam Rivers')], 'no_nba_player'],
    ['the id is on a man with another name', [nba('501', 'Tyler Brooks')], 'name_differs'],
    ['two NBA rows carry the id', [nba('501', 'Sam Rivers', 'a'), nba('501', 'Sam Rivers', 'b')], 'more_than_one'],
    ['the NBA row has no roster id', [nba('501', 'Sam Rivers', null)], 'no_roster_id'],
  ] as const)('refuses when %s', async (_why, identities, reason) => {
    const r = await resolveNbaProLinks(fakeDb({ identities: [...identities] }), [prospect('501', 'Sam Rivers')])
    expect(r.proIdByProspect.size).toBe(0)
    expect(r.refused.get('espn:ncaab:501')).toBe(reason)
  })

  it('leaves a football or hand-made devy id alone', async () => {
    const r = await resolveNbaProLinks(fakeDb({ identities: [nba('501', 'Sam Rivers')] }), [{ id: '501', name: 'Sam Rivers' }, { id: 'espn:ncaab:501x', name: 'Sam Rivers' }])
    expect([r.proIdByProspect.size, r.refused.size]).toEqual([0, 0])
  })
})

describe('resolveNflProLinks', () => {
  type Nfl = { sport: string; sleeperId: string; canonicalName: string }
  const known = (rows: Nfl[]) => ({
    playerIdentityMap: { findMany: async ({ where }: any) => rows.filter((r) => r.sport === where.sport && where.sleeperId.in.includes(r.sleeperId)) },
  }) as never
  const nfl = (sleeperId: string, canonicalName: string, sport = 'NFL') => ({ sport, sleeperId, canonicalName })
  const college = (id: string, name: string, sleeperId: string | null) => ({ id, name, sleeperId })

  it('takes the Sleeper id the daily classification stored on him, checked against the NFL player it names', async () => {
    const r = await resolveNflProLinks(known([nfl('9001', 'Reggie Miles Jr.')]), [college('cfb-1', 'Reggie Miles', '9001')])
    expect([...r.proIdByProspect]).toEqual([['cfb-1', '9001']])
    expect(r.refused.size).toBe(0)
  })

  it.each([
    ['no Sleeper id is stored', [nfl('9001', 'Reggie Miles')], [college('a', 'Reggie Miles', null)], 'no_nfl_player'],
    ['we know no player by that id', [], [college('a', 'Reggie Miles', '9001')], 'no_nfl_player'],
    ['the id is another sport’s', [nfl('9001', 'Reggie Miles', 'NBA')], [college('a', 'Reggie Miles', '9001')], 'no_nfl_player'],
    ['the id is on a man with another name', [nfl('9001', 'Tyler Brooks')], [college('a', 'Reggie Miles', '9001')], 'name_differs'],
    ['two prospects claim him', [nfl('9001', 'Reggie Miles')], [college('a', 'Reggie Miles', '9001'), college('b', 'Reggie Miles', '9001')], 'more_than_one'],
  ] as const)('refuses when %s', async (_why, rows, prospects, reason) => {
    const r = await resolveNflProLinks(known([...rows]), [...prospects])
    expect(r.proIdByProspect.size).toBe(0)
    expect(r.refused.get('a')).toBe(reason)
  })
})

describe('a rookie whose college rights a team holds', () => {
  const right = (over: Partial<Right> = {}): Right => ({ leagueId: 'L', rosterId: 'mine', devyPlayerId: 'espn:ncaab:501', state: 'DRAFTED_RIGHTS_HELD', promotedProPlayerId: null, ...over })
  const drafted = (over: Partial<Player> = {}): Player => ({ id: 'espn:ncaab:501', name: 'Sam Rivers', sport: 'NCAAB', draftStatus: 'drafted', devyEligible: false, ...over })
  const world = (r: Partial<Right> = {}, p: Partial<Player> = {}) => fakeDb({ identities: [nba('501', 'Sam Rivers')], rights: [right(r)], players: [drafted(p)] })
  const claim = (db: never, rosterId: string, playerId = 'ri-501', sport = 'NBA') => assertNotHeldNbaRookie(db, { leagueId: 'L', sport, rosterId, playerId })

  it('cannot be claimed by another team, and his own manager is told to promote him', async () => {
    await expect(claim(world(), 'rival')).rejects.toThrow('Another team holds the devy rights to Sam Rivers.')
    await expect(claim(world(), 'mine')).rejects.toThrow(/Promote him/)
  })

  it('is held from the day he is drafted, before any match is stored, and under a match the commissioner set', async () => {
    expect((await heldNbaRookies(world({ state: 'NCAA_DEVY_ACTIVE' }), 'L')).has('ri-501')).toBe(true)
    // Campus to Canton rights start here.
    expect((await heldNbaRookies(world({ state: 'COLLEGE_ACTIVE' }), 'L')).has('ri-501')).toBe(true)
    expect([...(await heldNbaRookies(world({ state: 'PROMOTION_ELIGIBLE', promotedProPlayerId: 'by-hand' }), 'L')).keys()].sort()).toEqual(['by-hand', 'ri-501'])
  })

  it('is held the same way when he signed after nobody drafted him', async () => {
    const signed = world({}, { draftStatus: 'nba_active' })
    await expect(claim(signed, 'rival')).rejects.toThrow('Another team holds the devy rights to Sam Rivers.')
    await expect(claim(signed, 'mine')).rejects.toThrow(/Promote him/)
  })

  it.each([
    ['his rights expired', { state: 'RIGHTS_EXPIRED' }, {}],
    ['he was promoted: the roster itself holds him now', { state: 'PROMOTED_TO_PRO', promotedProPlayerId: 'ri-501' }, {}],
    ['the rights are in another league', { leagueId: 'other' }, {}],
    ['no NBA team has drafted or signed him: his rights lead to no pro roster', {}, { draftStatus: null, devyEligible: true }],
  ])('is free when %s', async (_why, r, p) => {
    await expect(claim(world(r, p), 'rival')).resolves.toBeUndefined()
  })

  it('says nothing about another player, or about another sport', async () => {
    await expect(claim(world(), 'rival', 'ri-999')).resolves.toBeUndefined()
    await expect(claim(world(), 'rival', 'ri-501', 'NFL')).resolves.toBeUndefined()
  })
})

describe('the roster around a promotion', () => {
  const before = {
    players: ['p1', 'p2', 'espn:ncaab:501', 'espn:ncaab:502'],
    starters: ['p1'],
    devy: ['espn:ncaab:501', 'espn:ncaab:502'],
    lineup_sections: { starters: [{ id: 'p1' }], bench: [{ id: 'p2' }], ir: [], taxi: [], devy: [{ id: 'espn:ncaab:501', name: 'Sam Rivers' }, { id: 'espn:ncaab:502' }] },
  }

  it('swaps the college player for his pro self and touches nobody else', () => {
    const after = withCollegePlayerPromoted(before, 'espn:ncaab:501', 'ri-501') as Record<string, any>
    expect(after.players).toEqual(['p1', 'p2', 'espn:ncaab:502', 'ri-501'])
    expect(after.starters).toEqual(['p1'])
    expect(after.devy).toEqual(['espn:ncaab:502'])
    expect(after.lineup_sections).toEqual({ starters: [{ id: 'p1' }], bench: [{ id: 'p2' }, { id: 'ri-501' }], ir: [], taxi: [], devy: [{ id: 'espn:ncaab:502' }] })
  })

  it('and back again', () => {
    const college = { id: 'espn:ncaab:501', name: 'Sam Rivers', position: 'G', team: 'Alpha State' }
    const back = withCollegePlayerRestored(withCollegePlayerPromoted(before, college.id, 'ri-501'), 'ri-501', college) as Record<string, any>
    expect([...back.players].sort()).toEqual([...before.players].sort())
    expect(back.lineup_sections.devy).toEqual([{ id: 'espn:ncaab:502' }, college])
    expect(back.lineup_sections.bench).toEqual([{ id: 'p2' }])
    // Twice is once.
    expect(withCollegePlayerRestored(back as never, 'ri-501', college)).toEqual(back)
  })

  it('removes one player from sections of rows, not the whole section', () => {
    const after = withoutCollegePlayer(before, 'espn:ncaab:501') as Record<string, any>
    expect(after.lineup_sections.devy).toEqual([{ id: 'espn:ncaab:502' }])
  })
})

describe('proRosterSpace', () => {
  const league = { sport: 'NBA', rosterSize: 3, platform: 'allfantasy', settings: null, irSlots: 0 }

  it('does not count held college players against the pro roster', () => {
    const data = { players: ['p1', 'p2', 'c1', 'c2', 'c3'] }
    expect(proRosterSpace(league, data, ['c1', 'c2', 'c3'])).toEqual({ used: 2, limit: 3 })
    // Control: counted like anyone else, they would fill it.
    expect(proRosterSpace(league, data, []).used).toBe(5)
  })
})

describe('the scheduled run', () => {
  it('is its own job, outside the college roster pass that is off from May to September', () => {
    const code = readFileSync('app/api/cron/import-players/route.ts', 'utf8').split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n')
    const seasonal = code.slice(code.indexOf("jobName: 'cron-espn-ncaab-rosters'"), code.indexOf("jobName: 'cron-espn-pro-headshots'"))
    expect(seasonal).toContain('isNcaabRosterSeason()')
    expect(seasonal).not.toMatch(/markNcaabDraftedProspects|sweepNbaGraduations/)
    const own = code.slice(code.indexOf("jobName: 'cron-nba-devy-graduation'"))
    expect(own.indexOf('sweepNbaGraduations(')).toBeGreaterThan(0)
    expect(own.slice(0, own.indexOf('sweepNbaGraduations('))).not.toContain('isNcaabRosterSeason')
  })

  it('runs for football too, after the pass that finds who was drafted', () => {
    const code = readFileSync('app/api/cron/import-players/route.ts', 'utf8')
    expect(code.indexOf("graduateHeldRights('NFL'")).toBeGreaterThan(code.indexOf('refreshCfbdDraftPicks()'))
  })
})
