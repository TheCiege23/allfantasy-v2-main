/**
 * Records and shares the weekly chop video (lib/guillotine/chopVideo.ts) IN THE BROWSER: each frame is drawn on a
 * 1080x1920 <canvas>, the canvas is captured as a stream and recorded with MediaRecorder (MP4 where the browser
 * records it, WebM otherwise). No server render, no paid service, no new dependency.
 *
 * Sharing, in order:
 *   1. the browser cannot record (no MediaRecorder, no canvas capture, no format) → the still chop card
 *      (./shareChopCard.ts), exactly what the plain Share button sends;
 *   2. recording fails part-way                                                → the still chop card;
 *   3. the device can share the video file                                     → the share sheet, with the file;
 *   4. otherwise                                                               → the video is downloaded.
 *
 * ⚠ RECORDING TAKES THE CLIP'S OWN LENGTH. MediaRecorder captures in real time, so a 12-second clip takes about
 * 12 seconds to make; the button says it is recording for that long. The frames are drawn against the clock, not
 * counted, so a slow device drops frames rather than stretching the clip.
 */
import { prepareCanvasFonts } from '@/lib/fonts/prepareCanvasFonts'
import {
  CHOP_VIDEO_DURATION_MS,
  CHOP_VIDEO_FPS,
  CHOP_VIDEO_HEIGHT,
  CHOP_VIDEO_WIDTH,
  chopVideoFilename,
  chopVideoFrame,
  pickChopVideoMime,
  type ChopVideoFrame,
  type ChopVideoInput,
} from '@/lib/guillotine/chopVideo'
import { shareChopCard, type ChopShareResult } from './shareChopCard'

const FONT = 'Archivo, system-ui, sans-serif'
const COLORS = { bg: '#06111e', glow: 'rgba(224,64,46,0.22)', text: '#e8eaf2', dim: '#a3a9c2', red: '#e0402e', redSoft: '#ff9a8a', steel: '#cfd5de', wood: '#3a1e12', card: '#161a26' }

/** Draws one frame. Reads only the frame, so what is drawn is exactly what the timeline model says. */
export function drawChopVideoFrame(ctx: CanvasRenderingContext2D, f: ChopVideoFrame): void {
  const W = CHOP_VIDEO_WIDTH
  const H = CHOP_VIDEO_HEIGHT
  ctx.globalAlpha = 1
  ctx.fillStyle = COLORS.bg
  ctx.fillRect(0, 0, W, H)
  const glow = ctx.createRadialGradient(W / 2, 0, 40, W / 2, 0, H * 0.7)
  glow.addColorStop(0, COLORS.glow)
  glow.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  ctx.globalAlpha = f.title.opacity
  ctx.fillStyle = COLORS.text
  ctx.font = `84px Anton, Impact, sans-serif`
  ctx.fillText(f.title.text, W / 2, 230, W - 120)
  ctx.fillStyle = COLORS.dim
  ctx.font = `600 46px ${FONT}`
  ctx.fillText(f.league.text, W / 2, 330, W - 120)

  for (const r of f.rows) {
    ctx.globalAlpha = r.opacity
    ctx.fillStyle = COLORS.card
    ctx.fillRect(90, r.y - 90, W - 180, 180)
    if (r.chopped && f.stamp) {
      ctx.strokeStyle = COLORS.red
      ctx.lineWidth = 6
      ctx.strokeRect(90, r.y - 90, W - 180, 180)
    }
    ctx.textAlign = 'left'
    ctx.fillStyle = COLORS.text
    ctx.font = `700 54px ${FONT}`
    ctx.fillText(r.name, 140, r.y, 520)
    ctx.textAlign = 'right'
    ctx.fillStyle = r.chopped ? COLORS.redSoft : COLORS.text
    ctx.font = `800 72px ${FONT}`
    ctx.fillText(r.shownPoints.toFixed(1), W - 140, r.y)
    ctx.textAlign = 'center'
  }

  if (f.chopLine && f.chopLine.progress > 0) {
    const x0 = 60
    const x1 = x0 + (W - 120) * f.chopLine.progress
    ctx.globalAlpha = 1
    ctx.strokeStyle = COLORS.red
    ctx.lineWidth = 8
    ctx.setLineDash([36, 18])
    ctx.beginPath()
    ctx.moveTo(x0, f.chopLine.y)
    ctx.lineTo(x1, f.chopLine.y)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.globalAlpha = f.chopLine.progress
    ctx.fillStyle = COLORS.red
    ctx.font = `800 40px ${FONT}`
    ctx.fillText(f.chopLine.label.toUpperCase(), W / 2, f.chopLine.y - 34)
  }

  ctx.globalAlpha = 1
  for (const b of f.blades) drawBlade(ctx, W / 2, b.y)

  if (f.stamp) {
    const target = f.rows.find((r) => r.chopped)
    if (target) {
      ctx.save()
      ctx.globalAlpha = f.stamp.opacity
      ctx.translate(W / 2, target.y)
      ctx.rotate(-0.12)
      ctx.scale(f.stamp.scale, f.stamp.scale)
      ctx.strokeStyle = COLORS.red
      ctx.lineWidth = 10
      ctx.strokeRect(-260, -70, 520, 140)
      ctx.fillStyle = COLORS.red
      ctx.font = `96px Anton, Impact, sans-serif`
      ctx.fillText('CHOPPED', 0, 4)
      ctx.restore()
    }
  }

  ctx.globalAlpha = f.survivors.opacity
  ctx.fillStyle = COLORS.text
  ctx.font = `800 72px ${FONT}`
  ctx.fillText(f.survivors.text, W / 2, H - 330)
  ctx.globalAlpha = 1
  ctx.fillStyle = COLORS.dim
  ctx.font = `600 38px ${FONT}`
  ctx.fillText('AllFantasy · Guilly', W / 2, H - 150)
  ctx.fillStyle = COLORS.red
  ctx.fillRect(0, H - 12, W * f.progress, 12)
}

function drawBlade(ctx: CanvasRenderingContext2D, cx: number, y: number) {
  // The chop moment's blade (GuillotineSpecialtyHome BLADE_SVG), scaled 2x, its cutting edge resting on `y`.
  ctx.save()
  ctx.translate(cx - 200, y - 208)
  ctx.fillStyle = COLORS.wood
  ctx.fillRect(4, 0, 392, 36)
  ctx.beginPath()
  ctx.moveTo(28, 36)
  ctx.lineTo(372, 36)
  ctx.lineTo(372, 120)
  ctx.lineTo(28, 208)
  ctx.closePath()
  ctx.fillStyle = COLORS.steel
  ctx.fill()
  ctx.strokeStyle = '#000'
  ctx.lineWidth = 6
  ctx.stroke()
  ctx.restore()
}

type RecorderLike = {
  start: (timeslice?: number) => void
  stop: () => void
  state?: string
  ondataavailable: ((e: { data: Blob }) => void) | null
  onstop: (() => void) | null
  onerror?: ((e: unknown) => void) | null
}
type RecorderCtor = { new (stream: MediaStream, options?: { mimeType?: string; videoBitsPerSecond?: number }): RecorderLike; isTypeSupported?: (t: string) => boolean }
type CanvasLike = HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }

export type ChopVideoEnv = {
  MediaRecorder?: RecorderCtor | undefined
  createCanvas?: () => CanvasLike | null
  now?: () => number
  /** Schedules the next frame. requestAnimationFrame stalls in a hidden tab, so a timer is the default. */
  nextFrame?: (cb: () => void) => void
}

function defaultEnv(): Required<ChopVideoEnv> {
  const g = (typeof window !== 'undefined' ? window : {}) as { MediaRecorder?: RecorderCtor }
  return {
    MediaRecorder: g.MediaRecorder as RecorderCtor,
    createCanvas: () => (typeof document !== 'undefined' ? (document.createElement('canvas') as CanvasLike) : null),
    now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
    nextFrame: (cb) => setTimeout(cb, 1000 / CHOP_VIDEO_FPS),
  }
}

/** Can this browser record the clip? Needs MediaRecorder, canvas capture, a 2D context and a format it records. */
export function canRecordChopVideo(env: ChopVideoEnv = {}): boolean {
  const e = { ...defaultEnv(), ...env }
  if (typeof e.MediaRecorder !== 'function') return false
  if (!pickChopVideoMime(e.MediaRecorder.isTypeSupported?.bind(e.MediaRecorder))) return false
  const canvas = e.createCanvas()
  return !!canvas && typeof canvas.captureStream === 'function' && typeof canvas.getContext === 'function'
}

/** Records the clip. Resolves with the video, or null when the browser cannot record it or recording fails. */
export async function recordChopVideo(input: ChopVideoInput, env: ChopVideoEnv = {}): Promise<{ blob: Blob; filename: string; mimeType: string } | null> {
  const e = { ...defaultEnv(), ...env }
  if (typeof e.MediaRecorder !== 'function') return null
  const mime = pickChopVideoMime(e.MediaRecorder.isTypeSupported?.bind(e.MediaRecorder))
  const canvas = e.createCanvas()
  if (!mime || !canvas || typeof canvas.captureStream !== 'function') return null
  await prepareCanvasFonts()
  canvas.width = CHOP_VIDEO_WIDTH
  canvas.height = CHOP_VIDEO_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  try {
    const stream = canvas.captureStream(CHOP_VIDEO_FPS)
    const recorder = new e.MediaRecorder(stream, { mimeType: mime.mimeType, videoBitsPerSecond: 4_000_000 })
    const chunks: Blob[] = []
    const done = new Promise<Blob | null>((resolve) => {
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data)
      }
      recorder.onstop = () => resolve(chunks.length ? new Blob(chunks, { type: mime.mimeType.split(';')[0] }) : null)
      recorder.onerror = () => resolve(null)
    })
    drawChopVideoFrame(ctx, chopVideoFrame(input, 0))
    recorder.start(250)
    const started = e.now()
    await new Promise<void>((finish) => {
      const tick = () => {
        const t = e.now() - started
        drawChopVideoFrame(ctx, chopVideoFrame(input, t))
        if (t >= CHOP_VIDEO_DURATION_MS) return finish()
        e.nextFrame(tick)
      }
      tick()
    })
    recorder.stop()
    for (const track of stream.getTracks?.() ?? []) track.stop()
    const blob = await done
    return blob ? { blob, filename: chopVideoFilename(input.week, mime.extension), mimeType: blob.type } : null
  } catch {
    return null
  }
}

export type ChopVideoShareResult =
  | { kind: 'video'; result: 'shared' | 'downloaded' | 'failed' }
  | { kind: 'image'; result: ChopShareResult }

type NavLike = {
  canShare?: (data: { files?: File[] }) => boolean
  share?: (data: { files?: File[]; title?: string; text?: string }) => Promise<void>
}

/**
 * Make the clip and share it; the still card when the browser cannot make it. `card` is what the plain Share
 * button sends (./shareChopCard.ts), so the fallback is the same card, by the same route.
 */
export async function shareChopVideo(
  input: ChopVideoInput & { title: string; link: string; card: Parameters<typeof shareChopCard>[0] },
  env: ChopVideoEnv & { navigator?: NavLike; record?: typeof recordChopVideo; shareCard?: typeof shareChopCard; download?: (blob: Blob, filename: string) => void } = {},
): Promise<ChopVideoShareResult> {
  const shareCard = env.shareCard ?? shareChopCard
  if (!canRecordChopVideo(env)) return { kind: 'image', result: await shareCard(input.card) }
  const video = await (env.record ?? recordChopVideo)(input, env)
  if (!video) return { kind: 'image', result: await shareCard(input.card) }

  const nav = (env.navigator ?? (typeof navigator !== 'undefined' ? navigator : {})) as NavLike
  const file = new File([video.blob], video.filename, { type: video.mimeType })
  try {
    if (nav.share && nav.canShare?.({ files: [file] })) {
      await nav.share({ files: [file], title: input.title, text: `${input.title} ${input.link}` })
      return { kind: 'video', result: 'shared' }
    }
  } catch (err) {
    // The person closed the share sheet: that is an answer, not a failure.
    if ((err as { name?: string })?.name === 'AbortError') return { kind: 'video', result: 'shared' }
  }
  try {
    ;(env.download ?? downloadBlob)(video.blob, video.filename)
    return { kind: 'video', result: 'downloaded' }
  } catch {
    return { kind: 'video', result: 'failed' }
  }
}

function downloadBlob(blob: Blob, filename: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Revoked a moment later: some browsers start the download after the click returns.
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}
