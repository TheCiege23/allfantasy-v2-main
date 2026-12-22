'use client'

import '@/components/league/league-admin.css'

import { ConvertDynasty } from '@/components/salary-cap/ConvertDynasty'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import type { ReactNode } from 'react'
import type { SubPanelContext } from '@/app/league/[leagueId]/components/LeagueSettingsSubPanels'
import type { SettingsSubPageId } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { GeneralTab } from '@/components/league-settings/tabs/GeneralTab'
import { ConceptRulesTab } from '@/components/league-settings/tabs/ConceptRulesTab'
import { RostersTab } from '@/components/league-settings/tabs/RostersTab'
import { ScoringTab } from '@/components/league-settings/tabs/ScoringTab'
import { DraftTab } from '@/components/league-settings/tabs/DraftTab'
import { WaiversTab } from '@/components/league-settings/tabs/WaiversTab'
import { TradesTab } from '@/components/league-settings/tabs/TradesTab'
import { PlayoffsTab } from '@/components/league-settings/tabs/PlayoffsTab'
import { AfOptionsSettingsPanel } from '@/components/league-settings/AfOptionsSettingsPanel'
import { AISettingsTab } from '@/components/league-settings/tabs/AISettingsTab'
import { MemberSettingsCommissionerPanel } from '@/components/league-settings/MemberSettingsCommissionerPanel'
import { CoOwnerSettingsPanel } from '@/components/league-settings/CoOwnerSettingsPanel'
import { DivisionSettingsCommissionerPanel } from '@/components/league-settings/DivisionSettingsCommissionerPanel'
import { CommissionerControlPanel } from '@/components/league-settings/CommissionerControlPanel'
import { LeagueDuesTrackerPanel } from '@/components/league-settings/LeagueDuesTrackerPanel'
import { LeagueHistoryPanel } from '@/components/league-settings/LeagueHistoryPanel'
import { DeleteLeagueFromAfPanel } from '@/app/league/[leagueId]/components/DeleteLeagueFromAfPanel'
import { TeamSettingsPanel } from '@/app/league/[leagueId]/components/settings/TeamSettingsPanel'
import { LeaguePreviousSeasonsPanel } from '@/components/league-settings/LeaguePreviousSeasonsPanel'
import { DuesTrackingNote } from './DuesTrackingNote'

/**
 * The EXISTING editor for each League Settings row, unchanged: every save still goes through the
 * route that editor already calls (PATCH /api/leagues/:id/settings for the autosaving tabs, the
 * roster / draft / scoring / member routes for the rest). This file only chooses which one to show.
 * The guillotine first-chop editor is rendered by the container, not here.
 */
export function LeagueSettingsSubPageBody({
  id,
  ctx,
  hasAfCommissionerSub,
}: {
  id: SettingsSubPageId
  ctx: SubPanelContext
  hasAfCommissionerSub: boolean
}) {
  const props = { ctx, canEdit: ctx.isCommissioner, hasAfCommissionerSub }
  const leagueId = ctx.league.id
  let body: ReactNode = null
  switch (id) {
    case 'general':
      body = <GeneralTab {...props} showWaivers={false} />
      break
    case 'format':
      body = <ConceptRulesTab {...props} />
      break
    case 'roster':
      body = (
        <>
          {ctx.isCommissioner && ctx.league.isDynasty && ctx.league.leagueType === 'dynasty' &&
            isNativePlatform(ctx.league.platform) && (
              <div className="px-4 pt-4 sm:px-6">
                <ConvertDynasty leagueId={leagueId} key={leagueId} />
              </div>
            )}
          <RostersTab {...props} />
        </>
      )
      break
    case 'scoring':
      body = <ScoringTab {...props} />
      break
    case 'draft':
      body = <DraftTab {...props} />
      break
    case 'waivers':
      body = <WaiversTab {...props} />
      break
    case 'trades':
      body = <TradesTab {...props} />
      break
    case 'af-options':
      body = <AfOptionsSettingsPanel leagueId={leagueId} />
      break
    case 'playoffs':
      body = <PlayoffsTab {...props} />
      break
    case 'members':
      body = <MemberSettingsCommissionerPanel leagueId={leagueId} />
      break
    case 'team-settings':
      body = <TeamSettingsPanel leagueId={leagueId} canEdit={ctx.isCommissioner} />
      break
    case 'previous-leagues':
      body = <LeaguePreviousSeasonsPanel leagueId={leagueId} sportLabel={ctx.league.sport ?? undefined} />
      break
    case 'co-commissioners':
      body = <CoOwnerSettingsPanel leagueId={leagueId} />
      break
    case 'divisions':
      body = <DivisionSettingsCommissionerPanel leagueId={leagueId} />
      break
    case 'ai':
      body = <AISettingsTab {...props} />
      break
    case 'commissioner-tools':
      body = (
        <div className="space-y-10">
          <CommissionerControlPanel leagueId={leagueId} initialView={ctx.commissionerToolsView ?? null} />
          <LeagueHistoryPanel leagueId={leagueId} />
        </div>
      )
      break
    case 'delete-league':
      // Its own section now (it sat at the bottom of Lineups, locks & schedule, below the league history).
      body = ctx.isHeadCommissioner ? (
        <DeleteLeagueFromAfPanel leagueId={leagueId} currentUserId={ctx.userId} leagueOwnerUserId={ctx.league.userId} platform={ctx.league.platform} leagueName={ctx.league.name} />
      ) : null
      break
    case 'dues':
      // Its own section now (it was buried in Commissioner tools). Tracking only — see DuesTrackingNote.
      body = (
        <div className="space-y-4">
          <DuesTrackingNote />
          <LeagueDuesTrackerPanel leagueId={leagueId} />
        </div>
      )
      break
    default:
      body = null
  }
  return <div className="af-league-admin min-w-0">{body}</div>
}

export default LeagueSettingsSubPageBody
