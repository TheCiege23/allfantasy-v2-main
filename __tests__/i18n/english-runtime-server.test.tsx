// @vitest-environment node
/**
 * The server half of lib/i18n/englishRuntime.ts: a server render writes the English it used into the HTML
 * (each used key's whole namespace, for the render right after mount), never the whole ~7,400-key
 * dictionary. Node environment, so the provider takes its server path (`typeof window === "undefined"`).
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup, renderToString } from 'react-dom/server'
import { ServerInsertedHTMLContext } from 'next/dist/shared/lib/server-inserted-html.shared-runtime'
import { LanguageProviderClient, useLanguage } from '@/components/i18n/LanguageProviderClient'
import { englishNamespaceEntries, englishSeedScript } from '@/lib/i18n/englishRuntime'
import { translationsEn } from '@/lib/i18n/translations-en'

function Uses({ keys }: { keys: string[] }) {
  const { t } = useLanguage()
  return <ul>{keys.map((k) => <li key={k}>{t(k)}</li>)}</ul>
}

/** Renders like Next does: collects the provider's server-inserted HTML, then flushes it on demand. */
function serverRender(element: React.ReactNode) {
  const callbacks: Array<() => React.ReactNode> = []
  const html = renderToString(
    <ServerInsertedHTMLContext.Provider value={(cb: () => React.ReactNode) => callbacks.push(cb)}>
      {element}
    </ServerInsertedHTMLContext.Provider>,
  )
  const inserted = () => callbacks.map((cb) => renderToStaticMarkup(<>{cb()}</>)).join('')
  return { html, inserted }
}

/** Runs the inserted scripts against a fresh `self`, returning the seed they build. */
function seedFrom(insertedHtml: string): Record<string, string> {
  const self: Record<string, Record<string, string>> = {}
  for (const m of insertedHtml.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) {
    new Function('self', m[1])(self)
  }
  return self.__AF_EN__ ?? {}
}

const keysIn = (ns: string) => Object.keys(translationsEn).filter((k) => k.startsWith(`${ns}.`))

describe('server render writes the English it used, by namespace', () => {
  it('renders English, and seeds every key of each namespace it touched', () => {
    const { html, inserted } = serverRender(
      <LanguageProviderClient>
        <Uses keys={['theme.selectorTitle', 'theme.selectorTitle']} />
      </LanguageProviderClient>,
    )
    expect(html).toContain(translationsEn['theme.selectorTitle'])
    const seed = seedFrom(inserted())
    // The key ModeToggle renders only after mount rides along with the one it rendered on the server.
    expect(seed['theme.switchShort']).toBe(translationsEn['theme.switchShort'])
    expect(Object.keys(seed).sort()).toEqual(keysIn('theme').sort())
    // Control: the whole dictionary is thousands of keys; this seed is one small namespace.
    expect(Object.keys(translationsEn).length).toBeGreaterThan(5000)
    expect(Object.keys(seed).length).toBeLessThan(50)
  })

  it('writes a key with no English as itself, so hydration renders what the server did', () => {
    const { html, inserted } = serverRender(
      <LanguageProviderClient>
        <Uses keys={['Plain words, not a key']} />
      </LanguageProviderClient>,
    )
    expect(html).toContain('Plain words, not a key')
    expect(seedFrom(inserted())['Plain words, not a key']).toBe('Plain words, not a key')
  })

  it('a later flush carries only what was first used since the previous one', () => {
    const { inserted } = serverRender(
      <LanguageProviderClient>
        <Uses keys={['theme.selectorTitle']} />
      </LanguageProviderClient>,
    )
    expect(Object.keys(seedFrom(inserted())).length).toBe(keysIn('theme').length)
    expect(inserted()).toBe('')
  })

  it('the script carries the request nonce', () => {
    const { inserted } = serverRender(
      <LanguageProviderClient nonce="n0nce-123">
        <Uses keys={['theme.selectorTitle']} />
      </LanguageProviderClient>,
    )
    expect(inserted()).toContain('nonce="n0nce-123"')
  })

  it('namespaces split at the first dot', () => {
    expect(Object.keys(englishNamespaceEntries('theme')).sort()).toEqual(keysIn('theme').sort())
  })
})

describe('englishSeedScript', () => {
  it('cannot be closed early by the copy it carries, and survives line separators', () => {
    const text = `a </script><script>alert(1)</script> ${String.fromCharCode(0x2028)} b`
    const script = englishSeedScript({ k: text })
    expect(script).not.toContain('</script>')
    expect(script).not.toContain(String.fromCharCode(0x2028))
    const self: Record<string, Record<string, string>> = {}
    new Function('self', script)(self)
    expect(self.__AF_EN__.k).toBe(text)
  })

  it('adds to a seed already on the page', () => {
    const self: Record<string, Record<string, string>> = {}
    new Function('self', englishSeedScript({ a: '1' }))(self)
    new Function('self', englishSeedScript({ b: '2' }))(self)
    expect(self.__AF_EN__).toEqual({ a: '1', b: '2' })
  })
})

describe('the provider does not bundle a dictionary', () => {
  it('has no static import of a translations file', () => {
    const src = readFileSync(path.resolve(__dirname, '../../components/i18n/LanguageProviderClient.tsx'), 'utf8')
    expect(src).not.toMatch(/^\s*import[^;]*from\s+["']@\/lib\/i18n\/translations(-en)?["']/m)
  })
})
