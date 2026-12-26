'use client'

import { useEffect, useState } from 'react'

import { LandingViewBeacon } from '@/components/landing/LandingViewBeacon'
import { ACQUISITION } from '@/lib/analytics/eventNames'
import { sharedFromHere } from '@/lib/league-report/sharedLink'

/** The page's address holds a league id, so both beacons say this instead. */
const PATH = '/league-health/shared'

/** Counts a shared report opened, unless this is the browser that shared it. */
export function SharedReportBeacon({ leagueId, signedIn }: { leagueId: string; signedIn: boolean }) {
  const [leaguemate, setLeaguemate] = useState(false)
  useEffect(() => setLeaguemate(!sharedFromHere(leagueId)), [leagueId])
  if (!leaguemate) return null
  return (
    <>
      <LandingViewBeacon landingPath={PATH} event={ACQUISITION.SHARED_REPORT_OPENED} />
      {signedIn ? null : <LandingViewBeacon landingPath={PATH} />}
    </>
  )
}
