'use client'

import { LeagueSkinCard } from '@/components/league-settings/LeagueSkinCard'
import { useLeagueSettingsSectionAutosave } from '@/hooks/useLeagueSettingsSectionAutosave'
import { savedOr } from '@/lib/league-settings/savedLeagueOverrides'
import { isLeagueCustomSkin, readLeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import type { LeagueSettingsTabProps } from '../league-settings-tabs-types'

/** The `skin` settings page: the league skin picker, saved with the league's general settings. */
export function SkinTab({ ctx, canEdit, hasAfCommissionerSub }: LeagueSettingsTabProps) {
  const leagueId = ctx.league.id
  const { queuePatch, lastError } = useLeagueSettingsSectionAutosave(leagueId, 'general', { enabled: canEdit })
  // The page's own copy of the league can be older than a skin saved a moment ago.
  const saved = savedOr<unknown>(leagueId, 'leagueSkin', undefined)
  const current = saved === undefined ? readLeagueCustomSkin(ctx.league.settings) : isLeagueCustomSkin(saved) ? saved : null

  return (
    <div className="min-w-0 space-y-3">
      {lastError ? <p role="alert" className="text-sm text-red-300">{lastError}</p> : null}
      <LeagueSkinCard
        league={ctx.league}
        initial={current}
        canEdit={canEdit}
        hasAfCommissionerSub={hasAfCommissionerSub}
        // No frame of its own: the settings card it opens in is one already, and a phone needs the width.
        cardClassName="min-w-0"
        onSave={(skin) => queuePatch({ leagueSkin: skin ?? 'standard' })}
      />
    </div>
  )
}
