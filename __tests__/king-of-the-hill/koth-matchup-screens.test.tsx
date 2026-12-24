/**
 * What a phone shows during a King of the Hill week (played on a real database, 2026-12-24):
 *   - the King's total is his players' points plus the crown's bonus, and the score says so;
 *   - the League tab, the only league page the bottom bar opens, says who is King;
 *   - the format is named in words, not by its stored key.
 */
// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UserLeague } from '@/app/dashboard/types'
import { conceptOverlayLabel } from '@/lib/matchup-center/conceptOverlay'
import type { MatchupCenterPayload } from '@/lib/matchup-center/types'
import { KOTH_DEFAULT_RULES } from '@/lib/king-of-the-hill/rules'
import type { KothHomeView } from '@/lib/king-of-the-hill/service'

vi.mock('@/components/league/native/screens/NativeStandingsScreen', () => ({ NativeStandingsScreen: () => <div data-testid="standings-stub" /> }))
vi.mock('@/components/league/LeagueActivityTab', () => ({ LeagueActivityTab: () => <div /> }))

import { CrownBonusNote } from '@/components/league/native/screens/CrownBonusNote'
import { NativeLeaguePageScreen } from '@/components/league/native/screens/NativeLeaguePageScreen'
import { RedraftScoreBug } from '@/components/league/native/screens/RedraftScreenParts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const side = (rosterId: string, teamName: string, over: Record<string, unknown> = {}) => ({
  rosterId, teamName, avatarUrl: null, record: { wins: 4, losses: 4, ties: 0 }, winPct: 0.5, totalPoints: 0,
  projectedTotal: 0, projectedTotalIncludesFallback: true, starters: [], remainingStarters: 0, ...over,
})
const payload = (left: Record<string, unknown>, right: Record<string, unknown> = {}) => ({
  leagueId: 'l', season: 2026, week: 9, sport: 'NFL', matchupStatus: 'live', conceptOverlay: conceptOverlayLabel('king_of_the_hill'),
  left: side('a', 'Gridiron Kings', left), right: side('b', 'Turf Titans', right), winProbabilityLeft: null,
}) as unknown as MatchupCenterPayload

describe('the score card', () => {
  it('says the King’s total holds the crown’s 10 points, on his side only', () => {
    render(<RedraftScoreBug payload={payload({ totalPoints: 44.8, crown: { points: 10, perWeek: 10 } })} week={9} />)
    const notes = screen.getAllByTestId('crown-bonus')
    expect(notes).toHaveLength(1)
    expect(notes[0].textContent).toBe('King +10 bonus points, included in the score')
    expect(notes[0].closest('[data-side]')?.getAttribute('data-side')).toBe('left')
    expect(screen.getByText('Format: King of the Hill')).toBeTruthy()
  })

  it('no crown, no note', () => {
    render(<RedraftScoreBug payload={payload({ totalPoints: 44.8 })} week={9} />)
    expect(screen.queryByTestId('crown-bonus')).toBeNull()
  })

  it('names what the crown will pay before a point is scored, and nothing when the league set it to 0', () => {
    const { container, rerender } = render(<CrownBonusNote crown={{ points: 0, perWeek: 7.5 }} />)
    expect(container.textContent).toBe('King +7.5 bonus points this week')
    rerender(<CrownBonusNote crown={{ points: 0, perWeek: 0 }} />)
    expect(container.textContent).toBe('')
  })
})

describe('the format’s name', () => {
  it.each([
    ['king_of_the_hill', 'Format: King of the Hill'],
    ['guillotine', 'Format: Guillotine'],
    ['big_brother', 'Format: Big Brother'],
    ['merged_devy_c2c', 'Format: Campus to Canton'],
    ['dynasty_idp', 'Format: Dynasty IDP'],
    ['', null],
    [null, null],
  ])('%s reads as %s', (variant, label) => expect(conceptOverlayLabel(variant)).toBe(label))
})

describe('the League tab', () => {
  const league = (over: Record<string, unknown> = {}) =>
    ({ id: 'lg1', name: 'Hill', sport: 'NFL', season: 2026, platform: 'allfantasy', status: 'in_season', ...over }) as unknown as UserLeague
  const status: KothHomeView = {
    rules: { ...KOTH_DEFAULT_RULES }, season: 2026, king: { rosterId: 'r1', teamName: 'Bench Mob', sinceWeek: 3 }, champion: null, pastKings: [], history: [],
    next: { phase: 'regular', week: 6, roundName: null, situation: 'game', opponent: { rosterId: 'r2', teamName: 'Hail Marys' }, bonus: 10 },
    viewer: { isKing: false, playsKing: false, isChampion: false },
  }
  const card = (rosterId: string, extra: Record<string, unknown> = {}) => ({ rosterId, name: rosterId, avatarUrl: null, record: '1-0', points: 20, projected: null, isYou: false, ...extra })
  const stub = () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url)
      const body = url.includes('king-of-the-hill') ? status
        : url.includes('week-cards') ? { season: 2026, week: 6, cards: [{ id: 'g1', label: null, status: 'live', mine: false, games: 1, homeWinProbability: null, home: card('r1', { crown: { points: 10, perWeek: 10 } }), away: card('r2') }] }
          : {}
      return new Response(JSON.stringify(body), { status: 200 })
    }))
    return calls
  }

  it('🛑 opens with who is King and this week’s game; the rules fold away under it', async () => {
    stub()
    render(<NativeLeaguePageScreen league={league({ leagueVariant: 'king_of_the_hill' })} isCommissioner={false} onSelectTab={vi.fn()} />)
    const home = await screen.findByTestId('koth-home')
    expect(within(home).getByTestId('koth-home-title').textContent).toBe('Bench Mob wears the crown')
    expect(within(home).getByTestId('koth-home-lines').textContent).toBe('Week 6King vs Hail Marys with +10 points')
    const folded = within(home).getByTestId('koth-home-history')
    expect(folded.hasAttribute('open')).toBe(false)
    expect(within(folded).getByTestId('koth-home-rules').textContent).toContain('Winning the weekly matchup')
    // First on the page, above the week's matchups.
    const matchups = await screen.findByTestId('league-page-matchups')
    expect(home.compareDocumentPosition(matchups) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // And the King's own card in that list carries the bonus.
    expect((await screen.findByTestId('league-page-crown-r1')).textContent).toContain('King +10')
    expect(screen.queryByTestId('league-page-crown-r2')).toBeNull()
  })

  it('“League history” opens the Record Book, where a finished season’s champion is', async () => {
    stub()
    const onSelectTab = vi.fn()
    const onOpenRecordBook = vi.fn()
    render(<NativeLeaguePageScreen league={league()} isCommissioner={false} onSelectTab={onSelectTab} onOpenRecordBook={onOpenRecordBook} />)
    fireEvent.click(await screen.findByTestId('league-page-history'))
    expect(onOpenRecordBook).toHaveBeenCalledTimes(1)
    expect(onSelectTab).not.toHaveBeenCalled()
  })

  it('any other league is unchanged, and never asks for a crown', async () => {
    const calls = stub()
    render(<NativeLeaguePageScreen league={league()} isCommissioner={false} onSelectTab={vi.fn()} />)
    await waitFor(() => expect(calls.some((u) => u.includes('week-cards'))).toBe(true))
    expect(screen.queryByTestId('koth-home')).toBeNull()
    expect(calls.some((u) => u.includes('king-of-the-hill'))).toBe(false)
  })
})
