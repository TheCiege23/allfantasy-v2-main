'use client'
import { VERIFIED_SWAP } from '@/lib/core-app/coreJourney'
import TeamAlerts from './TeamAlerts'
import TeamAlertTarget from './TeamAlertTarget'
import { NativeAutoSubsControls } from './NativeAutoSubsControls'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { teamRosterMessages } from '@/lib/core-app/messages/teamRoster'
import { platformLabel } from '@/lib/core-app/platformLinks'
import { teamWorkspaceCopy } from '@/lib/core-app/teamWorkspaceCopy'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useHoldUnsavedWork } from '@/lib/core-app/unsavedWork'
import Link from 'next/link'
import type { MyTeamData } from '@/lib/core-app/myTeam'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { scoringNoteText } from '@/lib/core-app/myTeamReasonText'
import { automaticLineup, eligibleComparisons, teamHealth } from '@/lib/core-app/teamWorkspace'
import { lineupPoints } from '@/lib/decision-os/lineup/bestLineup'
import { compareLineupPair, type LineupReview } from '@/lib/decision-os/lineup/lineupReview'
import { hasStarted } from '@/lib/core-app/lineupDecision'
import { COMMS_OPEN_EVENT } from './comms/commsEvents'
import LocalDateTime from './LocalDateTime'
import TeamWeekPlanner from './TeamWeekPlanner'
import { ToolName } from './ToolName'
import { openTarget } from './LeagueJump'
import MiniPlayerImg from '@/components/MiniPlayerImg'
import '@/components/core-app/af-team-workspace.css'

export default function TeamRosterWorkspace({ onLineupSaved, data, compact = false, review, reviewedAt, swapAt, report, children }: {
  onLineupSaved?: () => void
  data: MyTeamData
  compact?: boolean
  review?: LineupReview
  reviewedAt?: number
  /** Opens the compare tool on one seat and one bench player; `n` changes on every ask. */
  swapAt?: { slotIndex: number; candidateId: string; n: number } | null
  /** The team report's cards (MyTeam.tsx owns them). */
  report?: ReactNode
  /** Extra rows for the end of the list. */
  children?: ReactNode
}) {
  const { language } = useOptionalLanguage()
  const m = useMessages(teamRosterMessages)
  const copy = (text: string) => teamWorkspaceCopy(text, language)
  const router = useRouter()
  const [staged, setStaged] = useState<string | null>(null)
  const [localNow, setNow] = useState(0)
  const now = reviewedAt ?? localNow
  const [slotIndex, setSlotIndex] = useState(0)
  const [candidateId, setCandidateId] = useState('')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const automatic = !!data.bestBall || !!data.league.bestBall || data.league.lineupMode === 'automatic' || automaticLineup(data.league.format)
  useEffect(() => {
    if (reviewedAt != null) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(id)
  }, [reviewedAt])
  const [pendingVerification,setPendingVerification] = useState<{index:number;id:string;leagueId:string}|null>(null)
  useEffect(()=>{if(pendingVerification && pendingVerification.leagueId === data.league.id && data.starters.available && data.starters.data[pendingVerification.index]?.player?.sleeperId===pendingVerification.id){setMessage("Verified: the refreshed roster contains your saved change.")
      window.dispatchEvent(new CustomEvent(VERIFIED_SWAP, { detail: { leagueId: data.league.id } }))
      setPendingVerification(null);setCandidateId('')}},[data,pendingVerification])
  // A start/sit swap picked but not saved yet: no deploy reload while it is (lib/core-app/unsavedWork).
  useHoldUnsavedWork((candidateId !== '' || saving) && pendingVerification == null)
  /*
   * 2026-11-24: the lineup check above already names every empty, out and bye starter (and the page's
   * headline and "What to do" card lead with the worst one), so Roster health keeps only what it alone
   * knows — position fit, unresolved players, taxi and IR.
   */
  const checks = teamHealth(data, language).filter(check => !check.id.startsWith('ir-') && (automatic || !data.starters.available || !/^(slot|player)-/.test(check.id)))
  const [toolsOpen, setToolsOpen] = useState(false)
  const comparisons = useMemo(() => eligibleComparisons(data, now), [data, now])
  const reviewAlert = useCallback((index:number)=>{setSlotIndex(index);setCandidateId('');setMessage('')},[])
  const compareRef = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (!swapAt) return
    setSlotIndex(swapAt.slotIndex); setCandidateId(swapAt.candidateId); setMessage(''); setToolsOpen(true)
    // After the panel has the new pair — and, in the compact layout, after the list itself mounts.
    const id = requestAnimationFrame(() => { if (compareRef.current) openTarget(compareRef.current) })
    return () => cancelAnimationFrame(id)
  }, [swapAt])
  const comparison = comparisons[slotIndex]
  const selected = comparison?.candidates.find(c => c.player.sleeperId === candidateId)
  const unavailable = selected?.player.ruledOut || selected?.player.onBye
  const started = comparison ? hasStarted(comparison.slot.player, now) || selected?.started : false
  const starter = comparison?.slot.player
  const pair = starter && selected && data.starters.available && review
    ? compareLineupPair(data.starters.data, review.result, starter, selected.player, now) : null
  const verdict = pair?.kind === 'both' ? m.bothStart : pair?.kind === 'neither' ? m.neitherStarts
    : pair?.kind === 'fit' ? m.fit(pair.pick.name)
    : pair?.kind === 'pick' ? m.pick(pair.pick.name) : m.noPick
  // A different player, roster, week or starter list invalidates the pending confirmation.
  const swapKey = data.nativeLineup && selected ? JSON.stringify([
    data.league.id, data.nativeLineup.rosterId, data.nativeLineup.week, data.nativeLineup.starterIds,
    slotIndex, starter?.sleeperId, candidateId, data.nativeLineup.benchIds[candidateId],
  ]) : null
  useEffect(() => { setStaged(null) }, [swapKey])
  const ask = () => window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: { tab: 'chimmy', prefill: m.askPrefill(data.league.name, comparison?.slot.player?.name, comparison?.slot.slotLabel, selected?.player.name) } }))
  const save = async () => {
    if (!data.nativeLineup || !data.starters.available || !selected || started || unavailable || automatic) return
    if (saving || pendingVerification || !swapKey || staged !== swapKey) return
    setStaged(null)
    const at = Date.now()
    if (hasStarted(starter ?? null, at) || hasStarted(selected.player, at)) {
      setMessage(m.kickoffPassed)
      return
    }
    setSaving(true); setMessage('')
    try {
      const expectedStarters = data.nativeLineup.starterIds
      const nativeId=data.nativeLineup.benchIds[selected.player.sleeperId]
      if(!nativeId) throw new Error(copy("Native bench identity unavailable. Refresh before saving."))
      const res = await fetch('/api/leagues/roster/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leagueId: data.league.id, rosterId: data.nativeLineup.rosterId, starterSwap: { slotIndex, candidateId: nativeId }, expectedStarters, week: data.nativeLineup.week }) })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? copy("Could not save the lineup."))
      if (json.ok !== true) throw new Error(copy("The server did not confirm this save. Refresh to verify the current roster."))
      setPendingVerification({leagueId:data.league.id,index:slotIndex,id:selected.player.sleeperId}); setMessage("Lineup saved. Refreshing the roster to verify the change."); if (onLineupSaved) onLineupSaved(); else router.refresh()
    } catch (e) { setMessage(e instanceof Error ? e.message : copy("Could not save the lineup.")) }
    finally { setSaving(false) }
  }
  const tools = <section className="af-tw" aria-labelledby="af-roster-workspace-title">
    <header className="af-tw-heading"><div><h2 id="af-roster-workspace-title">{m.toolsTitle}</h2>{automatic ? <p>{copy("Best Ball scoring selects your scoring lineup automatically.")}</p> : null}</div><Link href={`/core/sync?league=${encodeURIComponent(data.league.id)}`}>{copy("Sync this league")}</Link></header>
    <TeamAlertTarget key={data.league.id} data={data} onReview={reviewAlert} />
    {/*
      2026-11-23 (user feedback: "crowded"): the rows below are ONE grouped list, joined like a phone's
      Settings app, rather than eight separate boxes. The intro line ("Compare eligible players before
      taking action") is gone, and Start/sit no longer opens itself — the lineup above is what the page
      is opened for, and a tool opened by default reads as a second thing to do.
      2026-12-15 (owner: "the listing of roster options at the bottom also needs work"): each row now says
      what it does. Scoring and AutoSubs read as one subject, byes and the week planner as another, and the
      injury preview is gone — the plan at the top of the page names who covers whom.
    */}
    <div className="af-tw-group">
    {checks.length > 0 && <details className="af-tw-panel" open={checks.some(c => c.tone === 'bad')}><summary><ToolName title={m.problems(checks.length)} note={m.problemsNote} /></summary><ul>{checks.map(check => <li key={check.id} data-tone={check.tone}><div className="af-tw-health-row">{check.player && <MiniPlayerImg avatarUrl={check.player.imageUrl} suppress={!check.player.imageUrl} name={check.player.name} size={36} />}<div><strong>{check.label}</strong><p>{check.detail}</p></div></div></li>)}</ul></details>}
    {!automatic && comparisons.length > 0 && <details ref={compareRef} className="af-tw-panel" data-testid="my-team-compare"><summary><ToolName title={m.compare} note={m.compareNote} /></summary><div className="af-tw-filters"><label>{copy("Starting slot")}<select value={slotIndex} onChange={e => { setSlotIndex(Number(e.target.value)); setCandidateId(''); setMessage('') }}>{comparisons.map(c => <option key={c.index} value={c.index}>{c.slot.slotLabel} · {c.slot.player?.name ?? copy("Empty")}</option>)}</select></label><label>{copy("Eligible bench player")}<select value={candidateId} onChange={e => setCandidateId(e.target.value)}><option value="">{copy("Choose a player")}</option>{comparison?.candidates.map(c => <option key={c.player.sleeperId} value={c.player.sleeperId}>{c.player.name}{c.started ? copy(" · game started") : ''}{c.player.ruledOut ? copy(" · unavailable") : ''}</option>)}</select></label></div>
      {selected && <>
        {pair && !started && !unavailable && <div className="af-tw-verdict" data-testid="lineup-pair-verdict" aria-live="polite">
          <strong className={pair.kind === 'pick' ? 'af-script' : undefined}>{verdict}</strong>
          {pair.kind === 'pick' && pair.close && <p>{m.close}</p>}
        </div>}
        <div className="af-tw-compare"><div><div className="af-tw-player-heading">{comparison.slot.player && <MiniPlayerImg key={comparison.slot.player.sleeperId} avatarUrl={comparison.slot.player.imageUrl} suppress={!comparison.slot.player.imageUrl} name={comparison.slot.player.name} size={42} />}<h3>{comparison.slot.player?.name ?? copy("Empty slot")}</h3></div><p>{m.projected}{(starter ? lineupPoints(starter) : null)?.toFixed(1) ?? copy("Unavailable")}</p><LocalDateTime value={comparison.slot.player?.kickoff ?? null} /></div><div><div className="af-tw-player-heading"><MiniPlayerImg key={selected.player.sleeperId} avatarUrl={selected.player.imageUrl} suppress={!selected.player.imageUrl} name={selected.player.name} size={42} /><h3>{selected.player.name}</h3></div><p>{m.projected}{selected.points?.toFixed(1) ?? copy("Unavailable")}</p><LocalDateTime value={selected.player.kickoff} /><p>{selected.player.injuryStatus ? coreUiCopy(selected.player.injuryStatus, language) : copy("No injury designation on file")}</p></div></div><p>{selected.delta == null ? copy("League-scored difference unavailable.") : `${selected.delta > 0 ? '+' : ''}${selected.delta.toFixed(1)} ${m.projectedUnder}`} {m.estimates}</p><p>{started ? copy("A game has started. Check provider locks; this is a review, not an actionable swap.") : unavailable ? copy("This bench player is unavailable or on bye.") : copy("Position eligibility matches. Provider rules, roster limits, and locks must also permit the move.")}</p><div className="af-tw-links"><button type="button" className="af-btn" onClick={ask}>{copy("Ask Chimmy to explain")}</button>{data.nativeLineup && (
          staged && staged === swapKey && !started && !unavailable ? <div className="af-tw-verdict" role="group" aria-label={m.reviewSwap}>
            <p>{starter ? m.confirmSwap(selected.player.name, comparison.slot.slotLabel, starter.name)
              : m.confirmEmpty(selected.player.name, comparison.slot.slotLabel)}</p>
            <div className="af-tw-links">
              <button type="button" className="af-btn" disabled={saving} onClick={save}>
                {m.saveIn(selected.player.name, comparison.slot.slotLabel)}
              </button>
              <button type="button" className="af-btn af-btn--ghost" onClick={() => setStaged(null)}>{m.cancel}</button>
            </div>
          </div> : <button type="button" className="af-btn" disabled={!now || saving || !!started || !!unavailable || !!pendingVerification}
            onClick={() => setStaged(swapKey)}>{saving ? copy("Saving…") : m.reviewSwap}</button>
        )}</div></>}
      {comparison && !comparison.candidates.length && <p>{copy("No position-eligible bench alternatives found.")}</p>}<p role="status">{copy(message)}</p>
    </details>}
    <details className="af-tw-panel"><summary><ToolName title={m.plan} note={m.planNote} /></summary>{data.upcomingByes.length ? <ul>{data.upcomingByes.map(bye => <li key={bye.week}>{m.week} {bye.week}: {bye.names.join(', ')}</li>)}</ul> : <p>{copy("No upcoming bye evidence available for this roster.")}</p>}<nav className="af-tw-links" aria-label={copy("Roster planning")}><Link href={`/core/schedule?league=${encodeURIComponent(data.league.id)}`}>{copy("Schedule and deadlines")}</Link><Link href={`/core/waivers?league=${encodeURIComponent(data.league.id)}`}>{copy("Waiver claims and roster impact")}</Link><Link href={`/core/trades?league=${encodeURIComponent(data.league.id)}`}>{copy("Pending trades")}</Link></nav><TeamWeekPlanner data={data} automatic={automatic} /></details>
    <TeamAlerts leagueId={data.league.id} />
    {report ? <details className="af-tw-panel af-tw-report" data-testid="my-team-report"><summary><ToolName title={m.report} note={m.reportNote} /></summary><div className="af-tw-report-body">{report}</div></details> : null}
    <details className="af-tw-panel"><summary><ToolName title={m.scoring} note={m.scoringNote} /></summary><p>{data.projectionBasis.scoringKnown ? data.projections.available && data.projections.data.afTotal != null ? copy("League rules are applied to the projected numbers shown here.") : copy("League scoring rules are saved; a compatible projection feed is needed for comparisons.") : copy("Scoring rules are unavailable; comparisons may be incomplete.")}</p><ul>{data.projectionBasis.notes.map(note => <li key={note}>{scoringNoteText(note, language)}</li>)}</ul><p>AutoSubs: {data.autoSubs?.enabled === true ? copy("Enabled by this league. Review assigned substitutes and provider lock rules.") : data.autoSubs?.enabled === false ? copy("Disabled by this league.") : copy("The provider has not supplied a verified AutoSubs setting.")}</p>{data.league.sourceLink && <a href={data.league.sourceLink.href} target="_blank" rel="noopener noreferrer">{m.reviewIn}{platformLabel(data.league.platform)} ↗</a>}</details>
    {!automatic && data.nativeLineup && <NativeAutoSubsControls data={data} />}
    {children}
    </div>
  </section>
  return compact ? <details className="af-mt-team-tools" open={toolsOpen} onToggle={event => setToolsOpen(event.currentTarget.open)}>
    <summary>{m.toolsTitle}</summary>
    {toolsOpen ? tools : null}
  </details> : tools
}
