'use client'

import { PositionLimitsPanel } from '@/components/league-settings/PositionLimitsPanel'
import { RosterSettingsEditor } from '@/components/league-settings/RosterSettingsEditor'
import { TaxiRulesPanel } from '@/components/league-settings/TaxiRulesPanel'
import { TaxiStealingPanel } from '@/components/league-settings/TaxiStealingPanel'
import type { LeagueSettingsTabProps } from '../league-settings-tabs-types'

export function RostersTab({ ctx }: LeagueSettingsTabProps) {
  return (
    <div className="min-w-0 space-y-6">
      <RosterSettingsEditor leagueId={ctx.league.id} sport={ctx.league.sport} />
      {/* Leagues hosted on AllFantasy; a member sees it once a limit is set. */}
      <PositionLimitsPanel leagueId={ctx.league.id} />
      {/* Renders nothing outside dynasty leagues that play on AllFantasy. */}
      <TaxiRulesPanel leagueId={ctx.league.id} />
      <TaxiStealingPanel leagueId={ctx.league.id} />
    </div>
  )
}
