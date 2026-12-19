import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { warPriorities } from '@/lib/core-app/warPriorities'
import type { MyTeamData } from '@/lib/core-app/myTeam'
import { endSentence, WarPriorities } from '@/components/core-app/screens/WarPriorities'
import { OpenLeagueWarRoom } from '@/components/core-app/screens/OpenLeagueWarRoom'

const now = Date.parse('2026-12-18T12:00:00Z')
function player(name: string, points: number, injuryStatus = '') {
  return { name, sleeperId: name, position: 'RB', afProjectedPoints: points, kickoff: new Date(now + 3600000),
    injuryStatus, ruledOut: injuryStatus === 'Out' }
}
const incoming = player('Backup', 8)
const risk = player('Uncertain', 15, 'Questionable')
const team = (lineup = [risk], bench = [incoming]) => ({
  league: { sport: 'NFL' }, lineupOptimizer: { state: 'optimal' },
  starters: { available: true, data: lineup.map(p => ({ slotLabel: 'RB', player: p, empty: false })) },
  bench: { available: true, data: bench },
}) as unknown as MyTeamData

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('reserves a direct backup only once and excludes hurt, locked and ineligible players', () => {
  const data = team([risk, player('Risk 2', 17, 'Doubtful')], [
    { ...player('Wrong', 10), position: 'QB' }, { ...player('Past', 10), kickoff: new Date(now) },
    player('Hurt', 11, 'Questionable'), incoming,
  ])
  expect(warPriorities(data, now)?.watch.map(w => w.backup)).toEqual(['Backup', null])
  expect(warPriorities(data, now + 3600000)?.watch).toEqual([])
})
it('keeps a confirmed replacement ahead of contingency cover', () => {
  const plan = warPriorities(team([player('Unavailable', 0, 'Out'), risk]), now)
  expect(plan?.steps[0].start.name).toBe('Backup')
  expect(plan?.watch[0].backup).toBeNull()
})
it('does not invent a move when unavailable or on automatic lineups', () => {
  expect(warPriorities({ ...team(), bestBall: true }, now)).toBeNull()
  expect(warPriorities({ ...team(), lineupOptimizer: null }, now)?.watch[0].backup).toBeNull()
})

it.each([false, true])('renders shared conditional advice and the right roster link, native=%s', async native => {
  vi.stubGlobal('fetch', async () => Response.json(warPriorities(team(), now)))
  render(<WarPriorities leagueId="lg" native={native} />)
  await screen.findByText(/If inactive, consider Backup/)
  expect(screen.getByRole('link').getAttribute('href')).toBe(native ? '/league/lg?tab=team' : '/core/my-team?league=lg')
})

it('renders the same injury context and routes to the native team', async () => {
  const room = {
    scout: {
      league: { id: 'lg', name: 'League', sport: 'NFL' }, you: { managerId: 'me', teamName: 'Mine', standing: null },
      week: { seasonYear: 2026, week: 15 }, opponent: { managerId: 'them', teamName: 'Rivals' },
      managers: { available: false, reason: 'pending' }, basis: { available: false, reason: 'pending' },
      format: { kind: 'dynasty', dynasty: true, bestBall: false, elimination: false },
    },
    leagueGamePlan: { available: true, data: { leaguesRead: 1, startersRead: 1, week: { season: 2026, week: 15 },
      rows: [{ player: { name: 'Uncertain', sport: 'NFL', sleeperId: '1', externalId: '1' },
        status: { label: 'Questionable', tone: 'warn' }, description: 'Limited on Thursday',
        leagues: [{ leagueId: 'lg', leagueName: 'League', platform: 'sleeper' }], kickoff: new Date(now + 3600000).toISOString() }] } },
    nowIso: new Date(now).toISOString(),
  }
  vi.stubGlobal('fetch', async (url: string) => Response.json(url.endsWith('weekly-war-room') ? room : null))
  render(<OpenLeagueWarRoom leagueId="lg" week={15} />)
  await screen.findByText('Limited on Thursday', {}, { timeout: 10000 })
  expect(screen.getByRole('link', { name: /Who to start instead/ }).getAttribute('href')).toBe('/league/lg?tab=team')
}, 20000)

it('uses one terminal period for player suffixes and regular names', () => {
  expect(endSentence('Sit Anthony Richardson Sr.')).toBe('Sit Anthony Richardson Sr.')
  expect(endSentence('If inactive, consider Backup')).toBe('If inactive, consider Backup.')
})
