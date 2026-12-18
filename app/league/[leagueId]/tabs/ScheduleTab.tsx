'use client'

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
  const weekly = (
    <CanonicalRedraftScheduleTab
      key={league.id}
      leagueId={league.id}
      isCommissioner={isCommissioner}
      tradeDeadlineWeek={league.tradeDeadlineWeek ?? null}
    />
  )
  return isDynastyLeague(league) ? (
    <DynastySchedule key={league.id} leagueId={league.id} week={league.currentWeek} native>{weekly}</DynastySchedule>
  ) : weekly
}
