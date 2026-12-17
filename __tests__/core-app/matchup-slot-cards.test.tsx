/**
 * The Matchup board is one card per lineup slot (af-matchup-rows.css, 2026-12-16), the card My team draws.
 * One sheet lays it out. Three sheets and eleven width queries used to, and a fix in one was undone by another.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import postcss, { type AtRule, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

const read = (f: string) => readFileSync(join(process.cwd(), 'components/core-app', f), 'utf8')
const ROWS = read('af-matchup-rows.css')
const SCREEN = read('screens/MatchupCards.tsx')

type Found = { at: string; selector: string; decls: Record<string, string> }
function rules(css: string): Found[] {
  const out: Found[] = []
  postcss.parse(css).walkRules((rule: Rule) => {
    const at: string[] = []
    for (let p = rule.parent; p && p.type !== 'root'; p = p.parent) at.push(`@${(p as AtRule).name} ${(p as AtRule).params}`)
    const decls: Record<string, string> = {}
    rule.walkDecls((d) => { decls[d.prop] = d.value })
    for (const selector of rule.selectors) out.push({ at: at.join(' / '), selector, decls })
  })
  return out
}
const LAYOUT = /^(display|grid|flex|gap|column-gap|row-gap|padding|width|height|min-width|min-height|position|justify|align|border-radius|background-image|-webkit-line-clamp|overflow$|white-space)/
const PART = /\.af-mu-(board|board-row|board-head|slot|half|half-text|half-name|half-sub|half-pts|half-game|portrait|face|club)(\[[^\]]*\]|:[\w-]+)*$/

/** Layout declared for a part of the card, outside the sheet that owns it. */
function strays(css: string): string[] {
  return rules(css)
    .filter((r) => PART.test(r.selector))
    .flatMap((r) => Object.keys(r.decls).filter((p) => LAYOUT.test(p)).map((p) => `${r.selector} { ${p} }`))
}

describe('the Matchup slot cards', () => {
  it('🛑 only af-matchup-rows.css lays a slot out', () => {
    for (const f of ['af-matchup.css', 'af-matchup-gamelines.css', 'af-core-redraft-matchup.css']) expect([f, strays(read(f))]).toEqual([f, []])
    // The guard can fail: these are rules the old sheets carried.
    expect(strays('@container af-mu (max-width: 760px) { .af-mu-board-row { gap: 5px } }')).toHaveLength(1)
    expect(strays(".af-core.af-shell[data-format=redraft] .af-mu-half[data-gs='live'][data-align='left'] { padding-left: 6px }")).toHaveLength(1)
  })

  it('is loaded after every sheet that tints it', () => {
    const at = (f: string) => SCREEN.indexOf(`${f}'`)
    expect(at('af-matchup-rows.css')).toBeGreaterThan(-1)
    for (const f of ['af-matchup.css', 'af-matchup-gamelines.css', 'af-core-redraft-matchup.css']) {
      expect(at(f)).toBeGreaterThan(-1)
      expect(at('af-matchup-rows.css')).toBeGreaterThan(at(f))
    }
  })

  it('is boxed: a gap between cards, and a rounded border on each', () => {
    const find = (selector: string) => rules(ROWS).find((r) => r.at === '' && r.selector === selector)?.decls
    expect(find('.af-mu-board')).toMatchObject({ gap: '8px', container: 'af-mu-board / inline-size' })
    expect(find('.af-mu-board-row')).toMatchObject({ border: '1px solid var(--line)', 'border-radius': '14px' })
  })

  it('wraps a long name instead of cutting it off, and no text is under 11px', () => {
    expect(ROWS).not.toMatch(/ellipsis|line-clamp/)
    for (const r of rules(ROWS)) if (r.decls['font-size']) expect(parseFloat(r.decls['font-size'])).toBeGreaterThanOrEqual(11)
  })

  it('keys on the board’s own width, with no query inside another', () => {
    const names: string[] = []
    postcss.parse(ROWS).walkAtRules((a) => {
      expect(a.parent?.type).toBe('root')
      names.push(`${a.name} ${a.params}`)
    })
    expect(names.filter((n) => n.startsWith('container')).every((n) => n.includes('af-mu-board ('))).toBe(true)
    expect(names.filter((n) => /^media .*width/.test(n))).toEqual([])
  })

  it('opens the player from anywhere on his half, and from no further', () => {
    const trigger = rules(ROWS).find((r) => r.selector === '.af-core .af-mu-half-name > .af-pc-trigger')?.decls
    const area = rules(ROWS).find((r) => r.selector === '.af-core .af-mu-half-name > .af-pc-trigger::after')?.decls
    expect(trigger?.position).toBe('static')
    expect(area).toMatchObject({ position: 'absolute', inset: '0', transform: 'none' })
    expect(rules(ROWS).find((r) => r.at === '' && r.selector === '.af-mu-half')?.decls.position).toBe('relative')
  })

  it('names no colour of its own: themes own colour through tokens', () => {
    const code = ROWS.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(code).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/)
  })
})
