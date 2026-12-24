/**
 * The Team tab of a league whose lineups set themselves labels its starter rows by slot, while the draft stores
 * starters in its own order. Read by list position, a kicker sat in the QB row and the QB in a RB row.
 */
import { describe, expect, it } from 'vitest'
import { initOrSyncLineupLists, seatSelfSettingLineup } from '@/app/league/[leagueId]/tabs/team-tab-roster-helpers'
import type { ExpandedStarterSlot } from '@/lib/league/lineup-expand-template'

const slot = (index: number, label: string, ...allowedPositions: string[]): ExpandedStarterSlot => ({ index, label, allowedPositions, isFlexible: allowedPositions.length > 1 } as ExpandedStarterSlot)
const SLOTS = [slot(0, 'QB', 'QB'), slot(1, 'RB1', 'RB'), slot(2, 'RB2', 'RB'), slot(3, 'WR1', 'WR'), slot(4, 'TE', 'TE'), slot(5, 'FLEX', 'RB', 'WR', 'TE'), slot(6, 'K', 'K')]
// The order a real draft stored: by position name, the FLEX last.
const STORED = [['k1', 'K'], ['qb1', 'QB'], ['rb1', 'RB'], ['rb2', 'RB'], ['te1', 'TE'], ['wr1', 'WR'], ['rb3', 'RB']].map(([id, position]) => ({ id, name: id, position }))
const roster = (starters: unknown[]) => ({ lineup_sections: { starters, bench: [{ id: 'b1', name: 'b1', position: 'WR' }], ir: [], taxi: [], devy: [] } })
const rows = (starters: string[]) => SLOTS.map((s, i) => `${s.label} ${starters[i]}`)

describe('a lineup that sets itself, on the Team tab', () => {
  it('🛑 seats every starter beside a slot he can fill', () => {
    const lists = initOrSyncLineupLists(roster(STORED), SLOTS)
    expect(rows(lists.starters)[0]).toBe('QB k1') // what it used to show
    const seated = seatSelfSettingLineup(lists, roster(STORED), SLOTS, [])
    const position = new Map(STORED.map((p) => [p.id, p.position]))
    expect(seated.starters.map((id) => position.get(id))).toEqual(['QB', 'RB', 'RB', 'WR', 'TE', 'RB', 'K'])
    expect(new Set(seated.starters).size).toBe(7)
    expect(seated.bench).toEqual(['b1'])
  })

  it('reads a position from the player list when the stored row has none, and loses nobody it cannot place', () => {
    const bare = roster(STORED.map(({ id }) => ({ id, name: id })))
    const lists = initOrSyncLineupLists(bare, SLOTS)
    expect(seatSelfSettingLineup(lists, bare, SLOTS, STORED).starters[0]).toBe('qb1')
    expect([...seatSelfSettingLineup(lists, bare, SLOTS, []).starters].sort()).toEqual(STORED.map((p) => p.id).sort())
  })
})
