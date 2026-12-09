import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHubView, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { AutomationRecipes } from '@/components/core-app/commissioner/AutomationRecipes'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { hubCopy } from '@/lib/core-app/commissionerHubCopy'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups } from '@/lib/league-settings-hub/hubModel'
import type { TaskCard } from '@/lib/core-app/commissioner/tasks'
import type { LeagueOpsData } from '@/lib/league-settings-home/leagueOpsViews'

/**
 * The Commissioner Hub in the shape of the approved simplify Phase 3 mockup (2026-12-05): "N things this week" leads,
 * League health's "who needs you" is its first row, and everything else sits behind four sections — Automations · N on,
 * Managers and who can run the league, Rules and settings, Reports and history.
 */

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
  window.location.hash = ''
})

const task = (id: string, severity: TaskCard['severity'], title: string): TaskCard => ({
  id, severity, source: 'review', title, detail: `${title} detail`, due: null, action: { label: 'Review', href: `/x/${id}`, external: false },
})

const recipes: NonNullable<LeagueOpsData['recipes']> = {
  values: { lineupReminder: true, weeklyRecap: true, inactivityWarning: false, votingDeadline: true, playoffAnnouncement: false },
  saved: true,
  updatedAt: null,
  sendEnabled: true,
  chimmySpeaksUp: false,
  catalog: [
    { key: 'lineupReminder', label: 'Lineup reminders', description: 'A morning post naming teams with an empty slot.', cadence: 'Game days', unavailable: null },
    { key: 'weeklyRecap', label: 'Weekly recap', description: 'Results and the week’s awards.', cadence: 'Tuesdays', unavailable: null },
    { key: 'inactivityWarning', label: 'Nudge quiet managers', description: 'A weekly check-in.', cadence: 'Once a week at most', unavailable: null },
    { key: 'votingDeadline', label: 'Voting deadline', description: 'A reminder before a poll closes.', cadence: 'The day before', unavailable: 'Needs league chat polls.' },
    { key: 'playoffAnnouncement', label: 'Playoff announcement', description: 'The seeds.', cadence: 'Once a season', unavailable: null },
  ],
}

function makeData(extra: Partial<HubViewData> = {}): HubViewData {
  const p = {
    league: { teamCount: 12, tradeDeadlineWeek: 11, preventBenchDrops: false, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6 },
    settings: { draftType: 'snake', rounds: 15 },
    settingsSnapshot: {},
  }
  return {
    leagueId: 'L1', kind: 'redraft', leagueName: 'Kingdom North', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit: true, isHeadCommissioner: true, importedFrom: null,
    myTeam: { name: 'Ghost Protocol', avatarUrl: null },
    notifications: { groups: buildNotificationGroups('redraft', true), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, 'redraft'), waivers: buildWaiverGroups(p, 'redraft'), typeRules: buildTypeRuleGroups(p, 'redraft'),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [], coOwners: null, invite: null, draftHistory: null, seasons: [], standings: [], highScores: [],
    playerHighScores: null, correctionWeeks: null,
    commissionerTasks: { cards: [task('a', 'bad', 'Trade waiting on your review')], overflow: [] },
    ...extra,
  }
}

function cb(): HubCallbacks {
  return {
    onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
    onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
    onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
  }
}

const manager = (name: string) => ({ rosterId: name, name, initials: name.slice(0, 2), status: 'inactive', issues: ['No moves in 14 days'], emptyStarters: 0 })

function stubHealth(body: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => body }) as Response))
}

const health = <section className="af-lsh-card" id="af-lsh-health" data-testid="health-card" />
const doorIds = () => Array.from(document.querySelectorAll('[data-door]')).map((d) => d.getAttribute('data-door'))
const isOpen = (id: string) => (document.querySelector(`[data-door="${id}"]`) as HTMLDetailsElement).open

describe('"Needs you now" leads, with the managers who need you as its first row', () => {
  beforeEach(() => stubHealth({ phase: 'in_season', managersRead: true, managers: ['Mike', 'Jess', 'Big Sal'].map(manager) }))

  it('counts the managers row as one thing, names them, and Open shows League health', async () => {
    render(<LeagueSettingsHubView data={makeData()} cb={cb()} initialTab="hub" slots={{ leagueHealth: health }} />)
    await screen.findByText('2 things this week')
    const row = screen.getByTestId('hub-task-managers')
    expect(row.querySelector('.af-lsh-task-title')?.textContent).toBe('3 managers need you')
    expect(row.querySelector('.af-lsh-task-detail')?.textContent).toBe('Mike, Jess and Big Sal')
    // First, ahead of the task queue.
    const rows = Array.from(document.querySelectorAll('[data-testid="hub-task-managers"], [data-testid="hub-task"]'))
    expect(rows[0]?.getAttribute('data-testid')).toBe('hub-task-managers')
    expect(isOpen('managers')).toBe(false)
    fireEvent.click(screen.getByTestId('hub-task-managers-open'))
    expect(isOpen('managers')).toBe(true)
  })

  it('more than three: three names, then how many more', async () => {
    stubHealth({ phase: 'in_season', managersRead: true, managers: ['A', 'B', 'C', 'D', 'E'].map(manager) })
    render(<LeagueSettingsHubView data={makeData()} cb={cb()} initialTab="hub" slots={{ leagueHealth: health }} />)
    expect((await screen.findByTestId('hub-task-managers')).querySelector('.af-lsh-task-detail')?.textContent).toBe('A, B, C and 2 more')
  })

  it('between seasons nobody is listed, as on the League health card', async () => {
    stubHealth({ phase: 'not_in_season', managersRead: true, managers: [manager('Mike')] })
    render(<LeagueSettingsHubView data={makeData()} cb={cb()} initialTab="hub" slots={{ leagueHealth: health }} />)
    await screen.findByText('1 thing this week')
    expect(screen.queryByTestId('hub-task-managers')).toBeNull()
  })

  it('with nothing at all to do it says so', async () => {
    stubHealth({ phase: 'in_season', managersRead: true, managers: [] })
    render(<LeagueSettingsHubView data={makeData({ commissionerTasks: { cards: [], overflow: [] } })} cb={cb()} initialTab="hub" slots={{ leagueHealth: health }} />)
    expect((await screen.findByTestId('hub-tasks-empty')).textContent).toBe('Nothing needs you right now.')
    expect(screen.getByRole('heading', { name: 'Needs you now' })).toBeTruthy()
  })
})

describe('the four sections', () => {
  beforeEach(() => stubHealth({ phase: 'in_season', managersRead: true, managers: [] }))

  it('come after the list, closed, in the mockup’s order; Automations only once the switches are loaded', async () => {
    const { unmount } = render(<LeagueSettingsHubView data={makeData()} cb={cb()} initialTab="hub" slots={{ leagueHealth: health }} />)
    expect(doorIds()).toEqual(['managers', 'rules', 'reports'])
    unmount()
    render(
      <LeagueSettingsHubView
        data={makeData({ opsData: { recipes, publicStandings: null, formatTemplate: null, waiverBudget: null, depth: null } })}
        cb={cb()}
        initialTab="hub"
        slots={{ leagueHealth: health }}
      />,
    )
    expect(doorIds()).toEqual(['automations', 'managers', 'rules', 'reports'])
    for (const id of doorIds()) expect(isOpen(id!)).toBe(false)
    const list = document.getElementById('af-lsh-needs')!
    expect(list.compareDocumentPosition(document.querySelector('[data-door]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText('Managers and who can run the league')).toBeTruthy()
    expect(screen.getByText('Rules and settings')).toBeTruthy()
    expect(screen.getByText('Reports and history')).toBeTruthy()
  })

  it('Automations says how many are on: two recipes (the one that cannot run is not counted), Chimmy off', async () => {
    render(
      <LeagueSettingsHubView
        data={makeData({ opsData: { recipes, publicStandings: null, formatTemplate: null, waiverBudget: null, depth: null } })}
        cb={cb()}
        initialTab="hub"
      />,
    )
    await screen.findByText('Automations · 2 on')
  })

  it('a card behind a section is where its old link lands: the hash opens the section', async () => {
    window.location.hash = '#af-lsh-members'
    render(<LeagueSettingsHubView data={makeData()} cb={cb()} initialTab="hub" slots={{ leagueHealth: health }} />)
    await waitFor(() => expect(isOpen('managers')).toBe(true))
    expect(isOpen('rules')).toBe(false)
    act(() => {
      window.location.hash = '#af-lsh-waiverrun'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    await waitFor(() => expect(isOpen('rules')).toBe(true))
  })

  it('a section the commissioner opened stays open next time (rule 4), per league', async () => {
    const first = render(<LeagueSettingsHubView data={makeData()} cb={cb()} initialTab="hub" slots={{ leagueHealth: health }} />)
    const rules = document.querySelector('[data-door="rules"]') as HTMLDetailsElement
    act(() => {
      rules.open = true
      rules.dispatchEvent(new Event('toggle'))
    })
    expect(JSON.parse(window.localStorage.getItem('af-hub-doors:L1') ?? '[]')).toEqual(['rules'])
    first.unmount()
    const again = render(<LeagueSettingsHubView data={makeData()} cb={cb()} initialTab="hub" slots={{ leagueHealth: health }} />)
    await waitFor(() => expect(isOpen('rules')).toBe(true))
    expect(isOpen('managers')).toBe(false)
    // Closing it is remembered too.
    act(() => {
      const d = document.querySelector('[data-door="rules"]') as HTMLDetailsElement
      d.open = false
      d.dispatchEvent(new Event('toggle'))
    })
    expect(JSON.parse(window.localStorage.getItem('af-hub-doors:L1') ?? '[]')).toEqual([])
    again.unmount()
    // Another league starts closed.
    render(<LeagueSettingsHubView data={makeData({ leagueId: 'L2' })} cb={cb()} initialTab="hub" slots={{ leagueHealth: health }} />)
    expect(isOpen('rules')).toBe(false)
  })

  it('a section opened by a link, not a tap, is not remembered', async () => {
    window.location.hash = '#af-lsh-members'
    render(<LeagueSettingsHubView data={makeData()} cb={cb()} initialTab="hub" slots={{ leagueHealth: health }} />)
    await waitFor(() => expect(isOpen('managers')).toBe(true))
    expect(window.localStorage.getItem('af-hub-doors:L1')).toBeNull()
  })

  it('what sits where', () => {
    render(<LeagueSettingsHubView data={makeData()} cb={cb()} initialTab="hub" slots={{ leagueHealth: health }} />)
    const door = (cardId: string) => document.getElementById(`af-lsh-${cardId}`)?.closest('[data-door]')?.getAttribute('data-door')
    expect(['health', 'members', 'ops'].map(door)).toEqual(['managers', 'managers', 'managers'])
    expect(['schedule', 'waiverrun', 'draftreset', 'opsrules', 'afcommish', 'rivalry', 'storyline'].map(door)).toEqual(Array(7).fill('rules'))
    expect(door('reports')).toBe('reports')
    expect(screen.getByTestId('hub-league-ops-reports').querySelectorAll('[data-testid^="hub-ops-"]').length).toBe(2)
    // The activity log moved out of AllFantasy Commissioner into Reports and history.
    expect(screen.getByTestId('hub-activity').closest('[data-door]')?.getAttribute('data-door')).toBe('reports')
  })
})

describe('Automations are plain switches on the Hub', () => {
  it('a name and one line each, no cadence line; one that cannot run still says why', () => {
    const counts: number[] = []
    render(<AutomationRecipes leagueId="L1" recipes={recipes} plain onOnCount={(n) => counts.push(n)} />)
    expect(document.querySelectorAll('.af-ch-recipe-meta')).toHaveLength(1)
    expect(document.querySelector('.af-ch-recipe-meta')?.textContent).toBe('Needs league chat polls.')
    expect(screen.getByText('The weekly awards and a take on every trade, in league chat.')).toBeTruthy()
    expect(counts.at(-1)).toBe(2)
  })

  it('elsewhere they keep the cadence lines', () => {
    render(<AutomationRecipes leagueId="L1" recipes={recipes} />)
    expect(document.querySelectorAll('.af-ch-recipe-meta').length).toBe(6)
  })
})

describe('Spanish', () => {
  it('the new copy', () => {
    expect(hubText('es', 'This week')).toBe('Esta semana')
    expect(hubText('es', '1 thing this week')).toBe('1 cosa esta semana')
    expect(hubText('es', 'things this week')).toBe('cosas esta semana')
    expect(hubText('es', 'Managers and who can run the league')).toBe('Mánagers y quién puede llevar la liga')
    expect(hubText('es', 'Rules and settings')).toBe('Reglas y ajustes')
    expect(hubText('es', 'Reports and history')).toBe('Informes e historial')
    expect(hubText('es', 'and')).toBe('y')
    expect(hubText('es', 'more')).toBe('más')
    for (const s of [
      'Things AllFantasy does for you each week. Turn any of them off.',
      'Autopilot and open seats',
      'Step in for quiet managers, and list open seats so new ones find the league.',
      'Reminders and next season',
      'What runs each week',
      'Recaps, disputes and activity',
      'Deadline reminders, lineup checks, public standings and rolling the league over.',
      'The weekly recap, disputes, and everything that changed in the league.',
    ]) {
      expect(hubText('es', s)).not.toBe(s)
    }
    expect(hubCopy('The weekly awards and a take on every trade, in league chat.', 'es')).not.toBe('The weekly awards and a take on every trade, in league chat.')
  })
})
