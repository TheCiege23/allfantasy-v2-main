import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const COMPONENT = fs.readFileSync(
  path.join(process.cwd(), 'components', 'core-app', 'screens', 'Portfolio.tsx'),
  'utf8',
)
const LOADER = fs.readFileSync(
  path.join(process.cwd(), 'lib', 'core-app', 'portfolio.ts'),
  'utf8',
)
const CSS = fs.readFileSync(
  path.join(process.cwd(), 'components', 'core-app', 'af-portfolio.css'),
  'utf8',
)
const CORE_PAGE = fs.readFileSync(
  path.join(process.cwd(), 'app', 'core', '(shell)', '[[...screen]]', 'page.tsx'),
  'utf8',
)

/** Mirrors leagueMonogram in the component. */
function monogram(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => /[a-z]/i.test(w))
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase()
  return (words[0] ?? name).slice(0, 2).toUpperCase()
}

describe('league artwork reaches the card', () => {
  /*
   * ⚠ `logoUrl` IS NULL ON ALL 115 PRODUCTION LEAGUES and has never been
   * written; `avatarUrl` is populated on 48. Reading the empty column is why no
   * league art has ever appeared anywhere in the app.
   */
  /*
   * ⚠ THIS FORBADE THE SUBSTRING `logoUrl: true` AND COULD NOT TELL TWO
   * OPPOSITE BEHAVIOURS APART. The hazard is the loader reading the empty
   * column INSTEAD of `avatarUrl`. The same assertion also went red on the
   * loader reading it FIRST AND FALLING BACK, which is the behaviour we want:
   * `leagueArtUrl` returns a `logoUrl` only when it is a real http(s) url, so
   * while the column is null on all 115 leagues the rendered result is
   * unchanged, and a commissioner who does upload one is finally seen.
   *
   * A source-string scan cannot separate "instead" from "first". So assert the
   * WIRING here and let `leagueArtUrl`'s own tests in core-boards.test.tsx
   * carry the semantics -- they already pin both the preference and the
   * fallback.
   */
  it('selects avatarUrl and routes it through the expander', () => {
    expect(LOADER).toContain('avatarUrl: true')
    // `leagueImageUrl` is `leagueArtUrl` with the league's AF crest as the fallback (2026-11-28).
    expect(LOADER).toContain('leagueImageUrl(')
  })

  /*
   * The original hazard, stated so it can only match the thing that was wrong:
   * the row's artwork must never BE the empty column.
   */
  it('never hands the empty column straight to the row', () => {
    expect(LOADER).not.toMatch(/avatarUrl:\s*t\.league\?\.logoUrl/)
  })

  it('carries it onto the row payload', () => {
    expect(LOADER).toMatch(/avatarUrl: t\.league\?\.avatarUrl \?\? null/)
    expect(LOADER).toMatch(/avatarUrl: string \| null/)
  })

  /* There was no artwork element at all — nothing would have drawn it. */
  it('renders an artwork element on the row', () => {
    expect(COMPONENT).toContain('af-pf-row-art')
    expect(COMPONENT).toContain('af-pf-art-img')
    expect(COMPONENT).toContain('l.avatarUrl')
  })
})

describe('the missing-avatar case is the common one', () => {
  /*
   * ⚠ 67 OF 115 LEAGUES HAVE NO AVATAR, so a broken-image glyph on more than
   * half the rows would read as the page being broken. The monogram is the base
   * layer and is always painted.
   */
  it('always paints a monogram beneath the image', () => {
    const artAt = COMPONENT.indexOf('af-pf-row-art')
    const block = COMPONENT.slice(artAt, artAt + 700)
    const markAt = block.indexOf('af-pf-art-mark')
    const imgAt = block.indexOf('af-pf-art-img')
    expect(markAt).toBeGreaterThan(-1)
    /* Mark first: the image is layered on top of it, not swapped for it. */
    expect(markAt).toBeLessThan(imgAt)
  })

  it('removes a broken image so the monogram shows through', () => {
    expect(COMPONENT).toMatch(/onError=\{\(e\) => \{\s*e\.currentTarget\.remove\(\)/)
  })

  it('marks the badge decorative for screen readers', () => {
    const artAt = COMPONENT.indexOf('af-pf-row-art')
    expect(COMPONENT.slice(artAt - 60, artAt + 40)).toContain('aria-hidden')
    expect(COMPONENT).toMatch(/className="af-pf-art-img"[\s\S]{0,120}alt=""/)
  })
})

describe('leagueMonogram', () => {
  it.each([
    ['Beta 1 Zombie League', 'BZ'],
    ['KBFL', 'KB'],
    ['World Football League', 'WF'],
    ['Four Horsemen All-Stars 2023', 'FH'],
  ])('reduces %s to %s', (name, expected) => {
    expect(monogram(name)).toBe(expected)
  })

  /* A digit is not an initial — "Beta 1 Zombie" must not become "B1". */
  it('skips numeric words when picking initials', () => {
    expect(monogram('Beta 1 Zombie League')).not.toContain('1')
  })
})

describe('layout', () => {
  /*
   * A fractional artwork column would let a long league name squeeze the badge
   * into an ellipse, and a round mark that is not round reads as broken.
   */
  it('gives the badge a fixed column', () => {
    expect(CSS).toMatch(/grid-template-columns:\s*32px/)
    expect(CSS).toMatch(/\.af-pf-row-art\s*\{[\s\S]*?width:\s*32px/)
  })

  it('crops the image rather than distorting it', () => {
    expect(CSS).toMatch(/\.af-pf-art-img\s*\{[\s\S]*?object-fit:\s*cover/)
  })
})

describe('the roster count says whose roster it is', () => {
  /*
   * ⚠ REPORTED AS A WRONG PLAYER COUNT, AND IT WAS NOT. "8 players" sat directly
   * beside "20-team league", so two numbers about the same league disagreed by
   * an order of magnitude and read as a bug. The count was always the USER'S
   * roster; only the label was ambiguous.
   */
  it('no longer prints a bare "N players"', () => {
    expect(COMPONENT).not.toMatch(/\{l\.rosterCount\} players/)
  })

  it('attributes the number to the reader', () => {
    expect(COMPONENT).toMatch(/\{l\.rosterCount\}\s*on your roster/)
  })

  /* The two absent states stay distinct — null is not zero. */
  it('keeps "not imported" and "imported but empty" as separate sentences', () => {
    expect(COMPONENT).toContain('no roster imported')
    expect(COMPONENT).toContain('no roster data')
  })
})

/*
 * The 12-card "portfolio risk map" (#882) was replaced on 2026-09-16 by the cross-league board
 * (components/core-app/portfolio/PortfolioBoard.tsx). These pin what that block guaranteed, in the
 * form it now takes; the numbers themselves are covered in __tests__/core-app/portfolioView.test.ts.
 */
const BOARD = fs.readFileSync(
  path.join(process.cwd(), 'components', 'core-app', 'portfolio', 'PortfolioBoard.tsx'),
  'utf8',
)

describe('portfolio cross-league board', () => {
  it('loads the stored insights only for the portfolio screen', () => {
    const load = CORE_PAGE.slice(CORE_PAGE.indexOf('const [portfolio, portfolioInsights,'), CORE_PAGE.indexOf('const portfolioFilter'))
    expect(load).toMatch(/activeKey === 'portfolio'\s*\?\s*await Promise\.all\(/)
    expect(load).toContain('readPortfolioInsights(')
    expect(load).toContain('readPortfolioSummary(')
    expect(CORE_PAGE).toContain('insights={portfolioInsights?.data ?? null}')
    expect(CORE_PAGE).not.toContain('exposure={portfolioExposure}')
  })

  it('keeps the inventory list when the board cannot be built', () => {
    expect(COMPONENT).toContain('The cross-league board could not be built just now.')
    expect(COMPONENT).toMatch(/<LeagueList leagues=\{leagues\} total=\{leagues\.length\} filtered=\{false\}/)
  })

  it('turns risk into visible levels with a count in every cell and a legend', () => {
    expect(BOARD).toContain('Risk heatmap')
    expect(BOARD).toMatch(/label: 'High', swatch: <LevelSwatch level=\{3\} \/>/)
    expect(CSS).toMatch(/\.af-pfc-cell\[data-level='3'\]\s*\{\s*background: var\(--pf-heat-3\)/)
  })

  it('is touch-friendly on a phone: one scrolling chip row and 44px targets', () => {
    expect(CSS).toMatch(/@media \(max-width: 720px\) \{[\s\S]*?\.af-pfb-chiprow \{\s*flex-wrap: nowrap;\s*overflow-x: auto;/)
    expect(CSS).toMatch(/@media \(max-width: 720px\) \{[\s\S]*?\.af-pfc-cell \{ height: 44px; \}/)
    expect(CSS).toMatch(/\.af-pfc-scroll \{ overflow-x: auto;/)
  })
})
