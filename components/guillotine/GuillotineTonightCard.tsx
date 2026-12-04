'use client'

import { useEffect, useState } from 'react'
import { Moon } from 'lucide-react'
import { tonightNeedText, type TonightNeed, type TonightLang } from '@/lib/guillotine/tonightNeed'

/**
 * "What you need tonight" (lib/guillotine/tonightNeed.ts): one compact card, on a game day in a Guilly league with
 * daily lineups — at the top of the Chop page and on the lineup screen. It draws only what the model says; nothing
 * renders when the model is null.
 *
 * `variant` picks the host's surface classes: the Chop page's (`gl-*`, guillotine-identity.css) or the native lineup
 * screen's (`nls-*`). The words are the same on both.
 */
export function GuillotineTonightCard({
  need,
  lang = 'en',
  variant = 'chop',
}: {
  need: TonightNeed | null
  /** The app language as the host has it ('es', 'en', or anything else): Spanish only for 'es'. */
  lang?: TonightLang | string | null
  variant?: 'chop' | 'lineup'
}) {
  if (!need) return null
  const text = tonightNeedText(need, lang === 'es' ? 'es' : 'en')
  const tone = need.state === 'safe' ? 'good' : need.state === 'on_pace' ? 'warn' : 'bad'
  if (variant === 'lineup') {
    return (
      <section className="nls-card" data-testid="guilly-tonight-card" data-state={need.state} aria-label={text.title}>
        <p style={{ fontSize: 12, fontWeight: 600, opacity: 0.75, margin: 0 }}>{text.title}</p>
        <p style={{ fontSize: 15, fontWeight: 700, margin: '4px 0 0' }} data-testid="guilly-tonight-headline">
          {text.headline}
        </p>
        <p style={{ fontSize: 13, opacity: 0.8, margin: '4px 0 0' }}>{text.detail}</p>
      </section>
    )
  }
  return (
    <section
      className={`${tone === 'good' ? 'gl-card-good' : tone === 'bad' ? 'gl-card-warn' : 'gl-card-accent'} rounded-2xl border p-4`}
      data-testid="guilly-tonight-card"
      data-state={need.state}
      aria-label={text.title}
    >
      <p className="gl-muted flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide">
        <Moon className="h-3.5 w-3.5" aria-hidden />
        {text.title}
      </p>
      <p className="gl-text mt-1 text-base font-semibold tabular-nums" data-testid="guilly-tonight-headline">
        {text.headline}
      </p>
      <p className="gl-text2 mt-1 text-sm">{text.detail}</p>
    </section>
  )
}

/** How often a surface without the Chop page's poll re-reads tonight's card (the Chop page polls at the same rate). */
export const GUILLY_TONIGHT_REFRESH_MS = 60_000

/**
 * Tonight's card for a surface that does not hold the Chop page's summary (the lineup screen): reads
 * `GET /api/leagues/[id]/guillotine/summary?view=tonight` once enabled, then every minute while the page is visible
 * and on coming back to it. Null until it answers, and whenever the server has nothing to say.
 */
export function useGuillyTonight(leagueId: string, enabled: boolean): TonightNeed | null {
  const [need, setNeed] = useState<TonightNeed | null>(null)
  useEffect(() => {
    if (!enabled || !leagueId) {
      setNeed(null)
      return
    }
    let alive = true
    const load = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void fetch(`/api/leagues/${encodeURIComponent(leagueId)}/guillotine/summary?view=tonight`, { cache: 'no-store', credentials: 'include' })
        .then(async (res) => (res.ok ? ((await res.json()) as { tonight?: TonightNeed | null }).tonight ?? null : null))
        .then((next) => {
          if (alive) setNeed(next)
        })
        .catch(() => {})
    }
    load()
    const timer = setInterval(load, GUILLY_TONIGHT_REFRESH_MS)
    document.addEventListener('visibilitychange', load)
    return () => {
      alive = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [leagueId, enabled])
  return need
}
