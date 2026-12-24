'use client'

import { useEffect, useState } from 'react'
import { LeagueWarRoom, type LeagueRoomData } from './LeagueWarRoom'
import { DynastyPostseason } from './DynastyPostseason'
import { useMessages } from '@/components/i18n/useMessages'
import { dynastyPostseasonMessages } from '@/lib/core-app/messages/dynastyPostseason'
import '@/components/core-app/af-core.css'

export function OpenLeagueWarRoom({ leagueId, week }: { leagueId: string; week?: number | null }) {
  const [room, setRoom] = useState<LeagueRoomData | null>()
  const [retry, setRetry] = useState(0)
  const m = useMessages(dynastyPostseasonMessages)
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
        {room === undefined ? <p role="status">{m.checkingWeek}</p> :
          <p>{m.weekUnavailable} <button type="button" onClick={() => { setRoom(undefined); setRetry(n => n + 1) }}>{m.retry}</button></p>}
      </>}
    </div>
  )
}
