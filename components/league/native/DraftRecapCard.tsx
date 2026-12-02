'use client'

import { useEffect, useState } from 'react'

type RecapPayload = { draftRecap: { title: string; summary: string } | null }

/**
 * The finished draft's recap at the top of the Draft tab, the first place a manager looks for it
 * (owner, 2026-12-01: "I have yet to see any draft recap"). The same recap the League page's story
 * section shows and the league chat received; nothing renders until one exists.
 */
export function DraftRecapCard({ leagueId }: { leagueId: string }) {
  const [recap, setRecap] = useState<RecapPayload['draftRecap']>(null)
  useEffect(() => {
    let alive = true
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/stories`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<RecapPayload>) : null))
      .then((d) => { if (alive) setRecap(d?.draftRecap ?? null) })
      .catch(() => { if (alive) setRecap(null) })
    return () => { alive = false }
  }, [leagueId])
  if (!recap) return null
  return (
    <div className="nls" style={{ marginBottom: 12 }}>
      <article className="nls-card" data-tone="accent" data-testid="draft-tab-recap">
        <div className="nls-label">Draft recap</div>
        <h3 className="nls-lp-story-title">{recap.title}</h3>
        <p>{recap.summary}</p>
      </article>
    </div>
  )
}
