import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type Rule } from 'postcss'

vi.mock('@/lib/analytics/client', () => ({ sendProductAnalyticsBeacon: vi.fn() }))

import { ImportReviewPanel } from '@/components/import/ImportReviewPanel'
import { buildImportReview } from '@/lib/league-import/review/buildImportReview'

/**
 * The review step has two rows of buttons: "Import this league / Back", which floats at the bottom of the
 * screen, and "Refresh preview" at the end of the review panel. One selector floated both, so they sat on
 * the same spot and the import bar covered "Refresh preview" for about 2,000px of scrolling on a phone
 * (measured 2026-12-30). Tab also stopped on it, and on other fields, while they were behind the bar.
 *
 * The panel is the real component; the card and the import bar around it are written out here the way
 * screens/ImportV4.tsx nests them, and the last test checks that nesting against the source.
 */
const read = (path: string) => readFileSync(resolve(__dirname, '../../', path), 'utf8')
const CSS = read('components/core-app/af-import.css')
const SCREEN = read('components/core-app/screens/ImportV4.tsx')

/** The last value the stylesheet gives an element for one property, outside any media query. */
function valueOf(css: string, element: Element, property: string): string | null {
  let value: string | null = null
  postcss.parse(css).walkRules((rule: Rule) => {
    if (rule.parent?.type !== 'root' || !element.matches(rule.selector)) return
    rule.walkDecls(property, (decl) => { value = decl.value })
  })
  return value
}

const review = () =>
  buildImportReview({
    platform: 'sleeper',
    preview: {
      league: { name: 'Sunday Funday', sport: 'NFL', season: 2026, teamCount: 1, settings: { ppr: true } },
      managers: [{ rosterId: '1', teamName: 'Team One', displayName: '', players: ['p1'], starters: ['p1'], reserve: [], taxi: [] }],
      rosterPositions: ['QB'],
      playerMap: { p1: { name: 'Alpha QB', position: 'QB', team: 'BUF' } },
      draftPickCount: 0,
      matchupWeeks: 0,
      reviewFacts: { rosterSize: 1 },
    },
    playerMatches: { p1: true },
  })

function showReviewStep() {
  render(
    <div className="af-core af-im af-im-workspace">
      <section className="af-im-card af-im-card--preview">
        <ImportReviewPanel embedded review={review()} provider="sleeper" onRerun={vi.fn()} />
        <div className="af-im-actions" data-testid="import-bar">
          <button type="button" className="af-btn af-im-submit">Import this league</button>
          <button type="button" className="af-btn af-btn--ghost">Back</button>
        </div>
      </section>
    </div>,
  )
  const refresh = screen.getByTestId('import-review-rerun')
  return { refresh, refreshRow: refresh.closest('.af-im-actions')!, bar: screen.getByTestId('import-bar') }
}

afterEach(cleanup)

describe('review step: the floating import bar', () => {
  it('floats the import bar and leaves "Refresh preview" in the page', () => {
    const { refreshRow, bar } = showReviewStep()
    expect(refreshRow).not.toBe(bar)
    expect(valueOf(CSS, bar, 'position')).toBe('sticky')
    expect(valueOf(CSS, refreshRow, 'position')).toBeNull()
  })

  it('leaves room for the bar when Tab scrolls a field into view', () => {
    const { refresh, bar } = showReviewStep()
    const fields = [refresh, screen.getAllByLabelText('Owner name for Team One')[0], screen.getAllByLabelText('Team name for Team One')[0]]
    // The bar is 66px, or 120px when its two buttons stack at 320px, and it sits 12px off the bottom.
    for (const field of fields) expect(parseInt(valueOf(CSS, field, 'scroll-margin-bottom') ?? '0', 10)).toBeGreaterThanOrEqual(132)
    expect(valueOf(CSS, bar.querySelector('button')!, 'scroll-margin-bottom')).toBeNull()
  })

  it('goes red when the bar rule reaches the review panel again', () => {
    const { refreshRow } = showReviewStep()
    const old = CSS.replace('.af-im-card--preview > .af-im-actions,\n', '.af-im-card--preview .af-im-actions,\n')
    expect(old).not.toBe(CSS)
    expect(valueOf(old, refreshRow, 'position')).toBe('sticky')
  })

  it('the real import bar is still a direct child of the review card', () => {
    const card = SCREEN.slice(SCREEN.indexOf('className="af-im-card af-im-card--preview"'))
    const indent = (line: string) => line.length - line.trimStart().length
    const lines = card.slice(0, card.indexOf('</section>')).split('\n')
    const panel = lines.find((line) => line.includes('{phase.review ? ('))!
    const bars = lines.filter((line) => line.includes('className="af-im-actions"'))
    expect(bars).toHaveLength(1)
    expect(indent(bars[0])).toBe(indent(panel))
  })
})
