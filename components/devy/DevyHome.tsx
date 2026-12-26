'use client'

/**
 * Devy Dynasty league Overview home. PROMPT 2/6 + 3/6.
 * Fetches summary from /api/leagues/[leagueId]/devy/summary; promotion panel and commissioner tools.
 */

import { useEffect, useRef, useState } from 'react'
import { DevyPromotionPanel } from './DevyPromotionPanel'
import { DevyCommissionerTools } from './DevyCommissionerTools'
import { DevyDraftCenter } from './DevyDraftCenter'
import { SpecialtyShell } from '@/components/league/specialty/SpecialtyShell'
import { DevySpecialtyHome, type DevyHomeBlock } from '@/components/league/specialty/devy/DevySpecialtyHome'
import { DevyPromotionMoment } from '@/components/league/specialty/devy/DevyPromotionMoment'
import type { DevyStashItem } from '@/lib/devy/devyHomeView'
import { devyProLeague } from '@/lib/devy/types'

interface DevySummary {
  leagueId: string
  sport: string
  sportAdapterId: string | null
  config: {
    devySlotCount: number
    taxiSize: number
    rookieDraftRounds: number
    devyDraftRounds: number
    startupVetRounds?: number | null
    bestBallEnabled: boolean
    startupDraftType: string
    rookieDraftType: string
    devyDraftType: string
  }
  draftPhase: string | null
  draftPhaseInfo: { phase: string; status: string; description: string } | null
  sessionId: string | null
  promotionEligibleCount?: number
  /** Specialty home blocks (absent on older responses). */
  league?: DevyHomeBlock['league']
  my?: DevyHomeBlock['my']
  feed?: DevyHomeBlock['feed']
}

interface DevyHomeProps {
  leagueId: string
  isCommissioner?: boolean
  rosterId?: string
}

export function DevyHome({ leagueId, isCommissioner, rosterId }: DevyHomeProps) {
  const [summary, setSummary] = useState<DevySummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [promoting, setPromoting] = useState<DevyStashItem | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const linkOpened = useRef(false)

  useEffect(() => {
    let active = true
    async function fetchSummary() {
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/devy/summary`, { cache: 'no-store' })
        if (!active) return
        if (!res.ok) {
          setError(res.status === 404 ? 'Not a devy league' : 'Failed to load')
          setLoading(false)
          return
        }
        const data = await res.json()
        setSummary(data)
      } catch {
        if (active) {
          setError('Failed to load')
        }
      } finally {
        if (active) setLoading(false)
      }
    }
    fetchSummary()
    return () => { active = false }
  }, [leagueId, reloadKey])

  // The "ready to promote" notice links here with ?promote=<rights id>: his Promote button opens, once. A player who is
  // no longer waiting (promoted since, or traded) leaves the reader on the devy home.
  useEffect(() => {
    if (!summary || linkOpened.current) return
    linkOpened.current = true
    const rightsId = new URLSearchParams(window.location.search).get('promote')
    const item = rightsId ? summary.my?.stash.find((s) => s.rightsId === rightsId && s.promotionEligible) : undefined
    if (item) setPromoting(item)
  }, [summary])

  if (loading) {
    return (
      <div className="flex min-h-[200px] items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--chip)] p-6">
        <span className="text-sm text-[var(--text2)]">Loading devy league…</span>
      </div>
    )
  }

  if (error || !summary) {
    return (
      <div className="rounded-xl border border-[var(--bad)] bg-[var(--bad-soft)] p-4 text-sm text-[var(--bad)]">
        {error ?? 'Summary not available'}
      </div>
    )
  }

  const { config, draftPhaseInfo, sport } = summary
  const adapterLabel = summary.sportAdapterId === 'nfl_devy' ? 'NCAA Football' : summary.sportAdapterId === 'nba_devy' ? 'NCAA Basketball' : 'Devy'

  const home: DevyHomeBlock = { league: summary.league ?? null, my: summary.my ?? null, feed: summary.feed ?? [] }
  const devySlots = { used: home.my?.stash.length ?? 0, total: config.devySlotCount }
  const proRoster = { used: home.my?.proRosterCount ?? 0, total: home.league?.rosterSize ?? null }

  if (promoting) {
    return (
      <SpecialtyShell format="devy" testId="devy-specialty">
        <DevyPromotionMoment
          leagueId={leagueId}
          item={promoting}
          devySlots={devySlots}
          proRoster={proRoster}
          onBack={() => setPromoting(null)}
          onPromoted={() => setReloadKey((k) => k + 1)}
        />
      </SpecialtyShell>
    )
  }

  return (
    <SpecialtyShell format="devy" testId="devy-specialty">
    {/*
      Follows the app's mode (2026-11-23): the shell carries Devy light tokens (specialty.module.css) and the panels
      under the hero read /core's tokens, so this no longer needs the always-dark af-draft-dark opt-out.
    */}
    <div className="space-y-4" data-devy-home-body>
      <DevySpecialtyHome
        leagueId={leagueId}
        sport={sport}
        config={config}
        home={home}
        onOpenPromotion={setPromoting}
        draftHref={`/league/${leagueId}?tab=Draft`}
      />
      <p className="text-xs text-[var(--muted)]">
        {adapterLabel} devy pool · {config.devyDraftRounds} devy rounds · {config.rookieDraftRounds} rookie rounds
        {config.bestBallEnabled ? ' · Best ball on: your highest-scoring legal lineup counts each week.' : ''}
      </p>

      <DevyDraftCenter
        leagueId={leagueId}
        sport={devyProLeague(sport)}
        startupRounds={summary.config.startupVetRounds ?? undefined}
        rookieRounds={summary.config.rookieDraftRounds}
        devyRounds={summary.config.devyDraftRounds}
        startupType={summary.config.startupDraftType}
        rookieType={summary.config.rookieDraftType}
        devyType={summary.config.devyDraftType}
        devySlotsUsed={devySlots.used}
        devySlotCount={summary.config.devySlotCount}
        bestBallEnabled={summary.config.bestBallEnabled}
        current={draftPhaseInfo ? { phase: draftPhaseInfo.phase, status: draftPhaseInfo.status } : null}
      />

      {/*
        DevyLeagueHomeCards used to sit here: six cards (draft countdowns, promotion window, class strength, best
        stashes, graduates) with no data source — five always read "Date TBD" / "No data" / "—", and the promotion
        window always "Closed", contradicting the hero above (Devy audit item 2, 2026-11-07). Removed, not hidden.
      */}
      {/* Only when someone can be promoted: otherwise it only said "none right now" (the hero covers declared players). */}
      {(summary.promotionEligibleCount ?? 0) > 0 ? (
        <DevyPromotionPanel leagueId={leagueId} rosterId={rosterId} isCommissioner={isCommissioner} />
      ) : null}

      {isCommissioner && <DevyCommissionerTools leagueId={leagueId} />}

    </div>
    </SpecialtyShell>
  )
}
