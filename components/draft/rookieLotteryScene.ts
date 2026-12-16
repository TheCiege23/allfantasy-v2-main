import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

/**
 * The glass lottery drum: real balls tumbling on a jet of air, one rising up the tube for each pick.
 *
 * Only a picture of the draw. The server picks every winner; this is told which ball came out, and
 * only once that pick is public. Loaded on demand by RookieLotteryDrum, so nothing else pays for it.
 */

export type DrumTeam = { id: string; name: string; color: string; logo: string | null }
export type DrumBall = { number: number; teamId: string | null }
export type DrumDraw = { ball: number; teamId: string | null; /** Time until the next ball. */ interval: number; /** Stays on show. */ hold: boolean }

const R = 1.5
/** Enough to fill the drum; a league with more balls shows a fair share of each team's. */
const MAX_BALLS = 130
const STEP = 1 / 120

type Body = {
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>
  ball: DrumBall
  p: THREE.Vector3
  v: THREE.Vector3
  spin: THREE.Vector3
  scale: number
  leaving: boolean
}

/** How long the ball takes to reach the front, so the page can name the team as it lands. */
export function drumRevealDelay(interval: number): number {
  return Math.round(1250 * Math.min(1, interval / 3800))
}

function sample(balls: readonly DrumBall[]): DrumBall[] {
  if (balls.length <= MAX_BALLS) return [...balls]
  const step = balls.length / MAX_BALLS
  return Array.from({ length: MAX_BALLS }, (_, index) => balls[Math.floor(index * step)])
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase() || '?'
}

/** Equirectangular art: the number front and back, the team's logo on each side. */
function paintBall(canvas: HTMLCanvasElement, ball: DrumBall, team: DrumTeam | undefined, logo: HTMLImageElement | undefined) {
  const w = canvas.width
  const h = canvas.height
  const g = canvas.getContext('2d')!
  g.fillStyle = team?.color ?? '#e9f3fa'
  g.fillRect(0, 0, w, h)
  const shade = g.createLinearGradient(0, 0, 0, h)
  shade.addColorStop(0, 'rgba(255,255,255,.28)')
  shade.addColorStop(0.5, 'rgba(255,255,255,0)')
  shade.addColorStop(1, 'rgba(0,0,0,.3)')
  g.fillStyle = shade
  g.fillRect(0, 0, w, h)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const disc = (x: number, radius: number, draw: () => void) => {
    g.save()
    g.beginPath()
    g.arc(x, h / 2, radius * 1.13, 0, Math.PI * 2)
    g.fillStyle = 'rgba(4,16,30,.55)'
    g.fill()
    g.beginPath()
    g.arc(x, h / 2, radius, 0, Math.PI * 2)
    g.fillStyle = '#fbfdff'
    g.fill()
    g.clip()
    g.translate(x, h / 2)
    draw()
    g.restore()
  }
  const label = String(ball.number)
  for (const x of [w * 0.25, w * 0.75]) {
    disc(x, w * 0.112, () => {
      g.fillStyle = '#071525'
      g.font = `900 ${Math.round(w * (label.length > 3 ? 0.075 : label.length > 2 ? 0.1 : 0.135))}px Archivo, system-ui, sans-serif`
      g.fillText(label, 0, w * 0.006)
    })
  }
  for (const x of [0, w * 0.5, w]) {
    disc(x, w * 0.085, () => {
      if (logo) {
        const size = w * 0.17
        g.drawImage(logo, -size / 2, -size / 2, size, size)
      } else {
        g.fillStyle = team?.color ?? '#0b2a44'
        g.font = `900 ${Math.round(w * 0.075)}px Archivo, system-ui, sans-serif`
        g.fillText(team?.name ? initials(team.name) : 'AF', 0, w * 0.004)
      }
    })
  }
}

/** Glass without a second render pass: a bright rim, a studio window in the reflection, clear in the middle. */
function glass(strength: number, side: THREE.Side): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side,
    // Light added to the page behind, with the canvas left see-through. Plain additive blending would
    // also add alpha and turn the drum into a black ball.
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    uniforms: { strength: { value: strength } },
    vertexShader: `
      varying vec3 vN; varying vec3 vV; varying float vY;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - world.xyz);
        vY = normalize(position).y;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      uniform float strength; varying vec3 vN; varying vec3 vV; varying float vY;
      float pane(vec3 r, vec3 d, vec2 size) {
        vec3 a = normalize(cross(vec3(0.0, 1.0, 0.0), d));
        vec3 b = cross(d, a);
        float front = dot(r, d);
        if (front <= 0.0) return 0.0;
        vec2 p = abs(vec2(dot(r, a), dot(r, b)) / front);
        float box = smoothstep(size.x, size.x - 0.07, p.x) * smoothstep(size.y, size.y - 0.07, p.y);
        return box * smoothstep(0.012, 0.04, p.x) * smoothstep(0.012, 0.04, p.y);
      }
      void main() {
        vec3 n = normalize(vN); vec3 v = normalize(vV);
        if (!gl_FrontFacing) n = -n;
        float rim = pow(1.0 - abs(dot(n, v)), 2.8);
        vec3 r = reflect(-v, n);
        float light = pane(r, normalize(vec3(-0.75, 0.62, 0.5)), vec2(0.5, 0.36)) * 0.5
                    + pane(r, normalize(vec3(0.85, 0.35, 0.3)), vec2(0.16, 0.5)) * 0.3;
        vec3 tint = mix(vec3(0.16, 0.62, 0.86), vec3(0.8, 0.96, 1.0), smoothstep(-0.6, 0.9, vY));
        gl_FragColor = vec4((tint * rim * 0.95 + vec3(1.0) * light) * strength, 1.0);
      }`,
  })
}

const ease = (t: number) => 1 - (1 - t) ** 3
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)

export type LotteryScene = {
  setMixing(mixing: boolean): void
  setOut(teamIds: ReadonlySet<string>): void
  draw(draw: DrumDraw): void
  clearDraw(): void
  dispose(): void
}

/** Throws when the device has no WebGL, so the caller can show its still picture instead. */
export function createLotteryScene(
  host: HTMLElement, input: { teams: readonly DrumTeam[]; balls: readonly DrumBall[]; still: boolean },
): LotteryScene {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1.05
  const canvas = renderer.domElement
  canvas.setAttribute('aria-hidden', 'true')
  host.appendChild(canvas)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40)
  const pmrem = new THREE.PMREMGenerator(renderer)
  const studio = new RoomEnvironment()
  const environment = pmrem.fromScene(studio, 0.04)
  scene.environment = environment.texture
  scene.environmentIntensity = 0.75
  studio.dispose()
  pmrem.dispose()

  const trash: { dispose(): void }[] = [environment]
  const keep = <T extends { dispose(): void }>(item: T): T => { trash.push(item); return item }

  const key = new THREE.DirectionalLight('#ffffff', 2.1)
  key.position.set(-3, 5, 5)
  const cyan = new THREE.PointLight('#4fdcff', 26, 12)
  cyan.position.set(3.4, 0.4, 1.6)
  const gold = new THREE.PointLight('#ffc55c', 16, 12)
  gold.position.set(-3.4, -1.4, 1.8)
  const air = new THREE.PointLight('#7fe9ff', 5, 4)
  air.position.set(0, -R + 0.25, 0)
  scene.add(key, cyan, gold, air)

  const shown = sample(input.balls)
  const radius = Math.min(0.34, Math.max(0.125, R * Math.cbrt(0.24 / Math.max(1, shown.length))))
  const teamById = new Map(input.teams.map((team) => [team.id, team]))
  const logos = new Map<string, HTMLImageElement>()

  // The stand, the collar and the tube the winning ball rides up.
  const metal = keep(new THREE.MeshStandardMaterial({ color: '#16334c', metalness: 0.92, roughness: 0.28 }))
  const trim = keep(new THREE.MeshStandardMaterial({ color: '#ffcf73', metalness: 1, roughness: 0.2 }))
  const glow = keep(new THREE.MeshBasicMaterial({ color: '#8decff' }))
  const part = (geometry: THREE.BufferGeometry, material: THREE.Material, y: number, flat = false) => {
    const mesh = new THREE.Mesh(keep(geometry), material)
    mesh.position.y = y
    if (flat) mesh.rotation.x = Math.PI / 2
    scene.add(mesh)
    return mesh
  }
  const tube = Math.max(0.27, radius + 0.06)
  part(new THREE.LatheGeometry([
    [0, -2.2], [1.22, -2.2], [1.25, -2.12], [1.2, -2.04], [0.82, -1.92], [0.66, -1.7], [0.72, -1.42], [0.8, -1.3],
  ].map(([x, y]) => new THREE.Vector2(x, y)), 72), metal, 0)
  part(new THREE.TorusGeometry(1.235, 0.026, 12, 96), trim, -2.1, true)
  part(new THREE.TorusGeometry(0.79, 0.036, 12, 96), trim, -1.3, true)
  part(new THREE.TorusGeometry(0.69, 0.016, 8, 96), glow, -1.66, true)
  part(new THREE.CylinderGeometry(0.46, 0.46, 0.02, 48), glow, -R + 0.085)
  part(new THREE.TorusGeometry(tube + 0.05, 0.05, 14, 72), trim, R - 0.02, true)
  const tubeTop = 2.52
  part(new THREE.CylinderGeometry(tube, tube, tubeTop - R, 48, 1, true), keep(glass(0.8, THREE.DoubleSide)), (tubeTop + R) / 2)
  part(new THREE.TorusGeometry(tube + 0.015, 0.03, 12, 72), trim, tubeTop, true)
  part(new THREE.SphereGeometry(R + 0.03, 72, 48), keep(glass(0.34, THREE.BackSide)), 0).renderOrder = 1
  part(new THREE.SphereGeometry(R + 0.05, 96, 64), keep(glass(1, THREE.FrontSide)), 0).renderOrder = 5

  const ballGeometry = keep(new THREE.SphereGeometry(1, 36, 24))
  const bodies: Body[] = shown.map((ball, index) => {
    const art = document.createElement('canvas')
    art.width = 256
    art.height = 128
    paintBall(art, ball, teamById.get(ball.teamId ?? ''), undefined)
    const map = keep(new THREE.CanvasTexture(art))
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 4
    const mesh = new THREE.Mesh(ballGeometry, keep(new THREE.MeshStandardMaterial({ map, roughness: 0.24, metalness: 0.02 })))
    // A loose spiral, so no two balls start inside each other.
    const turn = index * 2.39996
    const ring = Math.sqrt((index % 24) / 24) * (R - radius) * 0.72
    const p = new THREE.Vector3(Math.cos(turn) * ring, -0.75 + Math.floor(index / 24) * radius * 1.6, Math.sin(turn) * ring)
    mesh.quaternion.setFromEuler(new THREE.Euler((index * 1.7) % 6.28, (index * 2.9) % 6.28, (index * 0.8) % 6.28))
    scene.add(mesh)
    return {
      mesh, ball, p, v: new THREE.Vector3(), scale: 1, leaving: false,
      spin: new THREE.Vector3(Math.sin(index), Math.cos(index * 2), Math.sin(index * 3)).multiplyScalar(2),
    }
  })

  // The winning ball in close-up, painted at full size once the pick is known.
  const heroArt = document.createElement('canvas')
  heroArt.width = 1024
  heroArt.height = 512
  const heroMap = keep(new THREE.CanvasTexture(heroArt))
  heroMap.colorSpace = THREE.SRGBColorSpace
  heroMap.anisotropy = 8
  const hero = new THREE.Mesh(
    keep(new THREE.SphereGeometry(1, 64, 48)),
    keep(new THREE.MeshPhysicalMaterial({ map: heroMap, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.08 })),
  )
  hero.visible = false
  hero.renderOrder = 10
  scene.add(hero)
  let reveal: { at: number; pace: number; hold: boolean; from: THREE.Vector3 } | null = null

  let mixing = false
  let power = 0
  let clock = 0
  const pull = new THREE.Vector3()
  const normal = new THREE.Vector3()
  const relative = new THREE.Vector3()
  const axis = new THREE.Vector3()
  const turnBy = new THREE.Quaternion()

  function step(dt: number) {
    clock += dt
    const wall = R - radius
    for (const body of bodies) {
      const { p, v } = body
      const reach = Math.hypot(p.x, p.z)
      pull.set(0, -8.5, 0)
      // Air rises in the middle, spreads at the top and slides back down the glass.
      const jet = Math.max(0, 1 - reach / 0.75) * Math.max(0, 1 - (p.y + R) / 2.9)
      pull.y += jet * 58 * power
      const gust = Math.sin(clock * 3.1 + p.y * 4) * 2.6 * power
      pull.x += -p.z * gust + Math.sin(clock * 7 + p.z * 9 + body.ball.number) * 5 * power
      pull.z += p.x * gust + Math.cos(clock * 6 + p.x * 8 + body.ball.number) * 5 * power
      if (p.y < -0.5) { pull.x -= p.x * 4 * power; pull.z -= p.z * 4 * power }
      v.addScaledVector(pull, dt).multiplyScalar(1 - 0.55 * dt)
      p.addScaledVector(v, dt)
      const distance = p.length()
      if (distance > wall) {
        normal.copy(p).divideScalar(distance)
        p.copy(normal).multiplyScalar(wall)
        const into = v.dot(normal)
        if (into > 0) v.addScaledVector(normal, -1.62 * into)
        axis.crossVectors(normal, v).divideScalar(-radius)
        body.spin.lerp(axis, 0.12)
      }
    }
    const touch = radius * 2
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i]
      if (a.leaving) continue
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j]
        if (b.leaving) continue
        normal.subVectors(b.p, a.p)
        const gap = normal.lengthSq()
        if (gap >= touch * touch || gap === 0) continue
        const distance = Math.sqrt(gap)
        normal.divideScalar(distance)
        const overlap = (touch - distance) / 2
        a.p.addScaledVector(normal, -overlap)
        b.p.addScaledVector(normal, overlap)
        const closing = relative.subVectors(b.v, a.v).dot(normal)
        if (closing < 0) {
          const push = closing * 0.86
          a.v.addScaledVector(normal, push)
          b.v.addScaledVector(normal, -push)
          axis.crossVectors(normal, relative).multiplyScalar(0.5 / radius)
          a.spin.lerp(axis, 0.08)
          b.spin.lerp(axis, 0.08)
        }
      }
    }
  }

  function place(dt: number) {
    for (const body of bodies) {
      const { mesh, spin } = body
      if (body.leaving) body.scale = Math.max(0, body.scale - dt * 2.4)
      mesh.visible = body.scale > 0
      mesh.position.copy(body.p)
      mesh.scale.setScalar(radius * body.scale)
      const speed = spin.length()
      if (speed > 0.01) mesh.quaternion.premultiply(turnBy.setFromAxisAngle(axis.copy(spin).divideScalar(speed), Math.min(speed, 14) * dt))
      spin.multiplyScalar(1 - 0.5 * dt)
    }
  }

  const mouth = new THREE.Vector3(0, tubeTop + 0.1, 0)
  const front = new THREE.Vector3(0, 0.2, 3.1)
  function placeHero(now: number) {
    if (!reveal) return
    const t = (now - reveal.at) / reveal.pace
    const big = 0.62
    if (t < 620) {
      // Out of the pile and up the tube.
      const k = easeInOut(t / 620)
      hero.position.lerpVectors(reveal.from, mouth, k)
      hero.position.x *= 1 - Math.min(1, k * 1.6)
      hero.position.z *= 1 - Math.min(1, k * 1.6)
      hero.scale.setScalar(radius)
    } else {
      const k = ease(Math.min(1, (t - 620) / 630))
      hero.position.lerpVectors(mouth, front, k)
      hero.position.y += Math.sin(k * Math.PI) * 0.22
      hero.scale.setScalar(radius + (big - radius) * k)
    }
    // Two turns, landing with the number to the front.
    const turn = ease(Math.min(1, t / 1500))
    hero.rotation.set((1 - turn) * 3, (1 - turn) * Math.PI * 4 + Math.sin(now / 900) * 0.12 * turn, 0)
    const end = 2650
    if (!reveal.hold && t > end) {
      const k = Math.min(1, (t - end) / 320)
      hero.scale.multiplyScalar(1 - easeInOut(k))
      if (k >= 1) { hero.visible = false; reveal = null }
    }
  }

  function fit() {
    const width = host.clientWidth
    const height = host.clientHeight
    if (!width || !height) return
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    const tall = 5.15
    const wide = 3.35
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    camera.position.set(0, 0.42, Math.max(tall / 2 / half, wide / 2 / half / camera.aspect) + 0.6)
    camera.lookAt(0, 0.2, 0)
    camera.updateProjectionMatrix()
  }

  let frame = 0
  let last = 0
  let carry = 0
  let disposed = false
  let visible = true
  const render = () => renderer.render(scene, camera)
  function loop(now: number) {
    frame = requestAnimationFrame(loop)
    const elapsed = Math.min(0.05, (now - (last || now)) / 1000)
    last = now
    power += ((mixing ? 1 : 0.42) - power) * Math.min(1, elapsed * 2.5)
    carry += elapsed
    for (let i = 0; carry >= STEP && i < 6; i++) { step(STEP); carry -= STEP }
    if (carry > STEP) carry = 0
    place(elapsed)
    placeHero(now)
    air.intensity = 4 + power * 9
    render()
  }
  function settle() {
    // One natural still frame, for someone who asked for less motion.
    power = 0
    for (let i = 0; i < 420; i++) step(STEP)
    place(0)
    render()
  }
  function wake() {
    const run = visible && !input.still && document.visibilityState === 'visible'
    if (run && !frame) { last = 0; frame = requestAnimationFrame(loop) }
    if (!run && frame) { cancelAnimationFrame(frame); frame = 0 }
  }

  fit()
  if (input.still) settle()
  else { power = 0.4; for (let i = 0; i < 160; i++) step(STEP); wake() }

  const resize = new ResizeObserver(() => { fit(); if (!frame) render() })
  resize.observe(host)
  const onScreen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake() })
  onScreen.observe(host)
  document.addEventListener('visibilitychange', wake)

  function repaint() {
    for (const body of bodies) {
      const map = body.mesh.material.map as THREE.CanvasTexture
      paintBall(map.image as HTMLCanvasElement, body.ball, teamById.get(body.ball.teamId ?? ''), logos.get(body.ball.teamId ?? ''))
      map.needsUpdate = true
    }
    if (!frame) render()
  }
  const fonts = document.fonts?.load ? document.fonts.load('900 40px Archivo', '0123').catch(() => undefined) : Promise.resolve()
  const pictures = input.teams.filter((team) => team.logo).map((team) => new Promise<void>((resolve) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => { logos.set(team.id, image); resolve() }
    image.onerror = () => resolve()
    // Its own address: the page shows the same logo in a plain <img>, and a browser that cached that
    // copy (stored without the cross-site permission a canvas needs) would refuse it here.
    image.src = /^https?:[^?]+$/.test(team.logo!) ? `${team.logo}?ball=1` : team.logo!
  }))
  const patience = new Promise<void>((resolve) => { setTimeout(resolve, 4000) })
  void Promise.race([Promise.all([fonts, ...pictures]), patience]).then(() => { if (!disposed) repaint() })

  return {
    setMixing(next) { mixing = next },
    setOut(teamIds) {
      for (const body of bodies) {
        const leaving = body.ball.teamId !== null && teamIds.has(body.ball.teamId)
        if (body.leaving && !leaving) body.scale = 1
        body.leaving = leaving
        if (input.still) body.scale = leaving ? 0 : 1
      }
      if (input.still) { place(0); render() }
    },
    draw(next) {
      const own = bodies.find((body) => body.ball.number === next.ball) ?? bodies.find((body) => body.ball.teamId === next.teamId && !body.leaving)
      paintBall(heroArt, { number: next.ball, teamId: next.teamId }, teamById.get(next.teamId ?? ''), logos.get(next.teamId ?? ''))
      heroMap.needsUpdate = true
      hero.visible = true
      const now = performance.now()
      reveal = { at: now, pace: Math.min(1, next.interval / 3800), hold: next.hold, from: own ? own.p.clone() : new THREE.Vector3(0, -0.6, 0) }
      if (own) { own.leaving = true; own.scale = 0 }
      if (input.still) { reveal.at = now - 2000; reveal.hold = true; placeHero(now); render() }
    },
    clearDraw() { reveal = null; hero.visible = false; if (!frame) render() },
    dispose() {
      disposed = true
      cancelAnimationFrame(frame)
      resize.disconnect()
      onScreen.disconnect()
      document.removeEventListener('visibilitychange', wake)
      for (const item of trash) item.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
