'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import type { OpenPlayerComparisonPayload } from '@/lib/player-comparison-ui/types'

/*
 * Lazy (work order 2026-12-12 §3.2): this provider wraps every page from the root layout, and the
 * drawer draws nothing until it is opened (`if (!open) return null`), so its code no longer rides in
 * every page's first download. It mounts on first open and is fetched ahead of that when idle.
 */
const loadDrawer = () => import('./PlayerComparisonDrawer')
const PlayerComparisonDrawer = dynamic(() => loadDrawer().then((m) => m.PlayerComparisonDrawer), { ssr: false })

type PlayerComparisonUIContextValue = {
  openComparison: (payload: OpenPlayerComparisonPayload) => void
  closeComparison: () => void
  isOpen: boolean
}

const PlayerComparisonUIContext = createContext<PlayerComparisonUIContextValue | null>(null)

export function usePlayerComparisonUI(): PlayerComparisonUIContextValue {
  const ctx = useContext(PlayerComparisonUIContext)
  if (!ctx) {
    throw new Error('usePlayerComparisonUI must be used within PlayerComparisonUIProvider')
  }
  return ctx
}

/** Safe for optional UI (e.g. draft card) when provider not mounted */
export function usePlayerComparisonUIOptional(): PlayerComparisonUIContextValue | null {
  return useContext(PlayerComparisonUIContext)
}

export function PlayerComparisonUIProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false)
  const [payload, setPayload] = useState<OpenPlayerComparisonPayload | null>(null)
  const [everOpened, setEverOpened] = useState(false)

  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }
    const warm = () => void loadDrawer().catch(() => undefined)
    if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(warm, { timeout: 8000 })
    else setTimeout(warm, 4000)
  }, [])

  const openComparison = useCallback((p: OpenPlayerComparisonPayload) => {
    setPayload(p)
    setEverOpened(true)
    setIsOpen(true)
  }, [])

  const closeComparison = useCallback(() => {
    setIsOpen(false)
  }, [])

  const value = useMemo(
    () => ({
      openComparison,
      closeComparison,
      isOpen,
    }),
    [openComparison, closeComparison, isOpen]
  )

  return (
    <PlayerComparisonUIContext.Provider value={value}>
      {children}
      {everOpened ? <PlayerComparisonDrawer open={isOpen} onClose={closeComparison} initialPayload={payload} /> : null}
    </PlayerComparisonUIContext.Provider>
  )
}
