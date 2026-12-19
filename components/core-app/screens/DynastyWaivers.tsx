'use client'

import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import type { UserLeague } from '@/app/dashboard/types'
import { NativeWaiversScreen } from '@/components/league/native/screens/NativeWaiversScreen'
import Waivers, { type WaiversProps } from './Waivers'
import '@/components/core-app/af-core.css'

export function DynastyWaivers({ league }: { league: UserLeague }) {
  const [board, setBoard] = useState<WaiversProps | null>()
  const params = useSearchParams()
  const [manage, setManage] = useState(() => ['add', 'drop', 'q'].some(key => !!params?.get(key)))
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (manage) return
    const controller = new AbortController()
    setBoard(undefined)
    fetch('/api/leagues/' + encodeURIComponent(league.id) + '/dynasty-waivers', {
      cache: 'no-store', signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw new Error()
      const value: WaiversProps = await response.json()
      if (value.data?.league?.id !== league.id) throw new Error()
      if (!controller.signal.aborted) setBoard(value)
    }).catch(() => { if (!controller.signal.aborted) setBoard(null) })
    return () => controller.abort()
  }, [league.id, manage, attempt])

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      <div className="af-core" style={{ width: '100%', minWidth: 0, padding: 'clamp(8px,1.5vw,22px)' }}>
        <div data-dynasty-waivers>
          {manage ? (
            <button type="button" className="af-btn" onClick={() => { setBoard(undefined); setManage(false) }}>← Back to waiver analysis</button>
          ) : board?.data.league.id === league.id ? (
            <Waivers {...board} onManageClaims={() => setManage(true)} />
          ) : (
            <section className="af-frame" style={{ padding: 16 }}>
              <p role="status">{board === null ? 'Waiver analysis unavailable.' : 'Loading waiver recommendations…'}</p>
              {board === null && <button type="button" className="af-btn" onClick={() => retry(n => n + 1)}>Retry</button>}
              <button type="button" className="af-btn" onClick={() => setManage(true)}>Claim players · My claims</button>
            </section>
          )}
        </div>
      </div>
      {manage && <NativeWaiversScreen league={league} useClaimRoster />}
    </div>
  )
}
