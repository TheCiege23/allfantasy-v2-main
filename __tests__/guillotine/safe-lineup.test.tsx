/**
 * Safe lineup (lib/guillotine/safeLineup.ts) and its button on the native lineup screen: in a Guilly league, the
 * legal lineup with the highest floor, previewed first and applied through the screen's existing save route.
 */
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UserLeague } from '@/app/dashboard/types'
import { floorScore, planSafeLineup } from '@/lib/guillotine/safeLineup'

vi.mock('@/hooks/useLeagueRealtimeRefresh', () => ({ useLeagueRealtimeRefresh: () => undefined }))
vi.mock('@/lib/league/lineup-lock', () => ({ evaluateLineupLock: () => ({ locked: false, policy: 'football_weekly' }) }))
vi.mock('@/lib/dashboard/intelligence-events', () => ({ invalidateIntelligence: () => undefined }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }) }))

import { NativeLineupScreen } from '@/components/league/native/screens/NativeLineupScreen'

const slot = (index: number, label: string, allowedPositions: string[]) => ({ index, label, allowedPositions, isFlexible: allowedPositions.length > 1 })
const lists = (starters: string[], bench: string[]) => ({ starters, bench, ir: [], taxi: [], devy: [] })

describe('the floor', () => {
  it('projection × the engine’s position floor ratio × availability', () => {
    expect(floorScore({ position: 'QB', projectedPoints: 20 })).toBeCloseTo(15.2) // 0.76
    expect(floorScore({ position: 'TE', projectedPoints: 20 })).toBeCloseTo(10.4) // 0.52
    expect(floorScore({ position: 'RB', projectedPoints: 20, injuryStatus: 'Questionable' })).toBeCloseTo(20 * 0.62 * 0.78)
    expect(floorScore({ position: 'RB', projectedPoints: 20, injuryStatus: 'Out' })).toBe(0)
    // A position the table does not list (NBA) gets the engine's default 0.58; no projection is 0; off today is 0.
    expect(floorScore({ position: 'PG', projectedPoints: 30 })).toBeCloseTo(17.4)
    expect(floorScore({ position: 'WR', projectedPoints: null })).toBe(0)
    expect(floorScore({ position: 'WR', projectedPoints: 30 }, { offDay: true })).toBe(0)
  })
})

describe('the plan', () => {
  const slots = [slot(0, 'RB', ['RB']), slot(1, 'FLEX', ['RB', 'WR', 'TE'])]
  // FLEX: a boom-or-bust WR projects 11 (floor 11 × 0.58 = 6.38); RB2 projects 10.5 (floor × 0.62 = 6.51). Safe takes the RB.
  const players = {
    rb1: { position: 'RB', projectedPoints: 14 },
    wr1: { position: 'WR', projectedPoints: 11 },
    rb2: { position: 'RB', projectedPoints: 10.5 },
    te1: { position: 'TE', projectedPoints: 8 },
  }

  it('🛑 starts the higher floor over the higher projection, and says what it costs', () => {
    const plan = planSafeLineup({ slots, lists: lists(['rb1', 'wr1'], ['rb2', 'te1']), players, isLocked: () => false })
    expect(plan!.next.starters).toEqual(['rb1', 'rb2'])
    expect(plan!.next.bench.sort()).toEqual(['te1', 'wr1'])
    expect(plan!.swaps).toEqual([{ slotIndex: 1, slotLabel: 'FLEX', outId: 'wr1', inId: 'rb2', outFloor: 6.4, inFloor: 6.5 }])
    expect(plan).toMatchObject({ floorBefore: 15.1, floorAfter: 15.2, projectedBefore: 25, projectedAfter: 24.5 })
  })

  it('a player whose game has started never moves, even when benching him would be safer', () => {
    expect(planSafeLineup({ slots, lists: lists(['rb1', 'wr1'], ['rb2', 'te1']), players, isLocked: (id) => id === 'wr1' })).toBeNull()
    // A locked bench player stays on the bench.
    const plan = planSafeLineup({ slots, lists: lists(['rb1', 'te1'], ['rb2', 'wr1']), players, isLocked: (id) => id === 'rb2' })
    expect(plan!.next.starters).toEqual(['rb1', 'wr1'])
    expect(plan!.next.bench).toContain('rb2')
  })

  it('slot eligibility holds: a WR never lands in an RB-only slot', () => {
    const plan = planSafeLineup({ slots, lists: lists(['te1', 'wr1'], ['rb1']), players: { ...players, wr1: { position: 'WR', projectedPoints: 40 } }, isLocked: () => false })
    // The only RB goes to the RB slot; the WR keeps FLEX.
    expect(plan!.next.starters).toEqual(['rb1', 'wr1'])
  })

  it('a daily league: a player with no game today is never started over one who plays', () => {
    const plan = planSafeLineup({ slots, lists: lists(['rb1', 'wr1'], ['te1']), players, isLocked: () => false, offDay: new Set(['wr1']) })
    expect(plan!.next.starters).toEqual(['rb1', 'te1'])
  })

  it('already the safest: no plan', () => {
    expect(planSafeLineup({ slots, lists: lists(['rb1', 'rb2'], ['wr1', 'te1']), players, isLocked: () => false })).toBeNull()
  })
})

describe('the button on the lineup screen', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  const wire = (id: string, name: string, position: string, projectedPoints: number) => ({
    id, name, position, team: 'PHI', sport: 'NFL', headshotUrl: null, imageUrl: null, teamLogoUrl: null, injuryStatus: null,
    fantasyPointsPerGame: null, projectedPoints, adp: null, aiAdp: null, aiAdpSampleSize: null, collegeClass: '', collegeClassLabel: null,
    soccerLeague: null, nflRookieIsRookie: null, nflRookieSource: null, lowConfidence: false, profileSource: null, statsSource: null,
    projectionsSource: null, normalizedStats: {}, normalizedProjections: {}, product: { unified: {}, yearsExp: null },
  })
  // Optimize would start the WR (11 > 10.5); Safe starts the RB (floor 6.51 > 6.38).
  const rosterPayload = {
    rosterId: 'ros1', leagueWeek: 5, canEditLineup: true, faabRemaining: 86,
    starterSlots: [slot(0, 'RB', ['RB']), slot(1, 'FLEX', ['RB', 'WR', 'TE'])],
    roster: { lineup_sections: { starters: [{ id: 'rb1' }, { id: 'wr1' }], bench: [{ id: 'rb2' }], ir: [], taxi: [], devy: [] } },
    unifiedRoster: [wire('rb1', 'Saquon Barkley', 'RB', 14), wire('wr1', 'Boom Bust', 'WR', 11), wire('rb2', 'Steady Eddie', 'RB', 10.5)],
  }
  const stubFetch = () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      if (url.includes('/api/league/roster')) return new Response(JSON.stringify(rosterPayload), { status: 200 })
      if (url === '/api/leagues/roster/save') return new Response(JSON.stringify({ ok: true }), { status: 200 })
      return new Response(JSON.stringify({}), { status: 200 })
    }))
    return calls
  }
  const team = { id: 't', teamName: 'Mine', wins: 3, losses: 1, ties: 0, pointsFor: 478.6, currentRank: 2 } as never
  const base = { id: 'lg1', name: 'Chop Shop', sport: 'NFL', season: 2026, currentWeek: 5, teamCount: 12, platform: 'allfantasy', format: 'redraft', settings: {} }

  it('🛑 only in a Guilly league', async () => {
    stubFetch()
    render(<NativeLineupScreen league={base as unknown as UserLeague} userTeam={team} onSelectTab={() => {}} />)
    await screen.findByText('Boom Bust')
    // Optimize's own control is there (already optimal on projection); Safe lineup is not.
    expect(screen.getByTestId('lineup-optimal')).toBeTruthy()
    expect(screen.queryByTestId('lineup-safe-button')).toBeNull()
  })

  it('never in a best ball Guilly league, which sets no lineup', async () => {
    stubFetch()
    render(<NativeLineupScreen league={{ ...base, leagueVariant: 'guillotine', bestBallMode: true } as unknown as UserLeague} userTeam={team} onSelectTab={() => {}} />)
    await screen.findByText('Boom Bust')
    expect(screen.queryByTestId('lineup-safe-button')).toBeNull()
  })

  it('previews the swaps, then applies them through the existing save route', async () => {
    const calls = stubFetch()
    render(<NativeLineupScreen league={{ ...base, leagueVariant: 'guillotine' } as unknown as UserLeague} userTeam={team} onSelectTab={() => {}} />)
    await screen.findByText('Boom Bust')
    const button = await screen.findByTestId('lineup-safe-button')
    expect(button.textContent).toBe('Safe lineup')
    fireEvent.click(button)
    expect(screen.getByTestId('lineup-safe-swap-1').textContent).toBe('FLEX: Boom Bust → Steady Eddie (floor 6.4 → 6.5)')
    expect(calls.some((c) => c.url === '/api/leagues/roster/save')).toBe(false)
    fireEvent.click(screen.getByTestId('lineup-safe-apply'))
    await waitFor(() => expect(calls.some((c) => c.url === '/api/leagues/roster/save')).toBe(true))
    const body = JSON.parse(String(calls.find((c) => c.url === '/api/leagues/roster/save')!.init!.body))
    expect(body).toMatchObject({ leagueId: 'lg1', rosterId: 'ros1', week: 5 })
    expect(body.roster.starters.map((p: { id: string }) => p.id)).toEqual(['rb1', 'rb2'])
    expect(body.roster.bench.map((p: { id: string }) => p.id)).toEqual(['wr1'])
  })

  it('works for a league flagged guillotineMode, too', async () => {
    stubFetch()
    render(<NativeLineupScreen league={{ ...base, guillotineMode: true } as unknown as UserLeague} userTeam={team} onSelectTab={() => {}} />)
    await screen.findByText('Boom Bust')
    expect(await screen.findByTestId('lineup-safe-button')).toBeTruthy()
  })
})
