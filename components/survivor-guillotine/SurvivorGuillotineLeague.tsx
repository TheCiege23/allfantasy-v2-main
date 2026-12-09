'use client'
import {SurvivorGuillotineCommissionerPanel} from '@/components/league-settings/SurvivorGuillotineCommissionerPanel'

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { LeagueFormatFaqLink } from '@/components/league/LeagueFormatFaqLink'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { buildSGSchedule, SG_MODE_LABELS } from '@/lib/survivor-guillotine/config'
import { SG_POWER_LABELS } from '@/lib/survivor-guillotine/powers'
import { buildSGCalendarPreset } from '@/lib/survivor-guillotine/calendar-presets'
import type { SGConfig, SGMode, SGPower } from '@/lib/survivor-guillotine/types'
import type { SGLivePeriod, SGTribeMember } from '@/lib/survivor-guillotine/live'
import type { SGTribeDraftState } from '@/lib/survivor-guillotine/operations'
import type { SGCalendarEntry } from '@/lib/survivor-guillotine/operations'
import { sgRosterAtPeriod } from '@/lib/survivor-guillotine/rosterExpansion'
import styles from './league.module.css'
import { SGVisualSet } from './SGVisualSet'
import { sgTribeArt } from '@/lib/survivor-guillotine/visual-model'
import { SGSeasonBoards } from './SGSeasonBoards'
import type { SGRundown } from '@/lib/survivor-guillotine/rundown'
import { sgEligibleChampions, sgMatchupStage } from '@/lib/survivor-guillotine/seasonRules'

/** The engine stores tribe ids (`tribe-0`); members see the Island-words name the visual set uses (Vela, Koa…). */
import type { SGReleasedPlayer, SGReversalRow } from '@/lib/survivor-guillotine/visual-boards'

type Team = { legacyRosterId: string | null; teamName: string; ownerName: string; eliminatedAt: string | null }
type Player = { id: string; name: string; position: string; team: string | null }
type Day = { gameDay: string; playerIds: string[] }
type CorrectionCase = { period: number; result: string; changedRosterIds: string[];
  originalChops?: string[]; proposedChops?: string[];
  review?: { decision: string; reason: string; reviewedAt: string;
    compensations?: { recipientRosterId: string; kind: string; amount: number; reason: string }[] } | null }
export type Data = { leagueName?: string; viewerRosterId?: string | null; rundown?: SGRundown; season: { leagueId: string; revision: number; config: SGConfig; tribes: SGTribeMember[]; periodState: SGLivePeriod | null;
  currentPeriod: number; status: string; periodHistory: Record<string, { mode: string; completedAt?: string; choppedTeamIds: string[];
    savedTeamIds: string[]; protectedTeamIds?: string[]; scores: Record<string, number>; immuneTribeId: string | null; placements?: string[]; challenge?: { kind: string; rosterIds: string[]; amount: number };
    teams?: { id: string; tribeId: string }[];
    hostedCeremony?: { stage: number; updatedAt: string } | null }>;
  tribeDraftState: SGTribeDraftState | null };
  ownRoster: { id: string; faabRemaining: number; players: Player[]; dailyLineups: Day[];
    ownBid: { amount: number; status: string } | null; tribeChoice: string | null } | null;
  teams: Team[]; scores: { rosterId: string; totalPoints: number; status: string }[];
  powers: SGPower[]; chops: { period: number; rosterId: string }[];
  stealTargets: (Player & { rosterId: string })[]
  releasedPlayers?: SGReleasedPlayer[]; reversals?: SGReversalRow[];
  providerHealth?: { enabled: boolean; ready: boolean; status: string; checkedAt: string | null };
  rosterLayout?: { starters: Record<string, number>; bench: number; total: number };
  gauntletIdol?: { id: string; name: string; status: string } | null }

function localDay() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric',
  month: '2-digit', day: '2-digit' }).format(new Date()) }
function localInput(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

export function SurvivorGuillotineLeague({ leagueId }: { leagueId: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [calendar, setCalendar] = useState<Record<number, SGCalendarEntry>>({})
  const [isCommissioner, setIsCommissioner] = useState(false)
  // What happens to a chopped team's unspent FAAB (lib/survivor-guillotine/faabSplit.ts). "split" is AF Commissioner.
  const [faabOnChop, setFaabOnChop] = useState<'keep' | 'split'>('keep')
  const [canEditPaid, setCanEditPaid] = useState(false)
  const [notice, setNotice] = useState('')
  const [tribeNameEdits, setTribeNameEdits] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [gameDay, setGameDay] = useState(localDay)
  const [lineup, setLineup] = useState<string[]>([])
  const [choiceA, setChoiceA] = useState('')
  const [choiceB, setChoiceB] = useState('')
  const [bid, setBid] = useState('')
  const [activePower, setActivePower] = useState('')
  const [powerTarget, setPowerTarget] = useState('')
  const [swapPartner, setSwapPartner] = useState('')
  const [dropPlayer, setDropPlayer] = useState('')
  const [rewardWeeks, setRewardWeeks] = useState('')
  const [captainDeadline, setCaptainDeadline] = useState('')
  const [tribeDraft, setTribeDraft] = useState<Record<string, string>>({})
  const [retribePeriod, setRetribePeriod] = useState(0)
  const [retribeDraft, setRetribeDraft] = useState<Record<string, string>>({})
  const [retribeCaptains, setRetribeCaptains] = useState<Record<string, string>>({})
  const [vote, setVote] = useState('')
  const [preferredTribe, setPreferredTribe] = useState('')
  const [draftPick, setDraftPick] = useState('')
  const [captainChoices, setCaptainChoices] = useState<Record<string, string>>({})
  const [tieTribe, setTieTribe] = useState('')
  const [tieChops, setTieChops] = useState('')
  const [tiePlacements, setTiePlacements] = useState('')
  const [tieReason, setTieReason] = useState('')
  const [correctionCases, setCorrectionCases] = useState<CorrectionCase[]>([])
  const [correctionReasons, setCorrectionReasons] = useState<Record<number, string>>({})
  const [compensationRecipients, setCompensationRecipients] = useState<Record<number, string>>({})
  const [compensationAmounts, setCompensationAmounts] = useState<Record<number, number>>({})
  const [compensationReasons, setCompensationReasons] = useState<Record<number, string>>({})
  const [tieReward, setTieReward] = useState('')
  const [tieMatchups, setTieMatchups] = useState<Record<string, string>>({})
  const [replayPeriod, setReplayPeriod] = useState('')
  const [replayStep, setReplayStep] = useState(0)
  useEffect(() => {
    if (!replayPeriod) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setReplayStep(3); return }
    if (replayStep >= 3) return
    const timer = window.setTimeout(() => setReplayStep(step => Math.min(step + 1, 3)), 3500)
    return () => window.clearTimeout(timer)
  }, [replayPeriod, replayStep])
  const es = useOptionalLanguage().language === 'es'
  const api = `/api/leagues/${encodeURIComponent(leagueId)}/survivor-guillotine`
  const refresh = useCallback(async (includeCommissioner = true) => {
    const response = await fetch(api, { cache: 'no-store' })
    const payload = await response.json()
    if (!response.ok) throw new Error(payload.error ?? 'League unavailable')
    setData(payload as Data)
    setTribeDraft(current => Object.keys(current).length ? current : Object.fromEntries(
      (payload as Data).teams.filter(t => t.legacyRosterId).map((t, index) => [t.legacyRosterId!,
        (payload as Data).season.tribes.find(m => m.rosterId === t.legacyRosterId)?.tribeId ?? `tribe-${index % (payload as Data).season.config.tribeCount}`])))
    if (includeCommissioner) {
      const ops = await fetch(`${api}/operations`, { cache: 'no-store' })
      if (ops.ok) {
        const privateData = await ops.json(); setIsCommissioner(true); setCalendar(privateData.calendar ?? {})
        setFaabOnChop(privateData.faabOnChop === 'split' ? 'split' : 'keep'); setCanEditPaid(privateData.canEditPaid === true)
      }
    }
  }, [api])
  useEffect(() => { refresh().catch(error => setNotice(error instanceof Error ? error.message : 'Could not load league')) }, [refresh])
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      fetch(api, { cache: 'no-store' }).then(async response => { if (response.ok) setData(await response.json() as Data) }).catch(() => {})
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [api])
  const savedDailyKey = JSON.stringify(data?.ownRoster?.dailyLineups.find(row => row.gameDay.slice(0, 10) === gameDay)?.playerIds ?? [])
  useEffect(() => {
    setLineup(JSON.parse(savedDailyKey) as string[])
  }, [savedDailyKey, gameDay])
  async function action(path: string, body: Record<string, unknown>, method = 'POST') {
    setBusy(true); setNotice('Saving…')
    try {
      const response = await fetch(`${api}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error ?? 'Action failed')
      if (body.action === 'audit_corrections') setCorrectionCases(payload.result?.changes ?? [])
      setNotice(body.action === 'audit_corrections'
        ? (payload.result?.changes?.length ? `${payload.result.changes.length} earlier periods need commissioner review: ${payload.result.changes.map((row: { period: number; result: string }) => `${row.period} (${row.result})`).join(', ')}` : 'No earlier score changes found.')
        : payload.result?.advanced === false ? `Period held: ${String(payload.result.reason).replaceAll('_', ' ')}.`
        : body.action === 'refresh_scores' ? (payload.result?.final ? 'Verified final scores are ready.' : 'Live scores updated. Final scoring evidence is still pending.')
        : payload.result?.votesNeeded ? `Private tribe vote recorded: ${payload.result.votesForChoice} of ${payload.result.votesNeeded} needed.`
          : 'Saved. League state is up to date.')
      await refresh()
      if (body.action === 'start_captain_draft') setCaptainChoices({})
      if (body.action === 'name_tribes') setTribeNameEdits({})
      if (body.action === 'tribe_choice' || body.action === 'commissioner_choice') { setChoiceA(''); setChoiceB('') }
      if (path === '/chop' && Number.isInteger(body.period)) { setReplayPeriod(String(body.period)); setReplayStep(0) }
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Action failed') }
    finally { setBusy(false) }
  }
  const season = data?.season
  const tribeName = (id: string) => sgTribeArt(id, season?.config.tribeNames).name
  const state = season?.periodState
  const schedule = useMemo(() => season ? buildSGSchedule(season.config).periods : [], [season])
  const current = schedule.find(row => row.period === season?.currentPeriod)
  const myTribe = season?.tribes.find(m => m.rosterId === data?.ownRoster?.id)?.tribeId
  const names = new Map(data?.teams.map(t => [t.legacyRosterId, t.teamName || t.ownerName]) ?? [])
  const alive = data?.teams.filter(t => t.legacyRosterId && !t.eliminatedAt) ?? []
  const tribeByRoster = new Map(season?.tribes.map(member => [member.rosterId, member.tribeId]))
  const actorTribeMember = season?.tribes.find(member => member.rosterId === data?.ownRoster?.id)
  // 2026-11-24: a chopped manager kept the lineup, bid and vote controls; a finished season kept them too.
  const meOut = Boolean(data?.teams.find(t => t.legacyRosterId === (data.viewerRosterId ?? data.ownRoster?.id))?.eliminatedAt)
  const over = data?.season.status === 'completed' || Boolean(data?.season.periodState?.placements?.length)
  const playing = Boolean(data?.ownRoster) && !meOut && !over
  const selectionOrder = state?.selectionOrder?.length ? state.selectionOrder : [...new Set(tribeByRoster.values())]
  const matchupStage = sgMatchupStage(state?.selectionStages, state?.matchups.length ?? 0)
  const turn = matchupStage?.tribeId ?? (season ? selectionOrder[Math.floor((state?.matchups.length ?? 0) / season.config.matchupBatchSize) % selectionOrder.length] : undefined)
  const championStage = state?.selectionStages?.find(stage => stage.tribeId === myTribe)
  const stageDeadline = current?.mode === 'match_play' ? matchupStage?.deadlineAt : championStage?.deadlineAt
  const deadlinePassed = [state?.selectionDeadlineAt, stageDeadline].some(value => value && Date.parse(value) <= Date.now())
  const canSubmit = isCommissioner || Boolean(playing && actorTribeMember && season &&
    !deadlinePassed && !['commissioner', 'tribe_vote'].includes(season.config.submissionMode) &&
    (season.config.submissionMode !== 'captain' || actorTribeMember.captain) &&
    (current?.mode !== 'match_play' || (turn === myTribe && season.config.matchupOrder !== 'commissioner')))
  const usedInMatchups = new Set([...(state?.sitOuts ?? []), ...(state?.matchups.flatMap(pair => [pair.team1, pair.team2]) ?? [])])
  const firstOptions = alive.filter(team => {
    const id = team.legacyRosterId!
    const tribe = tribeByRoster.get(id)
    if (!tribe || (!isCommissioner && tribe !== myTribe)) return false
    if (current?.mode !== 'tribe_champion') return !usedInMatchups.has(id)
    return season && state && !state.champions.some(champion => tribeByRoster.get(champion) === tribe) &&
      sgEligibleChampions(season.config, state.period, season.tribes, tribe, season.periodHistory).includes(id)
  })
  const firstValid = firstOptions.some(team => team.legacyRosterId === choiceA)
  const secondOptions = alive.filter(team => firstValid && !usedInMatchups.has(team.legacyRosterId!) &&
    tribeByRoster.has(team.legacyRosterId!) && tribeByRoster.get(team.legacyRosterId!) !== tribeByRoster.get(choiceA))
  const secondValid = secondOptions.some(team => team.legacyRosterId === choiceB)
  const matchupReady = current?.mode === 'match_play' && (!state?.orderChoice || Boolean(state.orderChoice.selected)) &&
    (!state?.selectionStages?.length || Boolean(matchupStage))
  const canSit = firstValid && !state?.priorSitOuts.includes(choiceA) && Boolean(tribeByRoster.get(choiceA)) &&
    selectionOrder.some(id => id !== tribeByRoster.get(choiceA) &&
      alive.filter(team => tribeByRoster.get(team.legacyRosterId!) === id).length <
      alive.filter(team => tribeByRoster.get(team.legacyRosterId!) === tribeByRoster.get(choiceA) && !state?.sitOuts.includes(team.legacyRosterId!)).length)
  const history = Object.entries(season?.periodHistory ?? {}).sort((a, b) => Number(b[0]) - Number(a[0]))
  const resetPeriods = schedule.filter(row => row.period === (season?.currentPeriod ?? 0) + 1 && state?.ceremonyStarted &&
    (row.mode === 'gauntlet' && schedule.find(p => p.mode === 'gauntlet')?.period === row.period ||
      season?.config.shufflePeriods.includes(row.period)))
  const captainDraft = season?.tribeDraftState
  const pickPlace = captainDraft ? captainDraft.pickMode === 'alternating' || captainDraft.pickMode === 'commissioner'
    ? captainDraft.pickIndex % captainDraft.leaders.length : captainDraft.pickIndex % (captainDraft.leaders.length * 2) : 0
  const pickLeader = captainDraft?.leaders[pickPlace < captainDraft.leaders.length
    ? pickPlace : captainDraft.leaders.length * 2 - pickPlace - 1]
  const nextExpansion = season?.config.rosterExpansion?.enabled ? sgRosterAtPeriod(season.config.rosterExpansion,
    Math.max(1, season.currentPeriod), 0).next : null
  if (!data) return <main className={styles.page}><p role="status">{notice || 'Loading Survivor Guilly…'}</p>
    {notice && <button type="button" onClick={() => { setNotice(''); refresh().catch(error => setNotice(error instanceof Error ? error.message : 'Could not load league')) }}>Try again</button>}
  </main>
  return <main className={styles.page}>
    <nav className={styles.workspaceNav} aria-label="Survivor Guillotine">
      <strong>{data.leagueName || 'Survivor Guillotine'}</strong>
      <a href="#sg-island">Main Island</a><a href="#sg-tribes">Tribes</a><a href="#sg-challenges">Weekly challenges</a>
      <a href="#sg-chop">Chop Night</a><a href="#sg-vault">Idols &amp; advantages</a>
      {isCommissioner && <a href="#sg-commissioner" onClick={() => { const panel = document.getElementById('sg-commissioner'); if (panel instanceof HTMLDetailsElement) panel.open = true }}>Commissioner hub</a>}
    </nav>
    <div id="sg-island" />
    <LeagueFormatFaqLink league={{ leagueVariant: 'survivor_guillotine' }} />
    <SGVisualSet leagueId={leagueId} isCommissioner={isCommissioner} tribeDirectoryHref="#sg-tribes" input={{ season: { config: data.season.config,
      tribes: data.season.tribes, periodState: data.season.periodState, currentPeriod: data.season.currentPeriod,
       status: data.season.status, periodHistory: data.season.periodHistory }, ownRosterId: data.viewerRosterId ?? data.ownRoster?.id ?? null,
      teams: data.teams, scores: data.scores, powers: data.powers }} extras={{ ownPlayers: data.ownRoster?.players ?? [],
      releasedPlayers: data.releasedPlayers ?? [], reversals: data.reversals ?? [], faabRemaining: data.ownRoster?.faabRemaining ?? null,
      onPlayPower: (powerId) => { setActivePower(powerId); setPowerTarget(''); setDropPlayer('')
        window.setTimeout(() => document.getElementById('sg-powers')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0) } }} />
    <SGSeasonBoards data={data} canOpenDecisions={playing || isCommissioner} />
    {(playing || isCommissioner) && <h2 className={styles.opsHeading}>Your moves</h2>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    <div className={styles.grid}><div>
      {data.providerHealth?.enabled && <section className={styles.card} aria-label="Live scoring status"><h2>Live scoring</h2><p>{data.providerHealth.ready ? 'The scoring feed is up to date. Final results wait for complete game data and stat corrections.' : 'Scores are delayed. Eliminations remain on hold until the scoring feed is verified.'}</p>{data.providerHealth.checkedAt && <p>Last checked: {new Date(data.providerHealth.checkedAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>}</section>}
      {playing && <section className={styles.card}><h2>Your lineup</h2><p>{season?.config.sport === 'NBA' && season.config.nbaScoring === 'capped_games'
        ? `Set starters before the first NBA tip-off each day. The first ${season.config.nbaGameCap} eligible player-games count; live points stay provisional until the period closes.`
        : 'Set your starters on the Roster tab before lock.'}</p>
        {data.rosterLayout && <p>{Object.entries(data.rosterLayout.starters).map(([slot, count]) => `${count} ${slot}`).join(' · ')} · {data.rosterLayout.bench} bench · {data.rosterLayout.total} total roster spaces.{nextExpansion ? ` Next: +${nextExpansion.count} ${nextExpansion.slot} and +${season!.config.rosterExpansion!.benchPerExpansion} bench in period ${nextExpansion.period}.` : ''}</p>}
        {data.ownRoster && <div className={styles.heroActions}><a href={`/app/league/${encodeURIComponent(leagueId)}?tab=roster`}>Set lineup & manage roster</a><a href={`/app/league/${encodeURIComponent(leagueId)}?tab=waivers`}>FAAB waivers</a></div>}
        {data.ownRoster && season?.config.sport === 'NBA' && season.config.nbaScoring === 'capped_games' && state && !state.ceremonyStarted ? <>
          <label>Game day (Eastern)<input type="date" value={gameDay} onChange={e => setGameDay(e.target.value)} /></label>
          <div className={styles.playerGrid}>{data.ownRoster.players.map(p => <label key={p.id} className={styles.player}><input type="checkbox" checked={lineup.includes(p.id)} onChange={e => setLineup(v => e.target.checked ? [...v, p.id] : v.filter(id => id !== p.id))} />{p.name} <small>{p.position} · {p.team}</small></label>)}</div>
          <button disabled={busy || !lineup.length} onClick={() => action('/operations', { action: 'daily_lineup', period: state.period, gameDay, playerIds: lineup })}>Save daily starters</button>
        </> : null}</section>}
      {!over && (!meOut || isCommissioner) && <section className={styles.card} id="sg-choose"><h2>Tribe decisions</h2>
        {state?.orderChoice && !state.orderChoice.selected && <div className={styles.controls}><p>{tribeName(state.orderChoice.tribeId)} chooses bookends ({state.orderChoice.counts[0]} and {state.orderChoice.counts[2]} picks) or middle ({state.orderChoice.counts[1]} picks) by {new Date(state.orderChoice.deadlineAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.</p>{(isCommissioner || myTribe === state.orderChoice.tribeId) && <><button disabled={busy} onClick={() => action('/operations', { action: isCommissioner ? 'commissioner_order_choice' : 'order_choice', selected: 'bookends' })}>Choose bookends</button><button disabled={busy} onClick={() => action('/operations', { action: isCommissioner ? 'commissioner_order_choice' : 'order_choice', selected: 'middle' })}>Choose middle</button></>}</div>}
        {state?.selectionStages?.length ? <ol>{state.selectionStages.map((stage, index) => <li key={index}>{tribeName(stage.tribeId)}: {current?.mode === 'tribe_champion' ? 'champion nomination' : `${stage.count} matchups`} due {new Date(stage.deadlineAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</li>)}</ol> : null}
        {season?.config.rewardChallenges?.filter(reward => reward.period === season.currentPeriod).map(reward => <p key={reward.period}>Reward challenge: {reward.kind === 'tribe_top_scorer_faab' ? `The top scorer on each tribe wins ${reward.amount} FAAB.` : reward.kind === 'tribe_blowout_faab' ? `${reward.amount} FAAB for each member of the tribe winning the biggest matchup blowout.` : reward.kind === 'highest_score_swap' ? 'Highest weekly score wins a swap token.' : 'Highest weekly score wins an immunity idol.'}</p>)}
        {season?.currentPeriod === 0 && season.config.tribeFormation === 'manager_choice' && !season.tribes.length && data.ownRoster && <div className={styles.controls}><p>Choose your starting tribe. The league keeps tribe sizes balanced.{data.ownRoster.tribeChoice ? ` Your current choice is ${tribeName(data.ownRoster.tribeChoice)}.` : ''}</p><label>Starting tribe<select value={preferredTribe} onChange={e => setPreferredTribe(e.target.value)}><option value="">Choose tribe</option>{Array.from({ length: season.config.tribeCount }, (_, i) => <option key={i} value={`tribe-${i}`}>{tribeName(`tribe-${i}`)}</option>)}</select></label><button disabled={busy || !preferredTribe} onClick={() => action('/operations', { action: 'choose_tribe', tribeId: preferredTribe })}>Choose tribe</button></div>}
        {captainDraft?.status === 'active' && pickLeader && <div className={styles.controls}><h3>{captainDraft.phase === 'gauntlet' ? 'Gauntlet' : 'Captain'} draft · {tribeName(pickLeader.tribeId)} on the clock</h3><p>{captainDraft.phase === 'gauntlet' ? `Captains choose managers with ${captainDraft.pickMode === 'snake' ? 'snake' : 'alternating schoolyard'} picks. Two equal tribes enter the Gauntlet.` : 'Pick an undrafted manager. Captains will be elected by their finished tribes before Period 1.'}</p><label>Draft manager<select value={draftPick} onChange={e => setDraftPick(e.target.value)}><option value="">Choose available manager</option>{alive.filter(t => !season?.tribes.some(m => m.rosterId === t.legacyRosterId)).map(t => <option key={t.legacyRosterId} value={t.legacyRosterId!}>{t.teamName}</option>)}</select></label>{(isCommissioner || data.ownRoster?.id === pickLeader.rosterId && captainDraft.pickMode !== 'commissioner') && <button disabled={busy || !draftPick} onClick={() => action('/operations', { action: isCommissioner ? 'commissioner_draft_pick' : 'captain_draft_pick', rosterId: draftPick })}>Draft manager</button>}</div>}
        {state?.matchups.length ? <><h3>This period’s matchups</h3><ol>{state.matchups.map((m, i) => <li key={i}>{names.get(m.team1)} vs {names.get(m.team2)}</li>)}</ol></> : current?.mode === 'match_play' ? <p>Matchups have not been submitted yet.</p> : null}
        {state?.champions.length ? <><h3>Submitted champions</h3><ul>{state.champions.map(id => <li key={id}>{names.get(id) ?? 'Manager'}</li>)}</ul></> : null}
        {(playing || isCommissioner) && state && !state.ceremonyStarted && (current?.mode === 'match_play' || current?.mode === 'tribe_champion') && (canSubmit ? <div className={styles.controls}>
          {firstOptions.length ? <>
            <label>{current.mode === 'match_play' ? 'First manager' : 'Champion'}<select value={firstValid ? choiceA : ''} onChange={e => { setChoiceA(e.target.value); setChoiceB('') }}><option value="">Choose manager</option>{firstOptions.map(t => <option key={t.legacyRosterId} value={t.legacyRosterId!}>{t.teamName}</option>)}</select></label>
            {current.mode === 'match_play' && <label>Opponent<select value={secondValid ? choiceB : ''} disabled={!firstValid} onChange={e => setChoiceB(e.target.value)}><option value="">Choose opponent</option>{secondOptions.map(t => <option key={t.legacyRosterId} value={t.legacyRosterId!}>{t.teamName}</option>)}</select></label>}
            <button disabled={busy || !firstValid || (current.mode === 'match_play' && (!matchupReady || !secondValid))} onClick={() => action('/operations', { action: isCommissioner ? 'commissioner_choice' : 'tribe_choice', choice: current.mode === 'match_play' ? { kind: 'matchup', team1: choiceA, team2: choiceB } : { kind: 'champion', rosterId: choiceA } })}>Submit {current.mode === 'match_play' ? 'matchup' : 'champion'}</button>
            {current.mode === 'match_play' && canSit && <button disabled={busy} onClick={() => action('/operations', { action: isCommissioner ? 'commissioner_choice' : 'tribe_choice', choice: { kind: 'sit_out', rosterId: choiceA } })}>Sit out first manager</button>}
          </> : <p>All eligible selections have been submitted.</p>}
          {current.mode === 'match_play' && !matchupReady && <p>{state.orderChoice && !state.orderChoice.selected ? 'Matchups open after the tribe selects its pick order.' : 'All matchup batches have been submitted.'}</p>}
        </div> : <p>{deadlinePassed ? 'The submission deadline has passed.' : 'Your tribe’s submission controls will open when it is your turn and you have permission to submit.'}</p>)}
        {playing && myTribe && captainDraft?.status !== 'active' && (season?.currentPeriod === 0 ? season.tribes.length === season.config.teamCount : current?.mode === 'match_play' || current?.mode === 'tribe_champion') && !season?.tribes.some(m => m.captain && m.tribeId === myTribe && alive.some(t => t.legacyRosterId === m.rosterId)) && <div className={styles.controls}><label>Vote for captain<select value={vote} onChange={e => setVote(e.target.value)}><option value="">Choose manager</option>{season?.tribes.filter(m => m.tribeId === myTribe && alive.some(t => t.legacyRosterId === m.rosterId)).map(m => <option key={m.rosterId} value={m.rosterId}>{names.get(m.rosterId)}</option>)}</select></label><button disabled={busy || !vote} onClick={() => action('/operations', { action: 'vote_captain', candidateRosterId: vote })}>Cast leader ballot</button></div>}
      </section>}
      {(isCommissioner || (season?.config.ceremonyPresentation && history.length > 0)) && <section className={styles.card}><h2>Chop Night replays</h2>
        {isCommissioner && history.filter(([period, row]) => Number(period) === season?.currentPeriod && row.hostedCeremony && row.hostedCeremony.stage < 3).map(([period, row]) => <div className={styles.controls} key={`hosted-${period}`}>
          <p>Hosted ceremony · reveal {(row.hostedCeremony?.stage ?? 0) + 1} of 4. The final reveal commits the chop.</p>
          <button disabled={busy} onClick={() => action('/operations', { action: 'advance_hosted_ceremony', period: Number(period) })}>Advance hosted reveal</button>
          <button disabled={busy} onClick={() => action('/operations', { action: 'restart_hosted_ceremony', period: Number(period) })}>Restart hosted ceremony</button>
        </div>)}
        {history.length ? <div className={styles.replays}>{history.map(([period, row]) => <span key={period}>{row.challenge && <small>Period {period} reward: {row.challenge.rosterIds.map(id => names.get(id) ?? id).join(', ')} · {row.challenge.kind === 'tribe_blowout_faab' || row.challenge.kind === 'tribe_top_scorer_faab' ? row.challenge.amount + ' FAAB each' : row.challenge.kind === 'highest_score_swap' ? 'swap token' : 'immunity idol'}.</small>}{season?.config.ceremonyPresentation && <button onClick={() => { setReplayPeriod(period); setReplayStep(0) }}>{row.hostedCeremony && row.hostedCeremony.stage < 3 ? `Watch period ${period} live` : `Replay period ${period}`}</button>}</span>)}</div> : <p>The first ceremony plays after the first chop.</p>}
        {replayPeriod && (() => { const row = season?.periodHistory[replayPeriod]; if (!row) return null
          const stages = [
            `Period ${replayPeriod}: ${row.mode.replaceAll('_', ' ')}. The tribe race is complete.`,
            row.immuneTribeId ? `${tribeName(row.immuneTribeId)} won immunity.` : 'No tribe has immunity in this period.',
            row.protectedTeamIds?.length ? `Immunity idols were played for ${row.protectedTeamIds.map(id => names.get(id)).join(', ')}.${row.savedTeamIds.length ? ` ${row.savedTeamIds.map(id => names.get(id)).join(', ')} survived.` : ''}` : 'No immunity idol was played.',
            row.choppedTeamIds.length ? `${row.choppedTeamIds.map(id => names.get(id)).join(', ')} eliminated. Their players enter league waivers.` : 'The final placements are complete.',
          ]
          return <div className={styles.replay} role="region" aria-label={`Period ${replayPeriod} ceremony replay`}><span className={styles.eyebrow}>CHOP NIGHT REPLAY · {replayStep + 1} / {stages.length}</span><p aria-live="polite">{stages[replayStep]}</p><button onClick={() => setReplayPeriod('')}>Close</button><button onClick={() => setReplayStep(3)}>Show full result</button><button onClick={() => setReplayStep(step => Math.min(step + 1, stages.length - 1))} disabled={replayStep === stages.length - 1}>Next reveal</button></div>
        })()}
        {isCommissioner && state && !state.ceremonyStarted && <button disabled={busy} onClick={() => action('/chop', { period: state.period })}>Run hosted Chop Night</button>}
      </section>}
    </div><aside>
      {(playing && data.powers.some(p => p.status === 'held')) || activePower ? <section id="sg-powers" className={styles.card}><h2>Use a power</h2>{data.powers.length ? <ul>{data.powers.map(power => <li key={power.id}>{SG_POWER_LABELS[power.kind]} · {power.status} · through period {power.expiresAfterPeriod}{power.status === 'held' && data.ownRoster && <button onClick={() => { setActivePower(power.id); setPowerTarget(''); setSwapPartner(''); setDropPlayer('') }}>{power.source === 'gauntlet_retired' ? 'Drop retired player & announce immunity' : 'Use privately'}</button>}</li>)}</ul> : null}
        {activePower && (() => { const power = data.powers.find(p => p.id === activePower); if (!power) return null
          const needsRoster = power.kind === 'ally_immunity' || power.kind === 'tribe_swap'
          const needsPlayer = power.kind === 'steal_player'
          const command = `@chimmy use ${power.kind.includes('immunity') ? 'idol' : 'token'} ${power.id}${powerTarget ? ` on ${powerTarget}` : ''}${power.kind === 'tribe_swap' && swapPartner ? ` with ${swapPartner}` : ''}${dropPlayer ? ` drop ${dropPlayer}` : ''}`
          if (power.source === 'gauntlet_retired') return <div className={styles.controls}><p>This drops the retired player and publicly announces your immunity. Submit before the first kickoff/tip-off.</p><button disabled={busy} onClick={() => action('/chimmy', { message: command })}>Confirm drop & announce Gauntlet idol</button><button onClick={() => setActivePower('')}>Cancel</button></div>
          return <div className={styles.controls}><h3>{SG_POWER_LABELS[power.kind]}</h3><p>This command goes privately to Chimmy. Immunity is announced only at the chop; action tokens reveal when played.</p>{power.kind === 'tribe_swap' && <label>Second manager (blank swaps yourself)<select value={swapPartner} onChange={e => setSwapPartner(e.target.value)}><option value="">Yourself</option>{alive.map(t => <option key={t.legacyRosterId} value={t.legacyRosterId!}>{t.teamName}</option>)}</select></label>}{needsRoster && <label>Target manager<select value={powerTarget} onChange={e => setPowerTarget(e.target.value)}><option value="">Choose manager</option>{alive.map(t => <option key={t.legacyRosterId} value={t.legacyRosterId!}>{t.teamName}</option>)}</select></label>}{needsPlayer && <><label>Player to steal (player ID)<input value={powerTarget} onChange={e => setPowerTarget(e.target.value)} /></label><label>Your player to drop if the roster is full<select value={dropPlayer} onChange={e => setDropPlayer(e.target.value)}><option value="">No drop</option>{data.ownRoster?.players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label></>}<button disabled={busy || ((needsRoster || needsPlayer) && !powerTarget)} onClick={() => action('/chimmy', { message: command })}>Send private Chimmy command</button><button onClick={() => setActivePower('')}>Cancel</button></div>
        })()}</section> : null}
      {playing && data.ownRoster && current?.mode === 'gauntlet' && season?.config.gauntletIdolMode === 'retired_player' && data.gauntletIdol && <section className={styles.card}><h2>Gauntlet idol waivers</h2><p>{data.gauntletIdol.name} carries the idol. Win the player through regular FAAB waivers. Play the idol before the first kickoff/tip-off to drop the player and announce immunity.</p>{data.gauntletIdol.status === 'held' && !data.ownRoster.players.some(p => p.id === data.gauntletIdol!.id) && <><label>FAAB bid<input type="number" min={0} max={data.ownRoster.faabRemaining} value={bid} onChange={e => setBid(e.target.value)} /></label><label>Player to drop if full<select value={dropPlayer} onChange={e => setDropPlayer(e.target.value)}><option value="">No drop</option>{data.ownRoster.players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><button disabled={busy || bid === ''} onClick={() => action('/operations', { action: 'retired_idol_bid', amount: Number(bid), dropPlayerId: dropPlayer })}>Submit FAAB waiver claim</button></>}</section>}
      {playing && data.ownRoster && current?.mode === 'gauntlet' && season?.config.gauntletIdolMode !== 'retired_player' && season?.config.gauntletIdolAuction && <section className={styles.card}><h2>Sealed Gauntlet auction</h2><p>Available FAAB: {data.ownRoster.faabRemaining}. Only your own bid is visible.</p><label>FAAB bid<input type="number" min={1} max={data.ownRoster.faabRemaining} value={bid} onChange={e => setBid(e.target.value)} /></label><button disabled={busy || !bid} onClick={() => action('/operations', { action: 'auction_bid', amount: Number(bid) })}>Submit sealed bid</button>{data.ownRoster.ownBid && <p>Your bid: {data.ownRoster.ownBid.amount} · {data.ownRoster.ownBid.status}</p>}</section>}
       {isCommissioner && <details id="sg-commissioner" className={styles.card}>
        <summary className="min-h-11 cursor-pointer content-center font-semibold">
          {es ? 'Herramientas del comisionado' : 'Commissioner tools'}
        </summary>
        <SurvivorGuillotineCommissionerPanel leagueId={leagueId} />
        <h2>{es ? 'Calendario y operaciones' : 'Calendar and operations'}</h2>
        <div className={styles.controls}>
          <h3>Tribe names</h3>
          {[...new Set([...Array.from({ length: data.season.config.tribeCount }, (_, index) => `tribe-${index}`), ...data.season.tribes.map(member => member.tribeId)])].map(id =>
            <label key={id}>{sgTribeArt(id).name}<input maxLength={32} placeholder={sgTribeArt(id).name} value={tribeNameEdits[id] ?? data.season.config.tribeNames?.[id] ?? ''}
              onChange={event => setTribeNameEdits(edits => ({ ...edits, [id]: event.target.value }))} /></label>)}
          <button disabled={busy || !Object.keys(tribeNameEdits).length} onClick={() => action('/operations', {
            action: 'name_tribes', revision: data.season.revision, tribeNames: { ...data.season.config.tribeNames, ...tribeNameEdits },
          })}>Save tribe names</button>
        </div>
        <p>{es
          ? 'Define las fechas de puntuación. Las semanas con recompensas son privadas.'
          : 'Set scoring dates. Reward weeks are private.'}</p>
        {season?.currentPeriod === 0 && season.config.tribeFormation === 'captain_draft' && !captainDraft && <div className={styles.controls}><h3>Start captain draft</h3>{Array.from({ length: season.config.tribeCount }, (_, i) => <label key={i}>Tribe {i + 1} draft leader<select value={captainChoices[`tribe-${i}`] ?? ''} onChange={e => setCaptainChoices(v => ({ ...v, [`tribe-${i}`]: e.target.value }))}><option value="">Choose leader</option>{alive.map(t => <option key={t.legacyRosterId} value={t.legacyRosterId!}>{t.teamName}</option>)}</select></label>)}<label>Draft deadline<input type="datetime-local" value={captainDeadline} onChange={e => setCaptainDeadline(e.target.value)} /></label><button disabled={busy || Array.from({ length: season.config.tribeCount }, (_, i) => !captainChoices[`tribe-${i}`]).some(Boolean)} onClick={() => action('/operations', { action: 'start_captain_draft', captainRosterIds: Array.from({ length: season.config.tribeCount }, (_, i) => captainChoices[`tribe-${i}`]), deadlineAt: captainDeadline ? new Date(captainDeadline).toISOString() : null })}>Open captain draft</button></div>}
        {season?.currentPeriod === 0 && <div className={styles.controls}><h3>Form starting tribes</h3>{data.teams.filter(t => t.legacyRosterId).map(t => <label key={t.legacyRosterId}>{t.teamName}<select value={tribeDraft[t.legacyRosterId!] ?? ''} onChange={e => setTribeDraft(v => ({ ...v, [t.legacyRosterId!]: e.target.value }))}>{Array.from({ length: season.config.tribeCount }, (_, i) => <option key={i} value={`tribe-${i}`}>{tribeName(`tribe-${i}`)}</option>)}</select></label>)}
          <label>Captain vote deadline<input type="datetime-local" value={captainDeadline} onChange={e => setCaptainDeadline(e.target.value)} /></label><button disabled={busy} onClick={() => action('/operations', { action: 'set_tribes', members: Object.entries(tribeDraft).map(([rosterId, tribeId]) => ({ rosterId, tribeId })), deadlineAt: captainDeadline ? new Date(captainDeadline).toISOString() : null })}>Save tribes & open captain vote</button></div>}
        {resetPeriods.length > 0 && <div className={styles.controls}><h3>Shuffle / Gauntlet draft</h3>{resetPeriods.some(p => season!.config.shufflePeriods.includes(p.period)) && <button disabled={busy} onClick={() => action('/operations', { action: 'shuffle_tribes' })}>Randomly shuffle tribes & open captain vote</button>}{resetPeriods.some(p => p.mode === 'gauntlet') && captainDraft?.phase !== 'gauntlet' && <><p>Open the captain-led Gauntlet draft. Leave captain choices blank to use the prior period’s top two scorers; resolve a true captain tie here.</p>{['gauntlet-1', 'gauntlet-2'].map(id => <label key={id}>{id} captain override / tie choice<select value={captainChoices[id] ?? ''} onChange={e => setCaptainChoices(v => ({ ...v, [id]: e.target.value }))}><option value="">Use score order</option>{alive.map(t => <option key={t.legacyRosterId} value={t.legacyRosterId!}>{t.teamName}</option>)}</select></label>)}<button disabled={busy} onClick={() => action('/operations', { action: 'start_gauntlet_draft', captainRosterIds: ['gauntlet-1', 'gauntlet-2'].map(id => captainChoices[id]).filter(Boolean), deadlineAt: captainDeadline ? new Date(captainDeadline).toISOString() : null })}>Open Gauntlet captain draft</button></>}<label>Upcoming reset<select value={retribePeriod} onChange={e => setRetribePeriod(Number(e.target.value))}><option value={0}>Choose period</option>{resetPeriods.map(p => <option key={p.period} value={p.period}>Period {p.period} · {SG_MODE_LABELS[p.mode]}</option>)}</select></label>
          {retribePeriod > 0 && <>{alive.map(t => <label key={t.legacyRosterId}>{t.teamName}<select value={retribeDraft[t.legacyRosterId!] ?? ''} onChange={e => setRetribeDraft(v => ({ ...v, [t.legacyRosterId!]: e.target.value }))}><option value="">Assign tribe</option>{Array.from({ length: schedule.find(p => p.period === retribePeriod)?.mode === 'gauntlet' ? 2 : season!.config.tribeCount }, (_, i) => <option key={i} value={schedule.find(p => p.period === retribePeriod)?.mode === 'gauntlet' ? `gauntlet-${i + 1}` : `tribe-${i}`}>Tribe {i + 1}</option>)}</select></label>)}{[...new Set(Object.values(retribeDraft).filter(Boolean))].map(id => <label key={id}>{id} captain<select value={retribeCaptains[id] ?? ''} onChange={e => setRetribeCaptains(v => ({ ...v, [id]: e.target.value }))}><option value="">Use league default / prior captain</option>{Object.entries(retribeDraft).filter(([, tribe]) => tribe === id).map(([rosterId]) => <option key={rosterId} value={rosterId}>{names.get(rosterId)}</option>)}</select></label>)}<button disabled={busy || alive.some(t => !retribeDraft[t.legacyRosterId!])} onClick={() => { setCalendar(v => ({ ...v, [retribePeriod]: { ...v[retribePeriod], ceremonyAt: v[retribePeriod]?.ceremonyAt ?? '', tribes: Object.entries(retribeDraft).map(([rosterId, tribeId]) => ({ rosterId, tribeId, captain: retribeCaptains[tribeId] === rosterId })) } })); setNotice('Assignments added to the calendar. Save the calendar to publish them.') }}>Use assignments for this reset</button></>}</div>}
        {season?.config.sport === 'NFL' && <button disabled={busy} onClick={async () => { setBusy(true); try { const response = await fetch(api + '/operations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'preview_calendar' }) }); const payload = await response.json(); if (!response.ok) throw new Error(payload.error); setCalendar(payload.result.calendar); setNotice('Calendar preview generated from the NFL schedule. Review tribe labels, staged deadlines, and Gauntlet retired players, then save.'); } catch (error) { setNotice(error instanceof Error ? error.message : 'Calendar unavailable'); } finally { setBusy(false); } }}>Preview calendar from NFL schedule</button>}
        <div className={styles.calendar}>{schedule.map(row => <div key={row.period}><strong>{row.period} · {SG_MODE_LABELS[row.mode]}</strong><label>Start<input type="datetime-local" value={localInput(calendar[row.period]?.scoringStartsAt)} onChange={e => setCalendar(v => ({ ...v, [row.period]: { ...v[row.period], ceremonyAt: v[row.period]?.ceremonyAt ?? '', scoringStartsAt: e.target.value ? new Date(e.target.value).toISOString() : '' } }))} /></label><label>End<input type="datetime-local" value={localInput(calendar[row.period]?.scoringEndsAt)} onChange={e => setCalendar(v => ({ ...v, [row.period]: { ...v[row.period], ceremonyAt: v[row.period]?.ceremonyAt ?? '', scoringEndsAt: e.target.value ? new Date(e.target.value).toISOString() : '' } }))} /></label><label>Chop<input type="datetime-local" value={localInput(calendar[row.period]?.ceremonyAt)} onChange={e => setCalendar(v => ({ ...v, [row.period]: { ...v[row.period], ceremonyAt: e.target.value ? new Date(e.target.value).toISOString() : '' } }))} /></label><label>Selection cutoff<input type="datetime-local" value={localInput(calendar[row.period]?.selectionDeadlineAt)} onChange={e => setCalendar(v => ({ ...v, [row.period]: { ...v[row.period], ceremonyAt: v[row.period]?.ceremonyAt ?? '', selectionDeadlineAt: e.target.value ? new Date(e.target.value).toISOString() : '' } }))} /></label>{row.mode === 'gauntlet' && season?.config.gauntletIdolMode === 'retired_player' && <label>Retired player carrying the next idol (player ID)<input value={calendar[row.period]?.gauntletIdolPlayerId ?? ''} onChange={e => setCalendar(v => ({ ...v, [row.period]: { ...v[row.period], ceremonyAt: v[row.period]?.ceremonyAt ?? '', gauntletIdolPlayerId: e.target.value || null } }))} /></label>}{['match_play', 'tribe_champion'].includes(row.mode) && <fieldset><legend>{row.mode === 'match_play' ? 'Matchup batch deadlines' : 'Tribe champion deadlines'}</legend>{calendar[row.period]?.orderChoice && <p>Bookends/middle choice by {new Date(calendar[row.period].orderChoice!.deadlineAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}; the choosing tribe decides before matchup selections.</p>}{(calendar[row.period]?.selectionStages ?? []).map((stage, index) => <div key={index}><label>Tribe<input value={stage.tribeId} onChange={e => setCalendar(v => ({ ...v, [row.period]: { ...v[row.period], selectionStages: v[row.period].selectionStages!.map((s, i) => i === index ? { ...s, tribeId: e.target.value } : s) } }))} /></label><label>Selections<input type="number" min={1} max={32} value={stage.count} onChange={e => setCalendar(v => ({ ...v, [row.period]: { ...v[row.period], selectionStages: v[row.period].selectionStages!.map((s, i) => i === index ? { ...s, count: Number(e.target.value) } : s) } }))} /></label><label>Stage deadline<input type="datetime-local" value={localInput(stage.deadlineAt)} onChange={e => setCalendar(v => ({ ...v, [row.period]: { ...v[row.period], selectionStages: v[row.period].selectionStages!.map((s, i) => i === index ? { ...s, deadlineAt: e.target.value ? new Date(e.target.value).toISOString() : '' } : s) } }))} /></label><button type="button" onClick={() => setCalendar(v => ({ ...v, [row.period]: { ...v[row.period], selectionStages: v[row.period].selectionStages!.filter((_, i) => i !== index) } }))}>Remove stage</button></div>)}<button type="button" onClick={() => setCalendar(v => ({ ...v, [row.period]: { ...v[row.period], ceremonyAt: v[row.period]?.ceremonyAt ?? '', selectionStages: [...(v[row.period]?.selectionStages ?? []), { tribeId: 'tribe-0', count: row.mode === 'tribe_champion' ? 1 : 2, deadlineAt: v[row.period]?.selectionDeadlineAt ?? '' }] } }))}>Add selection stage</button></fieldset>}{row.mode === 'gauntlet' && season?.config.gauntletIdolMode !== 'retired_player' && <label>Sealed auction closes<input type="datetime-local" value={localInput(calendar[row.period]?.auctionClosesAt)} onChange={e => setCalendar(v => ({ ...v, [row.period]: { ...v[row.period], ceremonyAt: v[row.period]?.ceremonyAt ?? '', auctionClosesAt: e.target.value ? new Date(e.target.value).toISOString() : '' } }))} /></label>}</div>)}</div>
        <label>Concealed reward periods (comma separated)<input value={rewardWeeks} onChange={e => setRewardWeeks(e.target.value)} placeholder="2, 4, 7" /></label><button disabled={busy} onClick={() => action('/operations', { action: 'save_calendar', calendar, rewardPeriods: rewardWeeks.split(',').map(s => Number(s.trim())).filter(Boolean) })}>Save calendar & hidden rewards</button>
        {[...new Set(season?.tribes.map(m => m.tribeId) ?? [])].map(id => <label key={id}>{tribeName(id)} captain tie fallback<select value={captainChoices[id] ?? ''} onChange={e => setCaptainChoices(v => ({ ...v, [id]: e.target.value }))}><option value="">Use votes</option>{season?.tribes.filter(m => m.tribeId === id).map(m => <option key={m.rosterId} value={m.rosterId}>{names.get(m.rosterId)}</option>)}</select></label>)}
        <button disabled={busy} onClick={() => action('/operations', { action: 'finalize_captains', choices: captainChoices })}>Finalize captain votes</button>
        <button disabled={busy} onClick={() => action('/operations', { action: 'refresh_scores' })}>Refresh verified scores</button><button disabled={busy} onClick={() => action('/operations', { action: 'advance' })}>Advance period</button><button disabled={busy} onClick={() => action('/operations', { action: 'settle_auction' })}>Settle sealed auction</button>
        <button disabled={busy} onClick={() => action('/operations', { action: 'audit_corrections' })}>Audit earlier stat corrections</button>
        <div className={styles.controls} data-testid="sg-faab-on-chop"><h3>A chopped team&apos;s unspent FAAB</h3>
          <p>{faabOnChop === 'split' ? 'Split evenly among the survivors when the chop is final, and given back if a stat correction reverses the chop.' : 'It leaves with the team. Survivors keep the budgets they have.'}</p>
          <label>After a chop<select value={faabOnChop} disabled={busy} onChange={e => { const value = e.target.value as 'keep' | 'split'; setFaabOnChop(value); action('/operations', { action: 'set_faab_on_chop', value }) }}>
            <option value="keep">It leaves with the team</option>
            <option value="split" disabled={!canEditPaid && faabOnChop !== 'split'}>Split it among the survivors{canEditPaid ? '' : ' · AF Commissioner'}</option>
          </select></label></div>
        {correctionCases.filter(row => row.changedRosterIds.length).map(row => <div key={row.period} className={styles.controls}><h3>Period {row.period} correction</h3><p>{row.result.replaceAll('_', ' ')}. Played chop: {(row.originalChops ?? []).map(id => names.get(id) ?? id).join(', ') || 'none'}. Corrected projection: {(row.proposedChops ?? []).map(id => names.get(id) ?? id).join(', ') || 'requires tie review'}.</p>{row.review ? <p>Reviewed: {row.review.decision.replaceAll('_', ' ')} · {row.review.reason}</p> : <><p>Applying corrected scores updates the score history and chop audit while keeping later drafts, waivers, and eliminations as played. If the projected chop changes, record why the played result stands or flag manual follow-up.</p><label>Review reason<input value={correctionReasons[row.period] ?? ''} onChange={e => setCorrectionReasons(current => ({ ...current, [row.period]: e.target.value }))} /></label><button disabled={busy || (correctionReasons[row.period] ?? '').trim().length < 10} onClick={() => action('/operations', { action: 'review_correction', period: row.period, decision: 'keep_played_result', reason: correctionReasons[row.period] })}>Apply scores; keep played result</button><button disabled={busy || (correctionReasons[row.period] ?? '').trim().length < 10} onClick={() => action('/operations', { action: 'review_correction', period: row.period, decision: 'manual_followup', reason: correctionReasons[row.period] })}>Flag manual follow-up</button></>}</div>)}
        {state && !state.ceremonyStarted && <div className={styles.controls}><h3>Resolve a true scoring tie</h3><p>Use after Chop Night reports a tie. The server accepts this decision only when finalized scores remain tied; include a reason for the replay audit.</p><label>Immune tribe<select value={tieTribe} onChange={e => setTieTribe(e.target.value)}><option value="">No tribe immunity</option>{[...new Set(season?.tribes.map(m => m.tribeId) ?? [])].map(id => <option key={id} value={id}>{tribeName(id)}</option>)}</select></label><fieldset><legend>Managers to chop</legend>{alive.map(team => <label key={team.legacyRosterId} className={styles.player}><input type="checkbox" checked={tieChops.split(',').includes(team.legacyRosterId!)} onChange={e => setTieChops(current => { const ids = current.split(',').filter(Boolean); return (e.target.checked ? [...ids, team.legacyRosterId!] : ids.filter(id => id !== team.legacyRosterId)).join(',') })} />{team.teamName}</label>)}</fieldset>{current?.mode === 'final_three' && <><label>First place<select value={tiePlacements.split(',')[0] ?? ''} onChange={e => setTiePlacements([e.target.value, ...tiePlacements.split(',').slice(1)].join(','))}><option value="">Choose manager</option>{alive.map(team => <option key={team.legacyRosterId} value={team.legacyRosterId!}>{team.teamName}</option>)}</select></label><label>Second place<select value={tiePlacements.split(',')[1] ?? ''} onChange={e => { const ids = tiePlacements.split(','); ids[1] = e.target.value; setTiePlacements(ids.join(',')) }}><option value="">Choose manager</option>{alive.map(team => <option key={team.legacyRosterId} value={team.legacyRosterId!}>{team.teamName}</option>)}</select></label><label>Third place<select value={tiePlacements.split(',')[2] ?? ''} onChange={e => { const ids = tiePlacements.split(','); ids[2] = e.target.value; setTiePlacements(ids.join(',')) }}><option value="">Choose manager</option>{alive.map(team => <option key={team.legacyRosterId} value={team.legacyRosterId!}>{team.teamName}</option>)}</select></label></>}<label>Reward tie winner (only when a reward is tied)<select value={tieReward} onChange={e => setTieReward(e.target.value)}><option value="">Use scores</option>{[...new Set(season?.tribes.map(m => m.tribeId) ?? [])].map(id => <option key={id} value={id}>{tribeName(id)} · tribe FAAB challenge</option>)}{alive.map(t => <option key={t.legacyRosterId} value={t.legacyRosterId!}>{t.teamName} · individual power challenge</option>)}</select></label>{state.matchups.map((pair, index) => <label key={index}>Matchup {index + 1} winner (used only if scores remain tied)<select value={tieMatchups[String(index)] ?? ''} onChange={e => setTieMatchups(v => ({ ...v, [String(index)]: e.target.value }))}><option value="">Use scores</option><option value={pair.team1}>{names.get(pair.team1)}</option><option value={pair.team2}>{names.get(pair.team2)}</option></select></label>)}<label>Reason<input value={tieReason} onChange={e => setTieReason(e.target.value)} /></label><button disabled={busy || !tieReason} onClick={() => action('/operations', { action: 'resolve_tie', decision: { immuneTribeId: tieTribe || null, choppedTeamIds: tieChops.split(',').map(s => s.trim()).filter(Boolean), placements: tiePlacements.split(',').map(s => s.trim()).filter(Boolean), reason: tieReason, rewardWinnerId: tieReward || undefined, matchupWinners: tieMatchups } })}>Record tie decision</button></div>}
        {correctionCases.filter(row => row.review?.decision === 'keep_played_result').map(row => {
          const recipient = compensationRecipients[row.period] ?? ''
          const amount = compensationAmounts[row.period] ?? 0
          const selected = data?.teams.find(team => team.legacyRosterId === recipient)
          const alreadyRecorded = row.review?.compensations?.some(item => item.recipientRosterId === recipient)
          return <div key={`compensation-${row.period}`} className={styles.controls}>
            <h3>Period {row.period} correction remedy</h3>
            <p>The played elimination and later claims stay in place. Credit FAAB to an active manager or record a zero-FAAB remedy for any affected manager. The league sees the decision and reason.</p>
            {row.review?.compensations?.map(item => <p key={item.recipientRosterId}>{names.get(item.recipientRosterId) ?? item.recipientRosterId}: {item.amount > 0 ? `${item.amount} FAAB` : 'recorded remedy'} · {item.reason}</p>)}
            <label>Recipient<select value={recipient} onChange={e => setCompensationRecipients(current => ({ ...current, [row.period]: e.target.value }))}>
              <option value="">Choose manager</option>{data?.teams.filter(team => team.legacyRosterId).map(team =>
                <option key={team.legacyRosterId} value={team.legacyRosterId!}>{team.teamName}{team.eliminatedAt ? ' · eliminated' : ''}</option>)}</select></label>
            <label>FAAB credit<input type="number" min={0} max={season?.config.faabBudget ?? 0} value={amount}
              onChange={e => setCompensationAmounts(current => ({ ...current, [row.period]: Number(e.target.value) }))} /></label>
            <label>Public reason<input value={compensationReasons[row.period] ?? ''}
              onChange={e => setCompensationReasons(current => ({ ...current, [row.period]: e.target.value }))} /></label>
            <button disabled={busy || !recipient || alreadyRecorded || !Number.isInteger(amount) || amount < 0 ||
              amount > (season?.config.faabBudget ?? 0) || (amount > 0 && Boolean(selected?.eliminatedAt)) ||
              (compensationReasons[row.period] ?? '').trim().length < 10}
              onClick={() => action('/operations', { action: 'award_correction_compensation', period: row.period,
                recipientRosterId: recipient, amount, reason: compensationReasons[row.period] })}>
              {amount > 0 ? 'Award FAAB and record remedy' : 'Record remedy'}</button>
          </div>
        })}
      </details>}
    </aside></div>
  </main>
}
