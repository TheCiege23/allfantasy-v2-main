'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import type { IntegrityCoverage } from '@/lib/integrity/coverage'
import type { YahooArchiveCursor } from '@/lib/integrity/scanImportedTrades'
import type { readCommissionerAutomationStatus } from '@/lib/core-app/commissioner/automationStatus'
import { CommissionerValueComparison } from './CommissionerValueComparison'
import type { readActivityCalendar } from '@/lib/core-app/commissioner/activityCalendarReads'
import { commissionerHubHref } from '@/lib/core-app/commissioner/hubLinks'
import type { readConnectedWorkspace } from '@/lib/core-app/commissioner/connectedWorkspace'
import type { readParityPositionReplay, readParityWorkflow } from '@/lib/core-app/commissioner/parityWorkflowService'
import { AdvancementPanel } from '@/app/tournament-hub/[tournamentId]/AdvancementPanel'
import { ZombieUniverseRenewalPanel } from '@/components/zombie/ZombieUniverseRenewalPanel'

type Panel = 'activity' | 'connected' | 'parity' | 'integrity' | 'automationStatus'
type Panels = {
  activity: NonNullable<Awaited<ReturnType<typeof readActivityCalendar>>> & { canEditPolicy?: boolean; canRecordContact?: boolean }
  connected: NonNullable<Awaited<ReturnType<typeof readConnectedWorkspace>>>
  parity: NonNullable<Awaited<ReturnType<typeof readParityWorkflow>>>
  automationStatus: Awaited<ReturnType<typeof readCommissionerAutomationStatus>>
  integrity: { supported: boolean; lastScanAt?: string | null; coverage?: IntegrityCoverage | null; yahooArchive?: boolean }
}
const LABELS = { activity: 'Activity calendar', connected: 'Connected leagues', parity: 'Improve competitive balance', integrity: 'Transaction patterns', automationStatus: 'Automation status' } as const
const PANEL_IDS: Record<Panel, string> = { activity: 'ch-activity-calendar', connected: 'ch-connected-leagues', parity: 'ch-parity', integrity: 'ch-transaction-patterns', automationStatus: 'ch-automation-status' }
const DECISIONS = { waiting: 'Approved. Applies before the target season starts.', poll: 'Voting is open in league chat.', declined: 'The league keeps its current rule this season.', applied: 'The league median game is enabled.', expired: 'The target season already began or the rule can no longer apply.' }

export function HubOperations<P extends Panel>({ leagueId, panel, onUpdated }: { leagueId: string; panel: P; onUpdated?: () => void }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reload, setReload] = useState(0)
  const [replayId, setReplayId] = useState('')
  const [data, setData] = useState<Panels[P] | null>(null)
  const [problem, setProblem] = useState('')
  const [paid, setPaid] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const endpoint = '/api/leagues/' + encodeURIComponent(leagueId) + '/commissioner-operations'

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setProblem('')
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
        if (!controller.signal.aborted) setProblem('Could not load this section.')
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
        setNote(typeof result.error === 'string' ? result.error : 'Could not save this action.')
        return
      }
      if (body.action === 'scan') {
        setNote(result.supported
          ? [result.transfers + ' player transfers', result.releasesAndClaims + ' releases or claims', result.written + ' new flags',
            ...(typeof result.valued === 'number' ? [result.valued + ' Yahoo trades valued'] : []),
            ...(result.valuationUnavailable ? ['Yahoo trade valuation unavailable'] : [])].join(' · ')
          : 'This provider has no verified scan coverage here.')
      } else {
        setNote('Saved.')
        if (panel === 'parity') setReplayId('')
      }
      refresh()
    } catch {
      setNote('Could not save this action.')
    } finally {
      setBusy(false)
    }
  }

  let content: ReactNode = <p className="af-ch-muted" role="status">Loading…</p>
  if (paid) content = <p>Available with AF Commissioner and AF Supreme. <Link href="/pricing">View plans</Link></p>
  else if (problem) content = <p role="status">{problem} <button className="af-btn af-btn--ghost" onClick={() => setReload((value) => value + 1)}>Retry</button></p>
  else if (data && panel === 'activity') content = <Activity data={data as Panels['activity']} busy={busy} act={act} />
  else if (data && panel === 'connected') content = <Connections data={data as Panels['connected']} busy={busy} endpoint={endpoint} act={act} />
  else if (data && panel === 'parity') content = <Parity data={data as Panels['parity']} busy={busy} act={(action, id) => void act({ action, id })}
    selectReplay={(id) => { setData(null); setReplayId(id) }} />
  else if (data && panel === 'automationStatus') {
    const names: Record<string, string> = { parity: 'League rule settlement', storylines: 'Storyline auto-post', integrity: 'Integrity scan' }
    const statuses: Record<string, string> = { success: 'Complete', partial: 'Needs attention', failed: 'Failed', running: 'Running' }
    const { scheduler, parity, storylines, integrity } = data as Panels['automationStatus']
    const date = (value: Date | string) => <time dateTime={String(value)}>{new Date(value).toLocaleString(getAppIntlLocale())}</time>
    content = <>
      <ul>
        <li><strong>Rule decisions</strong> · {parity ? <>{parity.state === 'applied' ? 'Rule change applied.' : DECISIONS[parity.state]} {parity.season}{parity.state === 'poll' && parity.closesAt && <> · Closes {date(parity.closesAt)}</>}</> : 'No decision recorded for this league'}</li>
        <li><strong>Storylines</strong> · {storylines.paused ? 'Paused across AllFantasy' : storylines.weekly && storylines.offseason
          ? 'Weekly and offseason on' : storylines.weekly ? 'Weekly on' : storylines.offseason ? 'Offseason on' : 'Auto-post off'}
          {storylines.lastPost ? <> · Last posted {date(storylines.lastPost.createdAt)}</> : ' · No automatic post yet'}</li>
        <li><strong>Transaction patterns</strong> · {integrity.enabled ? 'Monitoring on' : 'Monitoring off'}
          {integrity.lastScan ? <> · Last scanned {date(integrity.lastScan)}{integrity.newFlags != null && <> · {integrity.newFlags} new flags</>}</> : ' · No scan recorded yet'}</li>
      </ul>
      <details><summary>Platform scheduler</summary>
        <ul>{scheduler.map(({ phase, last }) => <li key={phase}>
          <strong>{names[phase] ?? phase}</strong> · {last ? <>{statuses[last.status] ?? last.status} · {date(last.completedAt ?? last.startedAt)}
            {last.budgetStopped && ' · More work queued for a later run'}</> : 'No run recorded'}
        </li>)}</ul>
      </details>
    </>
  }
  else if (data && panel === 'integrity') {
    const { coverage, supported, lastScanAt, yahooArchive } = data as Panels['integrity']
    const labels = { unsupported: 'Unavailable for this data source', disabled: 'Monitoring off', never_scanned: 'Waiting for a first scan', scanned: 'Scan recorded' }
    content = <>
    {coverage && <p>Trade review · {labels[coverage.collusion.status]}<br />Lineup review · {labels[coverage.tanking.status]}</p>}
    {supported ? <>
    <p>Check completed transactions for repeat player transfers and waiver handoffs. Flags go to Needs you for review.</p>
    {lastScanAt && <p className="af-ch-muted">Last transaction scan {lastScanAt.slice(0, 10)}</p>}
    <button type="button" className="af-btn af-btn--ghost" disabled={busy} onClick={() => void act({ action: 'scan' })}>{busy ? 'Scanning…' : 'Scan transactions'}</button>
    </> : <p>This provider has no verified transaction coverage for this scan.</p>}
    {yahooArchive && <YahooArchive endpoint={endpoint} onReviewed={refresh} />}
    </>
  }

  return <details id={PANEL_IDS[panel]} className="af-ch-operations" onToggle={(event) => setOpen(event.currentTarget.open)} data-testid={'hub-operations-' + panel}>
    <summary>{LABELS[panel]}</summary>
    {open && <div className="af-ch-operations-body">{content}{data && panel === 'parity' && <PositionScenarios endpoint={endpoint} />}{note && <p role="status">{note}</p>}</div>}
  </details>
}

function Activity({ data, busy, act }: { data: Panels['activity']; busy: boolean; act: (body: Record<string, string | number>) => Promise<void> }) {
  return <>
    <p>{data.source} · dates in UTC · last 12 months</p>
    <p>{data.coverageNote ?? (data.inactivityDays > 0 ? 'Follow-up threshold: more than ' + data.inactivityDays + ' days without a recorded action.' : 'Inactivity follow-ups are paused for this phase.')}</p>
    {data.through && <p className="af-ch-muted">Data through <time dateTime={data.through}>{data.through.slice(0, 10)}</time></p>}
    {data.policy && data.canEditPolicy && <details><summary>Inactivity windows</summary>
      <form key={data.policy.inSeasonDays + ':' + data.policy.offseasonDays} onSubmit={(event) => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        void act({ action: 'activityPolicy', inSeasonDays: Number(fields.get('inSeasonDays')), offseasonDays: Number(fields.get('offseasonDays')) })
      }}>
        <label>In-season days <input name="inSeasonDays" type="number" min={1} max={180} defaultValue={data.policy.inSeasonDays} required /></label>
        <label>Offseason days <input name="offseasonDays" type="number" min={0} max={180} defaultValue={data.policy.offseasonDays} required /></label>
        <p>Set offseason to 0 to pause follow-ups.</p>
        <button type="submit" className="af-btn af-btn--ghost" disabled={busy}>Save inactivity windows</button>
      </form>
    </details>}
    {data.rows.length === 0 && <p>Manager activity will appear once teams are claimed and their records are available.</p>}
    {data.rows.map((row) => <details key={row.id}>
      <summary><strong>{row.name}</strong> · {row.activeDays.length} active days · {row.activeWeeks.length} active weeks · {Object.keys(row.months).length} active months</summary>
      <p>{row.last ? 'Last recorded action ' + row.last + ' · ' + row.daysSinceLast + ' days ago' : 'No confirmed action for this manager.'}
        {row.state === 'stale' ? ' · Provider data needs a refresh' : row.outstanding ? ' · Follow up' : row.state === 'unverified' ? ' · Activity unknown' : ''}</p>
      {row.contact && <p>Contact recorded by {row.contact.by} on {row.contact.at.slice(0, 10)}</p>}
      {row.followUp && data.canRecordContact && <button type="button" className="af-btn af-btn--ghost" disabled={busy}
        onClick={() => void act({ action: 'managerContact', id: row.id })}>Record contact</button>}
      {Object.entries(row.months).map(([month, days]) => <details key={month}>
        <summary>{month} · {days.length} active days</summary><p>{days.map((day) => day.slice(8)).join(', ')}</p>
      </details>)}
      {row.activeWeeks.length > 0 && <details><summary>Active weeks (starting Monday)</summary><p>{row.activeWeeks.join(', ')}</p></details>}
    </details>)}
  </>
}

function Connections({ data, endpoint, act, busy }: { data: Panels['connected']; endpoint: string; act: (body: Record<string, string | number>) => Promise<void>; busy: boolean }) {
  const specialty = data.specialty
  return <>
    {!data.groups.length && <p>{data.developmentLeague ? 'Link related Devy or Campus to Canton leagues to manage their prospect transitions together.' : 'Connect leagues to see their open commissioner work here.'}</p>}
    {data.deadlines?.length > 0 && <section aria-label="Upcoming deadlines in connected leagues" className="af-ch-follow-up">
      <h4>Upcoming across leagues</h4>
      <ul className="af-ch-signal-list">{data.deadlines.map((deadline) => <li key={deadline.id}>
        <Link href={deadline.href}>{deadline.title}</Link>
        <span>{deadline.league} · <time dateTime={deadline.at}>{new Date(deadline.at).toLocaleString(getAppIntlLocale(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}</time></span>
      </li>)}</ul>
    </section>}
    <p><Link href="/commissioner-os/networks">Manage league groups</Link></p>
    {data.groups.map((group) => <section key={group.key}><h4>{group.label}</h4>
      <div className="af-ch-heatmap" role="region" aria-label={group.label} tabIndex={0}>
        <table><thead><tr><th scope="col">League</th><th scope="col">Needs you</th><th scope="col">Next task due</th></tr></thead>
          <tbody>{group.members.map((league) => <tr key={league.id}>
            {/* Tournament feeder leagues are excluded from the cross-league picker. */}
            <th scope="row"><Link href={group.key === 'tournament' ? commissionerHubHref(league.id) : '/core/commissioner?league=' + encodeURIComponent(league.id)}>{league.name || 'League'}</Link></th>
            <td>{league.next ? <Link href={league.next}>{league.pending} to review</Link> : league.competitionClosed ? 'Competition finished' : data.partial ? 'Unavailable' : 'Clear'}{' · '}<Link href={'/league/' + encodeURIComponent(league.id) + '?view=tracker'}>Tracker</Link></td>
            <td>{league.nextDue ? <time dateTime={league.nextDue}>{new Date(league.nextDue).toLocaleDateString(getAppIntlLocale())}</time> : '—'}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>)}
    {data.partial && <p>Some connected alerts could not be read.</p>}
    {data.queue.length > 0 && <section><h4>Needs you across leagues</h4><ul>
      {data.queue.map((task) => <li key={task.id}><Link href={task.href}>{task.league} · {task.title}</Link>
        {task.canComplete && <button type="button" className="af-btn af-btn--ghost" disabled={busy}
          onClick={() => void act({ action: 'connectedTask', id: task.id })}>Mark complete</button>}</li>)}
    </ul></section>}

    {specialty?.exile && <details>
      <summary>Exile Island returns</summary>
      <p>Scheduled return in period {specialty.exile.week} · {specialty.exile.tokens} tokens required{specialty.exile.resolved ? ' · Resolved' : ''}</p>
      <ul>{specialty.exile.moves.map((move, index) => <li key={index}>{move.name} · Period {move.week ?? 'unknown'} · {move.move}</li>)}</ul>
      {specialty.exile.ready && <button type="button" className="af-btn" disabled={busy}
        onClick={() => void act({ action: 'exileReturn', targetLeague: specialty.exile!.leagueId })}>Resolve scheduled return</button>}
    </details>}
    {specialty && specialty.developmentLeagues.length > 0 && <details>
      <summary>Prospect transitions and rollover{specialty.prospects.length ? ' · ' + specialty.prospects.length + ' to review' : ''}</summary>
      {specialty.prospects.map((prospect) => <div key={prospect.id}>
        <p>{prospect.kind === 'devy' ? 'Devy' : 'Campus-to-Canton'} · {prospect.playerName} · {prospect.year} pro entry</p>
        {prospect.writable && <div className="af-ch-operations-actions">
          <button type="button" className="af-btn" disabled={busy} onClick={() => void act({ action: 'prospectApprove', id: prospect.id, targetLeague: prospect.leagueId })}>Move to pro bench</button>
          <button type="button" className="af-btn af-btn--ghost" disabled={busy} onClick={() => void act({ action: 'prospectReject', id: prospect.id, targetLeague: prospect.leagueId })}>Reject</button>
        </div>}
      </div>)}
      {!specialty.prospects.length && <p>No prospect transitions need review.</p>}
      {specialty.developmentLeagues.map((league) => <p key={league.leagueId}><Link href={'/core/commissioner?league=' + encodeURIComponent(league.leagueId) + '#ch-rollover'}>{league.kind} · {league.season} season rollover</Link></p>)}
    </details>}
    {data.tournamentId && <details><summary>Review tournament advancement</summary><AdvancementPanel tournamentId={data.tournamentId} /></details>}
    {data.zombieRenewal && <details><summary>Review Zombie promotions and renewal</summary><ZombieUniverseRenewalPanel {...data.zombieRenewal} /></details>}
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
      <label>Road to Glory Google Sheet <input name="sheet" maxLength={300} key={data.workbook ?? ''} defaultValue={data.workbook ?? ''} /></label>
      <details key={JSON.stringify(data.workbookLayout)}><summary>Map an existing sheet tab</summary>
        <label>Tab name <input name="tab" maxLength={100} defaultValue={data.workbookLayout?.tab ?? 'Commissioner Hub'} required /></label>
        <label>First data row <input name="firstRow" type="number" min={1} max={1000} defaultValue={data.workbookLayout?.firstRow ?? 2} required /></label>
        <label>Rows to read <input name="rowCount" type="number" min={1} max={1000} defaultValue={data.workbookLayout?.rowCount ?? 200} required /></label>
        <label>League IDs in the sheet <select name="sourcePlatform" defaultValue={data.workbookLayout?.sourcePlatform ?? ''}>
          <option value="">AllFantasy</option><option value="fantrax">Fantrax</option><option value="sleeper">Sleeper</option>
          <option value="espn">ESPN</option><option value="yahoo">Yahoo</option><option value="mfl">MFL</option>
        </select></label>
        <label>Columns for league ID, label, value, and optional update date <input name="columns" maxLength={12} defaultValue={data.workbookLayout?.columns ?? 'ABCD'} required /></label>
      </details>
      <button className="af-btn af-btn--ghost" type="submit" disabled={busy}>Save connection</button>
      <button className="af-btn af-btn--ghost" type="submit" name="layoutPreset" value="rtg" disabled={busy}>Save with Road to Glory layout</button>
      <p className="af-ch-muted">For paired imports under the same owner, save the workbook once to connect both sides.</p>
    </form>}
    {data.workbook && data.canEditWorkbook && <WorkbookPublication endpoint={endpoint} />}
    {data.workbook && <WorkbookOverview key={data.workbook + JSON.stringify(data.workbookLayout)} endpoint={endpoint} lastReadAt={data.workbookLastReadAt} />}
  </>
}

function Parity({ data, busy, act, selectReplay }: { data: Panels['parity']; busy: boolean; act: (action: string, id: string) => void; selectReplay: (id: string) => void }) {
  const decision = data.decision
  const closed = decision?.state === 'poll' && !!decision.pollClosesAt && Date.parse(decision.pollClosesAt) <= Date.now()
  const advice = data.recommendation
  const replay = data.scoringReplay
  const changes = replay?.teams.filter((team) => team.before !== team.after).sort((a, b) => Math.abs(b.before - b.after) - Math.abs(a.before - a.after)) ?? []
  const canOffer = (offer: { id: string; targetSeason: number } | null | undefined) => offer &&
    !['waiting', 'poll'].includes(decision?.state ?? '') && decision?.id !== offer.id
  return <>
    {decision && <p className="af-ch-signal" data-tone={decision.state === 'poll' ? 'warn' : undefined} role="status">{decision.state === 'applied' && decision.label !== 'League median game' ? 'Scoring change applied.' : DECISIONS[decision.state]} {decision.pollClosesAt && decision.state === 'poll' ? 'Voting closes ' + new Date(decision.pollClosesAt).toLocaleString(getAppIntlLocale()) + '.' : ''}</p>}
    {decision && closed && data.canDecide && !decision.canRecover && <button type="button" className="af-btn" disabled={busy} onClick={() => act('finishParity', decision.id)}>Process closed vote</button>}
    {decision?.canRecover && <button type="button" className="af-btn" disabled={busy} onClick={() => act('recoverParity', decision.id)}>Take over this proposal</button>}
    {advice && canOffer(advice) ? <>
      <h4>Add the league median game for {advice.targetSeason}</h4>
      <p>Replaying {advice.weeks} completed weeks from {advice.evidenceSeason}, win percentage was {advice.headGap} points away from the all-play benchmark on average. Adding a median result would bring that to {advice.medianGap} points.</p>
      <p>All-play compares each weekly score with every other score. This replay holds scores and lineups fixed.</p>
      {data.canDecide && <div className="af-ch-operations-actions">
        <button className="af-btn" disabled={busy} onClick={() => act('accept', advice.id)}>Accept</button>
        <button className="af-btn af-btn--ghost" disabled={busy} onClick={() => act('decline', advice.id)}>Decline for this season</button>
        <button className="af-btn af-btn--ghost" disabled={busy} onClick={() => act('poll', advice.id)}>Poll the league</button>
      </div>}
    </> : !decision && !replay && !data.providerAdvice && <p>{data.supported ? 'No median-game recommendation is supported by the completed results yet.' : 'Median-game recommendations apply to AllFantasy head-to-head points leagues.'}</p>}
    {data.providerAdvice && <section>
      <h4>Median-game replay</h4>
      <p>{data.providerAdvice.weeks} complete weeks from {data.providerAdvice.season} moved the average gap from {data.providerAdvice.headGap} to {data.providerAdvice.medianGap} percentage points versus all-play.</p>
      <p>Use these results to discuss a rule on {String(data.providerAdvice.provider).toUpperCase()}. The provider manages its league rules.</p>
    </section>}
    {replay && canOffer(replay) && <section>
      {replay.choices.length > 1 && <label>Compare a scoring proposal <select value={replay.id} disabled={busy}
        onChange={(event) => selectReplay(event.target.value)}>
        {replay.choices.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
      </select></label>}
      <h4>{replay.label} for {replay.targetSeason}</h4>
      <CommissionerValueComparison label="Competition gap before and after the proposed rule" values={[
        { label: 'Current gap', value: replay.beforeSpread }, { label: 'With proposal', value: replay.afterSpread },
      ]} />
      <p>Replayed {replay.weeks} completed periods from {replay.evidenceSeason}. The gap between first and last narrowed from {replay.beforeSpread} to {replay.afterSpread} {replay.rule.kind === 'roto' ? 'rank points per category' : 'win percentage points'}.</p>
      {replay.changedResults != null && <p>{replay.changedResults} of {replay.games} matchup results changed. The replay holds lineups fixed.</p>}
      {replay.changedGames.length > 0 && <details><summary>See changed matchups</summary><ul>
        {replay.changedGames.map((game, index) => <li key={game.week + ':' + index}>Week {game.week} · {game.homeName} vs {game.awayName} · {game.before.join('–')} → {game.after.join('–')}</li>)}
      </ul></details>}
      {changes.length > 0 && <ul className="af-ch-signal-list" aria-label="Largest changes in projected standings">
        {changes.slice(0, 3).map((team) => <li key={team.team}>
          <strong>{team.name}</strong><span>{team.before > team.after ? 'Gains' : 'Drops'} {Math.abs(team.before - team.after)} {Math.abs(team.before - team.after) === 1 ? 'place' : 'places'} · Rank {team.before} → {team.after}</span>
        </li>)}
      </ul>}
      {replay.teams.length > 0 && <details><summary>See standings changes</summary><ul>
        {replay.teams.map((team) => <li key={team.team}>{team.name} · Rank {team.before} → {team.after} · {team.change > 0 ? '+' : ''}{team.change} {replay.rule.kind === 'roto' ? 'points per category' : 'win percentage points'}</li>)}
      </ul></details>}
      {data.canDecide && <div className="af-ch-operations-actions">
        <button className="af-btn" disabled={busy} onClick={() => act('accept', replay.id)}>Accept scoring change</button>
        <button className="af-btn af-btn--ghost" disabled={busy} onClick={() => act('decline', replay.id)}>Decline scoring change</button>
        <button className="af-btn af-btn--ghost" disabled={busy} onClick={() => act('poll', replay.id)}>Poll on scoring change</button>
      </div>}
    </section>}
  </>
}


function YahooArchive({ endpoint, onReviewed }: { endpoint: string; onReviewed: () => void }) {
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
      if (!result.ok) throw new Error(body.error || 'Could not review the archive.')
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
      setProblem(error instanceof Error ? error.message : 'Could not review the archive.')
    } finally { setBusy(false) }
  }
  return <details>
    <summary>Review older Yahoo trades</summary>
    <p>Choose up to one year of imported history. New flags go to Needs you for review.</p>
    <form onSubmit={(event) => { event.preventDefault(); void review() }}>
      <label>From <input type="date" required max={through} value={from}
        disabled={busy} onChange={(event) => { setFrom(event.target.value); reset() }} /></label>
      <label>Through <input type="date" required max={today} min={from} value={through}
        disabled={busy} onChange={(event) => { setThrough(event.target.value); reset() }} /></label>
      <button type="submit" className="af-btn" disabled={busy || !!totals && !next}>
        {busy ? 'Reviewing…' : next ? 'Review next batch' : 'Review archived trades'}
      </button>
      {totals && <button type="button" className="af-btn af-btn--ghost" disabled={busy} onClick={reset}>Start over</button>}
    </form>
    {problem && <p role="alert">{problem}</p>}
    {totals && <p role="status">{totals.priced} graded · {totals.alreadyReviewed} previously reviewed · {totals.unverified} awaiting verified trade records · {totals.unpriced} awaiting player values · {totals.failed} could not be reviewed.
      {!next && ' End of the selected date range.'}</p>}
  </details>
}

function PositionScenarios({ endpoint }: { endpoint: string }) {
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
    <summary>Try a position scoring change</summary>
    <p>Compare a percentage change to one position’s recorded starter points with lineups and rosters held fixed. Available scoring proposals above replay changes the league can apply.</p>
    <form onSubmit={(event) => { event.preventDefault(); void run() }}>
      <label>Change in points (%) <input type="number" min={-25} max={25} step={1} required value={Number.isNaN(adjustment) ? '' : adjustment}
        onChange={(event) => { setAdjustment(event.target.valueAsNumber); setResult(undefined) }} /></label>
      <button type="submit" className="af-btn af-btn--ghost" disabled={busy || !Number.isInteger(adjustment) || adjustment === 0}>
        {busy ? 'Replaying…' : 'Replay archived scores'}
      </button>
    </form>
    {error && <p role="status">Could not read archived scores. Try again.</p>}
    {result === null && <p>There are fewer than three fully matched periods of position and scoring data for this comparison.</p>}
    {result && <p>{result.weeks} completed periods from {result.season} · {result.adjustment > 0 ? '+' : ''}{result.adjustment}%.</p>}
    {result && <label>Position <select value={selected} onChange={(event) => setSelected(event.target.value)}>
      {result.options.map(({ position }) => <option key={position}>{position}</option>)}
    </select></label>}
    {option?.matchup && <CommissionerValueComparison label="Win percentage gap in the position replay" values={[
      { label: 'Recorded', value: option.matchup.before }, { label: 'Replayed', value: option.matchup.after },
    ]} />}
    {option?.matchup && <p>{option.matchup.changed} matchup results changed. The win-percentage gap goes from {option.matchup.before} to {option.matchup.after} points.</p>}
    {result?.mode === 'elimination' && option && <p>{option.possibleBottomChanges.length ? 'The lowest score changes in periods ' + option.possibleBottomChanges.join(', ') + '.' : 'No outright lowest score changes in the replay.'}</p>}
    {option && <ul>{option.teams.map((team) => <li key={team.id}>{team.name} · Total points rank {team.before} → {team.after} · {team.points > 0 ? '+' : ''}{team.points} points</li>)}</ul>}
  </details>
}

function WorkbookPublication({ endpoint }: { endpoint: string }) {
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
      if (!response.ok) throw new Error(result.error)
      if (enabled !== undefined) setState({ ...publication, enabled })
      else {
        setState({ ...publication, lastPublishedAt: new Date().toISOString() })
        setMessage(`Verified ${result.rows} teams in the workbook.`)
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not publish standings.')
    } finally { setBusy(false) }
  }
  return <details>
    <summary>Publish Pro and College standings</summary>
    <p>AllFantasy publishes into its own standings tab and keeps the workbook’s existing tabs available.</p>
    {!publication.authorized && <p>This destination needs edit access for the publishing service account and approval in the app configuration.</p>}
    <label><input type="checkbox" checked={publication.enabled} disabled={busy || (!publication.authorized && !publication.enabled)}
      onChange={(event) => void save(event.target.checked)} /> Publish on the standings schedule</label>
    <button type="button" className="af-btn af-btn--ghost" disabled={busy || !publication.enabled || !publication.authorized} onClick={() => void save()}>Publish now</button>
    {publication.lastPublishedAt && <p>Last verified {new Date(publication.lastPublishedAt).toLocaleString(getAppIntlLocale())}</p>}
    <p role="status">{message}</p>
  </details>
}

function WorkbookOverview({ endpoint, lastReadAt }: { endpoint: string; lastReadAt?: string | null }) {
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
      setError(problem instanceof Error && problem.message ? problem.message : 'Could not read the workbook.')
    } finally { setBusy(false) }
  }
  return <details>
    <summary>Workbook standings and deadlines</summary>
    {!data && lastReadAt && <p>Last successful read {new Date(lastReadAt).toLocaleString(getAppIntlLocale())}</p>}
    <button type="button" className="af-btn af-btn--ghost" disabled={busy} onClick={() => void refresh()}>{busy ? 'Reading workbook…' : 'Refresh workbook'}</button>
    {error && <p role="status">{error}</p>}
    {data && <><p>{data.tab} · Last successful read {new Date(data.readAt).toLocaleString(getAppIntlLocale())}</p>
      <p>{data.mappedRows} rows matched your leagues{data.omittedRows ? ' · ' + data.omittedRows + ' other or incomplete rows omitted' : ''}{data.rows.length < data.mappedRows ? ' · Showing ' + data.rows.length : ''}.</p>
      {data.rows.length ? <ul>{data.rows.map((row, i) => <li key={row.leagueId + ':' + i}>{row.leagueName ? row.leagueName + ' · ' : ''}{row.title} · {row.value}{row.updated ? ' · Updated ' + row.updated : ''}</li>)}</ul>
        : <p>There are no standings or deadlines for the connected leagues.</p>}</>}
  </details>
}
