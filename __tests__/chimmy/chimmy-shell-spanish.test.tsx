import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

/**
 * The older Chimmy tab (league pages, the draft room, Legacy) for somebody who reads AllFantasy in
 * Spanish. Chimmy's own answer is the model's and is not checked; everything the app says around it is.
 */

const h = vi.hoisted(() => ({ language: 'es', send: vi.fn(), track: vi.fn(async () => {}), toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn(), message: vi.fn() } }))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => ({
  ...(await original<object>()),
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))
vi.mock('sonner', () => ({ toast: h.toast }))
vi.mock('@/lib/chimmy-chat/ChimmyChatService', () => ({ sendChimmyMessage: h.send }))
vi.mock('@/lib/tokens/client-confirm', () => ({ confirmTokenSpend: vi.fn(), previewTokenSpend: vi.fn() }))
vi.mock('@/lib/chimmy-voice', () => ({ getVoiceConfig: () => ({ enabled: false, autoPlay: false, volume: 0.8 }), playChimmyVoice: vi.fn(), saveVoiceConfig: (n: unknown) => n, stopCurrentVoice: vi.fn() }))
vi.mock('@/lib/chimmy-chat/analytics-events-client', () => ({ trackChimmyAIEvent: h.track, trackChimmyModeChangeEvent: vi.fn(async () => {}) }))
vi.mock('@/hooks/useChimmyAutoTradeEval', () => ({ useChimmyAutoTradeEval: () => ({ autoTradeEvalEnabled: true, toggleAutoTradeEval: vi.fn(), autoTradeEvalReady: true }) }))
vi.mock('@/hooks/useProviderStatus', () => ({ useProviderStatus: () => ({ status: { openai: true, deepseek: false, grok: true, openclaw: false, openclawGrowth: false }, loading: false }) }))
vi.mock('@/hooks/useMonetizationContext', () => ({
  useMonetizationContext: () => ({
    loading: false, error: null, refetch: vi.fn(), entitlement: { plans: [], status: 'none' }, tokenBalance: { balance: 1 },
    feature: { featureId: 'ai_chat', hasAccess: false, requiredPlan: 'AF Pro', upgradePath: '/pricing', message: 'AF Pro is required to access this feature.' },
    previewsByRuleCode: new Map([['ai_chimmy_chat_message', { preview: { tokenCost: 4, canSpend: false, currentBalance: 1, featureLabel: 'Chimmy' } }]]),
  }),
}))
vi.mock('@/lib/tokens/tokenPurchasable', () => ({ isTokenPurchasableRule: () => true }))
vi.mock('@/lib/monetization/useLockTrialOffer', () => ({ useLockTrialOffer: () => null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/league/L1', useSearchParams: () => new URLSearchParams() }))

import { englishLeft, hasEnglish } from '../helpers/englishLeft'
import ChimmyChatPanel from '@/components/chimmy/ChimmyChatPanel'
import { MockQueueCard } from '@/components/chimmy/MockQueueCard'
import { BracketChangeAlertToggle } from '@/components/chimmy/BracketChangeAlertToggle'
import ConversationHistorySidebar from '@/components/chimmy/ConversationHistorySidebar'
import SaveConversationDialog from '@/components/chimmy/SaveConversationDialog'
import { InContextMonetizationCard } from '@/components/monetization/InContextMonetizationCard'
import { chimmyFollowUpText } from '@/lib/chimmy/chimmyNoteText'
import { chimmyLabelText, chimmyMemoryText, chimmyShellText, liveMatchupText } from '@/lib/chimmy/chimmyShellText'
import { getChimmyIntentChips } from '@/lib/chimmy-chat/intent-chips'
import { buildOrchestrationMeta } from '@/lib/chimmy-orchestration/build-orchestration-meta'
import { classifyChimmyIntent } from '@/lib/chimmy-orchestration/intent-classifier'
import { isSpanishSportsQuestion } from '@/lib/chimmy-orchestration/intent-classifier-es'
import type { ChimmyOrchestrationIntent } from '@/lib/chimmy-orchestration/types'
import { chimmyShellReplyMessages } from '@/lib/core-app/messages/chimmyShell'
import { planLockText } from '@/lib/core-app/messages/planCard'

const ANSWER = 'Kyren Williams es la mejor opción de esta semana, con un piso más alto que Tony Pollard.'
const NAMES = ['Los Lobos', 'Kyren Williams', 'Tony Pollard', 'Puka Nacua', 'OpenAI', 'DeepSeek', 'Grok', 'OpenClaw Growth', 'OpenClaw', 'AF Pro', 'AF Supreme', 'NCAAF', 'NCAAB', 'America/New_York']
const MATCHUP = [
  'FANTASY MATCHUP SCOREBOARD — Los Lobos (NFL), season 2026, week 4.', 'Score data last updated 2026-10-04T18:05:00.000Z.',
  'This score has not refreshed in over 15 minutes. Treat it as stale, not a live update.', 'CURRENT SCORE ON FILE: your team 88.40, Tony Pollard 91.20. Behind by 2.80.',
  'Your starters with reported points: Kyren Williams 18.20; Puka Nacua 9.10.', 'Opponent starters with reported points: Tony Pollard 12.00.',
  '2 reported player lines could not be identified safely; they are omitted, not scored as zero.', 'Source: Sleeper live matchup and Sleeper per-player fantasy scores.',
  "These are points already reported under this league's scoring, not remaining-game projections. A score in progress can change through live plays and stat corrections.",
].join('\n')

const orchestration = (intent: ChimmyOrchestrationIntent, leagueId: string | null = 'L1') =>
  buildOrchestrationMeta({ classification: { ...classifyChimmyIntent('trade'), intent, label: TOPICS[intent] }, ctx: { leagueId, sport: 'NFL', week: 4 }, memorySummary: 'Remembered preferences — risk style: aggressive; team build: rebuilder; scoring preference: half_ppr.' })
const TOPICS = {
  trade: 'Trade analysis', waiver: 'Waiver / adds', start_sit: 'Start / sit decision', player_value: 'Player value / outlook', draft: 'Draft strategy', matchup: 'Matchup outlook',
  league_strength: 'League strength / standings', commissioner: 'Commissioner / league administration', bracket: 'Bracket / tournament', injury: 'Injury status', weather: 'Weather impact',
  manager_psychology: 'Manager behavior / psychology', story_recap: 'Story / recap / narrative', general: 'General fantasy help',
} as Record<ChimmyOrchestrationIntent, string>

beforeEach(() => {
  h.language = 'es'
  vi.clearAllMocks()
  sessionStorage.clear()
  localStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url)
    const body = u.includes('/api/league/list') ? { leagues: [{ id: 'L1', name: 'Los Lobos', sport: 'NFL' }] }
      : u.includes('live-matchup') ? { context: MATCHUP, readAt: '2026-10-04T18:21:00.000Z' }
      : u.includes('user-os') ? { available: true, active: 'win-now', revision: 1, pending: { strategy: 'rebuild', observations: 3, readyToConfirm: true }, evidence: { available: true, completedWeek: 3, canConfirm: true } }
      : u.includes('bracket-alerts') ? { enabled: true }
      : u.includes('/api/tts') ? { available: true }
      : { conversations: [{ id: 'c1', title: '', messageCount: 1, lastMessageAt: new Date(Date.now() - 3_600_000).toISOString() }], total: 40, offset: 0 }
    return { ok: true, status: 200, json: async () => body } as Response
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const open = () => render(<ChimmyChatPanel leagueId="L1" leagueName="Los Lobos" toolContext={{ toolName: 'Trade Analyzer', leagueName: 'Los Lobos', sport: 'NFL' }} startSitDecisionHref="/x" onClose={() => {}} onSaveConversation={() => {}} />)
async function ask() {
  fireEvent.change(screen.getByTestId('chimmy-message-input'), { target: { value: '¿A quién alineo?' } })
  fireEvent.click(screen.getByTestId('chimmy-send-button'))
  await waitFor(() => expect(h.send).toHaveBeenCalled())
}

describe('the older Chimmy tab in Spanish', () => {
  it('opens with nothing in English: greeting, pickers, voice, plan card, strategy, chips, box', async () => {
    const view = open()
    await screen.findByText(/Estrategia en la liga/)
    await screen.findByText(/Sugerencia: Reconstruir · 3\/3 semanas/)
    expect(view.container).toHaveTextContent('Soy Chimmy, tu asistente de fantasy')
    expect(view.container).toHaveTextContent('Necesitas AF Pro para usar esto.')
    fireEvent.click(screen.getByText('Ver el enfrentamiento en vivo'))
    await screen.findByText(/MARCADOR ACTUAL: tu equipo 88.40, Tony Pollard 91.20. Vas perdiendo por 2.80./)
    expect(englishLeft(view.container, NAMES)).toEqual([])
  })

  it('an answer with everything under it, and what copying it gives', async () => {
    h.send.mockResolvedValue({
      ok: true, response: ANSWER,
      meta: {
        confidencePct: 78, dataSources: ['sleeper', 'agent_prompt_trade'], sourceLinks: [],
        providerStatus: { openai: 'ok', grok: 'error' },
        syncFreshness: { referenceTimezone: 'America/New_York', sportsDigest: { overallLastSyncedAt: '2026-10-04T18:05:00.000Z', perSource: {} } },
        answerContract: { answerType: 'start_sit', confidence: { level: 'high', rationale: 'league context loaded; data is fresh', freshness: 'partial', leagueContext: 'partial', basedOn: ['league_context'], missing: ['latest injury report'] }, followUps: [{ label: 'Safer option', prompt: 'Show the safer option.' }] },
        responseStructure: { shortAnswer: ANSWER, whatItMeans: 'Alinéalo.', whatDataSays: 'Dieciocho puntos.', caveats: ['Revisa el clima.'], recommendedAction: 'Alinéalo.', sectionTitles: { shortAnswer: 'Direct', whatItMeans: 'Why', whatDataSays: 'Tool', caveats: 'Confidence', recommendedAction: 'Follow-up' } },
        orchestration: orchestration('matchup'),
      },
    })
    const view = open()
    await ask()
    await screen.findByText('Por qué')
    fireEvent.click(screen.getByTestId('chimmy-trust-panel-expand'))
    expect(screen.getByTestId('chimmy-trust-panel-rationale')).toHaveTextContent('se cargaron los datos de la liga; los datos están al día')
    expect(screen.getByTestId('chimmy-trust-panel-missing')).toHaveTextContent('el último reporte de lesiones')
    expect(englishLeft(view.container, NAMES)).toEqual([])

    const writeText = vi.fn()
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    fireEvent.click(screen.getByTestId('chimmy-copy-response-button'))
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Respuesta corta: Kyren Williams'))
    expect(hasEnglish(writeText.mock.calls[0]![0] as string, NAMES)).toBe(false)

    /* The chip fills the box with the question in Spanish; its test id keeps the English name. */
    fireEvent.click(screen.getByTestId('chimmy-follow-up-chip-safer-option'))
    expect(screen.getByTestId('chimmy-message-input')).toHaveValue('Muéstrame la opción más segura.')
  })

  it('a failure and a locked answer, and no English in the toasts', async () => {
    h.send.mockResolvedValueOnce({ ok: false, response: chimmyShellReplyMessages.en.genericError, error: chimmyShellReplyMessages.en.genericError, meta: { variant: 'error' } })
    const view = open()
    await ask()
    expect(await screen.findAllByText('Algo salió mal de nuestro lado. Inténtalo de nuevo en un momento.')).not.toHaveLength(0)
    expect(h.toast.error).toHaveBeenCalledWith('Algo salió mal de nuestro lado. Inténtalo de nuevo en un momento.')
    h.send.mockResolvedValueOnce({ ok: false, upgradeRequired: true, response: chimmyShellReplyMessages.en.premium, meta: {} })
    fireEvent.click(await screen.findByTestId('chimmy-retry-button'))
    expect(await screen.findByTestId('chimmy-upgrade-cta')).toHaveTextContent('Ver los planes')
    expect(englishLeft(view.container, NAMES)).toEqual([])
  })

  it("Chimmy's own words and yours are never touched, whatever they look like", async () => {
    h.send.mockResolvedValue({ ok: true, response: 'Retry the waiver claim today.' })
    const view = open()
    fireEvent.change(screen.getByTestId('chimmy-message-input'), { target: { value: 'View plans' } })
    fireEvent.click(screen.getByTestId('chimmy-send-button'))
    expect(await screen.findByText('Retry the waiver claim today.')).toBeInTheDocument()
    expect(view.container).toHaveTextContent('View plans')
  })

  it('a starter chip asks in Spanish and is still counted under one name', async () => {
    h.send.mockResolvedValue({ ok: true, response: ANSWER })
    open()
    await waitFor(() => screen.getByTestId('chimmy-quick-prompt-chip-trade-help'))
    fireEvent.click(screen.getByTestId('chimmy-quick-prompt-chip-trade-help'))
    await waitFor(() => expect(h.send).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/^Ayúdame a evaluar un intercambio en Los Lobos\./) })))
    expect(h.track).toHaveBeenCalledWith(expect.objectContaining({ event_name: 'chip_click', metadata: expect.objectContaining({ chipLabel: 'Trade Help' }) }))
  })

  it('keeps the league it was opened from, and drops it only when another sport is chosen', async () => {
    h.send.mockResolvedValue({ ok: true, response: ANSWER })
    open()
    await waitFor(() => expect(screen.getByTestId('chimmy-scope-league')).toHaveValue('L1'))
    await ask()
    expect(h.send).toHaveBeenCalledWith(expect.objectContaining({ context: expect.objectContaining({ leagueId: 'L1' }) }))
    fireEvent.change(screen.getByTestId('chimmy-scope-sport'), { target: { value: 'NBA' } })
    await waitFor(() => expect(screen.getByTestId('chimmy-scope-league')).toHaveValue('all'))
  })

  it('saved conversations: the list, the save box, and what goes wrong', async () => {
    const list = render(<ConversationHistorySidebar isOpen onClose={() => {}} />)
    await screen.findByText('Sin título')
    expect(list.container).toHaveTextContent('1 mensaje · hace 1 h')
    expect(englishLeft(list.container)).toEqual([])
    const save = render(<SaveConversationDialog isOpen messageCount={2} onClose={() => {}} />)
    expect(englishLeft(save.container)).toEqual([])
    expect(chimmyShellText('Failed to load conversation: Not Found', 'es')).toBe('No se pudo abrir la conversación')
  })

  it('the mock draft queue card, the bracket alert switch and the plan card', async () => {
    const proposal = { add: [{ name: 'Puka Nacua', position: 'WR' }], addAt: 'top', remove: [{ name: 'Tony Pollard', position: 'RB' }], resultingTop: ['Puka Nacua'] } as unknown as React.ComponentProps<typeof MockQueueCard>['proposal']
    for (const state of ['pending', 'applied', 'stale', 'dismissed'] as const) {
      const card = render(<MockQueueCard proposal={proposal} state={state} onResolve={() => {}} />)
      expect(englishLeft(card.container, NAMES)).toEqual([])
      card.unmount()
    }
    const alerts = render(<BracketChangeAlertToggle format="world_cup" entryId="e1" />)
    await screen.findByText('Avisos de Chimmy activados')
    expect(englishLeft(alerts.container)).toEqual([])
    const plan = render(<InContextMonetizationCard title="Chimmy" featureId="ai_chat" tokenRuleCodes={['ai_chimmy_chat_message']} />)
    expect(plan.container).toHaveTextContent('Cuesta 4 tokens')
    expect(englishLeft(plan.container, NAMES)).toEqual([])
    expect(planLockText('Subscription expired. Renew to restore premium access.', 'es')).toBe('Tu suscripción venció. Renuévala para recuperar el acceso.')
  })
})

describe('what the server writes for the tab', () => {
  it.each(Object.keys(TOPICS) as ChimmyOrchestrationIntent[])('%s: the topic, its tools and its next question are all known, and understood in Spanish', (intent) => {
    for (const leagueId of ['L1', null]) {
      const o = orchestration(intent, leagueId)
      const labels = [o.intentLabel, ...[o.primaryLaunch, ...o.secondaryLaunches].flatMap((l) => (l ? [l.label, l.description] : [])), ...o.followUps.map((f) => f.label)]
      expect(labels.filter((l) => chimmyLabelText(l, 'es') === l)).toEqual([])
      for (const f of o.followUps) expect(chimmyFollowUpText(f.prompt, 'es')).not.toBe(f.prompt)
    }
  })

  it('every starter question is the same kind of question in both languages, and counts as sports', () => {
    for (const leagueName of ['Los Lobos', null]) {
      const en = getChimmyIntentChips({ leagueName })
      const es = getChimmyIntentChips({ leagueName, language: 'es' })
      expect(es.map((c) => c.label)).toEqual(en.map((c) => c.label))
      for (const [i, chip] of es.entries()) {
        expect(hasEnglish(chip.prompt, NAMES), chip.prompt).toBe(false)
        expect(isSpanishSportsQuestion(chip.prompt) || /bracket/.test(chip.prompt), chip.prompt).toBe(true)
        const kind = (q: string) => { const x = classifyChimmyIntent(q).intent; return x === 'injury' ? 'general' : x }
        if (chip.id !== 'chip-todays-injuries') expect(kind(chip.prompt), chip.prompt).toBe(kind(en[i]!.prompt))
      }
    }
  })

  it('an incoming trade note, the live matchup and what Chimmy remembers', () => {
    const note = 'Incoming trade/counter offer in Los Lobos\nYour grade: B+\nVerdict: Fair.\n[Open Chimmy Trade Analyzer for a deeper response](/trade-evaluator?x=1)'
    expect(chimmyShellText(note, 'es')).toBe('Te llegó una oferta de intercambio en Los Lobos\nTu calificación: B+\nVeredicto: Fair.\n[Abrir el analizador de intercambios para ver más](/trade-evaluator?x=1)')
    expect(chimmyShellText(note, 'en')).toBe(note)
    expect(hasEnglish(liveMatchupText(MATCHUP, 'es'), NAMES)).toBe(false)
    expect(liveMatchupText('FINAL: your team 88.40, opponent -1.20. Ahead by 89.60.', 'es')).toBe('FINAL: tu equipo 88.40, tu rival -1.20. Vas ganando por 89.60.')
    expect(liveMatchupText('Elimination league: your score 88.40; cut line unavailable; rank 3 of 12.', 'es')).toBe('Liga de eliminación: tus puntos, 88.40; línea de corte, sin datos; puesto 3 de 12.')
    expect(chimmyMemoryText('Remembered preferences — risk style: aggressive; team build: rebuilder.', 'es')).toBe('Lo que recuerdo de ti: estilo de riesgo: agresivo; plan del equipo: reconstrucción.')
    expect(liveMatchupText('A line nobody has written yet.', 'es')).toBe('A line nobody has written yet.')
  })
})

describe('in English', () => {
  it('nothing moved', async () => {
    h.language = 'en'
    const view = open()
    await screen.findByText(/Suggested: Rebuild · 3\/3 consecutive weekly observations/)
    for (const text of ["I'm Chimmy — your calm, evidence-based fantasy assistant.", 'Deep Analysis', 'Auto trade eval', 'Unlock with AF Pro', 'Cost before run: 4 tokens', 'Context from Trade Analyzer', 'Start A vs B tool', 'Use rebuild strategy']) {
      expect(view.container).toHaveTextContent(text)
    }
    expect(screen.getByPlaceholderText('Ask about trades, waivers, drafts, or your league…')).toBeInTheDocument()
  })
})
