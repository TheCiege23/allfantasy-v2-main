'use client'

import '@/components/core-app/af-core.css'
import '@/components/league/league-admin.css'

import { ChevronRight, ExternalLink, LayoutDashboard } from 'lucide-react'
import { CommissionerOsLink } from '@/components/core-app/hubs/CommissionerOsLink'
import { NativeReadinessCard } from '@/components/league-home/NativeReadinessCard'
import { ImportedLeagueSwitchCard } from '@/components/league-home/SwitchingLeagueCard'
import { NativeUndoCard } from '@/components/league-home/NativeUndoCard'
import { LeagueHealthCard } from './LeagueHealthCard'
import type { UserLeague } from '@/app/dashboard/types'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { resolveSourceLink, sourceLinkLabel } from '@/lib/league-links/sourceLinkResolver'

/**
 * What an IMPORTED league adds to the Commissioner Hub (2026-12-02). Imported leagues had their own Commissioner
 * screen (CommissionerOperationsWorkspace) with a different look; the tab is the same hub now, and since the one-layout
 * pass (2026-12-02) these pieces sit in the SAME places as a native league's, not in a block of their own:
 *
 *   ImportedSwitchSlot   top of the tab, where a native league's one-off cards go ("Switch to AllFantasy")
 *   League health        the same LeagueHealthCard, read from the last sync (the `leagueHealth` slot)
 *   ImportedHostCard     first of the "run the league" cards: rules, rosters and moves change on the host
 *   CommissionerOsRow    in the AllFantasy card, for the owner
 *
 * Drawn inside the hub, so the switch card borrows the hub's token bridge (`af-core af-lsh-core-host af-league-admin`).
 */
export function ImportedSwitchSlot({ leagueId }: { leagueId: string }) {
  return (
    <div className="af-lsh-extras" data-testid="hub-imported-commissioner">
      <div className="af-core af-lsh-core-host af-league-admin min-w-0">
        <ImportedLeagueSwitchCard leagueId={leagueId} offseasonCard={<NativeReadinessCard leagueId={leagueId} />} />
      </div>
    </div>
  )
}

export function ImportedHostCard({
  leagueName,
  platform,
  sourceLeagueId,
  season,
  sport,
}: {
  leagueName: string | null
  platform: string
  sourceLeagueId: string | null
  season: string | number | null
  sport: string | null | undefined
}) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  const host = resolveSourceLink({ platform, sourceLeagueId, leagueName, season: season ?? undefined, sport })
  if (!host) return null
  return (
    <section className="af-lsh-card" aria-labelledby="af-lsh-host-title" id="af-lsh-host">
      <div className="af-lsh-card-head">
        <div>
          <h2 id="af-lsh-host-title">{t(`Run it on ${host.providerLabel}`)}</h2>
          <p>{t(`Rules, rosters, lineups and moves are changed on ${host.providerLabel}. They sync here.`)}</p>
        </div>
      </div>
      <div className="af-lsh-list" data-variant="nav">
        <a className="af-lsh-row af-lsh-nav" href={host.href} target="_blank" rel="noopener noreferrer" data-testid="hub-open-host">
          <span className="af-lsh-nav-icon" aria-hidden><ExternalLink size={18} strokeWidth={2} /></span>
          <span className="af-lsh-row-copy">
            <span>{sourceLinkLabel(host, language)}</span>
            <span>{t('Opens in a new tab.')}</span>
          </span>
        </a>
      </div>
    </section>
  )
}

/** League health on an imported league's hub: the same meter, scored from what we synced. */
export function ImportedLeagueHealth({
  leagueId,
  onOpenTab,
  platform,
  sourceLeagueId,
}: {
  leagueId: string
  onOpenTab?: (tab: string) => void
  /** With both, the meter offers "Refresh from <host>" (a re-sync, then a fresh score). */
  platform?: string | null
  sourceLeagueId?: string | null
}) {
  const resync = platform && sourceLeagueId ? { provider: platform, sourceId: sourceLeagueId } : null
  return <LeagueHealthCard leagueId={leagueId} imported onOpenTab={onOpenTab} resync={resync} />
}

/** Commissioner OS — every league you run in one place — as a row of the hub's AllFantasy card (owner only). */
export function CommissionerOsRow({ leagueId }: { leagueId: string }) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  return (
    <div className="af-lsh-list" data-variant="nav" data-testid="hub-commissioner-os">
      {/* Drawn like the hub's other rows (icon, copy, chevron), since it sits among them in the AllFantasy card. */}
      <CommissionerOsLink href="/commissioner-os" leagueId={leagueId} className="af-lsh-row af-lsh-nav">
        <span className="af-lsh-nav-icon" aria-hidden><LayoutDashboard size={18} strokeWidth={2} /></span>
        <span className="af-lsh-row-copy">
          <span>{t('Commissioner OS')}</span>
          <span>{t('Every league you run, in one place.')}</span>
        </span>
        <ChevronRight className="af-lsh-nav-chevron" size={18} aria-hidden />
      </CommissionerOsLink>
    </div>
  )
}

/**
 * "Undo the switch to AllFantasy", for a league that switched in place, on the native Commissioner Hub. It shows
 * only while undo is open (until the first AllFantasy season starts) and renders nothing otherwise. It had been
 * drawn only on the imported-league Commissioner screen, which a switched (now native) league never reaches.
 */
export function NativeCommissionerExtras({ leagueId }: { leagueId: string }) {
  return (
    <div className="af-core af-lsh-core-host af-league-admin min-w-0" data-testid="hub-native-undo">
      <NativeUndoCard leagueId={leagueId} />
    </div>
  )
}

/**
 * League health on the native Commissioner Hub, for EVERY format (2026-12-02): the ring, four bars and the managers to
 * check on, each with somewhere to go (hub/LeagueHealthCard). This week's jobs are in "Needs you" (hub/WeeklyJobs).
 * The Decide tab keeps its own redraft panel (RedraftCommishHealth); both read the same score.
 */
export function NativeLeagueHealth({
  leagueId,
  onOpenTab,
  onOpenSettings,
}: {
  /** Kept for callers; the week now goes to WeeklyJobs. */
  league?: Pick<UserLeague, 'currentWeek' | 'tradeDeadlineWeek'>
  leagueId: string
  onOpenTab: (tab: string) => void
  /** Open a settings editor by panel id: "Set their lineup" opens `commissioner-tools:edit-lineups`. */
  onOpenSettings?: (panel: string) => void
}) {
  return <LeagueHealthCard leagueId={leagueId} onOpenTab={onOpenTab} onOpenSettings={onOpenSettings} />
}
