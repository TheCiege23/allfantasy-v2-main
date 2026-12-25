'use client'

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { afterPageLoad } from '@/lib/core-app/afterPageLoad'
import type { Progress } from '@/lib/core-app/leagueProgress'
import { whenScreensLoaded } from '@/lib/core-app/screenLoads'

type Snapshot = ReadonlyMap<string, Progress>
const empty: Snapshot = new Map()
const server = () => empty

/*
 * A rail, switcher and page may all be mounted. Fetch each league once per account.
 *
 * ⚠ ONLY WHILE NO PAGE IS LOADING (2026-12-25). The rail mounts with the shell, seconds before the page's cards are done,
 * and a 90-league account needs six of these requests. Measured on production: they ran back to back through the whole
 * render of the home, 3-6 s each beside it against 0.3 s once it was done, and slowed every card.
 */
function createStore(userId: string) {
  let snapshot = empty
  const listeners = new Set<() => void>()
  const refs = new Map<string, number>()
  const fetched = new Map<string, number>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let stopWaiting = () => {}
  function schedule(delay = 40) {
    clearTimeout(timer)
    stopWaiting()
    timer = setTimeout(() => { stopWaiting = afterPageLoad(() => void refresh(), 0) }, delay)
  }
  async function refresh() {
    if (running || document.hidden || !refs.size) return
    running = true
    const ids = [...refs.keys()].filter(id => Date.now() - (fetched.get(id) ?? 0) >= 60000)
    while (ids.length && refs.size) {
      // A tab opened between two batches goes first.
      await new Promise<void>(resolve => { whenScreensLoaded(resolve) })
      const batch = ids.splice(0, 16)
      const params = new URLSearchParams()
      for (const id of batch) params.append('league', id)
      let data: Record<string, Progress> = {}
      try {
        const response = await fetch('/api/core/league-progress?' + params, {
          cache: 'no-store', signal: AbortSignal.timeout(15000),
        })
        if (response.ok) {
          const body = await response.json()
          if (body.userId === userId) data = body.results ?? {}
        }
      } catch { /* Leave the normal league row intact when the provider is offline. */ }
      const next = new Map(snapshot)
      for (const id of batch) {
        if (!refs.has(id)) continue
        fetched.set(id, Date.now())
        if (Object.prototype.hasOwnProperty.call(data, id)) next.set(id, data[id])
        else next.delete(id)
      }
      snapshot = next
      listeners.forEach(notify => notify())
    }
    running = false
    if (refs.size) schedule([...refs.keys()].some(id => !fetched.has(id)) ? 40 : 61000)
  }
  function wake() { if (!document.hidden) schedule() }
  return {
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => { listeners.delete(notify) }
    },
    read: () => snapshot,
    watch(ids: string[]) {
      if (!ids.length) return
      for (const id of ids) refs.set(id, (refs.get(id) ?? 0) + 1)
      document.addEventListener('visibilitychange', wake)
      schedule()
      return () => {
        const next = new Map(snapshot)
        for (const id of ids) {
          const count = (refs.get(id) ?? 1) - 1
          if (count) refs.set(id, count)
          else { refs.delete(id); fetched.delete(id); next.delete(id) }
        }
        if (next.size !== snapshot.size) snapshot = next
        if (!refs.size) {
          document.removeEventListener('visibilitychange', wake)
          clearTimeout(timer)
          stopWaiting()
        }
      }
    },
  }
}
const ProgressContext = createContext<ReturnType<typeof createStore> | null>(null)

export function LeagueProgressProvider({ userId, children }: { userId: string | null; children: ReactNode }) {
  const store = useMemo(() => userId ? createStore(userId) : null, [userId])
  return <ProgressContext.Provider value={store}>{children}</ProgressContext.Provider>
}

const noopSubscribe = () => () => {}
export function useLeagueResults(ids: readonly string[]) {
  const store = useContext(ProgressContext)
  const key = JSON.stringify(ids)
  useEffect(() => store?.watch(JSON.parse(key)), [store, key])
  return useSyncExternalStore(store?.subscribe ?? noopSubscribe, store?.read ?? server, server)
}
export function useLeagueProgress(id?: string) {
  return useLeagueResults(id ? [id] : []).get(id ?? '')
}

const faces: Record<string, string> = {
  redraft: 'system-ui, sans-serif', superflex: 'Trebuchet MS, sans-serif', idp: 'Arial, sans-serif',
  guillotine: 'Impact, Haettenschweiler, "Arial Narrow", sans-serif',
  survivor_guillotine: 'Impact, fantasy', survivor: 'Georgia, serif',
  big_brother: 'Consolas, ui-monospace, monospace', tournament: 'Arial, sans-serif',
  keeper: 'Georgia, serif', dynasty: 'Georgia, serif', best_ball: '"Trebuchet MS", sans-serif',
  zombie: 'Impact, fantasy', salary_cap: 'ui-monospace, monospace',
}
// Registered formats retain their own identity. New custom rulesets get a stable
// high-contrast accent and font while the outcome still comes from actual games.
const fallbackFaces = ['system-ui, sans-serif', 'Georgia, serif', 'ui-monospace, monospace', '"Trebuchet MS", sans-serif']
function styleFor(format: string) {
  const hash = Array.from(format).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0)
  return {
    font: faces[format] ?? fallbackFaces[hash % fallbackFaces.length],
    accent: colors[format] ?? (format in faces ? '#40f1d4' : 'hsl(' + (hash % 360) + ' 85% 78%)'),
  }
}
const colors: Record<string, string> = {
  guillotine: '#ff858d', survivor_guillotine: '#ff858d', survivor: '#ffb369',
  big_brother: '#edabff', tournament: '#ff9ca6', zombie: '#b5ed74',
}

export function ProgressPill({ value }: { value?: Progress | null }) {
  if (!value) return null
  const { format, label, state, detail } = value
  const style = styleFor(format)
  const color = state === 'won' ? '#ffd16e' : state === 'bye' ? '#43e7ff'
    : label.startsWith('Bowl') ? '#bfcced' : state === 'out' ? colors[format] ?? '#ff9299'
    : format === 'tournament' ? '#7bcaff' : style.accent
  return (
    <span data-league-progress={state} data-format={format} title={[label, detail].filter(Boolean).join(' · ')}
      style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, gap: 4, marginInlineStart: 5,
        padding: '3px 7px', borderRadius: 20, verticalAlign: 'middle', whiteSpace: 'nowrap',
        background: 'color-mix(in srgb, ' + color + ' 12%, #0a1222)', color,
        // Impact, Papyrus and the rest have one weight; without this the browser fakes 800 and smears 12px letters.
        fontFamily: style.font, fontWeight: 800, fontSynthesis: 'style', fontSize: 12,
        fontStyle: format === 'survivor' ? 'italic' : 'normal', lineHeight: '13px',
        textTransform: 'uppercase', letterSpacing: format.includes('guillotine') ? '.7px' : '.1px' }}>
      {state === 'won' || (state === 'playing' && !label.startsWith('Bowl')) ? <span aria-hidden>🏆</span> : null}
      {label}{detail && state === 'out' ? ' · ' + detail.replace('Week ', 'W').replace('Round ', 'R') : ''}
    </span>
  )
}

export function LeagueProgress({ id }: { id?: string | null }) {
  const value = useLeagueProgress(id ?? undefined)
  return <ProgressPill value={value} />
}

export function LeagueResultText({ id }: { id: string }) {
  const result = useLeagueProgress(id)
  return result ? ' · ' + result.label : null
}
