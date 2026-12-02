// @vitest-environment jsdom
/**
 * Every League Settings sub-page is drawn in one style that follows the viewer's theme. The older
 * editors use fixed dark-navy Tailwind colours; `components/league/league-admin.css` maps them onto
 * AF Core tokens inside `.af-league-admin`. Measured in Chromium against the real Tailwind output:
 * on the light theme the saved / error / warning notes went from 1.3–1.8:1 contrast to ~5.4:1, and
 * the main button became the same accent button as the rest of the app.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'


const css = readFileSync(join(process.cwd(), 'components/league/league-admin.css'), 'utf8')
const block = css.slice(css.indexOf('One visual style across League Settings'))

describe('one visual style across League Settings', () => {
  it('maps the status colours and the main button onto theme tokens', () => {
    expect(block).toMatch(/text-emerald-[^{]*\{ color: var\(--good\)/)
    expect(block).toMatch(/text-red-[^{]*\{ color: var\(--bad\)/)
    expect(block).toMatch(/text-amber-[^{]*\{ color: var\(--warn\)/)
    expect(block).toMatch(/bg-cyan-600\/80[^{]*\{\s*background: var\(--accent\)/)
  })

  it('never matches a hover: / focus: variant, which would apply all the time', () => {
    // `[class*='border-cyan-']` would also match `focus:border-cyan-500` and paint every input
    // accent while unfocused. Each substring match must be anchored: `^=` or a leading space.
    const unanchored = [...block.matchAll(/\[class\*='([^']*)'\]/g)].map((m) => m[1]).filter((v) => !v.startsWith(' '))
    expect(unanchored).toEqual([])
  })

  it('wraps every editor the Settings hub draws in the theme bridge, pinned to the hub', () => {
    // The old list and center that used to wrap them are gone (2026-12-02); the hub's in-card editor does it now.
    const src = readFileSync(join(process.cwd(), 'components/league-settings/hub/InlineSettingsEditor.tsx'), 'utf8')
    expect(src).toMatch(/return <div className="af-core af-lsh-core-host af-league-admin min-w-0">\{body\}<\/div>/)
    expect(src).toMatch(/^import '@\/components\/league\/league-admin\.css'$/m)
  })
})
