'use client'

import '@/components/core-app/af-core.css'
import '@/components/league/league-admin.css'

import { ExternalLink } from 'lucide-react'
import { CommissionerPulse } from '@/components/decide/CommissionerPulse'
import { CommissionerOsLink } from '@/components/core-app/hubs/CommissionerOsLink'
import { NativeReadinessCard } from '@/components/league-home/NativeReadinessCard'
import { ImportedLeagueSwitchCard } from '@/components/league-home/SwitchingLeagueCard'
import { NativeUndoCard } from '@/components/league-home/NativeUndoCard'
import { RedraftCommishHealth } from '@/components/decide/RedraftCommishHealth'
import { rdDeckAttrs, useRedraftDeck } from '@/components/decide/redraftDeck'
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
 * - league health (CommissionerPulse: managers gone quiet, empty starters, orphan rosters);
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
}: {
  leagueId: string
  leagueName: string | null
  platform: string
  sourceLeagueId: string | null
  season: string | number | null
  isOwner: boolean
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
      {/* The pulse carries its own heading ("Commissioner pulse"), so the card adds none. */}
      <section className="af-lsh-card" aria-label={t('League health')} id="af-lsh-health">
        <div className="af-lsh-card-body" style={{ paddingTop: 18 }}>
          <div className="af-core af-lsh-core-host af-league-admin bdx af-admin-pulse min-w-0">
            <CommissionerPulse leagueId={leagueId} />
          </div>
        </div>
      </section>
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
 * Redraft league health (from the approved Commish mock): score ring, bars, the weekly checklist and quiet managers.
 * Like the undo card it was drawn only on the old imported-league Commissioner screen, for native redraft leagues,
 * which never reached it; since 2026-12-02 it sits just before "Needs you" on the native Commissioner Hub. Other
 * formats get nothing here (the Sleeper-fed pulse shows nothing for a league AllFantasy runs).
 */
export function NativeLeagueHealth({
  league,
  leagueId,
  onOpenTab,
}: {
  league: UserLeague
  leagueId: string
  onOpenTab: (tab: string) => void
}) {
  const rd = useRedraftDeck(league)
  if (!rd) return null
  return (
    <div className="af-core af-lsh-core-host af-league-admin min-w-0" data-testid="hub-league-health" {...rdDeckAttrs(rd)}>
      <RedraftCommishHealth
        leagueId={leagueId}
        currentWeek={league.currentWeek ?? null}
        tradeDeadlineWeek={league.tradeDeadlineWeek ?? null}
        onOpenTab={onOpenTab}
      />
    </div>
  )
}
