import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LeagueSettingsHubView,
  leagueRuleLinks,
  leagueRulesTitle,
  showsCommissionerHub,
  type HubCallbacks,
  type HubViewData,
} from '@/components/league-settings/hub/LeagueSettingsHubView'
import { commissionerSubView } from '@/components/league-settings/CommissionerControlPanel'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups, type HubKind } from '@/lib/league-settings-hub/hubModel'
import type { TaskCard } from '@/lib/core-app/commissioner/tasks'
import { openFoldFor } from '@/components/core-app/commissioner/HubFoldOpener'
import { commissionerHubHref } from '@/lib/core-app/commissioner/hubLinks'
import { resolveLegacySettingsPanel, settingsPanelView } from '@/lib/league-settings-home/settingsEntryRouting'

/**
 * Settings › Commissioner Hub (owner's page review #16, Phase C1): it replaces "Commissioner tools".
 * A commissioner of an AllFantasy league gets the tab between Members and Record Book: what needs
 * them first, then one card per job, each opening the editor that already does it.
 */

afterEach(cleanup)

const task = (id: string, severity: TaskCard['severity'], title: string): TaskCard => ({
  id, severity, source: 'review', title, detail: `${title} detail`, due: null, action: { label: 'Review', href: `/x/${id}`, external: false },
})

function makeData(kind: HubKind, canEdit: boolean, extra: Partial<HubViewData> = {}): HubViewData {
  const p = {
    league: { teamCount: 12, tradeDeadlineWeek: 11, preventBenchDrops: false, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6 },
    settings: { draftType: 'snake', rounds: 15 },
    settingsSnapshot: {},
  }
  return {
    leagueId: 'L1', kind, leagueName: 'Kingdom North', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit, isHeadCommissioner: canEdit, importedFrom: null,
    myTeam: { name: 'Ghost Protocol', avatarUrl: null },
    notifications: { groups: buildNotificationGroups(kind, canEdit), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [], coOwners: null, invite: null, draftHistory: null, seasons: [], standings: [], highScores: [],
    playerHighScores: null, correctionWeeks: null,
    commissionerTasks: { cards: [task('a', 'bad', 'Trade waiting on your review'), task('b', 'warn', 'Empty starting slot')], overflow: [task('c', 'info', 'Rookie draft not scheduled')] },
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

// The tab's name is its aria-label: it carries a long label and a phone one (2026-11-28).
const tabNames = () => screen.getAllByRole('tab').map((t) => t.getAttribute('aria-label'))

describe('who gets the Commissioner Hub tab', () => {
  it('a commissioner of an AllFantasy league, between Members and Record Book', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} />)
    expect(tabNames()).toEqual(['My Settings', 'League Setup', 'Members', 'Commissioner Hub', 'Record Book'])
  })

  it('not a manager, and not an imported league (its tools live on the host)', () => {
    expect(showsCommissionerHub({ canEdit: false, importedFrom: null })).toBe(false)
    expect(showsCommissionerHub({ canEdit: true, importedFrom: 'Sleeper' })).toBe(false)
    expect(showsCommissionerHub({ canEdit: true, importedFrom: null })).toBe(true)
    render(<LeagueSettingsHubView data={makeData('redraft', false)} cb={cb()} initialTab="hub" />)
    expect(tabNames()).not.toContain('Commissioner Hub')
    // Asked for the hub without being allowed it: League Setup, not a blank panel.
    expect(screen.getByTestId('league-settings-hub-tab-setup').getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByTestId('league-settings-hub-commissioner')).toBeNull()
  })
})

describe('Needs you now', () => {
  it('lists the queue worst first, with each card’s own action, and hides the overflow behind a button', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} initialTab="hub" />)
    expect(screen.getByRole('heading', { name: 'Needs you now' })).toBeTruthy()
    expect(screen.getByText('3 things this week')).toBeTruthy()
    const rows = screen.getAllByTestId('hub-task')
    expect(rows.map((r) => r.querySelector('.af-lsh-task-title')?.textContent)).toEqual(['Trade waiting on your review', 'Empty starting slot'])
    // Each card says how urgent it is in words, not only with a coloured dot.
    expect(rows.map((r) => r.querySelector('.af-lsh-task-tag')?.textContent)).toEqual(['Urgent', 'Soon'])
    expect(within(rows[0]!).getByRole('link', { name: 'Review' }).getAttribute('href')).toBe('/x/a')
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 more' }))
    expect(screen.getAllByTestId('hub-task')).toHaveLength(3)
  })

  it('says so when nothing needs the commissioner, and when the queue could not be read', () => {
    const { unmount } = render(<LeagueSettingsHubView data={makeData('redraft', true, { commissionerTasks: { cards: [], overflow: [] } })} cb={cb()} initialTab="hub" />)
    expect(screen.getByTestId('hub-tasks-empty').textContent).toBe('Nothing needs you right now.')
    unmount()
    render(<LeagueSettingsHubView data={makeData('redraft', true, { commissionerTasks: null })} cb={cb()} initialTab="hub" />)
    expect(screen.getByText('Could not load what needs you. Try again in a minute.')).toBeTruthy()
  })
})

describe('live Commissioner Hub handoffs', () => {
  it('shows the imported review queue when the workspace confirms the role and settings are still read-only', () => {
    render(<LeagueSettingsHubView data={makeData('dynasty', false, { importedFrom: 'Sleeper', canUseCommissionerHub: true })}
      cb={cb()} initialTab="hub" slots={{ importedCommish: <span>Imported league</span>, leagueHealth: <span>League health</span> }} />)
    expect(screen.getByTestId('league-settings-hub-commissioner').getAttribute('data-layout')).toBe('imported')
    expect(screen.getByText('Trade waiting on your review')).toBeTruthy()
  })
  it('opens the league tab activity panel through both of its folded sections', () => {
    expect(commissionerHubHref('league-one', 'ch-activity-calendar')).toBe('/league/league-one?view=commissioner#ch-activity-calendar')
    const { container } = render(<details className="af-lsh-door"><details id="ch-activity-calendar" className="af-ch-operations" /></details>)
    expect(openFoldFor('#ch-activity-calendar')).toBe(true)
    expect(Array.from(container.querySelectorAll('details'), (panel) => panel.open)).toEqual([true, true])
  })

  it('leaves head-to-head schedule and rivalry controls out of rotisserie leagues', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', true, { roto: true })} cb={cb()} initialTab="hub" />)
    expect(screen.queryByTestId('hub-schedule-tools')).toBeNull()
    expect(document.getElementById('af-lsh-rivalry')).toBeNull()
  })
})

describe('the cards open the editors that already exist', () => {
  // Lineups and the schedule are edited in place now, in Member Settings and Schedule and Line-ups (2026-12-02, one
  // layout), so their rows are not listed again in the AllFantasy card.
  it('lineups and the schedule are edited in place, not behind a row', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} initialTab="hub" />)
    expect(document.getElementById('af-lsh-members')).toBeTruthy()
    expect(screen.getByTestId('hub-schedule-tools')).toBeTruthy()
    expect(screen.queryByTestId('hub-edit-lineups')).toBeNull()
    expect(screen.queryByTestId('hub-edit-schedule')).toBeNull()
  })

  it.each([
    ['hub-lock-roster', 'commissioner-tools:lock-roster'],
    ['hub-member-settings', 'commissioner-tools:member-settings'],
    ['hub-dues', 'dues'],
    ['hub-settings-lock', 'settings-lock'],
    ['hub-league-chimmy', 'ai'],
  ])('%s → %s', (testid, panel) => {
    const c = cb()
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={c} initialTab="hub" />)
    fireEvent.click(screen.getByTestId(testid))
    expect(c.onOpenEditor).toHaveBeenCalledWith(panel)
  })

  it('every view a card names is one the commissioner panel can open', () => {
    for (const v of ['edit-lineups', 'lock-roster', 'member-settings', 'update-commissioners', 'edit-schedule']) {
      expect(commissionerSubView(v)).toBe(v)
    }
    // Anything else opens the panel's menu rather than a blank view.
    expect(commissionerSubView('no-such-view')).toBeNull()
    expect(commissionerSubView(null)).toBeNull()
  })

  it('a `<sub-page>:<view>` panel opens the sub-page, and names the view inside it', () => {
    expect(resolveLegacySettingsPanel('commissioner-tools:edit-schedule')).toBe('commissioner-tools')
    expect(settingsPanelView('commissioner-tools:edit-schedule')).toBe('edit-schedule')
    // Plain panels are unchanged.
    expect(resolveLegacySettingsPanel('divisions')).toBe('divisions')
    expect(settingsPanelView('divisions')).toBeNull()
    expect(settingsPanelView(null)).toBeNull()
  })

  it('uses the live Rivalry Week and Storyline panels when the page supplies them', () => {
    render(
      <LeagueSettingsHubView
        data={makeData('redraft', true)}
        cb={cb()}
        initialTab="hub"
        slots={{ rivalryWeek: <div data-testid="live-rivalry" />, storyline: <div data-testid="live-storyline" /> }}
      />,
    )
    expect(screen.getByTestId('live-rivalry')).toBeTruthy()
    expect(screen.getByTestId('live-storyline')).toBeTruthy()
    expect(screen.queryByTestId('hub-rivalry-open')).toBeNull()
  })
})

describe('League Setup’s rules card follows the league type (2026-12-01)', () => {
  const ids = (kind: HubKind) => leagueRuleLinks(kind, 'L 1').map((l) => l.testid)

  it('Survivor: divisions and idols, and no playoffs', () => {
    expect(ids('survivor')).toEqual(['hub-divisions', 'hub-survivor-idols'])
    // Opens Survivor's rules at the idols, in their card on this page (2026-12-02), instead of leaving it.
    expect(leagueRuleLinks('survivor', 'L 1').find((l) => l.testid === 'hub-survivor-idols')).toMatchObject({ panel: 'survivor-rules:idols' })
    expect(leagueRulesTitle(leagueRuleLinks('survivor', 'L1'))).toBe('Divisions & idols')
  })

  it('playoffs where the format has them; the draft and format rules keep their own Setup cards', () => {
    expect(ids('redraft')).toEqual(['hub-playoffs', 'hub-divisions'])
    expect(leagueRulesTitle(leagueRuleLinks('redraft', 'L1'))).toBe('Playoffs & divisions')
    // A Guilly league has no matchups: no playoffs and no divisions, so the card has nothing to list.
    expect(ids('guillotine')).toEqual([])
    for (const k of ['redraft', 'dynasty', 'survivor'] as HubKind[]) {
      expect(ids(k)).not.toContain('hub-draft')
      expect(ids(k)).not.toContain('hub-format-rules')
    }
  })

  it('League Setup opens Playoffs and Divisions; the Commissioner Hub no longer lists them, or co-commissioners', () => {
    const c = cb()
    const { unmount } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={c} initialTab="setup" />)
    fireEvent.click(screen.getByTestId('hub-divisions'))
    expect(c.onOpenEditor).toHaveBeenCalledWith('divisions')
    unmount()
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} initialTab="hub" />)
    for (const id of ['hub-divisions', 'hub-playoffs', 'hub-co-commissioners', 'hub-draft', 'hub-format-rules']) {
      expect(screen.queryByTestId(id)).toBeNull()
    }
  })

  it('a manager gets no rules card: its rows only open editors', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', false)} cb={cb()} initialTab="setup" />)
    expect(document.getElementById('af-lsh-leaguerules')).toBeNull()
  })
})

describe('Spanish', () => {
  it('counts and type names translate through the hub dictionary', () => {
    expect(hubText('es', 'Needs you · 3')).toBe('Te necesita · 3')
    expect(hubText('es', 'Show 2 more')).toBe('Ver 2 más')
    expect(hubText('es', 'Commissioner Hub')).toBe('Centro del comisionado')
  })
})

describe('the hub reads like an app (2026-11-28)', () => {
  it('each tool is one tappable row with an icon and a chevron, not a sentence beside an "Open" pill', () => {
    const onOpenEditor = vi.fn()
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={{ ...cb(), onOpenEditor }} initialTab="hub" />)
    const row = screen.getByTestId('hub-lock-roster')
    expect(row.tagName).toBe('BUTTON')
    expect(row.textContent).toContain('Lock a roster')
    expect(row.querySelector('.af-lsh-nav-icon svg')).toBeTruthy()
    expect(row.querySelector('.af-lsh-nav-chevron')).toBeTruthy()
    fireEvent.click(row)
    expect(onOpenEditor).toHaveBeenCalledWith('commissioner-tools:lock-roster')
  })

  it('folds a long task detail to two lines with Show more', () => {
    const long = 'Open Team 4, Open Team 5, Open Team 6 and 10 more have no manager yet. Invite someone, or let AllFantasy set their projected-best lineup every week; it stops the moment a manager saves a lineup.'
    render(
      <LeagueSettingsHubView
        data={makeData('redraft', true, { commissionerTasks: { cards: [{ id: 'x', title: '13 teams have no manager', detail: long, severity: 'info', action: { label: 'Open', href: '/x' } }], overflow: [] } as never })}
        cb={cb()}
        initialTab="hub"
      />,
    )
    const detail = document.querySelector('.af-lsh-task-detail') as HTMLElement
    expect(detail.getAttribute('data-clamped')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(detail.getAttribute('data-clamped')).toBeNull()
  })
})

describe('league settings on a phone (2026-11-28)', () => {
  it('each tab carries a short phone label, and keeps its full name for readers', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} />)
    const hub = screen.getByRole('tab', { name: 'Commissioner Hub' })
    expect(hub.querySelector('.af-lsh-tab-short')?.textContent).toBe('Commish')
    expect(hub.querySelector('.af-lsh-tab-long')?.textContent).toBe('Commissioner Hub')
  })

  it('the /core "All settings" link is the last row of the page, not a button beside the tabs', () => {
    const onOpen = vi.fn()
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} advanced={{ label: 'All settings', onOpen }} />)
    const adv = screen.getByTestId('league-settings-hub-advanced')
    expect(adv.closest('.af-lsh-tabbar')).toBeNull()
    const stack = document.querySelector('.af-lsh-stack')!
    expect(stack.lastElementChild?.contains(adv)).toBe(true)
    fireEvent.click(adv)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})
