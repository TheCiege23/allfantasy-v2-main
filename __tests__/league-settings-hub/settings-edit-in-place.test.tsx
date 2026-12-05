import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHubView, rulesEditorFor, seasonsLabel, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups, type HubKind } from '@/lib/league-settings-hub/hubModel'

afterEach(cleanup)

// The Commissioner Tools tab now draws the real schedule tools, which read the app's language provider; the page always
// has one, this file renders the view alone. Same stand-in as __tests__/schedule/schedule-tools-card.test.tsx.
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => ({ t: (k: string) => k, language: 'en' }) }
})

function makeData(kind: HubKind, canEdit: boolean): HubViewData {
  const p = {
    league: { teamCount: 12, tradeDeadlineWeek: 11, preventBenchDrops: false, waiverType: 'faab', waiverBudget: 100, customDailyWaivers: true, waiverSchedule: { mon: 'waivers' }, playoffTeams: 6 },
    settings: { draftType: 'snake', rounds: 15, autostart: true, cpuAutoPick: true },
    settingsSnapshot: {},
  }
  const groups = buildNotificationGroups(kind, canEdit)
  return {
    leagueId: 'L1', kind, leagueName: 'Kingdom North', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit, isHeadCommissioner: canEdit, importedFrom: null,
    myTeam: { name: 'Ghost Protocol', avatarUrl: null },
    notifications: { groups, on: { trade_proposals: false }, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [
      { id: 't1', name: 'Head', teamName: 'A', avatarUrl: null, isCommissioner: true, isCoCommissioner: false, isYou: true },
      { id: 't2', name: 'Other', teamName: 'B', avatarUrl: null, isCommissioner: false, isCoCommissioner: false, isYou: false },
    ],
    coOwners: null, invite: { link: null, filled: 12, capacity: 12 }, draftHistory: null, seasons: [], standings: [], highScores: [],
    playerHighScores: { seasons: [2026, 2025], rows: [{ rank: 1, name: 'J. Allen', team: 'Blitz Brigade', season: 2025, week: 14, points: '56.58' }] },
    correctionWeeks: { season: 2026, weeks: [{ week: 1, final: true, rescoredAt: '2026-09-12T15:00:00Z' }, { week: 2, final: false, rescoredAt: null }] },
  }
}

function cb(): HubCallbacks {
  return {
    onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
    onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
    onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
  }
}


/**
 * Editing in place (owner, 2026-11-28): "when I clicked the edit button I was sent to another page. it should be
 * done on that page." With an `inlineEditor`, Edit opens the editor inside its own card, every section is open,
 * and nothing leaves the page. Without one (other formats, for now) Edit keeps calling onOpenEditor.
 */
function editor(canInline = (p: string) => p !== 'invite') {
  const onClosed = vi.fn()
  return {
    onClosed,
    api: {
      canInline,
      render: (panel: string) => <div data-testid={`fake-editor-${panel}`}>editor for {panel}</div>,
      onClosed,
    },
  }
}

describe('Settings edits in place (redraft)', () => {
  it('Edit on Waiver Settings opens the waiver editor inside that card and does not leave the page', () => {
    const c = cb()
    const e = editor()
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={c} inlineEditor={e.api} />)
    const waivers = container.querySelector('#af-lsh-waivers') as HTMLElement
    fireEvent.click(within(waivers).getByRole('button', { name: 'Edit' }))
    expect(c.onOpenEditor).not.toHaveBeenCalled()
    const slot = within(waivers).getByTestId('league-settings-inline-waivers')
    expect(slot.getAttribute('data-panel')).toBe('waivers')
    expect(within(slot).getByTestId('fake-editor-waivers')).toBeTruthy()
    // Only one editor is ever open, and it is in the card that asked.
    expect(container.querySelectorAll('.af-lsh-editor').length).toBe(1)
  })

  it('Done closes the editor and tells the page to reload; pressing Edit again also closes it', () => {
    const e = editor()
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} inlineEditor={e.api} />)
    const general = container.querySelector('#af-lsh-general') as HTMLElement
    fireEvent.click(within(general).getByRole('button', { name: 'Edit' }))
    fireEvent.click(screen.getByTestId('league-settings-inline-done'))
    expect(screen.queryByTestId('league-settings-inline-general')).toBeNull()
    expect(e.onClosed).toHaveBeenCalledTimes(1)
    fireEvent.click(within(general).getByRole('button', { name: 'Edit' }))
    expect(screen.getByTestId('league-settings-inline-general')).toBeTruthy()
    fireEvent.click(within(general).getByRole('button', { name: 'Edit' }))
    expect(screen.queryByTestId('league-settings-inline-general')).toBeNull()
  })

  it('opening another card’s editor moves the one open editor there', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} inlineEditor={editor().api} />)
    fireEvent.click(within(container.querySelector('#af-lsh-general') as HTMLElement).getByRole('button', { name: 'Edit' }))
    fireEvent.click(within(container.querySelector('#af-lsh-draft') as HTMLElement).getAllByRole('button', { name: 'Edit' })[0]!)
    expect(screen.queryByTestId('league-settings-inline-general')).toBeNull()
    expect(screen.getByTestId('league-settings-inline-draft').getAttribute('data-panel')).toBe('draft')
  })

  it('every settings section is drawn open; on the Commissioner Hub only its doors are closed (2026-12-04)', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} inlineEditor={editor().api} />)
    for (const tab of ['My Settings', 'League Setup', 'Members', 'Record Book']) {
      fireEvent.click(screen.getByRole('tab', { name: tab }))
      expect(container.querySelectorAll('details.af-lsh-fold').length).toBe(0)
    }
    fireEvent.click(screen.getByRole('tab', { name: 'Commissioner Hub' }))
    const folds = Array.from(container.querySelectorAll('details.af-lsh-fold'))
    expect(folds.map((d) => d.closest('section')?.id)).toEqual(['af-lsh-automations', 'af-lsh-tools', 'af-lsh-danger'])
    expect(folds.every((d) => !d.hasAttribute('open'))).toBe(true)
    expect(container.querySelector('[data-edit-in-place="true"]')).toBeTruthy()
  })

  it('the page-leaving "Advanced settings" row is not offered when editing in place', () => {
    const onOpen = vi.fn()
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} inlineEditor={editor().api} advanced={{ label: 'Advanced settings', onOpen }} />)
    expect(screen.queryByTestId('league-settings-hub-advanced')).toBeNull()
  })

  it('a panel the page cannot draw (the invite sheet) still opens the old way', () => {
    const c = cb()
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={c} inlineEditor={editor((p) => p !== 'members').api} initialTab="members" />)
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }))
    expect(c.onOpenEditor).toHaveBeenCalledWith('members')
  })

  it('without an inline editor (other formats, for now) Edit keeps opening the separate editor and cards stay folded', () => {
    const c = cb()
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={c} />)
    fireEvent.click(within(container.querySelector('#af-lsh-waivers') as HTMLElement).getByRole('button', { name: 'Edit' }))
    expect(c.onOpenEditor).toHaveBeenCalledWith('waivers')
    expect(container.querySelectorAll('details.af-lsh-fold').length).toBeGreaterThan(0)
  })
})

describe('a failing editor stays inside its card', () => {
  it('shows a message in that card and the rest of the page keeps working', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    function Boom(): React.ReactElement { throw new Error('bad payload') }
    const api = { canInline: () => true, render: (panel: string) => (panel === 'waivers' ? <Boom /> : <div data-testid={`fake-editor-${panel}`} />) }
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} inlineEditor={api} />)
    fireEvent.click(within(container.querySelector('#af-lsh-waivers') as HTMLElement).getByRole('button', { name: 'Edit' }))
    expect(screen.getByTestId('league-settings-inline-failed').textContent).toMatch(/could not load/)
    // The page is still there: the tabs work and another editor opens.
    fireEvent.click(within(container.querySelector('#af-lsh-general') as HTMLElement).getByRole('button', { name: 'Edit' }))
    expect(screen.getByTestId('fake-editor-general')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }))
    expect(screen.getByRole('tab', { name: 'Members' }).getAttribute('aria-selected')).toBe('true')
    spy.mockRestore()
  })
})

/**
 * Step 2 (owner, 2026-11-28): My Settings in Sleeper's order — team, notifications (all in view, two columns), the
 * manager's own AllFantasy choices, divisions, then leaving / deleting the league.
 */
describe('My Settings, redraft (Sleeper layout)', () => {
  const slots = { myDraftMusic: <div data-testid="slot-music" />, myLineupHelp: <div data-testid="slot-lineup" /> }

  it('shows every notification switch without a "By category" fold', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} inlineEditor={editor().api} slots={slots} initialTab="my" />)
    expect(screen.queryByTestId('league-settings-notification-categories')).toBeNull()
    expect(screen.getByRole('switch', { name: 'Trade Proposals' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: '@mentions' })).toBeTruthy()
    expect(container.querySelector('#af-lsh-notifications .af-lsh-grid')).toBeTruthy()
  })

  it('has the manager’s own draft music and lineup help, divisions, and the league-ending actions in Sleeper’s order', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} inlineEditor={editor().api} slots={slots} initialTab="my" />)
    const order = Array.from(container.querySelectorAll('section.af-lsh-card[id]')).map((el) => el.id.replace('af-lsh-', ''))
    expect(order).toEqual(['team', 'notifications', 'mymusic', 'lineuphelp', 'divisions', 'leave', 'delete'])
    expect(screen.getByTestId('slot-music')).toBeTruthy()
    expect(screen.getByTestId('slot-lineup')).toBeTruthy()
  })

  it('Delete League moved here from League Setup, and opens its confirm in place', () => {
    const c = cb()
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={c} inlineEditor={editor().api} slots={slots} initialTab="setup" />)
    expect(container.querySelector('#af-lsh-delete')).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'My Settings' }))
    fireEvent.click(screen.getByTestId('league-settings-hub-delete'))
    expect(screen.getByTestId('league-settings-inline-delete').getAttribute('data-panel')).toBe('delete-league')
    expect(c.onOpenEditor).not.toHaveBeenCalled()
  })

  it('Divisions opens its editor in place', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} inlineEditor={editor().api} slots={slots} initialTab="my" />)
    fireEvent.click(within(document.querySelector('#af-lsh-divisions') as HTMLElement).getByRole('button', { name: 'Edit' }))
    expect(screen.getByTestId('league-settings-inline-divisions').getAttribute('data-panel')).toBe('divisions')
  })

  it('a manager sees their own choices but no divisions or delete', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', false)} cb={cb()} inlineEditor={editor().api} slots={slots} initialTab="my" />)
    const order = Array.from(container.querySelectorAll('section.af-lsh-card[id]')).map((el) => el.id.replace('af-lsh-', ''))
    expect(order).toEqual(['team', 'notifications', 'mymusic', 'lineuphelp', 'leave'])
  })

  it('other formats keep their layout: the fold, no AF choice cards, Delete in League Setup', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} slots={slots} initialTab="my" />)
    expect(screen.getByTestId('league-settings-notification-categories')).toBeTruthy()
    expect(container.querySelector('#af-lsh-mymusic')).toBeNull()
    expect(container.querySelector('#af-lsh-divisions')).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'League Setup' }))
    expect(container.querySelector('#af-lsh-delete')).toBeTruthy()
  })
})

describe('League Setup, redraft: a setting whose parent is off is shown but cannot be changed', () => {
  it('IR status switches are disabled with no IR spots, and a locked picker row opens nothing', () => {
    const c = cb()
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={{ ...c, onSetSetting: vi.fn(async () => null) }} inlineEditor={editor().api} initialTab="setup" />)
    const out = screen.getByRole('switch', { name: 'Allow Out Players on IR' }) as HTMLButtonElement
    expect(out.disabled).toBe(true)
    fireEvent.click(out)
    expect(c.onToggleSetting).not.toHaveBeenCalled()
    expect(out.closest('[data-locked="true"]')).toBeTruthy()
    // makeData has custom daily waivers ON with no stored schedule: the default days are live pickers, not dimmed
    // under a switch that reads ON (effectiveDailySchedule).
    const monday = container.querySelector('[data-testid="setting-row-__dailyWaiverDay:mon"]') as HTMLElement
    expect(monday.getAttribute('data-locked')).toBeNull()
    expect(monday.tagName).toBe('BUTTON')
  })
})

describe('Commissioner Tools, redraft (Sleeper layout, step 4a)', () => {
  it('This week first, then closed doors: the tools in Sleeper’s order behind League tools, the draft reset behind Danger zone', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} inlineEditor={editor().api} initialTab="hub" />)
    const order = Array.from(container.querySelectorAll('section.af-lsh-card[id]')).map((el) => el.id.replace('af-lsh-', ''))
    expect(order).toEqual(['needs', 'automations', 'tools', 'danger', 'storyline'])
    const parts = (door: string) => Array.from(container.querySelectorAll(`#af-lsh-${door} section.af-lsh-part[id]`)).map((el) => el.id.replace('af-lsh-', ''))
    expect(parts('tools')).toEqual(['schedule', 'members', 'waiverrun', 'ops', 'afcommish', 'rivalry'])
    expect(parts('danger')).toEqual(['draftreset'])
    // Autopilot, reminders and the recap run on their own, so they sit behind Automations, not in League care.
    expect(screen.getByTestId('hub-league-ops-automations').querySelector('[data-testid="hub-ops-autopilot"]')).toBeTruthy()
    expect(screen.getByTestId('hub-league-ops').querySelector('[data-testid="hub-ops-autopilot"]')).toBeNull()
    // The matchup editor and the member tools are ON the page, not links to them.
    expect(screen.getByTestId('hub-schedule-tools')).toBeTruthy()
    expect(screen.getByTestId('cmt-reset-draft')).toBeTruthy()
    // Lineups moved into Member Settings. Lock a roster is there AND listed here: inside Member Settings
    // alone it was not found (owner, 2026-12-01). Run waivers has its own card.
    expect(container.querySelector('[data-testid="hub-edit-lineups"]')).toBeNull()
    expect(container.querySelector('[data-testid="hub-lock-roster"]')).toBeTruthy()
    expect(screen.getByTestId('hub-waiver-run')).toBeTruthy()
    expect(container.querySelector('[data-testid="hub-dues"]')).toBeTruthy()
  })

  // One layout for every league (2026-12-02): only the format's own card differs, never the order or the look.
  const cardOrder = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('section.af-lsh-card[id]')).map((el) => el.id.replace('af-lsh-', ''))
  const health = <section className="af-lsh-card" id="af-lsh-health" />

  it('every native format, with or without the in-place editor, draws the same cards in the same order', () => {
    const base = ['needs', 'health', 'automations', 'tools', 'danger', 'storyline']
    for (const [kind, extra] of [['redraft', null], ['zombie', 'zombie'], ['survivor', 'survivor'], ['best_ball', null]] as const) {
      for (const inline of [true, false]) {
        const { container, unmount } = render(
          <LeagueSettingsHubView data={makeData(kind, true)} cb={cb()} inlineEditor={inline ? editor().api : undefined} initialTab="hub" slots={{ leagueHealth: health }} />,
        )
        expect(screen.getByTestId('league-settings-hub-commissioner').getAttribute('data-layout')).toBe('native')
        // The format's own card stays open, just below the health door: it is that format's weekly job.
        const want = extra ? [...base.slice(0, 2), extra, ...base.slice(2)] : base
        expect(cardOrder(container), `${kind} inline=${inline}`).toEqual(want)
        unmount()
      }
    }
  })

  it('Guillotine has no head-to-head games, so no schedule tools and no Rivalry Week; the rest in the same order', () => {
    const { container } = render(
      <LeagueSettingsHubView data={makeData('guillotine', true)} cb={cb()} inlineEditor={editor().api} initialTab="hub" slots={{ leagueHealth: health }} />,
    )
    expect(cardOrder(container)).toEqual(['needs', 'health', 'automations', 'tools', 'danger', 'storyline'])
    expect(container.querySelector('#af-lsh-schedule')).toBeNull()
    expect(container.querySelector('#af-lsh-rivalry')).toBeNull()
    expect(screen.queryByTestId('hub-schedule-tools')).toBeNull()
    expect(screen.queryByTestId('hub-rivalry-open')).toBeNull()
  })

  it('an imported league keeps that order: its one-off card, This week, health, its host (open), then the doors', () => {
    const { container } = render(
      <LeagueSettingsHubView
        data={{ ...makeData('zombie', true), importedFrom: 'Sleeper' }}
        cb={cb()}
        initialTab="hub"
        slots={{
          importedCommish: <div data-testid="switch" />,
          leagueHealth: health,
          importedHost: <section className="af-lsh-card" id="af-lsh-host" />,
          commissionerOs: <div data-testid="os" />,
        }}
      />,
    )
    const hub = screen.getByTestId('league-settings-hub-commissioner')
    expect(hub.getAttribute('data-layout')).toBe('imported')
    expect(hub.firstElementChild?.getAttribute('data-testid')).toBe('switch')
    // No Zombie card: the outbreak is tracked by hand on the host, so there is nothing to run here.
    expect(cardOrder(container)).toEqual(['needs', 'health', 'host', 'automations', 'tools'])
    expect(Array.from(container.querySelectorAll('#af-lsh-tools section.af-lsh-part[id]')).map((el) => el.id)).toEqual(['af-lsh-tools-imported', 'af-lsh-ops', 'af-lsh-afcommish'])
    expect(screen.getByTestId('os')).toBeTruthy()
    // Nothing on the host's rules opens here.
    expect(screen.queryByTestId('hub-schedule-tools')).toBeNull()
    expect(screen.queryByTestId('hub-lock-roster')).toBeNull()
  })

  it('Reset Draft runs only once RESET DRAFT is typed', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} inlineEditor={editor().api} initialTab="hub" />)
    fireEvent.click(screen.getByTestId('league-settings-fold-danger').querySelector('summary')!)
    fireEvent.click(screen.getByTestId('cmt-reset-open'))
    const run = screen.getByTestId('cmt-reset-run') as HTMLButtonElement
    expect(run.disabled).toBe(true)
    fireEvent.change(screen.getByTestId('cmt-reset-input'), { target: { value: 'reset draft' } })
    expect(run.disabled).toBe(true)
    fireEvent.change(screen.getByTestId('cmt-reset-input'), { target: { value: 'RESET DRAFT' } })
    expect(run.disabled).toBe(false)
  })
})

describe('a Member Settings action carries its team', () => {
  it('splits `<panel>@<teamId>` without changing the id’s case', async () => {
    const { splitTeamPanel, inlineSubPageFor } = await import('@/components/league-settings/hub/InlineSettingsEditor')
    expect(splitTeamPanel('commissioner-tools:add-players@cmTeamAB12')).toEqual({ panel: 'commissioner-tools:add-players', teamId: 'cmTeamAB12' })
    expect(splitTeamPanel('waivers')).toEqual({ panel: 'waivers', teamId: null })
    expect(inlineSubPageFor('commissioner-tools:drop-players@T1')).toBe('commissioner-tools')
  })
})
