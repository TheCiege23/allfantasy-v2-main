'use client'

import '@/components/core-app/af-core.css'
import '@/components/league/league-admin.css'

import { ExternalLink } from 'lucide-react'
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
 * What the Commissioner tab of an IMPORTED league adds to the Settings hub (2026-12-02). Imported leagues had their
 * own Commissioner screen (CommissionerOperationsWorkspace) with a different look; the tab is now the same hub, and
 * this carries the parts of that screen only an imported league has:
 *
 * - "Switch to AllFantasy" — the in-place switch and its readiness check (each card decides for itself when to show);
 * - "Run it on <host>" — the league's rules, rosters and moves are changed on the host platform;
 * - league health (hub/LeagueHealthCard, the same meter every league gets, read from the last sync);
 * - Commissioner OS, for the owner.
 *
 * Drawn inside the hub, so it borrows the hub's token bridge (`af-core af-lsh-core-host af-league-admin`).
 */
export function ImportedCommissionerExtras({
  leagueId,
  leagueName,
  platform,
  sourceLeagueId,
  season,
  isOwner,
  onOpenTab,
}: {
  leagueId: string
  leagueName: string | null
  platform: string
  sourceLeagueId: string | null
  season: string | number | null
  isOwner: boolean
  /** Switch the league page to a tab (League chat, from the health meter). */
  onOpenTab?: (tab: string) => void
}) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  const host = resolveSourceLink({ platform, sourceLeagueId, leagueName, season: season ?? undefined })
  return (
    <div className="af-lsh-extras" data-testid="hub-imported-commissioner">
      <div className="af-core af-lsh-core-host af-league-admin min-w-0">
        <ImportedLeagueSwitchCard leagueId={leagueId} offseasonCard={<NativeReadinessCard leagueId={leagueId} />} />
      </div>
      {host ? (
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
      ) : null}
      {/*
        The same meter as an AllFantasy league (2026-12-02), scored from what we synced. It replaced the Sleeper-only
        pulse, which drew nothing for ESPN, Yahoo, Fantrax, MFL or Fleaflicker and fetched Sleeper live on every view.
      */}
      <LeagueHealthCard leagueId={leagueId} imported onOpenTab={onOpenTab} />
      {isOwner ? (
        <section className="af-lsh-card" aria-label={t('Commissioner OS')}>
          <div className="af-lsh-list" data-variant="nav">
            <CommissionerOsLink href="/commissioner-os" leagueId={leagueId} className="af-lsh-row af-lsh-nav">
              <span className="af-lsh-row-copy">
                <span>{t('Commissioner OS')}</span>
                <span>{t('Every league you run, in one place.')}</span>
              </span>
            </CommissionerOsLink>
          </div>
        </section>
      ) : null}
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
 * League health on the native Commissioner Hub, for EVERY format (2026-12-02): the ring, four bars, this week's
 * jobs and the managers to check on, each with somewhere to go (hub/LeagueHealthCard). It drew only for a native
 * redraft league before, so Guillotine, dynasty, best ball and keeper commissioners had no meter. The Decide tab
 * keeps its own redraft panel (RedraftCommishHealth); both read the same score.
 */
export function NativeLeagueHealth({
  league,
  leagueId,
  onOpenTab,
  onOpenSettings,
}: {
  league: Pick<UserLeague, 'currentWeek' | 'tradeDeadlineWeek'>
  leagueId: string
  onOpenTab: (tab: string) => void
  /** Open a settings editor by panel id: "Set their lineup" opens `commissioner-tools:edit-lineups`. */
  onOpenSettings?: (panel: string) => void
}) {
  return (
    <LeagueHealthCard
      leagueId={leagueId}
      currentWeek={league.currentWeek ?? null}
      tradeDeadlineWeek={league.tradeDeadlineWeek ?? null}
      onOpenTab={onOpenTab}
      onOpenSettings={onOpenSettings}
    />
  )
}
