'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import './chat-pickers.css'

import {
  searchEmojiCatalog,
  type EmojiCatalog,
  type EmojiCatalogRow,
  type EmojiCategoryKey,
} from '@/lib/chat/emojiCatalog'

/*
 * The full Unicode set (Emojibase) with a fantasy tab in front — see lib/chat/emojiCatalog.ts. This
 * used to show the 32 rows of the `chat_emojis` table, under tab buttons that all rendered as "•"
 * because the table's category names matched none of this file's icons.
 */

const RECENT_KEY = 'af-recent-emojis'

/** Fetched once per page load; the route lets the browser keep it for a day. */
let emojiPayload: EmojiCatalog | null = null

type EmojiPickerProps = {
  onSelect: (char: string) => void
  onClose: () => void
}

function readRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    if (!raw) return []
    const p = JSON.parse(raw) as unknown
    return Array.isArray(p) ? p.filter((x): x is string => typeof x === 'string').slice(0, 16) : []
  } catch {
    return []
  }
}

function pushRecent(char: string) {
  // Blocked storage (a private window, cleared site data) must not cost the tap its emoji.
  try {
    const prev = readRecent().filter((c) => c !== char)
    prev.unshift(char)
    localStorage.setItem(RECENT_KEY, JSON.stringify(prev.slice(0, 16)))
  } catch {
    /* recents are a convenience */
  }
}

export function EmojiPicker({ onSelect, onClose }: EmojiPickerProps) {
  const { language } = useOptionalLanguage()
  const t = (label: string) => coreUiCopy(label, language)
  const [search, setSearch] = useState('')
  const [catalog, setCatalog] = useState<EmojiCatalog | null>(emojiPayload)
  const [loading, setLoading] = useState(!emojiPayload)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [activeCat, setActiveCat] = useState<EmojiCategoryKey>('fantasy')
  const [recent, setRecent] = useState<string[]>([])

  useEffect(() => {
    setRecent(readRecent())
  }, [])

  useEffect(() => {
    if (emojiPayload) {
      setCatalog(emojiPayload)
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setFailed(false)
    ;(async () => {
      try {
        const res = await fetch('/api/chat/emojis', { cache: attempt ? 'reload' : 'force-cache' })
        if (!res.ok) throw new Error(`status ${res.status}`)
        const data = (await res.json()) as Partial<EmojiCatalog>
        if (cancelled) return
        if (!Array.isArray(data.emojis) || data.emojis.length === 0) throw new Error('empty catalog')
        emojiPayload = {
          emojis: data.emojis,
          categories: Array.isArray(data.categories) ? data.categories : [],
          fantasy: Array.isArray(data.fantasy) ? data.fantasy : [],
        }
        setCatalog(emojiPayload)
      } catch {
        if (!cancelled) setFailed(true)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [attempt])

  const byTab = useMemo(() => {
    const out = new Map<EmojiCategoryKey, EmojiCatalogRow[]>()
    if (!catalog) return out
    const byId = new Map(catalog.emojis.map((e) => [e.id, e]))
    out.set('fantasy', catalog.fantasy.map((id) => byId.get(id)).filter((e): e is EmojiCatalogRow => Boolean(e)))
    for (const e of catalog.emojis) {
      const list = out.get(e.category) ?? []
      list.push(e)
      out.set(e.category, list)
    }
    return out
  }, [catalog])

  const filtered = useMemo(() => {
    if (!catalog) return []
    if (search.trim()) return searchEmojiCatalog(catalog.emojis, search)
    return byTab.get(activeCat) ?? []
  }, [search, catalog, byTab, activeCat])

  const pick = useCallback(
    (char: string) => {
      pushRecent(char)
      setRecent(readRecent())
      onSelect(char)
    },
    [onSelect]
  )

  const tabs = (catalog?.categories ?? []).filter((c) => (byTab.get(c.key)?.length ?? 0) > 0)
  const searching = search.trim().length > 0
  const activeLabel = tabs.find((c) => c.key === activeCat)?.label ?? ''

  /* A new tab or a new search starts at its first emoji, not wherever the last list was scrolled to. */
  const bodyRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }, [activeCat, searching])

  return (
    <div
      data-no-swipe
      data-picker="emoji"
      className="af-chat-media-picker mb-2 flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0c0c1e]"
    >
      <div className="af-picker-head">
        <label className="af-picker-search">
          <Search className="h-4 w-4 shrink-0 text-white/40" aria-hidden />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Search emojis...')}
            aria-label={t('Search emojis...')}
            className="af-picker-input"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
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

      {/*
        The category row never shrinks (2026-12-23). It was a flex child with a horizontal scroller, which
        lets a browser squeeze it to nothing when the list below is long: on a phone the icons drew as a
        clipped strip under the search box.
      */}
      {!searching && tabs.length > 0 ? (
        <div className="af-emoji-tabs" role="group" aria-label={t('Emoji categories')}>
          {tabs.map((cat) => (
            <button
              key={cat.key}
              type="button"
              onClick={() => setActiveCat(cat.key)}
              className="af-emoji-tab"
              title={cat.label}
              aria-label={cat.label}
              aria-pressed={activeCat === cat.key}
            >
              <span aria-hidden="true">{cat.icon}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div ref={bodyRef} className="af-picker-body" aria-label={t('Emoji results')} aria-busy={loading}>
        {!searching && recent.length > 0 ? (
          <>
            <p className="af-picker-label">{t('Recent')}</p>
            <div className="af-emoji-grid" data-row="recent">
              {recent.map((c) => (
                <button key={c} type="button" onClick={() => pick(c)} className="af-emoji-cell">
                  {c}
                </button>
              ))}
            </div>
          </>
        ) : null}

        {loading ? (
          <div className="af-emoji-grid" aria-hidden>
            {Array.from({ length: 32 }).map((_, i) => (
              <div key={i} className="af-emoji-cell af-emoji-cell-skeleton" />
            ))}
          </div>
        ) : failed ? (
          <div className="af-picker-note" role="alert">
            <p>{t('Emoji did not load.')}</p>
            <button type="button" className="af-picker-link" onClick={() => setAttempt((n) => n + 1)}>
              {t('Try again')}
            </button>
          </div>
        ) : searching && filtered.length === 0 ? (
          <p className="af-picker-note">No emoji for &ldquo;{search.trim()}&rdquo;.</p>
        ) : (
          <>
            {!searching && activeLabel ? <p className="af-picker-label">{activeLabel}</p> : null}
            <div className="af-emoji-grid">
              {filtered.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  title={e.name}
                  aria-label={e.name}
                  onClick={() => pick(e.char)}
                  className="af-emoji-cell"
                >
                  {e.char}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
