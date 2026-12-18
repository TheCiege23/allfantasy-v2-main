import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ScheduleTab } from '@/app/league/[leagueId]/tabs/ScheduleTab'
import type { UserLeague } from '@/app/dashboard/types'

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('tab=schedule'),
  usePathname: () => '/league/abc', useRouter: () => ({})
}))
vi.mock('@/components/core-app/TeamDeadlineAlertTarget', () => ({ default: () => null }))
vi.mock('@/components/big-brother/BigBrotherSchedule', () => ({ BigBrotherSchedule: () => null }))
vi.mock('@/app/league/[leagueId]/tabs/redraft/CanonicalRedraftScheduleTab', () => ({
  CanonicalRedraftScheduleTab: ({ isCommissioner }: { isCommissioner: boolean }) => <div>Hosted {isCommissioner ? 'controls' : 'schedule'}</div>
}))

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const league = { id: 'abc', isDynasty: true, platform: 'sleeper', name: 'Weekly', currentWeek: 15 } as UserLeague
function mockSchedule(source: UserLeague) {
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith('postseason')) return Response.json({ championship: [{ round: 1, teams: [], label: 'Game 1' }], consolation: [] })
    const week = url.endsWith('week=14') ? 14 : 15
    return Response.json({ data: {
      league: source, timeline: { available: false }, matchup: { available: false },
      weekPicker: { weeks: [14,15], current: 15, selected: week },
      scoreboard: { available: false, reason: 'Pending scores for week ' + week },
    } })
  })
  vi.stubGlobal('fetch', fetcher)
  render(<ScheduleTab league={source} isCommissioner />)
  return fetcher
}
it('uses the imported board in Open League and can return to the current playoff week', async () => {
  const fetcher = mockSchedule(league)
  await screen.findByText('Game 1')
  fireEvent.click(screen.getByText('Weekly schedule'))
  await screen.findByText('Pending scores for week 15')
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '14' } })
  await screen.findByText('Pending scores for week 14')
  expect(fetcher.mock.calls.some(([url]) => url === '/api/leagues/abc/dynasty-weekly?week=14')).toBe(true)
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '15' } })
  await screen.findByText('Pending scores for week 15')
  expect(screen.queryByText('Hosted controls')).toBeNull()
  fireEvent.click(screen.getByText('Playoffs'))
  await screen.findByText('Game 1')
})
it('preserves hosted schedule and commissioner controls without an imported scoreboard', async () => {
  mockSchedule({ ...league, platform: 'allfantasy' })
  fireEvent.click(screen.getByText('Weekly schedule'))
  await screen.findByText('Hosted controls')
})
