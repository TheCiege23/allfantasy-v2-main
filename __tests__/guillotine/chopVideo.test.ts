// @vitest-environment node
/**
 * The chop video's timeline (lib/guillotine/chopVideo.ts): what is on screen at time t.
 */
import { describe, expect, it } from 'vitest'
import { CHOP_VIDEO_BEATS as B, CHOP_VIDEO_DURATION_MS, chopVideoFrame, chopVideoRows, pickChopVideoMime } from '@/lib/guillotine/chopVideo'

const input = {
  leagueName: 'Sunday Scaffold',
  week: 7,
  bottom: [
    { rosterId: 'a', name: 'Axes', points: 101.2 },
    { rosterId: 'b', name: 'Blades', points: 98.4 },
    { rosterId: 'c', name: 'Cleavers', points: 77.5 },
  ],
  choppedRosterIds: ['c'],
  aliveCount: 9,
}

describe('chopVideoFrame', () => {
  it('is 8-15 seconds long', () => {
    expect(CHOP_VIDEO_DURATION_MS).toBeGreaterThanOrEqual(8000)
    expect(CHOP_VIDEO_DURATION_MS).toBeLessThanOrEqual(15000)
  })

  it('opens on the title alone: no scores, no line, no blade', () => {
    const f = chopVideoFrame(input, 0)
    expect(f.title).toEqual({ text: 'THE CHOP · WEEK 7', opacity: 0 })
    expect(f.rows.every((r) => r.opacity === 0 && r.shownPoints === 0)).toBe(true)
    expect(f.chopLine!.progress).toBe(0)
    expect(f.blades).toEqual([])
    expect(f.stamp).toBeNull()
    expect(chopVideoFrame(input, B.titleEnd).title.opacity).toBe(1)
    expect(chopVideoFrame(input, B.titleEnd).league.text).toBe('Sunday Scaffold')
  })

  it('🛑 scores count up, one team after another, and stop exactly on the real score', () => {
    const mid = chopVideoFrame(input, 2000)
    expect(mid.rows[0]!.shownPoints).toBeGreaterThan(0)
    expect(mid.rows[0]!.shownPoints).toBeLessThan(101.2)
    expect(mid.rows[2]!.shownPoints).toBe(0) // the chopped team counts last
    const counted = chopVideoFrame(input, B.countEnd)
    expect(counted.rows.map((r) => r.shownPoints)).toEqual([101.2, 98.4, 77.5])
    // Monotonic: a count never goes backwards.
    let prev = -1
    for (let t = 0; t <= B.countEnd; t += 100) {
      const p = chopVideoFrame(input, t).rows[1]!.shownPoints
      expect(p).toBeGreaterThanOrEqual(prev)
      prev = p
    }
  })

  it('draws the chop line above the chopped team, labelled with the chopped score', () => {
    const f = chopVideoFrame(input, B.lineEnd)
    expect(f.chopLine!.progress).toBe(1)
    expect(f.chopLine!.label).toBe('Chop line · 77.5')
    expect(f.chopLine!.y).toBeGreaterThan(f.rows[1]!.y)
    expect(f.chopLine!.y).toBeLessThan(f.rows[2]!.y)
    expect(chopVideoFrame(input, (B.lineStart + B.lineEnd) / 2).chopLine!.progress).toBeGreaterThan(0)
  })

  it('drops the blade onto the chopped team, then stamps it', () => {
    const before = chopVideoFrame(input, B.bladeStart - 1)
    expect(before.blades).toEqual([])
    const falling = chopVideoFrame(input, (B.bladeStart + B.bladeEnd) / 2)
    expect(falling.blades).toHaveLength(1)
    expect(falling.blades[0]!.landed).toBe(false)
    expect(falling.blades[0]!.y).toBeLessThan(falling.rows[2]!.y)
    const landed = chopVideoFrame(input, B.bladeEnd)
    expect(landed.blades[0]).toEqual({ rosterId: 'c', y: landed.rows[2]!.y, landed: true })
    expect(landed.stamp).toBeNull()
    expect(chopVideoFrame(input, B.stampEnd).stamp).toEqual({ scale: 1, opacity: 1 })
  })

  it('ends on how many survive, and clamps past the end', () => {
    const end = chopVideoFrame(input, CHOP_VIDEO_DURATION_MS + 5000)
    expect(end.t).toBe(CHOP_VIDEO_DURATION_MS)
    expect(end.survivors).toEqual({ text: '9 teams remain', opacity: 1 })
    expect(end.progress).toBe(1)
    expect(chopVideoFrame(input, B.survivorsStart - 1).survivors.opacity).toBe(0)
    expect(chopVideoFrame({ ...input, aliveCount: 1 }, CHOP_VIDEO_DURATION_MS).survivors.text).toBe('1 team remains')
  })

  it('a double chop: both chopped teams sit below the line, one blade each', () => {
    const f = chopVideoFrame({ ...input, choppedRosterIds: ['b', 'c'] }, B.bladeEnd)
    expect(f.rows.map((r) => r.rosterId)).toEqual(['a', 'b', 'c'])
    expect(f.blades.map((b) => b.rosterId)).toEqual(['b', 'c'])
    expect(f.chopLine!.label).toBe('Chop line · 98.4')
  })

  it('survivors are drawn above the chopped whatever order the rows arrive in', () => {
    expect(chopVideoRows({ ...input, choppedRosterIds: ['a'] }).map((r) => r.rosterId)).toEqual(['b', 'c', 'a'])
  })

  it('no league name still says something', () => {
    expect(chopVideoFrame({ ...input, leagueName: '  ' }, 0).league.text).toBe('Guilly League')
  })
})

describe('pickChopVideoMime', () => {
  it('prefers MP4, falls back to WebM, and is null when nothing records', () => {
    expect(pickChopVideoMime((t) => t === 'video/mp4')).toEqual({ mimeType: 'video/mp4', extension: 'mp4' })
    expect(pickChopVideoMime((t) => t.startsWith('video/webm'))).toEqual({ mimeType: 'video/webm;codecs=vp9', extension: 'webm' })
    expect(pickChopVideoMime(() => false)).toBeNull()
    expect(pickChopVideoMime(undefined)).toBeNull()
    expect(pickChopVideoMime(() => { throw new Error('nope') })).toBeNull()
  })
})
