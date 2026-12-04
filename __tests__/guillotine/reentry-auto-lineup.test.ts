/**
 * The auto-lineup after a re-entry draft (lib/guillotine/reentryAutoLineup.ts): every pick lands on the bench, so
 * the returning team's starting slots are filled from its new roster in pick order, with the season draft's slot
 * matching. Locked starters keep their seats; IR and taxi are never touched.
 */
import { describe, expect, it } from 'vitest'
import { planReentryLineup, type LineupRow } from '@/lib/guillotine/reentryAutoLineup'

const NFL = new Map([['QB', 1], ['RB', 2], ['WR', 2], ['TE', 1], ['FLX', 1], ['K', 1], ['DEF', 1]])
let t = 0
const row = (id: string, position: string, over: Partial<LineupRow> = {}): LineupRow => ({ id, position, slotType: 'BENCH', isLocked: false, addedAt: new Date(1_700_000_000_000 + t++ * 1000), ...over })
const lineup = (rows: LineupRow[], caps = NFL) => {
  const plan = planReentryLineup('NFL', caps, rows)
  return Object.fromEntries(rows.map((r) => [r.id, plan.get(r.id) ?? r.slotType]))
}

describe('the re-entry auto-lineup', () => {
  it('🛑 a full bench becomes a legal starting lineup, earliest picks first; the rest stay on the bench', () => {
    const rows = [
      row('rb1', 'RB'), row('wr1', 'WR'), row('rb2', 'RB'), row('qb1', 'QB'), row('wr2', 'WR'), row('rb3', 'RB'),
      row('te1', 'TE'), row('k1', 'K'), row('def1', 'DEF'), row('qb2', 'QB'), row('rb4', 'RB'),
    ]
    const out = lineup(rows)
    const count = (slot: string) => Object.values(out).filter((s) => s === slot).length
    expect([count('QB'), count('RB'), count('WR'), count('TE'), count('FLX'), count('K'), count('DEF')]).toEqual([1, 2, 2, 1, 1, 1, 1])
    // Three RBs start (one in the flex) — the three picked first; the second QB and the fourth RB sit.
    expect(['rb1', 'rb2', 'rb3'].map((id) => out[id]).sort()).toEqual(['FLX', 'RB', 'RB'])
    expect(out.qb2).toBe('BENCH')
    expect(out.rb4).toBe('BENCH')
    expect(out.qb1).toBe('QB')
  })

  it('a position the team never drafted leaves that slot empty rather than seating someone illegally', () => {
    const out = lineup([row('qb1', 'QB'), row('rb1', 'RB'), row('rb2', 'RB'), row('rb3', 'RB')])
    expect(Object.values(out).filter((s) => s === 'K' || s === 'DEF' || s === 'TE' || s === 'WR')).toEqual([])
    expect(['rb1', 'rb2', 'rb3'].map((id) => out[id]).sort()).toEqual(['FLX', 'RB', 'RB'])
  })

  it('a locked starter keeps his seat and his slot is not refilled; IR and taxi rows never move', () => {
    const rows = [
      row('qbLocked', 'QB', { slotType: 'QB', isLocked: true }),
      row('qb2', 'QB'),
      row('irRb', 'RB', { slotType: 'IR' }),
      row('taxiWr', 'WR', { slotType: 'TAXI' }),
      row('rb1', 'RB'),
    ]
    const plan = planReentryLineup('NFL', NFL, rows)
    expect(plan.has('qbLocked')).toBe(false)
    expect(plan.get('qb2') ?? 'BENCH').toBe('BENCH')
    expect(plan.has('irRb')).toBe(false)
    expect(plan.has('taxiWr')).toBe(false)
    expect(plan.get('rb1')).toBe('RB')
  })

  it('returns only the rows that change, so a set lineup is left alone', () => {
    const rows = [row('qb1', 'QB', { slotType: 'QB' }), row('rb1', 'RB', { slotType: 'RB' })]
    expect(planReentryLineup('NFL', NFL, rows).size).toBe(0)
  })
})

describe('writing it', () => {
  it('🛑 each move is guarded on the slot it read and the lock, so a manager’s own change since is never overwritten', async () => {
    const { vi } = await import('vitest')
    const updates: unknown[] = []
    vi.doMock('@/lib/prisma', () => ({
      prisma: {
        league: { findUnique: async () => ({ sport: 'NFL', settings: {} }) },
        redraftRosterPlayer: {
          findMany: async () => [row('qb1', 'QB'), row('rb1', 'RB')],
          updateMany: async (a: unknown) => {
            updates.push(a)
            return { count: 1 }
          },
        },
      },
    }))
    vi.doMock('@/lib/dispersal-draft/nativeDispersal', () => ({ seasonTeamsByRoster: async () => new Map([['g1', 'rr1']]) }))
    vi.resetModules()
    const { setReentryLineups } = await import('@/lib/guillotine/reentryAutoLineup')
    expect(await setReentryLineups('L1', ['g1', 'unknown'])).toBe(2)
    expect(updates).toContainEqual({ where: { id: 'qb1', droppedAt: null, isLocked: false, slotType: 'BENCH' }, data: { slotType: 'QB' } })
    expect(updates).toContainEqual({ where: { id: 'rb1', droppedAt: null, isLocked: false, slotType: 'BENCH' }, data: { slotType: 'RB' } })
  })
})
