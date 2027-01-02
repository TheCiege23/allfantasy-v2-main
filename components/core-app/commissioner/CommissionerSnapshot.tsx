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
import { healthStatusLabel, type CommishHealthSummary } from '@/lib/league-media/redraftDeck'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { translateKnown } from '@/lib/i18n/messages'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { hubCopy } from '@/lib/core-app/commissionerHubCopy'
import { commissionerSnapshotMessages } from '@/lib/core-app/messages/commissionerSnapshot'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'

type Activity = NonNullable<Awaited<ReturnType<typeof readActivityCalendar>>>
type RotoGrid = NonNullable<Awaited<ReturnType<typeof readCommissionerRotoGrid>>>
const DAY = 86_400_000

function weekStarts(today: string) {
  const at = new Date(today + 'T00:00:00Z')
  const monday = at.getTime() - ((at.getUTCDay() + 6) % 7) * DAY
  return Array.from({ length: 8 }, (_, index) => new Date(monday - (7 - index) * 7 * DAY).toISOString().slice(0, 10))
}

function ManagerActivityCharts({ data, today }: { data: Activity; today: string }) {
  const m = useMessages(commissionerSnapshotMessages)
  const { language } = useOptionalLanguage()
  // The activity read writes its source and its coverage note in English.
  const sent = (english: string) => translateKnown(commissionerSnapshotMessages, english, language)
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
    label: m.weekOf(week),
    axisLabel: week.slice(5),
    value: verified.filter(({ days }) => days[index].length > 0).length,
  }))
  const followUps = verified.filter(({ row }) => row.state === 'inactive' && row.outstanding)
    .map(({ row }) => row).sort((a, b) => (b.daysSinceLast ?? 0) - (a.daysSinceLast ?? 0))
  const status = [
    { label: m.statusNone, value: verified.length - followUps.length },
    { label: m.statusDue, value: followUps.length },
    { label: m.statusUnverified, value: cells.length - verified.length },
  ]

  return <>
    <div className="af-ch-visual-content">
      {(data.syncOverdue || data.rows.some((row) => row.state === 'stale'))
        ? <p className="af-ch-signal" data-tone="warn"><strong>{m.syncOverdueLead}</strong> {m.syncOverdueRest}</p>
        : data.coverageNote ? <p className="af-ch-signal" data-tone="warn">{sent(data.coverageNote)}</p>
          : followUps.length > 0 ? <div className="af-ch-follow-up">
            <strong>{m.followUps(followUps.length)}</strong>
            <ul className="af-ch-signal-list">{followUps.slice(0, 3).map((row) => <li key={row.id}>
              <strong>{row.name}</strong>
              <span>{row.daysSinceLast == null ? m.noActivity : m.daysSinceAction(row.daysSinceLast)}{row.last && <> · <time dateTime={row.last}>{row.last}</time></>}</span>
            </li>)}</ul>
          </div> : verified.length > 0 ? <p>{m.noFollowUps}</p> : null}
      <p>{view === 'status' ? m.currentStatus : m.lastEightWeeks} · {sent(data.source)}{data.through ? ' · ' + m.dataThrough(data.through.slice(0, 10)) : ''}</p>
      <div className="af-ch-lh-seg" role="group" aria-label={m.viewGroup}>
        <button type="button" aria-pressed={view === 'weekly'} onClick={() => setView('weekly')}>{m.viewColumns}</button>
        <button type="button" aria-pressed={view === 'status'} onClick={() => setView('status')}>{m.viewStatus}</button>
        <button type="button" aria-pressed={view === 'calendar'} onClick={() => setView('calendar')}>{m.viewCalendar}</button>
      </div>
      {view === 'weekly' && (verified.length ?
        <CommissionerPlot key="weekly" title={m.activeByWeek} kind="columns" points={weekly}
          unit={m.activeByWeekUnit} whole plotRef={plot} />
        : <p>{m.weeklyUnverified}</p>)}
      {view === 'status' && cells.length > 0 &&
        <CommissionerPlot key="status" title={m.statusChart} kind="doughnut" points={status} plotRef={plot} />}
      {view === 'calendar' && <>
        <div className="af-ch-heatmap" tabIndex={0} role="region" aria-label={m.calendarRegion}>
          <table>
            <thead><tr><th scope="col">{m.colManager}</th>{weeks.map((week) => <th key={week} scope="col">{week.slice(5)}</th>)}</tr></thead>
            <tbody>{cells.map(({ row, days }) => (
              <tr key={row.id}><th scope="row">
                <span>{row.name}</span>
                {row.state === 'stale' ? <small>{m.tagSyncOverdue}</small> : row.state === 'unverified' ? <small>{m.tagUnverified}</small> : row.outstanding ? <small>{m.tagFollowUp}</small> : null}
              </th>{days.map((dates, index) => (
                <td key={weeks[index]}>
                  <button type="button" className="af-ch-heat-cell" data-level={unknown(row) ? 'unknown' : Math.min(dates.length, 4)}
                    aria-label={unknown(row) ? m.cellUnverified(row.name, weeks[index]) : m.cellDays(row.name, weeks[index], dates.length)}
                    onClick={() => setSelected({ manager: row.name, week: weeks[index], days: dates, unverified: unknown(row) })}>
                    {unknown(row) ? '—' : dates.length}
                  </button>
                </td>
              ))}</tr>
            ))}</tbody>
          </table>
        </div>
        {selected && <p role="status"><strong>{selected.manager}</strong> · {m.weekOf(selected.week)} · {selected.unverified ? m.activityUnverified : selected.days.join(', ') || m.noActivity}</p>}
        <p>{m.calendarNote}</p>
      </>}
    </div>
    {cells.length > 0 && <CommissionerChartExport title={view === 'weekly' ? m.activeByWeek : view === 'status' ? m.statusChart : m.exportCalendar} filename="commissioner-manager-activity" layout="activity" plotRef={plot}
      rows={[[sent(data.source), data.through ?? m.dateUnavailable], [m.colManager, m.csvWeekStarts, m.viewStatus, m.csvActiveDays],
        ...cells.flatMap(({ row, days }) => days.map((dates, i) => [row.name, weeks[i], row.state, dates.join(' ')]))]} />}
  </>
}

function RotoRanks({ leagueId }: { leagueId: string }) {
  const m = useMessages(commissionerSnapshotMessages)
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
  if (!data) return <p role={data === undefined ? 'status' : undefined}>{data === undefined ? m.rotoLoading : m.rotoUnavailable}</p>
  if (data.source === 'provider') return <>
    <div className="af-ch-visual-content">
      <p>{m.rotoProviderLine(data.season, data.provider.toUpperCase(), data.categories.length > 0)}</p>
      <CommissionerPlot title={m.rotoOfficialRanks} kind="ranks" whole unit={m.rotoOfficialUnit} plotRef={plot}
        points={data.rows.slice(0, 8).map(({ name, rank }) => ({ label: name, value: rank }))} />
      {data.rows.length > 8 && <p>{m.showingFirst(data.rows.length)}</p>}
      <details><summary>{m.viewStandingsTable}</summary>
        <div className="af-ch-heatmap" role="region" aria-label={m.rotoImported} tabIndex={0}>
          <table>
            <thead><tr><th scope="col">{m.colTeam}</th><th scope="col">{m.colRank}</th>{data.categories.map(({ id, label }) => <th key={id} scope="col">{label}</th>)}</tr></thead>
            <tbody>{data.rows.map((row) => <tr key={row.id}>
              <th scope="row">{row.name}</th><td>{row.rank}</td>{row.scores.map((score, index) => <td key={data.categories[index].id}>{score ?? '—'}</td>)}
            </tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
    <CommissionerChartExport title={m.rotoImported} filename="commissioner-roto-standings" layout="rotisserie" plotRef={plot}
      rows={[[data.season, data.provider, m.csvOfficial], [m.colTeam, m.colRank, ...data.categories.map(({ label }) => label)],
        ...data.rows.map(({ name, rank, scores }) => [name, rank, ...scores.map((score) => score ?? '')])]} />
  </>
  const movers = data.rows.filter((row) => row.priorRank != null && row.priorRank !== row.rank)
    .sort((a, b) => Math.abs(b.priorRank! - b.rank) - Math.abs(a.priorRank! - a.rank))
  const gaps = data.rows.filter((row) => row.gaps?.length)
  return <>
    <div className="af-ch-visual-content">
      <p>{m.rotoLine(data.season, data.periods, data.through)}</p>
      <CommissionerPlot title={m.rotoByTeam} kind="bars" unit={m.rotoPoints} plotRef={plot}
        points={data.rows.slice(0, 8).map(({ name, total }) => ({ label: name, value: total }))} />
      {data.rows.length > 8 && <p>{m.showingFirst(data.rows.length)}</p>}
      {movers.length > 0 && <div className="af-ch-follow-up">
        <strong>{m.rankChanges(data.priorPeriod)}</strong>
        <ul className="af-ch-signal-list">{movers.slice(0, 3).map((row) => <li key={row.id}>
          <strong>{row.name}</strong><span>{m.rankMove(row.priorRank! > row.rank, Math.abs(row.priorRank! - row.rank), row.rank)}</span>
        </li>)}</ul>
      </div>}
      {gaps.length > 0 && <details><summary>{m.gapsTitle}</summary>
        <ul className="af-ch-signal-list">{gaps.map((row) => <li key={row.id}><strong>{row.name}</strong>
          <span>{m.toTie} · {row.gaps.map((gap) => gap.toTie.toLocaleString(getAppIntlLocale(), { maximumFractionDigits: 3 }) + ' ' + gap.label).join(' · ')}</span>
        </li>)}</ul>
      </details>}
      <details><summary>{m.viewStandingsTable}</summary>
        <div className="af-ch-heatmap" role="region" aria-label={m.rotoRegion} tabIndex={0}>
          <table>
            <thead><tr><th scope="col">{m.colTeam}</th><th scope="col">{m.colTotal}</th>{data.categories.map(({ id: key, label }) => <th key={key} scope="col">{label}</th>)}</tr></thead>
            <tbody>{data.rows.map((row) => <tr key={row.id}>
              <th scope="row">{row.name}</th><td>{row.total}</td>{row.scores.map((score, index) => <td key={data.categories[index].id}>{score}</td>)}
            </tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
    <CommissionerChartExport title={m.rotoCategoryRanks} filename="commissioner-roto-ranks" layout="rotisserie" plotRef={plot}
      rows={[[data.season, m.csvThrough, data.through], [m.colTeam, m.colTotal, ...data.categories.map(({ label }) => label)],
        ...data.rows.map(({ name, total, scores }) => [name, total, ...scores])]} />
  </>
}

export function CommissionerSnapshot({ leagueId, latestDay, decision, roto, native, format, balance, formatCards, leagueTab = false }:
  CommissionerSnapshotData & { leagueId: string; leagueTab?: boolean }) {
  const m = useMessages(commissionerSnapshotMessages)
  const { language } = useOptionalLanguage()
  const healthPlot = useRef<SVGSVGElement>(null)
  const tradePlot = useRef<SVGSVGElement>(null)
  const [summary, setSummary] = useState<CommishHealthSummary | null>()
  const balancePlot = useRef<SVGSVGElement>(null)
  const history: CommissionerHealthPoint[] = summary?.measuredHistory ?? []
  const health = summary?.score
  const healthFacts = health?.available ? Object.values(health.why ?? {}).flat() : []
  const healthReason = healthFacts.find((fact) => fact.tone === 'bad') ?? healthFacts.find((fact) => fact.tone === 'good')
  // The trade card names each side in English: "<team> received".
  const side = (label: string) => label.endsWith(' received') ? m.received(label.slice(0, -' received'.length)) : label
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

  return <section className="af-ch-visuals" aria-label={m.glance} data-testid="commissioner-visuals">
    {elimination && <article className="af-ch-visual">
      <CommissionerElimination key={leagueId} leagueId={leagueId} format={elimination} native={native} field={activity?.field} />
    </article>}
    {roto && <article className="af-ch-visual">
      <h3>{m.rotisserie}</h3>
      <RotoRanks key={leagueId} leagueId={leagueId} />
      <Link href={'/league/' + encodeURIComponent(leagueId) + '?view=standings'}>{m.viewCategoryRanks}</Link>
    </article>}
    <article className="af-ch-visual">
      <div className="af-ch-visual-content">
        <h3>{m.healthTrend}</h3>
        {health?.available && <div className="af-ch-health-readout">
          <p><strong>{health.score}<span>/100</span></strong> {hubText(language, healthStatusLabel(health.status))}</p>
          {health.change && <p> {m.healthChange(health.change.change, health.change.days)}</p>}
          <p>{healthReason ? hubText(language, healthReason.text) : hubCopy(health.summary, language)}</p>
        </div>}
        {health && !health.available && <p>{hubText(language, health.reason)}</p>}
        {history.length ? <>
          <CommissionerPlot title={m.healthPlot} kind="line" unit={m.healthUnit} maximum={100} plotRef={healthPlot}
            points={history.map(({ day, score }) => ({ label: day, axisLabel: day.slice(5), value: score, at: Date.parse(day) }))} />
          <p>{history.length === 1 ? history[0].day : history[0].day + ' – ' + history.at(-1)?.day} · {m.recordedScores}</p>
          <details><summary>{m.viewScores}</summary><ul>{history.map((point) => <li key={point.day}>{point.day} · {point.score}/100</li>)}</ul></details>
        </> : summary === undefined ? <p role="status">{m.healthLoading}</p>
          : summary === null ? <p>{m.healthUnavailable}</p>
            : health?.available ? <p>{m.healthFirst}</p> : null}
      </div>
      {history.length > 0 && <CommissionerChartExport title={m.healthTrend} filename="commissioner-league-health" layout="history" plotRef={healthPlot}
        rows={[[ m.csvRecordedDay, m.healthUnit ], ...history.map(({ day, score }) => [day, score])]} />}
      {/* In-page jumps are plain anchors, never `Link` (see hubJump in lib/core-app/commissioner/hubLinks). */}
      <a href={leagueTab ? '#af-lsh-health' : '#ch-health'}>{m.healthDetails}</a>
    </article>
    <article className="af-ch-visual">
      <h3>{m.managerActivity}</h3>
      {format === 'best_ball' && <p>{m.bestBallNote}</p>}
      {activity && (activity.rows.length > 0 || activity.syncOverdue || activity.coverageNote) ? <ManagerActivityCharts data={activity} today={latestDay} /> : <>
        {status === 'loading' ? <p role="status">{m.activityLoading}</p>
          : status === 'paid' ? <p>{m.activityPaid}</p>
          : status === 'ready' ? <p>{m.activityWaiting}</p>
          : <p role="status">{m.activityFailed} <button type="button" className="af-btn af-btn--ghost" onClick={() => setRetry(retry + 1)}>{m.retry}</button></p>}
      </>}
      {status === 'paid' ? <Link href="/pricing">{m.viewPlans}</Link> : <a href="#ch-activity-calendar">{m.fullCalendar}</a>}
    </article>
    {/* The trade itself is a card on "Needs you now", with the button that opens it. Here it is only the picture. */}
    {decision?.comparison && <article className="af-ch-visual">
      <h3>{m.tradeBySide}</h3>
      <p>{decision.title}</p>
          <div className="af-ch-visual-content">
            <CommissionerPlot title={m.tradePlot} kind="columns" unit={m.estimatedValue} plotRef={tradePlot}
              points={decision.comparison.amounts.map(({ label, value }) => ({ label: side(label), axisLabel: label.replace(/ received$/, ''), value }))} />
            <p>{m.flagRecordedOn(decision.comparison.measuredAt.slice(0, 10))}</p>
            <FantasyCalcCredit />
          </div>
          <CommissionerChartExport title={m.tradeBySide} filename="commissioner-trade-value" layout="comparison" plotRef={tradePlot}
            rows={[[ m.flagRecorded, decision.comparison.measuredAt.slice(0, 10) ], [m.csvSide, m.estimatedValue],
              ...decision.comparison.amounts.map(({ label, value }) => [side(label), value])]} />
    </article>}
    {!roto && !elimination && !decision?.comparison && <article className="af-ch-visual">
      <h3>{m.balance}</h3>
      {balance ? <>
        <p>{balance.takeaway ?? balance.subtitle}</p>
        <CommissionerPlot title={balance.title} kind="bars" points={balance.bars.slice(0, 8).map(({ label, value }) => ({ label, value }))} plotRef={balancePlot} />
        {balance.bars.length > 8 && <p>{m.showingEight(balance.bars.length)}</p>}
      </> : <p>{m.balanceEmpty}</p>}
      <a href="#ch-parity">{m.seeEvidence}</a>
    </article>}
    {formatCards && formatCards.length > 0 && <details className="af-ch-format-facts">
      <summary>{m.formatTools}</summary>
      <ul className="af-ch-signal-list">{formatCards.map((card) => <li key={card.key}>
        <strong>{card.title}</strong>
        <span>{card.facts?.slice(0, 3).map((fact) => fact.label + ': ' + fact.value).join(' · ') || card.detail}</span>
        <Link href={card.href}>{card.action}</Link>
      </li>)}</ul>
    </details>}
  </section>
}
