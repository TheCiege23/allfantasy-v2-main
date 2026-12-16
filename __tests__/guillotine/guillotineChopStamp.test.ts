/**
 * The chop lands on the head, never on the chopped team's name or score (2026-11-06), and the still picture is the
 * animation's last frame (2026-12-16).
 *
 * First drawn, the CHOPPED stamp filled the team's whole card and covered the name it was about. The drawing is new
 * (components/guillotine/GuillyStage.tsx, guilly-stage.css, guilly-moment.css); the rule is the same, so it is held
 * here from the CSS the browser reads: the stamp is a cell of the team's row, with nothing laid over the row at any
 * width, and the blade falls in the picture beside it.
 *
 * Reduced motion and a return visit never play the drop: they draw `data-rig=down`. Those rules and the keyframes'
 * 100% are two copies of one position, so they are compared.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '')
const MOMENT = read('components/guillotine/guilly-moment.css')
const STAGE = read('components/guillotine/guilly-stage.css')
const TSX = read('components/guillotine/GuillotineSpecialtyHome.tsx')

/** Every body of `selector { … }`, wherever it is (top level or inside a query). */
function bodies(css: string, selector: string): string[] {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return [...css.matchAll(new RegExp(`(?<=^|[};{])\\s*${esc}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]!)
}
const value = (body: string, name: string) => body.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`))?.[1]?.trim() ?? null

/** A keyframe's body at `stop`. */
function frame(name: string, stop: string): string {
  const at = STAGE.indexOf(`@keyframes ${name} {`)
  expect(at, name).toBeGreaterThan(-1)
  const body = STAGE.slice(at, STAGE.indexOf('\n}', at))
  const m = body.match(new RegExp(`(?:^|\\n)\\s*${stop}\\s*\\{([^}]*)\\}`))
  expect(m, `${name} ${stop}`).toBeTruthy()
  return m![1]!
}

describe('the stamp sits beside the name', () => {
  it('is a cell of the row, between the name and the score, at every width', () => {
    const stamps = bodies(MOMENT, '.gcm-stamp')
    expect(stamps.length, 'the base rule and the narrow ones').toBeGreaterThanOrEqual(2)
    for (const b of stamps) {
      expect(value(b, 'position')).toBeNull()
      expect(value(b, 'inset')).toBeNull()
    }
    const rows = bodies(MOMENT, '.gcm-bottom li')
    for (const b of rows) expect(value(b, 'position')).toBeNull()
    expect(value(rows[0]!, 'display')).toBe('grid')
    const row = TSX.slice(TSX.indexOf('<span className="gcm-team">'), TSX.indexOf('<b>{fmt(b.points)}</b>'))
    expect(row).toContain('className="gcm-stamp"')
  })

  it('a long team name wraps in its own column instead of running under it', () => {
    expect(bodies(MOMENT, '.gcm-team')[0]).toMatch(/min-width:\s*0/)
    expect(bodies(MOMENT, '.gcm-team strong')[0]).toMatch(/overflow-wrap:\s*anywhere/)
    expect(bodies(MOMENT, '.gcm-bottom li')[0]).toMatch(/minmax\(0, 1fr\)/)
  })
})

describe('the still picture is where the drop ends', () => {
  it('the blade', () => {
    const down = bodies(STAGE, '.gys-rig[data-rig=down] .gys-blade')[0]!
    const end = frame('gys-drop', '100%')
    for (const p of ['transform', 'clip-path']) expect(value(end, p), p).toBe(value(down, p))
    // Reduced motion, caught mid-fall by a state change, shows the same.
    const still = bodies(STAGE, '.gys-rig[data-rig=falling] .gys-blade').at(-1)!
    for (const p of ['transform', 'clip-path']) expect(value(still, p), `reduced ${p}`).toBe(value(down, p))
  })

  it('the head, one full turn later', () => {
    const turn = (t: string | null) => (t ?? '').replace(/rotate\((-?[\d.]+)deg\)/, (_, d) => `rotate(${((Number(d) % 360) + 360) % 360}deg)`)
    const heads = bodies(STAGE, '.gys-rig[data-rig=down] .gys-head').map((b) => value(b, 'transform')).filter(Boolean)
    expect(heads).toHaveLength(1)
    expect(turn(value(frame('gys-toss', '100%'), 'transform'))).toBe(turn(heads[0]!))
  })
})
