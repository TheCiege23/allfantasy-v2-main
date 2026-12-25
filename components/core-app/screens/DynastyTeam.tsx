'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { automaticLineup } from '@/lib/core-app/teamWorkspace'
import { C2CPromotionPanel } from '@/components/merged-devy-c2c/C2CPromotionPanel'
import MyTeam, { type MyTeamProps } from './MyTeam'
import { PracticeLineup } from './PracticeLineup'
import '@/components/core-app/af-core.css'

type Board = Pick<MyTeamProps, 'data' | 'collegeRoster'> & { leagueId: string }

/** `campusToCanton`: a C2C league hosted here, whose college players are promoted from this screen. */
export function DynastyTeam({ leagueId, pirate, campusToCanton = false, manager }: { leagueId: string; pirate: boolean; campusToCanton?: boolean; manager: ReactNode }) {
  const [board, setBoard] = useState<Board>()
  const [editing, setEditing] = useState(false)
  const [revision, reload] = useState(0)
  const [error, setError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setError(false)
    fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/dynasty-team', {
      cache: 'no-store', signal: controller.signal,
    }).then(async res => {
      if (!res.ok) throw new Error()
      const value: Board = await res.json()
      if (!value.data || value.leagueId !== leagueId) throw new Error()
      if (!controller.signal.aborted) setBoard(value)
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [leagueId, revision])

  const data = board?.leagueId === leagueId ? board.data : null
  const manual = data && !data.preDraft && !data.bestBall && !data.league.bestBall &&
    data.league.lineupMode !== 'automatic' && !automaticLineup(data.league.format)
  const practice = data && manual && !isNativePlatform(data.league.platform) &&
    data.team.available && data.starters.available && data.bench.available
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div data-dynasty-team className="af-core" style={{ width: '100%', minWidth: 0, padding: 'clamp(8px, 1.5vw, 22px)' }}>
        {error && <p role="alert">Could not refresh My Team. <button className="af-btn" onClick={() => reload(n => n + 1)}>Retry</button></p>}
        {!data && !error && <p role="status">Loading My Team…</p>}
        {(data || error) && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 12 }}>
          {data && practice && !editing && <PracticeLineup data={data} />}
          <button type="button" className="af-btn" aria-expanded={editing} onClick={() => {
            if (editing) { setBoard(undefined); reload(n => n + 1) }
            setEditing(!editing)
          }}>{editing ? 'Back to My Team' : practice ? 'Roster details' : 'Manage roster'}</button>
        </div>}
        {campusToCanton && !editing && <C2CPromotionPanel leagueId={leagueId} onPromoted={() => reload(n => n + 1)} />}
        {data && !editing && <MyTeam data={data} pirate={pirate} collegeRoster={board?.collegeRoster}
          onLineupSaved={() => reload(n => n + 1)} />}
      </div>
      {editing && manager}
    </div>
  )
}
