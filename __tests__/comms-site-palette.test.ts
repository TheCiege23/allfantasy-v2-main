import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The chat window wears the site's colours and the league's theme (owner, 2026-12-20: "make it
 * match the rest of the site"). It used to pin a grey-black ground and a mint accent of its own, so
 * a dynasty league's gold bubble opened a mint window and AF mode's purple stopped at its edge.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const COMMS = strip(read('components/core-app/af-comms.css'))
const CORE = strip(read('components/core-app/af-core.css'))

function tokens(body: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim().toLowerCase().replace(/\s+/g, ' ')
  return out
}
/** An absent block reads as empty, so every token check below fails on its own rather than the file. */
function block(css: string, re: RegExp): Record<string, string> {
  const m = css.match(re)
  return m ? tokens(m[1]) : {}
}
const norm = (v: string | undefined) => (v ?? '').replace(/\s/g, '').replace(/0\.10\)/, '0.1)')

const SHARED = ['--bg', '--surface', '--surface2', '--text', '--text2', '--muted', '--faint', '--accent', '--accent-ink', '--accent-soft', '--accent-line']

describe('chat palette = site palette', () => {
  const chatDark = block(COMMS, /\n\.af-cm \{([^}]*--bg:[^}]*)\}/)
  const coreDark = block(CORE, /(?:^|\n)\.af-core \{([^}]*)\}/)
  const chatAf = block(COMMS, /html\[data-mode='af'\] \.af-cm,\s*html\[data-mode='legacy'\] \.af-cm \{([^}]*)\}/)
  const coreAf = block(CORE, /html\[data-mode='legacy'\] \.af-core,\s*html\[data-mode='af'\] \.af-core \{([^}]*)\}/)

  it('read real blocks (a regex that matched nothing would compare undefined to undefined)', () => {
    for (const t of SHARED) {
      expect(coreDark[t], `core ${t}`).toBeTruthy()
      expect(coreAf[t], `core AF ${t}`).toBeTruthy()
      expect(chatDark[t], `chat ${t}`).toBeTruthy()
      expect(chatAf[t], `chat AF ${t}`).toBeTruthy()
    }
  })
  it.each(SHARED)('dark %s matches the site', (t) => expect(norm(chatDark[t])).toBe(norm(coreDark[t])))
  it.each(SHARED)('AF mode %s matches the site', (t) => expect(norm(chatAf[t])).toBe(norm(coreAf[t])))
})

describe('the league theme reaches inside the window', () => {
  it.each([
    ['dynasty', String.raw`\.af-core\.af-shell\[data-dynasty-background=true\] \.af-cm\[data-mode\] \{([^}]*)\}`, '--dyn-'],
    ['redraft', String.raw`\.af-core\.af-shell\[data-format=redraft\] \.af-cm\[data-mode\] \{([^}]*)\}`, '--rd-'],
  ])('%s sets the fill stops and ink on .af-cm[data-mode] from its own tokens', (_name, re, prefix) => {
    const t = block(COMMS, new RegExp(re))
    for (const k of ['--cm-a', '--cm-b', '--cm-on']) expect(t[k], k).toContain(`var(${prefix}`)
  })
  it.each([
    ['dynasty', String.raw`\.af-core\.af-shell\[data-dynasty-background=true\] \.af-cm \{([^}]*)\}`, '--dyn-'],
    ['redraft', String.raw`\.af-core\.af-shell\[data-format=redraft\] \.af-cm \{([^}]*)\}`, '--rd-'],
  ])('%s sets the accent family', (_name, re, prefix) => {
    const t = block(COMMS, new RegExp(re))
    for (const k of ['--accent', '--accent-ink', '--accent-soft', '--accent-line']) expect(t[k], k).toContain(`var(${prefix}`)
  })
})

describe('filled controls draw from the theme tokens, not a fixed teal', () => {
  const layer = COMMS.slice(COMMS.indexOf('.af-cm[data-mode] {'))
  it('found the visual-pass layer', () => expect(layer.length).toBeGreaterThan(1000))
  it.each(['#5eead4', '#22d3ee', '#0d9488', 'rgba(94, 234, 212', 'rgba(34, 211, 238'])('no %s left in it', (lit) => {
    expect(layer.toLowerCase()).not.toContain(lit)
  })
  it.each(['.af-cm-tabcount', '.af-cm-threadrow-unread', '.af-cm-pick-start', '.af-chat-send:not(:disabled)', '.af-cm-send:not(:disabled)'])(
    '%s is filled with var(--cm-fill)',
    (sel) => {
      const i = layer.indexOf(sel)
      expect(i, sel).toBeGreaterThan(-1)
      expect(layer.slice(i, layer.indexOf('}', i))).toContain('var(--cm-fill)')
    },
  )
})
