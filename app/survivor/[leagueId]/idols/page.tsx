'use client'

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { SurvivorIdolsView } from '@/components/survivor/SurvivorIdolsView'
import type { SurvivorSummary } from '@/components/survivor/types'

export default function SurvivorIdolVaultPage() {
  const leagueId = useParams<{ leagueId: string }>()?.leagueId ?? ''
  const [summary, setSummary] = useState<SurvivorSummary | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(async (signal?: AbortSignal) => {
    if (!leagueId) return
    setError('')
    try {
      const response = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/survivor/summary`, { cache: 'no-store', signal })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error ?? 'The idol vault is unavailable.')
      if (!signal?.aborted) setSummary(payload)
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'The idol vault is unavailable.')
    }
  }, [leagueId])

  useEffect(() => {
    const request = new AbortController()
    setSummary(null)
    void load(request.signal)
    return () => request.abort()
  }, [load])

  return <main className="px-3 pb-28 pt-4 md:px-6 md:pb-10">
    {summary ? <SurvivorIdolsView key={leagueId} leagueId={leagueId} summary={summary} names={summary.rosterDisplayNames ?? {}} />
      : error ? <div className="survivor-panel rounded-xl p-4"><p role="alert">{error}</p><button type="button" className="sv-btn mt-2" onClick={() => void load()}>Retry idol vault</button></div>
      : <p role="status">Loading your idol vault…</p>}
  </main>
}
