import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type AtRule, type Declaration, type Root } from 'postcss'
import { describe, expect, it } from 'vitest'

/**
 * A spanned Surface Duo (~1114×720) gets the desktop shell, and the page used to run across the
 * physical hinge at x≈540. The shell now lays out around it with the CSS Viewport Segments API:
 * rail + nav on the left screen, `.af-main` on the right, the hinge as `.af-main`'s left margin.
 *
 * Parsed with postcss rather than grepped: the block's own comment names every selector and
 * `env()` it uses, and a text search would match that prose as readily as the rules (CLAUDE.md,
 * "a source-inspection test can match its own explanatory comment"). Comments are not nodes here.
 *
 * This asserts the stylesheet's structure. The layout itself was measured with the hinge emulated
 * through CDP (see the block's comment): page at 574–1114, 0 text boxes on the hinge, both rail states.
 */

const CSS = readFileSync(resolve(__dirname, '../../components/core-app/af-core-shell.css'), 'utf8')
const ROOT: Root = postcss.parse(CSS)

const SPANNED = '(horizontal-viewport-segments: 2) and (min-width: 1081px)'
const SPANNED_WIDE = '(horizontal-viewport-segments: 2) and (min-width: 1281px)'

function blocks(params: string): AtRule[] {
  const out: AtRule[] = []
  ROOT.walkAtRules('media', (a) => {
    if (a.params === params) out.push(a)
  })
  return out
}

function decls(block: AtRule, selector: string): Record<string, string> {
  const o: Record<string, string> = {}
  block.walkRules((r) => {
    if (r.selector !== selector) return
    r.walkDecls((d) => {
      o[d.prop] = d.value
    })
  })
  return o
}

const isSegmentsQuery = (a: AtRule) => a.name === 'media' && /horizontal-viewport-segments/.test(a.params)

describe('the dual-screen (viewport segments) shell layout', () => {
  it('exists once per width, at top level, last in the file — so it wins by order', () => {
    const spanned = blocks(SPANNED)
    const wide = blocks(SPANNED_WIDE)
    expect(spanned).toHaveLength(1)
    expect(wide).toHaveLength(1)
    expect(spanned[0].parent?.type).toBe('root')
    expect(wide[0].parent?.type).toBe('root')

    const topLevel = ROOT.nodes.filter((n) => n.type !== 'comment')
    expect(topLevel.slice(-2)).toEqual([spanned[0], wide[0]])
  })

  it('measures the left screen and the hinge from the segment env() values', () => {
    const vars = decls(blocks(SPANNED)[0], '.af-core.af-shell')
    expect(vars['--af-seg-left']).toBe(
      'calc(env(viewport-segment-right 0 0, 0px) - env(safe-area-inset-left, 0px))',
    )
    expect(vars['--af-seg-hinge']).toBe(
      'calc(env(viewport-segment-left 1 0, 0px) - env(viewport-segment-right 0 0, 0px))',
    )
  })

  it('fills the left screen with rail + nav in every rail state, and keeps three tracks', () => {
    const b = blocks(SPANNED)[0]
    expect(decls(b, ".af-core.af-shell:not([data-rail-open='true'])")['grid-template-columns']).toBe(
      '68px calc(var(--af-seg-left) - 68px) minmax(0, 1fr)',
    )
    expect(decls(b, ".af-core.af-shell[data-rail-open='true']")['grid-template-columns']).toBe(
      '280px calc(var(--af-seg-left) - 280px) minmax(0, 1fr)',
    )
    expect(decls(blocks(SPANNED_WIDE)[0], '.af-core.af-shell:not([data-rail-open])')['grid-template-columns']).toBe(
      '300px calc(var(--af-seg-left) - 300px) minmax(0, 1fr)',
    )
  })

  it('pulls the page off the hinge onto the right screen', () => {
    expect(decls(blocks(SPANNED)[0], '.af-core.af-shell .af-main')['margin-left']).toBe('var(--af-seg-hinge)')
  })

  it('does not leak: no segment value or segment variable is used outside a segments query', () => {
    const leaks: string[] = []
    ROOT.walkDecls((d: Declaration) => {
      if (!/viewport-segment|--af-seg-/.test(`${d.prop}:${d.value}`)) return
      let p = d.parent
      while (p && p.type !== 'root') {
        if (p.type === 'atrule' && isSegmentsQuery(p as AtRule)) return
        p = p.parent as typeof p
      }
      leaks.push(`${(d.parent as { selector?: string }).selector ?? '?'} { ${d.prop}: ${d.value} }`)
    })
    expect(leaks).toEqual([])
  })

  it('gives the one-screen-wide top bar two rows: search first, buttons second', () => {
    const b = blocks(SPANNED)[0]
    expect(decls(b, '.af-core.af-shell .af-topbar')['flex-wrap']).toBe('wrap')
    expect(decls(b, '.af-core.af-shell .af-topbar .af-search-wrap').flex).toBe('1 1 100%')
  })

  it('touches only the grid, the page margin and the top bar wrap — nothing else changes on a spanned Duo', () => {
    const props = new Set<string>()
    for (const b of [...blocks(SPANNED), ...blocks(SPANNED_WIDE)]) b.walkDecls((d) => void props.add(d.prop))
    expect([...props].sort()).toEqual([
      '--af-seg-hinge',
      '--af-seg-left',
      'flex',
      'flex-wrap',
      'grid-template-columns',
      'margin-left',
    ])
  })
})
