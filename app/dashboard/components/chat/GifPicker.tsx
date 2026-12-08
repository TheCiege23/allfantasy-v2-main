'use client'

import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'

function GiphyAttributionFooter() {
  const [imgFailed, setImgFailed] = useState(false)

  if (imgFailed) {
    return (
      <a
        href="https://giphy.com"
        target="_blank"
        rel="noopener noreferrer"
        className="text-[11px] font-semibold uppercase tracking-widest text-white/40 transition-colors hover:text-white/70"
      >
        Powered By GIPHY
      </a>
    )
  }

  return (
    <a
      href="https://giphy.com"
      target="_blank"
      rel="noopener noreferrer"
      className="opacity-50 transition-opacity hover:opacity-90"
    >
      <img
        src="/powered-by-giphy.gif"
        alt="Powered By GIPHY"
        className="h-[14px] w-auto"
        onError={() => setImgFailed(true)}
      />
    </a>
  )
}

/*
 * Klipy's terms: the search box says "Search KLIPY", and its GIFs carry its credit. Shown only when
 * the GIFs on screen came from Klipy — the route reports which service they came from.
 */
function KlipyAttributionFooter() {
  return (
    <a
      href="https://klipy.com"
      target="_blank"
      rel="noopener noreferrer"
      className="text-[11px] font-semibold uppercase tracking-widest text-white/40 transition-colors hover:text-white/70"
    >
      Powered by KLIPY
    </a>
  )
}

export type GifProvider = 'klipy' | 'giphy' | 'tenor'

function readProvider(value: unknown): GifProvider | null {
  return value === 'klipy' || value === 'giphy' || value === 'tenor' ? value : null
}

export type GifItem = {
  id: string
  giphyId: string
  url: string
  previewUrl: string
  title: string
}

type GifPickerProps = {
  onSelect: (gif: { giphyId: string; url: string; previewUrl: string; title: string; id?: string }) => void
  onClose: () => void
}

const CATEGORIES: Array<{ label: string; value: string | null }> = [
  { label: 'All', value: null },
  { label: 'Celebration', value: 'celebration' },
  { label: 'Reaction', value: 'reaction' },
  { label: 'Sports', value: 'sports' },
  { label: 'Fantasy', value: 'fantasy' },
  { label: 'Trash Talk', value: 'trash-talk' },
]

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms)
    return () => window.clearTimeout(t)
  }, [value, ms])
  return v
}

export function GifPicker({ onSelect, onClose }: GifPickerProps) {
  const { language } = useOptionalLanguage()
  const t = (label: string) => coreUiCopy(label, language)
  const [search, setSearch] = useState('')
  const query = useDebounced(search.trim(), 300)
  const [category, setCategory] = useState<string | null>(null)
  const filter = query ? null : category
  const key = JSON.stringify([query, filter])
  const [cursor, setCursor] = useState({ key, page: 0 })
  const page = cursor.key === key ? cursor.page : 0
  const [results, setResults] = useState<{ key: string; gifs: GifItem[]; provider: GifProvider | null; hasMore: boolean } | null>(null)
  const [searchProvider, setSearchProvider] = useState<GifProvider | null>(null)
  const [loading, setLoading] = useState(true)
  const [failure, setFailure] = useState<{ key: string; label: string } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const activeResults = results?.key === key ? results : null
  const activeFailure = failure?.key === key ? failure.label : null
  const gifs = activeResults?.gifs ?? []
  const provider = activeResults?.provider
  const isSearching = search.trim() !== query
  const isLoading = loading || isSearching || (!activeResults && !activeFailure)

  useEffect(() => {
    setCursor((current) => current.key === key ? current : { key, page: 0 })
  }, [key])

  useEffect(() => {
    const request = new AbortController()
    const pageSize = 24
    const offset = page * pageSize
    setLoading(true)
    setFailure(null)
    const qs = new URLSearchParams({ limit: String(pageSize), offset: String(offset) })
    if (query) qs.set('q', query)
    if (filter) qs.set('category', filter)

    void fetch('/api/chat/gifs?' + qs.toString(), { cache: 'no-store', signal: request.signal })
      .then(async (res) => {
        const data = (await res.json()) as {
          gifs?: GifItem[]
          provider?: unknown
          searchProvider?: unknown
          source?: string
          total?: number
        }
        if (request.signal.aborted) return
        if (!res.ok || !Array.isArray(data.gifs)) {
          const label = res.status === 429
            ? 'Too many GIF searches. Please wait a minute.'
            : res.status === 401 ? 'Sign in to search GIFs.' : 'GIFs did not load.'
          setFailure({ key, label })
          return
        }

        const next = data.gifs
        setSearchProvider(readProvider(data.searchProvider))
        setResults((previous) => ({
          key,
          gifs: page > 0 && previous?.key === key ? [...previous.gifs, ...next] : next,
          provider: readProvider(data.provider) ?? (previous?.key === key ? previous.provider : null),
          // Live results are a bounded batch. The provider search endpoint has no offset.
          hasMore: !data.source && (query || data.total == null ? next.length === pageSize : offset + next.length < data.total),
        }))
      })
      .catch(() => {
        if (!request.signal.aborted) setFailure({ key, label: 'GIFs did not load.' })
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false)
      })

    return () => request.abort()
  }, [key, page, query, filter, attempt])

  return (
    <div data-no-swipe className="af-chat-media-picker relative mb-2 flex max-h-72 min-h-0 flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0c0c1e] p-3">
      <div className="mb-2 flex items-center gap-2 rounded-lg bg-white/[0.06] px-3 py-2">
        <Search className="h-3.5 w-3.5 shrink-0 text-white/35" aria-hidden />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t(searchProvider === 'klipy' ? 'Search KLIPY' : 'Search GIFs...')}
          aria-label={t('Find GIFs')}
          className="min-w-0 flex-1 bg-transparent text-[12px] text-white outline-none placeholder:text-white/35"
          data-testid="gif-picker-search"
        />
        <button type="button" onClick={onClose} className="min-h-11 px-2 text-xs text-white/70 hover:text-white">
          {t('Done')}
        </button>
      </div>

      {!search.trim() ? (
        <div className="mb-2 flex shrink-0 gap-1 overflow-x-auto">
          {CATEGORIES.map((c) => (
            <button
              key={c.label}
              type="button"
              onClick={() => setCategory(c.value)}
              aria-pressed={category === c.value}
              className={`min-h-11 shrink-0 rounded-full px-2 text-xs font-semibold ${
                category === c.value
                  ? 'bg-cyan-500/15 text-cyan-400'
                  : 'bg-white/[0.06] text-white/50 hover:bg-white/[0.1]'
              }`}
            >
              {t(c.label)}
            </button>
          ))}
        </div>
      ) : null}

      <div className="min-h-0 overflow-y-auto [scrollbar-gutter:stable]" aria-label={t('GIF results')} aria-busy={isLoading}>
        {isLoading && (page === 0 || isSearching || !activeResults) ? (
          <div className="grid grid-cols-3 gap-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="aspect-square animate-pulse rounded-xl bg-white/[0.08]" />
            ))}
          </div>
        ) : activeFailure && gifs.length === 0 ? null : gifs.length === 0 ? (
          <p className="py-6 text-center text-xs text-white/70">{t('No GIFs found. Try a different search.')}</p>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {gifs.map((g) => (
              <button
                key={`${g.id}-${g.giphyId}-${g.previewUrl}`}
                type="button"
                aria-label={g.title || t('Select GIF')}
                onClick={() => {
                  onSelect({
                    id: g.id,
                    giphyId: g.giphyId,
                    url: g.url,
                    previewUrl: g.previewUrl,
                    title: g.title,
                  })
                }}
                className="aspect-square min-h-11 overflow-hidden rounded-xl bg-white/[0.06] hover:opacity-80"
              >
                <img src={g.previewUrl || g.url} alt="" className="h-full w-full object-cover" loading="lazy" />
              </button>
            ))}
          </div>
        )}
        {activeFailure && !isLoading ? (
          <div className="p-2 text-center text-xs text-white/80" role="alert">
            <p>{t(activeFailure)}</p>
            <button type="button" className="min-h-11 px-3 font-semibold text-cyan-300" onClick={() => setAttempt((n) => n + 1)}>
              {t('Try again')}
            </button>
          </div>
        ) : null}
        {activeResults?.hasMore && !isLoading && !activeFailure && gifs.length > 0 ? (
          <button
            type="button"
            onClick={() => setCursor({ key, page: page + 1 })}
            className="mt-2 min-h-11 w-full rounded-lg py-2 text-xs font-semibold text-cyan-400/90 hover:bg-white/[0.04]"
          >
            {t('Load more')}
          </button>
        ) : null}
        {loading && page > 0 && !isSearching ? (
          <p className="py-2 text-center text-[11px] text-white/35">Loading…</p>
        ) : null}
      </div>

      <div className="mt-1.5 flex flex-shrink-0 items-center justify-end border-t border-white/[0.06] pt-1.5">
        {provider === 'klipy' ? <KlipyAttributionFooter /> : provider === 'giphy' ? <GiphyAttributionFooter /> : null}
      </div>
    </div>
  )
}
