'use client'

import { useMemo, type ReactNode } from 'react'
import type { SubPanelContext } from '@/app/league/[leagueId]/components/LeagueSettingsSubPanels'
import type { HubDirectEditor, HubInlineEditor, HubSlots, HubTabId } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { InlineSettingsEditor, inlineSubPageFor } from '@/components/league-settings/hub/InlineSettingsEditor'
import { HubTabFrame } from '@/components/league-settings/hub/HubTabFrame'
import type { UserLeague } from '@/app/dashboard/types'
import { LeagueSettingsHub } from '@/components/league-settings/hub/LeagueSettingsHub'

/**
 * The league Settings tab, and the Commissioner tab (the same hub opened on Commissioner Hub). Every editor
 * opens from a card; there is no "Advanced settings" list any more (2026-12-01): what only it reached
 * (the full trade editor, team names and logos, previous leagues, dynasty tools, the setup checklist, the
 * player CSV) has a place in the hub.
 */
export function LeagueSettingsHubTab({
  league,
  viewerUserId,
  isCommissioner,
  isHeadCommissioner,
  onOpenEditor,
  onLeaveLeague,
  setupDecisions,
  onTabChange,
  inlineCtx,
  initialTab,
  sleeperLayout,
  directEditor,
  extraSlots,
  onOpenTab,
  allSettings,
}: {
  /** Imported extras / the native undo card, from the league page. */
  extraSlots?: Pick<HubSlots, 'importedCommish' | 'importedHost' | 'commissionerOs' | 'weeklyJobs' | 'nativeUndo' | 'leagueHealth'>
  onOpenTab?: (tab: string) => void
  /** Imported leagues: "All settings" opens the settings modal they keep for the AllFantasy side. */
  allSettings?: { onOpen: () => void }
  /** Redraft's Sleeper layout; every other AllFantasy league still edits in place, with its own layout. */
  sleeperLayout?: boolean
  /** An editor asked for from outside the hub (header gear, old links), opened in a card at the top of its tab. */
  directEditor?: HubDirectEditor | null
  /** Which hub tab opens first: the Commissioner tab opens this same page on its Commissioner Hub. */
  initialTab?: HubTabId
  /**
   * The editors' context, so each Edit opens its editor inside the card on this page instead of replacing the page
   * (redraft 2026-11-28, every AllFantasy league 2026-12-01). Without it the Edit buttons keep the separate route.
   */
  inlineCtx?: SubPanelContext
  league: UserLeague
  viewerUserId: string
  /** The league workspace's confirmed role, available while settings load. */
  isCommissioner?: boolean
  isHeadCommissioner: boolean
  onOpenEditor: (panelId: string) => void
  onLeaveLeague?: () => void
  /** Before the draft, for a commissioner: the "5 decisions" card (components/league-settings/home/HubSetupDecisions). */
  setupDecisions?: ReactNode
  onTabChange?: (tab: HubTabId) => void
}) {
  const inlineEditor = useMemo<HubInlineEditor | undefined>(
    () =>
      inlineCtx
        ? { canInline: (panel) => inlineSubPageFor(panel) != null, render: (panel) => <InlineSettingsEditor ctx={inlineCtx} panel={panel} /> }
        : undefined,
    [inlineCtx],
  )

  return (
    <HubTabFrame>
      <LeagueSettingsHub
        key={league.id}
        league={{
          id: league.id,
          name: league.name,
          avatarUrl: league.avatarUrl ?? null,
          logoUrl: league.logoUrl ?? null,
          platform: league.platform,
          sport: league.sport,
          season: Number(league.season) || null,
          leagueSize: league.teamCount,
          leagueType: league.leagueType ?? null,
          leagueVariant: league.leagueVariant ?? null,
          isDynasty: league.isDynasty ?? null,
          bestBallMode: league.bestBallMode ?? null,
          guillotineMode: league.guillotineMode ?? null,
          settings: league.settings,
        }}
        userId={viewerUserId}
        initialTab={initialTab}
        isCommissioner={isCommissioner}
        isHeadCommissioner={isHeadCommissioner}
        onOpenEditor={onOpenEditor}
        inlineEditor={inlineEditor}
        onLeaveLeague={onLeaveLeague}
        setupDecisions={setupDecisions}
        onTabChange={onTabChange}
        sleeperLayout={sleeperLayout}
        directEditor={directEditor}
        extraSlots={extraSlots}
        onOpenTab={onOpenTab}
        advanced={allSettings ? { label: 'All settings', description: 'Discord, dues, the commissioner note, Chimmy and the rest AllFantasy keeps for this league.', onOpen: allSettings.onOpen } : undefined}
      />
    </HubTabFrame>
  )
}
