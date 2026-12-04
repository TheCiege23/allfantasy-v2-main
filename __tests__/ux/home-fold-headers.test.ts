/**
 * Core home's full-width fold headers are 44px tall (docs/simplify/PLAN.md backlog #10, the owner's
 * call on 2026-12-04). They measured 19-22px: "When things happen" and "Formats in your leagues"
 * (`.af-hg-cardfold`) and "What Home doesn't track yet" (`.af-carry-coverage`). The whole header is
 * the tap target, so it gets the floor at every size. jsdom cannot lay out a page; these pin the rules
 * and the screenshots in the PR are the measurement.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n')

/** The declarations of the first top-level rule whose selector is exactly `selector`. */
function rule(css: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&').replace(/\s+/g, '\\s+')
  const m = css.match(new RegExp(`(?:^|\\n|\\})\\s*${esc}\\s*\\{([^}]*)\\}`))
  if (!m) throw new Error(`no rule for ${selector}`)
  return m[1]
}

describe('core home fold headers are 44px', () => {
  const guide = read('components/core-app/home/af-home-guide.css')
  const carry = read('components/core-app/af-dash-carryover.css')

  it('the card folds ("When things happen", formats) have a 44px header, title centred', () => {
    const body = rule(guide, '.af-core .af-hg-cardfold > details > summary')
    expect(body).toMatch(/min-height:\s*44px/)
    expect(body).toMatch(/align-items:\s*center/)
  })

  it('the card fold header outranks .af-hg-cardhead, whose baseline alignment it replaces', () => {
    // .af-hg-cardhead is (0,1,0) with align-items: baseline; the fold rule is (0,3,2) and must win.
    expect(rule(guide, '.af-hg-cardhead')).toMatch(/display:\s*flex/)
  })

  it('the fold arrow is centred in the taller header, not pinned to its top', () => {
    const body = rule(guide, '.af-core .af-hg-cardfold > details > summary::after')
    expect(body).toMatch(/top:\s*50%/)
    expect(body).toMatch(/translate:\s*0 -50%/)
    expect(body).not.toMatch(/top:\s*2px/)
  })

  it('"What Home doesn\'t track yet" is 44px by padding and keeps its browser triangle', () => {
    const body = rule(carry, '.af-carry-coverage summary')
    expect(body).toMatch(/line-height:\s*20px/)
    expect(body).toMatch(/padding-block:\s*12px/)
    // A flex summary drops the disclosure triangle, which is this fold's only arrow.
    expect(body).not.toMatch(/display:\s*(inline-)?flex/)
  })
})
