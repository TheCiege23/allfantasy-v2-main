/**
 * Chopped managers' pick'em (lib/guillotine/pickem.ts, nextChopPickStore.ts, GuillotineNextChopPick.tsx,
 * GuillotineGhostLeague.tsx): the second weekly pick, "Top scorer", the combined season table, and the badges.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const db = vi.hoisted(() => ({
  events: [] as Array<{ leagueId: string; eventType: string; metadata: Record<string, unknown>; createdAt: Date }>,
  chopped: [] as Array<{ rosterId: string; choppedInPeriod: number | null }>,
  rosters: ['a', 'b', 'c', 'd', 'e'],
  scores: [] as Array<{ rosterId: string; weekOrPeriod: number; periodPoints: number; season: number | null }>,
  scoreReads: 0,
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => ({ sport: 'NFL', season: 2026 })) },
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
    guillotinePeriodScore: {
      findMany: vi.fn(async ({ where }: { where: { weekOrPeriod: { in: number[] } } }) => {
        db.scoreReads += 1
        return db.scores.filter((s) => where.weekOrPeriod.in.includes(s.weekOrPeriod))
      }),
    },
  },
}))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig: vi.fn(async () => ({ eliminationStartWeek: 2, eliminationEndWeek: 20 })) }))
vi.mock('@/lib/guillotine/lateStartSeats', () => ({ guillotineFantasyWeekAt: vi.fn(async () => 5) }))
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({
  resolveRosterDisplayNames: vi.fn(async (_l: string, ids: string[]) => new Map(ids.map((id) => [id, `Team ${id.toUpperCase()}`]))),
}))

import { pickemBadges, pickemSeasonPoints, pickemStandings, topScorersByWeek, topScorerTally, ORACLE_STREAK } from '@/lib/guillotine/pickem'
import type { NextChopPick } from '@/lib/guillotine/nextChopPick'
import { loadNextChopPickState, loadPickemSeasonPoints, saveTopScorerPick, saveNextChopPick } from '@/lib/guillotine/nextChopPickStore'
import { GuillotineNextChopPick } from '@/components/guillotine/GuillotineNextChopPick'
import { GuillotineGhostLeague } from '@/components/guillotine/GuillotineGhostLeague'

const pick = (pickerRosterId: string, week: number, pickedRosterId: string, at = '2026-11-01T00:00:00Z'): NextChopPick => ({ pickerRosterId, week, pickedRosterId, at })
const score = (rosterId: string, week: number, points: number) => ({ rosterId, week, points })

describe('who scored the most', () => {
  const chopped = new Map([['a', 3], ['b', 4]])

  it('the best score of a settled week, among the teams alive in it', () => {
    // Week 4: 'a' was chopped in week 3, so its stray 200 does not count; 'b' (chopped IN week 4) was alive.
    const top = topScorersByWeek([score('a', 4, 200), score('b', 4, 90), score('c', 4, 120), score('d', 4, 110)], chopped)
    expect([...top.get(4)!]).toEqual(['c'])
  })

  it('🛑 a tie at the top counts for every tied team (to the cent)', () => {
    const top = topScorersByWeek([score('c', 3, 101.3), score('d', 3, 101.30000001), score('e', 3, 99)], chopped)
    expect([...top.get(3)!].sort()).toEqual(['c', 'd'])
  })

  it('a week whose chop has not landed is not settled: no top scorer yet', () => {
    expect(topScorersByWeek([score('c', 5, 150)], chopped).has(5)).toBe(false)
  })

  it('one point for each right top-scorer pick; the latest pick a week counts; an unsettled week is not counted', () => {
    const top = new Map([[3, new Set(['c', 'd'])], [4, new Set(['e'])]])
    const t = topScorerTally([pick('x', 3, 'd'), pick('x', 4, 'c', '2026-11-01'), pick('x', 4, 'e', '2026-11-02'), pick('x', 5, 'e'), pick('y', 3, 'e')], top)
    expect(t.get('x')).toEqual({ correct: 2, settled: 2 })
    expect(t.get('y')).toEqual({ correct: 0, settled: 1 })
  })
})

describe('the season table and the badges', () => {
  const chopped = new Map([['a', 3], ['b', 4], ['c', 5], ['d', 6]])
  const top = new Map([[3, new Set(['e'])], [4, new Set(['e'])], [5, new Set(['d'])], [6, new Set(['e'])]])

  it('season points are chops called plus top scorers called, ranked by points then fewer settled picks', () => {
    const rows = pickemStandings({
      // x: three chops in a row (weeks 4-6). y: one chop. z: no chop picks at all, three top scorers.
      chopPicks: [pick('x', 4, 'b'), pick('x', 5, 'c'), pick('x', 6, 'd'), pick('y', 3, 'a')],
      topPicks: [pick('y', 3, 'e'), pick('y', 4, 'e'), pick('y', 5, 'a'), pick('z', 3, 'e'), pick('z', 4, 'e'), pick('z', 6, 'e')],
      choppedWeekByRoster: chopped,
      topByWeek: top,
    })
    expect(rows.map((r) => [r.rosterId, r.correct, r.topCorrect, r.points, r.rank, r.streak, r.badges])).toEqual([
      // x and z: 3 points on 3 settled picks each — level, sharing first; y: 3 points on 4 picks.
      ['x', 3, 0, 3, 1, 3, ['oracle', 'sharpshooter']],
      ['z', 0, 3, 3, 1, 0, ['sharpshooter']],
      ['y', 1, 2, 3, 3, 0, ['sharpshooter']],
    ])
  })

  it('Oracle needs three chops called IN A ROW; Sharpshooter is shared by everyone level at the top, never at zero', () => {
    expect(ORACLE_STREAK).toBe(3)
    const b = pickemBadges([
      { rosterId: 'p', points: 4, bestStreak: 2 },
      { rosterId: 'q', points: 4, bestStreak: 3 },
      { rosterId: 'r', points: 1, bestStreak: 0 },
    ])
    expect(Object.fromEntries(b)).toEqual({ p: ['sharpshooter'], q: ['oracle', 'sharpshooter'], r: [] })
    expect(pickemBadges([{ rosterId: 'p', points: 0, bestStreak: 0 }]).get('p')).toEqual([])
  })

  it('season points by roster, for Redemption’s tie-break', () => {
    expect(pickemSeasonPoints([{ rosterId: 'a', points: 2 }, { rosterId: 'b', points: 0 }])).toEqual(new Map([['a', 2], ['b', 0]]))
  })
})

describe('the store', () => {
  beforeEach(() => {
    db.events = []
    db.scores = []
    db.scoreReads = 0
    db.chopped = [{ rosterId: 'a', choppedInPeriod: 3 }, { rosterId: 'b', choppedInPeriod: 4 }]
  })

  it('a top-scorer pick has the chop pick’s rules: chopped managers, the open week, a team still alive', async () => {
    expect(await saveTopScorerPick({ leagueId: 'L1', viewerRosterId: 'a', userId: 'u-a', week: 6, pickedRosterId: 'c' })).toEqual({ ok: true, week: 6 })
    expect(db.events[0]).toMatchObject({ eventType: 'top_scorer_pick', metadata: { season: 2026, week: 6, pickerRosterId: 'a', pickedRosterId: 'c', userId: 'u-a' } })
    expect(await saveTopScorerPick({ leagueId: 'L1', viewerRosterId: 'c', userId: 'u', week: 6, pickedRosterId: 'd' })).toEqual({ ok: false, reason: 'not_chopped' })
    expect(await saveTopScorerPick({ leagueId: 'L1', viewerRosterId: 'a', userId: 'u', week: 5, pickedRosterId: 'd' })).toEqual({ ok: false, reason: 'closed' })
    expect(await saveTopScorerPick({ leagueId: 'L1', viewerRosterId: 'a', userId: 'u', week: 6, pickedRosterId: 'b' })).toEqual({ ok: false, reason: 'not_alive' })
    expect(db.events).toHaveLength(1)
  })

  it('the two picks are kept apart: each one is the viewer’s own for the open week', async () => {
    await saveNextChopPick({ leagueId: 'L1', viewerRosterId: 'a', userId: 'u-a', week: 6, pickedRosterId: 'd' })
    await saveTopScorerPick({ leagueId: 'L1', viewerRosterId: 'a', userId: 'u-a', week: 6, pickedRosterId: 'c' })
    expect(await loadNextChopPickState('L1', 'a')).toMatchObject({ week: 6, myPick: 'd', myTopPick: 'c' })
  })

  it('no top-scorer picks: the week scores are never read', async () => {
    db.events.push({ leagueId: 'L1', eventType: 'next_chop_pick', metadata: { season: 2026, week: 4, pickerRosterId: 'a', pickedRosterId: 'b' }, createdAt: new Date('2026-10-20') })
    const state = await loadNextChopPickState('L1', 'a')
    expect(db.scoreReads).toBe(0)
    expect(state!.lastTopResult).toBeNull()
  })

  it('a settled top-scorer pick shows on the table, and the viewer sees who really scored the most', async () => {
    db.events.push({ leagueId: 'L1', eventType: 'top_scorer_pick', metadata: { season: 2026, week: 4, pickerRosterId: 'a', pickedRosterId: 'c' }, createdAt: new Date('2026-10-20') })
    db.events.push({ leagueId: 'L1', eventType: 'next_chop_pick', metadata: { season: 2026, week: 4, pickerRosterId: 'a', pickedRosterId: 'b' }, createdAt: new Date('2026-10-20') })
    db.scores = [
      { rosterId: 'c', weekOrPeriod: 4, periodPoints: 110, season: 2026 },
      { rosterId: 'd', weekOrPeriod: 4, periodPoints: 130, season: 2026 },
      { rosterId: 'e', weekOrPeriod: 4, periodPoints: 130, season: 2026 },
    ]
    const state = await loadNextChopPickState('L1', 'a')
    expect(state!.lastTopResult).toEqual({ week: 4, pickedName: 'Team C', correct: false, topNames: ['Team D', 'Team E'] })
    expect(state!.ghost.rows).toEqual([
      { rosterId: 'a', name: 'Team A', correct: 1, settled: 1, topCorrect: 0, topSettled: 1, points: 1, rank: 1, streak: 1, bestStreak: 1, badges: ['sharpshooter'], isMe: true },
    ])
    expect(state!.ghost.me).toEqual({ rank: 1, of: 1, streak: 1, bestStreak: 1, points: 1, badges: ['sharpshooter'] })
  })

  it('season points for Redemption: chops plus top scorers; nothing picked is an empty map, and a failed read never throws', async () => {
    expect(await loadPickemSeasonPoints('L1', 2026)).toEqual(new Map())
    db.events.push({ leagueId: 'L1', eventType: 'top_scorer_pick', metadata: { season: 2026, week: 4, pickerRosterId: 'a', pickedRosterId: 'd' }, createdAt: new Date('2026-10-20') })
    db.events.push({ leagueId: 'L1', eventType: 'next_chop_pick', metadata: { season: 2026, week: 4, pickerRosterId: 'a', pickedRosterId: 'b' }, createdAt: new Date('2026-10-20') })
    db.scores = [{ rosterId: 'd', weekOrPeriod: 4, periodPoints: 130, season: 2026 }]
    expect(await loadPickemSeasonPoints('L1', 2026)).toEqual(new Map([['a', 2]]))
    const { prisma } = await import('@/lib/prisma')
    vi.mocked(prisma.guillotineRosterState.findMany).mockRejectedValueOnce(new Error('db blip'))
    expect(await loadPickemSeasonPoints('L1', 2026)).toEqual(new Map())
  })
})

describe('the page', () => {
  beforeEach(cleanup)
  const state = (over = {}) => ({
    week: 6, locksWeek: 6, canPick: true, myPick: null as string | null, myTopPick: null as string | null,
    candidates: [{ rosterId: 'c', name: 'Team C' }, { rosterId: 'd', name: 'Team D' }],
    leaderboard: [], lastResult: null,
    lastTopResult: { week: 4, pickedName: 'Team C', correct: false, topNames: ['Team D', 'Team E'] },
    ghost: { rows: [], me: null },
    ...over,
  })

  it('a chopped manager picks a top scorer on the same card, saved as its own action', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, nextChopPick: state({ myTopPick: 'c' }) }) }))
    vi.stubGlobal('fetch', fetchMock)
    const onSaved = vi.fn()
    render(<GuillotineNextChopPick leagueId="L1" state={state() as never} onSaved={onSaved} />)
    expect(screen.getByTestId('guillotine-top-scorer-last').textContent).toBe('Week 4 top scorer: you picked Team C — it was Team D and Team E.')
    fireEvent.change(screen.getByTestId('guillotine-top-scorer-select'), { target: { value: 'c' } })
    fireEvent.click(screen.getByTestId('guillotine-top-scorer-save'))
    await waitFor(() => expect(screen.getByTestId('guillotine-top-scorer-mine').textContent).toBe('Your top scorer: Team C'))
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ action: 'top_scorer_pick', week: 6, rosterId: 'c' })
    // The chop pick was not touched: its button still waits for a choice.
    expect((screen.getByTestId('guillotine-next-chop-save') as HTMLButtonElement).disabled).toBe(true)
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ myTopPick: 'c' }))
    vi.unstubAllGlobals()
  })

  it('the Ghost league shows season points and badges', () => {
    const row = (rosterId: string, over = {}) => ({ rosterId, name: `Team ${rosterId.toUpperCase()}`, correct: 3, settled: 3, topCorrect: 1, topSettled: 2, points: 4, rank: 1, streak: 3, bestStreak: 3, badges: [] as string[], isMe: false, ...over })
    render(
      <GuillotineGhostLeague
        state={state({ canPick: true, ghost: { rows: [row('a', { badges: ['oracle', 'sharpshooter'] }), row('b', { points: 1, correct: 1, topCorrect: 0, rank: 2, streak: 0, isMe: true })], me: { rank: 2, of: 2, streak: 0, bestStreak: 3, points: 1, badges: [] } } }) as never}
      />,
    )
    expect(screen.getByTestId('guillotine-ghost-points-a').textContent).toBe('4')
    expect(screen.getByTestId('guillotine-ghost-badge-oracle').getAttribute('title')).toBe('Called 3 chops in a row this season')
    expect(screen.getByTestId('guillotine-ghost-badge-sharpshooter').textContent).toBe('Sharpshooter')
    expect(screen.getByTestId('guillotine-ghost-me').textContent).toBe('You are #2 of 2 · 1 point · best 3')
  })
})
