'use client'

import { useEffect, useState } from 'react'
import { Search, X } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { chatComposerMessages } from '@/lib/core-app/messages/chatComposer'
import { messagesFor } from '@/lib/i18n/messages'
import './chat-pickers.css'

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
  const composerWords = messagesFor(chatComposerMessages, language)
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
    <div
      data-no-swipe
      data-picker="gif"
      className="af-chat-media-picker relative mb-2 flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0c0c1e]"
    >
      <div className="af-picker-head">
        <label className="af-picker-search">
          <Search className="h-4 w-4 shrink-0 text-white/40" aria-hidden />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t(searchProvider === 'klipy' ? 'Search KLIPY' : 'Search GIFs...')}
            aria-label={t('Find GIFs')}
            className="af-picker-input"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            data-testid="gif-picker-search"
          />
          {search ? (
            <button type="button" className="af-picker-clear" onClick={() => setSearch('')} aria-label={t('Clear search')}>
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </label>
        <button type="button" onClick={onClose} className="af-picker-done">
          {t('Done')}
        </button>
      </div>

      {!search.trim() ? (
        <div className="af-picker-chips" role="group" aria-label={t('GIF categories')}>
          {CATEGORIES.map((c) => (
            <button
              key={c.label}
              type="button"
              onClick={() => setCategory(c.value)}
              aria-pressed={category === c.value}
              className="af-picker-chip"
            >
              {t(c.label)}
            </button>
          ))}
        </div>
      ) : null}

      <div className="af-picker-body" aria-label={t('GIF results')} aria-busy={isLoading}>
        {isLoading && (page === 0 || isSearching || !activeResults) ? (
          <div className="af-gif-grid" aria-hidden>
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="af-gif-tile af-gif-tile-skeleton" />
            ))}
          </div>
        ) : activeFailure && gifs.length === 0 ? null : gifs.length === 0 ? (
          <p className="af-picker-note">{t('No GIFs found. Try a different search.')}</p>
        ) : (
          <div className="af-gif-grid">
            {gifs.map((g) => (
              <GifTile
                key={`${g.id}-${g.giphyId}-${g.previewUrl}`}
                gif={g}
                label={g.title || t('Select GIF')}
                onPick={() =>
                  onSelect({
                    id: g.id,
                    giphyId: g.giphyId,
                    url: g.url,
                    previewUrl: g.previewUrl,
                    title: g.title,
                  })
                }
              />
            ))}
          </div>
        )}
        {activeFailure && !isLoading ? (
          <div className="af-picker-note" role="alert">
            <p>{t(activeFailure)}</p>
            <button type="button" className="af-picker-link" onClick={() => setAttempt((n) => n + 1)}>
              {t('Try again')}
            </button>
          </div>
        ) : null}
        {activeResults?.hasMore && !isLoading && !activeFailure && gifs.length > 0 ? (
          <button type="button" onClick={() => setCursor({ key, page: page + 1 })} className="af-picker-more">
            {t('Load more')}
          </button>
        ) : null}
        {loading && page > 0 && !isSearching ? <p className="af-picker-note">{composerWords.loading}</p> : null}
      </div>

      {provider === 'klipy' || provider === 'giphy' ? (
        <div className="af-picker-foot">
          {provider === 'klipy' ? <KlipyAttributionFooter /> : <GiphyAttributionFooter />}
        </div>
      ) : null}
    </div>
  )
}

/**
 * One GIF in the grid.
 *
 * 🛑 A TILE WHOSE PICTURE DID NOT LOAD LEAVES THE GRID (2026-12-23). The grid drew every row the
 * server returned, so a GIF its service had since removed sat there as an empty square that could
 * still be picked and sent: the recipient then got a message with nothing in it. The preview is
 * tried first, then the full GIF; when both fail the tile is not offered.
 */
function GifTile({ gif, label, onPick }: { gif: GifItem; label: string; onPick: () => void }) {
  const sources = [gif.previewUrl, gif.url].filter((u, i, all): u is string => Boolean(u) && all.indexOf(u) === i)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const src = sources[attempt]
  if (!src) return null
  return (
    <button type="button" aria-label={label} onClick={onPick} className="af-gif-tile" data-loaded={loaded || undefined}>
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLoaded(false)
          setAttempt((n) => n + 1)
        }}
      />
    </button>
  )
}
