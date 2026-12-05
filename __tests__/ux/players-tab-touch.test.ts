/**
 * The league Players tab (`?view=players`, app/league/[leagueId]/tabs/PlayersTab.tsx) meets the plan's floor:
 * 12px text, and 44px touch targets on any touch screen (docs/simplify/PLAN.md backlog #10, the last item left
 * from the signed-in device pass). It had 11px stat headers and labels and 32-40px filters, position chips,
 * inputs and selects on tablets. jsdom cannot lay out a page; these pin the rules.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n')

const tab = read('app/league/[leagueId]/tabs/PlayersTab.tsx')
/** Comments stripped, so a note above a rule is not read as part of its selector. */
const css = read('app/league/[leagueId]/tabs/players-tab.css').replace(/\/\*[\s\S]*?\*\//g, '')
const redraft = read('components/league/native/screens/redraft-native-screens.css')

/** The body of the `@media (pointer: coarse)` block (its braces balanced, not just the first `}`). */
function coarseBlock(src: string): string {
  const start = src.indexOf('@media (pointer: coarse)')
  if (start < 0) throw new Error('no (pointer: coarse) block')
  const open = src.indexOf('{', start)
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i)
  }
  throw new Error('unbalanced (pointer: coarse) block')
}

/** The declarations of the rule in `block` whose selector list contains `selector`. */
function ruleWith(block: string, selector: string): string {
  for (const m of block.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].split(',').map((s) => s.trim()).includes(selector)) return m[2]
  }
  throw new Error(`no rule for ${selector}`)
}

describe('the Players tab text is 12px or larger', () => {
  it('no 9-11px Tailwind text sizes are left in the tab', () => {
    expect(tab).not.toMatch(/text-\[(9|10|10\.5|11|11\.5)px\]/)
  })

  it('the redraft position pill beside a player is 12px', () => {
    expect(redraft).toMatch(/\.rdp-meta \.nls-pos \{[^}]*font-size:\s*12px/)
    expect(redraft).not.toMatch(/\.rdp-meta \.nls-pos \{[^}]*font-size:\s*11px/)
  })
})

describe('the Players tab has 44px touch targets on touch screens', () => {
  it('the tab loads its own stylesheet', () => {
    expect(tab).toMatch(/^import '\.\/players-tab\.css'$/m)
  })

  const block = coarseBlock(css)

  it.each([
    ['sub-tabs', '.rdp.rdp .rdp-sub.rdp-sub'],
    ['position chips', '.rdp.rdp .rdp-posbtn.rdp-posbtn'],
    ['filter toggles', '.rdp.rdp .rdp-toggle.rdp-toggle'],
    ['the Projection / Stats switch', '.rdp.rdp .rdp-seg.rdp-seg button'],
    ['season and sort selects', '.rdp.rdp .rdp-select.rdp-select'],
    ['the search fields', '.rdp.rdp .rdp-input.rdp-input'],
    ['the player row', '.rdp.rdp .rdp-row.rdp-row > button:not(.rdp-watch)'],
  ])('%s get a 44px floor', (_name, selector) => {
    expect(ruleWith(block, selector)).toMatch(/min-height:\s*44px/)
  })

  it('the watchlist star keeps its look and gets a 44px hit area (28px + 8px on each side)', () => {
    expect(ruleWith(block, '.rdp.rdp .rdp-watch.rdp-watch')).toMatch(/position:\s*relative/)
    const ring = ruleWith(block, '.rdp.rdp .rdp-watch.rdp-watch::after')
    expect(ring).toMatch(/inset:\s*-8px/)
    expect(tab).toMatch(/rdp-watch[^"`]*\bh-7 w-7\b/)
  })

  it('the touch rules outrank the redraft workspace rules (0,3,0), which set 32-36px', () => {
    // `.rdp.rdp .rdp-sub.rdp-sub` is (0,4,0). Without the doubling, redraft's 36px would win on a tablet.
    expect(redraft).toMatch(/\.nl-workspace\[data-format=redraft\] \.rdp-select \{[^}]*min-height:\s*32px/)
    for (const m of block.matchAll(/([^{}]+)\{/g)) {
      for (const sel of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
        expect(sel.startsWith('.rdp.rdp ')).toBe(true)
      }
    }
  })

  it('a mouse keeps the compact sizes: every 44px rule is inside the touch block', () => {
    const outside = css.replace(coarseBlock(css), '')
    expect(outside).not.toMatch(/min-height:\s*44px/)
  })
})
