import { useCallback, useEffect, useRef, useState } from 'react'
import { realLeagueKey } from '@/lib/core-app/realLeague'
import type { ImportProvider } from '@/lib/league-import/types'

import type { SyncFreshness } from '@/lib/shared-services/league-hub/types'

export type Existing = {
  canRepairHistory?: boolean
  historyHealth?: import("@/lib/league-import/sleeper/historyHealth").SleeperHistoryHealth
  syncKey: string | null
  /** Still only what somebody pasted from Yahoo, so it does not update by itself. */
  pasted?: boolean
  paused: boolean
  freshness: SyncFreshness
  id: string
  name: string
  sport: string
  platform: ImportProvider
  season: number | null
  sourceId: string | null
}

export function splitDiscovered<T extends { sourceId: string; season?: string | null; previouslyDeleted?: boolean }>(
  provider: ImportProvider, found: T[], existing: Existing[],
) {
  const keys = new Set(existing.filter((r) => r.sourceId && r.season).map((r) =>
    realLeagueKey({ platform: r.platform, platformLeagueId: r.sourceId, season: r.season, leagueId: r.id }),
  ))
  // A Fantrax team choice isn't a league. Preserve multiple-team and seasonless choices.
  const pending = found.filter((row) => row.previouslyDeleted || !row.season || provider === 'fantrax' ||
    !keys.has(realLeagueKey({ platform: provider, platformLeagueId: row.sourceId, season: row.season, leagueId: '' })))
  return { pending, matched: found.length - pending.length }
}

/** Share the membership query across discovery and management. Refresh after a successful import. */
export function useImportHistory() {
  const [history, setHistory] = useState<Existing[] | null | undefined>()
  const [canSync, setCanSync] = useState<boolean | undefined>()
  const [pausedKnown, setPausedKnown] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const request = useRef<Promise<Existing[] | null> | null>(null)
  const read = useCallback((refresh = false, manage = false) => {
    if (request.current && !refresh) return request.current
    setRefreshing(true)
    let available = false, pauseData = false
    const pending = (async (): Promise<Existing[] | null> => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), manage ? 15000 : 6000)
      try {
        const res = await fetch('/api/leagues/import/existing' + (manage ? '?manage=1' : '?summary=1'), { cache: 'no-store', signal: controller.signal })
        if (!res.ok) return null
        const body = await res.json()
        available = body?.syncAvailable === true
        pauseData = manage ? available : body?.pausedKnown === true
        return Array.isArray(body?.leagues) ? body.leagues : null
      } catch {
        return null
      } finally {
        clearTimeout(timer)
      }
    })()
    request.current = pending
    void pending.then((rows) => {
      if (pending !== request.current) return
      if (!rows) request.current = null
      setRefreshing(false)
      setCanSync(manage ? available : undefined)
      setPausedKnown(pauseData)
      setHistory(rows)
    })
    return pending
  }, [])
  useEffect(() => { void read() }, [read])
  return { history, pausedKnown, read, canSync, refreshing }
}
