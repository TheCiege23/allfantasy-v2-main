/**
 * The weekly chop video (2026-12-03): a 12-second vertical clip (1080x1920) of the week's chop for a group chat —
 * the title, the bottom teams' scores counting up, the chop line, the blade dropping on the chopped team, how
 * many survive, and the league's name. It is drawn on a <canvas> and recorded IN THE BROWSER
 * (components/guillotine/chopVideoRecorder.ts), so it costs no server render and no paid service.
 *
 * This file is the timeline: what is on screen at time t. Pure and client-safe, so every frame can be tested
 * without a canvas. The drawing reads only what `chopVideoFrame` returns.
 *
 * The beats (ms):
 *     0 –  1200  title and league name fade in
 *   1200 –  5200  the bottom teams' scores count up from zero, one after another
 *   5200 –  6200  the chop line draws across, between the survivors and the chopped
 *   6200 –  7400  the blade drops onto the chopped team (several on a double chop, one blade each)
 *   7400 –  8400  the CHOPPED stamp lands
 *   8400 – 12000  "N teams remain", held to the end
 */

export const CHOP_VIDEO_WIDTH = 1080
export const CHOP_VIDEO_HEIGHT = 1920
export const CHOP_VIDEO_FPS = 30
export const CHOP_VIDEO_DURATION_MS = 12_000

export const CHOP_VIDEO_BEATS = {
  titleEnd: 1200,
  countStart: 1200,
  countEnd: 5200,
  lineStart: 5200,
  lineEnd: 6200,
  bladeStart: 6200,
  bladeEnd: 7400,
  stampStart: 7400,
  stampEnd: 8400,
  survivorsStart: 8400,
} as const

/** Where the team rows sit on the 1920px canvas. */
const ROWS_TOP = 560
const ROW_HEIGHT = 230
/** The blade rests above the frame before it drops. */
const BLADE_START_Y = -260

export type ChopVideoInput = {
  leagueName: string | null
  week: number
  /** The week's bottom teams as the chop moment shows them: highest first, lowest last. */
  bottom: ReadonlyArray<{ rosterId: string; name: string; points: number }>
  choppedRosterIds: readonly string[]
  /** Teams still alive after this chop. */
  aliveCount: number
}

export type ChopVideoRow = {
  rosterId: string
  name: string
  points: number
  /** The score as drawn at this instant (counting up). */
  shownPoints: number
  chopped: boolean
  /** The row's vertical centre on the canvas. */
  y: number
  /** 0 before the row's count starts, 1 once it is in. */
  opacity: number
}

export type ChopVideoFrame = {
  t: number
  title: { text: string; opacity: number }
  league: { text: string; opacity: number }
  rows: ChopVideoRow[]
  /** Null when no team in the clip was chopped (nothing to draw a line above). */
  chopLine: { y: number; progress: number; label: string } | null
  /** One blade per chopped row, falling to its row's centre. Empty before the drop. */
  blades: Array<{ rosterId: string; y: number; landed: boolean }>
  /** The CHOPPED stamp, once the blade has landed. */
  stamp: { scale: number; opacity: number } | null
  survivors: { text: string; opacity: number }
  /** 0..1 progress through the whole clip, for a progress bar. */
  progress: number
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))
const phase = (t: number, start: number, end: number) => clamp01((t - start) / (end - start))
/** Ease-out cubic: fast, then settling — a score ticking up and stopping on its number. */
export const easeOut = (p: number) => 1 - (1 - clamp01(p)) ** 3
/** Ease-in quadratic: a falling blade accelerates. */
const easeIn = (p: number) => clamp01(p) ** 2
const round1 = (n: number) => Math.round(n * 10) / 10

/** The rows in the order they are drawn: survivors top, chopped bottom — the clip's chop line sits between. */
export function chopVideoRows(input: ChopVideoInput): Array<{ rosterId: string; name: string; points: number; chopped: boolean }> {
  const chopped = new Set(input.choppedRosterIds)
  const rows = input.bottom.map((b) => ({ rosterId: b.rosterId, name: b.name, points: b.points, chopped: chopped.has(b.rosterId) }))
  return [...rows.filter((r) => !r.chopped), ...rows.filter((r) => r.chopped)]
}

/** What the clip shows at `tMs`. Times outside the clip clamp to its first or last frame. */
export function chopVideoFrame(input: ChopVideoInput, tMs: number): ChopVideoFrame {
  const t = Math.min(CHOP_VIDEO_DURATION_MS, Math.max(0, tMs))
  const B = CHOP_VIDEO_BEATS
  const ordered = chopVideoRows(input)
  const n = Math.max(1, ordered.length)
  // Each row counts up over its own slice of the count beat, overlapping the next by a quarter slice; the last
  // one lands exactly at the end of the beat.
  const slice = (B.countEnd - B.countStart) / (n + 0.25)
  const rows: ChopVideoRow[] = ordered.map((r, i) => {
    const start = B.countStart + i * slice
    const p = phase(t, start, start + slice * 1.25)
    return {
      ...r,
      shownPoints: p >= 1 ? r.points : round1(r.points * easeOut(p)),
      y: ROWS_TOP + i * ROW_HEIGHT,
      opacity: t < start ? 0 : clamp01((t - start) / 250),
    }
  })

  const firstChopped = rows.findIndex((r) => r.chopped)
  const chopLine =
    firstChopped < 0
      ? null
      : {
          y: rows[firstChopped]!.y - ROW_HEIGHT / 2,
          progress: easeOut(phase(t, B.lineStart, B.lineEnd)),
          label: `Chop line · ${Math.max(...rows.filter((r) => r.chopped).map((r) => r.points)).toFixed(1)}`,
        }

  const bladeP = phase(t, B.bladeStart, B.bladeEnd)
  const blades =
    t < B.bladeStart
      ? []
      : rows
          .filter((r) => r.chopped)
          .map((r) => ({ rosterId: r.rosterId, y: BLADE_START_Y + (r.y - BLADE_START_Y) * easeIn(bladeP), landed: bladeP >= 1 }))

  const stampP = phase(t, B.stampStart, B.stampEnd)
  // The stamp lands big and settles: 1.6x down to 1x over the beat.
  const stamp = firstChopped >= 0 && t > B.stampStart ? { scale: 1 + 0.6 * (1 - easeOut(stampP)), opacity: clamp01(stampP * 3) } : null

  const titleOpacity = easeOut(phase(t, 0, B.titleEnd))
  const alive = Math.max(0, input.aliveCount)
  return {
    t,
    title: { text: `THE CHOP · WEEK ${input.week}`, opacity: titleOpacity },
    league: { text: input.leagueName?.trim() || 'Guilly League', opacity: titleOpacity },
    rows,
    chopLine,
    blades,
    stamp,
    survivors: { text: `${alive} ${alive === 1 ? 'team remains' : 'teams remain'}`, opacity: easeOut(phase(t, B.survivorsStart, B.survivorsStart + 600)) },
    progress: t / CHOP_VIDEO_DURATION_MS,
  }
}

/**
 * The recording format: MP4 where the browser can record it (Safari, recent Chrome), WebM otherwise. Null when
 * the browser can record neither, which sends the share to the still card.
 */
export const CHOP_VIDEO_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
] as const

export function pickChopVideoMime(isTypeSupported: ((type: string) => boolean) | null | undefined): { mimeType: string; extension: 'mp4' | 'webm' } | null {
  if (typeof isTypeSupported !== 'function') return null
  for (const type of CHOP_VIDEO_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(type)) return { mimeType: type, extension: type.startsWith('video/mp4') ? 'mp4' : 'webm' }
    } catch {
      /* a browser that throws on the question cannot record it */
    }
  }
  return null
}

export const chopVideoFilename = (week: number, extension: 'mp4' | 'webm') => `guillotine-chop-week-${week}.${extension}`
