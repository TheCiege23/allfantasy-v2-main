/**
 * Redraft pre-draft pass 6 (owner, 2026-11-28): every team on the League page, a Matchups section with its week
 * picker before the schedule exists, a TBD playoff bracket, bench rows, a "Text me a reminder" box, and the
 * league's settings + sport-specific scoring (commissioner changes highlighted) on the Draft tab.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { projectedBracketColumns } from '@/lib/league-media/redraftScreens'
import { noScheduleYet } from '@/lib/league/scheduleState'
import { PredraftDraftHome, type PredraftDraftHomeProps } from '@/components/league/draft-home/PredraftDraftHome'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

describe('projected playoff bracket', () => {
  it('draws every seed as TBD before a week is scored, byes meeting round-1 winners', () => {
    const cols = projectedBracketColumns({ teams: 6, byes: 2, startWeek: 15 }, [])
    expect(cols.map((c) => c.name)).toEqual(['Round 1 · Wk 15', 'Semifinals · Wk 16', 'Finals · Wk 17', '3rd place · Wk 17'])
    const r1 = cols[0].games
    expect(r1.filter((g) => g.bye).map((g) => g.home.seed)).toEqual([1, 2])
    expect(r1.filter((g) => !g.bye).map((g) => [g.home.seed, g.away?.seed])).toEqual([[3, 6], [4, 5]])
    expect(r1.every((g) => g.home.name === 'TBD')).toBe(true)
    expect(cols[1].games.map((g) => [g.home.seed, g.away?.name])).toEqual([[1, 'Winner Rd 1'], [2, 'Winner Rd 1']])
  })

  it('fills the seeds from the standings once weeks are scored, and marks the viewer', () => {
    const cols = projectedBracketColumns({ teams: 4, byes: 0, startWeek: null }, ['A', 'B', 'C', 'D'], 3)
    expect(cols[0].games.map((g) => [g.home.name, g.away?.name])).toEqual([['A', 'D'], ['B', 'C']])
    expect(cols[0].games.map((g) => g.viewer)).toEqual([false, true])
    expect(cols.map((c) => c.name)).toEqual(['Semifinals', 'Finals', '3rd place'])
  })

  it('draws nothing for a league with no playoff size', () => {
    expect(projectedBracketColumns({ teams: null, byes: null, startWeek: null }, [])).toEqual([])
  })
})

describe('no schedule before the draft', () => {
  it('holds for a hosted league until the draft ends', () => {
    expect(noScheduleYet({ platform: 'manual', lifecycleState: 'setup' } as never)).toBe(true)
    expect(noScheduleYet({ platform: 'manual', lifecycleState: 'in_season' } as never)).toBe(false)
  })
})

describe('League page / standings / lineup / switcher wiring', () => {
  it('lists every team at 0-0 and keeps the Matchups section with a week picker before the schedule', () => {
    const standings = read('components/league/native/screens/NativeStandingsScreen.tsx')
    expect(standings).toMatch(/if \(real\.length \|\| !teams\?\.length\) return real/)
    expect(standings).toMatch(/<RedraftBracket columns=\{projectedBracket\} \/>/)
    const page = read('components/league/native/screens/NativeLeaguePageScreen.tsx')
    expect(page).toMatch(/<LeagueWeekMatchups leagueId=\{league\.id\} noSchedule=\{noScheduleYet\(league\)\}/)
    expect(page).toMatch(/data-testid="league-page-no-matchups"/)
    expect(read('app/league/[leagueId]/LeagueShell.tsx')).toMatch(/<NativeLeaguePageScreen[^\n]*teams=\{teamSlots\.map/)
  })

  it('shows the bench before the draft and defaults to all leagues without clearing a saved scope on open', () => {
    expect(read('components/league/native/screens/NativeLineupScreen.tsx')).toMatch(/data-testid="lineup-predraft-bench"/)
    expect(read('lib/core-app/leagueView.ts')).toMatch(/defaultLeagueView: LeagueView = \{[^}]*rail: 'all'/)
    const workspace = read('components/league/native/NativeLeagueWorkspace.tsx')
    expect(workspace).toMatch(/const openSwitcher = \(\) => \{ setQuery\(''\); setSwitcherOpen\(true\) \}/)
  })

  it('texts the draft reminder only to managers who ticked the box, still behind phone + consent + quiet hours', () => {
    const d = read('lib/notifications/NotificationDispatcher.ts')
    expect(d).toMatch(/draftReminderText === true/)
    expect(d).toMatch(/\(draftReminderTextOptIn \|\| \(allowsLeagueEventSms\([\s\S]*?\) && catPrefs\.sms\)\) &&\s*availability\.sms/)
  })
})

function props(over: Partial<PredraftDraftHomeProps> = {}): PredraftDraftHomeProps {
  return {
    leagueId: 'L1', leagueName: 'MLB Redraft', sport: 'MLB', teamCount: 12, teams: [],
    draftTypeLabel: 'Snake', rounds: 24, timerSeconds: 90, draftDateIso: null, scoringLabel: 'Standard points',
    inviteUrl: 'https://x.test/join?code=ABC', isCommissioner: true, onOpenSettings: vi.fn(), ...over,
  }
}

const settingsPayload = {
  league: { id: 'L1', sport: 'MLB', leagueType: 'redraft', settings: { playoff_teams: 6, playoff_start_week: 22 } },
  scoringConfig: {
    rules: [
      { statKey: 'home_run', pointsValue: 6, multiplier: 1, enabled: true, isOverridden: true },
      { statKey: 'single', pointsValue: 1, multiplier: 1, enabled: true, isOverridden: false },
    ],
  },
}

function stubFetch(reminder = { enabled: false, phoneReady: true }) {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    if (url.startsWith('/api/league/settings')) return { ok: true, json: async () => settingsPayload }
    if (url.includes('/draft-reminder-text')) return { ok: true, json: async () => (init?.method === 'POST' ? { ...reminder, enabled: true } : reminder) }
    return { ok: true, json: async () => ({ config: { slots: { C: 1, BN: 5 } } }) }
  }))
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Draft tab settings', () => {
  it('shows the sport-specific scoring with the commissioner’s change highlighted', async () => {
    stubFetch()
    render(<PredraftDraftHome {...props()} />)
    await waitFor(() => expect(screen.getByTestId('predraft-scoring')).toBeTruthy())
    expect(screen.getByTestId('predraft-score-home_run').getAttribute('data-custom')).toBe('true')
    // Only the commissioner's changes until "Show all" (polish pass, 2026-12-02).
    expect(screen.queryByTestId('predraft-score-single')).toBeNull()
    fireEvent.click(screen.getByTestId('predraft-scoring-toggle'))
    expect(screen.getByTestId('predraft-score-single').getAttribute('data-custom')).toBeNull()
    expect(screen.getByText('Highlighted values were changed by the commissioner.')).toBeTruthy()
  })

  it('saves the text reminder box', async () => {
    const calls = stubFetch()
    render(<PredraftDraftHome {...props()} />)
    const box = (await screen.findByTestId('predraft-text-reminder-toggle')) as HTMLInputElement
    await waitFor(() => expect(box.disabled).toBe(false))
    fireEvent.click(box)
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'POST' && c.url === '/api/leagues/L1/draft-reminder-text')).toBe(true))
    const post = calls.find((c) => c.init?.method === 'POST')!
    expect(JSON.parse(String(post.init!.body))).toEqual({ enabled: true })
  })
})
