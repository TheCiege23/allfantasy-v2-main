/**
 * English UI copy at runtime, without the whole dictionary in every page's JavaScript.
 *
 * 🛑 WHY (2026-12-12). `LanguageProviderClient` sits in the root layout, so a static import of
 * `translations-en.ts` (~7,400 keys, ~530 KB of source, ~147 KB gzipped) shipped on EVERY page and had to
 * download and parse before the page could hydrate. Now:
 *
 *  1. On the server the provider waits for the full dictionary (`loadEnglish`, a local import) and
 *     records every key the page's render asks for.
 *  2. The HTML carries, as `self.__AF_EN__` (`englishSeedScript`), every key in each NAMESPACE the render
 *     used (the part before the first dot: `theme.selectorTitle` brings all of `theme.*`). Hydration needs
 *     only the keys the server rendered; the rest of the namespace is for the render right after mount.
 *     A component that shows a placeholder on the server and its real label once mounted (ModeToggle:
 *     `theme.selectorTitle`, then `theme.switchShort`) takes its keys from one namespace, and that label
 *     must not wait for the full dictionary. Measured 2026-12-12: with used keys alone, ModeToggle showed
 *     the raw key `theme.switchShort` in the header of every page until the dictionary arrived.
 *  3. The browser starts loading the full dictionary as its own chunk as soon as the provider's module
 *     runs, without holding up hydration. Text rendered later (menus, data fetched in the browser, the
 *     next page) reads it from there.
 *
 * Until step 3 finishes, a key outside the seed has no English yet: `lookupEnglish` returns undefined,
 * the provider renders nothing for it (never the raw key), and re-renders once the chunk lands.
 */

export type Dictionary = Record<string, string>

/** The global the server-written seed scripts fill in. */
export const ENGLISH_SEED_GLOBAL = '__AF_EN__'

declare global {
  interface Window {
    __AF_EN__?: Dictionary
  }
}

/*
 * Held on globalThis rather than in module scope: one copy per page (browser) or per process (server)
 * whatever re-evaluates this module — a test's `vi.resetModules()` re-imports components that must still
 * find the dictionary already loaded.
 */
type Store = {
  full: Dictionary | null
  loading: Promise<Dictionary> | null
  byNamespace: Map<string, Dictionary> | null
  /** Keys asked for before the dictionary arrived (browser). Read by tests and page measurements. */
  missed: Set<string>
}
const STORE_KEY = '__afEnglishRuntime__'
function store(): Store {
  const g = globalThis as typeof globalThis & { [STORE_KEY]?: Store }
  return (g[STORE_KEY] ??= { full: null, loading: null, byNamespace: null, missed: new Set() })
}

function seed(): Dictionary | undefined {
  return typeof window === 'undefined' ? undefined : window.__AF_EN__
}

/** True once the full dictionary is in memory. */
export function englishLoaded(): boolean {
  return store().full !== null
}

/**
 * The English copy for a key. Undefined when the key does not exist, or (before `loadEnglish` finishes)
 * when the page's seed does not carry it.
 */
export function lookupEnglish(key: string): string | undefined {
  const { full } = store()
  if (full) return full[key]
  return seed()?.[key]
}

/** True when the seed has an entry for this key (the server wrote it, even as a key with no copy). */
export function seededEnglish(key: string): boolean {
  const s = seed()
  return !!s && Object.prototype.hasOwnProperty.call(s, key)
}

/** Records a key asked for before the full dictionary arrived. */
export function noteMissedEnglish(key: string): void {
  store().missed.add(key)
}

/** Loads the full dictionary once; later calls share the same promise. A failed load can be retried. */
export function loadEnglish(): Promise<Dictionary> {
  const st = store()
  if (!st.loading) {
    const attempt = import('./translations-en').then((m) => {
      st.full = m.translationsEn
      return m.translationsEn
    })
    st.loading = attempt
    attempt.catch(() => {
      if (st.loading === attempt) st.loading = null
    })
  }
  return st.loading
}

/** The namespace of a key: the part before its first dot (the whole key when it has none). */
export function englishNamespace(key: string): string {
  const dot = key.indexOf('.')
  return dot === -1 ? key : key.slice(0, dot)
}

/** Every key in a namespace, from the full dictionary (server; empty before it loads). */
export function englishNamespaceEntries(namespace: string): Dictionary {
  const st = store()
  if (!st.full) return {}
  if (!st.byNamespace) {
    const index = new Map<string, Dictionary>()
    for (const [key, text] of Object.entries(st.full)) {
      const ns = englishNamespace(key)
      let bucket = index.get(ns)
      if (!bucket) index.set(ns, (bucket = {}))
      bucket[key] = text
    }
    st.byNamespace = index
  }
  return st.byNamespace.get(namespace) ?? {}
}

const LINE_SEPARATOR = new RegExp(String.fromCharCode(0x2028), 'g')
const PARAGRAPH_SEPARATOR = new RegExp(String.fromCharCode(0x2029), 'g')

/**
 * The inline script that adds `entries` to the page's English seed. JSON is escaped for an HTML
 * `<script>` body: `<` (so `</script>` cannot end it early) and U+2028/U+2029 (line terminators that
 * older engines reject inside a string literal).
 */
export function englishSeedScript(entries: Dictionary): string {
  const json = JSON.stringify(entries)
    .replace(/</g, '\\u003c')
    .replace(LINE_SEPARATOR, '\\u2028')
    .replace(PARAGRAPH_SEPARATOR, '\\u2029')
  return `(self.${ENGLISH_SEED_GLOBAL}=self.${ENGLISH_SEED_GLOBAL}||{});Object.assign(self.${ENGLISH_SEED_GLOBAL},${json});`
}

/** Tests only: forget the loaded dictionary, so the not-yet-loaded path can be exercised. */
export function __resetEnglishForTests(): void {
  const st = store()
  st.full = null
  st.loading = null
  st.byNamespace = null
  st.missed.clear()
}
