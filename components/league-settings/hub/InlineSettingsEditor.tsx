'use client'

import dynamic from 'next/dynamic'
import { useEffect, useMemo, useState } from 'react'
import type { SubPanelContext } from '@/app/league/[leagueId]/components/LeagueSettingsSubPanels'
import { readSavedLeagueOverrides } from '@/lib/league-settings/savedLeagueOverrides'
import { resolveLegacySettingsPanel, settingsPanelView } from '@/lib/league-settings-home/settingsEntryRouting'
import type { SettingsSubPageId } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { CommissionerControlPanel } from '@/components/league-settings/CommissionerControlPanel'
import { SettingsLockPanel } from '@/components/league-settings/home/SettingsLockPanel'
import { ScoreAdjustmentsWithCorrections } from '@/components/league-settings/home/StatCorrectionsCard'

const LeagueSettingsSubPageBody = dynamic(() => import('@/components/league-settings/home/LeagueSettingsSubPageBody'), {
  ssr: false,
  loading: () => <div className="af-lsh-note">Loading…</div>,
})

/**
 * Sub-pages a redraft league's Settings page edits IN PLACE (owner, 2026-11-28: "when I clicked the edit button
 * I was sent to another page. it should be done on that page"). Each is the existing editor, unchanged: every save
 * still goes through the route it already calls. Format-only pages (guillotine, pirate, survivor) are not here —
 * those leagues keep the separate editor until their own pass.
 */
const INLINE_SUB_PAGES: ReadonlySet<SettingsSubPageId> = new Set<SettingsSubPageId>([
  'general',
  'format',
  'roster',
  'scoring',
  'draft',
  'waivers',
  'trades',
  'af-options',
  'playoffs',
  'members',
  'team-settings',
  'previous-leagues',
  'co-commissioners',
  'divisions',
  'ai',
  'commissioner-tools',
  'dues',
  'settings-lock',
  'score-adjustments',
  'delete-league',
])

/** The sub-page a hub panel id opens in place, or null when it keeps its old route (a modal, a format page). */
export function inlineSubPageFor(panel: string): SettingsSubPageId | null {
  const id = resolveLegacySettingsPanel(panel)
  return typeof id === 'string' && INLINE_SUB_PAGES.has(id) ? id : null
}

/** One editor, drawn inside the Settings card that asked for it. */
export function InlineSettingsEditor({ ctx, panel }: { ctx: SubPanelContext; panel: string }) {
  const id = inlineSubPageFor(panel)
  const leagueId = ctx.league.id
  const [hasAfCommissionerSub, setHasAfCommissionerSub] = useState(Boolean(ctx.hasAfCommissionerSub))

  // The plan flag the full editor page reads (the draft settings route reports it), so plan-gated rows unlock here too.
  useEffect(() => {
    const ac = new AbortController()
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/settings`, { signal: ac.signal, cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { hasAfCommissionerSub?: unknown } | null) => {
        if (!ac.signal.aborted && typeof d?.hasAfCommissionerSub === 'boolean') setHasAfCommissionerSub(d.hasAfCommissionerSub)
      })
      .catch(() => {})
    return () => ac.abort()
  }, [leagueId])

  const subCtx = useMemo<SubPanelContext>(
    () => ({
      ...ctx,
      // Values saved this page-session win over the page props, as on the full editor page.
      league: { ...ctx.league, ...readSavedLeagueOverrides(leagueId) } as SubPanelContext['league'],
      hasAfCommissionerSub,
      commissionerToolsView: settingsPanelView(panel),
    }),
    [ctx, leagueId, hasAfCommissionerSub, panel],
  )

  if (!id || (!ctx.isCommissioner && id !== 'previous-leagues')) return null
  if (id === 'settings-lock') return <SettingsLockPanel leagueId={leagueId} />
  if (id === 'score-adjustments') return <ScoreAdjustmentsWithCorrections leagueId={leagueId} />
  if (id === 'commissioner-tools') {
    // Just the tool asked for: the full page also stacks the league history under it, which the Record Book shows.
    return (
      <div className="af-league-admin min-w-0">
        <CommissionerControlPanel key={panel} leagueId={leagueId} initialView={subCtx.commissionerToolsView ?? null} />
      </div>
    )
  }
  return <LeagueSettingsSubPageBody id={id} ctx={subCtx} hasAfCommissionerSub={hasAfCommissionerSub} />
}
