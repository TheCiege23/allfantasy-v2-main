'use client'

import { useMemo, useSyncExternalStore } from 'react'
import { LEAGUE_SORT_STORAGE_KEY } from '@/lib/league-list/sortLeagues'
import { defaultLeagueView, leagueViewPatch, type LeagueView } from '@/lib/core-app/leagueView'

const endpoint = '/api/core/league-view'
const stores = new Map<string, ReturnType<typeof createStore>>()

function createStore(viewerId?: string | null) {
  const id = viewerId ?? 'local'
  const key = 'af-league-view:' + id
  let current = defaultLeagueView
  let pending: Partial<LeagueView> = {}
  let saving = false
  let inFlight: Partial<LeagueView> = {}
  let version = 0
  const listeners = new Set<() => void>()
  function publish(view: LeagueView) {
    current = view
    listeners.forEach(listener => listener())
  }
  function cache() {
    if (!viewerId) return
    try { localStorage.setItem(key, JSON.stringify({ current, pending: { ...inFlight, ...pending } })) } catch { /* memory only */ }
  }
  function restore() {
    try {
      const data = JSON.parse(localStorage.getItem(key) ?? 'null')
      const legacy = localStorage.getItem('af-home-view:' + id) ?? localStorage.getItem('af-directory-view:' + id)
      const sort = !viewerId ? localStorage.getItem(LEAGUE_SORT_STORAGE_KEY) : null
      if ((viewerId && data) || legacy || sort) {
        if (!saving) pending = { ...leagueViewPatch(data?.pending), ...pending }
        publish({ ...defaultLeagueView, full: legacy === 'full', ...leagueViewPatch({ sort }), ...leagueViewPatch(data?.current), ...pending })
      }
    } catch { /* storage unavailable */ }
  }
  async function save() {
    if (!viewerId || saving || !Object.keys(pending).length) return
    saving = true
    const view = pending
    inFlight = view
    pending = {}
    try {
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewerId, view }), keepalive: true })
      if (!res.ok) throw new Error()
    } catch {
      inFlight = {}
      pending = { ...view, ...pending }
      saving = false
      cache()
      return
    }
    inFlight = {}
    saving = false
    cache()
    void save()
  }
  async function refresh() {
    if (!viewerId || saving) return
    const start = ++version
    try {
      const res = await fetch(endpoint, { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      if (start !== version || data.viewerId !== viewerId) return
      const remote = leagueViewPatch(data.view)
      if (remote.full == null && current.full && pending.full == null) pending.full = true
      publish({ ...current, ...remote, ...pending })
      cache()
      void save()
    } catch { /* keep cached preferences offline */ }
  }
  const storage = (event: StorageEvent) => {
    if (event.key === key && !saving) {
      // Other tabs display the choice immediately. Only the originating tab retries a failed write.
      try {
        const cached = leagueViewPatch(JSON.parse(event.newValue ?? 'null')?.current)
        version++
        publish({ ...current, ...cached, ...pending })
      } catch { /* ignore corrupt cache entries */ }
    }
  }
  return {
    snapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (listeners.size === 1) {
        restore()
        void refresh()
        window.addEventListener('focus', refresh)
        window.addEventListener('online', refresh)
        window.addEventListener('storage', storage)
      }
      return () => {
        listeners.delete(listener)
        if (!listeners.size) {
          window.removeEventListener('focus', refresh)
          window.removeEventListener('online', refresh)
          window.removeEventListener('storage', storage)
        }
      }
    },
    update(patch: Partial<LeagueView>) {
      version++
      publish({ ...current, ...patch })
      if (!viewerId && patch.sort) {
        try { localStorage.setItem(LEAGUE_SORT_STORAGE_KEY, patch.sort) } catch {}
      }
      if (!viewerId && patch.full != null) {
        try { localStorage.setItem('af-directory-view:local', patch.full ? 'full' : 'focus') } catch {}
      }
      if (viewerId) pending = { ...pending, ...patch }
      cache()
      void save()
    },
  }
}

export function useLeagueView(viewerId?: string | null) {
  const store = useMemo(() => {
    if (!viewerId || typeof window === 'undefined') return createStore(viewerId)
    let entry = stores.get(viewerId)
    if (!entry) stores.set(viewerId, entry = createStore(viewerId))
    return entry
  }, [viewerId])
  const view = useSyncExternalStore(store.subscribe, store.snapshot, () => defaultLeagueView)
  return { view, update: store.update, chooseView: (full: boolean) => store.update({ full }) }
}
