import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ language: 'en', status: 'authenticated', share: null as null | { status: number; body: unknown }, rewards: [] as boolean[], sent: [] as Array<{ url: string; body: Record<string, unknown> }> }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: h.language }) }))
vi.mock('next-auth/react', () => {
  const session = { user: { name: 'Zz Display', email: 'zz@example.com' } }
  return { useSession: () => ({ data: session, status: h.status }) }
})
vi.mock('@/components/landing/LandingToolVisitTracker', () => ({ LandingToolVisitTracker: () => null }))
vi.mock('@/components/engagement/EngagementEventTracker', () => ({ default: () => null }))

import CareerSharePage from '@/app/career-share/page'
import { ManagerCareerCard } from '@/components/career/ManagerCareerCard'
import { careerShareToolMessages } from '@/lib/core-app/messages/careerShareTool'
import { managerCareerCardMessages } from '@/lib/core-app/messages/managerCareerCard'
import { missingMessages } from '@/lib/i18n/messages'

const REPORT = {
  overallOutlook: 'Zz', topDynastyAssets: [{ name: 'Zz', reason: 'Zz', dynastyTier: 'elite' }], biggestRisks: [], projected3YearRank: 'Top 3',
  confidenceScore: 80, contenderOrRebuilder: 'contender', keyRecommendations: ['Zz'], windowStatus: 'READY_TO_COMPETE', shareText: 'Zz',
}
const CAPTION = { ok: true, caption: 'Zz caption', alt_captions: ['Zz other'], hashtags: ['zz'], platform: 'x', style: 'balanced', share_text: 'Zz', rate_limit: { remaining: 4, retryAfterSec: 0 } }
const ANSWERS: Record<string, unknown> = {
  '/api/user/rank': { imported: true, legacyUsername: 'zz_linked', rank: { careerTier: 3, careerTierName: 'Zz Tier', careerLevel: 8, careerXp: '15200', aiReportGrade: 'A', aiScore: 1, aiInsight: '' } },
  '/api/league/list': { leagues: [{ id: 'l1', name: 'Zz Liga', platform: 'sleeper', sport: 'NFL', scoring: 'half_ppr', leagueSize: 12, isDynasty: true }] },
  '/api/legacy/ai-report': { success: true, report: REPORT },
}

beforeEach(() => {
  Object.assign(h, { language: 'en', status: 'authenticated', share: { status: 200, body: CAPTION }, rewards: [true], sent: [] })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.body) h.sent.push({ url, body: JSON.parse(init.body) })
    if (url === '/api/legacy/share') return Response.json(h.share!.body, { status: h.share!.status })
    if (url === '/api/legacy/share-reward')
      return Response.json(init?.method === 'POST' ? { success: h.rewards.shift() ?? false } : { totalEarned: 3, unredeemedTokens: 2, canShareToday: false })
    return Response.json(ANSWERS[url])
  }))
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => undefined) } })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** Every phrase on the page: text, placeholders. Emoji and arrows are not words. */
const phrases = (root: ParentNode) =>
  [...root.querySelectorAll('*')].flatMap((el) => [
    ...[...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? ''),
    el.getAttribute('placeholder') ?? '',
    el.getAttribute('aria-label') ?? '',
  ]).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean)
const SAME = /^(Chimmy|Dynasty|Redraft|Keeper|Tokens|XP|Top 3|𝕏 X \/ Twitter|📸 Instagram|🎵 TikTok|🧵 Threads|sleeper|NFL)$/
const said = (list: string[]) => new Set(list.filter((p) => /[A-Za-z]{2}/.test(p.replace(/Zz \w+|Zz|zz_linked|#zz/g, '')) && !SAME.test(p)))

/** Opens the page, loads the report, writes a caption, and reads every tab. */
async function readEverything(language: string) {
  h.language = language
  const m = { ...careerShareToolMessages.en, ...(careerShareToolMessages as Record<string, object>)[language] } as typeof careerShareToolMessages.en
  const { container } = render(<CareerSharePage />)
  await screen.findByDisplayValue('zz_linked')
  const seen = new Set<string>()
  const read = () => said(phrases(container)).forEach((p) => seen.add(p))
  read()
  fireEvent.click(screen.getByText(m.loadReport))
  await screen.findByText(m.confidence(80))
  read()
  for (const tab of [m.tab_trade, m.tab_rankings, m.tab_exposure, m.tab_waiver, m.tab_legacy]) {
    fireEvent.click(screen.getAllByText(tab)[0])
    read()
  }
  fireEvent.click(screen.getByText(m.generate))
  await screen.findByDisplayValue('Zz caption')
  read()
  return seen
}

describe('the caption tool', () => {
  it('leaves nothing in English for a Spanish reader', async () => {
    const en = await readEverything('en')
    cleanup()
    const es = await readEverything('es')
    expect(en.size).toBeGreaterThan(70)
    expect(es.size).toBe(en.size)
    expect([...es].filter((p) => en.has(p))).toEqual([])
    expect([...es].filter((p) => /\b(the|your|you|and|with|for|caption|share|trade|player|league|waiver|week)\b/i.test(p))).toEqual([])
    expect([...es]).toEqual(expect.arrayContaining(['12 equipos · Medio PPR · Dynasty', 'LISTO PARA COMPETIR', 'élite', 'Nivel 8', '2,200 caracteres']))
  })

  it('writes for the linked Sleeper account, in the reader\'s language', async () => {
    await readEverything('es')
    expect(h.sent.find((s) => s.url === '/api/legacy/share')!.body).toMatchObject({ sleeper_username: 'zz_linked', language: 'es' })
    expect(h.sent.find((s) => s.url === '/api/legacy/ai-report')!.body).toMatchObject({ leagueId: 'l1', language: 'es' })
  })

  it('keeps the values a caption is written from in English', async () => {
    h.language = 'es'
    render(<CareerSharePage />)
    await screen.findByDisplayValue('zz_linked')
    fireEvent.click(screen.getByText('Jugador'))
    fireEvent.click(screen.getByText('Vender caro'))
    fireEvent.change(screen.getByPlaceholderText('Nombre del jugador'), { target: { value: 'Zz Uno' } })
    fireEvent.click(screen.getByText('✨ Crear texto'))
    await waitFor(() => expect(h.sent.find((s) => s.url === '/api/legacy/share')?.body).toMatchObject({ exposure_data: { signal: 'Sell High', player_name: 'Zz Uno' } }))
  })

  it('leaves a name alone once the reader has typed it, even cleared', async () => {
    render(<CareerSharePage />)
    const field = (await screen.findByDisplayValue('zz_linked')) as HTMLInputElement
    fireEvent.change(field, { target: { value: '' } })
    await act(async () => undefined)
    expect(field.value).toBe('')
  })

  it.each([
    [403, 'You can only act on your own linked Sleeper account.', 'You can only act on your own linked Sleeper account.', 'Solo puedes usar la cuenta de Sleeper vinculada a tu usuario.'],
    [500, 'XAI_API_KEY/GROK_API_KEY not configured. Set one in Secrets to enable Grok-powered captions.', careerShareToolMessages.en.captionFailed, careerShareToolMessages.es!.captionFailed as string],
  ])('says why it failed when the reader can act on it, and nothing technical (%i)', async (status, error, english, spanish) => {
    for (const [language, shown] of [['en', english], ['es', spanish]]) {
      h.language = language
      h.share = { status, body: { success: false, error } }
      const { container } = render(<CareerSharePage />)
      await screen.findByDisplayValue('zz_linked')
      fireEvent.click(screen.getByText(language === 'en' ? '✨ Generate Caption' : '✨ Crear texto'))
      await waitFor(() => expect(container.textContent).toContain(shown))
      expect(container.textContent).not.toContain('XAI_API_KEY')
      cleanup()
    }
  })

  it('says a token was earned only when one was', async () => {
    h.rewards = [true]
    await readEverything('es')
    fireEvent.click(screen.getByText('📋 Copiar texto'))
    await screen.findByText('✓ ¡Copiado! Ganaste un token 🎉')
    cleanup()
    h.rewards = [false]
    await readEverything('es')
    fireEvent.click(screen.getByText('📋 Copiar texto'))
    await screen.findByText('✓ ¡Copiado!')
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
    expect(screen.queryByText(/Ganaste un token/)).toBeNull()
  })

  it('asks a signed-out reader to sign in, in their language', () => {
    Object.assign(h, { status: 'unauthenticated', language: 'es' })
    render(<CareerSharePage />)
    expect(screen.getByText('Iniciar sesión').getAttribute('href')).toBe('/login?callbackUrl=%2Fcareer-share')
    expect(screen.getByRole('heading').textContent).toBe('Inicia sesión para crear publicaciones listas para compartir')
  })
})

describe('the original career image', () => {
  const card = {
    version: 1, fetchedAt: '', managerName: 'Zz Uno', avatar: null, leaguesIncluded: 1, perLeague: [], recordsHeld: ['a', 'b'],
    allTime: { wins: 90, losses: 61, ties: 1, pointsFor: 15234, titles: 3, seasons: 9 },
    trades: { graded: 12, grades: { A: 3, B: 4, C: 0, D: 0, F: 1 }, totalNet: 212.4, ties: 0, notYetGraded: 2 },
    drafts: { graded: 1, grades: { A: 1, B: 0, C: 0, D: 0, F: 0 }, totalValueOver: -14 },
  } as unknown as React.ComponentProps<typeof ManagerCareerCard>['card']
  const text = (language?: string, over = {}) => renderToStaticMarkup(<ManagerCareerCard card={{ ...card, ...over }} language={language} />).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')

  it('is the same card in both languages', () => {
    expect(text()).toBe(
      '|ZZ|MANAGER CAREER CARD|Zz Uno|1 league · 9 seasons synced|90-61-1|ALL-TIME RECORD|3|TITLES|15,234|POINTS FOR|2|RECORDS HELD|TRADE RÉSUMÉ · 12 graded · 2 too early|3×A  4×B  1×F|net +212 pts while assets held|DRAFT RÉSUMÉ · 1 graded|1×A|-14 value over round medians|Counted from synced league history, graded trades, and graded drafts|AllFantasy.ai · a Brown Pig LLC product|',
    )
    expect(text('es')).toBe(
      '|ZZ|TARJETA DE TRAYECTORIA|Zz Uno|1 liga · 9 temporadas sincronizadas|90-61-1|RÉCORD HISTÓRICO|3|TÍTULOS|15,234|PUNTOS A FAVOR|2|RÉCORDS VIGENTES|INTERCAMBIOS · 12 evaluados · 2 aún sin evaluar|3×A  4×B  1×F|saldo de +212 pts mientras tuvo lo que recibió|DRAFTS · 1 evaluado|1×A|-14 de valor sobre la mediana de cada ronda|Calculado con el historial sincronizado y los intercambios y drafts evaluados|AllFantasy.ai · un producto de Brown Pig LLC|',
    )
    expect(text('es', { managerName: 'Manager' })).toContain('|MÁ|TARJETA DE TRAYECTORIA|Mánager|')
  })

  it('has every sentence in Spanish', () => {
    expect(missingMessages(careerShareToolMessages, 'es')).toEqual([])
    expect(missingMessages(managerCareerCardMessages, 'es')).toEqual([])
  })
})
