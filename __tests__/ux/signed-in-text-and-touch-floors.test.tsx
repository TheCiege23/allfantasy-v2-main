// @vitest-environment jsdom
/**
 * Signed-in floors (docs/simplify/PLAN.md, "Every device", backlog item 7, 2026-12-04): on core home,
 * My Leagues, create league and the league page, every piece of text is 12px or larger and every
 * control a finger can reach is 44px.
 *
 * The device pass measured these signed in against a production build, at 31 phone, tablet, PC and
 * landscape sizes: 0 of 155 page checks were clean. Nothing ran past the screen edge; every failure
 * was 11-11.5px text in shared label styles (`.af-label`, the shell's nav and account menu, the league
 * shell's `nl-*` labels) or a control under 44px on a touch screen. jsdom applies no stylesheet and
 * no media query, so the sizes are measured in a real browser; this pins the rules so an 11px does
 * not creep back into them.
 */
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import ChimmyFloatingActionButton from '@/components/chimmy-surfaces/ChimmyFloatingActionButton'

afterEach(cleanup)

const raw = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
const read = (rel: string) => raw(rel).replace(/\/\*[\s\S]*?\*\//g, '')

/** Every rule whose selector names `cls`, as [selector, body]. Nested @media wrappers are skipped over. */
function rulesFor(css: string, cls: string): Array<[string, string]> {
  const out: Array<[string, string]> = []
  const named = new RegExp(`\\.${cls}(?![\\w-])`)
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (named.test(m[1])) out.push([m[1].trim(), m[2]])
  return out
}
const SMALL = /(?:font-size\s*:\s*|font\s*:\s*(?:[^;{}]*?\s)?)(\d+(?:\.\d+)?)px/g
function sizesIn(body: string): number[] {
  return [...body.matchAll(SMALL)].map((m) => Number(m[1]))
}

const TEXT_FLOOR: Record<string, string[]> = {
  'components/core-app/af-core.css': ['af-label', 'af-search-kbd', 'af-info-tip', 'af-mode-chip'],
  'components/core-app/af-core-shell.css': [
    'af-nav-badge', 'af-import-body', 'af-syncnow', 'af-help-dot', 'af-nav-support', 'af-tabbar-label',
    'af-nav-heading', 'af-account-caret', 'af-account-section', 'af-core-bracket-promo-kicker', 'af-rail-toggle',
  ],
  'components/core-app/home/af-core-home.css': ['af-cardfresh', 'af-decision-plat'],
  'components/core-app/af-scope-switcher.css': ['af-scope-kicker', 'af-scope-caret'],
  'components/core-app/af-my-leagues.css': ['af-ml-select-label'],
  'components/core-app/core-welcome-tour.css': ['af-welcome-kicker'],
  'components/core-app/af-dash-3a.css': ['af3a-label'],
  'components/core-app/home/af-home-glance.css': ['af-hgl-streak'],
  'components/core-app/home/af-home-guide.css': ['af-hg-label', 'af-format-chip', 'af-cal-plat'],
  'components/core-app/screen-guide.css': ['af-sg-can-title'],
  'components/core-app/primitives/af-primitives.css': ['af-pg-eyebrow'],
  'components/league/native/native-league.css': [
    'nl-eyebrow', 'nl-nav-group', 'nl-viewing', 'nl-search', 'nl-chip', 'nl-sport-week', 'nl-bottom-nav',
    'nl-rail-tag', 'nl-rail-mini', 'nl-switcher-group',
  ],
  'components/league/native/screens/redraft-native-screens.css': ['nls-rd-bug-top', 'nls-rd-bug-vs'],
}

describe('text is 12px or larger', () => {
  for (const [file, classes] of Object.entries(TEXT_FLOOR)) {
    const css = read(file)
    for (const cls of classes) {
      it(`${file.split('/').pop()} .${cls}`, () => {
        const rules = rulesFor(css, cls)
        expect(rules.length, `no rule names .${cls}`).toBeGreaterThan(0)
        for (const [sel, body] of rules) for (const px of sizesIn(body)) expect(px, `${sel}`).toBeGreaterThanOrEqual(12)
      })
    }
  }

  it('the base .af-label, which 144 files use, is 12px', () => {
    const [, body] = rulesFor(read('components/core-app/af-core.css'), 'af-label').find(([sel, b]) => sel === '.af-core .af-label' && /font-size/.test(b))!
    expect(sizesIn(body)).toEqual([12])
  })

  it('the support widget and the Chimmy shortcut tip carry no 11px text', () => {
    expect(raw('components/support/SupportCrestWidget.tsx')).not.toMatch(/text-\[(?:10|11)(?:\.5)?px\]/)
    expect(raw('components/shell/ResponsiveNavSystem.tsx')).not.toMatch(/text-\[(?:10|11)(?:\.5)?px\]/)
  })
})

/** The body of every `@media (pointer: coarse)` block in a stylesheet, joined. */
function coarse(css: string): string {
  const out: string[] = []
  const re = /@media[^{]*pointer\s*:\s*coarse[^{]*\{/g
  for (let m = re.exec(css); m; m = re.exec(css)) {
    let depth = 1
    let i = re.lastIndex
    for (; i < css.length && depth; i++) depth += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0
    out.push(css.slice(re.lastIndex, i - 1))
  }
  return out.join('\n')
}

describe('touch targets are 44px', () => {
  it('core shell: Sync now, Contact support, Connect a platform and the bracket links', () => {
    // Since #4588 these live in its "Tablet touch targets" block; ours adds Sync now's centring.
    const block = coarse(read('components/core-app/af-core-shell.css'))
    for (const cls of ['af-syncnow', 'af-nav-support', 'af-import-btn', 'af-core-bracket-promo-button', 'af-core-bracket-promo-browse']) {
      expect(block, cls).toMatch(new RegExp(`\\.${cls}(?![\\w-])[^{]*\\{[^}]*min-height:\\s*44px`))
    }
    expect(block).toMatch(/\.af-core \.af-syncnow \{\s*display: inline-flex;\s*align-items: center;/)
  })

  it('the plan-tokens "?" keeps its look and gets a CENTRED 44px hit area', () => {
    const css = read('components/core-app/af-core-shell.css')
    expect(coarse(css)).toMatch(/\.af-core \.af-help-dot::after\s*\{[^}]*top:\s*50%;\s*left:\s*50%;\s*width:\s*44px;\s*height:\s*44px;\s*transform:\s*translate\(-50%, -50%\)/)
    // An `inset` rule later in the file overrides top/left but keeps the transform, which slid the hit
    // area up and left of the dot. This branch briefly shipped one; never again.
    for (const [sel, body] of rulesFor(css, 'af-help-dot')) {
      if (sel.includes('::after')) expect(body, sel).not.toMatch(/\binset\s*:/)
    }
    // The info tips' own hit area: 15px dot + 15px each side.
    expect(coarse(read('components/core-app/af-core.css'))).toMatch(/\.af-core \.af-info-tip::after\s*\{\s*inset:\s*-15px/)
  })

  it('the dual-screen block stays the last thing in af-core-shell.css', () => {
    const css = read('components/core-app/af-core-shell.css')
    const lastMedia = css.lastIndexOf('@media')
    expect(css.slice(lastMedia, lastMedia + 60)).toContain('horizontal-viewport-segments')
  })

  it('phone top bar: the ↻ menu keeps its 44px and the scope pill takes the slack', () => {
    // `.af-topbar-right` was `flex: 1 1 0`; at 280px it shrank to 15px and the ↻ button sat 21px over search.
    const css = read('components/core-app/af-core-shell.css')
    expect(css).toMatch(/\.af-core\.af-shell:not\(\[data-league-first='true'\]\) \.af-topbar-right \{\s*flex: 0 0 auto;\s*\}/)
    expect(css).toMatch(/\.af-core\.af-shell:not\(\[data-league-first='true'\]\) \.af-topbar \.af-scope \{\s*flex: 1 1 0;\s*min-width: 0;\s*\}/)
    expect(css).not.toMatch(/\.af-core\.af-shell:not\(\[data-league-first='true'\]\) \.af-topbar-right \{\s*flex: 1 1 0;/)
  })

  it('the language chip is 44px on any touch screen, not only under 720px', () => {
    const css = read('components/core-app/af-core.css')
    expect(css).toMatch(/@media \(max-width: 720px\), \(pointer: coarse\) \{\s*\.af-core \.af-mode-chip \{\s*min-height: 44px;/)
  })

  it('My Leagues selects and the home guide links', () => {
    expect(coarse(read('components/core-app/af-my-leagues.css'))).toMatch(/\.af-ml-select select\s*\{\s*min-height:\s*44px/)
    expect(coarse(read('components/core-app/home/af-home-guide.css'))).toMatch(/\.af-hg-more\s*\{[^}]*min-height:\s*44px/)
  })

  it('league page: tabs, heading buttons, rail brand and toggle', () => {
    const block = coarse(read('components/league/native/native-league.css'))
    expect(block).toMatch(/\.nl-button\{min-height:44px;min-width:44px\}/)
    expect(block).toMatch(/\.nl-subtabs button\{min-height:44px\}/)
    expect(block).toMatch(/\.nl-workspace \.nl-brand\{min-height:44px;width:44px\}/)
    expect(block).toMatch(/\.nl-rail:not\(\[data-expanded=true\]\) \.nl-rail-toggle\{width:44px\}/)
  })

  it('tablets and phones held sideways: the 40px controls are 44px on any touch screen', () => {
    // Measured 40px with a strict 44px check (2026-12-04): the rules were phone-only or had no touch rule at all.
    expect(read('components/theme/mode-toggle.css')).toMatch(/@media \(max-width: 720px\), \(pointer: coarse\) \{\s*\.af-mode-picker \.af-mode-picker-option \{ min-height: 44px; \}/)
    const shell = coarse(read('components/core-app/af-core-shell.css'))
    expect(shell).toMatch(/\.af-core \.af-account-links a,\s*\.af-core \.af-account-links \.af-admin-shortcut \{\s*min-height: 44px;/)
    expect(coarse(read('components/core-app/af-core.css'))).toMatch(/\.af-core \.af-search-input \{\s*min-height: 44px;/)
    expect(coarse(read('components/core-app/af-my-leagues.css'))).toMatch(/\.af-ml-search-input \{ min-height: 44px; \}/)
    // The chip's touch rule must come AFTER its 40px base rule, or the base wins on order.
    const guide = read('components/core-app/home/af-home-guide.css')
    const base = guide.search(/\.af-format-chip \{\s*display: inline-flex;[^}]*min-height: 40px;/)
    const touch = guide.indexOf('.af-format-chip { min-height: 44px; }')
    expect(base).toBeGreaterThan(-1)
    expect(touch).toBeGreaterThan(base)
    expect(coarse(read('components/league/native/native-league.css'))).toMatch(/\.nl-nav-group button\{min-height:44px\}\.nl-viewing,\.nl-search\{min-height:44px\}/)
    expect(coarse(read('components/league/native/screens/native-screens.css'))).toMatch(/\.nls-btn, \.nls-btn\[data-size=sm\], \.nls-lrow \.nls-btn\[data-size=sm\], \.nls-table-players td\[data-action\] \.nls-btn \{ min-height: 44px; \}/)
    expect(read('components/league/native/redraft-identity.css')).toMatch(/\.nl-league-heading\[data-compact=true\]>\.nl-button\{width:44px;min-height:44px\}/)
  })

  it('the Chimmy shortcut tip never reaches a touch screen, so its small Dismiss is never tapped', () => {
    // #4588 made the keyboard-shortcut tip mouse-only; its Dismiss is 24px in 12px text, for a mouse.
    const src = raw('components/shell/ResponsiveNavSystem.tsx')
    expect(src).toMatch(/\[@media\(hover:hover\)_and_\(pointer:fine\)\]:lg:block/)
    expect(src).toMatch(/inline-flex min-h-6 items-center text-xs font-medium text-cyan-300/)
  })

  it('the Chimmy button is 52px: `h-13 w-13` does not exist in Tailwind 3.4 and rendered 24px', () => {
    render(<ChimmyFloatingActionButton label="Open Chimmy" />)
    const cls = screen.getByRole('button', { name: 'Open Chimmy' }).className.split(' ')
    expect(cls).toContain('h-[52px]')
    expect(cls).toContain('w-[52px]')
    expect(cls).not.toContain('h-13')
  })
})
