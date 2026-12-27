'use client'

import { useEffect } from 'react'
import { routeRefreshClaimed } from '@/components/core-app/routeRefreshClaim'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { primeDeployBaseline, refreshInBackground } from '@/lib/core-app/deployGuard'
import { screenIsLoading } from '@/lib/core-app/screenLoads'

/**
 * Keeps an open league page current. Server props own the league name, format and joined seats, so this refreshes
 * after saves and when returning from an invite, rather than leaving the original page snapshot on screen.
 */
export function useLeaguePageRefresh({ leagueId, platform, router }: {
  leagueId: string
  platform: string | null | undefined
  router: { refresh: () => void }
}) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let pendingSave = false
    let alive = true
    void primeDeployBaseline()
    const refresh = () => {
      if (document.visibilityState === 'hidden') return
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (document.querySelector('input:focus, textarea:focus, select:focus')) return
        // A save the reader just made refreshes unconditionally; focus, visibility and the
        // timer go through the deploy guard, because after a deploy a refresh is a full
        // page reload landing on the reader's next tap (lib/core-app/deployGuard).
        if (pendingSave) {
          pendingSave = false
          router.refresh()
          return
        }
        // And not while this page is already on its way, from a tab link or another refresh: on 2026-12-26 one
        // league page was built three times at once.
        void refreshInBackground(() => {
          if (alive && !screenIsLoading()) router.refresh()
        })
      }, 600)
    }
    const backgroundRefresh = () => refresh()
    const saved = (event: Event) => {
      if ((event as CustomEvent<{ leagueId?: string }>).detail?.leagueId === leagueId) { pendingSave = true; refresh() }
    }
    const onBlur = () => { if (pendingSave) refresh() }
    document.addEventListener('focusout', onBlur)
    window.addEventListener('af:league-settings-saved', saved)
    window.addEventListener('focus', backgroundRefresh)
    document.addEventListener('visibilitychange', backgroundRefresh)
    const interval = setInterval(() => {
      // 🛑 The matchup screens poll their own scores every 30s during a game. While one is polling it
      // claims the route (components/core-app/routeRefreshClaim), and this timer stands down: it
      // re-rendered the whole league page on the server on the same beat, for nothing the screen
      // showed (measured 2026-11-23 during MNF). Saves, focus and returning to the tab still refresh.
      if (routeRefreshClaimed()) return
      if (isNativePlatform(platform) && !document.querySelector('input:focus, textarea:focus, select:focus')) refresh()
    }, 30000)
    return () => {
      alive = false
      clearTimeout(timer)
      clearInterval(interval)
      window.removeEventListener('af:league-settings-saved', saved)
      window.removeEventListener('focus', backgroundRefresh)
      document.removeEventListener('visibilitychange', backgroundRefresh)
      document.removeEventListener('focusout', onBlur)
    }
  }, [leagueId, platform, router])
}
