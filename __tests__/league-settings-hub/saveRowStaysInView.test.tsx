import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProviderClient } from '@/components/i18n/LanguageProviderClient'
import { HubTabFrame } from '@/components/league-settings/hub/HubTabFrame'
import { SettingsSaveRow } from '@/components/league-settings/home/SettingsSaveRow'
import { NflScoringSettingsPanel } from '@/components/league-settings/NflScoringSettingsPanel'
import { NbaScoringSettingsPanel } from '@/components/league-settings/NbaScoringSettingsPanel'
import { NcaabScoringSettingsPanel } from '@/components/league-settings/NcaabScoringSettingsPanel'
import { MlbScoringSettingsPanel } from '@/components/league-settings/MlbScoringSettingsPanel'
import { NhlScoringSettingsPanel } from '@/components/league-settings/NhlScoringSettingsPanel'
import { NcaafScoringSettingsPanel } from '@/components/league-settings/NcaafScoringSettingsPanel'
import { SoccerScoringSettingsPanel } from '@/components/league-settings/SoccerScoringSettingsPanel'
import { RosterSettingsEditor } from '@/components/league-settings/RosterSettingsEditor'
import { DivisionSettingsCommissionerPanel } from '@/components/league-settings/DivisionSettingsCommissionerPanel'
import { DraftSettingsCommissionerPanel } from '@/components/league-settings/DraftSettingsCommissionerPanel'
import { BestBallSettingsCommissionerPanel } from '@/components/league-settings/BestBallSettingsCommissionerPanel'
import { TournamentRulesEditor } from '@/components/league-settings/hub/TournamentRulesEditor'
import { GuillotineRulesPage } from '@/components/league-settings/home/GuillotineRulesPage'
import { SurvivorSettingsScreen } from '@/components/survivor/SurvivorSettingsScreen'
import { DEFAULT_ADVANCED } from '@/lib/guillotine/chopSchedule'
import { defaultPrizePhaseRules } from '@/lib/survivor/survivorChallengeBuilderModel'

/**
 * A settings editor is up to eleven phones tall, and its Save button must stay on screen (owner, 2026-12-24: "Fix the
 * Save button"; a skin picked on a phone put Save 500px below the fold). The row sticks to the bottom of what scrolls,
 * and the league page is what scrolls: any box in between that scrolls or clips (`overflow` other than `clip`) quietly
 * holds the row at the end of the editor instead. Five such boxes had to go; these tests keep them gone.
 *
 * To see it for real: /e2e/league-settings-hub?inline=1&frame=1&panel=scoring at a phone size.
 */

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: LanguageProviderClient })

const css = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '')
/** The declarations of every rule with exactly this selector, joined. */
const rule = (sheet: string, selector: string) =>
  [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === selector).map((m) => m[2]).join(';')
const lastValue = (declarations: string, prop: string) =>
  [...declarations.matchAll(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'g'))].map((m) => m[1].trim()).pop()

/** A Tailwind class that makes a box scroll or clip in a way that traps a sticky child (`clip` does not). */
const TRAP = /(^|\s)(\w+:)?overflow-(x-|y-)?(auto|hidden|scroll)(\s|$)/
function boxesTrapping(row: Element, stopAt: Element): string[] {
  const out: string[] = []
  for (let el = row.parentElement; el && el !== stopAt; el = el.parentElement) if (TRAP.test(el.className)) out.push(el.className)
  return out
}

const slot = (key: string, isStarter = true) => ({ key, slotKey: key, label: key, min: 0, max: 10, defaultCount: 1, isStarter, group: isStarter ? 'starters' : 'reserve', allowedPositions: [key] })
const teams = Array.from({ length: 4 }, (_, i) => ({ id: `t${i}`, teamId: `t${i}`, name: `Team ${i}`, teamName: `Team ${i}`, ownerName: `Manager ${i}`, lifecycleState: 'ACTIVE' }))
const survivorForm = {
  tribeCount: 2, tribeFormation: 'random', voteDay: 'Tuesday', voteTime: '20:00', selfVotesAllowed: false, tieRule: 'revote_then_season_points',
  idolCount: 7, hideIdolsFromCommissioner: false, exileEnabled: true, exileReturnTokens: 3, exileBossMode: 'median', exileBossFixedScore: null, exileBossTopN: 3,
  swapEnabled: true, swapWeek: 5, mergeTrigger: 'week', mergeWeek: 8, mergeActivePlayerCount: 7, finalistCount: 3, shareCardsEnabled: true, publicMomentPages: true, spectatorPageEnabled: false,
  coCommissionerMode: 'disabled', mergeNamingMode: 'commissioner', juryEnabled: true, tribeChatsEnabled: true, exileHarshTokenLoss: false, houseRules: '',
  winningTribeFaabPerPlayer: 0, topScorerReward: 'none', topScorerAmount: 0, topScorerPowerType: 'extra_vote', tribeTieBreakPosition: 'none',
  realGameEnabled: true, realGamePerWeek: 2, realGamePrizeType: 'faab', realGamePrizeAmount: 5, challengeFaabWeeklyCap: 40,
  payInTribeWeeksAfterMerge: false, thievesCannotStealFromEachOther: false, prizePhaseRules: defaultPrizePhaseRules(),
}
const guillyRules = {
  teamsPerChop: 1, eliminationEndWeek: 18, endgame: 'last_team_standing', tiebreakerOrder: ['bench_points', 'season_points', 'previous_period', 'draft_slot', 'commissioner', 'random'],
  statCorrectionHours: 48, dangerMarginPoints: 10, rosterReleaseTiming: 'next_waiver_run', aiRecapAuto: true, faabOnChop: 'keep', faabOnChopPercent: 100, bestBall: false,
  periodWeeks: 1, chopScoring: 'points', byeDay: false, chopListOrder: 'chop_top', freeAgencyFromWeek: null, tradesAllowed: false, tradesCloseAtTeamsLeft: null,
  redemption: { enabled: false, week: null, lookbackWeeks: 3 },
}
const READS: Array<[RegExp, unknown]> = [
  [/guillotine\/summary/, { rules: guillyRules, startWeek: 1, seasonWeeks: 18, endgameLocked: false, bestBallLocked: false, periodWeeksAvailable: false, canEditPaid: true, aiRecapAvailable: true, advanced: DEFAULT_ADVANCED, teamCount: 12, sport: 'NFL' }],
  [/roster-settings$/, { sport: 'NFL', slotDefs: [slot('QB'), slot('RB'), slot('BN', false)], config: { slots: { QB: 1, RB: 2, BN: 6 }, templateKey: 'std' }, templates: [{ key: 'std', label: 'Standard', slots: { QB: 1, RB: 2, BN: 6 } }], defaultTemplateKey: 'std', warnings: [], isCommissioner: true }],
  [/division-settings$/, { isCommissioner: true, isSurvivor: false, sport: 'NFL', teams, config: { count: 2, names: ['East', 'West'], teamAssignments: { t0: 0, t1: 1, t2: 0, t3: 1 }, aiNamingEnabled: false, lastUpdatedAt: null, lastUpdatedBy: null } }],
  [/-scoring$/, { isPremium: true, isCommissioner: true, presets: [], config: { rules: {}, presetKey: 'custom' } }],
  [/draft\/settings$/, { isCommissioner: true, config: { draft_type: 'snake', rounds: 15, timer_seconds: 90 }, draftStatus: 'pre_draft', teams, timezone: 'America/New_York' }],
  [/\/bestball\b/, { league: { settings: { mode: 'standard' }, structureLock: null }, dailySchedule: null }],
  [/tournament-settings$/, { inTournament: true, tournamentId: 'T1', name: 'Fall Classic', hubHref: '/t', owner: true, rules: { name: 'Fall Classic', advancersPerLeague: 2, wildcardCount: 4, bubbleEnabled: true, bubbleSize: 3, conferences: [{ id: 'c1', name: 'East' }] } }],
  [/survivor\/settings-screen$/, { leagueName: 'Island League', form: survivorForm, context: { managers: 12, firstWeek: 1, lastWeek: 13 }, locks: { draftStarted: false }, chimmyBossAvailable: false, commissionerPlays: true, language: 'en' }],
]

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    const hit = (init?.method ?? 'GET') === 'GET' ? READS.find(([re]) => re.test(url)) : undefined
    return hit
      ? { ok: true, status: 200, json: async () => structuredClone(hit[1]) }
      : { ok: false, status: 400, json: async () => ({ error: 'The draft has started.' }) }
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const EDITORS: Array<[string, () => React.ReactElement, RegExp]> = [
  ['NFL scoring', () => <NflScoringSettingsPanel leagueId="L1" isCommissioner />, /save scoring/i],
  ['NBA scoring', () => <NbaScoringSettingsPanel leagueId="L1" isCommissioner />, /save scoring/i],
  ['college basketball scoring', () => <NcaabScoringSettingsPanel leagueId="L1" isCommissioner />, /save scoring/i],
  ['MLB scoring', () => <MlbScoringSettingsPanel leagueId="L1" isCommissioner />, /save scoring/i],
  ['NHL scoring', () => <NhlScoringSettingsPanel leagueId="L1" isCommissioner />, /save scoring/i],
  ['college football scoring', () => <NcaafScoringSettingsPanel leagueId="L1" isCommissioner />, /save scoring/i],
  ['soccer scoring', () => <SoccerScoringSettingsPanel leagueId="L1" isCommissioner />, /save scoring/i],
  ['roster', () => <RosterSettingsEditor leagueId="L1" sport="NFL" />, /^save$/i],
  ['divisions', () => <DivisionSettingsCommissionerPanel leagueId="L1" />, /save division/i],
  ['draft', () => <DraftSettingsCommissionerPanel leagueId="L1" />, /save draft settings/i],
  ['best ball', () => <BestBallSettingsCommissionerPanel leagueId="L1" sport="NFL" canEdit />, /save best ball/i],
  ['tournament', () => <TournamentRulesEditor leagueId="L1" />, /save tournament rules/i],
  ['Guilly', () => <GuillotineRulesPage leagueId="L1" />, /save guilly rules/i],
  ['Survivor', () => <SurvivorSettingsScreen leagueId="L1" embedded />, /save settings/i],
]

describe('every editor with its own Save button keeps it in the row that stays on screen', () => {
  it.each(EDITORS)('%s', async (_name, draw, label) => {
    const { container } = render(draw())
    const save = await screen.findByRole('button', { name: label })
    const row = save.closest('.lsh-footer')
    expect(row, 'Save is not in the sticking row').toBeTruthy()
    expect(boxesTrapping(row!, container)).toEqual([])
  })

  it('the row lets go when there is nothing to save, and sticks once there is', async () => {
    render(<RosterSettingsEditor leagueId="L1" sport="NFL" />)
    const save = await screen.findByRole('button', { name: /^save$/i })
    const row = save.closest<HTMLElement>('.lsh-footer')!
    expect(row.dataset.idle).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /increase rb/i }))
    expect(row.dataset.idle).toBeUndefined()
  })

  it('a refused save says why beside the button, not at the top of the editor', async () => {
    render(<RosterSettingsEditor leagueId="L1" sport="NFL" />)
    const save = await screen.findByRole('button', { name: /^save$/i })
    fireEvent.click(screen.getByRole('button', { name: /increase rb/i }))
    fireEvent.click(save)
    const message = await screen.findByText('The draft has started.', {}, { timeout: 8000 })
    expect(message.closest('.lsh-footer')).toBe(save.closest('.lsh-footer'))
  })

  it('Guilly says why a save was refused beside its button too', async () => {
    render(<GuillotineRulesPage leagueId="L1" />)
    const save = await screen.findByRole('button', { name: /save guilly rules/i })
    fireEvent.change(screen.getByTestId('guillotine-rules-danger-margin'), { target: { value: '12' } })
    fireEvent.click(save)
    const message = await screen.findByTestId('guillotine-rules-error', {}, { timeout: 8000 })
    expect(message.closest('.lsh-footer')).toBe(save.closest('.lsh-footer'))
  })

  it('on Survivor\'s own page Save stays in the page header, as before', async () => {
    render(<SurvivorSettingsScreen leagueId="L1" />)
    const save = await screen.findByTestId('survivor-settings-save')
    expect(save.closest('header')).toBeTruthy()
    expect(document.querySelector('.lsh-footer')).toBeNull()
    expect(screen.getAllByTestId('survivor-settings-save')).toHaveLength(1)
  })

  it('in its settings card Survivor has one Save, in the row', async () => {
    render(<SurvivorSettingsScreen leagueId="L1" embedded />)
    await waitFor(() => expect(screen.getAllByTestId('survivor-settings-save')).toHaveLength(1))
    expect(screen.getByTestId('survivor-settings-save').closest('header')).toBeNull()
  })
})

describe('nothing around an editor traps the row', () => {
  it('the row sticks to the bottom, over the editor, and only while it is active', () => {
    const home = css('components/league-settings/home/league-settings-home.css')
    const row = rule(home, '.af-core .lsh-footer')
    expect(lastValue(row, 'position')).toBe('sticky')
    expect(lastValue(row, 'bottom')).toBe('0')
    expect(lastValue(rule(home, ".af-core .lsh-footer[data-idle='true']"), 'position')).toBe('static')
    const { container } = render(<><SettingsSaveRow>a</SettingsSaveRow><SettingsSaveRow active={false}>b</SettingsSaveRow></>)
    expect([...container.children].map((el) => el.getAttribute('data-idle'))).toEqual([null, 'true'])
  })

  it('the settings tab\'s frame does not scroll or clip', () => {
    const { container } = render(<HubTabFrame>hub</HubTabFrame>)
    const frame = container.firstElementChild!
    expect(TRAP.test(frame.className)).toBe(false)
    expect(frame.className).not.toMatch(/\bh-full\b/)
    // The trap detector itself, on the class list this frame had when Save was lost.
    expect(TRAP.test('h-full overflow-y-auto px-3 py-4 sm:px-5')).toBe(true)
    expect(TRAP.test('min-w-0 overflow-x-clip')).toBe(false)
  })

  it('the editor card rounds its corners with `clip`, which does not trap', () => {
    const hub = css('components/league-settings/hub/league-settings-hub.css')
    expect(lastValue(rule(hub, '.af-lsh-editor'), 'overflow')).toBe('clip')
  })

  it('a Zombie league\'s tab switches to `clip` while an editor is open', () => {
    const zombie = css('components/league/native/zombie-workspace.css')
    expect(lastValue(rule(zombie, '.nl-workspace[data-format=zombie] .nl-tab-content:has(.af-lsh-core-host)'), 'overflow')).toBe('clip')
  })

  it('Fine-tune your league is not drawn in a scroll box of its own', () => {
    const shell = readFileSync(resolve(process.cwd(), 'app/league/[leagueId]/LeagueShell.tsx'), 'utf8')
    const at = shell.indexOf('<FineTuneLeague ')
    expect(at).toBeGreaterThan(0)
    const wrapper = shell.slice(shell.lastIndexOf('<div', at), at)
    expect(wrapper).toMatch(/className="/)
    expect(wrapper).not.toMatch(/overflow-/)
  })
})
