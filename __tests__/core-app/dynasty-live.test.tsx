import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DynastyLiveScores } from '@/components/core-app/screens/DynastyLiveScores'
import { LiveScores, top25Href, type LiveScoresProps } from '@/components/core-app/screens/LiveScores'
import { OpenLeagueLink } from '@/components/core-app/LeagueTabs'
import { leagueSwitchHref } from '@/lib/league/leagueSwitchHref'

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('sport=NFL&scope=all&league=x'),
  usePathname: () => '/core/live', useRouter: () => ({ prefetch() {} }),
}))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const snapshot: LiveScoresProps = {
  selectedLeagueId: 'lg',
  data: {
    sport: 'NFL', scope: 'my', counts: [{ sport: 'NFL', label: 'NFL', slateCount: 0 }], games: [],
    impact: { totalPoints: 0, livePlayers: 0, liveGames: 0, biggestMover: null, plays: [], upNext: [] },
    lockAlerts: [], fetchedAt: '2026-12-18T20:00:00.000Z', hasRosterData: true, loadFailed: false, rosterFailed: false, top25: null,
  },
  matchupStrip: {
    kind: 'scored', week: 15, you: { name: 'My team', points: 0 },
    opponent: { name: 'Rival', points: 13.8 }, margin: -13.8, pWin: 0.08, remaining: null, isFinal: false,
  },
}
it('keeps the held league and scope on the way into the workspace', () => {
  render(<OpenLeagueLink leagueId="lg" openScores />)
  expect(screen.getByRole('link').getAttribute('href')).toBe('/league/lg?view=scores&sport=NFL&scope=all')
  expect(leagueSwitchHref({ id: 'lg', platform: 'allfantasy', dynasty: true }, { coreScreen: 'live' })).toBe('/league/lg?view=scores')
  expect(top25Href('NCAAF', 'all', true, 'lg', true)).toBe('/league/lg?view=scores&sport=NCAAF&scope=all&t25=off')
})
it.each([false,true])('renders matching controls and updates fantasy odds on refresh, native=%s', async native => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('panel=league')) return Response.json({ matchupStrip: { ...snapshot.matchupStrip, pWin: .41 } })
    if (url.includes('dynasty-live')) return Response.json(snapshot)
    return Response.json(snapshot.data)
  })
  render(native ? <DynastyLiveScores leagueId="lg" /> : <LiveScores {...snapshot} dynasty />)
  await screen.findByText('92%')
  expect(screen.getByText('8%')).toBeTruthy()
  expect(screen.getByRole('button', {name:'My games'})).toBeTruthy()
  expect(screen.getByRole('button', {name:'All games'})).toBeTruthy()
  expect(screen.getByRole('link', { name: /Open matchup/i }).getAttribute('href')).toBe(native ? '/league/lg?view=matchups' : '/core/matchup?league=lg')
  fireEvent.click(screen.getByRole('button', {name:'Refresh scores'}))
  await screen.findByText('41%')
  expect(screen.getByText('59%')).toBeTruthy()
})
it('does not display another league on a wrong response and supports retry', async () => {
  const mock = vi.fn().mockResolvedValueOnce(Response.json({ ...snapshot, selectedLeagueId: 'other' })).mockResolvedValueOnce(Response.json(snapshot))
  vi.stubGlobal('fetch', mock)
  render(<DynastyLiveScores leagueId="lg" />)
  fireEvent.click(await screen.findByRole('button', {name: 'Retry'}))
  await screen.findByText('92%')
})
