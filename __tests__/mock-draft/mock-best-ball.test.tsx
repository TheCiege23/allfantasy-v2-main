/**
 * Best ball audit item G: the standalone mock draft gets a best ball option. Pins the roster it drafts to (the sport's
 * best ball template), the pool (players a seat can hold), the CPU teams (they build to the depth targets), the setup
 * chips, and the depth notes under your roster.
 */
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MockDraftSleeperRoomClient, { mockBestBallPool, scorePlayerForTeam } from '@/components/mock-draft/MockDraftSleeperRoomClient'
import {
  bestBallDepthShortfall,
  mockBestBallRounds,
  mockBestBallStarterSlots,
  mockBestBallTemplate,
} from '@/lib/mock-draft/mockBestBall'

describe('the best ball roster a mock drafts to', () => {
  it('NFL: QB, 2 RB, 3 WR, TE, 2 FLEX, no kicker or defense, and 18 picks with the bench', () => {
    expect(mockBestBallStarterSlots('NFL')).toEqual(['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'FLEX', 'FLEX'])
    expect(mockBestBallRounds('nfl')).toBe(18)
  })

  it('injured-list seats are not drafted', () => {
    // NBA: 11 starters, a 6-seat bench, and 2 IL seats nobody drafts into.
    expect(mockBestBallStarterSlots('NBA')).toHaveLength(11)
    expect(mockBestBallRounds('NBA')).toBe(17)
    expect(mockBestBallRounds('NHL')).toBe(22)
  })

  it('a seat the mock cannot read becomes a utility seat, never one nobody can fill', () => {
    expect(mockBestBallStarterSlots('SOCCER')).not.toContain('FLEX')
    expect(mockBestBallStarterSlots('SOCCER')).toContain('UTIL')
    const mlb = mockBestBallStarterSlots('MLB')!
    expect(mlb).not.toContain('CI')
    expect(mlb).not.toContain('MI')
    expect(mlb.filter((s) => s === 'UTIL')).toHaveLength(4)
  })

  it('a sport with no best ball has none of it', () => {
    expect(mockBestBallStarterSlots('XFL')).toBeNull()
    expect(mockBestBallRounds(null)).toBeNull()
    expect(mockBestBallTemplate('XFL')).toBeNull()
  })

  it('reads the private-league template in NFL and the standard one elsewhere', () => {
    expect(mockBestBallTemplate('NFL')?.variant).toBe('private_league')
    expect(mockBestBallTemplate('NBA')?.variant).toBe('standard')
  })

  it('depth shortfall: 1 with nobody there, falling to 0 at the target', () => {
    const nfl = mockBestBallTemplate('NFL')
    expect(bestBallDepthShortfall([], 'RB', nfl)).toBe(1)
    expect(bestBallDepthShortfall(['RB', 'rb', 'WR'], 'RB', nfl)).toBe(0.5)
    expect(bestBallDepthShortfall(['RB', 'RB', 'RB', 'RB', 'RB'], 'RB', nfl)).toBe(0)
    expect(bestBallDepthShortfall([], 'DEF', nfl)).toBe(0)
    expect(bestBallDepthShortfall([], 'RB', null)).toBe(0)
  })
})

describe('the best ball pool and CPU picks', () => {
  it('drops a kicker and a defense from an NFL best ball pool', () => {
    const players = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].map((position) => ({ position }))
    expect(mockBestBallPool(players, mockBestBallStarterSlots('NFL')!).map((p) => p.position)).toEqual(['QB', 'RB', 'WR', 'TE'])
  })

  const player = (position: string) =>
    ({ id: position, name: position, position, team: 'KC', adp: 60, projectedPts: 120, ownership: 60, injuryStatus: null, isRookie: false }) as never
  const pick = (position: string) => ({ position, playerId: position }) as never
  const team = { slot: 2, picks: ['RB', 'RB', 'RB', 'RB', 'WR'].map(pick) } as never
  const settings = (bestBall: boolean) =>
    ({ teamCount: 12, rounds: 18, draftType: 'snake', sport: 'NFL', scoring: 'PPR', superflex: false, myPickSlot: 1, speed: 15, bestBall }) as never

  it('🛑 a best ball CPU team with four backs reaches for the tight end it has none of', () => {
    const score = (position: string, bestBall: boolean) => scorePlayerForTeam(player(position), team, [], settings(bestBall), [], [])
    // Same ADP and projection: redraft scores them equal, best ball wants the empty position.
    expect(score('TE', false)).toBe(score('RB', false))
    expect(score('TE', true) - score('RB', true)).toBe(18)
    expect(score('RB', true)).toBe(score('RB', false))
  })
})

describe('the open mock setup', () => {
  const calls: string[] = []
  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
    localStorage.clear()
    calls.length = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(String(url))
        if (String(url).includes('/api/mock-draft/adp')) {
          const positions = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']
          return new Response(
            JSON.stringify({ entries: Array.from({ length: 300 }, (_, i) => ({ playerId: `p${i}`, name: `Player ${i} ${positions[i % 6]}`, position: positions[i % 6], team: 'KC', adp: i + 1, value: 100 })) }),
            { status: 200 },
          )
        }
        return new Response(JSON.stringify({ leagues: [] }), { status: 200 })
      }),
    )
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  const selected = (testId: string) => screen.getByTestId(testId).className.includes('bg-cyan-500')

  it('best ball takes the sport roster length, drops the QB format, and says what best ball means', async () => {
    render(<MockDraftSleeperRoomClient viewerId="viewer" />)
    fireEvent.click(await screen.findByTestId('mock-draft-entry-open'))
    fireEvent.click(screen.getByTestId('mock-draft-open-sport-NFL'))
    expect(selected('mock-draft-open-league-type-redraft')).toBe(true)
    expect(screen.getByTestId('mock-draft-open-qb-superflex')).toBeTruthy()
    fireEvent.click(screen.getByTestId('mock-draft-open-qb-superflex'))

    expect(selected('mock-draft-open-rounds-18')).toBe(false)
    fireEvent.click(screen.getByTestId('mock-draft-open-league-type-best_ball'))
    expect(selected('mock-draft-open-league-type-best_ball')).toBe(true)
    expect(selected('mock-draft-open-rounds-18')).toBe(true)
    expect(screen.queryByTestId('mock-draft-open-qb-superflex')).toBeNull()
    expect(screen.getByTestId('mock-draft-open-position-note').textContent).toMatch(/^Best ball: no lineup moves/)
    // Best ball cleared superflex itself: straight back to redraft, the QB format reads 1QB.
    fireEvent.click(screen.getByTestId('mock-draft-open-league-type-redraft'))
    expect(selected('mock-draft-open-qb-1qb')).toBe(true)
    fireEvent.click(screen.getByTestId('mock-draft-open-league-type-best_ball'))

    // A new sport keeps best ball, at that sport's roster length.
    fireEvent.click(screen.getByTestId('mock-draft-open-sport-NBA'))
    expect(selected('mock-draft-open-league-type-best_ball')).toBe(true)
    expect(selected('mock-draft-open-rounds-17')).toBe(true)

    // Back to redraft: 15 rounds, and the QB format returns in football (1QB, since best ball cleared superflex).
    fireEvent.click(screen.getByTestId('mock-draft-open-sport-NFL'))
    fireEvent.click(screen.getByTestId('mock-draft-open-league-type-redraft'))
    expect(selected('mock-draft-open-rounds-15')).toBe(true)
    expect(selected('mock-draft-open-qb-1qb')).toBe(true)
  })

  // The draft start loads the pool and mounts the room: slow when the whole suite shares the box.
  it('🛑 a best ball draft has no kicker or defense in its pool, and shows the depth notes under your roster', async () => {
    render(<MockDraftSleeperRoomClient viewerId="viewer" />)
    fireEvent.click(await screen.findByTestId('mock-draft-entry-open'))
    fireEvent.click(screen.getByTestId('mock-draft-open-sport-NFL'))
    fireEvent.click(screen.getByTestId('mock-draft-open-league-type-best_ball'))
    fireEvent.click(screen.getByTestId('mock-draft-open-start'))
    // The roster is a dock tab: open it.
    fireEvent.click((await screen.findAllByTestId(/-tab-roster$/, {}, { timeout: 10_000 }))[0]!)
    await waitFor(() => expect(screen.getAllByTestId('mock-draft-best-ball-notes').length).toBeGreaterThan(0), { timeout: 10_000 })
    // The league seats no kicker, so the notes carry no kicker target either.
    // (The clock keeps running, so a pick may already be in: count-agnostic.)
    const depth = screen.getAllByTestId('best-ball-draft-depth')[0]!.textContent ?? ''
    expect(depth).toMatch(/^Still short: QB \d of 2, RB \d of 4, WR \d of 5, TE \d of 2\.$/)
    expect(depth).not.toMatch(/\bK \d of/)
    const saved = JSON.parse(localStorage.getItem('af:mock-draft:v1:viewer:open') ?? '{}')
    const pool: Array<{ position: string }> = saved.state.availablePlayers
    expect(pool.length).toBe(200)
    expect(pool.some((p) => p.position === 'K' || p.position === 'DEF')).toBe(false)
    expect(saved.state.settings.bestBall).toBe(true)
    // AF ADP from the best ball board (#4586): the pool request says best ball.
    const adp = calls.filter((u) => u.includes('/api/mock-draft/adp'))
    expect(adp.length).toBeGreaterThan(0)
    expect(adp.every((u) => new URL(u, 'http://x').searchParams.get('bestBall') === '1')).toBe(true)
  }, 30_000)

  it('a redraft draft keeps its kickers and shows no best ball notes', async () => {
    render(<MockDraftSleeperRoomClient viewerId="viewer" />)
    fireEvent.click(await screen.findByTestId('mock-draft-entry-open'))
    fireEvent.click(screen.getByTestId('mock-draft-open-sport-NFL'))
    fireEvent.click(screen.getByTestId('mock-draft-open-start'))
    await waitFor(() => expect(localStorage.getItem('af:mock-draft:v1:viewer:open')).toBeTruthy(), { timeout: 10_000 })
    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem('af:mock-draft:v1:viewer:open') ?? '{}')
      expect(saved.state?.availablePlayers?.some((p: { position: string }) => p.position === 'K')).toBe(true)
    }, { timeout: 10_000 })
    fireEvent.click((await screen.findAllByTestId(/-tab-roster$/, {}, { timeout: 10_000 }))[0]!)
    expect(screen.getAllByTestId('mock-draft-roster-panel').length).toBeGreaterThan(0)
    expect(screen.queryByTestId('mock-draft-best-ball-notes')).toBeNull()
    // ...and its pool request does not ask for the best ball board.
    const adp = calls.filter((u) => u.includes('/api/mock-draft/adp'))
    expect(adp.length).toBeGreaterThan(0)
    expect(adp.some((u) => new URL(u, 'http://x').searchParams.has('bestBall'))).toBe(false)
  }, 30_000)
})
