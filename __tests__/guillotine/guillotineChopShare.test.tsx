/**
 * The Share button on the Chop page's latest chop moment (components/guillotine/GuillotineSpecialtyHome.tsx over
 * ./shareChopCard.ts): Web Share first — the card image from the auth-gated card route — and a copied link to the
 * league's own Chop page when the device cannot share.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GuillotineChopMoment, chopSeenKey } from '@/components/guillotine/GuillotineSpecialtyHome'

vi.mock('@/components/scenario-explainer/WhatDoINeed', () => ({ ChopExplainerBlock: () => null }))

const chop = {
  week: 7,
  bottom: [{ rosterId: 'r3', name: 'Edges', points: 90 }, { rosterId: 'r9', name: 'Daggers', points: 60 }],
  choppedRosterIds: ['r9'],
  releases: [],
}
const mount = () => render(<GuillotineChopMoment leagueId="L 1" lastChop={chop} aliveCount={10} />)
const button = () => screen.getByTestId('guillotine-chop-share') as HTMLButtonElement

const nav = navigator as unknown as Record<string, unknown>
const saved = { share: nav.share, canShare: nav.canShare, clipboard: nav.clipboard }
function device(opts: { share?: ReturnType<typeof vi.fn>; canShare?: ReturnType<typeof vi.fn>; writeText?: ReturnType<typeof vi.fn> }) {
  Object.defineProperty(navigator, 'share', { value: opts.share, configurable: true })
  Object.defineProperty(navigator, 'canShare', { value: opts.canShare, configurable: true })
  Object.defineProperty(navigator, 'clipboard', { value: opts.writeText ? { writeText: opts.writeText } : undefined, configurable: true })
}

beforeEach(() => {
  window.localStorage.setItem(chopSeenKey('L 1'), '7') // opens on the result, where Share lives
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob(['png'], { type: 'image/png' }) })))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  Object.defineProperty(navigator, 'share', { value: saved.share, configurable: true })
  Object.defineProperty(navigator, 'canShare', { value: saved.canShare, configurable: true })
  Object.defineProperty(navigator, 'clipboard', { value: saved.clipboard, configurable: true })
  window.localStorage.clear()
})

describe('sharing a chop', () => {
  it('only once the blade has dropped: an armed moment has no Share', () => {
    window.localStorage.clear()
    mount()
    expect(screen.queryByTestId('guillotine-chop-share')).toBeNull()
  })

  it('🛑 shares the chop card image through the Web Share API, fetched from the auth-gated card route', async () => {
    const share = vi.fn(async () => undefined)
    device({ share, canShare: vi.fn(() => true) })
    mount()
    fireEvent.click(button())
    await waitFor(() => expect(button().getAttribute('data-state')).toBe('shared'))
    expect(fetch).toHaveBeenCalledWith('/api/share/rivalry-card?kind=chop&leagueId=L%201&week=7', { credentials: 'same-origin' })
    const sent = share.mock.calls[0]![0] as { files: File[]; title: string; text: string }
    expect(sent.files[0]!.name).toBe('guillotine-chop-week-7.png')
    expect(sent.title).toBe('The chop · week 7')
    expect(sent.text).toContain('/league/L%201#guillotine-chop')
  })

  it('a device that shares links but not files shares the Chop page link', async () => {
    const share = vi.fn(async () => undefined)
    device({ share, canShare: vi.fn(() => false) })
    mount()
    fireEvent.click(button())
    await waitFor(() => expect(button().getAttribute('data-state')).toBe('shared'))
    expect(share).toHaveBeenCalledWith({ title: 'The chop · week 7', url: `${window.location.origin}/league/L%201#guillotine-chop` })
  })

  it('🛑 no Web Share: the link is copied instead', async () => {
    const writeText = vi.fn(async () => undefined)
    device({ writeText })
    mount()
    fireEvent.click(button())
    await waitFor(() => expect(button().textContent).toBe('Link copied ✓'))
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/league/L%201#guillotine-chop`)
  })

  it('closing the share sheet is not an error', async () => {
    device({ share: vi.fn(async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }) }), canShare: vi.fn(() => true) })
    mount()
    fireEvent.click(button())
    await waitFor(() => expect(button().getAttribute('data-state')).toBe('shared'))
  })

  it('nothing to share with and no card: says so, and can be retried', async () => {
    device({})
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
    mount()
    fireEvent.click(button())
    await waitFor(() => expect(button().textContent).toBe('Retry share'))
  })
})
