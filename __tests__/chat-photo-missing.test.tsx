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

import { ChimmyScreenshot } from '@/components/core-app/comms/ChimmyScreenshot'
import { RichMessage } from '@/components/core-app/comms/RichMessage'
import { RichMessageRenderer } from '@/lib/rich-message/RichMessageRenderer'

const EN = 'This picture can’t be opened right now'
const ES = 'Esta imagen no se puede abrir en este momento'
const CHIMMY = '/api/chat/chimmy?attachment=chimmy-screenshots%2Fme%2Fa.png'
const LEAGUE = '/api/chat/upload?path=chat%2Fleague-1%2Fimage%2Fa.png'

afterEach(() => {
  cleanup()
  lang.current = 'en'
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
