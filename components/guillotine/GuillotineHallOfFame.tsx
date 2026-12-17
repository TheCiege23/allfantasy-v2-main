'use client'

/**
 * The Chopped Hall of Fame on the Chop page (lib/guillotine/hallOfFame.ts): the league's records across every
 * season. A closed row like the page's other reference rows, and it asks for its data only when opened —
 * `GET /api/leagues/[leagueId]/guillotine/summary?view=hall_of_fame` — so the page's own load does not pay for it.
 */
import { useCallback, useState } from 'react'
import { Trophy } from 'lucide-react'
import type { HallOfFame } from '@/lib/guillotine/hallOfFame'
import { guillyHead } from '@/lib/guillotine/guillyArt'

const pts = (n: number) => n.toFixed(1)

type HofRecordRow = { label: string; holder: string; detail: string; testId: string }

/** Pure: the record rows the page draws, in reading order. Absent records are left out, not shown empty. */
export function hallOfFameRecords(h: HallOfFame): HofRecordRow[] {
  const rows: HofRecordRow[] = []
  if (h.longestSurvivor) {
    const s = h.longestSurvivor
    rows.push({ label: 'Longest survivor', holder: s.name, detail: `${s.weeks} week${s.weeks === 1 ? '' : 's'} alive in ${s.season}${s.champion ? ' · won it' : ''}`, testId: 'hof-longest' })
  }
  if (h.closestEscape) {
    const e = h.closestEscape
    rows.push({
      label: 'Closest escape',
      holder: e.name,
      detail: `${e.margin === 0 ? 'Survived on the tiebreaker' : `By ${pts(e.margin)} pts`} · ${pts(e.score)} vs ${pts(e.choppedScore)}, week ${e.week} ${e.season}`,
      testId: 'hof-closest',
    })
  }
  if (h.biggestCollapse) {
    const c = h.biggestCollapse
    rows.push({ label: 'Biggest chop-night collapse', holder: c.name, detail: `${pts(c.priorScore)} in week ${c.priorWeek}, then ${pts(c.choppedScore)} and chopped in week ${c.week} ${c.season}`, testId: 'hof-collapse' })
  }
  if (h.dangerZoneEscapes) {
    const d = h.dangerZoneEscapes
    rows.push({ label: 'Escape artist', holder: d.name, detail: `${d.escapes} chop${d.escapes === 1 ? '' : 's'} survived in the danger zone`, testId: 'hof-danger' })
  }
  if (h.pickemLeader) {
    const p = h.pickemLeader
    rows.push({ label: '“Who’s next?” all-time leader', holder: p.name, detail: `${p.correct} of ${p.settled} chops called`, testId: 'hof-pickem' })
  }
  return rows
}

type Load = { state: 'idle' | 'loading' | 'error' } | { state: 'ready'; data: HallOfFame }

export function GuillotineHallOfFame({ leagueId, sport }: { leagueId: string; sport?: string | null }) {
  const [load, setLoad] = useState<Load>({ state: 'idle' })

  const fetchIt = useCallback(async () => {
    setLoad({ state: 'loading' })
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/guillotine/summary?view=hall_of_fame`, { cache: 'no-store' })
      const body = res.ok ? ((await res.json()) as { hallOfFame?: HallOfFame }) : null
      setLoad(body?.hallOfFame ? { state: 'ready', data: body.hallOfFame } : { state: 'error' })
    } catch {
      setLoad({ state: 'error' })
    }
  }, [leagueId])

  return (
    <details
      id="guillotine-hall-of-fame"
      data-testid="guillotine-hall-of-fame"
      className="gl-fold gl-card rounded-2xl border p-4 sm:p-6"
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open && load.state === 'idle') void fetchIt()
      }}
    >
      <summary className="gl-fold-summary">
        <h2 className="gl-text flex items-center gap-2 text-lg font-semibold">
          <Trophy className="gl-accent-text h-5 w-5" />
          Hall of Fame
        </h2>
      </summary>
      <div className="mt-4">
        {load.state === 'loading' || load.state === 'idle' ? <p className="gl-text2 text-sm">Loading the records…</p> : null}
        {load.state === 'error' ? (
          <p className="gl-text2 text-sm">
            The Hall of Fame did not load.{' '}
            <button type="button" className="gl-accent-text min-h-[44px] px-2 text-sm font-semibold hover:underline" onClick={() => void fetchIt()}>
              Try again
            </button>
          </p>
        ) : null}
        {load.state === 'ready' ? <HallOfFameBody data={load.data} sport={sport} /> : null}
      </div>
    </details>
  )
}

export function HallOfFameBody({ data, sport }: { data: HallOfFame; sport?: string | null }) {
  if (data.isEmpty) {
    return (
      <p className="gl-text2 text-sm" data-testid="hof-empty">
        No records yet. They start with the first chop and carry across every season this league plays.
      </p>
    )
  }
  const records = hallOfFameRecords(data)
  return (
    <div className="space-y-5">
      <section aria-labelledby="hof-champions">
        <h3 id="hof-champions" className="gl-muted text-xs font-semibold uppercase tracking-wide">
          Champions
        </h3>
        {data.champions.length ? (
          <ul className="mt-2 space-y-1.5" data-testid="hof-champions-list">
            {data.champions.map((c) => (
              <li key={c.season} className="gl-well flex items-center gap-3 rounded-xl border px-3 py-2 text-[15px]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={guillyHead(sport, 'crown')} alt="" aria-hidden="true" className="h-11 w-11 shrink-0" />
                <span className="gl-text min-w-0 flex-1 break-words font-semibold">{c.name}</span>
                <span className="gl-text2">{c.season}</span>
                {c.pointsFor != null ? <span className="gl-text2 tabular-nums">{pts(c.pointsFor)} pts</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="gl-text2 mt-2 text-sm">No season has crowned a champion yet — the records below are this season&rsquo;s so far.</p>
        )}
        {data.dynasties.length ? (
          <p className="gl-text2 mt-2 text-sm" data-testid="hof-dynasties">
            {data.dynasties.map((d) => `${d.name}: ${d.titles} titles`).join(' · ')}
          </p>
        ) : null}
      </section>

      {records.length ? (
        <section aria-labelledby="hof-records">
          <h3 id="hof-records" className="gl-muted text-xs font-semibold uppercase tracking-wide">
            Records
          </h3>
          <dl className="mt-2 grid gap-2 sm:grid-cols-2">
            {records.map((r) => (
              <div key={r.testId} className="gl-well rounded-lg border px-3 py-2" data-testid={r.testId}>
                <dt className="gl-muted text-xs">{r.label}</dt>
                <dd className="gl-text text-sm font-semibold">{r.holder}</dd>
                <dd className="gl-text2 text-xs">{r.detail}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {data.comebacks.length ? (
        <section aria-labelledby="hof-comebacks">
          <h3 id="hof-comebacks" className="gl-muted text-xs font-semibold uppercase tracking-wide">
            Back from the dead
          </h3>
          <ul className="mt-2 space-y-1" data-testid="hof-comebacks-list">
            {data.comebacks.map((c) => (
              <li key={`${c.ownerKey}-${c.season}-${c.week}`} className="gl-text text-sm">
                {c.name} <span className="gl-text2">· returned week {c.week}{c.season != null ? `, ${c.season}` : ''}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className="gl-muted text-xs">
        {data.seasonsTracked} season{data.seasonsTracked === 1 ? '' : 's'} on record · {data.finishedSeasons} finished
      </p>
    </div>
  )
}
