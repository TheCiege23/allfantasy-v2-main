import { describe, expect, it } from 'vitest'
import { sleeperBoard } from '@/lib/rookie-order/sleeperBoard'

function fixture() {
  return {
    league: { name: 'Dynasty', season: '2026', total_rosters: 6, settings: { playoff_teams: 4, type: 2 } },
    users: [],
    rosters: [1,2,3,4,5,6].map(id => ({
      roster_id: id, owner_id: null,
      settings: { wins: 10-id, losses: id, ties: 0, fpts: 500+id, ppts: 800, ppts_decimal: 10-id },
    })),
    games: [
      { r: 1, t1: 1, t2: 4, w: null as number | null },
      { r: 1, t1: 2, t2: 3, w: null as number | null },
      { r: 2, t1: null as number | null, t2: null as number | null, w: null as number | null, p: 1 },
    ],
  }
}

describe('Sleeper commissioner draft board', () => {
  it('uses Max PF cents, waits for the round, and keeps the finalists last', () => {
    const input = fixture()
    input.games[0].w = 4
    const live = sleeperBoard(input)
    expect(live.rows[0].max).toBe('800.04')
    expect(live.rows[2].pending).toBe(true)
    expect(live.chat).toContain('1.03*')
    expect(live.championshipPending).toBe(false)
    expect(live.orderNotice).toContain('Playoffs')
    input.games[1].w = 2
    const waiting = sleeperBoard(input)
    expect(waiting.rows[2].pending).toBe(false)
    expect(waiting.championshipPending).toBe(true)
    expect(waiting.orderNotice).toContain('runner-up gets 1.05 and the champion gets 1.06')
    expect(waiting.chat).toContain(waiting.orderNotice)
    input.games[2] = { r: 2, t1: 4, t2: 2, w: 4, p: 1 }
    input.games.push({ r: 2, t1: 3, t2: 1, w: 3, p: 3 })
    const final = sleeperBoard(input)
    expect(final.rows.map(r => r.name)).toEqual([6,5,3,1,2,4].map(id => 'Roster ' + id))
    expect(final.chat).toContain('1.06 Roster 4')
    expect(final.orderNotice).toBe('')
    expect(final.chat).not.toContain('Projected')
  })
  it('never substitutes PF or classifies missing playoff teams as eliminated', () => {
    const input = fixture()
    input.games.pop()
    input.games.pop()
    expect(() => sleeperBoard(input)).toThrow(/field/)
    const missing = fixture()
    Reflect.deleteProperty(missing.rosters[0].settings, 'ppts')
    expect(() => sleeperBoard(missing)).toThrow(/Max PF/)
  })
})

describe('franchise reviews', () => {
  it('identifies the manager separately from a custom team name and pick holder', () => {
    const x = fixture()
    const board = sleeperBoard({
      ...x,
      rosters: x.rosters.map(r => ({...r, owner_id: String(r.roster_id)})),
      users: [
        {user_id:'6', display_name:'Manager', metadata:{team_name:'χρυσή πινελιά'}},
        {user_id:'2', display_name:'Holder', metadata:{team_name:'Holder'}},
      ],
      trades: [{season:'2027', round:1, roster_id:6, owner_id:2}],
    })
    expect(board.rows[0].name).toBe('χρυσή πινελιά (@Manager)')
    expect(board.rows[0].tradedTo).toBe('Holder')
    expect(board.chat).toContain('χρυσή πινελιά (@Manager) → Holder')
  })

  it('compares the same roster after a manager change, independently of pick trades', () => {
    const x = fixture()
    const rosters = x.rosters.map(r => ({...r, owner_id: 'old', settings: {...r.settings}}))
    rosters[5].settings.ppts = 700
    const row = sleeperBoard({...x, history:{rosters, slots:{'4':6}}}).rows[0]
    expect(row.managerChanged).toBe(true)
    expect(row.change).toBe(100)
    expect(row.movement).toBe(3)
    expect(row.oldPick).toBe('1.04')
    expect(row.previous?.rank).toBe(1)
  })

  it('keeps unavailable comparisons blank and ranks ties equally', () => {
    const x = fixture()
    const rosters = x.rosters.map(r => ({...r, settings: {...r.settings, ppts_decimal: 10}}))
    const board = sleeperBoard({...x, history:{rosters}})
    expect(board.rows.every(r => r.previous?.rank === 1 && r.movement == null)).toBe(true)
    expect(sleeperBoard(x).rows[0].change).toBeNull()
  })
})

describe('original slots and traded 2027 first-rounders', () => {
  const trade = { season:'2027', round:1, roster_id:6, owner_id:2 }
  it('shows the current holder without changing the original order', () => {
    const board = sleeperBoard({...fixture(), trades:[trade,{...trade,round:2},{...trade,season:'2028'}]})
    expect(board.rows[0].id).toBe(6)
    expect(board.rows[0].tradedTo).toBe('Roster 2')
    expect(board.rows[0].held).toEqual([])
    expect(board.rows.find(r=>r.id===2)?.held).toEqual(['1.01','1.05*'])
    expect(board.chat).toContain('Roster 6 → Roster 2')
  })
  it('follows original rosters after upsets and marks undecided slots', () => {
    const x=fixture()
    x.games[0].w=4
    x.games[1].w=2
    const board = sleeperBoard({...x,trades:[{...trade,roster_id:1}]})
    expect(board.rows.find(r=>r.id===2)?.held).toEqual(['1.04','1.06*'])
  })
  it('distinguishes missing or inconsistent ownership data from no trades', () => {
    expect(sleeperBoard(fixture()).rows[0].held).toBeNull()
    expect(sleeperBoard({...fixture(),trades:[trade,trade]}).ownershipKnown).toBe(false)
    expect(sleeperBoard({...fixture(),trades:[]}).rows[0].held).toEqual(['1.01'])
  })
})


it('uses the chosen playoff rule on the board and in shared text', () => {
  const x = fixture()
  const games = [
    { r:1, t1:1, t2:6, w:1 }, { r:1, t1:2, t2:5, w:5 },
    { r:2, t1:1, t2:4, w:1 }, { r:2, t1:5, t2:3, w:3 },
    { r:3, t1:1, t2:3, w:3, p:1 },
  ]
  const data = { ...x, games, league:{...x.league, settings:{playoff_teams:6,type:2}} }
  const board = sleeperBoard(data)
  expect(board.rows.map(r=>r.id)).toEqual([6,5,4,2,1,3])
  expect(board.chat).toContain('reverse original seed')
  const custom = sleeperBoard({...data, config:{nonPlayoff:'reverse_record',playoff:'finish_then_seed',withinRound:'worse_seed'}})
  expect(custom.rows.map(r=>r.id)).toEqual([6,2,5,4,1,3])
  expect(custom.chat).toContain('elimination round')
})
