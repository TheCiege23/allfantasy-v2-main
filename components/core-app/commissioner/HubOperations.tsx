'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import type { IntegrityCoverage } from '@/lib/integrity/coverage'
import type { YahooArchiveCursor } from '@/lib/integrity/scanImportedTrades'
import { CommissionerValueComparison } from './CommissionerValueComparison'
import type { readActivityCalendar } from '@/lib/core-app/commissioner/activityCalendarReads'
import { commissionerHubHref } from '@/lib/core-app/commissioner/hubLinks'
import type { readConnectedWorkspace } from '@/lib/core-app/commissioner/connectedWorkspace'
import type { readParityPositionReplay, readParityWorkflow } from '@/lib/core-app/commissioner/parityWorkflowService'
import { AdvancementPanel } from '@/app/tournament-hub/[tournamentId]/AdvancementPanel'
import { ZombieUniverseRenewalPanel } from '@/components/zombie/ZombieUniverseRenewalPanel'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { translateKnown } from '@/lib/i18n/messages'
import { commissionerOperationsMessages } from '@/lib/core-app/messages/commissionerOperations'
import { commissionerSnapshotMessages } from '@/lib/core-app/messages/commissionerSnapshot'
import { storedFindingWords } from '@/lib/core-app/messages/workspaceCards'
import { useCommissionerWords } from './useCommissionerWords'

type Panel = 'activity' | 'connected' | 'parity' | 'integrity'
type Panels = {
  activity: NonNullable<Awaited<ReturnType<typeof readActivityCalendar>>> & { canEditPolicy?: boolean; canRecordContact?: boolean }
  connected: NonNullable<Awaited<ReturnType<typeof readConnectedWorkspace>>>
  parity: NonNullable<Awaited<ReturnType<typeof readParityWorkflow>>>
  integrity: { supported: boolean; lastScanAt?: string | null; coverage?: IntegrityCoverage | null; yahooArchive?: boolean }
}
const LABELS = { activity: 'panelActivity', connected: 'panelConnected', parity: 'panelParity', integrity: 'panelIntegrity' } as const
const PANEL_IDS: Record<Panel, string> = { activity: 'ch-activity-calendar', connected: 'ch-connected-leagues', parity: 'ch-parity', integrity: 'ch-transaction-patterns' }
const DECISIONS = { waiting: 'decisionWaiting', poll: 'decisionPoll', declined: 'decisionDeclined', applied: 'decisionApplied', expired: 'decisionExpired' } as const
const COVERAGE = { unsupported: 'coverageUnsupported', disabled: 'coverageDisabled', never_scanned: 'coverageNeverScanned', scanned: 'coverageScanned' } as const

export function HubOperations<P extends Panel>({ leagueId, panel, onUpdated }: { leagueId: string; panel: P; onUpdated?: () => void }) {
  const m = useMessages(commissionerOperationsMessages)
  const words = useCommissionerWords()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reload, setReload] = useState(0)
  const [replayId, setReplayId] = useState('')
  const [data, setData] = useState<Panels[P] | null>(null)
  const [problem, setProblem] = useState(false)
  const [paid, setPaid] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const endpoint = '/api/leagues/' + encodeURIComponent(leagueId) + '/commissioner-operations'

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setProblem(false)
    async function load() {
      try {
        const replay = panel === 'parity' && replayId ? '&replayId=' + encodeURIComponent(replayId) : ''
        const response = await fetch(endpoint + '?panel=' + panel + replay, { cache: 'no-store', signal: controller.signal })
        if (controller.signal.aborted) return
        if (response.status === 402) { setPaid(true); return }
        if (!response.ok) throw new Error()
        const result = await response.json()
        if (!controller.signal.aborted) {
          setPaid(false)
          setData(result)
        }
      } catch {
        if (!controller.signal.aborted) setProblem(true)
      }
    }
    void load()
    return () => controller.abort()
  }, [endpoint, open, panel, reload, replayId])

  function refresh() {
    setReload((value) => value + 1)
    if (onUpdated) onUpdated()
    else router.refresh()
  }

  async function act(body: Record<string, string | number>) {
    setBusy(true)
    setNote('')
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        setNote(typeof result.error === 'string' ? words(result.error) : m.saveFailed)
        return
      }
      if (body.action === 'scan') {
        setNote(result.supported
          ? [m.scanTransfers(result.transfers), m.scanReleases(result.releasesAndClaims), m.scanFlags(result.written),
            ...(typeof result.valued === 'number' ? [m.scanValued(result.valued)] : []),
            ...(result.valuationUnavailable ? [m.scanValuationUnavailable] : [])].join(' · ')
          : m.scanUnsupported)
      } else {
        setNote(m.saved)
        if (panel === 'parity') setReplayId('')
      }
      refresh()
    } catch {
      setNote(m.saveFailed)
    } finally {
      setBusy(false)
    }
  }

  let content: ReactNode = <p className="af-ch-muted" role="status">{m.loading}</p>
  if (paid) content = <p>{m.paid} <Link href="/pricing">{m.viewPlans}</Link></p>
  else if (problem) content = <p role="status">{m.loadFailed} <button className="af-btn af-btn--ghost" onClick={() => setReload((value) => value + 1)}>{m.retry}</button></p>
  else if (data && panel === 'activity') content = <Activity data={data as Panels['activity']} busy={busy} act={act} />
  else if (data && panel === 'connected') content = <Connections data={data as Panels['connected']} busy={busy} endpoint={endpoint} act={act} />
  else if (data && panel === 'parity') content = <Parity data={data as Panels['parity']} busy={busy} act={(action, id) => void act({ action, id })}
    selectReplay={(id) => { setData(null); setReplayId(id) }} />
  else if (data && panel === 'integrity') {
    const { coverage, supported, lastScanAt, yahooArchive } = data as Panels['integrity']
    content = <>
    {coverage && <p>{m.tradeReview} · {m[COVERAGE[coverage.collusion.status]]}<br />{m.lineupReview} · {m[COVERAGE[coverage.tanking.status]]}</p>}
    {supported ? <>
    <p>{m.integrityIntro}</p>
    {lastScanAt && <p className="af-ch-muted">{m.lastScan(lastScanAt.slice(0, 10))}</p>}
    <button type="button" className="af-btn af-btn--ghost" disabled={busy} onClick={() => void act({ action: 'scan' })}>{busy ? m.scanning : m.scan}</button>
    </> : <p>{m.integrityUnsupported}</p>}
    {yahooArchive && <YahooArchive endpoint={endpoint} onReviewed={refresh} />}
    </>
  }

  return <details id={PANEL_IDS[panel]} className="af-ch-operations" onToggle={(event) => setOpen(event.currentTarget.open)} data-testid={'hub-operations-' + panel}>
    <summary>{m[LABELS[panel]]}</summary>
    {open && <div className="af-ch-operations-body">{content}{data && panel === 'parity' && <PositionScenarios endpoint={endpoint} />}{note && <p role="status">{note}</p>}</div>}
  </details>
}

function Activity({ data, busy, act }: { data: Panels['activity']; busy: boolean; act: (body: Record<string, string | number>) => Promise<void> }) {
  const m = useMessages(commissionerOperationsMessages)
  const { language } = useOptionalLanguage()
  // The activity read writes its source and its coverage note in English.
  const sent = (english: string) => translateKnown(commissionerSnapshotMessages, english, language)
  return <>
    <p>{m.activitySource(sent(data.source))}</p>
    <p>{data.coverageNote ? sent(data.coverageNote) : data.inactivityDays > 0 ? m.followUpAfter(data.inactivityDays) : m.followUpPaused}</p>
    {data.through && <p className="af-ch-muted">{m.dataThrough} <time dateTime={data.through}>{data.through.slice(0, 10)}</time></p>}
    {data.policy && data.canEditPolicy && <details><summary>{m.windowsTitle}</summary>
      <form key={data.policy.inSeasonDays + ':' + data.policy.offseasonDays} onSubmit={(event) => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        void act({ action: 'activityPolicy', inSeasonDays: Number(fields.get('inSeasonDays')), offseasonDays: Number(fields.get('offseasonDays')) })
      }}>
        <label>{m.inSeasonDays} <input name="inSeasonDays" type="number" min={1} max={180} defaultValue={data.policy.inSeasonDays} required /></label>
        <label>{m.offseasonDays} <input name="offseasonDays" type="number" min={0} max={180} defaultValue={data.policy.offseasonDays} required /></label>
        <p>{m.windowsHint}</p>
        <button type="submit" className="af-btn af-btn--ghost" disabled={busy}>{m.windowsSave}</button>
      </form>
    </details>}
    {data.rows.length === 0 && <p>{m.activityEmpty}</p>}
    {data.rows.map((row) => <details key={row.id}>
      <summary><strong>{row.name}</strong> · {m.activityCounts(row.activeDays.length, row.activeWeeks.length, Object.keys(row.months).length)}</summary>
      <p>{row.last ? m.lastAction(row.last, row.daysSinceLast) : m.noAction}
        {row.state === 'stale' ? ' · ' + m.stateStale : row.outstanding ? ' · ' + m.stateFollowUp : row.state === 'unverified' ? ' · ' + m.stateUnknown : ''}</p>
      {row.contact && <p>{m.contactRecorded(row.contact.by, row.contact.at.slice(0, 10))}</p>}
      {row.followUp && data.canRecordContact && <button type="button" className="af-btn af-btn--ghost" disabled={busy}
        onClick={() => void act({ action: 'managerContact', id: row.id })}>{m.recordContact}</button>}
      {Object.entries(row.months).map(([month, days]) => <details key={month}>
        <summary>{m.monthDays(month, days.length)}</summary><p>{days.map((day) => day.slice(8)).join(', ')}</p>
      </details>)}
      {row.activeWeeks.length > 0 && <details><summary>{m.activeWeeks}</summary><p>{row.activeWeeks.join(', ')}</p></details>}
    </details>)}
  </>
}

function Connections({ data, endpoint, act, busy }: { data: Panels['connected']; endpoint: string; act: (body: Record<string, string | number>) => Promise<void>; busy: boolean }) {
  const m = useMessages(commissionerOperationsMessages)
  const words = useCommissionerWords()
  const { language } = useOptionalLanguage()
  const specialty = data.specialty
  // A task row keeps the English it was stored with; the words for its kind are looked up.
  const taskTitle = (task: { title: string; sourceKey?: string | null }) =>
    words(storedFindingWords({ sourceKey: task.sourceKey ?? '', title: task.title, description: '' }, language).title)
  // A commissioner's own network name is shown as they wrote it.
  const groupLabel = (group: { key: string; label: string }) =>
    group.key === 'network' && group.label !== 'Commissioner network' ? group.label : words(group.label)
  return <>
    {!data.groups.length && <p>{data.developmentLeague ? m.connectDevelopment : m.connectEmpty}</p>}
    {data.deadlines?.length > 0 && <section aria-label={m.deadlinesRegion} className="af-ch-follow-up">
      <h4>{m.deadlinesTitle}</h4>
      <ul className="af-ch-signal-list">{data.deadlines.map((deadline) => <li key={deadline.id}>
        <Link href={deadline.href}>{taskTitle(deadline)}</Link>
        <span>{deadline.league} · <time dateTime={deadline.at}>{new Date(deadline.at).toLocaleString(getAppIntlLocale(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}</time></span>
      </li>)}</ul>
    </section>}
    <p><Link href="/commissioner-os/networks">{m.manageGroups}</Link></p>
    {data.groups.map((group) => <section key={group.key}><h4>{groupLabel(group)}</h4>
      <div className="af-ch-heatmap" role="region" aria-label={groupLabel(group)} tabIndex={0}>
        <table><thead><tr><th scope="col">{m.league}</th><th scope="col">{m.colNeedsYou}</th><th scope="col">{m.colNextDue}</th></tr></thead>
          <tbody>{group.members.map((league) => <tr key={league.id}>
            {/* Tournament feeder leagues are excluded from the cross-league picker. */}
            <th scope="row"><Link href={group.key === 'tournament' ? commissionerHubHref(league.id) : '/core/commissioner?league=' + encodeURIComponent(league.id)}>{league.name || m.league}</Link></th>
            <td>{league.next ? <Link href={league.next}>{m.toReview(league.pending)}</Link> : league.competitionClosed ? m.competitionFinished : data.partial ? m.unavailable : m.clear}{' · '}<Link href={'/league/' + encodeURIComponent(league.id) + '?view=tracker'}>{m.tracker}</Link></td>
            <td>{league.nextDue ? <time dateTime={league.nextDue}>{new Date(league.nextDue).toLocaleDateString(getAppIntlLocale())}</time> : '—'}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>)}
    {data.partial && <p>{m.connectedPartial}</p>}
    {data.queue.length > 0 && <section><h4>{m.queueTitle}</h4><ul>
      {data.queue.map((task) => <li key={task.id}><Link href={task.href}>{task.league} · {taskTitle(task)}</Link>
        {task.canComplete && <button type="button" className="af-btn af-btn--ghost" disabled={busy}
          onClick={() => void act({ action: 'connectedTask', id: task.id })}>{m.markComplete}</button>}</li>)}
    </ul></section>}

    {specialty?.exile && <details>
      <summary>{m.exileTitle}</summary>
      <p>{m.exileLine(specialty.exile.week, specialty.exile.tokens, Boolean(specialty.exile.resolved))}</p>
      <ul>{specialty.exile.moves.map((move, index) => <li key={index}>{m.exileMove(move.name, move.week, words(move.move))}</li>)}</ul>
      {specialty.exile.ready && <button type="button" className="af-btn" disabled={busy}
        onClick={() => void act({ action: 'exileReturn', targetLeague: specialty.exile!.leagueId })}>{m.exileResolve}</button>}
    </details>}
    {specialty && specialty.developmentLeagues.length > 0 && <details>
      <summary>{m.prospectsTitle(specialty.prospects.length)}</summary>
      {specialty.prospects.map((prospect) => <div key={prospect.id}>
        <p>{m.prospectLine(prospect.kind === 'devy' ? 'Devy' : 'Campus-to-Canton', prospect.playerName, prospect.year)}</p>
        {prospect.writable && <div className="af-ch-operations-actions">
          <button type="button" className="af-btn" disabled={busy} onClick={() => void act({ action: 'prospectApprove', id: prospect.id, targetLeague: prospect.leagueId })}>{m.moveToProBench}</button>
          <button type="button" className="af-btn af-btn--ghost" disabled={busy} onClick={() => void act({ action: 'prospectReject', id: prospect.id, targetLeague: prospect.leagueId })}>{m.reject}</button>
        </div>}
      </div>)}
      {!specialty.prospects.length && <p>{m.prospectsEmpty}</p>}
      {specialty.developmentLeagues.map((league) => <p key={league.leagueId}><Link href={'/core/commissioner?league=' + encodeURIComponent(league.leagueId) + '#ch-rollover'}>{m.seasonRollover(league.kind, league.season)}</Link></p>)}
    </details>}
    {data.tournamentId && <details><summary>{m.reviewAdvancement}</summary><AdvancementPanel tournamentId={data.tournamentId} /></details>}
    {data.zombieRenewal && <details><summary>{m.reviewZombie}</summary><ZombieUniverseRenewalPanel {...data.zombieRenewal} /></details>}
    {data.canEditWorkbook && <form onSubmit={(event) => {
      event.preventDefault()
      const submitter = (event.nativeEvent as SubmitEvent).submitter
      const fields = new FormData(event.currentTarget, submitter)
      const sheet = String(fields.get('sheet') ?? '')
      if (fields.get('layoutPreset') === 'rtg') {
        void act({ action: 'workbook', sheet, tab: 'League Setup', firstRow: 4, columns: 'CDF', rowCount: 50, sourcePlatform: 'fantrax' })
        return
      }
      void act({ action: 'workbook', sheet, tab: String(fields.get('tab') ?? ''),
        firstRow: Number(fields.get('firstRow')), columns: String(fields.get('columns') ?? ''),
        rowCount: Number(fields.get('rowCount')), sourcePlatform: String(fields.get('sourcePlatform') ?? '') })
    }}>
      <label>{m.sheetLabel} <input name="sheet" maxLength={300} key={data.workbook ?? ''} defaultValue={data.workbook ?? ''} /></label>
      <details key={JSON.stringify(data.workbookLayout)}><summary>{m.sheetMap}</summary>
        <label>{m.sheetTab} <input name="tab" maxLength={100} defaultValue={data.workbookLayout?.tab ?? 'Commissioner Hub'} required /></label>
        <label>{m.sheetFirstRow} <input name="firstRow" type="number" min={1} max={1000} defaultValue={data.workbookLayout?.firstRow ?? 2} required /></label>
        <label>{m.sheetRows} <input name="rowCount" type="number" min={1} max={1000} defaultValue={data.workbookLayout?.rowCount ?? 200} required /></label>
        <label>{m.sheetIds} <select name="sourcePlatform" defaultValue={data.workbookLayout?.sourcePlatform ?? ''}>
          <option value="">AllFantasy</option><option value="fantrax">Fantrax</option><option value="sleeper">Sleeper</option>
          <option value="espn">ESPN</option><option value="yahoo">Yahoo</option><option value="mfl">MFL</option>
        </select></label>
        <label>{m.sheetColumns} <input name="columns" maxLength={12} defaultValue={data.workbookLayout?.columns ?? 'ABCD'} required /></label>
      </details>
      <button className="af-btn af-btn--ghost" type="submit" disabled={busy}>{m.sheetSave}</button>
      <button className="af-btn af-btn--ghost" type="submit" name="layoutPreset" value="rtg" disabled={busy}>{m.sheetSaveLayout}</button>
      <p className="af-ch-muted">{m.sheetPaired}</p>
    </form>}
    {data.workbook && data.canEditWorkbook && <WorkbookPublication endpoint={endpoint} />}
    {data.workbook && <WorkbookOverview key={data.workbook + JSON.stringify(data.workbookLayout)} endpoint={endpoint} lastReadAt={data.workbookLastReadAt} />}
  </>
}

function Parity({ data, busy, act, selectReplay }: { data: Panels['parity']; busy: boolean; act: (action: string, id: string) => void; selectReplay: (id: string) => void }) {
  const m = useMessages(commissionerOperationsMessages)
  const words = useCommissionerWords()
  const decision = data.decision
  const closed = decision?.state === 'poll' && !!decision.pollClosesAt && Date.parse(decision.pollClosesAt) <= Date.now()
  const advice = data.recommendation
  const replay = data.scoringReplay
  const changes = replay?.teams.filter((team) => team.before !== team.after).sort((a, b) => Math.abs(b.before - b.after) - Math.abs(a.before - a.after)) ?? []
  const canOffer = (offer: { id: string; targetSeason: number } | null | undefined) => offer &&
    !['waiting', 'poll'].includes(decision?.state ?? '') && decision?.id !== offer.id
  return <>
    {decision && <p className="af-ch-signal" data-tone={decision.state === 'poll' ? 'warn' : undefined} role="status">{decision.state === 'applied' && decision.label !== 'League median game' ? m.decisionScoringApplied : m[DECISIONS[decision.state]]} {decision.pollClosesAt && decision.state === 'poll' ? m.votingCloses(new Date(decision.pollClosesAt).toLocaleString(getAppIntlLocale())) : ''}</p>}
    {decision && closed && data.canDecide && !decision.canRecover && <button type="button" className="af-btn" disabled={busy} onClick={() => act('finishParity', decision.id)}>{m.finishVote}</button>}
    {decision?.canRecover && <button type="button" className="af-btn" disabled={busy} onClick={() => act('recoverParity', decision.id)}>{m.takeOver}</button>}
    {advice && canOffer(advice) ? <>
      <h4>{m.medianTitle(advice.targetSeason)}</h4>
      <p>{m.medianEvidence(advice)}</p>
      <p>{m.allPlayNote}</p>
      {data.canDecide && <div className="af-ch-operations-actions">
        <button className="af-btn" disabled={busy} onClick={() => act('accept', advice.id)}>{m.accept}</button>
        <button className="af-btn af-btn--ghost" disabled={busy} onClick={() => act('decline', advice.id)}>{m.declineSeason}</button>
        <button className="af-btn af-btn--ghost" disabled={busy} onClick={() => act('poll', advice.id)}>{m.poll}</button>
      </div>}
    </> : !decision && !replay && !data.providerAdvice && <p>{data.supported ? m.medianNotYet : m.medianNotHere}</p>}
    {data.providerAdvice && <section>
      <h4>{m.providerTitle}</h4>
      <p>{m.providerEvidence(data.providerAdvice)}</p>
      <p>{m.providerNote(String(data.providerAdvice.provider).toUpperCase())}</p>
    </section>}
    {replay && canOffer(replay) && <section>
      {replay.choices.length > 1 && <label>{m.compareProposal} <select value={replay.id} disabled={busy}
        onChange={(event) => selectReplay(event.target.value)}>
        {replay.choices.map((choice) => <option key={choice.id} value={choice.id}>{words(choice.label)}</option>)}
      </select></label>}
      <h4>{m.proposalFor(words(replay.label), replay.targetSeason)}</h4>
      <CommissionerValueComparison label={m.gapCompare} values={[
        { label: m.gapCurrent, value: replay.beforeSpread }, { label: m.gapWith, value: replay.afterSpread },
      ]} />
      <p>{m.replayEvidence({ weeks: replay.weeks, evidenceSeason: replay.evidenceSeason, before: replay.beforeSpread, after: replay.afterSpread, roto: replay.rule.kind === 'roto' })}</p>
      {replay.changedResults != null && <p>{m.replayChanged(replay.changedResults, replay.games)}</p>}
      {replay.changedGames.length > 0 && <details><summary>{m.seeMatchups}</summary><ul>
        {replay.changedGames.map((game, index) => <li key={game.week + ':' + index}>{m.matchupLine(game.week, game.homeName, game.awayName, game.before.join('–'), game.after.join('–'))}</li>)}
      </ul></details>}
      {changes.length > 0 && <ul className="af-ch-signal-list" aria-label={m.largestChanges}>
        {changes.slice(0, 3).map((team) => <li key={team.team}>
          <strong>{team.name}</strong><span>{m.placesMoved(team.before > team.after, Math.abs(team.before - team.after), team.before, team.after)}</span>
        </li>)}
      </ul>}
      {replay.teams.length > 0 && <details><summary>{m.seeStandings}</summary><ul>
        {replay.teams.map((team) => <li key={team.team}>{m.standingsLine(team.name, team.before, team.after, (team.change > 0 ? '+' : '') + team.change, replay.rule.kind === 'roto')}</li>)}
      </ul></details>}
      {data.canDecide && <div className="af-ch-operations-actions">
        <button className="af-btn" disabled={busy} onClick={() => act('accept', replay.id)}>{m.acceptScoring}</button>
        <button className="af-btn af-btn--ghost" disabled={busy} onClick={() => act('decline', replay.id)}>{m.declineScoring}</button>
        <button className="af-btn af-btn--ghost" disabled={busy} onClick={() => act('poll', replay.id)}>{m.pollScoring}</button>
      </div>}
    </section>}
  </>
}


function YahooArchive({ endpoint, onReviewed }: { endpoint: string; onReviewed: () => void }) {
  const m = useMessages(commissionerOperationsMessages)
  const words = useCommissionerWords()
  const today = new Date().toISOString().slice(0, 10)
  const [from, setFrom] = useState(new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10))
  const [through, setThrough] = useState(today)
  const [next, setNext] = useState<YahooArchiveCursor | null>(null)
  const [totals, setTotals] = useState<{ priced: number; alreadyReviewed: number; unverified: number; unpriced: number; failed: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  function reset() {
    setNext(null)
    setTotals(null)
    setProblem('')
  }
  async function review() {
    setBusy(true)
    setProblem('')
    try {
      const result = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'yahooArchive', from, through, cursorAt: next?.at, cursorId: next?.id }),
      })
      const body = await result.json()
      if (!result.ok) throw new Error(body.error ? words(body.error) : m.yahooFailed)
      setTotals((previous) => ({
        priced: (previous?.priced ?? 0) + body.priced,
        alreadyReviewed: (previous?.alreadyReviewed ?? 0) + body.alreadyReviewed,
        unverified: (previous?.unverified ?? 0) + body.unverified,
        unpriced: (previous?.unpriced ?? 0) + body.unpriced,
        failed: (previous?.failed ?? 0) + body.failed,
      }))
      setNext(body.next)
      if (body.priced > 0) onReviewed()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : m.yahooFailed)
    } finally { setBusy(false) }
  }
  return <details>
    <summary>{m.yahooTitle}</summary>
    <p>{m.yahooIntro}</p>
    <form onSubmit={(event) => { event.preventDefault(); void review() }}>
      <label>{m.yahooFrom} <input type="date" required max={through} value={from}
        disabled={busy} onChange={(event) => { setFrom(event.target.value); reset() }} /></label>
      <label>{m.yahooThrough} <input type="date" required max={today} min={from} value={through}
        disabled={busy} onChange={(event) => { setThrough(event.target.value); reset() }} /></label>
      <button type="submit" className="af-btn" disabled={busy || !!totals && !next}>
        {busy ? m.yahooReviewing : next ? m.yahooNext : m.yahooReview}
      </button>
      {totals && <button type="button" className="af-btn af-btn--ghost" disabled={busy} onClick={reset}>{m.yahooStartOver}</button>}
    </form>
    {problem && <p role="alert">{problem}</p>}
    {totals && <p role="status">{m.yahooTotals(totals)}
      {!next && ' ' + m.yahooEnd}</p>}
  </details>
}

function PositionScenarios({ endpoint }: { endpoint: string }) {
  const m = useMessages(commissionerOperationsMessages)
  const [result, setResult] = useState<Awaited<ReturnType<typeof readParityPositionReplay>> | undefined>(undefined)
  const [selected, setSelected] = useState('')
  const [adjustment, setAdjustment] = useState(10)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const option = result?.options.find(({ position }) => position === selected)
  async function run() {
    setBusy(true)
    setError(false)
    try {
      const response = await fetch(endpoint + '?panel=positionReplay&adjustment=' + adjustment, { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const value: typeof result = await response.json()
      setResult(value)
      setSelected((previous) => value?.options.some(({ position }) => position === previous) ? previous : value?.options[0]?.position ?? '')
    } catch { setError(true) } finally { setBusy(false) }
  }
  return <details>
    <summary>{m.positionTitle}</summary>
    <p>{m.positionIntro}</p>
    <form onSubmit={(event) => { event.preventDefault(); void run() }}>
      <label>{m.positionChange} <input type="number" min={-25} max={25} step={1} required value={Number.isNaN(adjustment) ? '' : adjustment}
        onChange={(event) => { setAdjustment(event.target.valueAsNumber); setResult(undefined) }} /></label>
      <button type="submit" className="af-btn af-btn--ghost" disabled={busy || !Number.isInteger(adjustment) || adjustment === 0}>
        {busy ? m.positionReplaying : m.positionReplay}
      </button>
    </form>
    {error && <p role="status">{m.positionFailed}</p>}
    {result === null && <p>{m.positionTooFew}</p>}
    {result && <p>{m.positionPeriods(result.weeks, result.season, (result.adjustment > 0 ? '+' : '') + result.adjustment)}</p>}
    {result && <label>{m.position} <select value={selected} onChange={(event) => setSelected(event.target.value)}>
      {result.options.map(({ position }) => <option key={position}>{position}</option>)}
    </select></label>}
    {option?.matchup && <CommissionerValueComparison label={m.positionGap} values={[
      { label: m.recorded, value: option.matchup.before }, { label: m.replayed, value: option.matchup.after },
    ]} />}
    {option?.matchup && <p>{m.positionResult(option.matchup.changed, option.matchup.before, option.matchup.after)}</p>}
    {result?.mode === 'elimination' && option && <p>{option.possibleBottomChanges.length ? m.lowestChanges(option.possibleBottomChanges.join(', ')) : m.lowestSame}</p>}
    {option && <ul>{option.teams.map((team) => <li key={team.id}>{m.positionTeam(team.name, team.before, team.after, (team.points > 0 ? '+' : '') + team.points)}</li>)}</ul>}
  </details>
}

function WorkbookPublication({ endpoint }: { endpoint: string }) {
  const m = useMessages(commissionerOperationsMessages)
  const words = useCommissionerWords()
  const [state, setState] = useState<{ available: boolean; enabled: boolean; authorized: boolean; lastPublishedAt: string | null } | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch(endpoint + '?panel=workbookPublication', { cache: 'no-store', signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (!controller.signal.aborted) setState(data) })
      .catch(() => undefined)
    return () => controller.abort()
  }, [endpoint])
  if (!state?.available) return null
  const publication = state
  async function save(enabled?: boolean) {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'workbookPublication', enabled }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ? words(result.error) : m.publishFailed)
      if (enabled !== undefined) setState({ ...publication, enabled })
      else {
        setState({ ...publication, lastPublishedAt: new Date().toISOString() })
        setMessage(m.publishVerified(result.rows))
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : m.publishFailed)
    } finally { setBusy(false) }
  }
  return <details>
    <summary>{m.publishTitle}</summary>
    <p>{m.publishIntro}</p>
    {!publication.authorized && <p>{m.publishNeedsAccess}</p>}
    <label><input type="checkbox" checked={publication.enabled} disabled={busy || (!publication.authorized && !publication.enabled)}
      onChange={(event) => void save(event.target.checked)} /> {m.publishSchedule}</label>
    <button type="button" className="af-btn af-btn--ghost" disabled={busy || !publication.enabled || !publication.authorized} onClick={() => void save()}>{m.publishNow}</button>
    {publication.lastPublishedAt && <p>{m.lastVerified(new Date(publication.lastPublishedAt).toLocaleString(getAppIntlLocale()))}</p>}
    <p role="status">{message}</p>
  </details>
}

function WorkbookOverview({ endpoint, lastReadAt }: { endpoint: string; lastReadAt?: string | null }) {
  const m = useMessages(commissionerOperationsMessages)
  const words = useCommissionerWords()
  const [data, setData] = useState<{ readAt: string; mappedRows: number; omittedRows: number; tab: string; rows: Array<{ leagueId: string; leagueName: string | null; title: string; value: string; updated: string | null }> } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function refresh() {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint + '?panel=workbook', { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      setData(result)
    } catch (problem) {
      setError(problem instanceof Error && problem.message ? words(problem.message) : m.workbookFailed)
    } finally { setBusy(false) }
  }
  return <details>
    <summary>{m.workbookTitle}</summary>
    {!data && lastReadAt && <p>{m.lastRead(new Date(lastReadAt).toLocaleString(getAppIntlLocale()))}</p>}
    <button type="button" className="af-btn af-btn--ghost" disabled={busy} onClick={() => void refresh()}>{busy ? m.workbookReading : m.workbookRefresh}</button>
    {error && <p role="status">{error}</p>}
    {data && <><p>{data.tab} · {m.lastRead(new Date(data.readAt).toLocaleString(getAppIntlLocale()))}</p>
      <p>{m.workbookRows(data.mappedRows, data.omittedRows, data.rows.length)}</p>
      {data.rows.length ? <ul>{data.rows.map((row, i) => <li key={row.leagueId + ':' + i}>{row.leagueName ? row.leagueName + ' · ' : ''}{row.title} · {row.value}{row.updated ? ' · ' + m.workbookUpdated(row.updated) : ''}</li>)}</ul>
        : <p>{m.workbookEmpty}</p>}</>}
  </details>
}
