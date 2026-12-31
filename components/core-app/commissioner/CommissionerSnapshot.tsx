'use client'

import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { CommissionerSnapshotData } from '@/lib/core-app/commissioner/snapshotData'
import type { CommissionerHealthPoint } from '@/lib/core-app/commissioner/healthHistory'
import { readHealthSummary } from '@/components/league-settings/hub/hubHealthFetch'
import type { readActivityCalendar } from '@/lib/core-app/commissioner/activityCalendarReads'
import type { readCommissionerRotoGrid } from '@/lib/core-app/commissioner/rotoGrid'
import { CommissionerChartExport } from './CommissionerChartExport'
import { CommissionerPlot } from './CommissionerPlot'
import { CommissionerElimination } from './CommissionerElimination'
import type { CommishHealthSummary } from '@/lib/league-media/redraftDeck'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'

type Activity = NonNullable<Awaited<ReturnType<typeof readActivityCalendar>>>
type RotoGrid = NonNullable<Awaited<ReturnType<typeof readCommissionerRotoGrid>>>
const DAY = 86_400_000

function weekStarts(today: string) {
  const at = new Date(today + 'T00:00:00Z')
  const monday = at.getTime() - ((at.getUTCDay() + 6) % 7) * DAY
  return Array.from({ length: 8 }, (_, index) => new Date(monday - (7 - index) * 7 * DAY).toISOString().slice(0, 10))
}

function ManagerActivityCharts({ data, today }: { data: Activity; today: string }) {
  const [view, setView] = useState<'weekly' | 'status' | 'calendar'>('weekly')
  const plot = useRef<SVGSVGElement>(null)
  const [selected, setSelected] = useState<{ manager: string; week: string; days: string[]; unverified: boolean } | null>(null)
  const weeks = weekStarts(today)
  const cells = data.rows.map((row) => {
    const days = weeks.map((start) => {
      const end = new Date(Date.parse(start) + 7 * DAY).toISOString().slice(0, 10)
      return row.activeDays.filter((day) => start <= day && day < end).sort()
    })
    return { row, days }
  })
  const unknown = (row: Activity['rows'][number]) => row.state === 'stale' || row.state === 'unverified'
  const verified = cells.filter(({ row }) => !unknown(row))
  const weekly = weeks.map((week, index) => ({
    label: 'Week of ' + week,
    axisLabel: week.slice(5),
    value: verified.filter(({ days }) => days[index].length > 0).length,
  }))
  const followUps = verified.filter(({ row }) => row.state === 'inactive' && row.outstanding)
    .map(({ row }) => row).sort((a, b) => (b.daysSinceLast ?? 0) - (a.daysSinceLast ?? 0))
  const status = [
    { label: 'No follow-up due', value: verified.length - followUps.length },
    { label: 'Follow-up due', value: followUps.length },
    { label: 'Unverified or stale', value: cells.length - verified.length },
  ]

  return <>
    <div className="af-ch-visual-content">
      {(data.syncOverdue || data.rows.some((row) => row.state === 'stale'))
        ? <p className="af-ch-signal" data-tone="warn"><strong>Sync overdue.</strong> Follow-up is paused until fresh activity is available.</p>
        : data.coverageNote ? <p className="af-ch-signal" data-tone="warn">{data.coverageNote}</p>
          : followUps.length > 0 ? <div className="af-ch-follow-up">
            <strong>{followUps.length} {followUps.length === 1 ? 'manager needs' : 'managers need'} follow-up</strong>
            <ul className="af-ch-signal-list">{followUps.slice(0, 3).map((row) => <li key={row.id}>
              <strong>{row.name}</strong>
              <span>{row.daysSinceLast} days since last action{row.last && <> · <time dateTime={row.last}>{row.last}</time></>}</span>
            </li>)}</ul>
          </div> : verified.length > 0 ? <p>No verified follow-ups are due.</p> : null}
      <p>{view === 'status' ? 'Current status' : 'Last 8 weeks'} · {data.source}{data.through ? ' · Data through ' + data.through.slice(0, 10) : ''}</p>
      <div className="af-ch-lh-seg" role="group" aria-label="Manager activity view">
        <button type="button" aria-pressed={view === 'weekly'} onClick={() => setView('weekly')}>Columns</button>
        <button type="button" aria-pressed={view === 'status'} onClick={() => setView('status')}>Status</button>
        <button type="button" aria-pressed={view === 'calendar'} onClick={() => setView('calendar')}>Calendar</button>
      </div>
      {view === 'weekly' && (verified.length ?
        <CommissionerPlot key="weekly" title="Managers active by week" kind="columns" points={weekly}
          unit="Managers with recorded activity" whole plotRef={plot} />
        : <p>Weekly activity is unverified for these managers.</p>)}
      {view === 'status' && cells.length > 0 &&
        <CommissionerPlot key="status" title="Current manager activity status" kind="doughnut" points={status} plotRef={plot} />}
      {view === 'calendar' && <>
        <div className="af-ch-heatmap" tabIndex={0} role="region" aria-label="Manager activity by week">
          <table>
            <thead><tr><th scope="col">Manager</th>{weeks.map((week) => <th key={week} scope="col">{week.slice(5)}</th>)}</tr></thead>
            <tbody>{cells.map(({ row, days }) => (
              <tr key={row.id}><th scope="row">
                <span>{row.name}</span>
                {row.state === 'stale' ? <small>Sync overdue</small> : row.state === 'unverified' ? <small>Unverified</small> : row.outstanding ? <small>Follow up</small> : null}
              </th>{days.map((dates, index) => (
                <td key={weeks[index]}>
                  <button type="button" className="af-ch-heat-cell" data-level={unknown(row) ? 'unknown' : Math.min(dates.length, 4)}
                    aria-label={row.name + ', week of ' + weeks[index] + ', ' + (unknown(row) ? 'activity unverified' : dates.length + (dates.length === 1 ? ' active day' : ' active days'))}
                    onClick={() => setSelected({ manager: row.name, week: weeks[index], days: dates, unverified: unknown(row) })}>
                    {unknown(row) ? '—' : dates.length}
                  </button>
                </td>
              ))}</tr>
            ))}</tbody>
          </table>
        </div>
        {selected && <p role="status"><strong>{selected.manager}</strong> · Week of {selected.week} · {selected.unverified ? 'Activity unverified' : selected.days.join(', ') || 'No recorded activity'}</p>}
        <p>0 means no recorded action. A dash means the data is unverified or stale.</p>
      </>}
    </div>
    {cells.length > 0 && <CommissionerChartExport title={view === 'weekly' ? 'Managers active by week' : view === 'status' ? 'Current manager activity status' : 'Manager activity calendar'} filename="commissioner-manager-activity" layout="activity" plotRef={plot}
      rows={[[data.source, data.through ?? 'Date unavailable'], ['Manager', 'Week starts (UTC)', 'Status', 'Active days'],
        ...cells.flatMap(({ row, days }) => days.map((dates, i) => [row.name, weeks[i], row.state, dates.join(' ')]))]} />}
  </>
}

function RotoRanks({ leagueId }: { leagueId: string }) {
  const plot = useRef<SVGSVGElement>(null)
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
      <CommissionerPlot title="Official rotisserie ranks" kind="ranks" whole unit="Official rank · 1 is best" plotRef={plot}
        points={data.rows.slice(0, 8).map(({ name, rank }) => ({ label: name, value: rank }))} />
      {data.rows.length > 8 && <p>Showing the first 8 of {data.rows.length} teams.</p>}
      <details><summary>View standings table</summary>
        <div className="af-ch-heatmap" role="region" aria-label="Imported rotisserie standings" tabIndex={0}>
          <table>
            <thead><tr><th scope="col">Team</th><th scope="col">Rank</th>{data.categories.map(({ id, label }) => <th key={id} scope="col">{label}</th>)}</tr></thead>
            <tbody>{data.rows.map((row) => <tr key={row.id}>
              <th scope="row">{row.name}</th><td>{row.rank}</td>{row.scores.map((score, index) => <td key={data.categories[index].id}>{score ?? '—'}</td>)}
            </tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
    <CommissionerChartExport title="Imported rotisserie standings" filename="commissioner-roto-standings" layout="rotisserie" plotRef={plot}
      rows={[[data.season, data.provider, 'Official standings'], ['Team', 'Rank', ...data.categories.map(({ label }) => label)],
        ...data.rows.map(({ name, rank, scores }) => [name, rank, ...scores.map((score) => score ?? '')])]} />
  </>
  const movers = data.rows.filter((row) => row.priorRank != null && row.priorRank !== row.rank)
    .sort((a, b) => Math.abs(b.priorRank! - b.rank) - Math.abs(a.priorRank! - a.rank))
  const gaps = data.rows.filter((row) => row.gaps?.length)
  return <>
    <div className="af-ch-visual-content">
      <p>{data.season} season · {data.periods} finalized periods through period {data.through} · Roto points</p>
      <CommissionerPlot title="Rotisserie points by team" kind="bars" unit="Roto points" plotRef={plot}
        points={data.rows.slice(0, 8).map(({ name, total }) => ({ label: name, value: total }))} />
      {data.rows.length > 8 && <p>Showing the first 8 of {data.rows.length} teams.</p>}
      {movers.length > 0 && <div className="af-ch-follow-up">
        <strong>Rank changes since period {data.priorPeriod}</strong>
        <ul className="af-ch-signal-list">{movers.slice(0, 3).map((row) => <li key={row.id}>
          <strong>{row.name}</strong><span>{row.priorRank! > row.rank ? 'Up' : 'Down'} {Math.abs(row.priorRank! - row.rank)} · Rank {row.rank}</span>
        </li>)}</ul>
      </div>}
      {gaps.length > 0 && <details><summary>Category gaps to the next team</summary>
        <ul className="af-ch-signal-list">{gaps.map((row) => <li key={row.id}><strong>{row.name}</strong>
          <span>To tie · {row.gaps.map((gap) => gap.toTie.toLocaleString(getAppIntlLocale(), { maximumFractionDigits: 3 }) + ' ' + gap.label).join(' · ')}</span>
        </li>)}</ul>
      </details>}
      <details><summary>View standings table</summary>
        <div className="af-ch-heatmap" role="region" aria-label="Rotisserie category rank points" tabIndex={0}>
          <table>
            <thead><tr><th scope="col">Team</th><th scope="col">Total</th>{data.categories.map(({ id: key, label }) => <th key={key} scope="col">{label}</th>)}</tr></thead>
            <tbody>{data.rows.map((row) => <tr key={row.id}>
              <th scope="row">{row.name}</th><td>{row.total}</td>{row.scores.map((score, index) => <td key={data.categories[index].id}>{score}</td>)}
            </tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
    <CommissionerChartExport title="Rotisserie category ranks" filename="commissioner-roto-ranks" layout="rotisserie" plotRef={plot}
      rows={[[data.season, 'Finalized through period', data.through], ['Team', 'Total', ...data.categories.map(({ label }) => label)],
        ...data.rows.map(({ name, total, scores }) => [name, total, ...scores])]} />
  </>
}

export function CommissionerSnapshot({ leagueId, latestDay, decision, roto, native, format, balance, formatCards, leagueTab = false }:
  CommissionerSnapshotData & { leagueId: string; leagueTab?: boolean }) {
  const healthPlot = useRef<SVGSVGElement>(null)
  const tradePlot = useRef<SVGSVGElement>(null)
  const [summary, setSummary] = useState<CommishHealthSummary | null>()
  const balancePlot = useRef<SVGSVGElement>(null)
  const history: CommissionerHealthPoint[] = summary?.measuredHistory ?? []
  const health = summary?.score
  const healthFacts = health?.available ? Object.values(health.why ?? {}).flat() : []
  const healthReason = healthFacts.find((fact) => fact.tone === 'bad') ?? healthFacts.find((fact) => fact.tone === 'good')
  const elimination = format && ['guillotine', 'survivor_guillotine', 'survivor', 'zombie', 'elimination'].includes(format) ? format : null
  const [activity, setActivity] = useState<Activity | null>(null)
  const [status, setStatus] = useState<'loading' | 'unavailable' | 'paid' | 'ready'>('loading')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let live = true
    void readHealthSummary(leagueId).then((summary) => {
      if (live) setSummary(summary)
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
    {elimination && <article className="af-ch-visual">
      <CommissionerElimination key={leagueId} leagueId={leagueId} format={elimination} native={native} field={activity?.field} />
    </article>}
    {roto && <article className="af-ch-visual">
      <h3>Rotisserie</h3>
      <RotoRanks key={leagueId} leagueId={leagueId} />
      <Link href={'/league/' + encodeURIComponent(leagueId) + '?view=standings'}>View category ranks</Link>
    </article>}
    <article className="af-ch-visual">
      <div className="af-ch-visual-content">
        <h3>League health trend</h3>
        {health?.available && <div className="af-ch-health-readout">
          <p><strong>{health.score}<span>/100</span></strong> {health.status}</p>
          {health.change && <p> {health.change.change === 0 ? 'No change' : (health.change.change > 0 ? '+' : '−') + Math.abs(health.change.change) + ' points'} in {health.change.days} days</p>}
          <p>{healthReason?.text ?? health.summary}</p>
        </div>}
        {health && !health.available && <p>{health.reason}</p>}
        {history.length ? <>
          <CommissionerPlot title="Measured league health history" kind="line" unit="Health score out of 100" maximum={100} plotRef={healthPlot}
            points={history.map(({ day, score }) => ({ label: day, axisLabel: day.slice(5), value: score, at: Date.parse(day) }))} />
          <p>{history.length === 1 ? history[0].day : history[0].day + ' – ' + history.at(-1)?.day} · Recorded scores</p>
          <details><summary>View scores</summary><ul>{history.map((point) => <li key={point.day}>{point.day} · {point.score}/100</li>)}</ul></details>
        </> : summary === undefined ? <p role="status">Loading health…</p>
          : summary === null ? <p>League health is currently unavailable.</p>
            : health?.available ? <p>Health history appears after the first score is recorded.</p> : null}
      </div>
      {history.length > 0 && <CommissionerChartExport title="League health trend" filename="commissioner-league-health" layout="history" plotRef={healthPlot}
        rows={[[ 'Recorded day (UTC)', 'Health score out of 100' ], ...history.map(({ day, score }) => [day, score])]} />}
      {/* In-page jumps are plain anchors, never `Link` (see hubJump in lib/core-app/commissioner/hubLinks). */}
      <a href={leagueTab ? '#af-lsh-health' : '#ch-health'}>Health details</a>
    </article>
    <article className="af-ch-visual">
      <h3>Manager activity</h3>
      {format === 'best_ball' && <p>Lineups are set automatically in this format.</p>}
      {activity && (activity.rows.length > 0 || activity.syncOverdue || activity.coverageNote) ? <ManagerActivityCharts data={activity} today={latestDay} /> : <>
        {status === 'loading' ? <p role="status">Loading activity…</p>
          : status === 'paid' ? <p>Included with AF Commissioner and AF Supreme.</p>
          : status === 'ready' ? <p>Activity appears once eligible managers have synced records.</p>
          : <p role="status">Could not load activity. <button type="button" className="af-btn af-btn--ghost" onClick={() => setRetry(retry + 1)}>Retry</button></p>}
      </>}
      {status === 'paid' ? <Link href="/pricing">View plans</Link> : <a href="#ch-activity-calendar">Full activity calendar</a>}
    </article>
    {decision && <article className="af-ch-visual">
      <h3>Trade to review</h3>
      <p className="af-ch-signal" data-tone="warn">Needs commissioner review</p>
      <strong>{decision.title}</strong><p>{decision.detail}</p>
        {decision.comparison && <>
          <div className="af-ch-visual-content">
            <h4>Trade value by side</h4>
            <CommissionerPlot title="Estimated value each team received" kind="columns" unit="Estimated value" plotRef={tradePlot}
              points={decision.comparison.amounts.map(({ label, value }) => ({ label, axisLabel: label.replace(/ received$/, ''), value }))} />
            <p>Flag recorded {decision.comparison.measuredAt.slice(0, 10)}</p>
            <FantasyCalcCredit />
          </div>
          <CommissionerChartExport title="Trade value by side" filename="commissioner-trade-value" layout="comparison" plotRef={tradePlot}
            rows={[[ 'Flag recorded', decision.comparison.measuredAt.slice(0, 10) ], ['Side', 'Estimated value'],
              ...decision.comparison.amounts.map(({ label, value }) => [label, value])]} />
        </>}
        {decision.action && <Link href={decision.action.href}>{decision.action.label}</Link>}
    </article>}
    {!roto && !elimination && !decision && <article className="af-ch-visual">
      <h3>Competitive balance</h3>
      {balance ? <>
        <p>{balance.takeaway ?? balance.subtitle}</p>
        <CommissionerPlot title={balance.title} kind="bars" points={balance.bars.slice(0, 8).map(({ label, value }) => ({ label, value }))} plotRef={balancePlot} />
        {balance.bars.length > 8 && <p>Showing 8 of {balance.bars.length} teams.</p>}
      </> : <p>Completed results are needed to compare competitive balance.</p>}
      <a href="#ch-parity">See scoring evidence</a>
    </article>}
    {formatCards && formatCards.length > 0 && <details className="af-ch-format-facts">
      <summary>League format tools</summary>
      <ul className="af-ch-signal-list">{formatCards.map((card) => <li key={card.key}>
        <strong>{card.title}</strong>
        <span>{card.facts?.slice(0, 3).map((fact) => fact.label + ': ' + fact.value).join(' · ') || card.detail}</span>
        <Link href={card.href}>{card.action}</Link>
      </li>)}</ul>
    </details>}
  </section>
}
