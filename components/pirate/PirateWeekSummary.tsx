'use client'

import { useEffect, useState } from 'react'

type PirateWeek = {
  champions?: { season: number; championName: string | null }[]
  previousChampion?: { season: number; championName: string | null } | null
  action?: { label: string; week: number; deadline: string | null } | null
}

export function PirateWeekSummary({ leagueId, onSelectTab }: { leagueId: string; onSelectTab: (tab: string) => void }) {
  const [data, setData] = useState<PirateWeek | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void fetch(`/api/leagues/${encodeURIComponent(leagueId)}/pirate?view=week`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((result) => { if (!controller.signal.aborted) setData(result) })
      .catch(() => {})
    return () => controller.abort()
  }, [leagueId])

  const champion = data?.previousChampion
  const action = data?.action
  return <div className="grid gap-3">
    {champion?.championName && (
      <section className="nl-card" aria-label="Previous Pirate champion" data-testid="previous-pirate-champion">
        <p className="nl-card-label">{champion.season} Pirate champion</p>
        <h2 className="break-words">{champion.championName}</h2>
        {data?.champions && data.champions.length > 1 && <div className="my-3">
          <p className="nl-card-label">Pirate Kings</p>
          <ol className="flex gap-4 overflow-x-auto pb-2">{data.champions.map(c =>
            <li key={c.season} className="shrink-0 text-sm"><strong>{c.season}</strong> {c.championName}</li>)}</ol>
        </div>}
        <button type="button" className="nl-text-link" onClick={() => onSelectTab('legacy')}>League history</button>
      </section>
    )}
    <section className="nl-card" aria-label="This week in Pirate League">
      {action && <p className="nl-card-label">Week {action.week}</p>}
      <button type="button" className="nl-button nl-primary" onClick={() => onSelectTab('pirate')}>
        {action?.label ?? 'Open Pirate Deck'}
      </button>
      {action?.deadline && <p className="mt-2">
        Due <time dateTime={action.deadline}>{new Date(action.deadline).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
      </p>}
    </section>
  </div>
}
