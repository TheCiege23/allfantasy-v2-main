// @vitest-environment node
/** `rosterLabelResolution` — which unmatched NFL ids the id itself, or the roster's labels, can name. */
import { describe, expect, it } from 'vitest'
import { parseYahooPasteId, planRosterLabelResolution, teamDefenseId } from '@/lib/player-identity/rosterLabelResolution'

describe('teamDefenseId', () => {
  it('reads every platform spelling of a defence as its team code', () => {
    expect(teamDefenseId('espn', '-16033')).toBe('BAL')
    expect(teamDefenseId('manual', 'CIN')).toBe('CIN')
    expect(teamDefenseId('manual', 'nfl:def:ARI')).toBe('ARI')
    expect(teamDefenseId('espn', 'def:buf')).toBe('BUF')
    expect(teamDefenseId('yahoo', 'yahoo-paste:seahawks|DEF|SEA')).toBe('SEA')
    expect(teamDefenseId('fleaflicker', '2345', { name: 'Minnesota Vikings', team: 'Vikings', position: 'D/ST' })).toBe('MIN')
  })

  it('refuses what it cannot prove', () => {
    expect(teamDefenseId('fleaflicker', '2345')).toBeNull()
    expect(teamDefenseId('espn', '4431353')).toBeNull()
    expect(teamDefenseId('espn', 'CIN')).toBeNull() // a bare code means a club only where ids are codes
    expect(teamDefenseId('manual', 'XYZ')).toBeNull()
    expect(teamDefenseId('manual', 'JAC')).toBeNull() // an alias, not the code Sleeper uses
    expect(teamDefenseId('espn', '-16033', { name: 'Bears D/ST', position: 'D/ST' })).toBeNull()
    expect(teamDefenseId('yahoo', "yahoo-paste:ja'marr chase|WR|CIN")).toBeNull()
  })
})

describe('parseYahooPasteId', () => {
  it('splits a pasted id into name, position and club', () => {
    expect(parseYahooPasteId("yahoo-paste:ja'marr chase|wr|cin")).toEqual({ name: "ja'marr chase", position: 'WR', team: 'CIN' })
    expect(parseYahooPasteId('12345')).toBeNull()
    expect(parseYahooPasteId('yahoo-paste:no parts')).toBeNull()
  })
})

describe('planRosterLabelResolution', () => {
  it('splits ids into direct Sleeper ids and players to look up by name', () => {
    const { direct, refs } = planRosterLabelResolution('yahoo', [
      'sleeper:4046', 'yahoo-paste:seahawks|DEF|SEA', "yahoo-paste:ja'marr chase|WR|CIN", 'yahoo-paste:x|QB|NOPE',
    ])
    expect(Object.fromEntries(direct)).toEqual({ 'sleeper:4046': '4046', 'yahoo-paste:seahawks|DEF|SEA': 'SEA' })
    expect(refs.map((r) => r.id)).toEqual(["yahoo-paste:ja'marr chase|WR|CIN", 'yahoo-paste:x|QB|NOPE'])
  })

  it('uses labels only with all three parts, and never on Sleeper or native rosters', () => {
    const labels = {
      a: { name: 'Tyler Bass', team: 'BUF', position: 'K' },
      b: { name: 'No Club', position: 'K' },
    }
    expect(planRosterLabelResolution('fleaflicker', ['a', 'b'], labels).refs.map((r) => r.id)).toEqual(['a'])
    expect(planRosterLabelResolution('sleeper', ['a'], labels).refs).toEqual([])
    expect(planRosterLabelResolution('manual', ['a'], labels).refs).toEqual([])
  })
})
