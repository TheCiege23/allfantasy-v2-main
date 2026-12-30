'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { messagesFor } from '@/lib/i18n/messages'
import { playerPageMessages } from '@/lib/i18n/player-page-copy'
import { rankGuestSuggestions, type GuestSuggestion } from '@/lib/landing/rankGuestSuggestions'
import { PLAYER_PAGE_GAME_SPORTS } from '@/lib/player-page/sports'

/** What `/api/players/search` returns that this box uses. `slug` is the page's address, always present. */
type Found = GuestSuggestion & { slug: string }
type State = { kind: 'idle' } | { kind: 'searching' } | { kind: 'found'; rows: Found[] } | { kind: 'slow' } | { kind: 'failed' }

const DEBOUNCE_MS = 250
const SHOWN = 5
/** The search sorts by name, so ask for more than we show and keep the best (rankGuestSuggestions). */
const POOL = 25

/**
 * The same man can be stored once per feed. Rolling Insights is the one with his team, his injury and his
 * season for basketball, hockey and baseball, so its row goes first and the ranking keeps it.
 */
function bestRowFirst(rows: Found[]): Found[] {
  const rank = (r: Found) => (r.sport !== 'NFL' && r.source === 'rolling_insights' ? 0 : 1)
  return [...rows].sort((a, b) => rank(a) - rank(b))
}

async function search(term: string): Promise<State> {
  try {
    const res = await fetch(`/api/players/search?${new URLSearchParams({ q: term, limit: String(POOL) })}`)
    if (res.status === 429) return { kind: 'slow' }
    if (!res.ok) return { kind: 'failed' }
    const rows = (await res.json()) as Found[]
    return { kind: 'found', rows: Array.isArray(rows) ? rankGuestSuggestions(bestRowFirst(rows), term, PLAYER_PAGE_GAME_SPORTS, SHOWN) : [] }
  } catch {
    return { kind: 'failed' }
  }
}

/** "Check another player": type a name, tap a player, land on his page. */
export function PlayerFindBox({ lang }: { lang: 'en' | 'es' }) {
  const m = messagesFor(playerPageMessages, lang)
  const router = useRouter()
  const inputId = useHydrationSafeId()
  const [text, setText] = useState('')
  const [state, setState] = useState<State>({ kind: 'idle' })
  const turn = useRef(0)
  const term = text.trim()

  useEffect(() => {
    const mine = ++turn.current
    if (term.length < 2) {
      setState({ kind: 'idle' })
      return
    }
    const timer = window.setTimeout(async () => {
      setState((was) => (was.kind === 'found' ? was : { kind: 'searching' }))
      const next = await search(term)
      // A slow answer to older letters must not replace the answer to what is typed now.
      if (mine === turn.current) setState(next)
    }, DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [term])

  const href = (slug: string) => `/players/${slug}${lang === 'es' ? '?lang=es' : ''}`
  const rows = state.kind === 'found' ? state.rows : []
  const note =
    state.kind === 'searching'
      ? m.findSearching
      : state.kind === 'slow'
        ? m.findSlow
        : state.kind === 'failed'
          ? m.findFailed
          : state.kind === 'found' && rows.length === 0
            ? m.findNone
            : ''

  return (
    <section className="af-pp-card af-pp-find">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          if (rows[0]) router.push(href(rows[0].slug))
        }}
      >
        <label htmlFor={inputId}>{m.find}</label>
        <input
          id={inputId}
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={m.findHint}
          autoComplete="off"
          enterKeyHint="search"
          data-testid="player-find-input"
        />
      </form>
      <p className="af-pp-find-note" role="status">
        {note}
      </p>
      {rows.length > 0 ? (
        <ul className="af-pp-rows" aria-label={m.findResults}>
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={href(r.slug)} className="af-pp-row" prefetch={false}>
                <span className="af-pp-row-name">{r.name}</span>
                <span className="af-pp-row-status">{[r.position, r.team, r.sport].filter(Boolean).join(' · ')}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
