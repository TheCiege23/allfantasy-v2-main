'use client'

import '@/components/core-app/af-core.css'
import './league-settings-home.css'

import { useMemo } from 'react'
import type { SubPanelContext } from '@/app/league/[leagueId]/components/LeagueSettingsSubPanels'
import type { SettingsSubPageId } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { buildSetupDecisions } from '@/lib/league-settings-home/setupDecisions'
import { SetupDecisionsCard } from './SetupDecisionsCard'
import { useLeagueSettingsHomeSections } from './useLeagueSettingsHomeSections'

/**
 * "Set up your league in 5 decisions", for the Settings hub's Commissioner tab (2026-12-01). It lived only
 * in the full settings list behind "Advanced settings"; that list is gone from the league page, so the hub
 * shows it before the draft. Same rows, same editors, same per-browser progress as before.
 *
 * Mount it only for a commissioner before the draft: it reads the settings it asks about.
 */
export function HubSetupDecisions({ ctx, onOpen }: { ctx: SubPanelContext; onOpen: (target: SettingsSubPageId) => void }) {
  const { sections } = useLeagueSettingsHomeSections(ctx)
  const decisions = useMemo(() => buildSetupDecisions(sections), [sections])
  return (
    <div className="af-core af-lsh-setup-host" data-testid="hub-setup-decisions">
      <SetupDecisionsCard leagueId={ctx.league.id} decisions={decisions} onOpen={onOpen} />
    </div>
  )
}
