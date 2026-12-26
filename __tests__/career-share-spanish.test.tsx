// @vitest-environment jsdom
/**
 * Career Share (the Career season recap) in the reader's language: the screen, the card it draws,
 * the sentences the server sends, and the caption.
 *
 * The screen had no Spanish at all, and its caption came back as "I just won my matchup vs my
 * opponent": it asked for a `season_recap`, a type the caption service did not have.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { careerShareMessages } from '@/lib/core-app/messages/careerShare'
import { seasonRecapCaptionMessages } from '@/lib/core-app/messages/seasonRecapCaption'
import { missingMessages } from '@/lib/i18n/messages'
import { CAREER_TOPICS } from '@/lib/core-app/help-topics/career'
import { getTemplateShareCopy } from '@/lib/social-sharing/GrokShareCopyService'
import { buildShareCopySystemPrompt } from '@/lib/social-sharing/SocialSharePromptBuilder'
import { ACHIEVEMENT_SHARE_TYPES } from '@/lib/social-sharing/types'
import { readSeasonRecap } from '@/lib/social-sharing/seasonRecap'
import type { CareerData } from '@/lib/core-app/career'

const lang = vi.hoisted(() => ({ language: 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: lang.language, t: (k: string) => k }),
  useLanguage: () => ({ language: lang.language, t: (k: string) => k }),
}))
vi.mock('@/components/core-app/TopicTip', () => ({ TopicTip: () => null }))
vi.mock('@/lib/fonts/prepareCanvasFonts', () => ({ prepareCanvasFonts: async () => undefined }))

import { CareerShare } from '@/components/core-app/screens/CareerShare'

const CAREER = {
  handle: 'gridiron_g', level: 14, levelName: 'All-Pro', xp: { total: 4200 },
  wins: 61, losses: 40, games: 101, championships: 2, seasonsPlayed: 6,
} as unknown as CareerData

const wrapped = (over: Record<string, unknown> = {}) => ({
  season: 2026,
  manager: {
    record: '9-5', rank: 2, moves: 31, trades: 3, draftPicks: 15,
    bestTrade: { partner: 'Marcus', differential: 412.4, season: 2026 },
    outlook: careerShareMessages.en.outlookContender,
  },
  commissioner: {
    teams: 12, trades: 21, rosterChanges: 240, draftPicks: 180,
    leader: { teamId: 'Dynasty Dan', record: '11-3', pointsFor: 1802.33 },
  },
  ...over,
})

const posts: Array<Record<string, unknown>> = []
let recap: unknown = wrapped()
let caption: { status: number; body: unknown } = { status: 200, body: { caption: 'Texto de Chimmy' } }

const drawn: string[] = []
const ctx = new Proxy({} as Record<string, unknown>, {
  get: (t, k) => {
    if (k === 'fillText') return (text: string) => void drawn.push(text)
    if (k === 'measureText') return (text: string) => ({ width: text.length * 20 })
    if (k === 'createLinearGradient') return () => ({ addColorStop: () => undefined })
    return k in t ? t[k as string] : () => undefined
  },
  set: (t, k, v) => ((t[k as string] = v), true),
})

beforeEach(() => {
  lang.language = 'es'
  recap = wrapped()
  caption = { status: 200, body: { caption: 'Texto de Chimmy' } }
  posts.length = 0
  drawn.length = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).startsWith('/api/league/wrapped')) return new Response(JSON.stringify(recap), { status: 200 })
    posts.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify(caption.body), { status: caption.status })
  }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb) { cb(new Blob(['x'])) })
  URL.createObjectURL = () => 'blob:x'
  URL.revokeObjectURL = () => undefined
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

async function open(props: Partial<React.ComponentProps<typeof CareerShare>> = {}) {
  const view = render(
    <CareerShare
      career={CAREER}
      leagues={[{ id: 'L1', name: 'Dynasty Bros', platform: 'sleeper', sport: 'NBA' }]}
      selectedLeagueId="L1"
      tokenCost={null}
      reward={{ tokensPerShare: 1, oncePerDay: true }}
      {...props}
    />,
  )
  if (props.leagues?.length !== 0) await waitFor(() => expect(view.container.querySelector('.af-cs-wrapped dl')).toBeTruthy())
  return view
}

/** Every English message with words in it, minus the ones Spanish keeps on purpose. */
const SAME = new Set(['xp', 'cardMono', 'pointsFor', 'withCost'])
const ENGLISH = /\b(the|your|you|with|season|caption|download|card|record|rank|trades?|drafted|roster|league|title|level|copy|write|writing|nothing|square|wide|manager edition|wrapped)\b/i

describe('the recap in Spanish', () => {
  it('has a Spanish line for every English one, and none is the English repeated', () => {
    for (const catalog of [careerShareMessages, seasonRecapCaptionMessages]) {
      expect(missingMessages(catalog as never, 'es')).toEqual([])
    }
    const same = Object.entries(careerShareMessages.en)
      .filter(([k, v]) => typeof v === 'string' && (careerShareMessages.es as Record<string, unknown>)[k] === v)
      .map(([k]) => k)
    expect(same.filter((k) => !SAME.has(k))).toEqual([])
  })

  it('shows my team, the commissioner edition and every control with no English left', async () => {
    const { container } = await open()
    expect(container.textContent).toContain('Resumen 2026')
    expect(container.textContent).toContain('Candidato: conserva tu techo semanal')
    expect(container.textContent).toContain('con Marcus · +412 de valor')
    const read = () => {
      const attrs = [...container.querySelectorAll('[placeholder],[aria-label],[title]')]
        .flatMap((el) => ['placeholder', 'aria-label', 'title'].map((a) => el.getAttribute(a) ?? ''))
      return [container.textContent ?? '', ...attrs].join('\n')
        .replace(/Dynasty Bros|Dynasty Dan|gridiron_g|All-Pro/g, '')
    }
    expect(read().match(ENGLISH)?.[0]).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: 'Comisionado' }))
    expect(container.textContent).toContain('Líder de la liga: Dynasty Dan · 11-3 · 1802.3 PF.')
    expect(read().match(ENGLISH)?.[0]).toBeUndefined()
  })

  it('a reader with no leagues and no history is told so in Spanish', async () => {
    const { container } = await open({
      leagues: [], selectedLeagueId: null,
      career: { ...CAREER, level: null, levelName: null, games: 0, xp: null, handle: null } as unknown as CareerData,
    })
    expect(container.textContent).toContain('No detectamos ligas')
    expect(container.textContent).toContain('SIN NIVEL')
    expect(container.textContent).toContain('Tu trayectoria')
    expect((container.textContent ?? '').match(ENGLISH)?.[0]).toBeUndefined()
  })

  it.each([
    ['manager', 'Edición de mánager', ['RÉCORD', 'INTERCAMBIOS', 'MOVIMIENTOS', 'ELEGIDOS']],
    ['commissioner', 'Edición de comisionado', ['EQUIPOS', 'INTERCAMBIOS', 'MOVIMIENTOS', 'ELEGIDOS']],
  ])('draws the downloaded %s card in Spanish, its last line whole', async (edition, name, labels) => {
    await open()
    if (edition === 'commissioner') fireEvent.click(screen.getByRole('button', { name: 'Comisionado' }))
    fireEvent.click(screen.getByRole('button', { name: 'Descargar PNG' }))
    await waitFor(() => expect(drawn).toContain('allfantasy.ai'))
    expect(drawn).toContain('RESUMEN DE LIGA DE ALLFANTASY')
    expect(drawn).toContain(`2026 · ${name}`)
    expect(drawn).toEqual(expect.arrayContaining(labels))
    const all = drawn.join(' ')
    expect(all).toContain(edition === 'manager' ? careerShareMessages.es!.outlookContender : 'Líder de la liga: Dynasty Dan · 11-3')
    expect(all.replace('Dynasty Bros', '').match(ENGLISH)?.[0]).toBeUndefined()
  })

  it('reads the same English as before for an English reader', async () => {
    lang.language = 'en'
    const { container } = await open()
    const text = container.textContent ?? ''
    for (const line of [
      '2026 recap', 'Next-season outlook: Contender: preserve weekly ceiling and use depth to target one difference-maker.',
      'Best measured trade: with Marcus · +412 value', "What's going on it", 'Write my caption',
      'Sharing earns 1 token, once per day.', 'Dynasty Bros · Wrapped', 'LVL 14', 'AllFantasy never posts for you.',
      "Character limits are the platform's own.",
    ]) expect(text).toContain(line)
  })
})

describe('the caption', () => {
  it('sends the season, the chosen style and the language', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Provocador' }))
    fireEvent.click(screen.getByRole('button', { name: 'Escribir mi texto' }))
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveProperty('value', 'Texto de Chimmy'))
    expect(posts[0]).toMatchObject({
      shareType: 'season_recap', leagueName: 'Dynasty Bros', sport: 'NBA', season: 2026, record: '9-5',
      leagueRank: 2, trades: 3, titles: 2, style: 'trash_talk', language: 'es',
    })
  })

  it('says what went wrong in Spanish, never the browser’s own English', async () => {
    const { container } = await open()
    caption = { status: 500, body: {} }
    fireEvent.click(screen.getByRole('button', { name: 'Escribir mi texto' }))
    await waitFor(() => expect(container.textContent).toContain('respondió con el error 500. No se gastó nada'))
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    fireEvent.click(screen.getByRole('button', { name: 'Escribir mi texto' }))
    await waitFor(() => expect(container.textContent).toContain('Algo salió mal al escribir el texto'))
    expect(container.textContent).not.toContain('Failed to fetch')
  })

  const body = { leagueName: 'Dynasty Bros', teamName: 'gridiron_g', season: 2026, record: '9-5', leagueRank: 2, trades: 1, titles: 2 }

  it('states the season and never a matchup nobody mentioned', () => {
    expect(getTemplateShareCopy('season_recap', readSeasonRecap(body)).caption).toBe(
      'My 2026 season in Dynasty Bros on AllFantasy: 9-5 record, #2 in the standings, 1 trade, 2 career titles.',
    )
    expect(getTemplateShareCopy('season_recap', readSeasonRecap({ ...body, language: 'es' })).caption).toBe(
      'Mi temporada 2026 en Dynasty Bros, en AllFantasy: récord de 9-5, puesto 2 en la clasificación, 1 intercambio, 2 títulos en mi trayectoria.',
    )
    expect(getTemplateShareCopy('season_recap', readSeasonRecap({ language: 'es' })).caption).toBe('Mi temporada en AllFantasy.')
  })

  it('leaves out anything malformed, and an unplayed 0-0', () => {
    const read = readSeasonRecap({ season: '2026', record: '0-0', leagueRank: -1, trades: 0, titles: 1.5, style: 'rude', leagueName: 'x'.repeat(500) })
    expect(read).toMatchObject({ season: undefined, record: undefined, leagueRank: undefined, trades: undefined, titles: undefined, style: undefined, language: 'en' })
    expect((read.leagueName as string).length).toBe(120)
    expect(readSeasonRecap({ record: '9-5 and I won the title' }).record).toBeUndefined()
  })

  it('asks Chimmy for the recap’s own facts, tone and language', () => {
    const es = buildShareCopySystemPrompt('season_recap', readSeasonRecap({ ...body, style: 'humble', language: 'es' }), 'NBA')
    expect(es).toContain('NBA fantasy season')
    expect(es).toContain('record=9-5')
    expect(es).toContain('modest and grateful')
    expect(es).toContain('Latin American Spanish')
    const en = buildShareCopySystemPrompt('season_recap', readSeasonRecap(body), 'NFL')
    expect(en).not.toContain('Spanish')
    expect(buildShareCopySystemPrompt('winning_matchup', {}, 'NFL')).not.toContain('recap')
  })

  it('stays out of the achievements gallery', () => {
    expect(ACHIEVEMENT_SHARE_TYPES as readonly string[]).not.toContain('season_recap')
  })
})

it('the help text names the labels the recap shows', () => {
  const es = careerShareMessages.es!
  expect(CAREER_TOPICS.wrappedRecap.es.body).toContain(`«${es.trades}» y «${es.drafted}»`)
})
