'use client'

import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import LeagueSchedule, { type ScheduleData } from '@/components/core-app/screens/LeagueSchedule'
import type { GameLeft } from '@/lib/core-app/remainingSchedule'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import '@/components/core-app/af-core.css'
import { DynastySchedule } from '@/components/core-app/screens/DynastyPostseason'

import { isDynastyLeague } from '@/lib/league/isDynastyLeague'
import type { UserLeague } from '@/app/dashboard/types'
import { BigBrotherSchedule } from '@/components/big-brother/BigBrotherSchedule'
import { normalizeBigBrotherShellLeague } from '@/lib/big-brother/shellLeague'
import { CanonicalRedraftScheduleTab } from './redraft/CanonicalRedraftScheduleTab'

export function ScheduleTab({
  league,
  tabLabel = 'Schedule',
  isCommissioner = false,
}: {
  league: UserLeague
  tabLabel?: string
  isCommissioner?: boolean
}) {
  if (normalizeBigBrotherShellLeague(league).leagueVariant === 'big_brother') return <BigBrotherSchedule key={league.id} leagueId={league.id} />
  if (isDynastyLeague(league)) return <DynastyScheduleTab key={league.id} league={league} isCommissioner={isCommissioner} />
  return (
    <CanonicalRedraftScheduleTab
      key={league.id}
      leagueId={league.id}
      isCommissioner={isCommissioner}
      platform={league.platform}
      tradeDeadlineWeek={league.tradeDeadlineWeek ?? null}
    />
  )
}

type Props = { league: UserLeague; isCommissioner: boolean }
type Payload = { data: ScheduleData; gamesLeft: GameLeft[] | null }

function DynastyScheduleTab({ league, isCommissioner }: Props) {
  const params = useSearchParams()
  const [week, selectWeek] = useState(Number(params?.get('week')) || null)
  return (
    <div className="af-core" style={{ minWidth: 0, width: '100%' }}>
      <div className="af-tw af-sched" data-dynasty-weekly>
        <DynastySchedule leagueId={league.id} week={league.currentWeek} native initialWeekly={week != null}>
          <Weekly key={week ?? 'current'} week={week} selectWeek={selectWeek} league={league} isCommissioner={isCommissioner} />
        </DynastySchedule>
      </div>
    </div>
  )
}

function Weekly({ league, isCommissioner, week, selectWeek }: Props & {
  week: number | null; selectWeek: (week: number) => void
}) {
  const [payload, setPayload] = useState<Payload | null>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const url = '/api/leagues/' + encodeURIComponent(league.id) + '/dynasty-weekly' + (week ? '?week=' + week : '')
    fetch(url, { signal: controller.signal, cache: 'no-store' })
      .then(res => res.ok ? res.json() : null)
      .then(result => { if (!controller.signal.aborted) setPayload(result) })
      .catch(() => { if (!controller.signal.aborted) setPayload(null) })
    return () => controller.abort()
  }, [league.id, week, attempt])
  if (payload === undefined) return <p role="status" className="af-post">Loading weekly schedule…</p>
  if (!payload && isNativePlatform(league.platform)) return (
    <CanonicalRedraftScheduleTab leagueId={league.id} isCommissioner={isCommissioner} tradeDeadlineWeek={league.tradeDeadlineWeek ?? null} />
  )
  if (!payload) return (
    <div className="af-post" role="alert">Weekly games could not be loaded.{' '}
      <button type="button" onClick={() => { setPayload(undefined); retry(n => n + 1) }}>Retry schedule</button>
    </div>
  )
  return (
    <LeagueSchedule {...payload} native={{
        selectWeek, isCommissioner, tradeDeadlineWeek: league.tradeDeadlineWeek,
        tabHref: tab => `/league/${encodeURIComponent(league.id)}?tab=${tab}`,
    }} />
  )
}
