'use client'

import dynamic from 'next/dynamic'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { SettingsSubPanelBody, type SubPanelContext } from '@/app/league/[leagueId]/components/LeagueSettingsSubPanels'
import { readSavedLeagueOverrides } from '@/lib/league-settings/savedLeagueOverrides'
import { resolveLegacySettingsPanel, settingsPanelView } from '@/lib/league-settings-home/settingsEntryRouting'
import type { SettingsSubPageId } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { CommissionerControlPanel } from '@/components/league-settings/CommissionerControlPanel'
import { SettingsLockPanel } from '@/components/league-settings/home/SettingsLockPanel'
import { ScoreAdjustmentsWithCorrections } from '@/components/league-settings/home/StatCorrectionsCard'
import { CommissionerRosterMovesEditor } from '@/components/league-settings/hub/CommissionerRosterMovesEditor'
import { GuillotineRulesPage } from '@/components/league-settings/home/GuillotineRulesPage'
import { PirateRulesEditor } from '@/components/league-settings/home/PirateRulesEditor'
import { IDPRosterPanel } from '@/app/idp/components/settings/IDPRosterPanel'
import { KingOfTheHillRulesEditor } from '@/components/league-settings/home/KingOfTheHillRulesEditor'
import { SurvivorTribesPanel } from '@/app/league/[leagueId]/components/settings/survivor/SurvivorTribesPanel'
import { ZombieRulesEditor, ZombieToolsEditor } from '@/components/league-settings/hub/ZombieEditors'
import { TournamentRulesEditor } from '@/components/league-settings/hub/TournamentRulesEditor'
import { SurvivorSettingsScreen } from '@/components/survivor/SurvivorSettingsScreen'
import { getGuillotineSportConfig } from '@/lib/guillotine/sportConfig'
// Every editor here is styled by the old settings page's `af-core` / `af-league-admin` sheets; the hub maps their tokens.
import '@/components/core-app/af-core.css'
import '@/components/league-settings/home/league-settings-home.css'
import '@/components/league/league-admin.css'

const LeagueSettingsSubPageBody = dynamic(() => import('@/components/league-settings/home/LeagueSettingsSubPageBody'), {
  ssr: false,
  loading: () => <div className="af-lsh-note">Loading…</div>,
})

/**
 * Sub-pages the Settings page edits IN PLACE (owner, 2026-11-28: "when I clicked the edit button I was sent to
 * another page. it should be done on that page"). Each is the existing editor, unchanged: every save still goes
 * through the route it already calls. Redraft first; every AllFantasy league since 2026-12-01, with the format
 * pages (Guilly, Pirate, Survivor) added so no Edit button leaves the hub.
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
  'guillotine-rules',
  'guillotine-first-chop',
  'guillotine-chop-rules',
  'pirate-rules',
  'koth-rules',
  'idp-roster',
  'skin',
  'survivor-tribes',
  'zombie-rules',
  'zombie-tools',
  'tournament-rules',
  'my-team',
  'invite',
  'survivor-rules',
])

/** Sub-pages a member who is not a commissioner may open. */
const MEMBER_SUB_PAGES: ReadonlySet<SettingsSubPageId> = new Set<SettingsSubPageId>(['previous-leagues', 'my-team', 'invite'])

/** The sub-page a hub panel id opens in place, or null when it keeps its old route (a modal, a format page). */
export function inlineSubPageFor(panel: string): SettingsSubPageId | null {
  const id = resolveLegacySettingsPanel(panel.split('@', 1)[0]!)
  return typeof id === 'string' && INLINE_SUB_PAGES.has(id) ? id : null
}

/** One editor, drawn inside the Settings card that asked for it. */
/**
 * `<panel>@<teamId>`: a Member Settings action for one team (Commissioner Tools, 2026-11-28). The team id is read
 * from the raw string — the view parser lower-cases what it returns, which would corrupt an id.
 */
export function splitTeamPanel(panel: string): { panel: string; teamId: string | null } {
  const at = panel.indexOf('@')
  return at < 0 ? { panel, teamId: null } : { panel: panel.slice(0, at), teamId: panel.slice(at + 1) || null }
}

export function InlineSettingsEditor({ ctx, panel: rawPanel }: { ctx: SubPanelContext; panel: string }) {
  const { panel, teamId } = splitTeamPanel(rawPanel)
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

  // Every member's own: the league's history, their team, and the invite (anyone may bring in a friend).
  if (!id || (!ctx.isCommissioner && !MEMBER_SUB_PAGES.has(id))) return null
  const view = settingsPanelView(panel)
  let body: ReactNode
  if (id === 'settings-lock') body = <SettingsLockPanel leagueId={leagueId} />
  else if (id === 'score-adjustments') body = <ScoreAdjustmentsWithCorrections leagueId={leagueId} />
  else if (id === 'guillotine-rules' || id === 'guillotine-first-chop' || id === 'guillotine-chop-rules') {
    // The format pages, as the full settings page drew them. Their saves refresh the hub when the editor closes.
    const profile = getGuillotineSportConfig(String(ctx.league.sport ?? 'NFL'))
    body = <GuillotineRulesPage leagueId={leagueId} chopLabel={profile?.chopLabel ?? null} waiverLabel={profile?.waiverLabel ?? null} />
  } else if (id === 'pirate-rules') body = <PirateRulesEditor leagueId={leagueId} />
  else if (id === 'koth-rules') body = <KingOfTheHillRulesEditor leagueId={leagueId} />
  else if (id === 'idp-roster') body = <IDPRosterPanel leagueId={leagueId} canEdit={ctx.isCommissioner} />
  else if (id === 'zombie-rules') body = <ZombieRulesEditor leagueId={leagueId} canEdit={ctx.isCommissioner} />
  else if (id === 'zombie-tools') body = <ZombieToolsEditor leagueId={leagueId} canEdit={ctx.isCommissioner} view={view} />
  else if (id === 'tournament-rules') body = <TournamentRulesEditor leagueId={leagueId} />
  else if (id === 'my-team' || id === 'invite') {
    // The same panels the old settings pop-up drew (team name and avatar; link, QR, email and per-team invites).
    body = <SettingsSubPanelBody panelId={id} ctx={subCtx} />
  }
  else if (id === 'survivor-rules') {
    // Survivor's whole rule set (2026-12-02), the screen that lived at /survivor/[id]/settings, drawn in its card.
    body = <SurvivorSettingsScreen leagueId={leagueId} embedded section={view} />
  } else if (id === 'survivor-tribes') body = <SurvivorTribesPanel leagueId={leagueId} canEdit={ctx.isCommissioner} hasAfCommissionerSub={hasAfCommissionerSub} />
  else if (id === 'commissioner-tools' && teamId && (view === 'add-players' || view === 'drop-players')) {
    body = <CommissionerRosterMovesEditor leagueId={leagueId} teamId={teamId} mode={view === 'add-players' ? 'add' : 'drop'} />
  } else if (id === 'commissioner-tools') {
    // Just the tool asked for: the full page also stacks the league history under it, which the Record Book shows.
    body = <CommissionerControlPanel key={panel} leagueId={leagueId} initialView={subCtx.commissionerToolsView ?? null} />
  } else body = <LeagueSettingsSubPageBody id={id} ctx={subCtx} hasAfCommissionerSub={hasAfCommissionerSub} />
  /*
   * The editors were written for the old settings page, which wrapped each in `af-core` + `af-league-admin`: those
   * map their fixed Tailwind colours (text-white/40, border-white/10…) onto theme tokens. Without them the hub showed
   * dark-grey text on a dark card. `af-lsh-core-host` pins the tokens to the hub's, whatever the page mode.
   */
  return <div className="af-core af-lsh-core-host af-league-admin min-w-0">{body}</div>
}
