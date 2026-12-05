'use client'

/**
 * DB-free harness for the renewal wording of a season-total best ball league (best ball audit, finding 8):
 * the renewal popup's draft-order step and the hub's rollover card. Sample data only; nothing here reads
 * a database.
 *
 *   /e2e/season-total-renew-wording?view=modal   the renewal popup (its GET is answered by the capture script)
 *   /e2e/season-total-renew-wording?view=hub     the rollover card (answered here, from the pure plan builder)
 *   &points=0                                     a head-to-head league, for comparison
 */
import { useSearchParams } from 'next/navigation'
import { Suspense, useState } from 'react'
import { RenewLeagueModal } from '@/components/league-settings/RenewLeagueModal'
import { RolloverWizard } from '@/components/core-app/commissioner/RolloverWizard'
import { buildRolloverAnnouncement, buildRolloverPlan, type RolloverInput } from '@/lib/season-rollover/rolloverWizard'
// The card's styles ship with the core-app shell and the Commissioner Hub, which this harness does not mount.
import '@/components/core-app/af-core.css'
import '@/components/core-app/af-commish-hub.css'
import '@/components/core-app/af-core-redraft-standings.css'

const LEAGUE_ID = 'e2e-season-total'

function rolloverView(byPoints: boolean) {
  const input: RolloverInput = {
    season: 2026,
    nextSeason: 2027,
    seasonOver: true,
    renewed: false,
    champion: 'Late Scratch',
    payouts: { configured: true, final: true, places: [{ place: 1, cents: 60_000, team: 'Late Scratch' }, { place: 2, cents: 30_000, team: 'Bench Mob' }] },
    managers: { active: 12, orphanTeams: [] },
    dues: { enabled: true, amountDollars: 75, unpaidTeams: 0 },
    draftOrder: 'standings',
    draftOrderByPoints: byPoints,
    pendingTrades: 0,
    pendingClaims: 0,
  }
  const announcement = (language: 'en' | 'es') =>
    buildRolloverAnnouncement({
      leagueName: 'Season Total',
      season: 2026,
      nextSeason: 2027,
      champion: input.champion,
      places: input.payouts.places,
      duesDollars: 75,
      draftOrder: 'standings',
      draftOrderByPoints: byPoints,
      language,
    })
  return {
    applies: true,
    kind: 'redraft',
    leagueName: 'Season Total',
    season: 2026,
    nextSeason: 2027,
    show: true,
    input,
    plan: buildRolloverPlan(input),
    extras: { announcement: { en: announcement('en'), es: announcement('es') }, payoutCarry: null },
  }
}

/** Answers the rollover card's own GET with sample data, before the card mounts. */
function useSampleRollover(byPoints: boolean) {
  useState(() => {
    if (typeof window === 'undefined') return null
    const real = window.fetch.bind(window)
    const body = JSON.stringify(rolloverView(byPoints))
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes(`/api/leagues/${LEAGUE_ID}/rollover`) && (!init?.method || init.method === 'GET')) {
        return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return real(input, init)
    }
    return null
  })
}

function Hub({ byPoints }: { byPoints: boolean }) {
  useSampleRollover(byPoints)
  return (
    <main className="af-core min-h-screen p-4 sm:p-6">
      <div className="af-ch afh mx-auto max-w-2xl" data-format="all">
        <RolloverWizard leagueId={LEAGUE_ID} />
      </div>
    </main>
  )
}

function Harness() {
  const params = useSearchParams()
  const byPoints = params.get('points') !== '0'
  if (params.get('view') === 'hub') return <Hub byPoints={byPoints} />
  return <RenewLeagueModal leagueId={LEAGUE_ID} isOpen onClose={() => {}} />
}

export default function SeasonTotalRenewWordingPage() {
  return (
    <Suspense fallback={null}>
      <Harness />
    </Suspense>
  )
}
