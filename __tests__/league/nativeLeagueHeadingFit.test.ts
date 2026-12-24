// @vitest-environment node
/**
 * The shared league heading (every format's banner in the league workspace) against the owner's device rules:
 * no text under 12px, and a phone held sideways must not lose its first screen to the heading.
 *
 * Measured 2026-12-22 in the preview at 780x360: the full heading ended 355px down (zombie), 345px (Guilly War
 * Room) and 318px (dynasty) of a 360px screen; the sport line and the stage labels were 11px at 768px and wider.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const CSS = readFileSync(join(process.cwd(), 'components/league/native/native-league.css'), 'utf8')
const REDRAFT_CSS = readFileSync(join(process.cwd(), 'components/league/native/redraft-identity.css'), 'utf8')

type Rule = { at: string | null; selector: string; body: string }

/** Every style rule in the sheet with the @media / @supports / @container block it sits in (null at the top level). */
function rulesOf(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: Rule[] = []
  const walk = (chunk: string, at: string | null) => {
    let i = 0
    while (i < chunk.length) {
      const open = chunk.indexOf('{', i)
      if (open < 0) return
      const prelude = chunk.slice(i, open).trim()
      let depth = 1
      let close = open + 1
      while (close < chunk.length && depth > 0) {
        if (chunk[close] === '{') depth += 1
        else if (chunk[close] === '}') depth -= 1
        close += 1
      }
      const inner = chunk.slice(open + 1, close - 1)
      if (/^@(media|supports|container)\b/.test(prelude)) walk(inner, prelude.replace(/\s+/g, ''))
      else if (!prelude.startsWith('@')) out.push({ at, selector: prelude, body: inner })
      i = close
    }
  }
  walk(text, null)
  return out
}

const RULES = rulesOf(CSS)
const fontPx = (body: string) => {
  const m = /font-size:\s*(\d+(?:\.\d+)?)px/.exec(body)
  return m ? Number(m[1]) : null
}
/** A selector list names the part when one of its comma-separated selectors ENDS on it. */
const endsOn = (selector: string, part: RegExp) => selector.split(',').some((one) => part.test(one.trim()))

describe('the shared league heading', () => {
  it('reads the sheet: the parser finds the heading rules it is about to judge', () => {
    // Control. If the parser found nothing, every "no rule is under 12px" check below would pass on an empty list.
    expect(RULES.length).toBeGreaterThan(200)
    expect(RULES.some((r) => r.at === null && r.selector === '.nl-phase li')).toBe(true)
    expect(RULES.some((r) => r.at === null && r.selector === '.nl-heading-name p')).toBe(true)
    expect(RULES.some((r) => r.at?.includes('max-width:767px') && r.selector.includes('.nl-league-heading'))).toBe(true)
  })

  it('no rule sets a stage label or the sport line under 12px, in any format or at any width', () => {
    const sized = RULES.filter((r) => fontPx(r.body) !== null
      && (endsOn(r.selector, /\.nl-phase li\)?$/) || endsOn(r.selector, /\.nl-heading-name\s*>?\s*p(:not\([^)]*\))?\)?$/)))
    expect(sized.length).toBeGreaterThanOrEqual(2)
    const under = sized.filter((r) => (fontPx(r.body) as number) < 12).map((r) => `${r.at ?? 'top'} ${r.selector} ${fontPx(r.body)}px`)
    expect(under).toEqual([])
  })

  it("a redraft league's season track label is 12px or larger too", () => {
    const head = rulesOf(REDRAFT_CSS).filter((r) => r.selector === '.nl-rd-track-head')
    expect(head.length).toBeGreaterThan(0)
    for (const r of head) {
      const size = /font:[^;]*?(\d+(?:\.\d+)?)px/.exec(r.body) ?? /font-size:\s*(\d+(?:\.\d+)?)px/.exec(r.body)
      expect(size, `no size on ${r.selector}`).not.toBeNull()
      expect(Number(size?.[1])).toBeGreaterThanOrEqual(12)
    }
  })

  it('the status pill is 12px at its source, so the heading no longer overrides its size', () => {
    // The pill sets its size in an inline style, which only the component can change for every screen at once.
    const source = readFileSync(join(process.cwd(), 'components/core-app/LeagueProgress.tsx'), 'utf8')
    const sizes = [...source.matchAll(/fontSize:\s*(\d+)/g)].map((m) => Number(m[1]))
    expect(sizes.length).toBeGreaterThan(0)
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12)
    const pill = RULES.filter((r) => r.at === null && r.selector === '.nl-heading-name [data-league-progress]')
    expect(pill).toHaveLength(1)
    expect(pill[0].body).not.toMatch(/font-size/)
    // On a line of its own under the name, the pill lines up with the sport line below it.
    expect(pill[0].body).toMatch(/margin-inline-start:\s*0\s*!important/)
  })

  it("the member menu's second lines are 12px or larger", () => {
    const lines = RULES.filter((r) => r.selector === '.nl-member-menu span')
    expect(lines.length).toBeGreaterThan(0)
    for (const r of lines) expect(fontPx(r.body)).toBeGreaterThanOrEqual(12)
  })

  it('sizes the stage rail by its stages, so four stages fill the row as five do', () => {
    const rail = RULES.filter((r) => r.at === null && r.selector === '.nl-phase')
    expect(rail).toHaveLength(1)
    expect(rail[0].body).toContain('grid-auto-flow:column')
    expect(rail[0].body).not.toMatch(/grid-template-columns/)
  })
})

describe('a phone held sideways (wide enough for the desktop layout, under 500px tall)', () => {
  const short = RULES.filter((r) => r.at !== null && r.at.includes('min-width:768px') && r.at.includes('max-height:500px'))
  const rule = (part: string) => short.filter((r) => r.selector.includes(part))

  it('gets a one-row heading with no stage rail and no badges', () => {
    const heading = short.filter((r) => r.selector === '.nl-league-heading:not([data-compact=true])')
    expect(heading).toHaveLength(1)
    expect(heading[0].body).toContain('flex-wrap:nowrap')
    const hidden = short.filter((r) => r.body.includes('display:none') && r.selector.includes(':is('))
    expect(hidden).toHaveLength(1)
    expect(hidden[0].selector).toContain('.nl-phase')
    expect(hidden[0].selector).toContain('.nl-badges')
  })

  it("hides a redraft league's season track with the rail, so it cannot stay in the one row", () => {
    // A redraft HOME tab shows the full heading with `.nl-rd-track` (width:100%) where other formats have the rail.
    const track = rulesOf(REDRAFT_CSS).filter((r) => r.at === null && r.selector === '.nl-rd-track')
    expect(track).toHaveLength(1)
    expect(track[0].body).toContain('width:100%')
    const hidden = short.filter((r) => r.body.includes('display:none') && r.selector.includes('.nl-rd-track'))
    expect(hidden).toHaveLength(1)
  })

  it('leaves the headings that are already compact (a redraft tab, the Chop page) to their own rules', () => {
    expect(short.length).toBeGreaterThan(0)
    expect(short.every((r) => r.selector.startsWith('.nl-league-heading:not([data-compact=true])'))).toBe(true)
  })

  it('keeps the league name readable and every heading control a full-size touch target', () => {
    const title = rule('.nl-heading-name h1')
    expect(title).toHaveLength(1)
    expect(fontPx(title[0].body)).toBeGreaterThanOrEqual(20)
    const avatar = rule('.nl-heading-avatar')
    expect(avatar).toHaveLength(1)
    expect(avatar[0].body).toContain('width:44px')
    // The settings button goes icon-only, as it already is on a phone, and stays a full-size touch target.
    const button = short.filter((r) => r.selector === '.nl-league-heading:not([data-compact=true])>.nl-button')
    expect(button).toHaveLength(1)
    expect(button[0].body).toContain('width:44px')
    expect(button[0].body).toContain('min-height:44px')
    // No rule in the block sets a size under 44px on anything.
    const sizes = short.flatMap((r) => [...r.body.matchAll(/(?:^|;)(?:min-)?(?:width|height):(\d+)px/g)].map((m) => Number(m[1])))
    expect(sizes.length).toBeGreaterThan(0)
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44)
  })

  it("a member's menu button goes icon-only too, as it does on a phone", () => {
    // An imported league's member gets a menu button in a wrapper, so the commissioner's `>.nl-button` rules miss it.
    const button = short.filter((r) => r.selector === '.nl-league-heading:not([data-compact=true]) .nl-member-menu-wrap>.nl-button')
    expect(button).toHaveLength(1)
    expect(button[0].body).toContain('width:44px')
    expect(button[0].body).toContain('min-height:44px')
    const hiddenParts = short.filter((r) => r.selector.includes('.nl-member-menu-wrap>.nl-button>') && r.body.includes('display:none'))
    expect(hiddenParts).toHaveLength(1)
    expect(hiddenParts[0].selector).toContain('>span')
    expect(hiddenParts[0].selector).toContain('>svg:last-child')
  })

  it("an imported league's note sits beside its Go-to button when there is room", () => {
    // Measured 2026-12-22 at 780x360: with the note on its own row the heading ended 272px down; beside the button, 219px.
    const note = rule('.nl-synced-bar .nl-synced-note')
    expect(note).toHaveLength(1)
    expect(note[0].body).toMatch(/flex:1 1 \d+px/)
  })
})

describe('a phone, where the top bar already shows the league picture, name and settings gear', () => {
  const HEAD = '.nl-workspace:has(>.nl-mobile-top) .nl-league-heading:not([data-format]):not([data-compact=true])'
  const phone = RULES.filter((r) => r.at === '@media(max-width:767px)' && r.selector.includes(':has(>.nl-mobile-top)'))
  const sideways = RULES.filter((r) => r.at === '@media(max-width:767px)and(max-height:500px)')

  it('does not repeat them in the heading below', () => {
    // Measured 2026-12-23 at 280x653 (Fold cover): an imported league's heading ended 496px down with them, 343px without.
    const hidden = phone.filter((r) => /display:\s*none/.test(r.body))
    expect(hidden).toHaveLength(1)
    const parts = hidden[0].selector.split(',').map((one) => one.trim().slice(HEAD.length))
    // Direct children only: the Go-to button inside the synced bar is an .nl-button too, and it must stay.
    expect(parts.sort()).toEqual(['>.nl-button', '>.nl-heading-avatar', '>.nl-member-menu-wrap'])
  })

  it('keeps the league name in the page for screen readers instead of removing it', () => {
    const name = phone.filter((r) => endsOn(r.selector, /\.nl-heading-name>h1$/))
    expect(name).toHaveLength(1)
    expect(name[0].body).toContain('clip:rect(0 0 0 0)')
    expect(name[0].body).not.toMatch(/display:\s*none|visibility:\s*hidden/)
  })

  it('only where a top bar exists, and never on an art banner or the compact strip', () => {
    expect(phone.length).toBe(2)
    expect(sideways.length).toBeGreaterThan(0)
    for (const r of [...phone, ...sideways]) for (const one of r.selector.split(',')) expect(one.trim().startsWith(HEAD)).toBe(true)
  })

  it("an imported redraft league's one-line strip gives its button and notes the whole width", () => {
    // Measured 2026-12-24 at 375px on a real Fantrax league: 153 of 347px, beside the week and two buttons.
    const strip = rulesOf(REDRAFT_CSS).filter((r) => r.selector.includes('[data-compact=true]:has(.nl-synced-bar)'))
    expect(strip).toHaveLength(1)
    expect(strip[0].at).toBe('@media(max-width:767px)')
    expect(strip[0].body).toBe('display:none')
    // Direct children only, and only where the top bar has the settings: the Go-to button inside the bar stays.
    expect(strip[0].selector).toContain(':has(>.nl-mobile-top)')
    expect(strip[0].selector.endsWith('>:is(.nl-button,.nl-member-menu-wrap,.nl-rd-week)')).toBe(true)
  })

  it('held sideways, the badges go and the note sits beside its button', () => {
    expect(sideways.some((r) => endsOn(r.selector, /\.nl-badges$/) && /display:\s*none/.test(r.body))).toBe(true)
    expect(sideways.some((r) => endsOn(r.selector, /\.nl-heading-name$/) && /flex-direction:\s*row/.test(r.body) && /flex-wrap:\s*wrap/.test(r.body))).toBe(true)
    expect(sideways.some((r) => endsOn(r.selector, /\.nl-synced-note$/) && /flex:\s*1 1 220px/.test(r.body))).toBe(true)
  })
})
