'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import type { CommissionerSnapshotData } from '@/lib/core-app/commissioner/snapshotData'
import type { CommissionerHealthPoint } from '@/lib/core-app/commissioner/healthHistory'
import { readHealthSummary } from '@/components/league-settings/hub/hubHealthFetch'
import type { readActivityCalendar } from '@/lib/core-app/commissioner/activityCalendarReads'
import type { readCommissionerRotoGrid } from '@/lib/core-app/commissioner/rotoGrid'
import { CommissionerChartExport } from './CommissionerChartExport'
import { CommissionerValueComparison } from './CommissionerValueComparison'

type Activity = NonNullable<Awaited<ReturnType<typeof readActivityCalendar>>>
type RotoGrid = NonNullable<Awaited<ReturnType<typeof readCommissionerRotoGrid>>>
const DAY = 86_400_000

function weekStarts(today: string) {
  const at = new Date(today + 'T00:00:00Z')
  const monday = at.getTime() - ((at.getUTCDay() + 6) % 7) * DAY
  return Array.from({ length: 8 }, (_, index) => new Date(monday - (7 - index) * 7 * DAY).toISOString().slice(0, 10))
}

function Heatmap({ data, today }: { data: Activity; today: string }) {
  const [selected, setSelected] = useState<{ manager: string; week: string; days: string[] } | null>(null)
  const weeks = weekStarts(today)
  const cells = data.rows.map((row) => {
    const days = weeks.map((start) => {
      const end = new Date(Date.parse(start) + 7 * DAY).toISOString().slice(0, 10)
      return row.activeDays.filter((day) => start <= day && day < end).sort()
    })
    return { row, days }
  })
  const unknown = (row: Activity['rows'][number]) => row.state === 'stale' || row.state === 'unverified'

  return <>
    <div className="af-ch-visual-content">
      <h3>Manager activity</h3>
      <p>Last 8 weeks · {data.source}{data.through ? ' · Data through ' + data.through.slice(0, 10) : ''}</p>
      <div className="af-ch-heatmap" tabIndex={0} role="region" aria-label="Manager activity by week">
        <table>
          <thead><tr><th scope="col">Manager</th>{weeks.map((week) => <th key={week} scope="col">{week.slice(5)}</th>)}</tr></thead>
          <tbody>{cells.map(({ row, days }) => (
            <tr key={row.id}><th scope="row">
              <span>{row.name}</span>
              {row.state === 'stale' ? <small>Stale</small> : row.state === 'unverified' ? <small>Unverified</small> : row.outstanding ? <small>Follow up</small> : null}
            </th>{days.map((dates, index) => (
              <td key={weeks[index]}>
                <button type="button" className="af-ch-heat-cell" data-level={unknown(row) ? 'unknown' : Math.min(dates.length, 4)}
                  aria-label={row.name + ', week of ' + weeks[index] + ', ' + (unknown(row) ? 'activity unverified' : dates.length + (dates.length === 1 ? ' active day' : ' active days'))}
                  onClick={() => setSelected({ manager: row.name, week: weeks[index], days: dates })}>
                  {unknown(row) ? '—' : dates.length}
                </button>
              </td>
            ))}</tr>
          ))}</tbody>
        </table>
      </div>
      {selected && <p role="status"><strong>{selected.manager}</strong> · Week of {selected.week} · {selected.days.length ? selected.days.join(', ') : 'No recorded activity'}</p>}
      <p>0 means no recorded action. A dash means the data is unverified or stale.</p>
    </div>
    <CommissionerChartExport title="Manager activity" filename="commissioner-manager-activity" layout="activity"
      rows={[[data.source, data.through ?? 'Date unavailable'], ['Manager', 'Week starts (UTC)', 'Status', 'Active days'],
        ...cells.flatMap(({ row, days }) => days.map((dates, i) => [row.name, weeks[i], row.state, dates.join(' ')]))]} />
  </>
}

function RotoRanks({ leagueId }: { leagueId: string }) {
  const [data, setData] = useState<RotoGrid | null | undefined>(undefined)
  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/commissioner-operations?panel=rotoGrid', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error()
        const rows: RotoGrid | null = await response.json()
        if (!controller.signal.aborted) setData(rows)
      }).catch(() => { if (!controller.signal.aborted) setData(null) })
    return () => controller.abort()
  }, [leagueId])
  if (!data) return <p role={data === undefined ? 'status' : undefined}>{data === undefined ? 'Loading rotisserie standings…' : 'Verified rotisserie standings are unavailable for this league.'}</p>
  if (data.source === 'provider') return <>
    <div className="af-ch-visual-content">
      <p>{data.season} season · {data.provider.toUpperCase()} standings · {data.categories.length ? 'Season category totals' : 'Overall rank'}</p>
      <div className="af-ch-heatmap" role="region" aria-label="Imported rotisserie standings" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Team</th><th scope="col">Rank</th>{data.categories.map(({ id, label }) => <th key={id} scope="col">{label}</th>)}</tr></thead>
          <tbody>{data.rows.map((row) => <tr key={row.id}>
            <th scope="row">{row.name}</th><td>{row.rank}</td>{row.scores.map((score, index) => <td key={data.categories[index].id}>{score ?? '—'}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </div>
    <CommissionerChartExport title="Imported rotisserie standings" filename="commissioner-roto-standings" layout="rotisserie"
      rows={[[data.season, data.provider, 'Official standings'], ['Team', 'Rank', ...data.categories.map(({ label }) => label)],
        ...data.rows.map(({ name, rank, scores }) => [name, rank, ...scores.map((score) => score ?? '')])]} />
  </>
  return <>
    <div className="af-ch-visual-content">
      <p>{data.season} season · {data.periods} finalized periods through period {data.through} · Roto points</p>
      <div className="af-ch-heatmap" role="region" aria-label="Rotisserie category rank points" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Team</th><th scope="col">Total</th>{data.categories.map(({ id: key, label }) => <th key={key} scope="col">{label}</th>)}</tr></thead>
          <tbody>{data.rows.map((row) => <tr key={row.id}>
            <th scope="row">{row.name}</th><td>{row.total}</td>{row.scores.map((score, index) => <td key={data.categories[index].id}>{score}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </div>
    <CommissionerChartExport title="Rotisserie category ranks" filename="commissioner-roto-ranks" layout="rotisserie"
      rows={[[data.season, 'Finalized through period', data.through], ['Team', 'Total', ...data.categories.map(({ label }) => label)],
        ...data.rows.map(({ name, total, scores }) => [name, total, ...scores])]} />
  </>
}

export function CommissionerSnapshot({ leagueId, latestDay, decision, roto, native, leagueTab = false }:
  CommissionerSnapshotData & { leagueId: string; leagueTab?: boolean }) {
  const [history, setHistory] = useState<CommissionerHealthPoint[]>([])
  const [activity, setActivity] = useState<Activity | null>(null)
  const [status, setStatus] = useState<'loading' | 'unavailable' | 'paid' | 'ready'>('loading')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let live = true
    void readHealthSummary(leagueId).then((summary) => {
      if (live) setHistory(summary?.measuredHistory ?? [])
    })
    return () => { live = false }
  }, [leagueId])

  useEffect(() => {
    const controller = new AbortController()
    setStatus('loading')
    setActivity(null)
    void fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/commissioner-operations?panel=activity', {
      cache: 'no-store', signal: controller.signal,
    }).then(async (response) => {
      if (response.status === 402) return setStatus('paid')
      if (!response.ok) throw new Error('Activity unavailable')
      const data: Activity = await response.json()
      if (!controller.signal.aborted) { setActivity(data); setStatus('ready') }
    }).catch(() => { if (!controller.signal.aborted) setStatus('unavailable') })
    return () => controller.abort()
  }, [leagueId, retry])

  return <section className="af-ch-visuals" aria-label="League at a glance" data-testid="commissioner-visuals">
    <article className="af-ch-visual">
      <div className="af-ch-visual-content">
        <h3>League health trend</h3>
        {history.length > 1 ? <>
          <div className="af-ch-health-history" aria-label="Measured league health history">
            {history.map((point) => <span key={point.day} title={point.day + ': ' + point.score + ' out of 100'}>
              <i style={{ height: point.score + '%' }} />
            </span>)}
          </div>
          <p>{history[0].day} – {history.at(-1)?.day} · Recorded scores</p>
          <details><summary>View scores</summary><ul>{history.map((point) => <li key={point.day}>{point.day} · {point.score}/100</li>)}</ul></details>
        </> : <p>Health history appears after scores are recorded on different days.</p>}
      </div>
      {history.length > 0 && <CommissionerChartExport title="League health trend" filename="commissioner-league-health" layout="history"
        rows={[[ 'Recorded day (UTC)', 'Health score out of 100' ], ...history.map(({ day, score }) => [day, score])]} />}
      <Link href={leagueTab ? '#af-lsh-health' : '#ch-health'}>Health details</Link>
    </article>
    <article className="af-ch-visual">
      {activity?.rows.length ? <Heatmap data={activity} today={latestDay} /> : <>
        <h3>Manager activity</h3>
        {status === 'loading' ? <p role="status">Loading activity…</p>
          : status === 'paid' ? <p>Included with AF Commissioner and AF Supreme.</p>
          : status === 'ready' ? <p>Activity appears once eligible managers have synced records.</p>
          : <p role="status">Could not load activity. <button type="button" className="af-btn af-btn--ghost" onClick={() => setRetry(retry + 1)}>Retry</button></p>}
      </>}
      {status === 'paid' ? <Link href="/pricing">View plans</Link> : <Link href="#ch-activity-calendar">Full activity calendar</Link>}
    </article>
    <article className="af-ch-visual">
      <h3>{decision ? 'Trade to review' : roto ? 'Rotisserie' : 'Competitive balance'}</h3>
      {decision ? <><strong>{decision.title}</strong><p>{decision.detail}</p>
        {decision.comparison && <>
          <div className="af-ch-visual-content">
            <h4>Trade value by side</h4>
            <CommissionerValueComparison label="Estimated value each team received" values={decision.comparison.amounts} />
            <p>Flag recorded {decision.comparison.measuredAt.slice(0, 10)}</p>
          </div>
          <CommissionerChartExport title="Trade value by side" filename="commissioner-trade-value" layout="comparison"
            rows={[[ 'Flag recorded', decision.comparison.measuredAt.slice(0, 10) ], ['Side', 'Estimated value'],
              ...decision.comparison.amounts.map(({ label, value }) => [label, value])]} />
        </>}
        {decision.action && <Link href={decision.action.href}>{decision.action.label}</Link>}</>
        : roto ? <RotoRanks key={leagueId} leagueId={leagueId} /> : <p>Compare recorded results before proposing a rule change.</p>}
      {!decision && <Link href={roto ? '/league/' + encodeURIComponent(leagueId) + '?view=standings' : native ? '#ch-parity' : leagueTab ? '#af-lsh-reports' : '#ch-reports'}>
        {roto ? 'View category ranks' : 'See scoring evidence'}
      </Link>}
    </article>
  </section>
}
