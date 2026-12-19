'use client'

import { useEffect, useState } from 'react'
import { LeagueWarRoom, type LeagueRoomData } from './LeagueWarRoom'
import { DynastyPostseason } from './DynastyPostseason'
import '@/components/core-app/af-core.css'

export function OpenLeagueWarRoom({ leagueId, week }: { leagueId: string; week?: number | null }) {
  const [room, setRoom] = useState<LeagueRoomData | null>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/weekly-war-room', { cache: 'no-store', signal: controller.signal })
      .then(res => res.ok ? res.json() : null)
      .then(value => { if (!controller.signal.aborted) setRoom(value?.scout?.league?.id === leagueId ? value : null) })
      .catch(() => { if (!controller.signal.aborted) setRoom(null) })
    return () => controller.abort()
  }, [leagueId, week, retry])
  return (
    <div className="af-core" style={{ width: '100%', minWidth: 0 }}>
      {room ? <LeagueWarRoom {...room} native /> : <>
        <DynastyPostseason plan native leagueId={leagueId} week={week} />
        {room === undefined ? <p role="status">Checking injuries, lineup and opponents…</p> :
          <p>Weekly updates unavailable. <button type="button" onClick={() => { setRoom(undefined); setRetry(n => n + 1) }}>Retry</button></p>}
      </>}
    </div>
  )
}
