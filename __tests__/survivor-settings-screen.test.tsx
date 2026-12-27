/**
 * survivor-core §2 SurvivorSettings: one commissioner screen, one save, one audit entry. Locks at
 * draft start except the vote deadline, the Exile boss and the sharing switches; the preview
 * validates (swap before merge); existing leagues keep Chimmy's boss.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  buildSeasonPreview,
  changedSettingsKeys,
  lockedChanges,
  parseSettingsForm,
  validateSettingsForm,
  type SurvivorSettingsForm,
} from '@/lib/survivor/survivorSettingsScreen'
import { defaultPrizePhaseRules } from '@/lib/survivor/survivorChallengeBuilderModel'
import { settingsFormErrors } from '@/lib/survivor/survivorSettingsScreen'
import { settingsErrorMessages } from '@/lib/survivor/survivorSettingsScreenCopy'
import { messagesFor } from '@/lib/i18n/messages'

const m = vi.hoisted(() => ({
  session: { user: { id: 'commish' } } as { user?: { id?: string } } | null,
  access: { isLeagueMember: true, decisions: { canUpdateSettings: true } } as Record<string, unknown> | null,
  draftStarted: false,
  idolSave: vi.fn(),
  idolView: vi.fn(),
  upsertConfig: vi.fn(),
  tx: {
    league: { findUnique: vi.fn(), update: vi.fn() },
    survivorCommissionerAction: { create: vi.fn() },
  },
  db: {
    league: { findUnique: vi.fn() },
    survivorTribeMember: { count: vi.fn() },
    $transaction: vi.fn(),
  },
}))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => m.session) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: m.db }))
vi.mock('@/lib/survivor/survivorAccessControl', () => ({ resolveSurvivorAccessContext: vi.fn(async () => m.access) }))
vi.mock('@/lib/survivor/SurvivorLeagueConfig', () => ({ upsertSurvivorConfig: m.upsertConfig }))
vi.mock('@/lib/survivor/survivorIdolConfigService', () => ({
  isSurvivorDraftStarted: vi.fn(async () => m.draftStarted),
  getSurvivorIdolSetupView: m.idolView,
  saveSurvivorIdolConfig: m.idolSave,
}))
// Routes ask lib/league/commissionerAccess.ts (2026-11-16); this defers to the old check this test mocks.
vi.mock('@/lib/league/commissionerAccess', async () => (await import('./helpers/commissionerAccessMock')).accessFromLegacyMocks())

import { GET, POST } from '@/server/api-route-modules/league-survivor/settings-screen/route'
import { SurvivorSettingsScreen } from '@/components/survivor/SurvivorSettingsScreen'

const ctx = { managers: 12, firstWeek: 1, lastWeek: 13 }
function form(over: Partial<SurvivorSettingsForm> = {}): SurvivorSettingsForm {
  return {
    tribeCount: 2, tribeFormation: 'random', voteDay: 'Tuesday', voteTime: '20:00', selfVotesAllowed: false, tieRule: 'revote_then_season_points',
    idolCount: 7, hideIdolsFromCommissioner: false, exileEnabled: true, exileReturnTokens: 3, exileBossMode: 'median', exileBossFixedScore: null, exileBossTopN: 3,
    swapEnabled: true, swapWeek: 5, mergeTrigger: 'week', mergeWeek: 8, mergeActivePlayerCount: 7, finalistCount: 3, shareCardsEnabled: true, publicMomentPages: true, spectatorPageEnabled: false,
    coCommissionerMode: 'disabled', mergeNamingMode: 'commissioner', juryEnabled: true, tribeChatsEnabled: true, exileHarshTokenLoss: false, houseRules: '',
    winningTribeFaabPerPlayer: 0, topScorerReward: 'none', topScorerAmount: 0, topScorerPowerType: 'extra_vote', tribeTieBreakPosition: 'none',
    realGameEnabled: true, realGamePerWeek: 2, realGamePrizeType: 'faab', realGamePrizeAmount: 5, challengeFaabWeeklyCap: 40,
    payInTribeWeeksAfterMerge: false, thievesCannotStealFromEachOther: false, prizePhaseRules: defaultPrizePhaseRules(),
    ...over,
  }
}

const storedSettings = (over: Record<string, unknown> = {}) => ({
  defaultTeamCount: 12, minTeamCount: 12, maxTeamCount: 12, tribeCount: 2, tribeAssignmentMode: 'random', mergeTriggerType: 'week', mergeWeek: 8,
  exileIslandEnabled: true, exileReturnTokens: 3, exileBossMode: 'chimmy_roster', finalistCount: 3, ...over,
})

function req(body: unknown) {
  return new Request('http://test/api', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) as never
}
const params = { params: Promise.resolve({ leagueId: 'L1' }) }

beforeEach(() => {
  m.session = { user: { id: 'commish' } }
  m.access = { isLeagueMember: true, decisions: { canUpdateSettings: true } }
  m.draftStarted = false
  m.idolSave.mockReset().mockResolvedValue({ ok: true, config: {} })
  m.idolView.mockReset().mockResolvedValue({ config: { mode: 'random', count: 7, hideFromCommish: true, pickedTypeIds: [], pointSurgePct: 10, tributePct: 5 }, saved: true })
  m.upsertConfig.mockReset()
  m.tx.league.findUnique.mockReset().mockImplementation(async () => ({ settings: storedSettings() }))
  m.tx.league.update.mockReset()
  m.tx.survivorCommissionerAction.create.mockReset()
  m.db.league.findUnique.mockReset().mockImplementation(async () => ({ name: 'Blah Survivor', sport: 'NBA', settings: storedSettings(), survivorSwapWeek: 5, survivorFinal3: true }))
  m.db.survivorTribeMember.count.mockReset().mockResolvedValue(0)
  m.db.$transaction.mockReset().mockImplementation(async (fn: (tx: typeof m.tx) => unknown) => fn(m.tx))
})

describe('settings model', () => {
  it('counts changed keys', () => {
    expect(changedSettingsKeys(form(), form({ voteDay: 'Wednesday', idolCount: 8 }))).toEqual(['voteDay', 'idolCount'])
  })

  it('locks everything after the draft except the vote deadline, the boss and sharing', () => {
    const locks = { draftStarted: true, finalistLocked: true, tribesLocked: true }
    expect(lockedChanges(['voteDay', 'voteTime', 'exileBossMode', 'exileBossTopN', 'shareCardsEnabled', 'publicMomentPages', 'spectatorPageEnabled'], locks)).toEqual([])
    expect(lockedChanges(['tribeCount', 'idolCount', 'swapWeek', 'mergeWeek', 'exileReturnTokens'], locks)).toEqual(['tribeCount', 'idolCount', 'swapWeek', 'mergeWeek', 'exileReturnTokens'])
  })

  it('requires the swap before the merge and the merge before the finale', () => {
    expect(validateSettingsForm(form({ swapWeek: 8 }), ctx)).toContain('The swap must come before the merge.')
    expect(validateSettingsForm(form({ swapEnabled: false, swapWeek: 9 }), ctx)).toEqual([])
    expect(validateSettingsForm(form({ mergeWeek: 13 }), ctx)).toContain('The merge must come before the finale.')
  })

  it('previews a 13-week strip with the swap, merge and finale marked', () => {
    const preview = buildSeasonPreview(form(), ctx)
    expect(preview.weeks).toHaveLength(13)
    expect(preview.weeks.find(w => w.week === 5)?.kind).toBe('swap')
    expect(preview.weeks.find(w => w.week === 8)?.kind).toBe('merge')
    expect(preview.weeks.find(w => w.week === 13)?.kind).toBe('finale')
    expect(preview.summary).toContain('Swap in week 5, merge in week 8')
    expect(preview.summary).toContain('Exile Island on: 3 tokens to return, boss score is the league median')
    expect(preview.summary).toContain('2 tribes of 6, formed random')
  })

  it('rejects a partial form', () => {
    expect(parseSettingsForm({ ...form(), tribeCount: undefined })).toBeNull()
    expect(parseSettingsForm(form())).toEqual(form())
  })
})

describe('settings-screen API refusals follow League.language with a stable code', () => {
  const MSG = {
    en: {
      unauthorized: 'Unauthorized', commissionerOnly: 'Commissioner access required', leagueNotFound: 'League not found',
      unknownScene: 'Unknown island scene.', malformedForm: 'Send the whole settings form.',
      settingsLocked: 'These settings locked when the draft started. Only the settings marked "Editable all season" can change during the season.',
      chimmyBossUnavailable: "Chimmy's roster boss is only kept for leagues that already use it.",
      playingCommissionerManualTribes: 'A playing commissioner must use system-run tribe formation.',
      idolSaveFailed: 'Idol count out of range.',
    },
    es: {
      unauthorized: 'No has iniciado sesión.', commissionerOnly: 'Solo el comisionado puede hacer esto.', leagueNotFound: 'No se encontró la liga.',
      unknownScene: 'Escena de la isla desconocida.', malformedForm: 'Envía el formulario de ajustes completo.',
      settingsLocked: 'Estos ajustes se bloquearon al empezar el draft. Durante la temporada solo pueden cambiar los marcados como «Editable toda la temporada».',
      chimmyBossUnavailable: 'El jefe con la plantilla de Chimmy solo se mantiene en las ligas que ya lo usan.',
      playingCommissionerManualTribes: 'Un comisionado que juega debe usar la formación de tribus del sistema.',
      idolSaveFailed: 'No se pudo guardar la configuración de ídolos.',
    },
  } as const
  const league = (language: string, settings = storedSettings()) => m.db.league.findUnique.mockImplementation(async () => ({ name: 'S', sport: 'NFL', settings, survivorSwapWeek: 5, survivorFinal3: true, language }))
  const expectRefusal = async (res: Response, status: number, code: keyof typeof MSG.en, lang: 'en' | 'es') => {
    expect(res.status).toBe(status)
    expect(await res.json()).toMatchObject({ error: MSG[lang][code], code })
  }

  for (const lang of ['en', 'es'] as const) {
    it(`[${lang}] signed out (401), not commissioner (403), no league (404)`, async () => {
      league(lang)
      m.session = null
      await expectRefusal(await POST(req({ form: form() }), params), 401, 'unauthorized', lang)
      m.session = { user: { id: 'commish' } }
      m.access = { isLeagueMember: true, decisions: { canUpdateSettings: false } }
      await expectRefusal(await GET(req({}), params), 403, 'commissionerOnly', lang)
      await expectRefusal(await POST(req({ form: form() }), params), 403, 'commissionerOnly', lang)
      m.access = null
      await expectRefusal(await POST(req({ form: form() }), params), 404, 'leagueNotFound', lang)
    })

    it(`[${lang}] an unknown island scene and a malformed form (400)`, async () => {
      league(lang)
      await expectRefusal(await POST(req({ form: { ...form(), islandScene: 'moon' } }), params), 400, 'unknownScene', lang)
      await expectRefusal(await POST(req({ form: { ...form(), tribeCount: undefined } }), params), 400, 'malformedForm', lang)
      await expectRefusal(await POST(req({}), params), 400, 'malformedForm', lang)
    })

    it(`[${lang}] settings locked (409, keeps the locked keys)`, async () => {
      league(lang)
      m.draftStarted = true
      const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
      const res = await POST(req({ form: { ...before, idolCount: 8 } }), params)
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: MSG[lang].settingsLocked, code: 'settingsLocked', locked: ['idolCount'] })
    })

    it(`[${lang}] a playing commissioner choosing manual tribes (409) and Chimmy's boss for a new league (422)`, async () => {
      league(lang, storedSettings({ commissionerParticipationMode: 'participating_player', exileBossMode: 'median' }))
      const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
      await expectRefusal(await POST(req({ form: { ...before, tribeFormation: 'commissioner_manual' } }), params), 409, 'playingCommissionerManualTribes', lang)
      await expectRefusal(await POST(req({ form: { ...before, exileBossMode: 'chimmy_roster' } }), params), 422, 'chimmyBossUnavailable', lang)
      expect(m.tx.league.update).not.toHaveBeenCalled()
    })

    it(`[${lang}] a refused idol save inside the transaction`, async () => {
      league(lang)
      m.idolSave.mockResolvedValue({ ok: false, status: 400, error: 'Idol count out of range.' })
      const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
      await expectRefusal(await POST(req({ form: { ...before, idolCount: 8 } }), params), 400, 'idolSaveFailed', lang)
    })
  }

  it('a missing league id is refused in English (there is no league to ask) with its code', async () => {
    const res = await POST(req({ form: form() }), { params: Promise.resolve({ leagueId: '' }) })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Missing leagueId', code: 'missingLeague' })
  })
})

describe('settings-screen API', () => {
  it('is commissioner only', async () => {
    m.access = { isLeagueMember: true, decisions: { canUpdateSettings: false } }
    expect((await GET(req({}), params)).status).toBe(403)
    expect((await POST(req({ form: form() }), params)).status).toBe(403)
  })

  it('keeps an existing league on Chimmy’s boss and offers it', async () => {
    const data = await (await GET(req({}), params)).json()
    expect(data.form.exileBossMode).toBe('chimmy_roster')
    expect(data.chimmyBossAvailable).toBe(true)
  })

  it('saves several sections with ONE audit entry', async () => {
    const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
    const res = await POST(req({ form: { ...before, voteDay: 'Wednesday', selfVotesAllowed: true, idolCount: 8, finalistCount: 2, swapWeek: 4 } }), params)
    expect(res.status).toBe(200)
    expect(m.tx.survivorCommissionerAction.create).toHaveBeenCalledTimes(1)
    const audit = m.tx.survivorCommissionerAction.create.mock.calls[0][0].data
    expect(audit.actionType).toBe('survivor_settings_saved')
    expect(Object.keys(audit.newState).sort()).toEqual(['finalistCount', 'idolCount', 'selfVotesAllowed', 'swapWeek', 'voteDay'])
    const update = m.tx.league.update.mock.calls[0][0].data
    expect(update.settings).toMatchObject({ tribalCouncilDay: 'Wednesday', selfVotesAllowed: true, finalistCount: 2 })
    expect(update).toMatchObject({ survivorSwapWeek: 4, survivorFinal3: false })
    // The idol count goes through IdolSetup's own save, keeping its mode and hide flag.
    expect(m.idolSave).toHaveBeenCalledWith('L1', expect.objectContaining({ count: 8, mode: 'random', hideFromCommish: true }), m.tx)
  })

  it('refuses locked changes after the draft but allows the vote deadline and boss', async () => {
    m.draftStarted = true
    const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
    const locked = await POST(req({ form: { ...before, idolCount: 8 } }), params)
    expect(locked.status).toBe(409)
    expect((await locked.json()).locked).toEqual(['idolCount'])
    expect(m.tx.league.update).not.toHaveBeenCalled()
    const ok = await POST(req({ form: { ...before, voteTime: '21:00', exileBossMode: 'median' } }), params)
    expect(ok.status).toBe(200)
    expect(m.tx.league.update.mock.calls[0][0].data.settings).toMatchObject({ tribalCouncilTime: '21:00', exileBossMode: 'median' })
  })

  it('refuses a swap after the merge', async () => {
    const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
    const res = await POST(req({ form: { ...before, swapWeek: 9 } }), params)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('The swap must come before the merge.')
    expect(m.tx.survivorCommissionerAction.create).not.toHaveBeenCalled()
  })

  it('does not hand Chimmy’s boss to a league that never had it', async () => {
    m.db.league.findUnique.mockImplementation(async () => ({ name: 'New', settings: storedSettings({ exileBossMode: 'median' }), survivorSwapWeek: null, survivorFinal3: true }))
    const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
    const res = await POST(req({ form: { ...before, exileBossMode: 'chimmy_roster' } }), params)
    expect(res.status).toBe(422)
  })
})

describe('settings screen UI', () => {
  it('shows the unsaved count and blocks saving an invalid season', async () => {
    const state = { leagueName: 'Blah Survivor', form: form(), context: ctx, locks: { draftStarted: false, finalistLocked: false, tribesLocked: false }, chimmyBossAvailable: false, commissionerPlays: false }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(state), { status: 200 })))
    render(<SurvivorSettingsScreen leagueId="L1" backHref="/league/L1" />)
    await waitFor(() => expect(screen.getByTestId('survivor-settings-screen')).toBeTruthy())
    expect(screen.getByTestId('survivor-settings-unsaved').textContent).toBe('All saved')
    fireEvent.click(screen.getByRole('button', { name: 'Increase swap week' }))
    fireEvent.click(screen.getByRole('button', { name: 'Increase swap week' }))
    fireEvent.click(screen.getByRole('button', { name: 'Increase swap week' }))
    expect(screen.getByTestId('survivor-settings-unsaved').textContent).toBe('1 unsaved change')
    expect(screen.getByTestId('survivor-settings-errors').textContent).toContain('The swap must come before the merge.')
    expect((screen.getByTestId('survivor-settings-save') as HTMLButtonElement).disabled).toBe(true)
    vi.unstubAllGlobals()
  })
})

describe('weekly prizes, house rules and the newly exposed settings', () => {
  it('reads them from their real storage', async () => {
    m.db.league.findUnique.mockImplementation(async () => ({
      name: 'Blah Survivor', sport: 'NFL', survivorSwapWeek: 5, survivorFinal3: true, survivorExileHarshTokenLoss: true,
      settings: storedSettings({ coCommissionerMode: 'non_participating_host', juryEnabled: false, tribeChatsEnabled: false, mergeNamingMode: 'manager_vote', survivorHouseRules: 'No screenshots.', survivorWeeklyPrizes: { winningTribeFaabPerPlayer: 100, topScorerReward: 'faab', topScorerAmount: 50, tribeTieBreakPosition: 'QB' } }),
    }))
    const data = await (await GET(req({}), params)).json()
    expect(data.form).toMatchObject({
      coCommissionerMode: 'non_participating_host', juryEnabled: false, tribeChatsEnabled: false, mergeNamingMode: 'manager_vote', exileHarshTokenLoss: true,
      houseRules: 'No screenshots.', winningTribeFaabPerPlayer: 100, topScorerReward: 'faab', topScorerAmount: 50, tribeTieBreakPosition: 'QB',
    })
    expect(data.context.sport).toBe('NFL')
  })

  it('saves prizes, house rules, harsh mode and merge naming mid-season, but the tie-break locks with the draft', async () => {
    m.draftStarted = true
    m.db.league.findUnique.mockImplementation(async () => ({ name: 'S', sport: 'NFL', settings: storedSettings(), survivorSwapWeek: 5, survivorFinal3: true }))
    const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
    const res = await POST(req({ form: { ...before, winningTribeFaabPerPlayer: 100, topScorerReward: 'score_boost', topScorerAmount: 20, houseRules: '  Be kind.  ', exileHarshTokenLoss: true, mergeNamingMode: 'manager_vote' } }), params)
    expect(res.status).toBe(200)
    const update = m.tx.league.update.mock.calls[0][0].data
    expect(update.settings).toMatchObject({
      survivorHouseRules: 'Be kind.',
      mergeNamingMode: 'manager_vote',
      survivorWeeklyPrizes: { winningTribeFaabPerPlayer: 100, topScorerReward: 'score_boost', topScorerAmount: 20, topScorerPowerType: 'extra_vote', tribeTieBreakPosition: 'none' },
    })
    expect(update.survivorExileHarshTokenLoss).toBe(true)
    m.tx.league.update.mockClear()
    const locked = await POST(req({ form: { ...before, tribeTieBreakPosition: 'QB', juryEnabled: false } }), params)
    expect(locked.status).toBe(409)
    expect((await locked.json()).locked.sort()).toEqual(['juryEnabled', 'tribeTieBreakPosition'])
    expect(m.tx.league.update).not.toHaveBeenCalled()
  })

  it('writes co-commissioner mode, jury and tribe chats into the foundation settings before the draft', async () => {
    const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
    const res = await POST(req({ form: { ...before, coCommissionerMode: 'same_privacy_as_commissioner', juryEnabled: false, tribeChatsEnabled: false } }), params)
    expect(res.status).toBe(200)
    expect(m.tx.league.update.mock.calls[0][0].data.settings).toMatchObject({ coCommissionerMode: 'same_privacy_as_commissioner', juryEnabled: false, tribeChatsEnabled: false })
  })

  it('challenge settings: today’s behaviour by default, editable all season, written to their own keys', async () => {
    m.draftStarted = true
    m.db.league.findUnique.mockImplementation(async () => ({ name: 'S', sport: 'NFL', settings: storedSettings(), survivorSwapWeek: 5, survivorFinal3: true }))
    const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
    expect(before).toMatchObject({ realGameEnabled: true, realGamePerWeek: 2, realGamePrizeType: 'faab', realGamePrizeAmount: 5, challengeFaabWeeklyCap: 40 })
    const res = await POST(req({ form: { ...before, realGamePerWeek: 1, realGamePrizeType: 'score_bonus', realGamePrizeAmount: 10, challengeFaabWeeklyCap: 100 } }), params)
    expect(res.status).toBe(200)
    expect(m.tx.league.update.mock.calls[0][0].data.settings).toMatchObject({
      survivorRealGameChallenges: { enabled: true, perWeek: 1, prizeType: 'score_bonus', pointsAmount: 10 },
      survivorChallengeFaabWeeklyCap: 100,
    })
    m.tx.league.update.mockClear()
    const bad = await POST(req({ form: { ...before, challengeFaabWeeklyCap: 0 } }), params)
    expect(bad.status).toBe(422)
    expect((await bad.json()).error).toMatch(/challenge FAAB cap/)
    expect((await POST(req({ form: { ...before, realGamePrizeType: 'faab', realGamePrizeAmount: 99 } }), params)).status).toBe(422)
    expect(m.tx.league.update).not.toHaveBeenCalled()
  })

  it('reward rules: today’s behaviour by default, editable all season, written to their own keys; a tribe prize after the merge is refused', async () => {
    m.draftStarted = true
    m.db.league.findUnique.mockImplementation(async () => ({ name: 'S', sport: 'NFL', settings: storedSettings(), survivorSwapWeek: 5, survivorFinal3: true }))
    const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
    expect(before).toMatchObject({ payInTribeWeeksAfterMerge: false, thievesCannotStealFromEachOther: false, prizePhaseRules: defaultPrizePhaseRules() })
    const rules = { ...defaultPrizePhaseRules(), finale: ['score_bonus', 'faab_grant', 'immunity'] }
    const res = await POST(req({ form: { ...before, payInTribeWeeksAfterMerge: true, thievesCannotStealFromEachOther: true, prizePhaseRules: rules } }), params)
    expect(res.status).toBe(200)
    const settings = m.tx.league.update.mock.calls[0][0].data.settings
    expect(settings).toMatchObject({
      survivorThievesCannotStealFromEachOther: true,
      survivorPrizePhaseRules: { finale: ['score_bonus', 'faab_grant', 'immunity'] },
      survivorWeeklyPrizes: { payInTribeWeeksAfterMerge: true },
    })
    m.tx.league.update.mockClear()
    const bad = await POST(req({ form: { ...before, prizePhaseRules: { ...defaultPrizePhaseRules(), post_merge: ['faab_transfer'] } } }), params)
    expect(bad.status).toBe(422)
    expect((await bad.json()).error).toMatch(/pre-merge only/)
    expect(m.tx.league.update).not.toHaveBeenCalled()
  })

  it('validation errors follow League.language with a stable code (EN and ES)', async () => {
    m.db.league.findUnique.mockImplementation(async () => ({ name: 'S', sport: 'NFL', settings: storedSettings(), survivorSwapWeek: 5, survivorFinal3: true, language: 'en' }))
    const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
    const en = await POST(req({ form: { ...before, topScorerReward: 'faab', topScorerAmount: 0, challengeFaabWeeklyCap: 0 } }), params)
    expect(en.status).toBe(422)
    expect(await en.json()).toEqual({
      error: "The top scorer's FAAB must be a whole amount from $1 to $1000.", code: 'topFaab',
      errors: ["The top scorer's FAAB must be a whole amount from $1 to $1000.", 'The weekly challenge FAAB cap is $1 to $1000.'], codes: ['topFaab', 'faabCap'],
    })
    m.db.league.findUnique.mockImplementation(async () => ({ name: 'S', sport: 'NFL', settings: storedSettings(), survivorSwapWeek: 5, survivorFinal3: true, language: 'es' }))
    const state = await (await GET(req({}), params)).json()
    expect(state.language).toBe('es')
    const es = await POST(req({ form: { ...before, topScorerReward: 'faab', topScorerAmount: 0, challengeFaabWeeklyCap: 0 } }), params)
    expect(es.status).toBe(422)
    expect(await es.json()).toEqual({
      error: 'El FAAB del máximo anotador debe ser una cantidad entera de $1 a $1000.', code: 'topFaab',
      errors: ['El FAAB del máximo anotador debe ser una cantidad entera de $1 a $1000.', 'El tope semanal de FAAB de los retos es de $1 a $1000.'], codes: ['topFaab', 'faabCap'],
    })
    expect(m.tx.league.update).not.toHaveBeenCalled()
  })

  it('every validator code renders in Spanish (no English left in an ES league)', () => {
    const es = messagesFor(settingsErrorMessages, 'es')
    const bad = form({ tribeCount: 9, idolCount: 3, voteDay: 'Someday', voteTime: 'x', exileReturnTokens: 0, exileBossMode: 'topN', exileBossTopN: 99, swapWeek: 1, houseRules: 'x'.repeat(5000), winningTribeFaabPerPlayer: -1, tribeTieBreakPosition: 'ZZ', realGamePerWeek: 3 as never, prizePhaseRules: { post_merge: ['faab_transfer'] } as never })
    const errors = settingsFormErrors(bad, ctx, es)
    expect(errors.map(e => e.code)).toEqual(['tribeCount', 'idolCount', 'voteDay', 'voteTime', 'exileTokens', 'bossTopN', 'swapAfterFirst', 'houseRules', 'tribeFaab', 'tieBreak', 'realPerWeek', 'phaseRules'])
    expect(errors.find(e => e.code === 'tribeCount')!.message).toBe('Elige entre 2 y 5 tribus.')
    expect(errors.find(e => e.code === 'houseRules')!.message).toBe('Las reglas de la casa pueden tener como máximo 4000 caracteres.')
    expect(errors.map(e => e.message).join(' ')).not.toMatch(/Choose|Pick|must|between/)
    // English is unchanged for existing callers.
    expect(validateSettingsForm(bad, ctx)[0]).toBe('Choose between 2 and 5 tribes.')
  })

  it('the screen shows validation errors in the league’s language', async () => {
    const state = { leagueName: 'Liga', form: form(), context: ctx, locks: { draftStarted: false, finalistLocked: false, tribesLocked: false }, chimmyBossAvailable: false, commissionerPlays: false, language: 'es' }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(state), { status: 200 })))
    render(<SurvivorSettingsScreen leagueId="L1" backHref="/league/L1" />)
    await waitFor(() => expect(screen.getByTestId('survivor-settings-screen')).toBeTruthy())
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Increase swap week' }))
    expect(screen.getByTestId('survivor-settings-errors').textContent).toContain('El cambio de tribus debe ser antes de la fusión.')
    expect(screen.getByTestId('survivor-settings-errors').textContent).not.toContain('The swap must come before the merge.')
    vi.unstubAllGlobals()
  })

  it('rejects an invalid prize (422) and a junk co-commissioner mode (400)', async () => {
    const before = (await (await GET(req({}), params)).json()).form as SurvivorSettingsForm
    const bad = await POST(req({ form: { ...before, topScorerReward: 'faab', topScorerAmount: 0 } }), params)
    expect(bad.status).toBe(422)
    expect((await bad.json()).error).toMatch(/top scorer/)
    expect((await POST(req({ form: { ...before, coCommissionerMode: 'king' } }), params)).status).toBe(400)
    expect(m.tx.league.update).not.toHaveBeenCalled()
  })

  it('renders the prize and rules sections and counts a house-rules edit', async () => {
    const state = { leagueName: 'Blah Survivor', form: form(), context: { ...ctx, sport: 'NFL' }, locks: { draftStarted: true, finalistLocked: true, tribesLocked: true }, chimmyBossAvailable: false, commissionerPlays: false }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(state), { status: 200 })))
    render(<SurvivorSettingsScreen leagueId="L1" backHref="/league/L1" />)
    await waitFor(() => expect(screen.getByTestId('survivor-settings-prizes')).toBeTruthy())
    expect(screen.getByTestId('survivor-settings-rules')).toBeTruthy()
    // After the draft: prizes and house rules stay editable, the tie-break and co-commissioner lock.
    expect((screen.getByTestId('survivor-settings-house-rules') as HTMLTextAreaElement).disabled).toBe(false)
    expect((screen.getByTestId('survivor-settings-tribe-faab') as HTMLInputElement).disabled).toBe(false)
    expect((screen.getByTestId('survivor-settings-tiebreak') as HTMLSelectElement).disabled).toBe(true)
    expect([...screen.getByTestId('survivor-settings-tiebreak').querySelectorAll('option')].map(o => o.value)).toContain('QB')
    fireEvent.change(screen.getByTestId('survivor-settings-house-rules'), { target: { value: 'No screenshots.' } })
    expect(screen.getByTestId('survivor-settings-unsaved').textContent).toBe('1 unsaved change')
    vi.unstubAllGlobals()
  })
})
