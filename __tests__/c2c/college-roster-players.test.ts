/**
 * Who a team's college players are, where their games are stored, and what a trade does to them. The whole path, on a
 * drafted league, is campus-lineup-after-draft-db.test.ts.
 */
import { describe, expect, it, vi } from 'vitest'

import { collegeCfbdIds, loadCollegeRosterPlayers } from '@/lib/c2c/collegeRosterPlayers'
import { withCollegePlayerTraded } from '@/lib/league/collegePro/collegeRosterData'

const QB = 'a0000000-0000-4000-8000-000000000001'
const RB = 'a0000000-0000-4000-8000-000000000002'
const OLD_SCHOOL = 'a0000000-0000-4000-8000-000000000003'
const NO_CFBD = 'a0000000-0000-4000-8000-000000000004'

const pool = [
  { id: QB, name: 'Pool Quarterback', position: 'QB', school: 'Georgia', cfbdId: '900' },
  { id: RB, name: 'Pool Back', position: 'RB', school: 'Alabama', cfbdId: '901' },
  // The same man as RB, from the school he left.
  { id: OLD_SCHOOL, name: 'Pool Back', position: 'RB', school: 'Auburn', cfbdId: '901' },
  { id: NO_CFBD, name: 'Unmatched', position: 'WR', school: 'LSU', cfbdId: null },
]

function fakeDb(rows: Array<{ playerId: string; playerName: string; position: string; team: string | null }> = []) {
  return {
    redraftRosterPlayer: { findMany: vi.fn(async ({ where }: { where: { playerId: { in: string[] } } }) => rows.filter((r) => where.playerId.in.includes(r.playerId))) },
    devyPlayer: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] }; cfbdId?: unknown } }) => pool.filter((p) => where.id.in.includes(p.id) && (!where.cfbdId || p.cfbdId))),
    },
    sportsPlayer: { findMany: vi.fn(async ({ where }: { where: { externalId: { in: string[] } } }) => where.externalId.in.filter((id) => id === '4432577').map((externalId) => ({ externalId }))) },
    playerIdentityMap: { findMany: vi.fn(async () => []) },
  }
}

describe('loadCollegeRosterPlayers', () => {
  const load = async (ids: string[], rows?: Parameters<typeof fakeDb>[0]) =>
    Object.fromEntries(await loadCollegeRosterPlayers(fakeDb(rows) as never, { ids, redraftRosterIds: ['R1'] }))

  it('knows a drafted player from the college pool when he has no season row', async () => {
    expect(await load([QB])).toEqual({ [QB]: { id: QB, name: 'Pool Quarterback', position: 'QB', team: 'Georgia' } })
  })

  it('keeps the season row of a league that has one', async () => {
    expect(await load(['777'], [{ playerId: '777', playerName: 'Row Player', position: 'TE', team: null }])).toEqual({ '777': { id: '777', name: 'Row Player', position: 'TE', team: null } })
  })

  it('does not believe a placeholder row, and leaves out a player nobody knows', async () => {
    expect(await load([QB, 'nobody'], [{ playerId: QB, playerName: QB, position: 'UNK', team: null }])).toEqual({ [QB]: { id: QB, name: 'Pool Quarterback', position: 'QB', team: 'Georgia' } })
  })
})

describe('collegeCfbdIds', () => {
  const ids = async (list: string[]) => Object.fromEntries(await collegeCfbdIds(fakeDb() as never, list))

  it('reads the id a pool player carries, and bridges any other id', async () => {
    expect(await ids([QB, '4432577'])).toEqual({ [QB]: '900', '4432577': '4432577' })
  })

  it('gives both pool rows of a player who changed schools his one id', async () => {
    expect(await ids([RB, OLD_SCHOOL])).toEqual({ [RB]: '901', [OLD_SCHOOL]: '901' })
  })

  it('leaves out a player with no known id', async () => {
    expect(await ids([NO_CFBD, '123'])).toEqual({})
  })
})

describe('withCollegePlayerTraded', () => {
  const mine = { players: ['p1', QB, RB], devy: [QB, RB], lineup_sections: { starters: [{ id: 'p1' }], bench: [], ir: [], taxi: [], devy: [{ id: QB, position: 'QB' }, { id: RB }], campus: [QB, RB] } }
  const theirs = { players: ['p2'], lineup_sections: { starters: [], bench: [{ id: 'p2' }], ir: [], taxi: [], devy: [] } }

  it('moves him to the new team’s devy section, not its pro bench, and out of the old campus lineup', () => {
    const out = withCollegePlayerTraded(mine, theirs, QB)!
    expect(out.from).toMatchObject({ players: ['p1', RB], devy: [RB], lineup_sections: { devy: [{ id: RB }], campus: [RB] } })
    expect(out.to).toMatchObject({ players: ['p2', QB], devy: [QB], lineup_sections: { bench: [{ id: 'p2' }], devy: [{ id: QB, position: 'QB' }] } })
  })

  it('is not for a pro player', () => {
    expect(withCollegePlayerTraded(mine, theirs, 'p1')).toBeNull()
  })
})
