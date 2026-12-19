'use client'

import { useEffect, useState } from 'react'
import { LiveScores, type LiveScoresProps } from './LiveScores'
import '@/components/core-app/af-core.css'

export function DynastyLiveScores({ leagueId }: { leagueId: string }) {
  const [board, setBoard] = useState<LiveScoresProps | null>()
  const [attempt, setAttempt] = useState(0)
  // LiveScores owns subsequent sport/scope changes and polling. Only seed it
  // on entry, league switch or retry so a filter never resets the page.
  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams(window.location.search)
    const filters = new URLSearchParams()
    for (const name of ['sport', 'scope', 't25']) {
      const value = query.get(name)
      if (value) filters.set(name, value)
    }
    fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/dynasty-live?' + filters, {
      signal: controller.signal, cache: 'no-store',
    }).then(res => res.ok ? res.json() : null)
      .then(value => {
        if (!controller.signal.aborted) setBoard(value?.selectedLeagueId === leagueId && value.data ? value : null)
      })
      .catch(() => { if (!controller.signal.aborted) setBoard(null) })
    return () => controller.abort()
  }, [leagueId, attempt])
  return (
    <div className="af-core" style={{ width: '100%', minWidth: 0 }}>
      {board?.selectedLeagueId === leagueId ? <LiveScores {...board} dynasty native /> :
        <section className="af-frame" style={{ padding: 20 }} role="status">
          {board === null ? <>Scores unavailable. <button type="button" className="af-btn" onClick={() => {
            setBoard(undefined)
            setAttempt(n => n + 1)
          }}>Retry</button></> : 'Loading live scores and league matchups…'}
        </section>}
    </div>
  )
}
