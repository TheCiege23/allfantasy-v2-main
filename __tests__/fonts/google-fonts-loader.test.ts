/**
 * The Google Fonts stylesheet is added by a script so it no longer blocks the first paint
 * (2026-12-12: PageSpeed measured 750 ms on mobile waiting on it).
 */
// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'

import { GOOGLE_FONTS_LOADER_SCRIPT, GOOGLE_FONTS_STYLESHEET_HREF } from '@/lib/fonts/googleFontsStylesheet'

const runLoader = () => new Function(GOOGLE_FONTS_LOADER_SCRIPT)()
const fontLinks = () =>
  [...document.head.getElementsByTagName('link')].filter(
    (l) => l.rel === 'stylesheet' && l.getAttribute('href') === GOOGLE_FONTS_STYLESHEET_HREF,
  )

beforeEach(() => {
  document.head.innerHTML = ''
})

describe('Google Fonts loader script', () => {
  it('adds the stylesheet to <head>', () => {
    runLoader()
    expect(fontLinks()).toHaveLength(1)
  })

  it('adds it once however often it runs', () => {
    runLoader()
    runLoader()
    expect(fontLinks()).toHaveLength(1)
  })

  it('still loads every face the app asks for', () => {
    for (const family of ['Archivo', 'JetBrains+Mono', 'Caveat', 'Cinzel', 'Bebas+Neue', 'Creepster', 'Pirata+One']) {
      expect(GOOGLE_FONTS_STYLESHEET_HREF).toContain(`family=${family}`)
    }
    expect(GOOGLE_FONTS_STYLESHEET_HREF).toContain('display=swap')
  })
})

describe('app/layout.tsx', () => {
  const layout = readFileSync(path.join(process.cwd(), 'app/layout.tsx'), 'utf8')

  it('runs the loader with the request nonce, and renders no blocking font stylesheet', () => {
    expect(layout).toMatch(/^\s*<script id="af-google-fonts" nonce=\{nonce\} dangerouslySetInnerHTML=\{\{ __html: GOOGLE_FONTS_LOADER_SCRIPT \}\} \/>/m)
    // A statement, not the history comment: a JSX <link> whose href is the Google stylesheet.
    expect(layout).not.toMatch(/^\s*href="https:\/\/fonts\.googleapis\.com/m)
  })
})
