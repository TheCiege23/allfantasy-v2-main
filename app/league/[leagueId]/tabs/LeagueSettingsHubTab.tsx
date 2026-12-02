'use client'

import { useMemo, useState } from 'react'
import type { SubPanelContext } from '@/app/league/[leagueId]/components/LeagueSettingsSubPanels'
import type { HubInlineEditor, HubTabId } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { InlineSettingsEditor, inlineSubPageFor } from '@/components/league-settings/hub/InlineSettingsEditor'
import type { UserLeague } from '@/app/dashboard/types'
import { LeagueSettingsHub } from '@/components/league-settings/hub/LeagueSettingsHub'
import { LeagueSettingsTab as LegacyLeagueSettingsTab } from './LeagueSettingsTab'

/**
 * The league Settings tab: the Sleeper-parity hub by default. Commissioners keep one tap to
 * the full legacy editor ("Advanced settings") for the long tail it covers that the hub
 * links out to rather than duplicates — timezone, keeper slots, dispersal drafts, resets.
 */
export function LeagueSettingsHubTab({
  league,
  viewerUserId,
  isCommissioner,
  isHeadCommissioner,
  onOpenEditor,
  onLeaveLeague,
  onAdvanced,
  inlineCtx,
  initialTab,
}: {
  /** Which hub tab opens first: the Commissioner tab opens this same page on its Commissioner Hub. */
  initialTab?: HubTabId
  /**
   * Redraft leagues (owner, 2026-11-28): the editors' context, so each Edit opens its editor inside the card on
   * this page instead of replacing the page. Without it the Edit buttons keep opening the separate editor.
   */
  inlineCtx?: SubPanelContext
  league: UserLeague
  viewerUserId: string
  isCommissioner: boolean
  isHeadCommissioner: boolean
  onOpenEditor: (panelId: string) => void
  onLeaveLeague?: () => void
  /**
   * Native leagues: "Advanced settings" opens the shell's full settings list (the container with
   * every editor) instead of the imported-league legacy tab below.
   */
  onAdvanced?: () => void
}) {
  const [advanced, setAdvanced] = useState(false)
  const inlineEditor = useMemo<HubInlineEditor | undefined>(
    () =>
      inlineCtx
        ? { canInline: (panel) => inlineSubPageFor(panel) != null, render: (panel) => <InlineSettingsEditor ctx={inlineCtx} panel={panel} /> }
        : undefined,
    [inlineCtx],
  )

  if (advanced) {
    return (
      <div className="h-full overflow-y-auto">
        <div className="px-4 pt-4">
          <button
            type="button"
            onClick={() => setAdvanced(false)}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/15 px-4 text-[12px] font-bold text-white/85 hover:border-[#22d3ee]/50"
            data-testid="league-settings-hub-back"
          >
            ← Back to settings
          </button>
        </div>
        <LegacyLeagueSettingsTab leagueId={league.id} isCommissioner={isCommissioner} isHeadCommissioner={isHeadCommissioner} />
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto px-3 py-4 sm:px-5">
      <LeagueSettingsHub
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
        isHeadCommissioner={isHeadCommissioner}
        onOpenEditor={onOpenEditor}
        inlineEditor={inlineEditor}
        onLeaveLeague={onLeaveLeague}
        advanced={isCommissioner ? { label: 'Advanced settings', onOpen: onAdvanced ?? (() => setAdvanced(true)) } : undefined}
      />
    </div>
  )
}
