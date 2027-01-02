/**
 * "Unlock extra detail" works for a picture sent with no words.
 *
 * The button read the question and the picture from the message box, and both had already left it. With
 * no words that looked like an empty question, so a press did nothing: no answer, no charge, no message.
 *
 * These also pin what a press may cost. Every attempt at one unlock carries the same request id, and the
 * server charges a request id once (`lib/chimmy/requestReceipts.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react'

const lang = vi.hoisted(() => ({ current: 'en' as 'en' | 'es' }))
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

/* A question goes through several steps before its answer shows; one second is not enough on a busy machine. */
configure({ asyncUtilTimeout: 15_000 })

const SAVED = '/api/chat/chimmy?attachment=chimmy-screenshots%2Fu1%2Fa.png'
const preview = (quote: string) => new Response(JSON.stringify({
  code: 'token_confirmation_required',
  analysisPreview: {
    version: 1, summary: 'The free part.', sections: [{ title: 'Reasoning', description: 'Available evidence' }],
    access: 'tokens', tokenCost: 3, currentBalance: 10, canUnlock: true, quote, expiresAt: '2099-01-01T00:00:00Z',
  },
}), { status: 409 })
const fullAnswer = () => new Response(JSON.stringify({ response: 'The full answer.', meta: { screenshotAttachment: { url: SAVED, name: 'offer.png' } } }))

/** What the server does with each question in turn. An Error is a connection that dropped. */
let replies: Array<Response | Error> = []
/** What each question carried, copied as it left: one form is reused and changed between requests. */
let asked: Array<Record<string, FormDataEntryValue>> = []

beforeEach(() => {
  sessionStorage.clear()
  replies = []
  asked = []
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: RequestInit) => {
    if (String(url) === '/api/chat/chimmy') {
      asked.push(Object.fromEntries((init!.body as FormData).entries()))
      const reply = replies.shift() ?? new Response('{}', { status: 500 })
      if (reply instanceof Error) throw reply
      return reply
    }
    if (String(url).startsWith('/api/chat/chimmy?requestId=')) return new Response('{}', { status: 404 })
    return new Response('{}')
  }))
})
afterEach(() => {
  cleanup()
  lang.current = 'en'
  vi.unstubAllGlobals()
})

const form = () => document.querySelector('form.af-cm-composer') as HTMLFormElement
const inBox = (es = false) => screen.queryByAltText(es ? 'Vista previa de la captura adjunta' : 'Attached screenshot preview')
const unlockButton = () => screen.findByRole('button', { name: /Unlock extra detail/ })
const questions = () => document.querySelectorAll(".af-cm-turn[data-role='you']")
const open = () => render(
  <ChimmyPanel leagues={[]} scopeId={null} onScope={vi.fn()} tokenCost={10} publicMode={false} homeSignals={null} pageSurface={null} userId="u1" />,
)
async function offer(words = '') {
  open()
  fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
    target: { files: [new File(['x'], 'offer.png', { type: 'image/png' })] },
  })
  await waitFor(() => expect(inBox(lang.current === 'es')).toBeTruthy())
  if (words) fireEvent.change(form().querySelector('textarea')!, { target: { value: words } })
  fireEvent.submit(form())
}
/** The one thing an unlock must be: the same question and picture, at the price shown, agreed to. */
const expectUnlockOf = (first: typeof asked[number], sent: typeof asked[number], quote = 'quote-1') => {
  expect(sent).toMatchObject({ requestId: first.requestId, message: first.message, analysisUnlock: 'true', confirmTokenSpend: 'true', tokenQuote: quote })
  expect((sent.image as File).name).toBe('offer.png')
}

describe('unlocking the full answer about a picture', () => {
  it.each([['no words', ''], ['words', 'Should I take this?']])('sent with %s: one press opens it', async (_label, words) => {
    replies = [preview('quote-1'), fullAnswer()]
    await offer(words)
    fireEvent.click(await unlockButton())
    await screen.findByText('The full answer.')

    expect(asked).toHaveLength(2)
    expect(asked[0].message).toBe(words)
    expect(asked[0].confirmTokenSpend).toBeUndefined()
    expectUnlockOf(asked[0], asked[1])
    // The answer takes the offer's place, under the one question, which keeps its saved picture.
    expect(screen.queryByText('The free part.')).toBeNull()
    expect(questions()).toHaveLength(1)
    expect(questions()[0].querySelector('img')!.getAttribute('src')).toBe(SAVED)
    expect(inBox()).toBeNull()
  })

  it('works in Spanish', async () => {
    lang.current = 'es'
    replies = [preview('quote-1'), fullAnswer()]
    await offer()
    fireEvent.click(await screen.findByRole('button', { name: /Desbloquear más detalle/ }))
    await screen.findByText('The full answer.')
    expectUnlockOf(asked[0], asked[1])
  })

  it('a price that changed is shown again, and only the new price is ever agreed to', async () => {
    replies = [preview('quote-1'), preview('quote-2'), fullAnswer()]
    await offer()
    fireEvent.click(await unlockButton())
    await waitFor(() => expect(asked).toHaveLength(2))
    fireEvent.click(await unlockButton())
    await screen.findByText('The full answer.')
    expectUnlockOf(asked[0], asked[1], 'quote-1')
    expectUnlockOf(asked[0], asked[2], 'quote-2')
  })
})

describe('when the unlock does not get through', () => {
  it.each([['no words', ''], ['words', 'Should I take this?']])('the connection dropped, sent with %s: Try again repeats that same unlock', async (_label, words) => {
    replies = [preview('quote-1'), new Error('offline'), fullAnswer()]
    await offer(words)
    fireEvent.click(await unlockButton())
    const again = await screen.findByRole('button', { name: 'Try again' })
    // The picture is back in the box, as the line beside the button says, and the offer is still open.
    await waitFor(() => expect(inBox()).toBeTruthy())
    expect(screen.getByText('Your question is back in the box.')).toBeTruthy()
    expect(await unlockButton()).toBeTruthy()

    fireEvent.click(again)
    await screen.findByText('The full answer.')
    expect(asked).toHaveLength(3)
    expectUnlockOf(asked[0], asked[1])
    expectUnlockOf(asked[0], asked[2])
    expect(questions()).toHaveLength(1)
    expect(inBox()).toBeNull()
  })

  it('the server gave up on it: Try again asks afresh, and agrees to no price by itself', async () => {
    replies = [
      preview('quote-1'),
      new Response(JSON.stringify({ code: 'chimmy_unlock_failed', error: 'Unable to unlock this analysis.' }), { status: 503 }),
      preview('quote-2'),
    ]
    await offer()
    fireEvent.click(await unlockButton())
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(asked).toHaveLength(3))
    await unlockButton()
    expect(asked[2].requestId).not.toBe(asked[0].requestId)
    expect((asked[2].image as File).name).toBe('offer.png')
    expect(asked[2].confirmTokenSpend).toBeUndefined()
    expect(asked[2].analysisUnlock).toBeUndefined()
  })

  it('out of tokens: the picture goes back in the box, and nothing is sent again', async () => {
    replies = [preview('quote-1'), new Response(JSON.stringify({ code: 'insufficient_token_balance' }), { status: 402 })]
    await offer()
    fireEvent.click(await unlockButton())
    await waitFor(() => expect(document.querySelector('.af-cm-outofanswers')).toBeTruthy())
    await waitFor(() => expect(inBox()).toBeTruthy())
    expect(asked).toHaveLength(2)
  })
})

it('an empty box still sends nothing', async () => {
  open()
  await waitFor(() => expect(form()).toBeTruthy())
  fireEvent.submit(form())
  await new Promise((done) => setTimeout(done, 50))
  expect(asked).toEqual([])
})
