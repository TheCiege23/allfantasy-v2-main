/*
 * The drawing tools the league intro films share. Each film is a page (survivor.html, dynasty.html) that loads
 * this file, draws its scenes and calls film(). draw(t) paints second t, and the same t always paints the same
 * picture; render.mjs turns the frames into the shipped files.
 *
 * KEEP THE TOP LEFT CLEAR. The player's "Tap for sound" button sits there, and on a phone it covers the first
 * 800 x 300 of this 1920 x 1080 picture. So the words live low, and nothing that matters goes there.
 */
const canvas = document.getElementById('c'), g = canvas.getContext('2d')
const W = canvas.width, H = canvas.height, TAU = Math.PI * 2 // 1920 x 1080 for a league, 832 x 1248 for a draft
g.imageSmoothingQuality = 'high'
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const lerp = (a, b, k) => a + (b - a) * k
const span = (t, a, b) => clamp((t - a) / (b - a))
const outCubic = (k) => 1 - (1 - k) ** 3
const outBack = (k) => 1 + 2.4 * (k - 1) ** 3 + 1.4 * (k - 1) ** 2
const inOut = (k) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2)
const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
/** Where every line of words starts, and the middle of whatever stands beside them. */
const X = 92, HERO = 1395

function sprite(w, h, paint) {
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; paint(x, w, h); return c
}
const stops = (gradient, list, color) => { for (const [k, a] of list) gradient.addColorStop(k, `rgba(${color},${a})`); return gradient }

// ── Light, sparks and smoke. Closed form, so any frame can be drawn on its own. ──
const GLOW = Object.fromEntries(Object.entries({ fire: '255,140,50', gold: '255,205,110', cool: '120,190,255', green: '120,235,110', red: '255,60,44', violet: '168,104,255' }).map(([name, color]) => [name, sprite(512, 512, (x) => {
  x.fillStyle = stops(x.createRadialGradient(256, 256, 0, 256, 256, 256), [[0, 1], [0.25, 0.45], [0.6, 0.1], [1, 0]], color); x.fillRect(0, 0, 512, 512)
})]))
function glow(x, y, r, a = 1, kind = 'fire') {
  if (a <= 0) return
  g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha *= clamp(a); g.drawImage(GLOW[kind], x - r, y - r, r * 2, r * 2); g.restore()
}
const EMBERS = (() => { const r = rng(31); return Array.from({ length: 110 }, () => ({ x: r(), y: r(), v: 0.05 + r() * 0.13, s: 1.2 + r() * 3, p: r() * TAU, d: 20 + r() * 80 })) })()
function embers(t, a, color) {
  g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = color
  for (const e of EMBERS) { const k = (e.y + t * e.v) % 1; g.globalAlpha = a * Math.sin(k * Math.PI) * 0.75; g.beginPath(); g.arc(e.x * W + Math.sin(k * 8 + e.p) * e.d, H * (1.06 - k * 1.15), e.s, 0, TAU); g.fill() }
  g.restore()
}
function burst(x, y, dt, n, speed, seed, color) {
  if (dt <= 0 || dt > 1.3) return
  const r = rng(seed); g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = color
  for (let i = 0; i < n; i++) {
    const a = r() * TAU, v = speed * (0.3 + r()), k = 1 - Math.exp(-3 * dt)
    g.globalAlpha = clamp(1 - dt / (0.5 + r() * 0.8)); g.beginPath(); g.arc(x + Math.cos(a) * v * k, y + Math.sin(a) * v * k * 0.8 + 240 * dt * dt, 1.5 + r() * 4.5, 0, TAU); g.fill()
  }
  g.restore()
}

// ── Pictures ──
/** A wide picture filling the screen, zoomed z times, with the point (fx, fy) of it held at (x, y). */
function backdrop(img, z, fx, fy = 0.5, x = HERO, y = H / 2) {
  const s = Math.max(W / img.width, H / img.height) * z, w = img.width * s, h = img.height * s
  g.drawImage(img, clamp(x - fx * w, W - w, 0), clamp(y - fy * h, H - h, 0), w, h)
}
const soft = sprite(64, 36, () => {}), layer = sprite(W, H, () => {})
/**
 * A tall picture in a wide film: img at centre x, its top at y, h tall. It melts at its sides (edge is how much of
 * each) into a blurred copy of itself, that bright.
 */
function portrait(img, x, y, h, { edge = 0.26, back = 0.5 } = {}) {
  const iw = img.width, ih = img.height, w = (h * iw) / ih
  soft.getContext('2d').drawImage(img, 0, ih * 0.04, iw, ih * 0.9, 0, 0, 64, 36)
  g.save(); g.filter = 'blur(26px)'; g.drawImage(soft, -80, -60, W + 160, H + 120); g.filter = 'none'; g.fillStyle = `rgba(4,3,6,${1 - back})`; g.fillRect(-60, -60, W + 120, H + 120); g.restore()
  const p = layer.getContext('2d'); p.globalCompositeOperation = 'source-over'; p.clearRect(0, 0, W, H); p.drawImage(img, x - w / 2, y, w, h)
  p.globalCompositeOperation = 'destination-in'
  p.fillStyle = stops(p.createLinearGradient(x - w / 2, 0, x + w / 2, 0), [[0, 0], [edge * 0.45, 0.3], [edge, 1], [1 - edge, 1], [1 - edge * 0.45, 0.3], [1, 0]], '0,0,0'); p.fillRect(0, 0, W, H)
  g.drawImage(layer, 0, 0)
}
const mixed = sprite(464, 688, () => {})
/** Frame n of a clip. n may fall between two frames; they are mixed, so a changed speed still runs smooth. */
function clip(frames, n) {
  const at = clamp(n, 0, frames.length - 1), i = Math.floor(at), x = mixed.getContext('2d')
  x.globalAlpha = 1; x.drawImage(frames[i], 0, 0)
  if (at > i) { x.globalAlpha = at - i; x.drawImage(frames[i + 1], 0, 0) }
  return mixed
}
/** A prop, h tall, its middle at (x, y). */
function prop(img, x, y, h, { alpha = 1, turn = 0 } = {}) {
  if (alpha <= 0 || h <= 0) return
  const w = (h * img.width) / img.height
  g.save(); g.globalAlpha *= clamp(alpha); g.translate(x, y); g.rotate(turn); g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 30; g.shadowOffsetY = 12; g.drawImage(img, -w / 2, -h / 2, w, h); g.restore()
}

// ── Words ──
const INK = { fire: ['#fff3d6', '#ffc15a', '#f2701c', '#ffad4d'], gold: ['#fffbe2', '#ffd65c', '#f0a51f', '#ffdf83'], red: ['#ffe9e4', '#ff7a5c', '#d02a1a', '#ff6a4c'], ice: ['#ffffff', '#c9edff', '#4fa9ea', '#a5dcff'], green: ['#fbffe9', '#d3f77c', '#52b733', '#a6e660'], violet: ['#ffffff', '#ead9ff', '#9d5cf5', '#d3b2ff'] }
function headline(text, x, y, size, t, { at = 0, ink = 'fire' } = {}) {
  const k = span(t, at, at + 0.2); if (k <= 0) return
  const z = lerp(1.22, 1, outCubic(k)), c = INK[ink]
  g.save(); g.globalAlpha *= clamp(k * 2.5); g.font = `${size}px Anton`; g.textAlign = 'left'; g.textBaseline = 'alphabetic'
  const w = g.measureText(text).width
  g.translate(x + w / 2, y - size * 0.4); g.scale(z, z); g.translate(-w / 2, size * 0.4)
  g.shadowColor = 'rgba(0,0,0,.8)'; g.shadowBlur = size * 0.22; g.shadowOffsetY = size * 0.05
  g.lineJoin = 'round'; g.strokeStyle = 'rgba(12,6,4,.94)'; g.lineWidth = size * 0.13; g.strokeText(text, 0, 0); g.shadowColor = 'transparent'
  const f = g.createLinearGradient(0, -size * 0.92, 0, size * 0.06); c.forEach((col, i) => f.addColorStop([0, 0.42, 0.66, 1][i], col))
  g.fillStyle = f; g.fillText(text, 0, 0); g.restore()
}
function line(text, x, y, t, { at = 0, size = 72 } = {}) {
  const k = outCubic(span(t, at, at + 0.32)); if (k <= 0) return
  g.save(); g.globalAlpha *= k; g.font = `700 ${size}px Archivo`; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.lineJoin = 'round'
  const yy = y + (1 - k) * 30
  g.strokeStyle = 'rgba(10,6,6,.92)'; g.lineWidth = size * 0.2; g.shadowColor = 'rgba(0,0,0,.85)'; g.shadowBlur = 24; g.strokeText(text, x, yy); g.shadowColor = 'transparent'; g.fillStyle = '#fff'; g.fillText(text, x, yy); g.restore()
}
/** Darkness behind the words, from the left and from below, then the corners. */
function shade(left = 0.86, low = 0.6) {
  g.fillStyle = stops(g.createLinearGradient(0, 0, 1240, 0), [[0, left], [0.55, left * 0.72], [1, 0]], '6,4,6'); g.fillRect(0, 0, W, H)
  g.fillStyle = stops(g.createLinearGradient(0, 560, 0, H), [[0, 0], [1, low]], '6,4,6'); g.fillRect(0, 0, W, H)
  g.fillStyle = stops(g.createRadialGradient(W / 2, H / 2, 560, W / 2, H / 2, 1180), [[0, 0], [1, 0.45]], '4,3,4'); g.fillRect(0, 0, W, H)
}
/** Everything paint() draws, knocked by a hit that landed dt seconds ago. */
function shaken(t, dt, size, paint) {
  const s = dt > 0 ? Math.exp(-dt * 7) * size : 0
  g.save(); g.translate(W / 2 + Math.sin(t * 92) * s, H / 2 + Math.cos(t * 79) * s); g.scale(1 + s / 500, 1 + s / 500); g.translate(-W / 2, -H / 2); paint(); g.restore()
}
/** The AF crest and name, which close every film. */
function signature(crest, k) {
  if (k <= 0) return
  g.save(); g.globalAlpha = k; g.drawImage(crest, X, 914, 112, 112); g.font = '72px Anton'; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = '#fff'; g.shadowColor = '#000'; g.shadowBlur = 16; g.fillText('ALLFANTASY', X + 136, 997); g.restore()
}

const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error(`picture did not load: ${src}`)); i.src = src })
const frames = (count) => Promise.all(Array.from({ length: count }, (_, i) => load(`/clip/${String(i + 1).padStart(4, '0')}.jpg`)))
/** A drawing (SVG) painted once at the size the film needs. Redrawing it every frame would be slow, and its own animation would run on wall time. */
const drawn = async (src, h) => { const i = await load(src); return sprite(Math.round((h * i.naturalWidth) / i.naturalHeight), h, (x, w) => x.drawImage(i, 0, 0, w, h)) }

/**
 * cut: scene starts in seconds, plus the beats inside them. render.mjs hands the same list to score.py, so picture
 * and sound cannot drift apart. scenes: [name in cut, painter], in order. art: loads the pictures.
 */
function film({ cut, scenes, art }) {
  const draw = (t) => {
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, W, H)
    let i = scenes.length - 1; while (i > 0 && t < cut[scenes[i][0]]) i--
    const start = cut[scenes[i][0]], last = i + 1 === scenes.length, next = last ? cut.end : cut[scenes[i + 1][0]]
    scenes[i][1](t - start)
    // Cuts dip through black. No white flashes: a film that plays by itself has to be safe for everyone.
    const dark = Math.max(1 - span(t, start, start + (i ? 0.16 : 0.45)), last ? span(t, next - 0.4, next) : span(t, next - 0.1, next))
    if (dark > 0) { g.fillStyle = `rgba(0,0,0,${dark})`; g.fillRect(0, 0, W, H) }
  }
  window.ready = (async () => {
    await Promise.all([document.fonts.load('100px Anton'), document.fonts.load('700 72px Archivo')])
    if (!document.fonts.check('100px Anton') || !document.fonts.check('700 72px Archivo')) throw new Error('fonts did not load')
    await art()
    return cut
  })()
  window.frame = (t, type = 'image/jpeg', q = 0.95) => { draw(t); return canvas.toDataURL(type, q).split(',')[1] }
}
