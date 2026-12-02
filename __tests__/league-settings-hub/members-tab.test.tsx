/**
 * Members tab (owner, 2026-11-29): Sleeper's layout, edited on the page. The dues tracker's green P on each paid
 * manager, and the invite QR code shown in the Invite card rather than behind a popup.
 */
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
      { id: 't2', name: 'Other', teamName: 'B', avatarUrl: null, isCommissioner: false, isCoCommissioner: false, isYou: false, paid: true },
    ],
    coOwners: null, invite: { link: 'https://allfantasy.ai/join/abc123', filled: 10, capacity: 12 }, draftHistory: null, seasons: [], standings: [], highScores: [],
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



const inline = { canInline: () => true, render: () => <div data-testid="inline-editor" /> }

describe('Members tab', () => {
  it('a paid manager carries the green P in both lists; an unpaid one carries none', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} initialTab="members" inlineEditor={inline} />)
    const badges = container.querySelectorAll('[data-testid="paid-badge"]')
    // Set Commissioners and Manage Members each list "Other" once.
    expect(badges).toHaveLength(2)
    for (const b of badges) expect(b.closest('.af-lsh-who')?.textContent).toContain('Other')
  })

  it('the invite QR code is right in the Invite card, for the league link; no popup button on the page', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} initialTab="members" inlineEditor={inline} />)
    const qr = screen.getByTestId('league-settings-invite-qr')
    expect(qr.querySelector('svg')).toBeTruthy()
    expect(screen.queryByText('QR code & more')).toBeNull()
    expect(screen.queryByText('More ways to send')).toBeNull()
  })

  it('outside the in-place page the QR shows too, and the full invite sheet stays one tap away', () => {
    const c = cb()
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={c} initialTab="members" />)
    expect(screen.getByTestId('league-settings-invite-qr')).toBeTruthy()
    fireEvent.click(screen.getByText('More ways to send'))
    expect(c.onOpenEditor).toHaveBeenCalledWith('invite')
  })

  it('no invite link: no QR code', () => {
    const d = makeData('redraft', true)
    d.invite = { link: null, filled: 12, capacity: 12 }
    render(<LeagueSettingsHubView data={d} cb={cb()} initialTab="members" inlineEditor={inline} />)
    expect(screen.queryByTestId('league-settings-invite-qr')).toBeNull()
  })
})

describe('Record Book › draft results', () => {
  it('a finished draft links to its results; one not finished does not', () => {
    const d = makeData('redraft', true)
    d.draftHistory = { title: '2026 Season Draft', status: 'completed · snake · 15 rounds', resultsHref: '/league/L1/draft-results' }
    const { unmount } = render(<LeagueSettingsHubView data={d} cb={cb()} initialTab="record" inlineEditor={inline} />)
    expect(screen.getByTestId('league-settings-draft-results').getAttribute('href')).toBe('/league/L1/draft-results')
    unmount()
    d.draftHistory = { title: '2026 Season Draft', status: 'pre draft · snake', resultsHref: null }
    render(<LeagueSettingsHubView data={d} cb={cb()} initialTab="record" inlineEditor={inline} />)
    expect(screen.getByTestId('league-settings-draft-history')).toBeTruthy()
    expect(screen.queryByTestId('league-settings-draft-results')).toBeNull()
  })

  it('on the in-place page every Record Book section is open', () => {
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} initialTab="record" inlineEditor={inline} />)
    expect(container.querySelectorAll('details[data-testid^="league-settings-fold-"]')).toHaveLength(0)
    for (const id of ['history', 'standings', 'highs', 'corrections', 'legend']) expect(container.querySelector(`#af-lsh-${id}`)).toBeTruthy()
  })
})
