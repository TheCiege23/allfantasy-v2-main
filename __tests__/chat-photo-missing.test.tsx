/**
 * A saved chat picture that will not open says so in words, on every screen that draws one.
 *
 * On 2026-12-31 the store turned away all four pictures in one Chimmy chat. The chat showed four
 * broken-image marks, each still offering "Enlarge screenshot".
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const lang = vi.hoisted(() => ({ current: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: lang.current }),
  useLanguage: () => ({ language: lang.current, t: (k: string) => k }),
}))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'me' } }, status: 'authenticated' }) }))

import { ChimmyScreenshot } from '@/components/core-app/comms/ChimmyScreenshot'
import { RichMessage } from '@/components/core-app/comms/RichMessage'
import { RichMessageRenderer } from '@/lib/rich-message/RichMessageRenderer'
import { PoolChat } from '@/components/bracket/PoolChat'
import { IdeaAttachments } from '@/components/community/IdeaBits'

const EN = 'This picture can’t be opened right now'
const ES = 'Esta imagen no se puede abrir en este momento'
const CHIMMY = '/api/chat/chimmy?attachment=chimmy-screenshots%2Fme%2Fa.png'
const LEAGUE = '/api/chat/upload?path=chat%2Fleague-1%2Fimage%2Fa.png'

afterEach(() => {
  cleanup()
  lang.current = 'en'
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a picture saved in a Chimmy chat', () => {
  it('is replaced by words, with nothing left to enlarge', () => {
    render(<ChimmyScreenshot src={CHIMMY} name="trade.png" />)
    expect(screen.queryByRole('note')).toBeNull()
    fireEvent.error(screen.getByAltText('Screenshot: trade.png'))
    expect(screen.getByRole('note').textContent).toBe(EN)
    expect(document.querySelector('img, button, dialog')).toBeNull()
  })

  it('tries again when the address changes, so one failure never hides the next picture', () => {
    const { rerender } = render(<ChimmyScreenshot src="data:image/png;base64,broken" name="trade.png" />)
    fireEvent.error(screen.getByAltText('Screenshot: trade.png'))
    rerender(<ChimmyScreenshot src={CHIMMY} name="trade.png" />)
    expect(screen.queryByRole('note')).toBeNull()
    expect(screen.getByAltText('Screenshot: trade.png').getAttribute('src')).toBe(CHIMMY)
  })

  it('says it in Spanish', () => {
    lang.current = 'es'
    render(<ChimmyScreenshot src={CHIMMY} name="trade.png" />)
    fireEvent.error(screen.getByAltText('Captura: trade.png'))
    expect(screen.getByRole('note').textContent).toBe(ES)
  })
})

describe('a photo in league chat, a DM or a huddle', () => {
  const two = { attachments: [{ type: 'image', url: LEAGUE }, { type: 'image', url: LEAGUE.replace('a.png', 'b.png') }] }

  it('only the photo that failed turns into words; the other still opens full size', () => {
    render(<RichMessage metadata={two} />)
    fireEvent.error(document.querySelectorAll('img.af-cm-attach')[0])
    expect(screen.getAllByRole('note')).toHaveLength(1)
    expect(screen.getByRole('note').textContent).toBe(EN)
    const left = screen.getAllByRole('button', { name: 'Open image full size' })
    expect(left).toHaveLength(1)
    fireEvent.click(left[0])
    expect(screen.getByRole('dialog').querySelector('img')!.getAttribute('src')).toContain('b.png')
  })

  it('says it in Spanish', () => {
    lang.current = 'es'
    render(<RichMessage metadata={two} />)
    fireEvent.error(document.querySelectorAll('img.af-cm-attach')[0])
    expect(screen.getByRole('note').textContent).toBe(ES)
  })
})

describe('a photo on the Messages page', () => {
  const message = (over: Record<string, unknown>) => ({ id: 'm1', threadId: 't1', senderName: 'Sam', body: '', createdAt: '2026-12-31T00:00:00Z', ...over }) as never

  it.each([
    ['a photo message', { messageType: 'image', body: LEAGUE }],
    ['a photo beside text', { messageType: 'text', body: 'look', metadata: { attachments: [{ type: 'image', url: LEAGUE }] } }],
    ['an older media message', { messageType: 'media', body: JSON.stringify({ mediaUrl: LEAGUE }) }],
  ])('%s', (_label, over) => {
    render(<RichMessageRenderer message={message(over)} />)
    fireEvent.error(document.querySelector('img')!)
    expect(screen.getByRole('note').textContent).toBe(EN)
    expect(document.querySelector('img')).toBeNull()
  })
})

describe('a picture in a bracket pool chat', () => {
  const at = (n: number) => `2026-12-31T00:0${n}:00.000Z`
  const sam = { id: 'sam', displayName: 'Sam', username: 'sam' }
  const post = (id: string, n: number, over: object) => ({ id, userId: 'sam', user: sam, message: '', type: 'image', imageUrl: LEAGUE, replyTo: null, reactions: [], createdAt: at(n), ...over })

  async function openPool() {
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => new Response(JSON.stringify(
      String(url).startsWith('/api/bracket/leagues/B1/chat')
        ? { messages: [post('p1', 1, { message: 'my bracket' }), post('p2', 2, { imageUrl: LEAGUE.replace('a.png', 'b.png') }), post('p3', 3, { type: 'gif', imageUrl: 'https://gifs.test/a.gif' })] }
        : {},
    ))))
    Element.prototype.scrollIntoView = vi.fn()
    const { container } = render(<PoolChat leagueId="B1" currentUserId="me" members={[]} />)
    fireEvent.click(container.firstElementChild as HTMLElement)
    await screen.findByText('my bracket')
  }
  const pictures = () => [...document.querySelectorAll('img.max-h-48')] as HTMLImageElement[]

  it('only the one that failed turns into words, and its caption stays', async () => {
    await openPool()
    expect(pictures()).toHaveLength(3)
    fireEvent.error(pictures()[0])
    expect(screen.getAllByRole('note').map(n => n.textContent)).toEqual([EN])
    expect(screen.getByText('my bracket')).toBeTruthy()
    expect(pictures().map(p => p.getAttribute('src'))).toEqual([LEAGUE.replace('a.png', 'b.png'), 'https://gifs.test/a.gif'])
  })

  it('a GIF too, and in Spanish', async () => {
    lang.current = 'es'
    await openPool()
    fireEvent.error(pictures()[2])
    expect(screen.getByRole('note').textContent).toBe(ES)
    expect(pictures()).toHaveLength(2)
  })
})

describe('a photo on the idea board', () => {
  const file = (id: string) => ({ id, href: `/api/community/ideas/files/${id}`, fileName: `${id}.png`, contentType: 'image/png', byteSize: 10, isImage: true }) as never

  it('turns into words, and the link to the same dead address goes with it', () => {
    render(<IdeaAttachments files={[file('one'), file('two')]} />)
    fireEvent.error(screen.getByAltText('one.png'))
    expect(screen.getAllByRole('note').map(n => n.textContent)).toEqual([EN])
    expect(screen.getAllByRole('link').map(a => a.getAttribute('title'))).toEqual(['two.png'])
  })

  it('says it in Spanish', () => {
    lang.current = 'es'
    render(<IdeaAttachments files={[file('one')]} />)
    fireEvent.error(screen.getByAltText('one.png'))
    expect(screen.getByRole('note').textContent).toBe(ES)
  })

  it('notices a photo that failed before the page was listening, and leaves a good one alone', () => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
    const width = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(0)
    render(<IdeaAttachments files={[file('one')]} />)
    expect(screen.getByRole('note').textContent).toBe(EN)
    cleanup()
    width.mockReturnValue(640)
    render(<IdeaAttachments files={[file('one')]} />)
    expect(screen.queryByRole('note')).toBeNull()
    expect(screen.getByAltText('one.png')).toBeTruthy()
  })
})
