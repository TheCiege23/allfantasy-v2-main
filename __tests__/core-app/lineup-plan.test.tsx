/**
 * One lineup plan for the whole of My team (owner, 2026-12-15: "it seems like its 2 different rosters").
 * The headline counts it, the card lists it, the roster rows are tagged with it. The fixture is sample data run
 * through the real optimizer.
 */
import { describe, expect, it } from 'vitest'
import { lineupPlan, planCount, planTags } from '@/lib/core-app/lineupPlan'
import type { LineupPlayer, LineupSlot } from '@/lib/core-app/myTeam'
import type { LineupCheck, LineupCheckItem } from '@/lib/core-app/lineupCheck'
import { optimizeLineup } from '@/lib/decision-os/lineup/bestLineup'

const NOW = Date.UTC(2026, 11, 15)
const player = (id: string, name: string, position: string, points: number, over: Record<string, unknown> = {}) => ({
  sleeperId: id, name, position, team: 'KC', sport: 'NFL', kickoff: new Date(NOW + 48 * 3_600_000), preseason: false,
  injuryStatus: null, ruledOut: false, onBye: false, projectedPoints: points, afProjectedPoints: points, ...over,
}) as unknown as LineupPlayer
const seat = (slotLabel: string, p: LineupPlayer | null) => ({ slotLabel, player: p, empty: !p, unresolvedId: null }) as unknown as LineupSlot
const item = (over: Partial<LineupCheckItem>): LineupCheckItem => ({ kind: 'out', slotLabel: 'TE', name: null, playerId: null, anchor: 'lineup-slot-0', replacement: null, ...over })
const check = (...items: LineupCheckItem[]): LineupCheck => ({ items, locked: 0 })
const plan = (starters: LineupSlot[], bench: LineupPlayer[], c: LineupCheck | null = null) =>
  lineupPlan(starters, c, optimizeLineup({ starters: starters as never, bench, sport: 'NFL', now: new Date(NOW) }) as never, bench, 'NFL')

describe('steps', () => {
  it('reads a start that goes through FLEX as one step, moving one player and not three', () => {
    const starters = [
      seat('RB', player('r1', 'Anchor Back', 'RB', 14)),
      seat('WR', player('w1', 'Good Receiver', 'WR', 16)),
      seat('WR', player('w2', 'Weak Receiver', 'WR', 6)),
      seat('FLEX', player('w3', 'Flex Receiver', 'WR', 12)),
    ]
    const p = plan(starters, [player('b1', 'Bench Back', 'RB', 10)])
    expect(p.steps).toHaveLength(1)
    expect(p.steps[0]).toMatchObject({ start: { name: 'Bench Back' }, slotLabel: 'FLEX', sit: { name: 'Weak Receiver', why: null }, gain: 4 })
    expect(p.steps[0]!.moves).toEqual([{ id: 'w3', name: 'Flex Receiver', fromSlot: 'FLEX', toSlot: 'WR' }])
    expect(Object.fromEntries(planTags(p))).toEqual({ b1: { kind: 'start', slot: 'FLEX' }, w2: { kind: 'sit' }, w3: { kind: 'move', slot: 'WR' } })
  })

  it('basketball: follows a move only his own seat list allows', () => {
    const hoops = (id: string, position: string, points: number, eligibleSlots: string[]) => player(id, id, position, points, { sport: 'NBA', eligibleSlots })
    // Bench guard into PG, and the point guard slides to SG, which only his platform's list lets him play.
    const starters = [seat('PG', hoops('combo', 'PG', 30, ['PG', 'SG'])), seat('SG', hoops('cold', 'SG', 8, ['SG']))]
    const change = (inId: string, outId: string, slotIndex: number, slotLabel: string) => ({ inId, outId, slotIndex, slotLabel, inName: inId, outName: outId, inProjected: 20, outProjected: 8 })
    const p = lineupPlan(starters, null, { state: 'improve', verdict: 'swap', currentTotal: 38, bestTotal: 50, gain: 12, lockedSeats: 0,
      changes: [change('fresh', 'combo', 0, 'PG'), change('combo', 'cold', 1, 'SG')] } as never, [hoops('fresh', 'PG', 20, ['PG', 'SG'])], 'NBA')
    // He can go straight to SG, so the point guard need not move at all.
    expect(p.steps).toHaveLength(1)
    expect(p.steps[0]).toMatchObject({ start: { name: 'fresh' }, slotLabel: 'SG', sit: { name: 'cold' }, moves: [] })
  })

  it('puts the biggest gain first and says why an out starter sits', () => {
    const starters = [seat('RB', player('r1', 'Slow Back', 'RB', 7)), seat('TE', player('t1', 'Hurt End', 'TE', 0, { ruledOut: true, injuryStatus: 'Out' }))]
    const p = plan(starters, [player('b1', 'Fast Back', 'RB', 12), player('b2', 'Next End', 'TE', 9)], check(item({ name: 'Hurt End', playerId: 't1' })))
    expect(p.steps.map(s => s.start.name)).toEqual(['Next End', 'Fast Back'])
    expect(p.steps[0]!.sit?.why).toBe('out')
    // The step already covers him, so he is not listed a second time as a hole.
    expect(p.holes).toEqual([])
    expect(planCount(p)).toBe(2)
  })

  it('never repeats a covered empty seat as a hole', () => {
    const starters = [seat('RB', null), seat('WR', player('w1', 'Receiver', 'WR', 12))]
    const p = plan(starters, [player('b1', 'Bench Back', 'RB', 9)], check(item({ kind: 'empty', slotLabel: 'RB', anchor: 'lineup-slot-0' })))
    expect(p.steps).toHaveLength(1)
    expect(p.steps[0]!.sit).toBeNull()
    expect(p.holes).toEqual([])
  })
})

describe('what the bench cannot fix', () => {
  it('keeps a bye nobody covers as a hole, and counts it', () => {
    const starters = [seat('DEF', player('d1', 'Bears Defense', 'DEF', 0, { onBye: true }))]
    const p = plan(starters, [player('b1', 'Back', 'RB', 9)], check(item({ kind: 'bye', slotLabel: 'DEF', name: 'Bears Defense', playerId: 'd1' })))
    expect(p.steps).toEqual([])
    expect(p.holes.map(h => h.name)).toEqual(['Bears Defense'])
    expect(planCount(p)).toBe(1)
  })

  it('does not claim the bench was compared when it was not', () => {
    const p = lineupPlan([seat('TE', player('t1', 'Hurt End', 'TE', 0, { ruledOut: true }))], check(item({ name: 'Hurt End', playerId: 't1' })), null)
    expect(p.compared).toBe(false)
    expect(p.holes).toHaveLength(1)
  })
})

it('asks for nothing, and tags nobody, when every change is inside the margin', () => {
  const starters = [seat('RB', player('r1', 'Starter', 'RB', 10))]
  const p = lineupPlan(starters, null, {
    state: 'improve', verdict: 'close', currentTotal: 10, optimalTotal: 10.3, gain: 0.3, lockedSeats: 0,
    changes: [{ inId: 'b1', outId: 'r1', slotIndex: 0, slotLabel: 'RB', outName: 'Starter', outProjected: 10, inName: 'Bench', inProjected: 10.3 }],
  } as never, [player('b1', 'Bench', 'RB', 10.3)], 'NFL')
  expect(p.close).toBe(true)
  expect(planCount(p)).toBe(0)
  expect(planTags(p).size).toBe(0)
})
