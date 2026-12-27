/*
 * What the sport intro films and the bracket clips share (hockey, soccer, basketball, football, baseball and
 * bracket.html): the arena, the robot, the
 * draft board, the shot and the cup. Each page brings its colours, its shot and its words, and calls sportFilm().
 *
 * EVERYTHING IN THE PICTURE IS OURS. The films these replaced carried league shields, sponsor boards and real
 * players' names beside invented stats. So the arena is drawn here, its boards say ALLFANTASY and nothing else, the
 * jerseys have no names and no numbers, and the robots are cut out of the old stills with the marks painted out
 * (cut_robots.py).
 */
const FLOOR = 640 // where the stands end and the floor begins
const GOLD = '#ffd76a'
let ART = {}, LOOK = {}

// ── The arena ──
/** Rows of people, darker and smaller the further up they sit, with a lit ribbon between the two tiers. */
function stands(x) {
  const r = rng(77), sky = x.createLinearGradient(0, 0, 0, FLOOR); sky.addColorStop(0, '#02040a'); sky.addColorStop(1, '#0c1730'); x.fillStyle = sky; x.fillRect(0, 0, W, H)
  const shirts = ['#2a63c9', '#2a63c9', '#e9b93c', '#dfe6f2', '#8a94a8', '#3c4a68', '#26324d', LOOK.accent]
  for (let row = 0; row < 50; row++) {
    const k = row / 49, y = lerp(130, FLOOR + 30, k), s = lerp(3, 8.6, k)
    if (y > 318 && y < 392) continue
    for (let px = (row % 2) * s; px < W; px += s * 2.15) {
      if (r() < 0.1) continue
      const at = px + (r() - 0.5) * s, light = lerp(0.2, 0.62, k) * (0.45 + r() * 0.75)
      x.globalAlpha = light; x.fillStyle = shirts[Math.floor(r() * shirts.length)]; x.beginPath(); x.ellipse(at, y + s * 0.9, s * 0.95, s * 0.85, 0, 0, TAU); x.fill()
      x.globalAlpha = light * 0.9; x.fillStyle = ['#e2b594', '#b98360', '#7d5237', '#f0cdb0'][Math.floor(r() * 4)]; x.beginPath(); x.arc(at, y - s * 0.25, s * 0.52, 0, TAU); x.fill()
    }
  }
  x.globalAlpha = 1; board(x, 330, 52, 0.85)
}
/** A lit board, right across the picture: ALLFANTASY, again and again. */
function board(x, y, h, a, back = '#050a18') {
  x.fillStyle = back; x.fillRect(0, y, W, h); x.fillStyle = LOOK.accent; x.globalAlpha = a; x.fillRect(0, y, W, 3); x.fillRect(0, y + h - 3, W, 3)
  x.font = `${h * 0.66}px Anton`; x.textBaseline = 'middle'; x.textAlign = 'center'
  for (let i = 0; i < 7; i++) { x.fillStyle = i % 2 ? LOOK.accent : '#ffffff'; x.fillText('ALLFANTASY', 137 + i * 274, y + h * 0.53) }
  x.globalAlpha = 1
}
/** Lines running away from us to one point, which is all a floor needs to lie flat. */
function lanes(x, count, spread, paint) { for (let i = -count; i <= count; i++) paint(i, (y) => W / 2 + i * spread * (y - FLOOR + 90) / 90) }
const FLOORS = {
  ice(x) {
    const f = x.createLinearGradient(0, FLOOR, 0, H); f.addColorStop(0, '#8fb9d3'); f.addColorStop(0.35, '#b7d7e8'); f.addColorStop(1, '#6f9fc0'); x.fillStyle = f; x.fillRect(0, FLOOR, W, H)
    x.fillStyle = '#b3323b'; x.fillRect(0, FLOOR + 118, W, 9); x.fillStyle = '#2b62b8'; x.fillRect(0, FLOOR + 330, W, 40)
    const r = rng(5); x.strokeStyle = 'rgba(255,255,255,.35)' // skate marks
    for (let i = 0; i < 150; i++) { const y = FLOOR + 14 + r() ** 1.6 * 420, px = r() * W, l = 20 + r() * 170; x.lineWidth = 0.6 + r() * 1.6; x.beginPath(); x.moveTo(px, y); x.quadraticCurveTo(px + l / 2, y + (r() - 0.5) * 34, px + l, y + (r() - 0.5) * 24); x.stroke() }
    // The boards, a gold strip at the ice, and the glass above them.
    x.fillStyle = '#e8eef5'; x.fillRect(0, FLOOR - 74, W, 74); board(x, FLOOR - 66, 46, 0.95, '#0a1734'); x.fillStyle = '#e7b43a'; x.fillRect(0, FLOOR - 13, W, 13)
    x.fillStyle = 'rgba(190,225,250,.1)'; x.fillRect(0, FLOOR - 210, W, 136); x.fillStyle = 'rgba(225,242,255,.4)'; for (let i = 0; i < 13; i++) x.fillRect(40 + i * 154, FLOOR - 210, 4, 136); x.fillRect(0, FLOOR - 212, W, 3)
  },
  grass(x) {
    const f = x.createLinearGradient(0, FLOOR, 0, H); f.addColorStop(0, '#1f6b2c'); f.addColorStop(0.5, '#2f8a37'); f.addColorStop(1, '#1c5f27'); x.fillStyle = f; x.fillRect(0, FLOOR, W, H)
    x.fillStyle = 'rgba(190,255,150,.13)'; lanes(x, 14, 74, (i, at) => { if (i % 2) return; const w = 74 / 90; x.beginPath(); x.moveTo(at(FLOOR), FLOOR); x.lineTo(at(FLOOR) + 90 * w, FLOOR); x.lineTo(at(H) + (H - FLOOR + 90) * w, H); x.lineTo(at(H), H); x.fill() })
    const r = rng(9); for (let i = 0; i < 5200; i++) { const k = r(), y = FLOOR + k ** 1.4 * 440; x.fillStyle = r() < 0.5 ? 'rgba(10,50,16,.35)' : 'rgba(150,225,110,.22)'; x.fillRect(r() * W, y, 1.4, 2 + k * 9) }
    board(x, FLOOR - 62, 62, 0.95)
  },
  wood(x) {
    const f = x.createLinearGradient(0, FLOOR, 0, H); f.addColorStop(0, '#8d5a2b'); f.addColorStop(0.4, '#c58a4b'); f.addColorStop(1, '#8a5423'); x.fillStyle = f; x.fillRect(0, FLOOR, W, H)
    const r = rng(3); lanes(x, 60, 17, (i, at) => { x.fillStyle = `rgba(${r() < 0.5 ? '60,28,6' : '255,214,150'},${0.05 + r() * 0.13})`; x.beginPath(); x.moveTo(at(FLOOR), FLOOR); x.lineTo(at(FLOOR) + 17, FLOOR); x.lineTo(at(H) + 17 * (H - FLOOR + 90) / 90, H); x.lineTo(at(H), H); x.fill() })
    x.strokeStyle = 'rgba(50,24,6,.4)'; x.lineWidth = 1.2; lanes(x, 60, 17, (i, at) => { x.beginPath(); x.moveTo(at(FLOOR), FLOOR); x.lineTo(at(H), H); x.stroke() })
    board(x, FLOOR - 62, 62, 0.95)
  },
  /** The end of a football field. on() lays a point of it, feet across and feet from us, on the picture. */
  gridiron(x) {
    const on = (across, far) => [HERO + (3054 * across) / far, 560 + 33600 / far], END = 148.7, GOAL = END - 30
    const strip = (a0, a1, f0, f1, color) => { x.fillStyle = color; x.beginPath(); [[a0, f0], [a1, f0], [a1, f1], [a0, f1]].forEach((p, i) => (i ? x.lineTo(...on(...p)) : x.moveTo(...on(...p)))); x.fill() }
    const f = x.createLinearGradient(0, FLOOR, 0, H), chalk = 'rgba(255,255,255,.88)'; f.addColorStop(0, '#1b5a2c'); f.addColorStop(0.5, '#2f8238'); f.addColorStop(1, '#1f6529'); x.fillStyle = f; x.fillRect(0, FLOOR, W, H)
    for (let far = GOAL; far > 30; far -= 30) strip(-900, 900, far, far - 15, 'rgba(190,255,150,.11)')
    // The end zone, with our name lying flat on it: each row of the letters goes where that row of the grass is.
    strip(-900, 900, END, GOAL, '#3c1f86')
    const name = sprite(1400, 260, (n) => { n.font = '250px Anton'; n.textAlign = 'center'; n.textBaseline = 'middle'; n.fillStyle = '#f4ecff'; n.fillText('ALLFANTASY', 700, 140) })
    for (let y = Math.ceil(on(0, END - 4)[1]); y < on(0, GOAL + 4)[1]; y++) { const far = 33600 / (y - 560), wide = (3054 * 58) / far; x.drawImage(name, 0, clamp((END - 4 - far) / 22) * 258, 1400, 2, HERO - wide / 2, y, wide, 1) }
    const r = rng(9); for (let i = 0; i < 5200; i++) { const k = r(), y = FLOOR + k ** 1.4 * 440; x.fillStyle = r() < 0.5 ? 'rgba(10,40,16,.35)' : 'rgba(190,235,150,.18)'; x.fillRect(r() * W, y, 1.4, 2 + k * 9) }
    strip(-900, 900, END + 4, END, chalk); for (let far = GOAL; far > 40; far -= 15) strip(-900, 900, far, far - 0.7, chalk) // a line every five yards
    for (let far = GOAL - 3; far > 40; far -= 3) for (const s of [-1, 1]) strip(s * 9.2, s * 11.2, far, far - 0.4, chalk) // and a mark for every yard between
    x.fillStyle = '#150b33'; x.fillRect(0, FLOOR - 66, W, 66); board(x, FLOOR - 62, 58, 0.95, '#120a2c')
  },
  /** A ballpark, from behind the plate. on() lays a point of the field, feet across and feet out, on the picture. */
  diamond(x) {
    const on = (across, out) => { const far = out + 75; return [HERO + (1500 * across) / far, 560 + 33600 / far] }
    const area = (points, color) => { x.fillStyle = color; x.beginPath(); points.forEach((p, i) => (i ? x.lineTo(...on(...p)) : x.moveTo(...on(...p)))); x.closePath(); x.fill() }
    const strip = (a0, a1, o0, o1, color) => area([[a0, o0], [a1, o0], [a1, o1], [a0, o1]], color)
    const disc = (a, o, r, color) => area(Array.from({ length: 60 }, (_, i) => [a + r * Math.cos((i / 60) * TAU), Math.max(-20, o + r * Math.sin((i / 60) * TAU))]), color)
    const f = x.createLinearGradient(0, FLOOR, 0, H), dirt = '#a9683c', chalk = 'rgba(255,255,255,.88)'; f.addColorStop(0, '#1d6330'); f.addColorStop(0.4, '#2f8a3f'); f.addColorStop(1, '#246f33'); x.fillStyle = f; x.fillRect(0, FLOOR, W, H)
    for (let a = -900; a < 900; a += 60) strip(a, a + 30, -20, 345, 'rgba(200,255,170,.1)') // mown both ways
    for (let o = 100; o < 330; o += 50) strip(-900, 900, o, o + 25, 'rgba(8,44,18,.16)')
    strip(-1200, 1200, 312, 345, '#8f5a35'); disc(0, 60, 95, dirt); strip(-150, 150, -20, 4, dirt); disc(0, 0, 20, dirt)
    area([[0, 13], [55, 66], [0, 119], [-55, 66]], '#2f8a3f'); disc(0, 60, 9, '#b87546')
    const r = rng(7); for (let i = 0; i < 2600; i++) { const k = r(), y = FLOOR + 8 + k ** 1.4 * 430; x.fillStyle = r() < 0.5 ? 'rgba(20,20,10,.2)' : 'rgba(255,240,200,.12)'; x.fillRect(r() * W, y, 2, 1 + k * 4) }
    for (const s of [-1, 1]) {
      area([[0, 0], [s * 345, 345], [s * 349, 345], [s * 1.2, 0]], chalk); disc(s * 63.6, 63.6, 1.7, '#fff')
      for (const a of [2.6, 6.6]) strip(s * a, s * (a + 0.4), -4, 5, chalk); for (const o of [-4, 4.4]) strip(s * 2.6, s * 7, o, o + 0.6, chalk)
    }
    disc(0, 127, 1.7, '#fff'); strip(-1, 1, 60, 60.8, '#fff'); area([[-1.1, 1.6], [1.1, 1.6], [1.1, 0.6], [0, -0.6], [-1.1, 0.6]], '#fff')
    x.fillStyle = '#0c3324'; x.fillRect(0, FLOOR - 84, W, 84); board(x, FLOOR - 72, 54, 0.95, '#0a2a1e'); x.fillStyle = '#f0c544'; x.fillRect(0, FLOOR - 88, W, 8) // the wall, and the yellow line on top of it
  },
}
const LAMPS = [270, 720, 1200, 1650]
/** What one bank of lamps throws: a soft cone, leaning to the middle of the floor. Painted once, at a quarter size. */
const beam = (px) => sprite(W / 4, H / 4, (x) => {
  const lean = (W / 2 - px) * 0.35; x.scale(0.25, 0.25); x.filter = 'blur(11px)'
  x.fillStyle = stops(x.createLinearGradient(px, 60, px + lean, 940), [[0, 0.5], [0.4, 0.17], [1, 0]], LOOK.beam); x.beginPath(); x.moveTo(px - 96, 70); x.lineTo(px + 96, 70); x.lineTo(px + lean + 380, 940); x.lineTo(px + lean - 380, 940); x.fill()
})
function arena(blur) {
  const flat = sprite(W, H, stands)
  return sprite(W, H, (x) => {
    if (blur) x.filter = `blur(${blur}px)`
    const bowl = sprite(W, H, (b) => {
      for (let i = 0; i < W; i += 4) b.drawImage(flat, i, 0, 4, H, i, -46 * ((i - W / 2) / (W / 2)) ** 2, 4, H) // the stands curve round us
      b.fillStyle = '#04070f'; b.fillRect(0, 0, W, 60); FLOORS[LOOK.floor](b)
      b.globalCompositeOperation = 'lighter' // light on the floor
      for (const px of LAMPS) { b.fillStyle = stops(b.createRadialGradient(px, FLOOR + 190, 0, px, FLOOR + 190, 420), [[0, 0.17], [1, 0]], '255,255,255'); b.fillRect(0, FLOOR, W, H) }
    })
    x.drawImage(bowl, 0, 0)
  })
}
/** The lamps and what they throw, each bank as bright as its own k. */
function lamps(on, a = 1) {
  g.save(); g.globalCompositeOperation = 'lighter'
  LAMPS.forEach((px, i) => {
    const k = on[i] * a; if (k <= 0) return
    g.globalAlpha = Math.min(1, k * 0.66); g.drawImage(ART.beams[i], 0, 0, W, H)
  })
  g.restore()
  LAMPS.forEach((px, i) => {
    g.fillStyle = '#0a0f1c'; g.fillRect(px - 104, 44, 208, 58)
    for (let j = 0; j < 12; j++) { g.fillStyle = `rgba(255,252,240,${0.12 + 0.88 * clamp(on[i])})`; g.beginPath(); g.arc(px - 85 + (j % 6) * 34, 60 + Math.floor(j / 6) * 27, 10, 0, TAU); g.fill() }
    glow(px, 72, 230, 0.5 * on[i] * a, 'gold')
  })
}
/** The arena behind everything else: slowly closer, and as dark as the scene wants it. */
function place(t, { img = ART.far, dark = 0.4, z = 1.03, on = [1, 1, 1, 1] } = {}) {
  backdrop(img, z + t * 0.012, 0.5, 0.45, W / 2, H * 0.45); g.fillStyle = `rgba(3,6,14,${dark})`; g.fillRect(0, 0, W, H); lamps(on, 1 - dark * 0.7)
}

// ── The robot ──
/** The sport's robot, h tall with his top at y. lit 0 is a shape in the dark, 1 is full light; eyes work on their own. */
function robot(t, { x = HERO, y = 64, h = 1240, lit = 1, eyes = 1 } = {}) {
  const img = ART.robot, s = h / img.height, w = img.width * s, left = x - w / 2, top = y + Math.sin(t * 1.7) * 3
  glow(x, y + h * 0.36, 700, 0.5 * lit, LOOK.glow)
  g.save(); g.shadowColor = 'rgba(0,0,0,.7)'; g.shadowBlur = 50; g.drawImage(ART.shape, left, top, w, h); g.restore()
  g.save(); g.globalAlpha = clamp(lit); g.drawImage(img, left, top, w, h); g.restore()
  for (const [ex, ey] of LOOK.eyes) { glow(left + ex * s, top + ey * s, 34 * s * (1 + 0.07 * Math.sin(t * 9)) * eyes, 0.5 * eyes, 'gold') }
}

// ── The draft board ──
const KITS = [['#1d4fb8', '#ffcf4a'], ['#b3202c', '#ffffff'], ['#0f7a5a', '#d9fbe9'], ['#5b2a9b', '#e3d2ff'], ['#262b36', '#ff8a2b'], ['#0d8aa8', '#ffffff']]
const CUTS = {
  pads: [[-0.12, -0.42], [-0.33, -0.4], [-0.5, -0.12], [-0.38, 0], [-0.26, -0.12], [-0.24, 0.44]],
  long: [[-0.13, -0.42], [-0.29, -0.36], [-0.49, 0.2], [-0.35, 0.26], [-0.25, -0.02], [-0.27, 0.44]],
  short: [[-0.12, -0.43], [-0.28, -0.37], [-0.47, -0.1], [-0.35, 0], [-0.25, -0.1], [-0.25, 0.44]],
  button: [[-0.11, -0.43], [-0.28, -0.37], [-0.47, -0.08], [-0.35, 0.02], [-0.25, -0.1], [-0.25, 0.44]],
  tank: [[-0.13, -0.44], [-0.22, -0.44], [-0.19, -0.24], [-0.21, -0.12], [-0.27, -0.06], [-0.27, 0.44]],
}
/** A shirt with nobody's name on it, s tall, its middle at (0, 0). */
function shirt(s, [cloth, trim]) {
  const half = CUTS[LOOK.shirt], tank = LOOK.shirt === 'tank'
  const outline = () => { g.beginPath(); half.forEach(([a, b], i) => (i ? g.lineTo(a * s, b * s) : g.moveTo(a * s, b * s))); [...half].reverse().forEach(([a, b]) => g.lineTo(-a * s, b * s)); g.quadraticCurveTo(0, (tank ? -0.12 : -0.27) * s, half[0][0] * s, half[0][1] * s); g.closePath() }
  g.save(); g.lineJoin = 'round'; outline(); g.fillStyle = cloth; g.fill(); g.clip()
  g.fillStyle = trim
  if (LOOK.shirt === 'long') { g.fillRect(-s, 0.27 * s, s * 2, 0.05 * s); g.fillRect(-s, 0.35 * s, s * 2, 0.03 * s); for (const side of [-1, 1]) { g.save(); g.scale(side, 1); g.translate(-0.42 * s, 0.09 * s); g.rotate(0.38); g.fillRect(-0.12 * s, 0, 0.26 * s, 0.05 * s); g.fillRect(-0.12 * s, 0.08 * s, 0.26 * s, 0.025 * s); g.restore() } }
  else if (tank) for (const side of [-1, 1]) g.fillRect(side * 0.245 * s - 0.03 * s, -0.1 * s, 0.06 * s, s)
  else for (const side of [-1, 1]) { g.save(); g.scale(side, 1); g.translate(-0.43 * s, -0.09 * s); g.rotate(0.68); g.fillRect(-0.05 * s, -0.02 * s, 0.24 * s, 0.045 * s); g.restore() }
  if (LOOK.shirt === 'button') { for (const x of [-0.045, 0.03]) g.fillRect(x * s, -0.4 * s, 0.015 * s, s); for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(0, (-0.2 + i * 0.115) * s, 0.011 * s, 0, TAU); g.fill() } }
  const fold = g.createLinearGradient(-0.3 * s, 0, 0.3 * s, 0); stops(fold, [[0, 0.34], [0.3, 0], [0.62, 0], [1, 0.4]], '0,0,0'); g.fillStyle = fold; g.fillRect(-s, -s, s * 2, s * 2)
  const shine = g.createLinearGradient(0, -0.4 * s, 0, 0.4 * s); stops(shine, [[0, 0.22], [0.5, 0]], '255,255,255'); g.fillStyle = shine; g.fillRect(-s, -s, s * 2, s * 2)
  const [sx, sy, big] = LOOK.shirt === 'button' ? [0.135, -0.09, 0.62] : [0, 0.1, 1] // the star, beside the buttons or in the middle
  g.fillStyle = trim; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, d = (i % 2 ? 0.042 : 0.1) * s * big; g.lineTo(sx * s + Math.cos(a) * d, sy * s + Math.sin(a) * d) } g.fill()
  g.restore(); outline(); g.strokeStyle = trim; g.lineWidth = s * 0.018; g.stroke()
}
function card(x, y, h, turn, kit, { alpha = 1, shine = 0 } = {}) {
  if (alpha <= 0 || h <= 0) return
  const w = h * 0.7
  g.save(); g.globalAlpha *= clamp(alpha); g.translate(x, y); g.rotate(turn); g.shadowColor = 'rgba(0,0,0,.7)'; g.shadowBlur = 34; g.shadowOffsetY = 14
  const f = g.createLinearGradient(0, -h / 2, 0, h / 2); f.addColorStop(0, '#f6f8fc'); f.addColorStop(0.7, '#c3cddd'); f.addColorStop(1, '#8794ab'); g.fillStyle = f; g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, h * 0.06); g.fill(); g.shadowColor = 'transparent'
  g.fillStyle = '#0c1630'; g.beginPath(); g.roundRect(-w / 2 + h * 0.035, -h / 2 + h * 0.035, w - h * 0.07, h * 0.8, h * 0.04); g.fill()
  g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha *= 0.5; g.drawImage(GLOW[LOOK.glow], -w * 0.6, -h * 0.55, w * 1.2, h * 0.95); g.restore()
  g.save(); g.translate(0, -h * 0.055); shirt(h * { long: 0.61, short: 0.65, button: 0.65, tank: 0.76, pads: 0.61 }[LOOK.shirt], kit); g.restore()
  g.fillStyle = '#33415f'; g.beginPath(); g.roundRect(-w * 0.32, h * 0.385, w * 0.64, h * 0.045, h * 0.02); g.fill()
  g.lineWidth = h * 0.018; g.strokeStyle = shine > 0 ? `rgba(255,215,106,${clamp(shine)})` : LOOK.accent; g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, h * 0.06); g.stroke(); g.restore()
}
const SLOTS = [[1130, 330], [1395, 330], [1660, 330], [1130, 712], [1395, 712], [1660, 712]]
/** Six picks land one after another. The gap and the first landing are in the page's cut, so each one has its sound. */
function draftBoard(t, { card: first, each }) {
  const last = first + each * 5, full = t - last - 0.12
  SLOTS.forEach(([x, y], i) => {
    g.save(); g.globalAlpha = 0.75 * span(t, 0.05, 0.3); g.setLineDash([18, 13]); g.lineWidth = 4; g.strokeStyle = LOOK.accent; g.fillStyle = 'rgba(8,15,34,.62)'; g.beginPath(); g.roundRect(x - 121, y - 173, 242, 346, 21); g.fill(); g.stroke(); g.restore()
    const land = first + i * each, k = span(t, land - 0.34, land), since = t - land
    if (k <= 0) return
    const e = k ** 1.7, drop = since > 0 ? 1 + 0.07 * Math.exp(-since * 9) * Math.cos(since * 26) : lerp(1.7, 1.07, e), pop = full > 0 ? 1 + 0.045 * Math.exp(-full * 5) : 1
    card(lerp(1395 + (x - 1395) * 0.3, x, e), lerp(1420, y, e), 346 * drop * pop, lerp((i % 3 - 1) * 0.5 + 0.25, 0, e), KITS[i], { shine: full > 0 ? Math.exp(-full * 0.7) : 0 })
    burst(x, y + 120, since, 26, 420, 61 + i, LOOK.accent)
  })
  if (full > 0) glow(HERO, 524, 900, 0.5 * Math.exp(-full * 2.4), 'gold')
}

// ── The bracket ──
/** Sixteen teams, as shirts: nobody's name, and no real team's or country's. */
const TEAMS = [...KITS, ['#e8ecf4', '#1d3a8a'], ['#f0b429', '#0d2b5c'], ['#9b1c4d', '#ffd9e6'], ['#14532d', '#ffe27a'], ['#0f172a', '#7dd3fc'], ['#d9481c', '#fff1e6'], ['#3b5bdb', '#ffffff'], ['#6b4226', '#ffe8c7'], ['#087f8c', '#ffd166'], ['#7c3aed', '#fef08a']]
/**
 * Eight teams playing down to one. x is the middle of the first column and step the way to the next one (minus runs
 * right to left); first is where in TEAMS the eight start. picks[r][m] is who wins match m of round r, 0 to 7, and
 * lands(r, m) is when he gets there.
 */
function bracketArm(t, { x, step, top, tall, h = 84, first = 0, picks, lands }) {
  const w = h * 1.36, way = Math.sign(step), spot = (r, i) => [x + step * r, top + (tall / 8) * 2 ** r * (i + 0.5)]
  const who = (r, i) => (r ? picks[r - 1][i] : i), wins = (r, i) => picks[r]?.[i >> 1] === who(r, i)
  /** The line from slot i of round r to the slot his winner takes, trim short of the middle of both, and the point k of the way along it. */
  const path = (r, i, trim = 0) => { const [ax, ay] = spot(r, i), [bx, by] = spot(r + 1, i >> 1), mid = (ax + bx) / 2; return [[ax + trim * way, ay], [mid, ay], [mid, by], [bx - trim * way, by]] }
  const along = (p, k) => {
    const long = p.slice(1).map(([a, b], i) => Math.hypot(a - p[i][0], b - p[i][1])); let left = k * long.reduce((a, b) => a + b)
    for (let i = 0; ; i++) { if (left <= long[i] || i === 2) { const q = clamp(left / long[i]); return [lerp(p[i][0], p[i + 1][0], q), lerp(p[i][1], p[i + 1][1], q)] } left -= long[i] }
  }
  const wire = (r, i, ink, wide) => { g.strokeStyle = ink; g.lineWidth = wide; g.beginPath(); path(r, i, w / 2).forEach(([a, b], j) => (j ? g.lineTo(a, b) : g.moveTo(a, b))); g.stroke() }
  const chip = (cx, cy, team, a, gold) => {
    if (a <= 0) return
    g.save(); g.globalAlpha *= clamp(a); g.translate(cx, cy); g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 18; g.shadowOffsetY = 7
    const f = g.createLinearGradient(0, -h / 2, 0, h / 2); f.addColorStop(0, '#1b2a4d'); f.addColorStop(1, '#0a1328'); g.fillStyle = f; g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, h * 0.17); g.fill(); g.shadowColor = 'transparent'
    g.lineWidth = gold ? 5 : 3; g.strokeStyle = gold ? GOLD : LOOK.accent; g.stroke(); shirt(h * (LOOK.shirt === 'long' ? 0.94 : 1), TEAMS[first + team]); g.restore()
  }
  const inn = (r, i) => { const at = 0.1 + r * 0.06 + (i / 2 ** (3 - r)) * 0.2; return span(t, at, at + 0.3) }
  const each = (paint) => { for (let r = 0; r < 4; r++) for (let i = 0; i < 2 ** (3 - r); i++) paint(r, i) }
  g.save(); g.lineJoin = 'round'
  each((r, i) => { if (r < 3) { g.globalAlpha = 0.45 * inn(r, i); wire(r, i, LOOK.accent, 4) } })
  each((r, i) => { // the empty slots
    if (!r) return
    const [cx, cy] = spot(r, i); g.globalAlpha = 0.8 * inn(r, i); g.fillStyle = 'rgba(8,15,34,.92)'; g.strokeStyle = LOOK.accent; g.lineWidth = 3; g.setLineDash([11, 9]); g.beginPath(); g.roundRect(cx - w / 2, cy - h / 2, w, h, h * 0.17); g.fill(); g.stroke(); g.setLineDash([])
  })
  g.globalAlpha = 1; each((r, i) => { if (r < 3 && wins(r, i) && t > lands(r, i >> 1)) wire(r, i, GOLD, 7) })
  each((r, i) => {
    const [cx, cy] = spot(r, i), out = r < 3 ? span(t, lands(r, i >> 1) - 0.1, lands(r, i >> 1) + 0.25) : 0
    if (!r || t >= lands(r - 1, i)) chip(cx, cy, who(r, i), (r ? 1 : inn(0, i)) * (wins(r, i) ? 1 : 1 - 0.68 * out), r > 0 || (wins(r, i) && out > 0))
  })
  for (let r = 0; r < 3; r++) for (let m = 0; m < 2 ** (2 - r); m++) { // whoever is on his way, over everything else
    const at = lands(r, m), k = span(t, at - 0.32, at), i = [2 * m, 2 * m + 1].find((n) => wins(r, n)), [bx, by] = spot(r + 1, m)
    if (k > 0 && t < at) chip(...along(path(r, i), inOut(k)), who(r, i), 1, true)
    burst(bx - way * w * 0.3, by, t - at, 12 + r * 8, 260 + r * 90, 131 + r * 17 + m, GOLD); glow(bx, by, 150 + r * 40, t > at ? 0.55 * Math.exp(-(t - at) * 3) : 0, 'gold')
  }
  g.restore()
}

// ── Balls. Lit point by point, so the seams turn with the ball. ──
const PHI = (1 + Math.sqrt(5)) / 2, unit = (v) => { const n = Math.hypot(...v); return v.map((c) => c / n) }
const PANELS = (() => {
  const five = [], six = [], signs = [-1, 1]
  for (const a of signs) for (const b of signs) { five.push([0, a, b * PHI], [a, b * PHI, 0], [b * PHI, 0, a]); six.push([0, a / PHI, b * PHI], [a / PHI, b * PHI, 0], [b * PHI, 0, a / PHI]); for (const c of signs) six.push([a, b, c]) }
  return [...five.map((v) => [...unit(v).map((c) => c / 2.3274), 1]), ...six.map((v) => [...unit(v).map((c) => c / 2.2673), 0])]
})()
/** The one seam of a baseball, as points on it, each with how far along it is. */
const SEAM = Array.from({ length: 216 }, (_, i) => { const a = (i / 216) * TAU; return [...unit([0.72 * Math.cos(a) + 0.28 * Math.cos(3 * a), 0.72 * Math.sin(a) - 0.28 * Math.sin(3 * a), 2 * Math.sqrt(0.72 * 0.28) * Math.sin(2 * a)]), i] })
const SKINS = {
  baseball(x, y, z) {
    let best = -9, near = SEAM[0]
    for (const p of SEAM) { const d = x * p[0] + y * p[1] + z * p[2]; if (d > best) { best = d; near = p } }
    // The seam, and stitches that lean the same way on both sides of it, so each pair makes a V.
    const off = Math.acos(Math.min(1, best)), next = SEAM[(near[3] + 1) % 216], way = unit([next[0] - near[0], next[1] - near[1], next[2] - near[2]])
    const at = near[3] + (x * way[0] + y * way[1] + z * way[2]) * 34.4 - off * 26, stitch = off > 0.03 && off < 0.15 && ((at % 6) + 6) % 6 < 2.1 ? 1 : 0, red = Math.max(stitch, clamp((0.018 - off) / 0.01) * 0.55)
    return [lerp(243, 206, red), lerp(239, 38, red), lerp(228, 40, red)]
  },
  soccer(x, y, z) {
    let best = -9, next = -9, dark = 0
    for (const p of PANELS) { const d = x * p[0] + y * p[1] + z * p[2]; if (d > best) { next = best; best = d; dark = p[3] } else if (d > next) next = d }
    const seam = clamp((best - next) / 0.006), tone = dark ? 28 : 238
    return [tone * lerp(0.42, 1, seam), tone * lerp(0.42, 1, seam), (dark ? 38 : 242) * lerp(0.42, 1, seam)]
  },
  basketball(x, y, z) {
    const d = Math.min(Math.abs(x), Math.abs(y), Math.abs(Math.sqrt(0.2 + 0.55 * y * y) - Math.abs(x)) * 0.85), seam = clamp((d - 0.016) / 0.014), grain = 1 + 0.07 * Math.sin(x * 95) * Math.sin(y * 95) * Math.sin(z * 95)
    return [lerp(30, 214, seam) * grain, lerp(18, 104, seam) * grain, lerp(14, 42, seam) * grain]
  },
}
const round = sprite(320, 320, () => {})
/** A ball of radius r at (x, y), turned by a round a sideways axis and by b round the upright one. */
function ball(skin, x, y, r, a, b, alpha = 1) {
  const n = clamp(Math.ceil(r * 2), 24, 320), c = round.getContext('2d'), px = c.createImageData(n, n), d = px.data
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), paint = SKINS[skin]
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n * 2 - 1, v = (j + 0.5) / n * 2 - 1, q = u * u + v * v, at = (j * n + i) * 4
    if (q > 1) continue
    const w = Math.sqrt(1 - q), v1 = v * ca - w * sa, w1 = v * sa + w * ca, u2 = u * cb + w1 * sb, w2 = -u * sb + w1 * cb
    const light = clamp(-0.42 * u - 0.62 * v + 0.66 * w), shine = clamp(-0.3 * u - 0.5 * v + 0.81 * w) ** 26 * 90, [R, G, B] = paint(u2, v1, w2), lit = 0.2 + 0.86 * light
    d[at] = R * lit + shine; d[at + 1] = G * lit + shine; d[at + 2] = B * lit + shine * 0.95; d[at + 3] = 255 * clamp((1 - Math.sqrt(q)) * n / 2)
  }
  c.clearRect(0, 0, 320, 320); c.putImageData(px, 0, 0)
  g.save(); g.globalAlpha *= clamp(alpha); g.drawImage(round, 0, 0, n, n, x - r, y - r, r * 2, r * 2); g.restore()
}
const leather = sprite(420, 420, () => {})
/** A football, r from its middle to its tip, tumbling end over end: a turns the tip away from us, roll turns the laces. */
function football(x, y, r, a, roll) {
  const n = clamp(Math.ceil(r * 2), 28, 420), c = leather.getContext('2d'), px = c.createImageData(n, n), d = px.data
  const A = unit([0.2, -Math.cos(a), Math.sin(a)]), B = unit([1 - A[0] * A[0], -A[0] * A[1], -A[0] * A[2]]), C = [A[1] * B[2] - A[2] * B[1], A[2] * B[0] - A[0] * B[2], A[0] * B[1] - A[1] * B[0]]
  const fat = 0.58, arc = (1 + fat * fat) / (2 * fat), dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2], half = (s) => Math.sqrt(arc * arc - s * s) - arc + fat
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n * 2 - 1, v = (j + 0.5) / n * 2 - 1, q = u * u + v * v, at = (j * n + i) * 4
    if (q > 1) continue
    // Walk in from the front until we are inside the ball, then close in on its skin.
    const off = (w) => { const s = u * A[0] + v * A[1] + w * A[2]; return Math.sqrt(Math.max(0, q + w * w - s * s)) - half(clamp(s, -1, 1)) }
    const deep = Math.sqrt(1 - q); let w = deep, near = 9, best = deep, out = deep
    for (let k = 0; k <= 22; k++) { w = lerp(deep, -deep, k / 22); const o = off(w); if (o < near) { near = o; best = w } if (o < 0) break; out = w }
    if (near < 0) { let inside = best; for (let k = 0; k < 7; k++) { const m = (out + inside) / 2; if (off(m) < 0) inside = m; else out = m } best = inside }
    const cover = near < 0 ? 1 : clamp(1 - near * n * 0.5); if (!cover) continue
    const p = [u, v, best], s = clamp(dot(p, A), -1, 1), b = dot(p, B), e = dot(p, C), R = Math.hypot(b, e) || 1, lean = s / Math.sqrt(arc * arc - s * s)
    const N = unit([(b * B[0] + e * C[0]) / R + lean * A[0], (b * B[1] + e * C[1]) / R + lean * A[1], (b * B[2] + e * C[2]) / R + lean * A[2]])
    let turn = Math.atan2(e, b) + roll; turn -= TAU * Math.round(turn / TAU); const side = Math.abs(turn) * R, along = Math.abs(s)
    const lace = along < 0.31 && (side < 0.022 || (side < 0.095 && Math.abs(((along + 0.0375) % 0.075) - 0.0375) < 0.013)), stripe = along > 0.6 && along < 0.7
    const seam = Math.min(Math.abs(Math.abs(turn) - Math.PI / 2), Math.PI - Math.abs(turn)) * R < 0.012, grain = 1 + 0.1 * Math.sin(s * 120) * Math.sin(turn * 46)
    const [r0, g0, b0] = lace || stripe ? [246, 243, 236] : seam ? [58, 24, 10] : [158 * grain, 78 * grain, 36 * grain]
    const light = 0.2 + 0.92 * clamp(-0.42 * N[0] - 0.62 * N[1] + 0.66 * N[2]), shine = clamp(-0.3 * N[0] - 0.5 * N[1] + 0.81 * N[2]) ** 22 * 62
    d[at] = r0 * light + shine; d[at + 1] = g0 * light + shine; d[at + 2] = b0 * light + shine; d[at + 3] = 255 * cover
  }
  c.clearRect(0, 0, 420, 420); c.putImageData(px, 0, 0); g.drawImage(leather, 0, 0, n, n, x - r, y - r, r * 2, r * 2)
}
/** A puck, r across its half, tipped by lean (0 flat on the ice, 1 face on). */
function puck(x, y, r, lean, turn) {
  const ry = r * lerp(0.3, 0.94, lean), deep = r * 0.42 * (1 - lean * 0.75)
  g.save(); g.translate(x, y); g.rotate(turn); const side = g.createLinearGradient(-r, 0, r, 0); side.addColorStop(0, '#0a0c10'); side.addColorStop(0.3, '#4b5563'); side.addColorStop(0.55, '#181c23'); side.addColorStop(1, '#050608')
  g.fillStyle = side; g.beginPath(); g.ellipse(0, deep, r, ry, 0, 0, Math.PI); g.lineTo(-r, 0); g.ellipse(0, 0, r, ry, 0, Math.PI, 0, true); g.closePath(); g.fill()
  const top = g.createLinearGradient(-r, -ry, r, ry); top.addColorStop(0, '#48515e'); top.addColorStop(0.5, '#1b1f27'); top.addColorStop(1, '#0d1015'); g.fillStyle = top; g.beginPath(); g.ellipse(0, 0, r, ry, 0, 0, TAU); g.fill()
  g.strokeStyle = 'rgba(190,220,245,.55)'; g.lineWidth = r * 0.04; g.stroke(); g.strokeStyle = GOLD; g.lineWidth = r * 0.055; g.beginPath(); g.ellipse(0, 0, r * 0.66, ry * 0.66, 0, 0, TAU); g.stroke(); g.restore()
}

// ── The shot ──
/** Where something flying from a to b is at p, 0 to 1. It gets smaller as it goes, the way things do when they leave us. */
const FAR = 3.6, EYE = [HERO, 540]
function flight(p, a, b, { curl = 0, lift = 0 } = {}) {
  const z = lerp(1, FAR, p), at = (i, bend) => EYE[i] + (lerp(a[i] - EYE[i], (b[i] - EYE[i]) * FAR, p) + bend * Math.sin(p * Math.PI)) / z
  return { x: at(0, curl), y: at(1, -lift), size: 1 / z }
}
/** A goal: posts, bar and net. push moves the net where the shot hits it: { at: [x, y], by: [dx, dy] }. */
function goal({ x0, x1, y0, y1, deep, tube, color, shade: under, round: bend }, push, inside) {
  const bx0 = x0 + deep, bx1 = x1 - deep, by0 = y0 + deep * 0.5, by1 = y1 - deep * 0.42
  const P = (u, v) => { const x = lerp(bx0, bx1, u), y = lerp(by0, by1, v), k = Math.exp(-((x - push.at[0]) ** 2 + (y - push.at[1]) ** 2) / 15000); return [x + push.by[0] * k, y + push.by[1] * k] }
  const thread = (points) => { g.beginPath(); points.forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b))); g.stroke() }
  g.save(); g.fillStyle = 'rgba(4,8,18,.34)'; g.fillRect(x0, y0, x1 - x0, y1 - y0); g.strokeStyle = 'rgba(235,243,252,.62)'; g.lineWidth = 2.2; g.lineJoin = 'round'
  const across = Math.round((bx1 - bx0) / 23), down = Math.round((by1 - by0) / 23)
  for (let i = 0; i <= across; i++) { thread(Array.from({ length: 17 }, (_, j) => P(i / across, j / 16))); thread([[lerp(x0, x1, i / across), y0], P(i / across, 0)]) }
  for (let j = 0; j <= down; j++) { thread(Array.from({ length: 33 }, (_, i) => P(i / 32, j / down))); for (const [x, u] of [[x0, 0], [x1, 1]]) thread([[x, lerp(y0, y1, j / down)], P(u, j / down)]) }
  for (let i = 1; i < 4; i++) for (const [x, u] of [[x0, 0], [x1, 1]]) thread([[lerp(x, u ? bx1 : bx0, i / 4), lerp(y0, by0, i / 4)], [lerp(x, u ? bx1 : bx0, i / 4), lerp(y1, by1, i / 4)]])
  g.restore(); inside()
  const frame = () => { g.beginPath(); g.moveTo(x0, y1); g.lineTo(x0, y0 + bend); g.quadraticCurveTo(x0, y0, x0 + bend, y0); g.lineTo(x1 - bend, y0); g.quadraticCurveTo(x1, y0, x1, y0 + bend); g.lineTo(x1, y1) }
  g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 20; g.strokeStyle = under; g.lineWidth = tube; frame(); g.stroke(); g.shadowColor = 'transparent'; g.strokeStyle = color; g.lineWidth = tube * 0.66; frame(); g.stroke(); g.translate(-tube * 0.12, -tube * 0.12); g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = tube * 0.16; frame(); g.stroke(); g.restore()
}
/** A shot at a goal. draw(x, y, r, spin) paints the puck or the ball. */
function shotOnGoal(t, { shot, hit }, { from, into, size, frame, curl, lift, draw, trail, behind = () => {} }) {
  const since = t - hit, dir = [into[0] < HERO ? -1 : 1, -0.7]
  const give = since > 0 ? (since < 0.07 ? since / 0.07 : Math.exp(-(since - 0.07) * 3.4) * Math.cos((since - 0.07) * 13)) * 58 : 0
  shaken(t, since, 13, () => {
    behind(since)
    const p = span(t, shot, hit), rest = frame.y1 - frame.deep * 0.42 - size / FAR
    const at = since > 0 ? { x: into[0] + dir[0] * give * 0.5 * (since < 0.5 ? 1 : 0.3), y: Math.min(rest, into[1] + 1500 * Math.max(0, since - 0.12) ** 2), size: 1 / FAR } : flight(p, from, into, { curl, lift })
    const thing = () => draw(at.x, at.y, size * at.size, Math.min(t, hit + 0.45) * 9, p)
    const net = { at: into, by: [dir[0] * give, dir[1] * give] }
    goal(frame, net, since > 0 ? thing : () => {})
    if (since <= 0 && t > shot - 0.5) {
      for (let i = 9; i > 0; i--) { const q = p - i * 0.032; if (q > 0) { const o = flight(q, from, into, { curl, lift }); glow(o.x, o.y, size * o.size * 1.7, 0.3 * (1 - i / 10), trail) } }
      thing()
    }
  })
  burst(into[0], into[1], since, 90, 900, 91, LOOK.spark); burst(into[0], into[1], since, 40, 520, 23, GOLD)
}

// ── The cup ──
/** A cup of nobody's in particular, h tall, standing at (x, y). */
function cup(x, y, h, t) {
  g.save(); g.translate(x, y)
  const metal = (w) => { const f = g.createLinearGradient(-w, 0, w, 0); [[0, '#6d4205'], [0.16, '#d99a22'], [0.32, '#fff3bd'], [0.46, '#f2bd3d'], [0.7, '#b87512'], [0.86, '#ffdd7c'], [1, '#6d4205']].forEach(([k, c]) => f.addColorStop(k, c)); return f }
  g.shadowColor = 'rgba(0,0,0,.7)'; g.shadowBlur = 40; g.shadowOffsetY = 16
  for (const side of [-1, 1]) { g.save(); g.scale(side, 1); g.lineCap = 'round'; g.strokeStyle = '#8b570b'; g.lineWidth = h * 0.05; const arm = () => { g.beginPath(); g.moveTo(h * 0.25, -h * 0.93); g.bezierCurveTo(h * 0.46, -h * 1.0, h * 0.42, -h * 0.62, h * 0.15, -h * 0.58) }; arm(); g.stroke(); g.shadowColor = 'transparent'; g.strokeStyle = '#ffd56b'; g.lineWidth = h * 0.028; arm(); g.stroke(); g.restore() }
  g.fillStyle = metal(h * 0.28); g.beginPath(); g.moveTo(-h * 0.28, -h); g.bezierCurveTo(-h * 0.27, -h * 0.64, -h * 0.15, -h * 0.5, -h * 0.045, -h * 0.46); g.lineTo(-h * 0.04, -h * 0.34); g.bezierCurveTo(-h * 0.06, -h * 0.27, -h * 0.17, -h * 0.26, -h * 0.18, -h * 0.21); g.lineTo(h * 0.18, -h * 0.21); g.bezierCurveTo(h * 0.17, -h * 0.26, h * 0.06, -h * 0.27, h * 0.04, -h * 0.34); g.lineTo(h * 0.045, -h * 0.46); g.bezierCurveTo(h * 0.15, -h * 0.5, h * 0.27, -h * 0.64, h * 0.28, -h); g.closePath(); g.fill()
  // Light and dark down the bowl, and two chased rings, so it reads as metal and not as a shape.
  g.shadowColor = 'transparent'; g.save(); g.clip(); const fall = g.createLinearGradient(0, -h, 0, -h * 0.46); stops(fall, [[0, 0.3], [0.12, 0], [0.5, 0.04], [1, 0.55]], '66,34,0'); g.fillStyle = fall; g.fillRect(-h * 0.3, -h, h * 0.6, h * 0.56)
  g.globalCompositeOperation = 'lighter'; g.fillStyle = stops(g.createRadialGradient(-h * 0.14, -h * 0.8, 0, -h * 0.14, -h * 0.8, h * 0.2), [[0, 0.55], [1, 0]], '255,244,205'); g.fillRect(-h * 0.3, -h, h * 0.6, h * 0.56); g.globalCompositeOperation = 'source-over'
  for (const [yy, ww, c] of [[0.945, 0.29, 'rgba(120,70,6,.75)'], [0.935, 0.29, 'rgba(255,244,196,.8)'], [0.565, 0.2, 'rgba(120,70,6,.75)'], [0.557, 0.2, 'rgba(255,244,196,.7)']]) { g.strokeStyle = c; g.lineWidth = h * 0.007; g.beginPath(); g.ellipse(0, -h * yy, h * ww, h * 0.042, 0, 0, Math.PI); g.stroke() }
  g.restore(); g.fillStyle = metal(h * 0.075); g.beginPath(); g.ellipse(0, -h * 0.4, h * 0.068, h * 0.028, 0, 0, TAU); g.fill()
  g.fillStyle = '#7b4c08'; g.beginPath(); g.ellipse(0, -h, h * 0.28, h * 0.042, 0, 0, TAU); g.fill(); g.strokeStyle = '#ffe9a6'; g.lineWidth = h * 0.014; g.stroke()
  const block = g.createLinearGradient(-h * 0.24, 0, h * 0.24, 0); block.addColorStop(0, '#070d1f'); block.addColorStop(0.35, '#2a3e74'); block.addColorStop(1, '#070d1f'); g.fillStyle = block; g.beginPath(); g.roundRect(-h * 0.2, -h * 0.21, h * 0.4, h * 0.1, h * 0.01); g.fill(); g.beginPath(); g.roundRect(-h * 0.25, -h * 0.12, h * 0.5, h * 0.12, h * 0.012); g.fill(); g.fillStyle = metal(h * 0.25); g.fillRect(-h * 0.25, -h * 0.125, h * 0.5, h * 0.018)
  const c = h * 0.27; g.drawImage(ART.crest, -c / 2, -h * 0.9, c, (c * ART.crest.height) / ART.crest.width); g.restore()
  const wink = (t * 0.55) % 1; glow(x + h * lerp(-0.24, 0.24, wink), y - h * 0.97, h * 0.16 * Math.sin(wink * Math.PI), 0.9, 'gold')
}
const PAPER = (() => { const r = rng(57); return Array.from({ length: 130 }, () => ({ x: r(), y: r(), v: 0.16 + r() * 0.2, w: 8 + r() * 12, p: r() * TAU, s: 2 + r() * 5, c: Math.floor(r() * 4) })) })()
function confetti(t, k) {
  if (k <= 0) return
  const colors = [GOLD, '#ffffff', LOOK.accent, '#3f7ae0']; g.save()
  for (const e of PAPER) { const y = e.y * 1.3 - 1.3 + t * e.v * 1.6; if (y < -0.05 || y > 1.05) continue; g.save(); g.globalAlpha = k * 0.92; g.translate(e.x * W + Math.sin(t * 2 + e.p) * 26, y * H); g.rotate(e.p + t * e.s * 0.5); g.scale(1, Math.cos(t * e.s + e.p)); g.fillStyle = colors[e.c]; g.fillRect(-e.w / 2, -e.w / 3, e.w, e.w * 0.66); g.restore() }
  g.restore()
}

/**
 * The film itself. look: the sport's colours and pieces. say: the words of each scene, as (t) => { ... }. shoot(t, cut)
 * paints the shot. cut.card and cut.each time the picks, cut.shot and cut.hit the shot, all from their scene's start.
 * draft(t, cut) paints the second scene, when it is not the draft board.
 * A film named -tile leaves the words and the signature out: the create page's tile puts words of its own on top.
 */
function sportFilm({ cut, look, say, shoot, draft = draftBoard }) {
  LOOK = look
  const wordless = new URLSearchParams(location.search).get('film')?.endsWith('-tile'), sign = wordless ? () => {} : signature
  if (wordless) say = { welcome() {}, draft() {}, play() {}, title() {} }
  const lights = cut.lights
  film({
    cut,
    scenes: [
      ['welcome', (t) => {
        const on = LAMPS.map((_, i) => (t < lights[i] ? 0 : 1 + 0.5 * Math.exp(-(t - lights[i]) * 9))), all = on.filter(Boolean).length / 4
        shaken(t, t - cut.wake, 9, () => {
          place(t, { dark: lerp(0.93, 0.36, all), on })
          robot(t, { x: look.x ?? HERO, y: lerp(96, 58, inOut(span(t, 0, 3))), h: lerp(1180, 1290, inOut(span(t, 0, 3))), lit: outCubic(span(t, cut.wake, cut.wake + 0.35)), eyes: outBack(span(t, cut.wake - 0.16, cut.wake + 0.1)) })
        })
        embers(t, 0.5, look.spark); shade(0.84, 0.62); say.welcome(t)
      }],
      ['draft', (t) => { place(t, { dark: 0.62, z: 1.12 }); shade(0.84, 0.4); draft(t, cut); say.draft(t) }],
      ['play', (t) => { place(t, { img: ART.near, dark: 0.2, z: 1 }); shoot(t, cut); shade(0.86, 0.5); say.play(t) }],
      ['title', (t) => {
        const up = outBack(span(t, 0.08, 0.5))
        shaken(t, t - 0.12, 10, () => {
          place(t, { dark: 0.42, z: 1.06 }); robot(t, { x: 1215, y: 92, h: 1200 + t * 12 }); glow(1634, 620, 600, 0.6, 'gold')
          cup(1634, lerp(1500, 1032, clamp(up, 0, 1.05)), 660, t)
        })
        confetti(t + 0.9, span(t, 0.1, 0.5)); shade(0.84, 0.5); say.title(t); sign(ART.crest, span(t, 0.85, 1.15))
      }],
    ],
    async art() {
      const [figure, crest] = await Promise.all([load(look.robot), load('/af-crest-transparent.png')])
      ART = { robot: figure, crest, far: arena(5), near: arena(1.6), beams: LAMPS.map(beam) }
      ART.shape = sprite(figure.width, figure.height, (x) => { x.drawImage(figure, 0, 0); x.globalCompositeOperation = 'source-atop'; x.fillStyle = 'rgba(3,6,14,.93)'; x.fillRect(0, 0, W, H) })
    },
  })
}
