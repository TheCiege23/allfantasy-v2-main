'use client'

import { useEffect, useState } from 'react'
import { LockKeyhole } from 'lucide-react'
import './pirate-mobile.css'

export function usePirateRosterProtection(leagueId: string | null, week?: number) {
  const key = leagueId ? leagueId + ':' + (week ?? '') : null
  const [result, setResult] = useState<{ key: string; week: number; playerIds: Set<string>; byRoster: Record<string, string[]> } | null>(null)
  useEffect(() => {
    if (!leagueId || !key) return
    const controller = new AbortController()
    const path = '/api/leagues/' + encodeURIComponent(leagueId) + '/pirate?view=roster_protections' + (week ? '&week=' + week : '')
    let sequence = 0
    async function refresh() {
      const current = ++sequence
      try {
        const response = await fetch(path, { cache: 'no-store', signal: controller.signal })
        const data = response.ok ? await response.json() : null
        if (!controller.signal.aborted && sequence === current && Array.isArray(data?.playerIds)) {
          setResult({ key: key!, week: data.week, playerIds: new Set(data.playerIds), byRoster: data.byRoster ?? {} })
        }
      } catch { /* Roster reads still work if the protection view is unavailable. */ }
    }
    void refresh()
    window.addEventListener('pirate-protections-updated', refresh)
    window.addEventListener('focus', refresh)
    return () => { controller.abort(); window.removeEventListener('pirate-protections-updated', refresh); window.removeEventListener('focus', refresh) }
  }, [key, leagueId, week])
  return result?.key === key ? result : null
}

export function PirateProtectedBadge({ week }: { week: number }) {
  return <span className="af-pirate-protected" title={'Protected in Week ' + week}><LockKeyhole size={12} aria-hidden /> Protected</span>
}
