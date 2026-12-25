import { readFileSync } from 'node:fs'
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { englishLeft } from '@/__tests__/helpers/englishLeft'

/**
 * Chimmy's tab for somebody who reads AllFantasy in Spanish: the panel, everything it hangs under an
 * answer, and the questions it suggests. Chimmy's own written answer is the model's and is not checked.
 */

const h = vi.hoisted(() => ({ language: 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => ({
  ...(await original<object>()),
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => '/chimmy/chat',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/lib/tokens/client-confirm', () => ({ confirmTokenSpend: vi.fn(), previewTokenSpend: vi.fn() }))

import { ChimmyChatPageClient } from '@/app/chimmy/chat/ChimmyChatPageClient'
import ChimmyActionCard from '@/components/chimmy/ChimmyActionCard'
import { BracketEvidenceCard } from '@/components/chimmy/BracketEvidenceCard'
import { ChimmyAnalysisPreview } from '@/components/chimmy/ChimmyAnalysisPreview'
import ChimmyMusicCard from '@/components/chimmy/ChimmyMusicCard'
import { ChimmyPortfolioCard } from '@/components/chimmy/ChimmyPortfolioCard'
import { ChimmyEvidenceBlock, type ChimmyEvidence } from '@/components/core-app/comms/ChimmyEvidence'
import { ChimmyScenarioCard } from '@/components/core-app/comms/ChimmyScenario'
import { ChimmyTrades } from '@/components/core-app/comms/ChimmyTrades'
import type { ChimmyActionCard as Card } from '@/lib/chimmy-chat/actionCards'
import { classifyChimmyIntent } from '@/lib/chimmy-orchestration/intent-classifier'
import { isSpanishSportsQuestion } from '@/lib/chimmy-orchestration/intent-classifier-es'
import { chimmyActionQuestion, chimmyFollowUpText, chimmyNoteText, chimmyQuestionInEnglish } from '@/lib/chimmy/chimmyNoteText'
import { DEEP_ANALYSIS_SECTIONS, type DeepAnalysisPreview } from '@/lib/chimmy/deepAnalysisPreview'
import { describeOutOfAnswers } from '@/lib/chimmy/outOfAnswers'
import { describeAllowanceNote, describeAnswerAllowance, type ChimmyPlanAllowanceView } from '@/lib/chimmy/planAllowanceView'
import { portfolioRequest } from '@/lib/chimmy/portfolio/scope'
import type { PortfolioEvidence } from '@/lib/chimmy/portfolio/types'
import { looksLikeDescribedTrade } from '@/lib/chimmy/tradeScenarioGrounding'
import type { ReadyStartSitScenario, ReadyTradeScenario, ReadyWaiverScenario } from '@/lib/chimmy/tradeScenarioTypes'
import { chimmyFollowUpEs, chimmyNoteMessages } from '@/lib/core-app/messages/chimmyTab'

const LEAGUES = [
  { id: 'L1', name: 'Los Lobos', platform: 'sleeper', platformLeagueId: '99', isCommissioner: false, teamCount: 12 },
  { id: 'L2', name: 'Xolos', platform: 'espn', platformLeagueId: '7', isCommissioner: false, teamCount: 10 },
]
const NAMES = ['Los Lobos', 'Xolos', 'Kyren Williams', 'Tony Pollard', 'Puka Nacua', 'Bijan Robinson']

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response
let answers: Array<{ body: unknown; status?: number }> = []
let historyFails = false
beforeEach(() => {
  h.language = 'es'
  sessionStorage.clear()
  localStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
  answers = []
  historyFails = false
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/chat/chimmy?')) return historyFails ? json({}, 500) : json({ turns: [] })
    if (url === '/api/chat/chimmy' && init?.method === 'POST') {
      const next = answers.shift() ?? { body: {}, status: 500 }
      return json(next.body, next.status ?? 200)
    }
    return json({})
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const plan: ChimmyPlanAllowanceView = { included: true, planName: 'AF Pro', used: 63, limit: 100, resetsAt: '2026-12-26T00:00:00Z' }
const page = (leagueId: string | null = 'L1') =>
  render(<ChimmyChatPageClient userId="u1" leagues={LEAGUES} tokenCost={9} planAllowance={plan} leagueId={leagueId} />)

function ask(question: string) {
  const box = screen.getByLabelText('Mensaje') as HTMLTextAreaElement
  fireEvent.change(box, { target: { value: question } })
  fireEvent.submit(box.closest('form')!)
}

describe('the panel', () => {
  it('before anything is asked, with its options open', async () => {
    const { container } = page()
    await screen.findByText('Pregunta sobre tu liga')
    fireEvent.click(container.querySelector('.af-cm-chimmy-options summary')!)
    expect(englishLeft(container, NAMES)).toEqual([])
  })

  it('an answer with everything under it', async () => {
    const { container } = page()
    answers.push({ body: {
      response: 'Alinea a Kyren Williams esta semana.',
      contract: { confidence: {
        level: 'high', freshness: 'partial', leagueContext: 'partial',
        rationale: 'league context loaded; 3 data sources referenced; data freshness is limited.',
        basedOn: ['league_context', 'data_sources'], missing: ['latest injury report', 'league scoring settings'],
      } },
      meta: {
        leagueGrounding: { grounded: true, leagueId: 'L1', leagueName: 'Los Lobos', lastSyncedAt: '2026-01-01T00:00:00Z' },
        connectedFranchise: [{ leagueId: 'L1', leagueName: 'Los Lobos', rosterStatus: 'available', playerCount: 15 }, { leagueId: 'L2', leagueName: 'Xolos', rosterStatus: 'unavailable', playerCount: 0 }],
        toolsUsed: ['get_faab_bid_plan'], dataSources: ['get_my_roster', 'agent_prompt_x', 'league_settings'],
        staleness: { staleMinutes: 130 }, syncFreshness: { sportsDigest: { overallLastSyncedAt: '2026-12-25T00:00:00Z' } },
        verdict: { key: 'bid', source: 'faab_plan', detail: null }, recalledPastChats: true,
        faabPlan: {
          version: 1, leagueName: 'your league', outcome: 'bid', elimination: true, remaining: 150, seasonBudget: 200, lineupAssumed: true, valuesAsOf: '2026-09-28',
          bids: [{ name: 'Puka Nacua', position: 'WR', ceiling: 31, sharePct: 62, displacedName: 'Tony Pollard' }], moreCount: 2, nonUpgrades: 5, pricedCount: 41,
          waiverLink: { href: 'https://sleeper.com/leagues/99/players', label: 'Open waivers on Sleeper' },
        },
        advice: { key: 'k1', type: 'add', playerName: 'Puka Nacua' }, mode: 'deep_analysis', planAllowance: plan,
        followUps: ['What are my playoff odds?', 'Who is the best pickup for my weakest spot?'],
      },
    } })
    ask('¿A quién alineo?')
    const turn = (await screen.findByText('Alinea a Kyren Williams esta semana.')).closest('.af-cm-turn') as HTMLElement
    fireEvent.click(within(turn).getByRole('button', { name: /¿En qué se basa esto\?/ }))
    fireEvent.click(within(turn).getByRole('button', { name: 'Me sirvió' }))
    expect(turn.textContent).toContain('Ver agentes libres en Sleeper')
    expect(turn.textContent).toContain('Plan de ofertas de FAAB · tu liga')
    expect(within(turn).getByRole('link', { name: /Revisar la plantilla en Sleeper|Revisa/ }).getAttribute('href')).toBe('https://sleeper.com/leagues/99')
    expect(englishLeft(container, NAMES)).toEqual([])
    // A tapped suggestion fills the box in Spanish, and the server reads it as the English it came from.
    fireEvent.click(within(turn).getByRole('button', { name: '¿Qué probabilidades tengo de llegar a los playoffs?' }))
    const box = screen.getByLabelText('Mensaje') as HTMLTextAreaElement
    expect(box.value).toBe('¿Qué probabilidades tengo de llegar a los playoffs?')
    expect(chimmyQuestionInEnglish(box.value)).toBe('What are my playoff odds?')
  })

  it('an answer that could not read the league, with leagues to pick from', async () => {
    const { container } = page(null)
    answers.push({ status: 412, body: { details: { message: '¿Sobre cuál liga?', choices: [{ leagueId: 'L1', leagueName: 'Los Lobos' }] } } })
    ask('¿A quién alineo?')
    await screen.findByText('¿Sobre cuál liga?')
    expect(screen.getByRole('button', { name: /Los Lobos/, hidden: false })).toBeTruthy()
    expect(englishLeft(container, NAMES)).toEqual([])
  })

  it.each([
    [500, {}, true],
    [429, {}, true],
    [504, {}, true],
    [403, { code: 'AGE_REQUIRED' }, false],
    [400, { code: 'SOMETHING_ELSE' }, false],
  ])('a failure (%i %j) says so and offers a retry only when one can help', async (status, body, retry) => {
    const { container } = page()
    answers.push({ status, body })
    ask('¿A quién alineo?')
    await waitFor(() => expect(container.querySelector('.af-cm-error')).toBeTruthy())
    expect(Boolean(screen.queryByRole('button', { name: 'Reintentar' }))).toBe(retry)
    expect(englishLeft(container, NAMES)).toEqual([])
  })

  it('out of tokens, and a history that would not load', async () => {
    historyFails = true
    const { container } = page()
    await waitFor(() => expect(container.querySelector('.af-cm-retry')).toBeTruthy())
    expect(englishLeft(container, NAMES)).toEqual([])
    answers.push({ status: 402, body: { code: 'insufficient_token_balance' } })
    ask('¿A quién alineo?')
    await waitFor(() => expect(container.querySelector('.af-cm-outofanswers')).toBeTruthy())
    expect(englishLeft(container, NAMES)).toEqual([])
  })

  it('[control] the same screen in English is caught by the same check', async () => {
    h.language = 'en'
    const { container } = page()
    await screen.findByText('Ask about your league')
    expect(englishLeft(container, NAMES).length).toBeGreaterThan(5)
  })
})

describe('sentences built from numbers', () => {
  const text = (value: string) => {
    const div = document.createElement('div')
    div.textContent = value
    return englishLeft(div, ['AF Pro'])
  }
  const views: ChimmyPlanAllowanceView[] = [
    plan, { ...plan, included: false }, { ...plan, released: true }, { ...plan, used: 100 },
    { ...plan, kind: 'free', used: 1, limit: 2 }, { ...plan, kind: 'free', included: false, used: 2, limit: 2 }, { ...plan, kind: 'free', released: true },
  ]
  it('the allowance, the composer note and the out-of-answers card', () => {
    for (const v of views) {
      expect(text(describeAnswerAllowance(v, 'es'))).toEqual([])
      expect(text(describeAllowanceNote(v, 9, 'es'))).toEqual([])
      expect(text(describeAllowanceNote(v, null, 'es'))).toEqual([])
    }
    for (const p of [null, ...views]) for (const inIosApp of [true, false]) {
      const card = describeOutOfAnswers(p, { inIosApp, language: 'es' })
      expect([card.title, card.body, ...card.actions.map((a) => a.label)].flatMap(text)).toEqual([])
    }
  })
  it('every failure line has its Spanish', () => {
    for (const en of Object.values(chimmyNoteMessages.en)) expect(text(chimmyNoteText(en as string, 'es'))).toEqual([])
    expect(chimmyNoteText('Something the app never wrote', 'es')).toBe('Something the app never wrote')
  })
})

describe('the questions it suggests', () => {
  const NAMED = [
    'Should I trade Bijan Robinson, Tony Pollard for Puka Nacua? Explain a counter that protects my starting lineup.',
    'Should I trade Bijan Robinson for 2027 1st-round pick? Explain future pick value and positional depth.',
    'Find me a trade for RB in Los Lobos', 'Find me a trade in Los Lobos',
    'Who is the best pickup at QB in Los Lobos?', 'Who is the best pickup in Los Lobos?', 'Check my lineup in Los Lobos',
  ]
  const ALL = [...Object.keys(chimmyFollowUpEs), ...NAMED]
  const NAMED_ONLY_IN_SPANISH: Record<string, string> = {
    'Who should I prioritize for the rest of the season?': 'player_value',
    'Which games have weather risk this week?': 'weather',
    'Which of my starters has the highest ceiling this week?': 'start_sit',
  }

  it.each(ALL)('%s — shown in Spanish, and turned back into exactly this', (english) => {
    const es = chimmyFollowUpText(english, 'es')
    expect(es).not.toBe(english)
    expect(chimmyQuestionInEnglish(es)).toBe(english)
    expect(chimmyFollowUpText(english, 'en')).toBe(english)
  })

  it('no two suggestions share one Spanish sentence, and a person’s own words are never rewritten', () => {
    expect(new Set(Object.values(chimmyFollowUpEs)).size).toBe(Object.keys(chimmyFollowUpEs).length)
    for (const own of ['¿Acepto este intercambio?', '¿Debería dar a Bijan por Puka?', 'Compare my teams', '']) expect(chimmyQuestionInEnglish(own)).toBe(own)
  })

  it.each(ALL)('%s — asked in Spanish, it is understood as the same kind of question', (english) => {
    const intent = (message: string) => classifyChimmyIntent(message).intent
    // Only the Spanish router names an injury question; the English one files it under general.
    const same = (x: string) => (x === 'injury' ? 'general' : x)
    // Three the English router misses and the Spanish one files where they belong.
    expect(same(intent(chimmyFollowUpText(english, 'es')))).toBe(NAMED_ONLY_IN_SPANISH[english] ?? same(intent(english)))
  })

  it('the readers that only know English still get one: the team comparison and a described trade', () => {
    const compare = chimmyFollowUpText('Compare my teams for dynasty outlook', 'es')
    expect(portfolioRequest(compare)).toBeNull()
    expect(portfolioRequest(chimmyQuestionInEnglish(compare))).toMatchObject({ horizon: 'dynasty', across: true })
    const trade = chimmyFollowUpText(NAMED[0]!, 'es')
    expect(looksLikeDescribedTrade(chimmyQuestionInEnglish(trade))).toBe(looksLikeDescribedTrade(NAMED[0]!))
  })
})

describe('a question typed in Spanish is about sports', () => {
  it.each([
    '¿Quién está lesionado en mis equipos?', '¿A quién alineo esta semana?', 'Arma mi mejor alineación para esta semana', '¿Acepto este intercambio?', '¿Qué agente libre me conviene?', '¿Cómo va mi liga?', 'dame el marcador de los partidos',
  ])('%s', (q) => expect(isSpanishSportsQuestion(q)).toBe(true))
  it.each(['¿Me escribes un poema de amor?', 'What is the capital of France?', '¿Cuánto cuesta un vuelo a Madrid?', ''])('[control] not this: %s', (q) => expect(isSpanishSportsQuestion(q)).toBe(false))
})

describe('the league the server resolved', () => {
  it('is added to the question in the language it was asked in', () => {
    const es = chimmyFollowUpText('Find me a trade that fills my weakest spot', 'es')
    expect(chimmyActionQuestion(es, 'Find me a trade that fills my weakest spot in Los Lobos')).toBe(`${es} en Los Lobos`)
    expect(chimmyActionQuestion(es, 'Who is the best pickup in Los Lobos?')).toBe('¿Quién es el mejor agente libre en Los Lobos?')
    expect(chimmyActionQuestion('Find me a trade', 'Find me a trade in KBFL')).toBe('Find me a trade in KBFL')
    expect(chimmyActionQuestion('¿Y mi otra liga?', 'Find me a trade in KBFL')).toBe('Find me a trade in KBFL')
  })
})

describe('the cards under an answer', () => {
  const trade: ReadyTradeScenario = {
    status: 'ready', give: [{ playerId: 'p1', name: 'Bijan Robinson', position: 'RB' }], get: [{ playerId: 'pick:1', name: '2027 1.05', position: null }],
    partnerTeamName: 'Xolos', value: { given: 8450, received: null, delta: null, grade: null, coveragePct: 50, coverageStatus: 'partial' },
    lineup: { before: 118.4, after: 110.1, delta: -8.3, unit: 'league_points_week' }, lineupWeek: 3, lineupUnavailable: null, picks: 1,
    depthChanges: [{ position: 'RB', before: 4, after: 3 }], playoffOdds: { available: true, before: 42, after: 38, delta: -4, reason: '', iterations: 2000 } as never,
  }
  const ready: ReadyTradeScenario = { ...trade, value: { given: 8000, received: 9000, delta: 1000, grade: 'A', coveragePct: 100, coverageStatus: 'complete' }, playoffOdds: { available: false, reason: '' } }
  const waiver: ReadyWaiverScenario = {
    kind: 'waiver', status: 'ready', add: { playerId: 'a', name: 'Puka Nacua', position: 'WR', points: 14.2 }, drop: null, week: { season: 2026, week: 6 } as never,
    source: 'engine_top_claim', lineup: null, lineupUnavailable: null, engine: { compositeScore: 81.4, faabBid: 12 }, rosterRoomUnchecked: true, unfilledSlots: ['TE'], playoffOdds: { available: false, reason: '' },
  }
  const option = (playerId: string, name: string, inBestLineup: boolean) => ({ playerId, name, position: 'RB', points: 11.1, inBestLineup, lineupIfStarted: 101.2 })
  const startSit = (over: Partial<ReadyStartSitScenario>): ReadyStartSitScenario => ({
    kind: 'start_sit', status: 'ready', options: [option('a', 'Kyren Williams', true), option('b', 'Tony Pollard', false)] as never, unit: 'league_points_week' as never,
    week: { season: 2026, week: 6 } as never, contested: true, startPlayerId: 'a', delta: 3.2, unpricedExcluded: 2, unfilledSlots: ['TE', 'K'], playoffOdds: { available: false, reason: '' }, ...over,
  })
  it.each([
    ['a trade priced in part', trade], ['a trade priced in full', ready], ['a pickup', waiver], ['a start/sit', startSit({})],
    ['both start', startSit({ contested: false, startPlayerId: null, delta: null, options: [option('a', 'Kyren Williams', true), option('b', 'Tony Pollard', true)] as never })],
  ])('%s', (_name, scenario) => {
    const { container } = render(<ChimmyScenarioCard scenario={scenario} />)
    expect(englishLeft(container, NAMES)).toEqual([])
  })

  it('has a name for every lookup and source an answer can list, in both languages', async () => {
    const { chimmySourceMessages } = await import('@/lib/core-app/messages/chimmyEvidence')
    const { CHIMMY_TOOL_SPECS } = await import('@/lib/chimmy/tools/chimmyTools')
    const route = readFileSync('app/api/chat/chimmy/route.ts', 'utf8')
    const pushed = [...route.matchAll(/dataSources\.push\(([^)`]*)\)/g)].flatMap((m) => [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((q) => q[1]!))
    // Answers worked out without the model hand over a whole list instead of pushing one at a time.
    const listed = ['app/api/chat/chimmy/route.ts', 'lib/chimmy/decisionAnswerService.ts', 'lib/chimmy/portfolio/delivery.ts']
      .flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/\b(?:dataSources|sources): \[([\s\S]*?)\]\s*[,})\n]/g)])
      .flatMap((m) => [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((q) => q[1]!)).filter((slug) => slug !== 'trade')
    expect(listed).toEqual(expect.arrayContaining(['league_rosters', 'weekly_projections', 'game_schedule', 'portfolio_comparison']))
    const slugs = [...new Set([...CHIMMY_TOOL_SPECS.map((t) => t.function.name), ...pushed, ...listed])]
    expect(slugs.length).toBeGreaterThan(70)
    const { en, es } = chimmySourceMessages as unknown as Record<'en' | 'es', Record<string, string>>
    expect(slugs.filter((slug) => !en[slug] || !es[slug])).toEqual([])
  })

  it('every source and signal it can name', async () => {
    const { chimmySignalMessages, chimmySourceMessages } = await import('@/lib/core-app/messages/chimmyEvidence')
    const evidence: ChimmyEvidence = {
      confidencePct: 40, level: 'low', freshness: 'stale', leagueContext: 'missing', rationale: 'no league context; data is stale — treat advice with caution; model-reported confidence lowered score by 5',
      basedOn: Object.keys(chimmySignalMessages.en), missing: ['additional data sources'], dataSources: Object.keys(chimmySourceMessages.en), sourceLinks: [], syncedAt: null, staleMinutes: null,
    }
    const { container } = render(<ChimmyEvidenceBlock evidence={evidence} />)
    fireEvent.click(within(container).getByRole('button'))
    expect(englishLeft(container)).toEqual([])
  })

  it('the free summary, for an included answer and for tokens', () => {
    const preview: DeepAnalysisPreview = {
      version: 1, summary: 'Resumen.', sections: [...DEEP_ANALYSIS_SECTIONS], access: 'daily_answer', tokenCost: 3, currentBalance: 10, canUnlock: false, quote: 'q', expiresAt: '2026-10-25T23:00:00Z',
      dailyRemaining: 2, resetsAt: '2026-10-26T00:00:00Z', notice: 'This price needs a fresh confirmation. Review the unlock below.',
    }
    const { container, rerender } = render(<ChimmyAnalysisPreview preview={preview} onUnlock={vi.fn()} />)
    expect(englishLeft(container)).toEqual([])
    rerender(<ChimmyAnalysisPreview preview={{ ...preview, access: 'tokens', canUnlock: true }} onRefresh={vi.fn()} />)
    expect(englishLeft(container)).toEqual([])
    rerender(<ChimmyAnalysisPreview preview={{ ...preview, access: 'tokens' }} />)
    expect(englishLeft(container)).toEqual([])
  })

  it('a team comparison, and its buttons ask in Spanish through the panel', () => {
    const evidence: PortfolioEvidence = {
      version: 1, status: 'partial', intent: 'compare', horizon: 'season', scopeLabel: '2 own teams', compared: 1, total: 2, remaining: 3, generatedAt: '2026-11-04T12:00:00Z',
      teams: [{
        leagueId: 'a', leagueName: 'Los Lobos', sport: 'NFL', season: 2026, teamName: null, status: 'ready', stale: true, lastSyncedAt: null, rank: 2, outOf: 12, percentile: 91, weakestPosition: 'RB', gaps: [],
        metrics: ['Backup coverage', 'Starting-slot coverage', 'Championship chance', 'Lineup management'].map((label, i) => ({ key: i ? `m${i}` : 'depth', label, value: i ? null : 60, detail: '3/5' })),
        actions: [{ label: 'Find an upgrade', prompt: 'Find me a trade for RB in Los Lobos' }, { label: 'Check waivers', prompt: 'x' }, { label: 'Review lineup', prompt: 'x' }, { label: 'View roster', href: '/core' }],
      }] as never,
      state: { version: 1, horizon: 'season', orderedLeagueIds: ['a'], focusLeagueId: 'a' }, methodology: [], caveats: [], followUps: [],
    }
    const { container } = render(<ChimmyPortfolioCard evidence={evidence} onAsk={vi.fn()} />)
    expect(englishLeft(container, NAMES)).toEqual([])
  })

  it('a move waiting for a tap, of every kind', () => {
    const base = { actionId: 'a', token: 't', title: 'Título', league: { id: 'L1', name: 'Los Lobos', sport: 'NFL' }, week: 4, season: 2026, expiresAt: '2099-01-01T00:00:00.000Z', warnings: [] }
    const p = (name: string) => ({ name, position: 'RB', team: 'LAR' })
    const cards = [
      { ...base, kind: 'lineup', lineup: { moveIn: [{ ...p('Kyren Williams'), slot: 'RB2' }], moveOut: [p('Tony Pollard')] } },
      { ...base, kind: 'trade', trade: { partnerTeamName: 'Xolos', youGive: [p('Tony Pollard')], youGet: [p('Kyren Williams')], reviewNote: null } },
      { ...base, kind: 'queue', queue: { add: [p('Kyren Williams')], remove: [p('Tony Pollard')], addAt: 'top', resultingTop: ['Kyren Williams'] } },
      { ...base, kind: 'settings', settings: { changes: [], midSeason: true } },
      { ...base, kind: 'automation', automation: { changes: [] }, expiresAt: '2020-01-01T00:00:00.000Z' },
    ] as unknown as Card[]
    for (const card of cards) {
      const { container, unmount } = render(<ChimmyActionCard card={card} confirm={vi.fn()} onDismiss={vi.fn()} />)
      expect(englishLeft(container, NAMES)).toEqual([])
      if (card.kind === 'settings') {
        fireEvent.click(screen.getByTestId('chimmy-action-confirm'))
        expect(englishLeft(container, NAMES)).toEqual([])
      }
      unmount()
    }
  })

  it('music, and where a bracket’s numbers came from', () => {
    for (const card of [{ kind: 'stop' }, { kind: 'search', term: 'x' }, { kind: 'station', stationId: 's', label: 'Lofi' }]) {
      const { container, unmount } = render(<ChimmyMusicCard card={card as never} />)
      expect(englishLeft(container)).toEqual([])
      unmount()
    }
    for (const format of ['world_cup', 'playoff', 'ncaa']) for (const scoreUpdatedAt of [null, '2026-06-11T00:00:00Z']) {
      const { container, unmount } = render(<BracketEvidenceCard evidence={{ href: '/b', entryName: 'Xolos', poolName: 'Los Lobos', entryUpdatedAt: '2026-06-11T00:00:00Z', readAt: '2026-06-11T00:00:00Z', format, scoreUpdatedAt } as never} />)
      expect(englishLeft(container, NAMES)).toEqual([])
      unmount()
    }
  })
})

describe('the league’s trades', () => {
  const GRADE = {
    graded: true, letter: 'D', partnerLetter: 'B', percentDiff: -25, label: '', sideAdvantage: 'opponent', action: 'counter', recommendation: '', giveValue: 2000, getValue: 1500, giveMarket: 2000, getMarket: 1500,
    basis: 'Dynasty', scoringApplied: true, needApplied: false, needGap: null, moves: [], lines: [],
  }
  it('offers, proposals, graded and ungraded results; the question asks for an answer in Spanish', async () => {
    const offer = { id: 't1', partnerName: 'Xolos', status: '', sent: [{ label: 'Tony Pollard' }], received: [], viewerIsProposer: true, decisionCoveragePct: 90, proposalGrade: 'B' }
    const proposal = { id: 'p1', title: 'Los Lobos ↔ Xolos', status: '', involvesYou: true, assets: ['Kyren Williams'], grade: 'A', explanation: '' }
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () =>
      url.includes('trades-panel') ? {
        activeTrades: [offer], historyTrades: [{ ...offer, id: 't2', leagueGrade: GRADE, leagueGradeSide: 'viewer', currentUnresolvedAssets: ['2027 1.05'] }, { ...offer, id: 't3' }],
        importedHistory: { available: true, rows: [
          { id: 'r1', sideAName: 'Los Lobos', sideBName: 'Xolos', sideAYou: true, sideBYou: false, sent: [], received: [{ label: 'Puka Nacua' }], timestamp: null, leagueGrade: GRADE },
          { id: 'r2', sideAName: 'Los Lobos', sideBName: 'Xolos', sideAYou: false, sideBYou: false, sent: [], received: [], timestamp: '2026-05-22T12:00:00Z', leagueGrade: null },
        ] },
      } : url.includes('view=') ? { proposals: [proposal, { ...proposal, id: 'p2', grade: null }], nextCursor: null } : { supported: false, sync: { incomplete: true } } })))
    const onAsk = vi.fn()
    const { container } = render(<ChimmyTrades leagueId="L1" onAsk={onAsk} />)
    fireEvent.click(within(container).getByRole('button'))
    await screen.findByText(/Calificación de la liga: Tú D · Xolos B/)
    expect(englishLeft(container, NAMES)).toEqual([])
    const buttons = screen.getAllByRole('button', { name: 'Preguntar a Chimmy' })
    for (const b of buttons) fireEvent.click(b)
    expect(onAsk).toHaveBeenCalledTimes(buttons.length)
    for (const [question] of onAsk.mock.calls) expect(question).toMatch(/ Responde en español\.$/)
  })
})
