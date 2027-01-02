/**
 * Chimmy says so when it could not keep the picture you sent.
 *
 * In December 2026 the picture store turned uploads away. Chimmy answered as usual, the picture stayed
 * on screen until the chat was closed, and then it was gone. Nothing ever said it had not been saved.
 */
import { readFileSync } from 'node:fs'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react'

const lang = vi.hoisted(() => ({ current: 'en' as 'en' | 'es' }))
const store = vi.hoisted(() => ({ put: vi.fn(), configured: true }))
vi.mock('@/lib/chat-core/privateStorage', () => ({
  getPrivateChatFile: vi.fn(),
  putPrivateChatFile: store.put,
  privateChatStorageConfigured: () => store.configured,
}))
vi.mock('@/lib/tokens/client-confirm', () => ({ confirmTokenSpend: vi.fn(), previewTokenSpend: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/chimmy/chat',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => ({
  ...(await original<object>()),
  useOptionalLanguage: () => ({ language: lang.current }),
}))

import { ChimmyPanel } from '@/components/core-app/comms/ChimmyPanel'
import { screenshotDisplay, storeChimmyScreenshot } from '@/lib/chimmy-chat/privateScreenshot'

/* A question goes through several steps before its answer shows; one second is not enough on a busy machine. */
configure({ asyncUtilTimeout: 15_000 })

const SAVED = '/api/chat/chimmy?attachment=chimmy-screenshots%2Fu1%2Fa.png'
const NOT_SAVED = 'Chimmy couldn’t save this picture. It will be gone once you leave this chat.'
const WAS_NOT_SAVED = 'The picture you sent here couldn’t be saved.'
const kept = { screenshotAttachment: { url: SAVED, name: 'offer.png' } }
const PREVIEW = {
  version: 1, summary: 'Take the offer.', sections: [{ title: 'Reasoning', description: 'Available evidence' }],
  access: 'tokens', tokenCost: 3, currentBalance: 10, canUnlock: true, quote: 'signed-quote', expiresAt: '2099-01-01T00:00:00Z',
}

/** What the server says to each question in turn; the saved history is empty unless a test sets it. */
let answers: Response[] = []
let history: unknown[] = []
const answer = (meta: unknown, text = 'Take the offer.') => new Response(JSON.stringify({ response: text, meta }))

beforeEach(() => {
  sessionStorage.clear()
  answers = []
  history = []
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
    if (String(url) === '/api/chat/chimmy') return answers.shift() ?? new Response('{}', { status: 500 })
    if (String(url).startsWith('/api/chat/chimmy?leagueId=')) return new Response(JSON.stringify({ turns: history }))
    return new Response('{}')
  }))
})
afterEach(() => {
  cleanup()
  lang.current = 'en'
  store.configured = true
  store.put.mockReset()
  vi.unstubAllGlobals()
})

const open = () => render(
  <ChimmyPanel leagues={[]} scopeId={null} onScope={vi.fn()} tokenCost={10} publicMode={false} homeSignals={null} pageSurface={null} userId="u1" />,
)
const box = () => document.querySelector('form.af-cm-composer textarea') as HTMLTextAreaElement
async function sendPicture(words = '') {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File(['x'], 'offer.png', { type: 'image/png' })] } })
  await screen.findByAltText(lang.current === 'es' ? 'Vista previa de la captura adjunta' : 'Attached screenshot preview')
  if (words) fireEvent.change(box(), { target: { value: words } })
  fireEvent.submit(document.querySelector('form.af-cm-composer') as HTMLFormElement)
}
const notes = () => screen.queryAllByRole('note').map((n) => n.textContent)
const picture = (name = 'Screenshot: offer.png') => screen.queryByAltText(name)

describe('a picture Chimmy could not save', () => {
  it('is said under the picture, while it is still on screen', async () => {
    answers = [answer({ screenshotAttachment: null })]
    open()
    await sendPicture()
    await screen.findByText('Take the offer.')
    expect(notes()).toEqual([NOT_SAVED])
    expect(picture()).toBeTruthy()
  })

  it('is still said after you leave the chat and come back, when the picture itself is gone', async () => {
    answers = [answer({ screenshotAttachment: null })]
    const { unmount } = open()
    await sendPicture()
    await screen.findByText(NOT_SAVED)
    unmount()
    open()
    await screen.findByText(WAS_NOT_SAVED)
    expect(notes()).toEqual([WAS_NOT_SAVED])
    expect(picture()).toBeNull()
  })

  it('counts an answer that says nothing about the picture as not saved', async () => {
    answers = [answer({ free: true })]
    open()
    await sendPicture()
    await screen.findByText('Take the offer.')
    expect(notes()).toEqual([NOT_SAVED])
  })

  it('says it in Spanish, both times', async () => {
    lang.current = 'es'
    answers = [answer({ screenshotAttachment: null })]
    const { unmount } = open()
    await sendPicture()
    await screen.findByText('Chimmy no pudo guardar esta imagen. Ya no estará cuando salgas de este chat.')
    unmount()
    open()
    await screen.findByText('No se pudo guardar la imagen que enviaste aquí.')
  })

  it('is still said when the chat moves into the league the answer was about', async () => {
    const league = { id: 'l1', name: 'Sample League', platform: 'sleeper', platformLeagueId: null }
    function Page() {
      const [scope, setScope] = useState<string | null>(null)
      return <ChimmyPanel leagues={[league] as never} scopeId={scope} onScope={setScope} tokenCost={10} publicMode={false} homeSignals={null} pageSurface={null} userId="u1" />
    }
    answers = [answer({ screenshotAttachment: null, leagueGrounding: { grounded: true, leagueId: 'l1', leagueName: 'Sample League' } })]
    render(<Page />)
    await sendPicture('Should I take this?')
    await screen.findByText(WAS_NOT_SAVED)
    expect(notes()).toEqual([WAS_NOT_SAVED])
  })

  it('is said on a question reopened from your saved history', async () => {
    history = [
      { id: 'h1', role: 'you', text: 'Should I take this?', imageNotSaved: true },
      { id: 'h2', role: 'chimmy', text: 'Take the offer.' },
    ]
    open()
    await screen.findByText(WAS_NOT_SAVED)
  })
})

describe('no warning when there is nothing to warn about', () => {
  it('a saved picture: shown from its saved copy, and still there when you come back', async () => {
    answers = [answer(kept)]
    const { unmount } = open()
    await sendPicture()
    await screen.findByText('Take the offer.')
    expect(picture()!.getAttribute('src')).toBe(SAVED)
    unmount()
    open()
    await screen.findByText('Take the offer.')
    expect(picture()!.getAttribute('src')).toBe(SAVED)
    expect(notes()).toEqual([])
  })

  it('a question with no picture', async () => {
    answers = [answer({ screenshotAttachment: null })]
    open()
    fireEvent.change(box(), { target: { value: 'Who should I start?' } })
    fireEvent.submit(document.querySelector('form.af-cm-composer') as HTMLFormElement)
    await screen.findByText('Take the offer.')
    expect(notes()).toEqual([])
  })

  it('a question that failed: it is handed back to send again, so nothing was lost', async () => {
    answers = [new Response('{}', { status: 500 })]
    open()
    await sendPicture()
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter((c) => c[0] === '/api/chat/chimmy')).toHaveLength(1))
    await waitFor(() => expect(picture()).toBeNull())
    expect(notes()).toEqual([])
  })
})

describe('an answer you unlocked, where a preview sits between your question and the answer', () => {
  const ask = async (meta: unknown) => {
    answers = [new Response(JSON.stringify({ code: 'token_confirmation_required', analysisPreview: PREVIEW }), { status: 409 }), answer(meta, 'The full answer.')]
    const view = open()
    await sendPicture('Should I take this?')
    const unlock = await screen.findByRole('button', { name: /Unlock extra detail/ })
    expect(notes()).toEqual([])
    fireEvent.click(unlock)
    await screen.findByText('The full answer.')
    return view
  }

  it('keeps the saved picture when you come back', async () => {
    const { unmount } = await ask(kept)
    expect(picture()!.getAttribute('src')).toBe(SAVED)
    unmount()
    open()
    await screen.findByText('The full answer.')
    expect(picture()!.getAttribute('src')).toBe(SAVED)
    expect(notes()).toEqual([])
  })

  it('says so when it was not saved', async () => {
    await ask({ screenshotAttachment: null })
    expect(notes()).toEqual([NOT_SAVED])
  })
})

describe('what the saved question remembers', () => {
  const file = new File(['x'], 'offer.png', { type: 'image/png' })

  it('the address of a picture that was kept', async () => {
    store.put.mockImplementation(async (path: string) => path)
    const stored = await storeChimmyScreenshot('u1', file)
    expect(screenshotDisplay(true, stored)).toEqual({ display: { imagePreview: stored!.url, imageName: 'offer.png' } })
  })

  it.each([
    ['the store turned it away', () => store.put.mockRejectedValue(new Error('refused'))],
    ['the store is not set up', () => { store.configured = false }],
  ])('that there is none: %s', async (_label, arrange) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    arrange()
    expect(screenshotDisplay(true, await storeChimmyScreenshot('u1', file))).toEqual({ display: { imageNotSaved: true } })
  })

  it('nothing at all when no picture was sent', () => {
    expect(screenshotDisplay(false, null)).toBeUndefined()
  })

  it('every answer path writes it, and the saved history reads it back', () => {
    const route = readFileSync('app/api/chat/chimmy/route.ts', 'utf8')
    expect(route.match(/await storeChimmyScreenshot\(/g)).toHaveLength(4)
    expect(route.match(/meta: screenshotDisplay\(Boolean\(imageFile\), /g)).toHaveLength(4)
    expect(route).toContain('if (source.imageNotSaved === true) out.imageNotSaved = true')
  })
})

describe('the words on your own bubble', () => {
  const css = readFileSync('components/core-app/af-comms.css', 'utf8')
  /* The bubble is filled with the accent, so anything on it takes the bubble's own ink. */
  it.each(['.af-cm-image-open', '.af-cm-photo-missing'])('%s is never the accent on the accent', (part) => {
    const rules = [...css.matchAll(new RegExp(`^\\.af-cm \\.af-cm-turn\\[data-role='you'\\] \\${part} \\{([^}]*)\\}`, 'gm'))]
    expect(rules).toHaveLength(1)
    expect(rules[0][1]).toContain('color: var(--cm-on, var(--accent-ink));')
  })
})
