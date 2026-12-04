/**
 * The chop video (components/guillotine/chopVideoRecorder.ts) and its button on the Chop page's chop moment:
 * recorded in the browser and shared as a file, downloaded when the device cannot share files, and the still
 * chop card when the browser cannot record at all. Canvas and MediaRecorder are stand-ins here (jsdom has neither).
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { canRecordChopVideo, drawChopVideoFrame, recordChopVideo, shareChopVideo } from '@/components/guillotine/chopVideoRecorder'
import { GuillotineChopMoment, chopSeenKey, chopVideoButtonLabel } from '@/components/guillotine/GuillotineSpecialtyHome'
import { CHOP_VIDEO_DURATION_MS, chopVideoFrame } from '@/lib/guillotine/chopVideo'

vi.mock('@/components/scenario-explainer/WhatDoINeed', () => ({ ChopExplainerBlock: () => null }))

const input = {
  leagueName: 'Scaffold',
  week: 7,
  bottom: [{ rosterId: 'r3', name: 'Edges', points: 90 }, { rosterId: 'r9', name: 'Daggers', points: 60 }],
  choppedRosterIds: ['r9'],
  aliveCount: 10,
}
const card = { imageUrl: '/card.png', filename: 'c.png', title: 'The chop · week 7', link: 'https://x/league/L#guillotine-chop' }
type Env = NonNullable<Parameters<typeof recordChopVideo>[1]>

/** A 2D context that records what was asked of it. */
function fakeCtx() {
  const calls: Array<[string, unknown[]]> = []
  const gradient = { addColorStop: () => {} }
  const target: Record<string, unknown> = { calls }
  return new Proxy(target, {
    get(t, prop: string) {
      if (prop in t) return t[prop]
      if (prop === 'createRadialGradient') return () => gradient
      return (...args: unknown[]) => calls.push([prop, args])
    },
    set(t, prop: string, v) {
      t[prop] = v
      return true
    },
  }) as unknown as CanvasRenderingContext2D & { calls: Array<[string, unknown[]]> }
}

/** A recorder whose stop() yields one chunk (or none, with `empty`). */
function fakeRecorder(supported: (t: string) => boolean, empty = false) {
  const made: Array<{ options: unknown }> = []
  class Rec {
    ondataavailable: ((e: { data: Blob }) => void) | null = null
    onstop: (() => void) | null = null
    onerror: ((e: unknown) => void) | null = null
    constructor(_s: unknown, options: unknown) {
      made.push({ options })
    }
    start() {}
    stop() {
      if (!empty) this.ondataavailable?.({ data: new Blob(['vid'], { type: 'video/mp4' }) })
      this.onstop?.()
    }
    static isTypeSupported = supported
  }
  return { Rec: Rec as unknown as Env['MediaRecorder'], made }
}

function fakeCanvas(ctx = fakeCtx()) {
  return { width: 0, height: 0, getContext: () => ctx, captureStream: () => ({ getTracks: () => [{ stop: vi.fn() }] }) } as unknown as HTMLCanvasElement
}

/** A clock that jumps a third of the clip per frame, so recording finishes at once. */
function fastClock() {
  let t = 0
  return {
    now: () => t,
    nextFrame: (cb: () => void) => {
      t += CHOP_VIDEO_DURATION_MS / 3
      cb()
    },
  }
}

describe('recording', () => {
  it('canRecordChopVideo needs MediaRecorder, a format, and canvas capture', () => {
    const { Rec } = fakeRecorder(() => true)
    expect(canRecordChopVideo({ MediaRecorder: Rec, createCanvas: () => fakeCanvas() as never })).toBe(true)
    expect(canRecordChopVideo({ MediaRecorder: undefined, createCanvas: () => fakeCanvas() as never })).toBe(false)
    expect(canRecordChopVideo({ MediaRecorder: fakeRecorder(() => false).Rec, createCanvas: () => fakeCanvas() as never })).toBe(false)
    expect(canRecordChopVideo({ MediaRecorder: Rec, createCanvas: () => ({ getContext: () => null }) as never })).toBe(false)
  })

  it('🛑 draws the clip at 1080x1920 through to its last frame and returns an MP4 where supported', async () => {
    const ctx = fakeCtx()
    const canvas = fakeCanvas(ctx)
    const { Rec, made } = fakeRecorder((t) => t.startsWith('video/mp4'))
    const out = await recordChopVideo(input, { MediaRecorder: Rec, createCanvas: () => canvas as never, ...fastClock() })
    expect(out?.filename).toBe('guillotine-chop-week-7.mp4')
    expect(out?.blob.size).toBeGreaterThan(0)
    expect([canvas.width, canvas.height]).toEqual([1080, 1920])
    expect((made[0]!.options as { mimeType: string }).mimeType).toBe('video/mp4;codecs=avc1')
    const texts = ctx.calls.filter(([m]) => m === 'fillText').map(([, a]) => a[0])
    expect(texts).toContain('THE CHOP · WEEK 7')
    expect(texts).toContain('CHOPPED') // the last frame was drawn
    expect(texts).toContain('10 teams remain')
  })

  it('a recording that yields nothing is null, not an empty file', async () => {
    const { Rec } = fakeRecorder(() => true, true)
    expect(await recordChopVideo(input, { MediaRecorder: Rec, createCanvas: () => fakeCanvas() as never, ...fastClock() })).toBeNull()
  })

  it('drawChopVideoFrame draws the scores as the timeline counts them', () => {
    const ctx = fakeCtx()
    drawChopVideoFrame(ctx, chopVideoFrame(input, CHOP_VIDEO_DURATION_MS))
    const texts = ctx.calls.filter(([m]) => m === 'fillText').map(([, a]) => a[0])
    expect(texts).toEqual(expect.arrayContaining(['Edges', '90.0', 'Daggers', '60.0', 'CHOP LINE · 60.0', 'Scaffold']))
  })
})

describe('shareChopVideo: the fallbacks', () => {
  const okVideo = vi.fn(async () => ({ blob: new Blob(['v'], { type: 'video/webm' }), filename: 'guillotine-chop-week-7.webm', mimeType: 'video/webm' }))
  const canRecord = { MediaRecorder: fakeRecorder(() => true).Rec, createCanvas: () => fakeCanvas() as never }
  const args = { ...input, title: card.title, link: card.link, card }

  it('🛑 no MediaRecorder: the still chop card goes instead, and nothing is recorded', async () => {
    const shareCard = vi.fn(async () => 'shared' as const)
    const record = vi.fn()
    const r = await shareChopVideo(args, { MediaRecorder: undefined, shareCard, record })
    expect(r).toEqual({ kind: 'image', result: 'shared' })
    expect(shareCard).toHaveBeenCalledWith(card)
    expect(record).not.toHaveBeenCalled()
  })

  it('recording failed: the still card', async () => {
    const shareCard = vi.fn(async () => 'copied' as const)
    const r = await shareChopVideo(args, { ...canRecord, shareCard, record: vi.fn(async () => null) })
    expect(r).toEqual({ kind: 'image', result: 'copied' })
  })

  it('shares the video file when the device can', async () => {
    const share = vi.fn(async (_d: { files?: File[]; text?: string }) => undefined)
    const r = await shareChopVideo(args, { ...canRecord, record: okVideo, navigator: { share, canShare: () => true } })
    expect(r).toEqual({ kind: 'video', result: 'shared' })
    const sent = share.mock.calls[0]![0]
    expect(sent.files![0]!.name).toBe('guillotine-chop-week-7.webm')
    expect(sent.files![0]!.type).toBe('video/webm')
    expect(sent.text).toContain(card.link)
  })

  it('downloads the video when the device cannot share files', async () => {
    const download = vi.fn()
    const share = vi.fn()
    const r = await shareChopVideo(args, { ...canRecord, record: okVideo, navigator: { share, canShare: () => false }, download })
    expect(r).toEqual({ kind: 'video', result: 'downloaded' })
    expect(share).not.toHaveBeenCalled()
    expect(download.mock.calls[0]![1]).toBe('guillotine-chop-week-7.webm')
  })

  it('closing the share sheet is an answer, not a failure', async () => {
    const share = vi.fn(async () => {
      throw Object.assign(new Error('x'), { name: 'AbortError' })
    })
    const download = vi.fn()
    const r = await shareChopVideo(args, { ...canRecord, record: okVideo, navigator: { share, canShare: () => true }, download })
    expect(r).toEqual({ kind: 'video', result: 'shared' })
    expect(download).not.toHaveBeenCalled()
  })
})

describe('the button', () => {
  beforeEach(() => window.localStorage.setItem(chopSeenKey('L 1'), '7'))
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    window.localStorage.clear()
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
    Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true })
  })

  it('labels', () => {
    expect(chopVideoButtonLabel('idle')).toBe('Share the chop video')
    expect(chopVideoButtonLabel('recording')).toBe('Recording clip…')
    expect(chopVideoButtonLabel({ kind: 'video', result: 'downloaded' })).toBe('Video saved ✓')
    expect(chopVideoButtonLabel({ kind: 'image', result: 'shared' })).toBe('Card shared ✓')
    expect(chopVideoButtonLabel({ kind: 'image', result: 'failed' })).toBe('Retry video')
  })

  it('🛑 sits next to Share, and on a browser with no MediaRecorder sends the still chop card', async () => {
    vi.stubGlobal('MediaRecorder', undefined)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob(['png'], { type: 'image/png' }) })))
    const share = vi.fn(async (_d: { files?: File[] }) => undefined)
    Object.defineProperty(navigator, 'share', { value: share, configurable: true })
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true })
    const chop = { week: 7, bottom: input.bottom, choppedRosterIds: ['r9'], releases: [] }
    render(<GuillotineChopMoment leagueId="L 1" lastChop={chop} aliveCount={10} leagueName="Scaffold" />)
    expect(screen.getByTestId('guillotine-chop-share')).toBeTruthy()
    const btn = screen.getByTestId('guillotine-chop-video-share')
    expect(btn.textContent).toBe('Share the chop video')
    fireEvent.click(btn)
    await waitFor(() => expect(btn.getAttribute('data-state')).toBe('image-shared'))
    expect(fetch).toHaveBeenCalledWith('/api/share/rivalry-card?kind=chop&leagueId=L%201&week=7', { credentials: 'same-origin' })
    expect(share.mock.calls[0]![0].files![0]!.name).toBe('guillotine-chop-week-7.png')
    expect(btn.textContent).toBe('Card shared ✓')
  })
})
