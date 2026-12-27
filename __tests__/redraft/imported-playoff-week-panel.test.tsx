/**
 * The playoff panel said "Start: Week 14" for an imported league that never chose it (2026-12-27).
 *
 * `League.playoffStartWeek` defaults to 14 and only the Sleeper and Yahoo imports write it. This runs the real path,
 * league row → rules → playoff runtime → panel, so a fix in only one of the three still fails here.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/redraft/client', () => ({
  fetchRedraftPlayoffRuntime: vi.fn(),
  finalizeRedraftSeason: vi.fn(),
  generatePlayoffs: vi.fn(),
  advancePlayoffRound: vi.fn(),
}))

import { StandingsView } from '@/app/league/[leagueId]/tabs/redraft/StandingsView'
import { buildCanonicalLeagueRulesFromResolved } from '@/lib/league-runtime/canonicalLeagueRules'
import { buildNflRedraftPlayoffRuntimeState } from '@/lib/playoff-runtime/canonicalNflRedraftPlayoffRuntime'
import { fetchRedraftPlayoffRuntime } from '@/lib/redraft/client'

const teams = ['Alpha', 'Bravo', 'Carbon', 'Delta', 'Echo', 'Foxtrot'].map((displayName, i) => ({ rosterId: `r${i}`, displayName, wins: 6 - i, losses: i }))
const rows = teams.map((t) => ({ id: t.rosterId, teamName: t.displayName, wins: t.wins, losses: t.losses, pointsFor: 100 }))

function rulesFor(platform: string | null, settings: unknown, column = 14) {
  return buildCanonicalLeagueRulesFromResolved({
    league: { id: 'L', sport: 'NBA', season: 2026, platform, settings, playoffStartWeek: column, playoffTeams: 4, leagueSize: 6 },
    // What PlayoffConfigResolver answers: the column, both times.
    playoffConfig: { playoff_team_count: 4, playoff_start_week: column, playoff_start_point: column } as never,
  })
}

async function startShown(platform: string | null, settings: unknown, column?: number) {
  const runtime = buildNflRedraftPlayoffRuntimeState({ leagueId: 'L', seasonId: 'S', season: 2026, week: 10, rules: rulesFor(platform, settings, column), teams })
  vi.mocked(fetchRedraftPlayoffRuntime).mockResolvedValue(runtime as never)
  render(<StandingsView rows={rows} seasonId="S" />)
  return (await screen.findByText('Start')).nextElementSibling?.textContent
}

beforeEach(() => vi.clearAllMocks())

describe('the playoff panel names the week the league set', () => {
  it.each([
    ['ESPN', 'espn', { regular_season_length: 19, playoff_team_count: 6 }, 'Week 20'],
    ['Fantrax', 'fantrax', { fantrax_settings: { firstPlayoffPeriod: 20 } }, 'Week 20'],
    ['MFL', 'mfl', { regular_season_length: 14 }, 'Week 15'],
  ])('🛑 %s', async (_name, platform, settings, shown) => {
    expect(await startShown(platform, settings)).toBe(shown)
  })

  it.each([
    ['ESPN did not send its settings', 'espn', null],
    ['ESPN says there are no playoffs', 'espn', { regular_season_length: 22, playoff_team_count: 0 }],
    ['Fleaflicker never says', 'fleaflicker', {}],
  ])('🛑 names no week when %s', async (_name, platform, settings) => {
    expect(await startShown(platform, settings)).toBe('Not set')
    expect(screen.getByTestId('redraft-playoff-runtime').textContent).not.toMatch(/week \d/i)
    expect(rulesFor(platform, settings).playoffs).toMatchObject({ startWeek: null, startPoint: null })
  })
})

describe('[control] a league whose playoff week is real', () => {
  const says20 = { regular_season_length: 19, playoff_team_count: 6 }
  it.each([
    ['hosted on AllFantasy', 'allfantasy', says20],
    ['hosted, saved before the platform column', null, says20],
    ['Sleeper', 'sleeper', says20],
    ['Yahoo', 'yahoo', says20],
    ['ESPN, made official on AllFantasy', 'espn', { ...says20, switching: { official: { at: '2026-12-01T00:00:00Z', byUserId: 'u1' } } }],
  ])('%s keeps it, and its rules carry nothing new', async (_name, platform, settings) => {
    expect(await startShown(platform, settings, 16)).toBe('Week 16')
    const { playoffs } = rulesFor(platform, settings, 16)
    expect(playoffs).toMatchObject({ startWeek: 16, startPoint: 16 })
    expect(playoffs).not.toHaveProperty('startWeekUnknown')
  })
})
