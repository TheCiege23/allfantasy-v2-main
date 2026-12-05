import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * The League Settings hub has a real light theme (2026-12-05): every colour is a `--lsh-*` token, the dark values sit
 * on `.af-lsh` (and on the picker sheets' backdrop, which is portalled out of it), and
 * `html[data-mode="light"]` gives each one a light value. These checks keep it that way: a literal colour added to a
 * rule, or a token with no light value, would put a dark patch back on the light hub.
 */
const root = process.cwd()
const hub = (f: string) => readFileSync(join(root, 'components/league-settings/hub', f), 'utf8').replace(/\r\n/g, '\n')
const css = hub('league-settings-hub.css')
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '')

function block(selector: string): string {
  const start = css.indexOf(`\n${selector} {\n`)
  expect(start, `missing block ${selector}`).toBeGreaterThanOrEqual(0)
  const open = css.indexOf('{', start + selector.length)
  return css.slice(open + 1, css.indexOf('\n}', open))
}
const tokens = (body: string) => new Set([...stripComments(body).matchAll(/^\s*(--lsh-[\w-]+)\s*:/gm)].map((m) => m[1]))
const COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/

const DARK = '.af-lsh,\n.af-lsh-sheet-backdrop'
const LIGHT = 'html[data-mode="light"] .af-lsh,\nhtml[data-mode="light"] .af-lsh-sheet-backdrop'
/* The accent blocks: the league's accent (or the sheets' fixed cyan) and the ink drawn on an accent fill. */
const ACCENT = ['.af-lsh', '.af-lsh-sheet-backdrop']
/* Fixed in both modes on purpose: the dues tracker's green P badge (shared with the standings screens) and a QR code's white quiet zone. */
const FIXED = ['.af-paid-badge {', '.af-lsh-qr-code {']

describe('League Settings hub light theme', () => {
  const dark = block(DARK)
  const light = block(LIGHT)

  it('gives every shared token a light value', () => {
    const missing = [...tokens(dark)].filter((t) => !tokens(light).has(t))
    expect(missing).toEqual([])
    expect(tokens(dark).size).toBeGreaterThan(60)
  })

  it('has no literal colour outside the token blocks', () => {
    let rest = css.replace(dark, '').replace(light, '')
    for (const sel of ACCENT) rest = rest.replace(block(sel), '')
    const offenders = stripComments(rest)
      .split('\n')
      .filter((line) => COLOR.test(line) && !FIXED.some((f) => line.startsWith(f)))
    expect(offenders).toEqual([])
  })

  it('no longer paints a dark panel behind the hub in light mode', () => {
    expect(stripComments(light)).not.toMatch(/^\s*background\s*:/m)
    expect(css).not.toMatch(/html\[data-mode="light"\] \.af-lsh \{[^}]*\bbackground:/)
  })

  it('keeps the sheet accent fixed and the sheets free of colour fallbacks', () => {
    expect(block('.af-lsh-sheet-backdrop')).toMatch(/--lsh-accent: #22d3ee;/)
    // The sheets sit outside `.af-lsh`, so without their own ink Save inherits the dark theme's light text on cyan (1.65:1).
    expect(block('.af-lsh-sheet-backdrop')).toMatch(/--lsh-on-accent: #04202a;/)
    // The dues badge is shared with screens outside the hub, so its light-only colour keeps a fallback.
    const fallbacks = stripComments(css).split('\n').filter((l) => /var\(--lsh-[\w-]+,/.test(l) && !l.startsWith('.af-paid-badge {'))
    expect(fallbacks).toEqual([])
  })

  it('draws the hub views from hub tokens, not literal colours', () => {
    for (const f of ['LeagueSettingsHubView.tsx', 'CommissionerMemberTools.tsx', 'JoinRequestsSlot.tsx', 'LeagueHealthCard.tsx']) {
      // A colour in a view is a quoted string ('#fca5a5', 'rgba(…)'); a bare "#4497" in a comment is a PR number.
      const offenders = hub(f).split('\n').filter((line) => /['"`]#[0-9a-fA-F]{3,8}['"`]|rgba?\(|hsla?\(/.test(line) && !line.includes('TASK_DOT'))
      expect(offenders, f).toEqual([])
    }
  })
})
