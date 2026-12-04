/**
 * "Who's next?" (lib/guillotine/nextChopPick.ts, nextChopPickStore.ts, GuillotineNextChopPick.tsx): a
 * chopped manager's weekly pick of the team the next chop takes, and the leaderboard.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const db = vi.hoisted(() => ({
  events: [] as Array<{ leagueId: string; eventType: string; metadata: Record<string, unknown>; createdAt: Date }>,
  chopped: [] as Array<{ rosterId: string; choppedInPeriod: number | null }>,
  rosters: ['a', 'b', 'c', 'd', 'e'],
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => ({ sport: 'NBA', season: 2026 })) },
    guillotineRosterState: { findMany: vi.fn(async () => db.chopped) },
    roster: { findMany: vi.fn(async () => db.rosters.map((id) => ({ id }))) },
    guillotineEventLog: {
      findMany: vi.fn(async ({ where }: { where: { leagueId: string; eventType: string; metadata?: { equals: unknown } } }) =>
        db.events.filter((e) => e.leagueId === where.leagueId && e.eventType === where.eventType && (!where.metadata || e.metadata.season === where.metadata.equals))),
      create: vi.fn(async ({ data }: { data: { leagueId: string; eventType: string; metadata: Record<string, unknown> } }) => {
        db.events.push({ ...data, createdAt: new Date(Date.now() + db.events.length) })
        return data
      }),
    },
  },
}))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig: vi.fn(async () => ({ eliminationStartWeek: 2, eliminationEndWeek: 20 })) }))
vi.mock('@/lib/guillotine/lateStartSeats', () => ({ guillotineFantasyWeekAt: vi.fn(async () => 5) }))
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({
  resolveRosterDisplayNames: vi.fn(async (_l: string, ids: string[]) => new Map(ids.map((id) => [id, `Team ${id.toUpperCase()}`]))),
}))

import { ghostLeagueStandings, latestPicks, nextChopLeaderboard, openPickWeek, type NextChopPick } from '@/lib/guillotine/nextChopPick'
import { loadNextChopPickState, saveNextChopPick } from '@/lib/guillotine/nextChopPickStore'
import { GuillotineNextChopPick } from '@/components/guillotine/GuillotineNextChopPick'
import { GuillotineGhostLeague } from '@/components/guillotine/GuillotineGhostLeague'
import { GuillySurvivalBoard } from '@/components/guillotine/GuillySurvivalBoard'
import { boardFromNativeSummary } from '@/lib/guillotine/survivalBoardModel'

const pick = (pickerRosterId: string, week: number, pickedRosterId: string, at = '2026-11-01T00:00:00Z'): NextChopPick => ({ pickerRosterId, week, pickedRosterId, at })

describe('the rules', () => {
  it('the latest pick a manager makes for a week is the one that counts', () => {
    expect(latestPicks([pick('x', 4, 'a', '2026-11-01T00:00:00Z'), pick('x', 4, 'b', '2026-11-02T00:00:00Z'), pick('x', 5, 'c')]))
      .toEqual([pick('x', 4, 'b', '2026-11-02T00:00:00Z'), pick('x', 5, 'c')])
  })

  it('one point for a pick that is chopped — either team on a double chop — and an unchopped week is not settled', () => {
    const chopped = new Map([['a', 3], ['b', 4], ['c', 4]])
    const board = nextChopLeaderboard([pick('x', 3, 'a'), pick('x', 4, 'c'), pick('y', 3, 'd'), pick('y', 4, 'b'), pick('y', 5, 'e')], chopped)
    expect(board).toEqual([
      { rosterId: 'x', correct: 2, settled: 2 },
      { rosterId: 'y', correct: 1, settled: 2 },
    ])
  })

  it('ties go to whoever needed fewer picks, then hold steady', () => {
    const board = nextChopLeaderboard([pick('z', 3, 'a'), pick('m', 3, 'a'), pick('m', 4, 'q')], new Map([['a', 3], ['b', 4]]))
    expect(board.map((r) => r.rosterId)).toEqual(['z', 'm'])
  })

  it('the open week is the one after the week being played, inside the chop window', () => {
    expect(openPickWeek({ calendarWeek: 5, eliminationStartWeek: 2, eliminationEndWeek: 20 })).toBe(6)
    expect(openPickWeek({ calendarWeek: 0, eliminationStartWeek: 2, eliminationEndWeek: 20 })).toBe(2)
    expect(openPickWeek({ calendarWeek: 20, eliminationStartWeek: 2, eliminationEndWeek: 20 })).toBeNull()
  })
})

describe('the store', () => {
  beforeEach(() => {
    db.events = []
    db.chopped = [{ rosterId: 'a', choppedInPeriod: 3 }, { rosterId: 'b', choppedInPeriod: 4 }]
  })

  it('a chopped manager picks a team still alive for next week; the latest pick replaces the last', async () => {
    expect(await saveNextChopPick({ leagueId: 'L1', viewerRosterId: 'a', userId: 'u-a', week: 6, pickedRosterId: 'c' })).toEqual({ ok: true, week: 6 })
    expect(await saveNextChopPick({ leagueId: 'L1', viewerRosterId: 'a', userId: 'u-a', week: 6, pickedRosterId: 'd' })).toEqual({ ok: true, week: 6 })
    expect(db.events[0]!.metadata).toEqual({ season: 2026, week: 6, pickerRosterId: 'a', pickedRosterId: 'c', userId: 'u-a' })
    const state = await loadNextChopPickState('L1', 'a')
    expect(state).toMatchObject({ week: 6, canPick: true, myPick: 'd' })
    expect(state!.candidates.map((c) => c.rosterId)).toEqual(['c', 'd', 'e'])
  })

  it('refuses a survivor, a week that has started or is not open, and a team already chopped', async () => {
    expect(await saveNextChopPick({ leagueId: 'L1', viewerRosterId: 'c', userId: 'u', week: 6, pickedRosterId: 'd' })).toEqual({ ok: false, reason: 'not_chopped' })
    expect(await saveNextChopPick({ leagueId: 'L1', viewerRosterId: null, userId: 'u', week: 6, pickedRosterId: 'd' })).toEqual({ ok: false, reason: 'not_chopped' })
    expect(await saveNextChopPick({ leagueId: 'L1', viewerRosterId: 'a', userId: 'u', week: 5, pickedRosterId: 'd' })).toEqual({ ok: false, reason: 'closed' })
    expect(await saveNextChopPick({ leagueId: 'L1', viewerRosterId: 'a', userId: 'u', week: 7, pickedRosterId: 'd' })).toEqual({ ok: false, reason: 'closed' })
    expect(await saveNextChopPick({ leagueId: 'L1', viewerRosterId: 'a', userId: 'u', week: 6, pickedRosterId: 'b' })).toEqual({ ok: false, reason: 'not_alive' })
    expect(db.events).toHaveLength(0)
  })

  it('the leaderboard names its managers, marks the viewer, and the viewer sees how their last pick went', async () => {
    // 'a' picked 'b' for week 4 — and 'b' was chopped in week 4.
    db.events.push({ leagueId: 'L1', eventType: 'next_chop_pick', metadata: { season: 2026, week: 4, pickerRosterId: 'a', pickedRosterId: 'b' }, createdAt: new Date('2026-10-20') })
    // Last season's pick does not count — not even one naming a team chopped in that week number this season.
    db.events.push({ leagueId: 'L1', eventType: 'next_chop_pick', metadata: { season: 2025, week: 3, pickerRosterId: 'a', pickedRosterId: 'a' }, createdAt: new Date('2025-10-20') })
    const state = await loadNextChopPickState('L1', 'a')
    expect(state!.leaderboard).toEqual([{ rosterId: 'a', name: 'Team A', correct: 1, settled: 1, isMe: true }])
    expect(state!.lastResult).toEqual({ week: 4, pickedName: 'Team B', correct: true })
    // A survivor sees the board but cannot pick.
    expect(await loadNextChopPickState('L1', 'c')).toMatchObject({ canPick: false, myPick: null })
  })
})

describe('the page', () => {
  const state = (over = {}) => ({
    week: 6, canPick: true, myPick: null as string | null,
    candidates: [{ rosterId: 'c', name: 'Team C' }, { rosterId: 'd', name: 'Team D' }],
    leaderboard: [{ rosterId: 'a', name: 'Team A', correct: 1, settled: 1, isMe: true }],
    lastResult: { week: 4, pickedName: 'Team B', correct: true },
    ...over,
  })

  it('a chopped manager picks and locks it in; the saved pick shows', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, nextChopPick: state({ myPick: 'd' }) }) }))
    vi.stubGlobal('fetch', fetchMock)
    const onSaved = vi.fn()
    render(<GuillotineNextChopPick leagueId="L1" state={state()} onSaved={onSaved} />)
    expect(screen.getByTestId('guillotine-next-chop-last').textContent).toContain('Week 4: you picked Team B — called it.')
    fireEvent.change(screen.getByTestId('guillotine-next-chop-select'), { target: { value: 'd' } })
    fireEvent.click(screen.getByTestId('guillotine-next-chop-save'))
    await waitFor(() => expect(screen.getByTestId('guillotine-next-chop-mine').textContent).toBe('Your pick: Team D'))
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ action: 'next_chop_pick', week: 6, rosterId: 'd' })
    // The Chop page hears about it, so the Ghost league card under the graveyard shows the new pick too.
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ myPick: 'd' }))
    vi.unstubAllGlobals()
  })

  it('a refused pick says why', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ error: 'That week has started, so picks for it are closed.' }) })))
    render(<GuillotineNextChopPick leagueId="L1" state={state()} />)
    fireEvent.change(screen.getByTestId('guillotine-next-chop-select'), { target: { value: 'c' } })
    fireEvent.click(screen.getByTestId('guillotine-next-chop-save'))
    await screen.findByText('That week has started, so picks for it are closed.')
    vi.unstubAllGlobals()
  })

  it('a survivor gets no pick card: the leaderboard is the Ghost league card, under the graveyard', () => {
    render(<GuillotineNextChopPick leagueId="L1" state={state({ canPick: false })} />)
    expect(screen.queryByTestId('guillotine-next-chop-pick')).toBeNull()
    expect(screen.queryByTestId('guillotine-next-chop-select')).toBeNull()
  })
})

describe('the Ghost league', () => {
  const chopped = new Map([['a', 3], ['b', 4], ['c', 5], ['d', 6]])

  it('🛑 streaks: chops called in a row, and the best run this season', () => {
    // x calls 4, 5 and 6; y calls 4, misses 5, calls 6.
    const rows = ghostLeagueStandings([pick('x', 4, 'b'), pick('x', 5, 'c'), pick('x', 6, 'd'), pick('y', 4, 'b'), pick('y', 5, 'd'), pick('y', 6, 'd')], chopped)
    expect(rows.map((r) => [r.rosterId, r.correct, r.settled, r.rank, r.streak, r.bestStreak])).toEqual([
      ['x', 3, 3, 1, 3, 3],
      ['y', 2, 3, 2, 1, 1],
    ])
  })

  it('a wrong call ends a streak but keeps the best one', () => {
    const [row] = ghostLeagueStandings([pick('x', 3, 'a'), pick('x', 4, 'b'), pick('x', 5, 'e'), pick('x', 6, 'd')], chopped)
    expect(row).toMatchObject({ correct: 3, streak: 1, bestStreak: 2 })
  })

  it('a chop week skipped after the first pick ends the streak; the weeks before the first pick do not', () => {
    // First pick week 5: weeks 3 and 4 never count against z. Week 6 skipped after week 5 resets it.
    const [z] = ghostLeagueStandings([pick('z', 5, 'c')], chopped)
    expect(z).toMatchObject({ correct: 1, settled: 1, streak: 0, bestStreak: 1 })
    const [w] = ghostLeagueStandings([pick('w', 5, 'c'), pick('w', 6, 'd')], chopped)
    expect(w).toMatchObject({ streak: 2, bestStreak: 2 })
  })

  it('a week not chopped yet neither builds nor breaks a streak; managers level on calls and picks share a rank', () => {
    const rows = ghostLeagueStandings([pick('p', 6, 'd'), pick('p', 7, 'a'), pick('q', 6, 'd'), pick('r', 6, 'a')], chopped)
    expect(rows.map((r) => [r.rosterId, r.rank, r.streak])).toEqual([['p', 1, 1], ['q', 1, 1], ['r', 3, 0]])
  })

  it('the store gives every viewer the table, and a chopped viewer their own rank', async () => {
    db.events = []
    db.chopped = [{ rosterId: 'a', choppedInPeriod: 3 }, { rosterId: 'b', choppedInPeriod: 4 }]
    db.events.push({ leagueId: 'L1', eventType: 'next_chop_pick', metadata: { season: 2026, week: 4, pickerRosterId: 'a', pickedRosterId: 'b' }, createdAt: new Date('2026-10-20') })
    const mine = await loadNextChopPickState('L1', 'a')
    expect(mine!.ghost).toEqual({
      // Pick'em (lib/guillotine/pickem.ts): season points are chop calls plus top-scorer calls; one point leads, so
      // it carries the Sharpshooter badge.
      rows: [{ rosterId: 'a', name: 'Team A', correct: 1, settled: 1, topCorrect: 0, topSettled: 0, points: 1, rank: 1, streak: 1, bestStreak: 1, badges: ['sharpshooter'], isMe: true }],
      me: { rank: 1, of: 1, streak: 1, bestStreak: 1, points: 1, badges: ['sharpshooter'] },
    })
    const survivor = await loadNextChopPickState('L1', 'c')
    expect(survivor!.ghost.me).toBeNull()
    expect(survivor!.ghost.rows).toHaveLength(1)
  })

  type Me = { rank: number; of: number; streak: number; bestStreak: number } | null
  const ghostState = (over = {}) => ({
    week: 6, locksWeek: 6, canPick: false, myPick: null, candidates: [], leaderboard: [], lastResult: null,
    ghost: {
      rows: [
        { rosterId: 'a', name: 'Team A', correct: 3, settled: 4, rank: 1, streak: 2, bestStreak: 2, isMe: false },
        { rosterId: 'b', name: 'Team B', correct: 1, settled: 2, rank: 2, streak: 0, bestStreak: 1, isMe: true },
      ],
      me: { rank: 2, of: 2, streak: 0, bestStreak: 1 } as Me,
    },
    ...over,
  })

  it('the card shows ranks, calls and streaks; a chopped viewer sees their own rank', () => {
    render(<GuillotineGhostLeague state={ghostState({ canPick: true })} />)
    // Rank, name, chop calls, season points (an older payload without `points` shows the chop calls), streak.
    expect(screen.getByTestId('guillotine-ghost-row-a').textContent).toBe('1Team A3 of 432')
    expect(screen.getByTestId('guillotine-ghost-row-b').textContent).toBe('2You · Team B1 of 21—')
    expect(screen.getByTestId('guillotine-ghost-me').textContent).toBe('You are #2 of 2 · best 1')
  })

  it('a survivor sees the table without a rank line; nothing shows until a chopped manager has picked', () => {
    const first = render(<GuillotineGhostLeague state={ghostState({ ghost: { ...ghostState().ghost, me: null } })} />)
    expect(screen.getByTestId('guillotine-ghost-board')).toBeTruthy()
    expect(screen.queryByTestId('guillotine-ghost-me')).toBeNull()
    first.unmount()
    const second = render(<GuillotineGhostLeague state={ghostState({ ghost: { rows: [], me: null } })} />)
    expect(screen.queryByTestId('guillotine-ghost-league')).toBeNull()
    second.unmount()
    // A chopped manager with no pick yet is told how to join.
    render(<GuillotineGhostLeague state={ghostState({ canPick: true, ghost: { rows: [], me: null } })} />)
    expect(screen.getByTestId('guillotine-ghost-me').textContent).toContain('Make a “Who’s next?” pick to join')
  })

  it('🛑 the Chop page draws it right under the graveyard', () => {
    const summary = {
      weekOrPeriod: 6,
      myRosterId: 'r1',
      dangerTiers: [
        { rosterId: 'r1', displayName: 'Axes', tier: 'safe', pointsFromChopZone: 20 },
        { rosterId: 'r2', displayName: 'Blades', tier: 'chop_zone', pointsFromChopZone: 0 },
      ],
      home: { scores: { r1: 100, r2: 80 }, chopped: [{ rosterId: 'r8', name: 'Cleavers', week: 4, points: 70 }] },
    }
    render(<GuillySurvivalBoard board={boardFromNativeSummary(summary as never)} afterGraveyard={<GuillotineGhostLeague state={ghostState()} />} />)
    const graveCard = screen.getByTestId('gsb-graveyard').closest('section')!
    expect(graveCard.nextElementSibling).toBe(screen.getByTestId('guillotine-ghost-league'))
  })
})
