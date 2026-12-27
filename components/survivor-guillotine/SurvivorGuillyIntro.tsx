'use client'

import { useEffect, useState } from 'react'
import { LeagueConceptIntroGate } from '@/components/league/LeagueConceptIntroGate'

/**
 * The Survivor Guilly film, once, for the person who just made the league. Every other new league opens on its league
 * page, which plays its film there. This one opens on its season page or its setup page, so both ask for it here:
 * `?playIntro=1` is on the address a new league opens at (lib/league-creation/canonical/executeCanonicalLeagueCreation.ts),
 * and `justCreated` is for a league made on the setup page itself.
 */
export function SurvivorGuillyIntro({ leagueId, justCreated = false }: { leagueId: string; justCreated?: boolean }) {
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    setAsked(new URLSearchParams(window.location.search).get('playIntro') === '1')
  }, [])

  return (
    <LeagueConceptIntroGate
      leagueId={leagueId}
      shouldPlayIntro={asked || justCreated}
      leagueVariant="survivor_guillotine"
      footnote="This intro plays once."
    />
  )
}
