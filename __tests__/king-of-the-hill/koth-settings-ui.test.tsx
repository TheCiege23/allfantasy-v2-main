/**
 * What a commissioner and a member see for King of the Hill in League Settings.
 *
 *   - The editor (KingOfTheHillRulesEditor): the two crown rules, the King's weekly bonus, how many players a
 *     dethroned King loses, the two playoff switches, and the season rewritten in words as they change.
 *   - The card (KingOfTheHillSummary): who wears the crown, the rules in force, and how the crown has moved.
 *   - The hub: a King of the Hill league gets that card on League Setup, its Edit opens the editor in the card,
 *     and a member sees the card without Edit. Every other league has no such card.
 */
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KingOfTheHillRulesEditor } from '@/components/league-settings/home/KingOfTheHillRulesEditor'
import { KingOfTheHillSummary, kothRuleRows } from '@/components/league-settings/hub/KingOfTheHillCard'
import { kothBonusHint } from '@/lib/king-of-the-hill/creation'
import { kothHistoryLine } from '@/lib/king-of-the-hill/statusText'
import { LeagueSettingsHubView, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { inlineSubPageFor } from '@/components/league-settings/hub/InlineSettingsEditor'
import { hubTabForSubPage } from '@/components/league-settings/hub/hubEditorRouting'
import { SUB_PAGE_TITLES } from '@/components/league-settings/home/LeagueSettingsSubPageTitles'
import { SETTINGS_SUB_PAGE_IDS, resolveLegacySettingsPanel } from '@/lib/league-settings-home/settingsEntryRouting'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups, type HubKind } from '@/lib/league-settings-hub/hubModel'
import { KOTH_DEFAULT_RULES, kingOfTheHillRuleLines, type KingOfTheHillRules } from '@/lib/king-of-the-hill/rules'

vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => ({ t: (k: string) => k, language: 'en' }) }
})

const DEFAULTS: KingOfTheHillRules = { ...KOTH_DEFAULT_RULES }
const fetchMock = vi.fn()
const json = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response

type Call = { url: string; method: string; body: Record<string, unknown> | null }
const calls = (): Call[] => fetchMock.mock.calls.map(([url, init]) => ({
  url: String(url), method: String((init as RequestInit | undefined)?.method ?? 'GET'),
  body: (init as RequestInit | undefined)?.body ? JSON.parse(String((init as RequestInit).body)) : null,
}))

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the commissioner’s King of the Hill editor', () => {
  const load = (rules: KingOfTheHillRules = DEFAULTS) => fetchMock.mockResolvedValueOnce(json({ rules, lines: kingOfTheHillRuleLines(rules), canEdit: true }))
  const seasonText = () => screen.getByTestId('koth-rules-season').textContent ?? ''

  it('says what the sport’s suggested bonus is when the server sends it, and changes nothing by itself', async () => {
    const rules = { ...DEFAULTS, crownBonus: 10 }
    fetchMock.mockResolvedValueOnce(json({ rules, lines: kingOfTheHillRuleLines(rules), canEdit: true, bonusHint: kothBonusHint('NBA') }))
    render(<KingOfTheHillRulesEditor leagueId="L1" />)
    expect((await screen.findByTestId('koth-rules-bonus-hint')).textContent).toBe(kothBonusHint('NBA'))
    expect(kothBonusHint('NBA')).toContain('+60')
    expect((screen.getByTestId('koth-rules-bonus') as HTMLInputElement).value).toBe('10')
    expect(calls()).toHaveLength(1)
  })

  it('opens on the league’s rules: +10, win the matchup, three players, drops off and bonus on in the playoffs', async () => {
    load()
    render(<KingOfTheHillRulesEditor leagueId="L1" />)
    await screen.findByTestId('koth-rules-season')
    expect(calls()[0]).toMatchObject({ url: '/api/leagues/L1/king-of-the-hill', method: 'GET' })
    expect((screen.getByTestId('koth-rules-bonus') as HTMLInputElement).value).toBe('10')
    expect(screen.getByTestId('koth-rules-mode-matchup').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('koth-rules-mode-top_score').getAttribute('aria-checked')).toBe('false')
    expect((screen.getByTestId('koth-rules-drops') as HTMLSelectElement).value).toBe('3')
    expect((screen.getByTestId('koth-rules-playoff-drops') as HTMLInputElement).checked).toBe(false)
    expect((screen.getByTestId('koth-rules-playoff-bonus') as HTMLInputElement).checked).toBe(true)
    // Redraft or Keeper is shown, not offered: it was chosen when the league was made.
    expect(screen.getByTestId('koth-rules-base').textContent).toContain('King of the Hill Redraft')
    expect(within(screen.getByTestId('koth-rules-base')).queryByRole('button')).toBeNull()
    // The whole season, in the same words the create screen used.
    for (const line of kingOfTheHillRuleLines(DEFAULTS)) expect(seasonText()).toContain(line)
    // Nothing changed yet, so there is nothing to save.
    expect((screen.getByTestId('koth-rules-save') as HTMLButtonElement).disabled).toBe(true)
  })

  it('a Keeper-based league says so', async () => {
    load({ ...DEFAULTS, baseFormat: 'keeper' })
    render(<KingOfTheHillRulesEditor leagueId="L1" />)
    expect((await screen.findByTestId('koth-rules-base')).textContent).toContain('King of the Hill Keeper')
    expect(seasonText()).toContain('A Keeper league with a crown')
  })

  it('rewrites the season as each control moves', async () => {
    load()
    render(<KingOfTheHillRulesEditor leagueId="L1" />)
    await screen.findByTestId('koth-rules-season')

    fireEvent.click(screen.getByTestId('koth-rules-mode-top_score'))
    expect(seasonText()).toContain('the King has to be the highest-scoring team in the league that week')
    expect(seasonText()).not.toContain('head-to-head matchup')

    fireEvent.change(screen.getByTestId('koth-rules-bonus'), { target: { value: '15' } })
    expect(seasonText()).toContain('+15 points every week they hold the crown')

    fireEvent.change(screen.getByTestId('koth-rules-drops'), { target: { value: '1' } })
    expect(seasonText()).toContain('loses their top scorer of that week')

    fireEvent.click(screen.getByTestId('koth-rules-playoff-drops'))
    expect(seasonText()).toContain('a King dethroned there still loses players')

    fireEvent.click(screen.getByTestId('koth-rules-playoff-bonus'))
    expect(seasonText()).toContain('The King’s bonus stops when the playoffs start.')
    expect((screen.getByTestId('koth-rules-save') as HTMLButtonElement).disabled).toBe(false)
  })

  it('saves exactly what is on screen, then shows it saved', async () => {
    load()
    const onSaved = vi.fn()
    render(<KingOfTheHillRulesEditor leagueId="L1" onSaved={onSaved} />)
    await screen.findByTestId('koth-rules-season')
    fireEvent.click(screen.getByTestId('koth-rules-mode-top_score'))
    fireEvent.change(screen.getByTestId('koth-rules-bonus'), { target: { value: '12.5' } })
    fireEvent.change(screen.getByTestId('koth-rules-drops'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('koth-rules-playoff-drops'))

    const stored: KingOfTheHillRules = { baseFormat: 'redraft', crownMode: 'top_score', crownBonus: 12.5, dropCount: 2, playoffDrops: true, playoffBonus: true }
    fetchMock.mockResolvedValueOnce(json({ rules: stored, lines: kingOfTheHillRuleLines(stored), changed: ['crownMode'] }))
    fireEvent.click(screen.getByTestId('koth-rules-save'))
    await screen.findByTestId('koth-rules-saved')

    const sent = calls()[1]!
    expect(sent).toMatchObject({ url: '/api/leagues/L1/king-of-the-hill', method: 'PATCH' })
    // The five rules a commissioner may change, and never the base.
    expect(sent.body).toEqual({ crownMode: 'top_score', crownBonus: 12.5, dropCount: 2, playoffDrops: true, playoffBonus: true })
    expect(onSaved).toHaveBeenCalledWith(stored)
    // Saved is the new starting point: nothing left to save until something changes again.
    expect((screen.getByTestId('koth-rules-save') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByTestId('koth-rules-drops'), { target: { value: '3' } })
    expect(screen.queryByTestId('koth-rules-saved')).toBeNull()
    expect((screen.getByTestId('koth-rules-save') as HTMLButtonElement).disabled).toBe(false)
  })

  it('best ball lineups: switched before the draft, and the season says so as it moves', async () => {
    fetchMock.mockResolvedValueOnce(json({ rules: DEFAULTS, lines: kingOfTheHillRuleLines(DEFAULTS), canEdit: true, bestBallSwitch: 'open' }))
    render(<KingOfTheHillRulesEditor leagueId="L1" />)
    const box = (await screen.findByTestId('koth-rules-best-ball')) as HTMLInputElement
    expect(box.checked).toBe(false)
    expect(screen.getByTestId('koth-rules-best-ball-when').textContent).toBe('You can change this until the draft starts.')
    expect(seasonText()).not.toContain('Best ball')
    fireEvent.click(box)
    expect(seasonText()).toContain('Best ball lineups: nobody sets a lineup. Each week every team is scored on its best possible one.')
    const stored = { ...DEFAULTS, bestBall: true }
    fetchMock.mockResolvedValueOnce(json({ rules: stored, lines: kingOfTheHillRuleLines(stored), changed: ['bestBall'] }))
    fireEvent.click(screen.getByTestId('koth-rules-save'))
    await screen.findByTestId('koth-rules-saved')
    expect(calls()[1]!.body).toMatchObject({ bestBall: true })
  })

  it('best ball lineups after the draft: shown as they are, locked, and never sent', async () => {
    const rules = { ...DEFAULTS, bestBall: true }
    fetchMock.mockResolvedValueOnce(json({ rules, lines: kingOfTheHillRuleLines(rules), canEdit: true, bestBallSwitch: 'locked' }))
    render(<KingOfTheHillRulesEditor leagueId="L1" />)
    const box = (await screen.findByTestId('koth-rules-best-ball')) as HTMLInputElement
    expect([box.checked, box.disabled]).toEqual([true, true])
    expect(screen.getByTestId('koth-rules-best-ball-when').textContent).toBe('Locked once the draft starts.')
    fireEvent.change(screen.getByTestId('koth-rules-drops'), { target: { value: '2' } })
    fetchMock.mockResolvedValueOnce(json({ rules: { ...rules, dropCount: 2 }, lines: [], changed: ['dropCount'] }))
    fireEvent.click(screen.getByTestId('koth-rules-save'))
    await screen.findByTestId('koth-rules-saved')
    expect(calls()[1]!.body).not.toHaveProperty('bestBall')
  })

  it('an imported league is not offered best ball lineups: its own platform runs them', async () => {
    fetchMock.mockResolvedValueOnce(json({ rules: DEFAULTS, lines: [], canEdit: true, bestBallSwitch: 'not_offered' }))
    render(<KingOfTheHillRulesEditor leagueId="L1" />)
    await screen.findByTestId('koth-rules-season')
    expect(screen.queryByTestId('koth-rules-best-ball')).toBeNull()
  })

  it.each(['130', '-1', '', '10.123'])('🛑 a bonus of "%s" is refused on screen and cannot be saved', async (value) => {
    load()
    render(<KingOfTheHillRulesEditor leagueId="L1" />)
    await screen.findByTestId('koth-rules-season')
    fireEvent.change(screen.getByTestId('koth-rules-bonus'), { target: { value } })
    expect(screen.getByTestId('koth-rules-bonus').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('Enter a bonus from 0 to 100 points.')).toBeTruthy()
    expect((screen.getByTestId('koth-rules-save') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByTestId('koth-rules-save'))
    expect(calls().filter((call) => call.method === 'PATCH')).toHaveLength(0)
  })

  it('a switch that cannot matter is switched off: no drops means no playoff drops, no bonus means no playoff bonus', async () => {
    load()
    render(<KingOfTheHillRulesEditor leagueId="L1" />)
    await screen.findByTestId('koth-rules-season')
    fireEvent.change(screen.getByTestId('koth-rules-drops'), { target: { value: '0' } })
    expect((screen.getByTestId('koth-rules-playoff-drops') as HTMLInputElement).disabled).toBe(true)
    expect(seasonText()).toContain('keeps their players in this league')
    fireEvent.change(screen.getByTestId('koth-rules-bonus'), { target: { value: '0' } })
    expect((screen.getByTestId('koth-rules-playoff-bonus') as HTMLInputElement).disabled).toBe(true)
    expect(seasonText()).toContain('The King scores no bonus in this league.')
  })

  it('a refused save says why, keeps what was typed, and can be tried again', async () => {
    load()
    render(<KingOfTheHillRulesEditor leagueId="L1" />)
    await screen.findByTestId('koth-rules-season')
    fireEvent.change(screen.getByTestId('koth-rules-bonus'), { target: { value: '20' } })
    fetchMock.mockResolvedValueOnce(json({ error: 'Format rules are locked for this season.' }, 423))
    fireEvent.click(screen.getByTestId('koth-rules-save'))
    expect((await screen.findByRole('alert')).textContent).toContain('Format rules are locked for this season.')
    expect(screen.queryByTestId('koth-rules-saved')).toBeNull()
    expect((screen.getByTestId('koth-rules-bonus') as HTMLInputElement).value).toBe('20')
    expect((screen.getByTestId('koth-rules-save') as HTMLButtonElement).disabled).toBe(false)
  })

  it('a league whose rules cannot be read shows the reason and no controls', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'This is not a King of the Hill league.' }, 404))
    render(<KingOfTheHillRulesEditor leagueId="L1" />)
    expect((await screen.findByRole('alert')).textContent).toContain('This is not a King of the Hill league.')
    expect(screen.queryByTestId('koth-rules-save')).toBeNull()
  })
})

describe('the King of the Hill card', () => {
  const status = (over: Record<string, unknown> = {}) => ({
    rules: { ...DEFAULTS }, season: 2026, king: { rosterId: 'r3', teamName: 'Gridiron Kings', sinceWeek: 4 }, champion: null,
    pastKings: [], history: [], lines: [], canEdit: false, ...over,
  })

  it('names the King, since when, and the rules in force', async () => {
    fetchMock.mockResolvedValueOnce(json(status()))
    render(<KingOfTheHillSummary leagueId="L1" />)
    expect((await screen.findByTestId('koth-card-crown')).textContent).toBe('Gridiron Kings wears the crown, since week 4.')
    const card = screen.getByTestId('koth-card')
    for (const row of kothRuleRows(DEFAULTS)) {
      expect(card.textContent).toContain(row.label)
      expect(card.textContent).toContain(row.value)
    }
  })

  it('before Week 1 is final it says how the first crown is won', async () => {
    fetchMock.mockResolvedValueOnce(json(status({ king: null })))
    render(<KingOfTheHillSummary leagueId="L1" />)
    expect((await screen.findByTestId('koth-card-crown')).textContent).toBe('No King yet. The highest-scoring team of the league’s first week takes the first crown.')
    expect(screen.getByTestId('koth-card').textContent).toContain('league chat is told each week')
    expect(screen.queryByTestId('koth-card-history')).toBeNull()
  })

  it('after the playoffs it names the champion, and lists past champions newest first', async () => {
    fetchMock.mockResolvedValueOnce(json(status({
      champion: { rosterId: 'r1', teamName: 'Last Team Standing' },
      pastKings: [{ season: 2024, teamName: 'Old Guard' }, { season: 2025, teamName: 'Repeat Offenders' }],
    })))
    render(<KingOfTheHillSummary leagueId="L1" />)
    expect((await screen.findByTestId('koth-card-crown')).textContent).toBe('Last Team Standing is the 2026 King of the Hill champion.')
    expect(screen.getByTestId('koth-card-past').textContent).toBe('Past champions: Repeat Offenders (2025), Old Guard (2024)')
  })

  it('shows how the crown moved, newest first, with the players a dethroned King lost', async () => {
    fetchMock.mockResolvedValueOnce(json(status({
      history: [
        { week: 1, phase: 'regular', outcome: 'first_crown', kingName: 'Alpha', previousKingName: null, drops: [] },
        { week: 2, phase: 'regular', outcome: 'defended', kingName: 'Alpha', previousKingName: 'Alpha', drops: [] },
        { week: 3, phase: 'regular', outcome: 'dethroned', kingName: 'Bravo', previousKingName: 'Alpha', drops: [
          { playerName: 'QB One', position: 'QB', status: 'dropped' },
          { playerName: 'RB One', position: 'RB', status: 'dropped' },
          { playerName: 'WR Gone', position: 'WR', status: 'skipped' },
        ] },
      ],
    })))
    render(<KingOfTheHillSummary leagueId="L1" />)
    const items = within(await screen.findByTestId('koth-card-history')).getAllByRole('listitem').map((li) => li.textContent)
    expect(items).toEqual([
      // A player who could not be released is not listed as lost.
      'Week 3: Bravo took the crown from Alpha. Alpha lost QB One (QB), RB One (RB).',
      'Week 2: Alpha kept the crown.',
      'Week 1: Alpha took the first crown.',
    ])
  })

  it('every kind of week reads as a sentence', () => {
    const entry = (over: Record<string, unknown>) => ({ week: 15, phase: 'playoffs', outcome: 'defended', kingName: 'Alpha', previousKingName: 'Alpha', drops: [], ...over }) as Parameters<typeof kothHistoryLine>[0]
    expect(kothHistoryLine(entry({}))).toBe('Playoffs, week 15: Alpha kept the crown.')
    expect(kothHistoryLine(entry({ outcome: 'vacated', kingName: 'Bravo', previousKingName: 'Alpha' }))).toBe('Playoffs, week 15: the crown was open. Bravo took it.')
    expect(kothHistoryLine(entry({ outcome: 'no_decision', phase: 'regular', week: 2 }))).toBe('Week 2: no scores yet, so the crown did not move.')
    expect(kothHistoryLine(entry({ outcome: 'dethroned', kingName: 'Bravo', previousKingName: null, phase: 'regular', week: 5 }))).toBe('Week 5: Bravo took the crown from the King.')
  })

  it('the rule rows follow the league’s own settings', () => {
    const rows = (rules: Partial<KingOfTheHillRules>) => Object.fromEntries(kothRuleRows({ ...DEFAULTS, ...rules }).map((row) => [row.label, row.value]))
    expect(rows({})).toEqual({
      'League type': 'Redraft', 'How the King keeps the crown': 'Win the weekly matchup', 'King’s weekly bonus': '+10 points',
      'A dethroned King loses': 'Their top 3 scorers, one per position', 'Dethroned in the playoffs': 'Keeps their players', 'King’s bonus in the playoffs': 'Counts',
    })
    expect(rows({ baseFormat: 'keeper', crownMode: 'top_score', crownBonus: 0, dropCount: 0 })).toMatchObject({
      'League type': 'Keeper', 'King’s weekly bonus': 'No bonus', 'A dethroned King loses': 'No players',
      'Dethroned in the playoffs': 'No players lost', 'King’s bonus in the playoffs': 'No bonus',
    })
    expect(rows({ bestBall: true })).toMatchObject({ Lineups: 'Best ball: they set themselves' })
    expect(rows({ dropCount: 1, playoffDrops: true, playoffBonus: false })).toMatchObject({
      'A dethroned King loses': 'Their top scorer', 'Dethroned in the playoffs': 'Loses players too', 'King’s bonus in the playoffs': 'Does not count',
    })
  })

  it('a failed load says so instead of showing an empty card', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'Could not load King of the Hill.' }, 500))
    render(<KingOfTheHillSummary leagueId="L1" />)
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load King of the Hill.')
  })
})

describe('King of the Hill in the settings hub', () => {
  function makeData(kind: HubKind, canEdit: boolean, kingOfTheHill: boolean): HubViewData {
    const p = {
      league: { teamCount: 12, tradeDeadlineWeek: 11, preventBenchDrops: false, waiverType: 'faab', waiverBudget: 100, customDailyWaivers: true, waiverSchedule: { mon: 'waivers' }, playoffTeams: 6 },
      settings: { draftType: 'snake', rounds: 15, autostart: true, cpuAutoPick: true },
      settingsSnapshot: {},
    }
    return {
      leagueId: 'L1', kind, kingOfTheHill, leagueName: 'Crown League', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
      canEdit, isHeadCommissioner: canEdit, importedFrom: null,
      myTeam: { name: 'Ghost Protocol', avatarUrl: null },
      notifications: { groups: buildNotificationGroups(kind, canEdit), on: {}, leagueEnabled: true },
      general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
      commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
      members: [{ id: 't1', name: 'Head', teamName: 'A', avatarUrl: null, isCommissioner: true, isCoCommissioner: false, isYou: true }],
      coOwners: null, invite: { link: null, filled: 12, capacity: 12 }, draftHistory: null, seasons: [], standings: [], highScores: [],
      playerHighScores: { seasons: [], rows: [] }, correctionWeeks: { season: 2026, weeks: [] },
    }
  }
  const cb = (): HubCallbacks => ({
    onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
    onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
    onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
  })
  const inlineEditor = () => ({ canInline: () => true, render: (panel: string) => <div data-testid={`fake-editor-${panel}`}>editor for {panel}</div>, onClosed: vi.fn() })
  const openSetup = () => {
    const tab = screen.queryByRole('tab', { name: 'League Setup' })
    if (tab) fireEvent.click(tab)
  }
  const kingStatus = { rules: { ...DEFAULTS }, season: 2026, king: { rosterId: 'r1', teamName: 'Gridiron Kings', sinceWeek: 2 }, champion: null, pastKings: [], history: [] }

  beforeEach(() => fetchMock.mockResolvedValue(json(kingStatus)))

  it.each(['redraft', 'keeper'] as const)('🛑 a %s-based King of the Hill league has the card, and its Edit opens the editor inside it', async (kind) => {
    const c = cb()
    const { container } = render(<LeagueSettingsHubView data={makeData(kind, true, true)} cb={c} inlineEditor={inlineEditor()} />)
    openSetup()
    const card = container.querySelector('#af-lsh-koth') as HTMLElement
    expect(card).toBeTruthy()
    expect(card.textContent).toContain('King of the Hill')
    await waitFor(() => expect(within(card).getByTestId('koth-card-crown').textContent).toBe('Gridiron Kings wears the crown, since week 2.'))
    // The league's ordinary settings are all still there: it is a Redraft or Keeper league underneath.
    for (const id of ['general', 'waivers', 'draft']) expect(container.querySelector(`#af-lsh-${id}`), id).toBeTruthy()

    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }))
    expect(c.onOpenEditor).not.toHaveBeenCalled()
    const slot = within(card).getByTestId('league-settings-inline-koth')
    expect(slot.getAttribute('data-panel')).toBe('koth-rules')
    expect(within(slot).getByTestId('fake-editor-koth-rules')).toBeTruthy()
  })

  it('a member sees the card and the King, and has no Edit', async () => {
    const { container } = render(<LeagueSettingsHubView data={makeData('redraft', false, true)} cb={cb()} inlineEditor={inlineEditor()} />)
    openSetup()
    const card = container.querySelector('#af-lsh-koth') as HTMLElement
    expect(card).toBeTruthy()
    await waitFor(() => expect(within(card).getByTestId('koth-card-crown')).toBeTruthy())
    expect(within(card).queryByRole('button', { name: 'Edit' })).toBeNull()
  })

  it('a league that is not King of the Hill has no such card and never asks for the crown', () => {
    for (const kind of ['redraft', 'keeper', 'dynasty'] as const) {
      const { container, unmount } = render(<LeagueSettingsHubView data={makeData(kind, true, false)} cb={cb()} inlineEditor={inlineEditor()} />)
      openSetup()
      expect(container.querySelector('#af-lsh-koth'), kind).toBeNull()
      unmount()
    }
    expect(calls().filter((call) => call.url.includes('king-of-the-hill'))).toHaveLength(0)
  })

  it('the editor is a real settings page: it opens in place, sits on League Setup, has a title, and old links still resolve', () => {
    expect(SETTINGS_SUB_PAGE_IDS).toContain('koth-rules')
    expect(inlineSubPageFor('koth-rules')).toBe('koth-rules')
    expect(hubTabForSubPage('koth-rules')).toBe('setup')
    expect(SUB_PAGE_TITLES['koth-rules']).toBe('King of the Hill rules')
    expect(resolveLegacySettingsPanel('koth-rules')).toBe('koth-rules')
  })
})
