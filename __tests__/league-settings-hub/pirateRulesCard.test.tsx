import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHubView, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import {
  buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildPirateRuleGroups, buildTypeRuleGroups, buildWaiverGroups,
  resolveHubKind, type HubKind, type HubSettingsPayload,
} from '@/lib/league-settings-hub/hubModel'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { readPirateRules } from '@/lib/pirate/rules'

/*
 * The Pirate rules editor is reached from League Setup. A Pirate League saves its setup as ONE object
 * (`settings.conceptSetup.pirate`), which the setup-rows reader skips, so the "Pirate Rules" card was never drawn
 * for Pirate Redraft; Pirate Keeper and Pirate Best Ball are stored under their base type and never had one. The
 * Pirate Deck's "Change Pirate rules in League settings" link landed on a page with nothing to open (2026-12-23).
 */

afterEach(cleanup)

/** `League.settings` as creation writes it for a Pirate League (createCanonicalLeagueInTransaction). */
function createdSettings(baseFormat: 'redraft' | 'keeper' | 'best_ball', saved: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    conceptSetup: { pirate: { ...readPirateRules({}), baseFormat, weeklyCommissionerSummary: false } },
    // What the Pirate rules editor saves (PATCH /api/leagues/[leagueId]/pirate).
    ...(Object.keys(saved).length ? { conceptRules: { extensions: { pirate: saved } } } : {}),
  }
}

function payload(settingsSnapshot: Record<string, unknown>, league: Record<string, unknown> = {}): HubSettingsPayload {
  return {
    league: { teamCount: 12, tradeDeadlineWeek: 11, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6, ...league },
    settings: { draftType: 'snake', rounds: 15 },
    settingsSnapshot,
  }
}

function makeData(kind: HubKind, p: HubSettingsPayload, over: Partial<HubViewData> = {}): HubViewData {
  const canEdit = over.canEdit ?? true
  return {
    leagueId: 'L1', kind, leagueName: 'Black Flag', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit, isHeadCommissioner: canEdit, importedFrom: null,
    myTeam: { name: 'Ghost Protocol', avatarUrl: null },
    notifications: { groups: buildNotificationGroups(kind, canEdit), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
    pirateRules: buildPirateRuleGroups(p, { keeper: kind === 'keeper' }),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [], coOwners: null, invite: { link: null, filled: 12, capacity: 12 }, draftHistory: null, seasons: [], standings: [], highScores: [],
    ...over,
  } as HubViewData
}

function cb(): HubCallbacks {
  return {
    onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
    onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
    onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
  }
}

describe('the Pirate rules as League Setup words them', () => {
  it('reads the rules the season engine reads, in the editor’s words', () => {
    const [group] = buildPirateRuleGroups(payload(createdSettings('redraft')))
    expect(group.label).toBe('Steals')
    expect(group.rows.map((r) => [r.label, r.value])).toEqual([
      ['Locks per team', '3 players'],
      ['Time to pick a player', '24 hours'],
      ['Time to answer a claim', '24 hours'],
      ['Steals in playoffs', 'No'],
      ['Voluntary trading', 'Locked players only during games'],
    ])
  })

  it('shows what the commissioner saved, not the create-time answers', () => {
    const saved = { protectionLimit: 5, selectionHours: 1, claimHours: 12, playoffClaims: true, tradePolicy: 'disabled' }
    const [group] = buildPirateRuleGroups(payload(createdSettings('redraft', saved)))
    expect(group.rows.map((r) => r.value)).toEqual(['5 players', '1 hour', '12 hours', 'Yes', 'No trading'])
    const [open] = buildPirateRuleGroups(payload(createdSettings('redraft', { tradePolicy: 'open' })))
    expect(open.rows.at(-1)?.value).toBe('Normal trading')
  })

  it('only a Pirate Keeper league says whether a stolen player can be kept', () => {
    expect(buildPirateRuleGroups(payload(createdSettings('redraft')))[0].rows.some((r) => r.key === 'pirateKeepStolen')).toBe(false)
    const keeper = buildPirateRuleGroups(payload(createdSettings('keeper')), { keeper: true })[0].rows.find((r) => r.key === 'pirateKeepStolen')
    expect(keeper).toMatchObject({ label: 'Stolen players can be kept', value: 'Yes' })
    const off = buildPirateRuleGroups(payload(createdSettings('keeper', { stolenPlayersCanBeKept: false })), { keeper: true })[0].rows.find((r) => r.key === 'pirateKeepStolen')
    expect(off?.value).toBe('No')
  })

  it('every label and value has its Spanish', () => {
    const groups = [
      ...buildPirateRuleGroups(payload(createdSettings('keeper', { tradePolicy: 'open', playoffClaims: true, selectionHours: 1 })), { keeper: true }),
      ...buildPirateRuleGroups(payload(createdSettings('redraft', { tradePolicy: 'disabled', protectionLimit: 2 }))),
      ...buildPirateRuleGroups(payload(createdSettings('redraft'))),
    ]
    const english = [...new Set(groups.flatMap((g) => [g.label, ...g.rows.flatMap((r) => [r.label, r.value ?? ''])]))].filter((s) => s && s !== 'No')
    expect(english.length).toBeGreaterThan(10)
    expect(english.filter((s) => hubText('es', s, 'NFL') === s)).toEqual([])
    expect(hubText('es', '1 player')).toBe('1 jugador')
    expect(hubText('es', '3 players')).toBe('3 jugadores')
  })
})

describe('League Setup has a Pirate Rules card for every Pirate League', () => {
  it('Pirate Redraft: the rules card is drawn and Edit opens the Pirate rules', () => {
    const kind = resolveHubKind({ leagueType: 'pirate', leagueVariant: 'pirate' })
    expect(kind).toBe('pirate')
    const p = payload(createdSettings('redraft'))
    // The card is drawn only when it has rows. This was [] for every real Pirate League.
    expect(buildTypeRuleGroups(p, kind).map((g) => g.key)).toEqual(['pirate'])
    const c = cb()
    render(<LeagueSettingsHubView data={makeData(kind, p, { pirateVariant: true })} cb={c} initialTab="setup" />)
    const card = screen.getByTestId('league-settings-fold-rules')
    expect(within(card).getByRole('heading', { name: 'Pirate Rules' })).toBeTruthy()
    expect(within(card).getByText('Locks per team')).toBeTruthy()
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }))
    expect(c.onOpenEditor).toHaveBeenCalledWith('pirate-rules')
    // One Pirate card, not two.
    expect(screen.queryByTestId('league-settings-fold-piraterules')).toBeNull()
  })

  it('Pirate Keeper: its keeper rules keep their card, and the Pirate rules get their own', () => {
    const kind = resolveHubKind({ leagueType: 'keeper', leagueVariant: 'pirate' })
    expect(kind).toBe('keeper')
    const p = payload(createdSettings('keeper', { protectionLimit: 4 }), { keeperCount: 3 })
    const c = cb()
    render(<LeagueSettingsHubView data={makeData(kind, p, { pirateVariant: true })} cb={c} initialTab="setup" />)
    const pirate = screen.getByTestId('league-settings-fold-piraterules')
    expect(within(pirate).getByRole('heading', { name: 'Pirate Rules' })).toBeTruthy()
    expect(within(pirate).getByText('4 players')).toBeTruthy()
    expect(within(pirate).getByText('Stolen players can be kept')).toBeTruthy()
    fireEvent.click(within(pirate).getByRole('button', { name: 'Edit' }))
    expect(c.onOpenEditor).toHaveBeenLastCalledWith('pirate-rules')
    const keeper = screen.getByTestId('league-settings-fold-rules')
    expect(within(keeper).getByRole('heading', { name: 'Keeper Rules' })).toBeTruthy()
    fireEvent.click(within(keeper).getByRole('button', { name: 'Edit' }))
    expect(c.onOpenEditor).toHaveBeenLastCalledWith('af-options')
  })

  it('Pirate Best Ball: the Pirate rules get their own card', () => {
    const kind = resolveHubKind({ leagueType: 'best_ball', leagueVariant: 'pirate', bestBallMode: true })
    expect(kind).toBe('best_ball')
    const c = cb()
    render(<LeagueSettingsHubView data={makeData(kind, payload(createdSettings('best_ball')), { pirateVariant: true })} cb={c} initialTab="setup" />)
    const pirate = screen.getByTestId('league-settings-fold-piraterules')
    expect(within(pirate).queryByText('Stolen players can be kept')).toBeNull()
    fireEvent.click(within(pirate).getByRole('button', { name: 'Edit' }))
    expect(c.onOpenEditor).toHaveBeenCalledWith('pirate-rules')
  })

  it('a manager reads the rules and gets no Edit button', () => {
    const p = payload(createdSettings('keeper'), { keeperCount: 3 })
    render(<LeagueSettingsHubView data={makeData('keeper', p, { pirateVariant: true, canEdit: false })} cb={cb()} initialTab="setup" />)
    const pirate = screen.getByTestId('league-settings-fold-piraterules')
    expect(within(pirate).getByText('Time to pick a player')).toBeTruthy()
    expect(within(pirate).queryByRole('button', { name: 'Edit' })).toBeNull()
  })

  it('[control] a keeper or best ball league that is not a Pirate League has no Pirate card', () => {
    const p = payload({}, { keeperCount: 3 })
    const { unmount } = render(<LeagueSettingsHubView data={makeData('keeper', p, { pirateVariant: false })} cb={cb()} initialTab="setup" />)
    expect(screen.getByTestId('league-settings-fold-rules')).toBeTruthy()
    expect(screen.queryByTestId('league-settings-fold-piraterules')).toBeNull()
    expect(screen.queryByText('Pirate Rules')).toBeNull()
    unmount()
    render(<LeagueSettingsHubView data={makeData('best_ball', payload({}), { pirateVariant: false })} cb={cb()} initialTab="setup" />)
    expect(screen.queryByText('Pirate Rules')).toBeNull()
    // A league type that is not Pirate never gains the Pirate group either.
    expect(buildTypeRuleGroups(payload(createdSettings('redraft')), 'redraft')).toEqual([])
  })

  it('[control] an imported league shows no Pirate card', () => {
    const p = payload(createdSettings('keeper'), { keeperCount: 3 })
    render(<LeagueSettingsHubView data={makeData('keeper', p, { pirateVariant: true, importedFrom: 'Sleeper' })} cb={cb()} initialTab="setup" />)
    expect(screen.queryByTestId('league-settings-fold-piraterules')).toBeNull()
  })
})
