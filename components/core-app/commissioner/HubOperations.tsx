'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import type { IntegrityCoverage } from '@/lib/integrity/coverage'
import type { readActivityCalendar } from '@/lib/core-app/commissioner/activityCalendarReads'
import type { readConnectedWorkspace } from '@/lib/core-app/commissioner/connectedWorkspace'
import type { readParityPositionReplay, readParityWorkflow } from '@/lib/core-app/commissioner/parityWorkflowService'
import { AdvancementPanel } from '@/app/tournament-hub/[tournamentId]/AdvancementPanel'
import { ZombieUniverseRenewalPanel } from '@/components/zombie/ZombieUniverseRenewalPanel'

type Panel = 'activity' | 'connected' | 'parity' | 'integrity'
type Panels = {
  activity: NonNullable<Awaited<ReturnType<typeof readActivityCalendar>>> & { canEditPolicy?: boolean; canRecordContact?: boolean }
  connected: NonNullable<Awaited<ReturnType<typeof readConnectedWorkspace>>>
  parity: NonNullable<Awaited<ReturnType<typeof readParityWorkflow>>>
  integrity: { supported: boolean; lastScanAt?: string | null; coverage?: IntegrityCoverage | null }
}
const LABELS = { activity: 'Activity calendar', connected: 'Connected leagues', parity: 'Improve competitive balance', integrity: 'Transaction patterns' } as const
const DECISIONS = { waiting: 'Approved. Applies before the target season starts.', poll: 'Voting is open in league chat.', declined: 'The league keeps its current rule this season.', applied: 'The league median game is enabled.', expired: 'The target season already began or the rule can no longer apply.' }

export function HubOperations<P extends Panel>({ leagueId, panel }: { leagueId: string; panel: P }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reload, setReload] = useState(0)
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
        const response = await fetch(endpoint + '?panel=' + panel, { cache: 'no-store', signal: controller.signal })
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
  }, [endpoint, open, panel, reload])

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
        setReload((value) => value + 1)
        router.refresh()
      } else {
        setNote('Saved.')
        setReload((value) => value + 1)
      }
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
  else if (data && panel === 'parity') content = <Parity data={data as Panels['parity']} busy={busy} act={(action, id) => void act({ action, id })} />
  else if (data && panel === 'integrity') {
    const { coverage, supported, lastScanAt } = data as Panels['integrity']
    const labels = { unsupported: 'Unavailable for this data source', disabled: 'Monitoring off', never_scanned: 'Waiting for a first scan', scanned: 'Scan recorded' }
    content = <>
    {coverage && <p>Trade review · {labels[coverage.collusion.status]}<br />Lineup review · {labels[coverage.tanking.status]}</p>}
    {supported ? <>
    <p>Check completed transactions for repeat player transfers and waiver handoffs. Flags go to Needs you for review.</p>
    {lastScanAt && <p className="af-ch-muted">Last transaction scan {lastScanAt.slice(0, 10)}</p>}
    <button type="button" className="af-btn af-btn--ghost" disabled={busy} onClick={() => void act({ action: 'scan' })}>{busy ? 'Scanning…' : 'Scan transactions'}</button>
    </> : <p>This provider has no verified transaction coverage for this scan.</p>}
    </>
  }

  return <details className="af-ch-operations" onToggle={(event) => setOpen(event.currentTarget.open)} data-testid={'hub-operations-' + panel}>
    <summary>{LABELS[panel]}</summary>
    {open && <div className="af-ch-operations-body">{content}{data && panel === 'parity' && <PositionScenarios endpoint={endpoint} />}{note && <p role="status">{note}</p>}</div>}
  </details>
}

function Activity({ data, busy, act }: { data: Panels['activity']; busy: boolean; act: (body: Record<string, string | number>) => Promise<void> }) {
  return <>
    <p>{data.source} · dates in UTC · last 12 months</p>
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
    {!data.groups.length && <p>Connect leagues to see their open commissioner work here.</p>}
    {data.groups.map((group) => <section key={group.key}><h4>{group.label}</h4><ul>
      {group.members.map((league) => <li key={league.id}><Link href={'/core/commissioner?league=' + encodeURIComponent(league.id)}>{league.name || 'League'}</Link></li>)}
    </ul></section>)}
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
    <p><Link href="/commissioner-os/networks">Manage league groups, including Devy and C2C</Link></p>
    {data.canEditWorkbook && <form onSubmit={(event) => {
      event.preventDefault()
      const fields = new FormData(event.currentTarget)
      void act({ action: 'workbook', sheet: String(fields.get('sheet') ?? ''), tab: String(fields.get('tab') ?? ''),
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
      <p className="af-ch-muted">Save the same link in each league to group their alerts. Each league keeps its own standings and permissions.</p>
    </form>}
    {data.workbook && <WorkbookOverview key={data.workbook} endpoint={endpoint} />}
  </>
}

function Parity({ data, busy, act }: { data: Panels['parity']; busy: boolean; act: (action: string, id: string) => void }) {
  const decision = data.decision
  const closed = decision?.state === 'poll' && !!decision.pollClosesAt && Date.parse(decision.pollClosesAt) <= Date.now()
  const advice = data.recommendation
  const replay = data.scoringReplay
  const canOffer = (offer: { id: string; targetSeason: number } | null | undefined) => offer &&
    !['waiting', 'poll'].includes(decision?.state ?? '') && decision?.id !== offer.id
  return <>
    {decision && <p role="status">{decision.state === 'applied' && decision.label !== 'League median game' ? 'Scoring change applied.' : DECISIONS[decision.state]} {decision.pollClosesAt && decision.state === 'poll' ? 'Voting closes ' + new Date(decision.pollClosesAt).toLocaleString(getAppIntlLocale()) + '.' : ''}</p>}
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
    </> : !decision && !replay && <p>{data.supported ? 'No median-game recommendation is supported by the completed results yet.' : 'Median-game recommendations apply to AllFantasy head-to-head points leagues.'}</p>}
    {replay && canOffer(replay) && <section>
      <h4>{replay.label} for {replay.targetSeason}</h4>
      <p>Replayed {replay.weeks} completed periods from {replay.evidenceSeason}. The gap between first and last narrowed from {replay.beforeSpread} to {replay.afterSpread} {replay.rule.kind === 'roto' ? 'rank points per category' : 'win percentage points'}.</p>
      {replay.changedResults != null && <p>{replay.changedResults} of {replay.games} matchup results changed. The replay holds lineups fixed.</p>}
      {replay.changedGames.length > 0 && <details><summary>See changed matchups</summary><ul>
        {replay.changedGames.map((game, index) => <li key={game.week + ':' + index}>Week {game.week} · {game.homeName} vs {game.awayName} · {game.before.join('–')} → {game.after.join('–')}</li>)}
      </ul></details>}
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


function PositionScenarios({ endpoint }: { endpoint: string }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof readParityPositionReplay>> | undefined>(undefined)
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const option = result?.options.find(({ position }) => position === selected)
  async function run() {
    setBusy(true)
    setError(false)
    try {
      const response = await fetch(endpoint + '?panel=positionReplay', { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const value: typeof result = await response.json()
      setResult(value)
      setSelected(value?.options[0]?.position ?? '')
    } catch { setError(true) } finally { setBusy(false) }
  }
  return <details>
    <summary>Try a position scoring change</summary>
    <p>Preview a 10% modifier to recorded starter scores for one position. Lineups and rosters stay fixed.</p>
    {result === undefined && <button type="button" className="af-btn af-btn--ghost" disabled={busy} onClick={() => void run()}>{busy ? 'Replaying…' : 'Replay archived scores'}</button>}
    {error && <p role="status">Could not read archived scores. Try again.</p>}
    {result === null && <p>There are fewer than three fully matched periods of position and scoring data for this comparison.</p>}
    {result && <p>{result.weeks} completed periods from {result.season}.</p>}
    {result && <label>Position <select value={selected} onChange={(event) => setSelected(event.target.value)}>
      {result.options.map(({ position }) => <option key={position}>{position}</option>)}
    </select></label>}
    {option?.matchup && <p>{option.matchup.changed} matchup results changed. The win-percentage gap goes from {option.matchup.before} to {option.matchup.after} points.</p>}
    {result?.mode === 'elimination' && option && <p>{option.possibleBottomChanges.length ? 'The lowest score changes in periods ' + option.possibleBottomChanges.join(', ') + '.' : 'No outright lowest score changes in the replay.'}</p>}
    {option && <ul>{option.teams.map((team) => <li key={team.id}>{team.name} · Total points rank {team.before} → {team.after} · {team.points > 0 ? '+' : ''}{team.points} points</li>)}</ul>}
  </details>
}

function WorkbookOverview({ endpoint }: { endpoint: string }) {
  const [data, setData] = useState<{ readAt: string; rows: Array<{ leagueId: string; leagueName: string | null; title: string; value: string; updated: string | null }> } | null>(null)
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
    <button type="button" className="af-btn af-btn--ghost" disabled={busy} onClick={() => void refresh()}>{busy ? 'Reading workbook…' : 'Refresh workbook'}</button>
    {error && <p role="status">{error}</p>}
    {data && <><p>Read {new Date(data.readAt).toLocaleString(getAppIntlLocale())}</p>
      {data.rows.length ? <ul>{data.rows.map((row, i) => <li key={row.leagueId + ':' + i}>{row.leagueName ? row.leagueName + ' · ' : ''}{row.title} · {row.value}{row.updated ? ' · Updated ' + row.updated : ''}</li>)}</ul>
        : <p>There are no standings or deadlines for the connected leagues.</p>}</>}
  </details>
}
