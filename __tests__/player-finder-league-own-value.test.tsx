/**
 * Player Finder's Value column outside football: each league's own board, the one its trade grades use.
 * PR 5415 took the football price off these pages and left the column empty; this puts the right number there.
 */
import React from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core/players',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => (
    <a href={href} {...(rest as Record<string, string>)}>
      {children}
    </a>
  ),
}))

const h = vi.hoisted(() => ({ price: vi.fn() }))
vi.mock('@/lib/sport-values/leagueValueBoard', () => ({
  isBoardValueSport: (s: string) => ['NBA', 'MLB', 'NHL', 'NCAAB', 'SOCCER'].includes(s),
  loadLeagueValueBoard: vi.fn(),
  boardPlayerValue: h.price,
}))

import PlayerFinder from '@/components/core-app/screens/PlayerFinder'
import { loadPlayerBoardValues, MAX_BOARD_LEAGUES, type PlayerBoardValues } from '@/lib/core-app/playerBoardValues'
import type { PlayerDetail } from '@/lib/core-app/playerFinder'
import { finderCopy } from '@/lib/core-app/playerFinderCopy'

const EDWARDS = { sport: 'NBA', source: 'sleeper', externalId: 'sleeper:2133', sleeperId: '2133', name: 'Anthony Edwards' }
const slot = (leagueId: string, over: Record<string, unknown> = {}) => ({ leagueId, sport: 'NBA', platform: 'sleeper', isYours: false, ...over })
const price = (over: Record<string, unknown> = {}) => ({
  available: true,
  data: { value: 1388.4, dynastyValue: null, unit: 'fantasy points', scheduleKnown: true, ...over },
})
/** The board is only a tag here, so a price can say which league it was asked for. */
const board = vi.fn(async (leagueId: string) => ({ leagueId }) as never)

beforeEach(() => {
  board.mockClear()
  h.price.mockReset().mockReturnValue(price())
})
afterEach(cleanup)

describe('his value on each league’s own board', () => {
  it('gives a one-season league what is left of this season, and a dynasty league its longer number', async () => {
    h.price.mockImplementation((b: { leagueId: string }) => price(b.leagueId === 'dyn' ? { dynastyValue: 7947.6 } : {}))
    expect(await loadPlayerBoardValues(EDWARDS, [slot('one'), slot('dyn')], board)).toEqual({
      one: { value: 1388, unit: 'fantasy points', dynasty: false, fullSeason: false },
      dyn: { value: 7948, unit: 'fantasy points', dynasty: true, fullSeason: false },
    })
  })

  it('never asks a league of another sport: the same number is someone else there', async () => {
    const out = await loadPlayerBoardValues(EDWARDS, [slot('nfl', { sport: 'NFL' }), slot('nba'), slot('blank', { sport: null })], board)
    expect(Object.keys(out)).toEqual(['nba'])
    expect(board.mock.calls.map((c) => c[0])).toEqual(['nba'])
  })

  it('leaves football to the football chart', async () => {
    expect(await loadPlayerBoardValues({ ...EDWARDS, sport: 'NFL' }, [slot('nfl', { sport: 'NFL' })], board)).toEqual({})
    expect(board).not.toHaveBeenCalled()
  })

  it('keeps a zero, and leaves out a league that cannot price him or could not be read', async () => {
    h.price.mockImplementation((b: { leagueId: string }) =>
      b.leagueId === 'none' ? { available: false, reason: 'too few games' } : price({ value: 0 }))
    board.mockImplementationOnce(async () => { throw new Error('down') })
    const out = await loadPlayerBoardValues(EDWARDS, [slot('broken'), slot('none'), slot('zero')], board)
    expect(out).toEqual({ zero: { value: 0, unit: 'fantasy points', dynasty: false, fullSeason: false } })
  })

  it('asks for his own leagues first, two at a time, and stops at the limit', async () => {
    let open = 0
    let most = 0
    board.mockImplementation(async (leagueId: string) => {
      most = Math.max(most, ++open)
      await new Promise((r) => setTimeout(r, 2))
      open--
      return { leagueId } as never
    })
    const others = Array.from({ length: MAX_BOARD_LEAGUES + 3 }, (_, i) => slot(`o${i}`))
    const out = await loadPlayerBoardValues(EDWARDS, [...others, slot('mine', { isYours: true })], board)
    expect(board.mock.calls[0]![0]).toBe('mine')
    expect(Object.keys(out)).toHaveLength(MAX_BOARD_LEAGUES)
    expect(most).toBe(2)
  })

  it('looks a Yahoo player up by the id Yahoo rosters use', async () => {
    const yahoo = { ...EDWARDS, source: 'rolling_insights', externalId: '77', sleeperId: null }
    await loadPlayerBoardValues(yahoo, [slot('y', { platform: 'yahoo' })], board)
    expect(h.price.mock.calls[0]![1]).toEqual({ playerId: '77', rosterPlayerId: 'rolling_insights:77', name: 'Anthony Edwards' })
  })
})

describe('Player Finder’s league table', () => {
  const none = { available: false, reason: 'none on file' }
  const row = (leagueId: string, leagueName: string, isYours: boolean) => ({
    leagueId, leagueName, platform: 'sleeper', platformLeagueId: leagueId, sport: 'NBA', season: 2026, teamName: isYours ? 'Chimmy Me' : 'Lakers',
    ownerName: null, slot: 'STARTER', isYours, isDynasty: false, currentWeek: 1,
  })
  const detail = {
    player: { ...EDWARDS, position: 'SG', team: 'MIN', imageUrl: null, number: 5, rosteredIn: 2, platforms: ['sleeper'] },
    identityResolved: true,
    bio: { height: null, weight: null, age: 25, college: null },
    injury: none, seasonStats: none, projection: none, afBaseline: none, game: none, nextGames: none, snapShare: none, positionRank: none,
    leagues: { available: true, data: [row('L1', 'Road To Glory', true), row('L2', 'Hoop Dreams', false)] },
    kickoffs: {}, scheduleWeek: null, kickoffsUnresolved: 0,
    impact: { available: true, data: [] },
    recommendedMoves: { available: true, data: [] },
    freshness: { label: '1m ago', stale: false },
    rosterCoverage: { unmatched: [] },
  } as unknown as PlayerDetail
  const show = async (boardValues: Promise<PlayerBoardValues> | null, rows?: unknown[]) => {
    const shown = rows ? { ...detail, leagues: { available: true, data: rows } } : detail
    const props = { query: 'Edwards', matches: [detail.player], detail: shown, leagueCount: 2, nowIso: '2026-12-31T17:00:00.000Z', boardValues }
    let view!: ReturnType<typeof render>
    await act(async () => { view = render(<PlayerFinder {...(props as never as React.ComponentProps<typeof PlayerFinder>)} />) })
    return view.container
  }
  const cells = (c: HTMLElement) => [...c.querySelectorAll('td.af-pf-col-value')].map((e) => e.textContent)
  const VALUE: PlayerBoardValues = { L1: { value: 7948, unit: 'fantasy points', dynasty: true, fullSeason: false } }

  it('shows the number, a dash where there is none, what it counts, and no FantasyCalc', async () => {
    const c = await show(Promise.resolve(VALUE))
    expect(cells(c)).toEqual(['7,948', '—'])
    expect(c.querySelector('td .af-pf-value-inline')?.textContent).toBe('value 7,948')
    expect(c.querySelector('.af-pf-table ~ .af-pf-value-note, table ~ .af-pf-value-note')?.textContent).toBe(finderCopy('en').boardValueNote(Object.values(VALUE)))
    expect(c.textContent).not.toMatch(/FantasyCalc/i)
  })

  it('shows it on the phone’s league cards too, which replace the table there', async () => {
    const c = await show(Promise.resolve(VALUE))
    const cards = c.querySelector<HTMLElement>('.af-pf-cards')!
    expect([...cards.querySelectorAll('.af-pf-lcard-meta')].map((e) => e.querySelector('.af-pf-value-inline')?.textContent ?? null)).toEqual([' · value 7,948', null])
    expect(cards.querySelectorAll('.af-pf-value-note')).toHaveLength(1)
  })

  it('says what the numbers count only while one of them is on screen', async () => {
    // Nobody of his is on your teams, so the four leagues where someone else has him start folded.
    const others = ['A', 'B', 'C', 'D'].map((id) => row(id, `League ${id}`, false))
    const c = await show(Promise.resolve({ A: { ...VALUE.L1!, dynasty: false }, D: VALUE.L1! }), others)
    expect(c.querySelector('.af-pf-value-note')).toBeNull()
    const open = [...c.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === finderCopy('en').showOtherRows(4))!
    await act(async () => { open.click() })
    expect(cells(c)).toEqual(['7,948', '—', '—', '7,948'])
    expect(c.querySelector('.af-pf-value-note')?.textContent).toContain('Dynasty leagues add future seasons')
  })

  it('draws the table before the numbers arrive', async () => {
    let arrive!: (v: PlayerBoardValues) => void
    const c = await show(new Promise((r) => { arrive = r }))
    expect(c.textContent).toContain('Road To Glory')
    expect(cells(c)).toEqual(['…', '…'])
    expect(c.querySelector('.af-pf-value-note')).toBeNull()
    await act(async () => { arrive(VALUE) })
    expect(cells(c)).toEqual(['7,948', '—'])
  })

  it('opens the next player at once, without holding the old page for his numbers', async () => {
    const page = (name: string, id: string, boardValues: Promise<PlayerBoardValues>) => {
      const player = { ...detail.player, name, externalId: `sleeper:${id}`, sleeperId: id }
      const props = { query: name, matches: [player], detail: { ...detail, player }, leagueCount: 2, nowIso: '2026-12-31T17:00:00.000Z', boardValues }
      return <PlayerFinder {...(props as never as React.ComponentProps<typeof PlayerFinder>)} />
    }
    let view!: ReturnType<typeof render>
    await act(async () => { view = render(page('Anthony Edwards', '2133', Promise.resolve(VALUE))) })
    expect(cells(view.container)).toEqual(['7,948', '—'])
    // Next.js opens a page inside a transition, and a transition keeps the old screen while a shown number waits.
    await act(async () => { React.startTransition(() => view.rerender(page('Tyrese Haliburton', '2130', new Promise(() => {})))) })
    expect(view.container.textContent).toContain('Tyrese Haliburton')
    expect(cells(view.container)).toEqual(['…', '…'])
  })

  it('has no Value column without the plan', async () => {
    const c = await show(null)
    expect(c.textContent).toContain('Road To Glory')
    expect(c.querySelector('.af-pf-col-value')).toBeNull()
  })
})

describe('the line that says what the numbers count', () => {
  const v = (over: Partial<PlayerBoardValues[string]> = {}) => ({ unit: 'fantasy points' as const, dynasty: false, fullSeason: false, ...over })
  it('says it for each kind of league, in both languages', () => {
    const en = finderCopy('en').boardValueNote
    const es = finderCopy('es').boardValueNote
    expect(en([v()])).toBe('Value: the fantasy points he adds over a free agent, for the rest of this season.')
    expect(en([v({ fullSeason: true })])).toBe('Value: the fantasy points he adds over a free agent, over a full season.')
    expect(en([v({ dynasty: true })])).toBe('Value: the fantasy points he adds over a free agent, over several seasons. Later seasons count less.')
    expect(en([v(), v({ dynasty: true })])).toContain('Dynasty leagues add future seasons, which count less.')
    expect(en([v({ unit: 'category score' })])).toContain('the category score he adds')
    expect(en([v({ unit: 'category score' }), v()])).toContain('fantasy points (category score in category leagues)')
    expect(es([v()])).toBe('Valor: los puntos de fantasy que suma frente a un agente libre en lo que queda de temporada.')
    expect(es([v({ fullSeason: true })])).toContain('en una temporada completa.')
    expect(es([v({ dynasty: true })])).toContain('en varias temporadas. Las más lejanas cuentan menos.')
    expect(es([v({ unit: 'category score' })])).toContain('el puntaje de categorías que suma')
  })
})
