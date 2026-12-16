import { describe, expect, it } from 'vitest'
import { proveVacancies, recoverDraftOrder } from '@/lib/league-import/sleeper/SleeperRecoveryEvidence'
import type { SleeperRoster } from '@/lib/sleeper-client'

const team = (eliminated?: number) => [{ roster_id: 1, settings: { eliminated } }] as unknown as SleeperRoster[]
function weeks(...teams: string[][]) {
  return teams.map((players, i) => ({ week: i + 1, matchups: [
    { roster_id: 1, players, starters: players, starters_points: [], players_points: {},
      matchup_id: 1, points: players.length },
    { roster_id: 2, players: ['c'], starters: ['c'], starters_points: [], players_points: {},
      matchup_id: 1, points: 1 },
  ] }))
}
function move(type: string, leg: number, drops: string[], adds: string[] = []) {
  const map = (list: string[]) => Object.fromEntries(list.map(id => [id, 1]))
  return { transaction_id: type + leg + drops.join(), leg, type, status: 'complete', roster_ids: [1],
    adds: map(adds), drops: map(drops), status_updated: leg * 100 }
}

describe('confirmed empty weeks', () => {
  const rows = weeks(['a', 'b'], [], [], ['x'])
  const feed = [move('commissioner', 1, ['a']), move('commissioner', 2, ['b']), move('waiver', 4, [], ['x'])]
  it('requires all prior players removed and the returning roster explained', () => {
    expect(proveVacancies(rows, team(), feed)).toMatchObject([{ from: 2, through: 3, reason: 'cleared' }])
    expect(proveVacancies(rows, team(), feed.slice(1))).toEqual([])
    expect(proveVacancies(rows, team(), [...feed, move('waiver', 3, [], ['y'])])).toEqual([])
    expect(proveVacancies(rows, team(), feed.slice(0, 2))).toEqual([])
  })
  it('never fills missing rows or scored games', () => {
    expect(proveVacancies(rows.filter(r => r.week !== 2), team(), feed)).toEqual([])
    const scored = weeks(['a', 'b'], [], [], ['x'])
    scored[1].matchups[0].points = 5
    expect(proveVacancies(scored, team(), feed)).toEqual([])
  })
  it('leaves the elimination week unproven', () => {
    const cut = [move('chopped', 1, ['a'])]
    const blank = weeks([], [], [])
    expect(proveVacancies(blank, team(1), cut).map(v => v.from)).toEqual([2, 3])
    expect(proveVacancies(blank, team(), cut)).toEqual([])
    expect(proveVacancies(blank, team(1), [])).toEqual([])
  })
})

describe('draft detail', () => {
  const draft = { league_id: '1', draft_id: '2', status: 'complete', season: '2021',
    settings: { teams: 2 }, slot_to_roster_id: { 1: 2, 2: 1 }, draft_order: { '55': 1 } }
  const read = (extra: object) => recoverDraftOrder({ ...draft, ...extra }, '1', 2021, '2')
  it('keeps only unambiguous draft accounts', () => {
    expect(read({})?.slots.map(s => s.accountId)).toEqual(['55', null])
    expect(read({ draft_order: { 55: 1, 56: 1 } })?.slots[0].accountId).toBeNull()
  })
  it('rejects a different season or incomplete or conflicting assignments', () => {
    expect(read({ season: '2022' })).toBeNull()
    expect(read({ slot_to_roster_id: { 1: 2 } })).toBeNull()
    expect(read({ slot_to_roster_id: { 1: 2, 2: 2 } })).toBeNull()
  })
})
