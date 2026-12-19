import { describe, expect, it } from 'vitest'

import { isTeamlessNflPlayer } from '@/lib/core-app/teamlessPlayer'
import { lineupPoints, optimizeLineup } from '@/lib/decision-os/lineup/bestLineup'
import { summariseLineupCheck } from '@/lib/core-app/lineupCheck'
import { lineupPlan } from '@/lib/core-app/lineupPlan'

/**
 * Owner, 2026-12-19: "Start Aaron Rodgers at QB 17.7 — Sit Trevor Lawrence (Out)". Sleeper lists Rodgers on no
 * team; Rolling Insights and TheSportsDB still said Pittsburgh. AF's weekly engine priced him anyway, so the
 * best-lineup card told a manager to start a free agent. A player on no NFL club scores a certain 0.
 */

const NOW = new Date('2026-12-19T21:00:00Z')
const SATURDAY = new Date('2026-12-20T01:20:00Z')
const player = (id: string, name: string, position: string, points: number | null, over: Record<string, unknown> = {}) => ({
  sleeperId: id, name, position, team: 'JAX', injuryStatus: null, ruledOut: false, onBye: false,
  afProjectedPoints: points, kickoff: SATURDAY, ...over,
})
const slot = (label: string, p: ReturnType<typeof player> | null) => ({ slotLabel: label, benchCheck: null, player: p, empty: p == null })

const LAWRENCE = player('7523', 'Trevor Lawrence', 'QB', 0, { ruledOut: true, injuryStatus: 'Out' })
const RODGERS = player('96', 'Aaron Rodgers', 'QB', 17.7, { team: null, kickoff: null, noTeam: true })

describe('isTeamlessNflPlayer', () => {
  it('a null club is a fact only when Sleeper described the player, and only in the NFL', () => {
    expect(isTeamlessNflPlayer('NFL', null, true)).toBe(true)
    expect(isTeamlessNflPlayer('nfl', 'FA', true)).toBe(true)
    expect(isTeamlessNflPlayer('NFL', 'PIT', true)).toBe(false)
    // No Sleeper row: the null is OUR gap (a name-only bridge row), not free agency.
    expect(isTeamlessNflPlayer('NFL', null, false)).toBe(false)
    expect(isTeamlessNflPlayer('NCAAF', null, true)).toBe(false)
    expect(isTeamlessNflPlayer('NBA', null, true)).toBe(false)
  })
})

describe('a player on no NFL club is never the answer', () => {
  it('scores a certain zero', () => {
    expect(lineupPoints(RODGERS as never)).toBe(0)
  })

  it('the best lineup does not start a free agent over an OUT starter — the 2026-12-19 screenshot', () => {
    const starters = [slot('QB', LAWRENCE)]
    const result = optimizeLineup({ starters: starters as never, bench: [RODGERS] as never, sport: 'NFL', now: NOW })
    expect(result?.state).toBe('optimal')
    // Positive control: the same bench QB WITH a club is the swap, so the test above can fail.
    const signed = { ...RODGERS, team: 'PIT', kickoff: SATURDAY, noTeam: undefined }
    const control = optimizeLineup({ starters: starters as never, bench: [signed] as never, sport: 'NFL', now: NOW })
    expect(control?.state).toBe('improve')
  })

  it('is not used to fill an empty seat either', () => {
    const result = optimizeLineup({ starters: [slot('QB', null), slot('WR', player('1', 'W', 'WR', 9))] as never, bench: [RODGERS] as never, sport: 'NFL', now: NOW })
    expect(result?.state).toBe('optimal')
  })

  it('a teamless STARTER is flagged like an OUT one, and the plan sits him as out', () => {
    const benchQb = player('11', 'Backup QB', 'QB', 14)
    const starters = [slot('QB', { ...RODGERS, afProjectedPoints: 0 })]
    const check = summariseLineupCheck(starters as never, NOW.getTime())
    expect(check.items).toEqual([expect.objectContaining({ kind: 'out', name: 'Aaron Rodgers' })])
    const result = optimizeLineup({ starters: starters as never, bench: [benchQb] as never, sport: 'NFL', now: NOW })
    const plan = lineupPlan(starters as never, check, result, [benchQb] as never, 'NFL')
    expect(plan.steps).toEqual([expect.objectContaining({ start: expect.objectContaining({ name: 'Backup QB' }), sit: expect.objectContaining({ name: 'Aaron Rodgers', why: 'out' }) })])
    expect(plan.holes).toEqual([])
  })
})
