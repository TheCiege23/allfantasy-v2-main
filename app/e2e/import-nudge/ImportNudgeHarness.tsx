'use client'

import { useEffect, useState } from 'react'

import { ImportOtherLeaguesCard } from '@/components/import-nudge/ImportOtherLeaguesCard'
import { writeCachedEligibility, type ImportNudgePlacement } from '@/lib/import-nudge/importNudge'

const LEAGUE_ID = 'e2e-import-nudge-league'

/** Seeds what /api/import-nudge would answer and how many times it was dismissed, then mounts the card. */
export function ImportNudgeHarness({ placement }: { placement: ImportNudgePlacement }) {
  const [ready, setReady] = useState(false)
  const leagueId = placement === 'hub_empty' ? null : LEAGUE_ID
  useEffect(() => {
    writeCachedEligibility(leagueId ?? 'hub', true)
    window.localStorage.setItem('af-import-nudge', JSON.stringify({ dismissals: placement === 'value_moment' ? 1 : 0 }))
    setReady(true)
  }, [placement, leagueId])

  return (
    <>
      <section className="af-card" style={{ padding: '12px 14px' }}>
        <span className="af-label">{placement === 'hub_empty' ? 'Your leagues' : placement === 'value_moment' ? 'The verdict' : 'Coming up for you'}</span>
        <p style={{ margin: '6px 0 0', color: 'var(--muted)', fontSize: 13 }}>
          {placement === 'hub_empty' ? 'No leagues are connected to this account yet.' : 'Sample content above the card, for spacing.'}
        </p>
      </section>
      {ready ? <ImportOtherLeaguesCard placement={placement} leagueId={leagueId} /> : null}
    </>
  )
}
