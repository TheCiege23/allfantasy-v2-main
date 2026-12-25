'use client'

import { piratePracticeRosters, pirateState } from '@/lib/pirate/demo'

/**
 * The Pirate Deck: lock players before the first game, then the weekly claims.
 *
 * Pirate audit, 2026-11-22 (__tests__/pirate/pirateDeckAudit.test.tsx):
 *   - every colour is a `--pr-*` token from ./pirate-identity.css; the deck was hard-coded dark and light mode
 *     drew dark text on navy;
 *   - a claim you must act on (pick, answer, counter) comes BEFORE the protection list — on a phone it sat ~1,950px
 *     down, under the whole roster;
 *   - commissioner review folds away and opens itself only when something is flagged or overdue;
 *   - claim cards say what is happening in a sentence ("Jolly Rogers is taking Garrett Wilson from you");
 *   - the rules editor lives in Settings only (it had a second, differently-labelled copy here);
 *   - one headline: the page header already names the league, so the banner does not repeat it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Anchor, LockKeyhole, Shield, Skull, Sparkles, X } from 'lucide-react'
import { PlayerAvatar } from '@/components/league/native/screens/PlayerAvatar'
import type { PiratePlayerPresentation } from '@/lib/pirate/playerPresentation'
import { pirateHouseRuleLines, piratePlayoffStart, piratePlayoffStartNote, type PirateRules } from '@/lib/pirate/rules'
import './pirate-identity.css'
import { WeeklyDeck, WeekGuide, ProtectionCoach, StealPreview } from './PirateWeekly'
import { reviewReasonFor } from '@/lib/pirate/weeklyGuide'

type Player = { id: string; playerId: string; playerName: string; position: string; team: string | null; slotType: string; injuryStatus?: string | null; byeWeek?: number | null }
type Roster = { id: string; ownerId: string; ownerName: string; teamName: string | null; avatarUrl?: string | null; players: Player[] }
type Protection = { rosterId: string; week: number; playerIds: string[]; status: string; voidReason: string | null }
type LineupRuling = { claimId: string; decision: 'forfeit' | 'excused'; reason: string; createdAt: string; source?: 'automatic' | 'commissioner' }
type LineupEvidence = {
  decision: string; reason: string; issues: string[]; eventAt: string; snapshotCount: number
  snapshot: { capturedAt: string; injurySyncAt: string | null; lineupCertified: boolean; waiverWitnessCount: number; scoringDay?: string | null
    movePlans?: Array<{ checkedAt: string; steps: Array<{ kind: string; playerName: string; fromSlot: string | null; dropPlayerName: string | null }> }>
    players: Array<{ playerId: string; playerName: string; slotType: string; injuryStatus: string | null; kickoffAt: string | null; availabilityKnown: boolean; waiverVerified: boolean; dropPlayerName?: string | null; jointPlanOnly?: boolean; hasGameOnScoringDay?: boolean }> }
}
type Claim = {
  id: string; week: number; winnerRosterId: string; loserRosterId: string; updatedAt?: string
  playerId: string | null; offeredPlayerId: string | null; counterPlayerId: string | null; settledReturnPlayerId?: string | null
  status: string; deadlineAt: string | null; selectionDeadlineAt: string | null; overflowGraceUntil: string | null
  transferredAt: string | null; resolutionNote: string | null; scoreCorrectionNeedsReversal: boolean
  /** The winner ran out of time to pick, and the commissioner can still reopen it. */
  missedSteal?: boolean
}
export type PirateDashboard = Data
type Data = {
  league: { id: string; name: string | null; sport: string; rosterLimit: number }
  matchup?: { opponentId: string; mine: number | null; theirs: number | null } | null
  rules: Partial<PirateRules> & { protectionLimit: number; claimHours: number; selectionHours: number; overflowGraceHours: number; playoffClaims: boolean }
  season: { season?: number; playoffStartWeek: number }
  week: number
  lockAt: string | null
  canEditProtections: boolean
  protectionsEnabled?: boolean
  protectionLimitForViewer?: number
  advanceClaim?: { opponentId: string; playerIds: string[] } | null
  myRosterId: string | null
  rosters: Roster[]
  playerPresentation?: Record<string, PiratePlayerPresentation>
  protections: Protection[]
  lineupRulings: LineupRuling[]
  lineupPreviews: Record<string, { issues: string[]; reason: string }>
  lineupEvidence?: Record<string, LineupEvidence | null>
  claims: Claim[]
  claimEligibility?: Record<string, string[]>
}

const LIVE = ['awaiting_selection', 'selection_expired', 'pending', 'countered', 'queued']
const samplePortraits: Partial<Record<string, string>> = Object.fromEntries(
  Object.entries({ p1: '4046', q1: '4881', q5: '7569' })
    .map(([id, providerId]) => [id, 'https://sleepercdn.com/content/nfl/players/thumb/' + providerId + '.jpg']),
)

function dateText(value: string | null): string {
  if (!value) return 'Schedule pending'
  return new Date(value).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function nameOf(roster: Roster | undefined): string {
  return roster?.teamName || roster?.ownerName || 'Open team'
}

/** A player's name from any roster in the league: a stolen player may since have moved on from the winner. */
function playerName(rosters: Roster[], playerId: string | null): string {
  if (!playerId) return 'a player'
  for (const roster of rosters) {
    const hit = roster.players.find((player) => player.playerId === playerId)
    if (hit) return hit.playerName
  }
  return 'a player who has since left the league'
}

function playerStatus(player: Pick<Player, 'injuryStatus' | 'byeWeek'>, week: number) {
  const injury = player.injuryStatus?.trim()
  return [player.byeWeek === week ? 'Bye' : null, injury].filter(Boolean).join(' · ') || 'Status unknown'
}

const SLOT_WORDS: Record<string, string> = { starter: 'Starter', bench: 'Bench', ir: 'IR', taxi: 'Taxi' }
function slotWord(slot: string) {
  const key = slot.trim().toLowerCase()
  if (['bn', 'be'].includes(key)) return 'Bench'
  if (['il', 'il+', 'il_plus', 'reserve', 'ir+', 'injured_reserve'].includes(key)) return 'IR'
  // Redraft stores a starting slot by position (QB, UTIL, FLEX, etc.).
  return SLOT_WORDS[key] ?? (key ? 'Starter · ' + key.toUpperCase() : 'Slot unknown')
}

/** The claim's state as the viewer should read it. */
function statusWord(claim: Claim, isWinner: boolean, isLoser: boolean): string {
  switch (claim.status) {
    case 'awaiting_selection': return isWinner ? 'Your pick' : 'Waiting for a pick'
    case 'queued': return 'Transfer queued'
    case 'selection_expired': return 'Pick window closed'
    case 'pending': return isLoser ? 'Waiting for your answer' : 'Waiting for an answer'
    case 'countered': return isWinner ? 'Counteroffer for you' : 'Counteroffer sent'
    default: return claim.status.replaceAll('_', ' ')
  }
}

/** One sentence: who is taking whom, from whom. */
function claimSentence(claim: Claim, winner: string, loser: string, isWinner: boolean, isLoser: boolean, rosters: Roster[]): string {
  const player = playerName(rosters, claim.playerId)
  const who = isWinner ? 'You' : winner
  switch (claim.status) {
    case 'awaiting_selection':
      return isWinner ? `You beat ${loser}. Pick one unlocked player to take.` : `${winner} beat ${isLoser ? 'you' : loser} and is picking a player to take.`
    case 'selection_expired':
      return `${isWinner ? 'You' : winner} didn’t pick a player from ${isLoser ? 'you' : loser} in time.`
    case 'pending':
      return `${who} ${isWinner ? 'are' : 'is'} taking ${player} from ${isLoser ? 'you' : loser}.`
    case 'countered':
      return `${isLoser ? 'You' : loser} asked for ${playerName(rosters, claim.counterPlayerId)} back in return for ${player}.`
    default:
      return `${winner} and ${loser}: ${player}.`
  }
}

function PiratePlayerSummary({ player, presentation, sport, week, statusWeek, prefix, slot }: {
  player: Pick<Player, 'playerName' | 'position' | 'team' | 'injuryStatus' | 'byeWeek'>
  presentation?: Pick<PiratePlayerPresentation, 'headshotUrl' | 'teamLogoUrl' | 'weeks'>
  sport: string
  week: number
  statusWeek: number
  prefix?: string
  slot?: string
}) {
  const result = presentation?.weeks[week]
  const stats = result ? [result.points == null ? null : String(result.points) + ' pts', ...result.stats].filter(Boolean) : []
  return (
    <span className="pr-player-summary flex min-w-0 items-center gap-3 text-left">
      <PlayerAvatar name={player.playerName} headshotUrl={presentation?.headshotUrl}
        teamLogoUrl={presentation?.teamLogoUrl} team={player.team} sport={sport} />
      <span className="min-w-0">
        <span className="pr-text block break-words text-sm font-semibold">{prefix}{player.playerName}</span>
        <span className="pr-muted block text-xs"><span>{[player.position, player.team || 'FA', slot].filter(Boolean).join(' · ')}</span> · {playerStatus(player, statusWeek)}</span>
        {stats.length > 0 && <span className="pr-muted block text-xs tabular-nums">Week {week} · {stats.join(' · ')}</span>}
      </span>
    </span>
  )
}

export type PirateAction = 'protections' | 'steal'

type PreviewOutcome = { kind: 'protected' | 'picked' | 'passed'; playerId?: string; returnId?: string }

function PracticeResult({ result, data, selected, onNext, onDone }: {
  result: PreviewOutcome; data: Data; selected: string[]
  onNext?: (step: PirateAction) => void; onDone?: (summary: string) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  const own = data.rosters.find(r => r.id === data.myRosterId)!
  const rival = data.rosters.find(r => r.id === data.claims[0]?.loserRosterId)
  const pick = rival?.players.find(p => p.playerId === result.playerId)
  const sent = own.players.find(p => p.playerId === result.returnId)
  const protecting = result.kind === 'protected'
  const after = own.players.filter(p => p !== sent)
  if (pick) after.unshift({ ...pick, slotType: 'bench' })
  return <div className="pr pr-practice">
    <div className="pr-home-art">
      <div className="pr-home-kicker"><Anchor size={16} aria-hidden />Practice · Week 6</div>
      <h2 tabIndex={-1} ref={heading}>{protecting ? 'You won your matchup!' : pick ? pick.playerName + ' joined your team' : 'You passed on the steal'}</h2>
      <p>{protecting ? 'You beat Davy Jones Lockers. Their protected players are off limits. Choose one of the others.'
        : pick ? 'The response window closed. AllFantasy moved the player automatically.'
        : 'Both rosters stay the same. You can try another matchup whenever you like.'}</p>
    </div>
    {protecting ? <>
      <strong>{selected.length} protected at kickoff</strong>
      <div className="pr-practice-picks">{selected.map(id => <span key={id}><Shield size={14} aria-hidden />{playerName([own], id)}</span>)}</div>
    </> : pick ? <>
      <strong>{own.teamName} · {after.length} players</strong>
      <div className="pr-row pr-practice-player">
        <PlayerAvatar name={pick.playerName} headshotUrl={samplePortraits[pick.playerId]} sport="NFL" team={pick.team} />
        <span><b>{pick.playerName}</b><br />{pick.position} · {pick.team} · Bench</span>
        <strong className="pr-gold">Added</strong>
      </div>
      <p>{sent ? 'In this example, your opponent accepted ' + sent.playerName + ' in return.'
        : 'You kept your entire team. You’re one player over the limit. Free a spot within 24 hours in this example.'}</p>
      <details><summary>View example roster</summary>
        {after.map(p => <div className="pr-practice-player" key={p.id}><b>{p.playerName}</b><span>{p.position} · {slotWord(p.slotType)}</span></div>)}
      </details>
    </> : null}
    <button type="button" className="pr-btn-gold" onClick={() => protecting ? onNext?.('steal') : onDone?.(
      pick ? pick.playerName + ' joined your bench.' + (sent ? ' You sent ' + sent.playerName + ' back.' : '') : 'You passed. Both rosters stayed the same.'
    )}>
      {protecting ? 'Choose your steal' : 'Finish preview'}
    </button>
  </div>
}

export function PirateHome({ leagueId, isCommissioner, focus, preview = false, onPreviewStep, onPreviewDone }: {
  leagueId: string; isCommissioner: boolean; focus?: PirateAction; preview?: boolean
  onPreviewStep?: (step: PirateAction) => void; onPreviewDone?: (summary: string) => void
}) {
  const [result, setResult] = useState<PreviewOutcome | null>(null)
  const [data, setData] = useState<Data | null>(null)
  const [viewRosterId, setViewRosterId] = useState('')
  const [openClaimRosters, setOpenClaimRosters] = useState<Record<string, boolean>>({})
  const [selected, setSelected] = useState<string[]>([])
  const [commissionerPicks, setCommissionerPicks] = useState<Record<string, string>>({})
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [offered, setOffered] = useState<Record<string, string>>({})
  const [ranking, setRanking] = useState<string[]>([])
  const [rankCandidate, setRankCandidate] = useState('')
  const [counter, setCounter] = useState<Record<string, string>>({})
  const [reviewReason, setReviewReason] = useState<Record<string, string>>({})
  const [lineupReason, setLineupReason] = useState<Record<string, string>>({})
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showVideo, setShowVideo] = useState(false)
  const [celebration, setCelebration] = useState<{ winner: string; loser: string } | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async (preserve?: { week: number; picks?: string[]; ranks?: string[] }) => {
    let next: Data
    if (preview) {
      const example = pirateState(focus === 'steal' ? 'winner' : focus ? 'quiet' : 'tour')
      // The whole deck (no focus) shows every part at once: locks, a steal to choose and an earlier steal.
      // A focused step plays one sample week end to end. Preview choices are never sent to a league.
      next = !focus ? example : {
        ...example, week: 6, lineupPreviews: {},
        rosters: piratePracticeRosters.map(r => ({ ...r, players: r.players.map(p => ({
          ...p, injuryStatus: p.slotType === 'ir' ? 'Out' : 'Active',
        })) })),
        protections: example.protections.filter(p => p.rosterId !== example.myRosterId),
      }
    } else {
      const response = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/pirate`, { cache: 'no-store' })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || 'Unable to load the Pirate League.')
      next = payload as Data
    }
    setData(next)
    const keep = next.canEditProtections && preserve?.week === next.week ? preserve : null
    const rankedTeam = next.rosters.find(r => r.id === next.advanceClaim?.opponentId)
    setRanking((keep?.ranks ?? next.advanceClaim?.playerIds ?? []).filter(id => rankedTeam?.players.some(p => p.playerId === id)))
    const own = next.protections.find((set) => set.rosterId === next.myRosterId && set.week === next.week)
    const mine = next.rosters.find(r => r.id === next.myRosterId)
    setSelected(keep?.picks?.filter(id => mine?.players.some(p => p.playerId === id)) ?? (own?.status === 'active' && Array.isArray(own.playerIds) ? own.playerIds : []))
  }, [focus, leagueId, preview])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    refresh().catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Unable to load') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [refresh])

  const playoffStart = piratePlayoffStart(data?.rules ?? {}, data?.season.season)
  const playoffNote = piratePlayoffStartNote(data?.rules ?? {}, data?.season.season)
  const houseRules = [...pirateHouseRuleLines(data?.rules ?? {}), ...(playoffNote ? [playoffNote] : [])]
  const byId = useMemo(() => new Map((data?.rosters ?? []).map((roster) => [roster.id, roster])), [data?.rosters])
  const rosters = data?.rosters ?? []
  const myRoster = data?.myRosterId ? byId.get(data.myRosterId) : undefined
  const mySet = data?.protections.find((set) => set.rosterId === data.myRosterId && set.week === data.week)
  const selectedSet = new Set(selected)

  async function mutate(url: string, body: Record<string, unknown>, celebrate = false) {
    if (preview) {
      setError('')
      if (!focus) setMessage(url.endsWith('/protections') && body.action !== 'rank_claim' ? 'Example protections saved.' : 'Example claim recorded.')
      else if (focus === 'protections') setResult({ kind: 'protected' })
      else if (body.action === 'pass') setResult({ kind: 'passed' })
      else if (body.action === 'select' && typeof body.playerId === 'string') {
        setResult({ kind: 'picked', playerId: body.playerId,
          returnId: typeof body.offeredPlayerId === 'string' ? body.offeredPlayerId : undefined })
      }
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch(url, {
        method: url.endsWith('/pirate') ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || 'Action failed')
      setMessage(payload.message || 'Saved.')
      await refresh(data ? {
        week: data.week,
        picks: url.endsWith('/protections') && !body.action ? undefined : selected,
        ranks: body.action === 'rank_claim' ? undefined : ranking,
      } : undefined)
      window.dispatchEvent(new Event('pirate-protections-updated'))
      if (celebrate && payload.claim?.status === 'transferred' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const claim = payload.claim as Claim | undefined
        if (claim) setCelebration({
          winner: nameOf(data?.rosters.find((roster) => roster.id === claim.winnerRosterId)),
          loser: nameOf(data?.rosters.find((roster) => roster.id === claim.loserRosterId)),
        })
        setShowVideo(true)
        window.setTimeout(() => setShowVideo(false), 5000)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  function toggle(playerId: string) {
    if (!data?.canEditProtections || mySet?.status === 'void') return
    setError('')
    setMessage('')
    if (selectedSet.has(playerId)) {
      setSelected(selected.filter((id) => id !== playerId))
      return
    }
    if (selected.length >= (data.protectionLimitForViewer ?? data.rules.protectionLimit)) {
      setError(`You can lock ${(data.protectionLimitForViewer ?? data.rules.protectionLimit)} players. Unlock one before adding another.`)
      return
    }
    setSelected([...selected, playerId])
  }

  const base = `/api/leagues/${encodeURIComponent(leagueId)}/pirate`
  const claimUrl = (claimId: string) => `${base}/claims/${encodeURIComponent(claimId)}`
  const commissionerUrl = (claimId: string) => `${claimUrl(claimId)}/commissioner`
  const activeClaims = data?.claims.filter((claim) => LIVE.includes(claim.status)) ?? []
  const settledClaims = data?.claims.filter((claim) => claim.status === 'transferred') ?? []
  const voidedClaims = data?.claims.filter((claim) => ['void', 'score_corrected', 'reversed'].includes(claim.status)) ?? []
  const missedSteals = data?.claims.filter((claim) => claim.missedSteal && (isCommissioner || claim.winnerRosterId === data.myRosterId)) ?? []
  const rosterOverflow = Math.max(0, (myRoster?.players.length ?? 0) - (data?.league.rosterLimit ?? 0))
  const overflowGraceUntil = data?.claims.filter((claim) => claim.winnerRosterId === data.myRosterId && claim.status === 'transferred' && claim.overflowGraceUntil)
    .map((claim) => claim.overflowGraceUntil!).sort()[0] ?? null
  /** A claim waiting on THIS viewer: their pick, their answer, or a counter to them. */
  const needsMe = activeClaims.some((claim) =>
    (claim.status === 'awaiting_selection' && claim.winnerRosterId === data?.myRosterId)
    || (claim.status === 'pending' && claim.loserRosterId === data?.myRosterId)
    || (claim.status === 'countered' && claim.winnerRosterId === data?.myRosterId))

  const draftChoices = useRef({ picks: selected, ranks: ranking })
  useEffect(() => { draftChoices.current = { picks: selected, ranks: ranking } }, [selected, ranking])
  const [expiredLock, setExpiredLock] = useState<string | null>(null)
  useEffect(() => {
    if (!data || preview) return
    const now = Date.now()
    const times = [data.lockAt, ...data.claims.flatMap(c => [c.selectionDeadlineAt, c.deadlineAt])]
      .map(d => Date.parse(d ?? '')).filter(t => t > now)
    if (!times.length) return
    const timer = setTimeout(() => {
      if (data.lockAt && Date.parse(data.lockAt) <= Date.now()) setExpiredLock(data.lockAt)
      refresh({ week: data.week, ...draftChoices.current }).catch(() => setError('Deadline reached. Reload to check the current week.'))
    }, Math.min(2147483647, Math.min(...times) - now + 150))
    return () => clearTimeout(timer)
  }, [data, preview, refresh])
  const locksOpen = Boolean(data?.canEditProtections && (preview || !expiredLock || expiredLock !== data.lockAt))
  const showPlayer = (playerId: string | null | undefined, week: number, candidate?: Player, prefix?: string, slot?: string, statusWeek = week) => {
    if (!data || !playerId) return null
    const previewHeadshot = preview ? samplePortraits[playerId] : undefined
    const presentation = data.playerPresentation?.[playerId]
    const display = previewHeadshot ? { headshotUrl: previewHeadshot, teamLogoUrl: null, weeks: {} } : presentation
    const rosterPlayer = candidate ?? rosters.flatMap((roster) => roster.players).find((row) => row.playerId === playerId)
    const player = rosterPlayer ?? presentation
    return player ? <PiratePlayerSummary player={player} presentation={display} sport={data.league.sport}
      week={week} statusWeek={statusWeek} prefix={prefix} slot={slot ?? (rosterPlayer && slotWord(rosterPlayer.slotType))} /> : null
  }
  const playerOptionLabel = (player: Player, week: number, statusWeek = week) => {
    const points = data?.playerPresentation?.[player.playerId]?.weeks[week]?.points
    return [player.playerName, player.position, player.team, slotWord(player.slotType), playerStatus(player, statusWeek), points == null ? null : String(points) + ' pts'].filter(Boolean).join(' · ')
  }
  const viewedRoster = byId.get(viewRosterId) ?? myRoster
  const viewingOwn = viewedRoster?.id === myRoster?.id
  const viewedSet = data?.protections.find(set => set.week === data.week && set.rosterId === viewedRoster?.id)
  const published = Boolean(data?.lockAt && new Date(data.lockAt).getTime() <= Date.now())
  const viewingLocks = new Set(viewedSet?.status === 'active' && (viewingOwn || published) ? viewedSet.playerIds : [])
  const protectionDeck = data && data.protectionsEnabled !== false ? (
    <section id="pw-protect" key="deck" data-testid="pirate-protection-deck" className="pr-card overflow-hidden rounded-[20px]">
      <div className="p-5 sm:p-6" style={{ borderBottom: '1px solid var(--pr-line)' }}>
        <div className="flex items-start justify-between gap-3">
          <div>
            {/* 2026-11-24 audit: after the lock it still said "Lock your players · lock up to 3" over tappable rows. */}
            <h3 className="pr-text text-xl font-black">{focus ? viewingOwn ? preview ? 'Choose up to 3 players' : `Week ${data.week} · ${selected.length} of ${data.protectionLimitForViewer ?? data.rules.protectionLimit} protected` : `Week ${data.week} · ${viewedRoster?.players.length ?? 0} players` : locksOpen ? 'Lock your players' : 'Your locks this week'}</h3>
            <p className="pr-muted mt-1 text-sm leading-5">
              {locksOpen
                ? focus ? preview ? 'Tap any starter, bench or IR player to keep them safe from a steal.' : 'Choose starters, bench or IR. Protections lock at the first game.' : 'Locked players can’t be taken this week. Pick from your starters, bench or IR; unused locks are lost when games start.'
                : data.lockAt ? 'These protections are locked for the week.' : 'Protections open when the schedule is set.'}
            </p>
          </div>
          <LockKeyhole className="pr-gold shrink-0" size={24} aria-hidden />
        </div>
      </div>
      {!myRoster ? (
        <p className="pr-text2 p-6 text-sm">Claim a team in this league to set its locks.</p>
      ) : (
        <div className="p-4 sm:p-6">
          {rosters.length > 1 ? <label className="pr-roster-picker">Team roster <select className="pr-field" value={viewedRoster?.id ?? ''} onChange={event => setViewRosterId(event.target.value)}>{rosters.map(roster => <option key={roster.id} value={roster.id}>{nameOf(roster)}{roster.id === myRoster?.id ? ' (you)' : ''}</option>)}</select></label> : null}
          {viewedRoster?.avatarUrl ? <div className="pr-roster-identity"><PlayerAvatar name={nameOf(viewedRoster)} headshotUrl={viewedRoster.avatarUrl} /><strong>{nameOf(viewedRoster)}</strong></div> : null}
          {!viewingOwn && !published ? <p className="pr-muted text-sm">This team’s choices are private until the first game starts.</p> : null}
          {viewingOwn && mySet?.status === 'void' && <p className="pr-alert mb-4 rounded-xl px-4 py-3 text-sm">All your locks were cancelled for this week: {mySet.voidReason === 'over_limit' ? 'too many players were submitted' : mySet.voidReason === 'illegal_lineup' ? 'the commissioner ruled your lineup illegal when a replacement was available' : 'a change was attempted after games began'}.</p>}
          {viewingOwn && myRoster && locksOpen && mySet?.status !== 'void' && <ProtectionCoach data={data} team={myRoster} selected={selected} busy={busy} apply={ids => { setSelected(ids); setError(''); setMessage('') }} />}
          <p className="pr-muted mb-2 text-xs">Full roster · {viewedRoster?.players.length ?? 0} players</p>
          <div className="pr-protection-options grid gap-2">
            {!locksOpen || !viewingOwn || mySet?.status === 'void' ? (
              viewedRoster?.players.length ? viewedRoster.players.map((player) => (
                <div key={player.id} data-testid={viewingLocks.has(player.playerId) ? `pirate-locked-${player.playerId}` : undefined} className="pr-row flex min-h-[56px] items-center justify-between gap-3 rounded-xl px-3 py-2.5">
                  {showPlayer(player.playerId, data.week - 1, player, undefined, slotWord(player.slotType), data.week)}
                  {viewingLocks.has(player.playerId) ? <span className="pr-gold shrink-0 text-xs font-bold">Protected</span> : published || viewingOwn ? <span className="pr-muted text-xs">{viewedSet?.status === 'void' && viewedSet.playerIds.includes(player.playerId) ? 'Protection dropped' : 'Unprotected'}</span> : null}
                </div>
              )) : <p className="pr-muted py-4 text-sm">No players on this roster yet.</p>
            ) : myRoster.players.map((player) => {
              const locked = selectedSet.has(player.playerId)
              return (
                <button
                  key={player.id}
                  type="button"
                  disabled={!data.canEditProtections || mySet?.status === 'void' || busy}
                  onClick={() => toggle(player.playerId)}
                  aria-pressed={locked}
                  aria-label={`${locked ? 'Unlock' : 'Lock'} ${player.playerName}`}
                  className="pr-row flex min-h-[56px] items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition disabled:cursor-not-allowed"
                >
                  {showPlayer(player.playerId, data.week - 1, player, undefined, slotWord(player.slotType), data.week)}
                  {locked && <span className="pr-gold ml-auto text-xs font-bold">{viewingLocks.has(player.playerId) ? focus ? 'Protected' : 'Locked' : 'Selected'}</span>}
                  <span className="pr-lock flex size-9 shrink-0 items-center justify-center rounded-lg" aria-hidden><LockKeyhole size={17} /></span>
                </button>
              )
            })}
            {locksOpen && !myRoster.players.length && <p className="pr-muted py-6 text-sm">Your roster is empty. Draft players before locking any.</p>}
          </div>
          {viewingOwn && locksOpen && mySet?.status !== 'void' ? (
            <div className={focus ? 'pr-save' : undefined}>
            {focus && <span aria-live="polite">{selected.length} of {data.protectionLimitForViewer ?? data.rules.protectionLimit} selected</span>}
            <button
              type="button"
              disabled={busy || !data.lockAt || (preview && !selected.length)}
              onClick={() => mutate(`${base}/protections`, { rosterId: myRoster.id, week: data.week, playerIds: selected })}
              className="pr-btn-gold mt-4 min-h-[48px] w-full rounded-xl px-4 py-3 text-sm font-black disabled:cursor-not-allowed disabled:opacity-45"
            >{busy ? 'Saving…' : preview ? 'Save protections' : 'Save locks'}</button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  ) : null

  const advanceRoster = data?.advanceClaim ? byId.get(data.advanceClaim.opponentId) : null
  const advancePick = data && advanceRoster ? (
    <section className="pr-card min-w-0 rounded-[20px] p-5 sm:p-6" id="pw-rank" aria-label="Advance claims">
      <h3 className="pr-text text-xl font-black">Rank your claim picks</h3>
      <p className="pr-muted mt-1 text-sm">If you win, your highest eligible pick from {nameOf(advanceRoster)} is claimed. Your list is private.</p>
      <ol className="mt-3 space-y-2">
        {ranking.map((playerId, index) => (
          <li key={playerId} className="pr-well flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2">
            {showPlayer(playerId, data.week - 1, advanceRoster.players.find((player) => player.playerId === playerId), String(index + 1) + '. ', undefined, data.week)
              ?? <span className="pr-text">{index + 1}. {playerName([advanceRoster], playerId)}</span>}
            {data.canEditProtections && <div className="flex flex-wrap gap-2">
              <button type="button" className="pr-btn min-h-[44px] rounded-lg px-3 text-xs" disabled={index === 0}
                onClick={() => setRanking((current) => current.map((id, position) => position === index - 1 ? playerId : position === index ? current[index - 1]! : id))}>
                Move up
              </button>
              <button type="button" className="pr-btn min-h-[44px] rounded-lg px-3 text-xs"
                onClick={() => setRanking((current) => current.filter((id) => id !== playerId))}>Remove</button>
            </div>}
          </li>
        ))}
      </ol>
      {data.canEditProtections && data.myRosterId ? (
        <div className="mt-3 grid min-w-0 gap-2">
          <select aria-label="Player to rank" className="pr-field min-h-[44px] min-w-0 rounded-lg px-3"
            value={rankCandidate} onChange={(event) => setRankCandidate(event.target.value)}>
            <option value="">Choose an opponent’s player</option>
            {advanceRoster.players.filter((player) => !ranking.includes(player.playerId))
              .map((player) => <option key={player.id} value={player.playerId}>{playerOptionLabel(player, data.week - 1, data.week)}</option>)}
          </select>
          {showPlayer(rankCandidate, data.week - 1, advanceRoster.players.find((player) => player.playerId === rankCandidate), undefined, undefined, data.week)}
          {myRoster && advanceRoster.players.some(p => p.playerId === rankCandidate) && <StealPreview data={data}
            team={myRoster} incoming={advanceRoster.players.find(p => p.playerId === rankCandidate)!} week={data.week - 1} advance />}
          <button type="button" className="pr-btn min-h-[44px] rounded-lg" disabled={!rankCandidate || ranking.length >= 5}
            onClick={() => { setRanking([...ranking, rankCandidate]); setRankCandidate('') }}>Add to ranking</button>
          <button type="button" className="pr-btn-gold min-h-[44px] rounded-lg" disabled={busy}
            onClick={() => mutate(`${base}/protections`, { action: 'rank_claim', rosterId: data.myRosterId, week: data.week, playerIds: ranking })}>
            Save private picks
          </button>
        </div>
      ) : null}
      <details className="mt-3"><summary>Full opposing roster ({advanceRoster.players.length})</summary>
        <ul className="pr-claim-options mt-2">
          {advanceRoster.players.map(player => {
            const set = data.protections.find(item => item.week === data.week && item.rosterId === advanceRoster.id)
            const locked = set?.status === 'active' && set.playerIds.includes(player.playerId)
            return <li key={player.id} className="pr-row pr-claim-option">
              {showPlayer(player.playerId, data.week - 1, player, undefined, slotWord(player.slotType), data.week)}
              <span className="pr-claim-status">{locked ? 'Protected' : published ? 'Unprotected' : 'Protections private'}</span>
            </li>
          })}
        </ul>
      </details>
    </section>
  ) : null

  const visibleClaims = focus === 'steal' ? activeClaims.filter(claim => claim.winnerRosterId === data?.myRosterId || claim.loserRosterId === data?.myRosterId) : activeClaims
  // Same line as the review list draws (reviewReasonFor), so every "Missed pick" there has an open row to land on.
  const newMisses = missedSteals.filter((claim) => claim.week >= (data?.week ?? 0) - 1)
  const oldMisses = missedSteals.filter((claim) => !newMisses.includes(claim))
  const missedRow = (claim: Claim) => {
    if (!data) return null
    const line = `Week ${claim.week}: ${claim.winnerRosterId === data.myRosterId ? 'You' : nameOf(byId.get(claim.winnerRosterId))} didn’t pick a player from ${claim.loserRosterId === data.myRosterId ? 'you' : nameOf(byId.get(claim.loserRosterId))} in time.`
    if (!isCommissioner) return <p key={claim.id} className="pr-text2 mt-2 text-sm leading-6">{line} Your commissioner can reopen it.</p>
    return (
      <details key={claim.id} id={`pw-review-${claim.id}`} data-testid={`pirate-missed-${claim.id}`} className="pr-well mt-2 rounded-xl px-3">
        <summary className="pr-text2 min-h-[44px] cursor-pointer py-3 text-sm font-semibold leading-5">{line}</summary>
        <div className="pw-recovery grid min-w-0 gap-2 pb-3">
          <p className="pr-muted text-xs leading-5">Reopening gives the winner up to {data.rules.selectionHours} more {data.rules.selectionHours === 1 ? 'hour' : 'hours'} to pick. They can take anyone who was unlocked that week and is still on the team.</p>
          <input aria-label={`Reason for reopening the Week ${claim.week} steal`} maxLength={500} placeholder="Reason both managers will see" value={reviewReason[claim.id] ?? ''} onChange={(e) => setReviewReason({ ...reviewReason, [claim.id]: e.target.value })} className="pr-field min-h-[44px] w-full min-w-0 rounded-lg px-3 text-sm" />
          <button type="button" disabled={busy || (reviewReason[claim.id] ?? '').trim().length < 5} onClick={() => mutate(commissionerUrl(claim.id), { action: 'restore', reason: reviewReason[claim.id] })} className="pr-btn-gold min-h-[44px] w-full rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-45">Reopen this steal</button>
        </div>
      </details>
    )
  }
  const claimBoard = data ? (
    <section id="pw-claims" key="claims" data-testid="pirate-claim-board" className="pr-card rounded-[20px] p-5 sm:p-6">
      {!focus ? <><h3 className="pr-text text-xl font-black">Claims</h3>
      <p className="pr-muted mt-1 text-sm leading-6">When a matchup ends, the winner takes one unlocked player from the team they beat. That team can accept, or ask for a player back.</p></> : null}
      <div className={focus ? 'space-y-3' : 'mt-5 space-y-3'}>
        {visibleClaims.map((claim) => {
          const winner = byId.get(claim.winnerRosterId)
          const loser = byId.get(claim.loserRosterId)
          const isWinner = data.myRosterId === claim.winnerRosterId
          const isLoser = data.myRosterId === claim.loserRosterId
          const protection = data.protections.find((set) => set.rosterId === claim.loserRosterId && set.week === claim.week)
          const lineupRuling = data.lineupRulings?.find((ruling) => ruling.claimId === claim.id)
          const evidence = data.lineupEvidence?.[claim.id]
          const lineupPreview = data.lineupPreviews?.[claim.id]
          const winnerLocks = data.protections.find(set => set.rosterId === claim.winnerRosterId && set.week === claim.week)
          const counterOptions = winner?.players.filter(player =>
            winnerLocks?.status !== 'active' || !winnerLocks.playerIds.includes(player.playerId))
          const locked = new Set(protection?.status === 'active' ? protection.playerIds : [])
          const eligible = data.claimEligibility?.[claim.id]
          const claimRoster = loser?.players ?? []
          const claimable = claimRoster.filter((player) => !locked.has(player.playerId) && (!eligible || eligible.includes(player.playerId)))
          const claimableIds = new Set(claimable.map(player => player.playerId))
          const availability = (player: Player) => locked.has(player.playerId) ? 'Protected' : claimableIds.has(player.playerId) ? 'Eligible to steal' : 'Ineligible for this claim'
          const overdue = ['pending', 'countered', 'queued'].includes(claim.status) && Boolean(claim.deadlineAt) && new Date(claim.deadlineAt!).getTime() <= Date.now()
          // Review opens itself only when there is something to review.
          const reviewNeeded = Boolean(reviewReasonFor(data, claim, Date.now()))
          const reviewOpen = reviewNeeded && !isWinner && !isLoser
          return (
            <div id={`pw-claim-${claim.id}`} key={claim.id} data-testid={`pirate-claim-${claim.id}`} className="pr-well rounded-2xl p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="pr-gold text-xs font-bold">Week {claim.week} · {statusWord(claim, isWinner, isLoser)}</span>
                <Skull size={16} className="pr-gold" aria-hidden />
              </div>
              {loser?.avatarUrl ? <div className="pr-roster-identity"><PlayerAvatar name={nameOf(loser)} headshotUrl={loser.avatarUrl} /><strong>{nameOf(loser)}</strong></div> : null}
              <p className="pr-text mt-2 text-sm font-semibold leading-6">{claimSentence(claim, nameOf(winner), nameOf(loser), isWinner, isLoser, rosters)}</p>
              {claim.playerId && <div className="mt-2">{showPlayer(claim.playerId, claim.week)}</div>}
              {lineupRuling && <p className="pr-well pr-text2 mt-2 rounded-lg px-3 py-2 text-xs">{lineupRuling.source === 'automatic' ? 'Automatic lineup ruling' : 'Lineup ruling'}: <strong className="pr-text">{lineupRuling.decision === 'forfeit' ? 'locks removed' : 'locks kept'}</strong>. {lineupRuling.reason}</p>}
              {claim.offeredPlayerId && claim.status === 'pending' && <div className="mt-2">
                <p className="pr-text2 text-xs">{data.rules.exchangeRequiresConsent
                  ? 'The offered player moves only if the offer is accepted.'
                  : 'The offered player moves if the offer is accepted or goes unanswered.'}</p>
                {showPlayer(claim.offeredPlayerId, claim.week, undefined, 'Offered back: ') ??
                  <p className="pr-text2 text-xs">Offered back: {playerName(rosters, claim.offeredPlayerId)}</p>}
              </div>}
              {claim.counterPlayerId && claim.status === 'countered' && <div className="mt-2">
                {showPlayer(claim.counterPlayerId, claim.week, undefined, 'Requested back: ')}
              </div>}
              {claim.deadlineAt && ['pending', 'countered'].includes(claim.status) && <p className="pr-muted mt-1 text-xs">Moves automatically {dateText(claim.deadlineAt)} if nobody answers.</p>}
              {!preview && claim.selectionDeadlineAt && claim.status === 'awaiting_selection' && <p className="pr-muted mt-1 text-xs">Pick by {dateText(claim.selectionDeadlineAt)}.</p>}
              {claim.status === 'queued' && <p className="pr-muted mt-1 text-xs">Transfer paused while the schedule is verified. The claim will retry automatically.</p>}
              {claim.status === 'selection_expired' && <p className="pr-warn mt-1 text-xs">The commissioner can pick for the winner.</p>}
              {protection?.status === 'void' || lineupRuling?.decision === 'forfeit' ? <p className="pr-warn mt-2 text-sm">Protections dropped{protection?.voidReason === 'illegal_lineup' || lineupRuling?.decision === 'forfeit' ? ' · illegal lineup at lock' : ''}.</p>
                : preview || evidence?.decision === 'legal' ? <p className="pr-muted mt-2 text-sm">Legal lineup at lock · protections stand.</p>
                : lineupRuling?.decision === 'excused' || evidence?.decision === 'excused' ? <p className="pr-muted mt-2 text-sm">Lineup excused · protections stand.</p>
                : evidence?.decision === 'forfeit' ? <p className="pr-warn mt-2 text-sm">Illegal lineup flagged at lock · no forfeiture recorded.</p>
                : claim.status === 'awaiting_selection' ? <p className="pr-muted mt-2 text-sm">Lineup legality unconfirmed · saved protections stand.</p> : null}
              {claim.status === 'awaiting_selection' && isWinner && (
                <div className="mt-4 space-y-2">
                  <p className="pr-muted text-xs">{claimRoster.length} players · {claimable.length} eligible to steal</p>
                  {focus === 'steal' ? <div className="pr-claim-options" role="group" aria-label="Players you can steal">
                    {claimRoster.map(player => <button key={player.id} type="button" className="pr-row pr-claim-option"
                      disabled={busy || !claimableIds.has(player.playerId)} aria-pressed={chosen[claim.id] === player.playerId}
                      onClick={() => setChosen({ ...chosen, [claim.id]: player.playerId })}>
                      {showPlayer(player.playerId, claim.week, player, undefined, slotWord(player.slotType))}
                      <span className="pr-claim-status">{availability(player)}</span>
                      <span className="pr-claim-check" aria-hidden>{locked.has(player.playerId) ? <LockKeyhole size={14} /> : chosen[claim.id] === player.playerId ? '✓' : ''}</span>
                    </button>)}
                    {claimable.length === 0 ? <p className="pr-muted text-sm">No opposing players are eligible for this claim.</p> : null}
                  </div> : <select aria-label="Player to claim" value={chosen[claim.id] ?? ''} onChange={(e) => setChosen({ ...chosen, [claim.id]: e.target.value })} className="pr-field min-h-[44px] w-full rounded-lg px-3 text-sm">
                    <option value="">Choose an unlocked player</option>
                    {claimable.map((player) => <option key={player.id} value={player.playerId}>{playerOptionLabel(player, claim.week)}</option>)}
                  </select>}
                  {focus !== 'steal' ? <details onToggle={event => {
                    const open = event.currentTarget.open
                    setOpenClaimRosters(current => ({ ...current, [claim.id]: open }))
                  }}>
                    <summary>Full opposing roster ({claimRoster.length})</summary>
                    {openClaimRosters[claim.id] ? <ul className="pr-claim-options mt-2">
                      {claimRoster.map(player => <li key={player.id} className="pr-row pr-claim-option">
                        {showPlayer(player.playerId, claim.week, player, undefined, slotWord(player.slotType))}
                        <span className="pr-claim-status">{availability(player)}</span>
                      </li>)}
                    </ul> : null}
                  </details> : null}
                  {focus !== 'steal' ? showPlayer(chosen[claim.id], claim.week, claimable.find((player) => player.playerId === chosen[claim.id])) : null}
                  {focus && <p className="pr-text2 text-xs font-semibold">Offer a player back (optional)</p>}
                  <select aria-label="Optional player offered in return" value={offered[claim.id] ?? ''} onChange={(e) => setOffered({ ...offered, [claim.id]: e.target.value })} className="pr-field min-h-[44px] w-full rounded-lg px-3 text-sm">
                    <option value="">{focus ? 'No return player' : 'Offer nobody back (optional)'}</option>
                    {winner?.players.map((player) => <option key={player.id} value={player.playerId}>{playerOptionLabel(player, claim.week)}</option>)}
                  </select>
                  {showPlayer(offered[claim.id], claim.week, winner?.players.find((player) => player.playerId === offered[claim.id]))}
                  {focus && chosen[claim.id] && claimableIds.has(chosen[claim.id]) && (
                    <p className="pr-note rounded-lg px-3 py-2 text-sm" role="status">
                      Claim {playerName(rosters, chosen[claim.id])}{offered[claim.id] ? ' · Offer ' + playerName(rosters, offered[claim.id]) : ' · No player offered back'}
                    </p>
                  )}
                  {winner && claimableIds.has(chosen[claim.id]) && <StealPreview data={data} team={winner} week={claim.week}
                    incoming={claimable.find(p => p.playerId === chosen[claim.id])!} outgoing={winner.players.find(p => p.playerId === offered[claim.id])} />}
                  <button disabled={busy || !claimableIds.has(chosen[claim.id] ?? '')} onClick={() => mutate(claimUrl(claim.id), { action: 'select', playerId: chosen[claim.id], offeredPlayerId: offered[claim.id] || null })} className="pr-btn-gold min-h-[44px] w-full rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-45">Send claim</button>
                  <button type="button" disabled={busy} onClick={() => mutate(claimUrl(claim.id), { action: 'pass' })}
                    className="pr-btn min-h-[44px] w-full rounded-lg px-4 py-2 text-sm">Pass on this claim</button>
                </div>
              )}
              {claim.status === 'pending' && isLoser && (
                <div className="mt-4 space-y-2">
                  <button disabled={busy} onClick={() => mutate(claimUrl(claim.id), { expectedUpdatedAt: claim.updatedAt, action: 'accept' }, true)} className="pr-btn-good min-h-[44px] w-full rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-50">Accept {claim.offeredPlayerId ? 'trade' : 'claim'}</button>
                  <select aria-label="Player requested in counteroffer" value={counter[claim.id] ?? ''} onChange={(e) => setCounter({ ...counter, [claim.id]: e.target.value })} className="pr-field min-h-[44px] w-full rounded-lg px-3 text-sm">
                    <option value="">Or ask for a player back</option>
                    {counterOptions?.map((player) => <option key={player.id} value={player.playerId}>{playerOptionLabel(player, claim.week)}</option>)}
                  </select>
                  {showPlayer(counter[claim.id], claim.week, counterOptions?.find((player) => player.playerId === counter[claim.id]))}
                  <button disabled={busy || !counterOptions?.some(player => player.playerId === counter[claim.id])} onClick={() => mutate(claimUrl(claim.id), { expectedUpdatedAt: claim.updatedAt, action: 'counter', counterPlayerId: counter[claim.id] })} className="pr-btn min-h-[44px] w-full rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-45">Ask for this player</button>
                </div>
              )}
              {claim.status === 'countered' && isWinner && (
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button disabled={busy} onClick={() => mutate(claimUrl(claim.id), { expectedUpdatedAt: claim.updatedAt, action: 'accept_counter' }, true)} className="pr-btn-good min-h-[44px] rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-50">Give them that player</button>
                  <button disabled={busy} onClick={() => mutate(claimUrl(claim.id), { expectedUpdatedAt: claim.updatedAt, action: 'decline_counter' }, true)} className="pr-btn min-h-[44px] rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-50">Take original claim</button>
                </div>
              )}
              {isCommissioner && (
                <details id={`pw-review-${claim.id}`} data-testid={`pirate-commish-review-${claim.id}`} open={reviewOpen} className="mt-4 pt-3" style={{ borderTop: '1px solid var(--pr-line)' }}>
                  <summary className="pr-accent min-h-[36px] cursor-pointer text-xs font-bold">Commissioner review{reviewNeeded && !reviewOpen ? ' · needs a look' : ''}</summary>
                  {!evidence && (lineupPreview?.issues.length ?? 0) > 0 && <p className="pr-note mt-2 rounded-lg px-3 py-2 text-xs leading-5">Flagged now: {lineupPreview!.issues.join('; ')}. {lineupPreview!.reason}</p>}
                  {evidence && <details className="pr-well mt-3 rounded-xl p-3">
                    <summary className="pr-accent min-h-[44px] cursor-pointer text-sm font-bold">Captured lineup evidence · {evidence.snapshotCount} snapshots</summary>
                    <p className="pr-text2 text-xs leading-5">{evidence.reason}</p>
                    {evidence.snapshot.scoringDay && <p className="pr-accent mt-2 text-xs font-semibold">Daily lineup: {evidence.snapshot.scoringDay} · Eastern time</p>}
                    {evidence.issues.length > 0 && <p className="pr-warn mt-2 text-xs">{evidence.issues.join('; ')}</p>}
                    <p className="pr-muted mt-2 text-xs leading-5">Game lock: {dateText(evidence.eventAt)}. Captured: {dateText(evidence.snapshot.capturedAt)}. Injury feed checked: {evidence.snapshot.injurySyncAt ? dateText(evidence.snapshot.injurySyncAt) : 'Unverified'}.</p>
                    {!evidence.snapshot.lineupCertified && <p className="pr-warn mt-2 text-xs">The saved starting slots need commissioner verification.</p>}
                    <ul className="mt-3">
                      {evidence.snapshot.players.map((player) => <li key={player.playerId} className="py-2 text-xs leading-5" style={{ borderTop: '1px solid var(--pr-line)' }}>
                        <span className="pr-text font-semibold">{player.playerName}</span><span className="pr-accent ml-2">{player.slotType}</span>
                        <p className="pr-muted">{player.availabilityKnown ? player.hasGameOnScoringDay === false ? 'No game on this scoring day' : player.injuryStatus || 'No reported restriction' : 'Availability unverified'} · {dateText(player.kickoffAt)}</p>
                        {player.slotType === 'WAIVER' && <p className="pr-accent">{player.waiverVerified
                          ? player.jointPlanOnly ? 'Available only as part of the verified move plan below.' : player.dropPlayerName ? `Verified option before lock: add this player and drop ${player.dropPlayerName}.` : 'Verified immediate pickup before this lock; no drop required.'
                          : 'Pickup availability needs verification for this lock.'}</p>}
                      </li>)}
                    </ul>
                    {evidence.snapshot.movePlans?.map((plan, i) => <div key={i} className="pr-well mt-3 rounded-lg p-3">
                      <p className="pr-accent text-xs font-bold">Verified move plan · {dateText(plan.checkedAt)}</p>
                      <ol className="pr-text2 mt-2 list-decimal space-y-2 pl-5 text-xs leading-5">
                        {plan.steps.map((step, j) => <li key={j}>{step.kind === 'activate' ? `Activate ${step.playerName} from ${step.fromSlot}.`
                          : `Add ${step.playerName}${step.dropPlayerName ? ` and drop ${step.dropPlayerName}` : ''}.`}</li>)}
                        <li>Save the complete active starting lineup.</li>
                      </ol>
                    </div>)}
                    <p className="pr-muted mt-2 text-xs leading-5">Recorded move options passed the league’s checks before lock. Evidence collection does not move players. Unverified cases keep protections for commissioner review.</p>
                  </details>}
                  {LIVE.includes(claim.status) && claim.status !== 'queued' && (
                    <div className="pr-well mt-3 rounded-xl p-3">
                      <p className="pr-text text-xs font-bold">Was the losing lineup legal?</p>
                      <p className="pr-muted mt-1 text-xs leading-5">Judge only what was true before the lineup lock. If {nameOf(loser)} couldn’t fill every starting spot with active players or free agents, keep its locks. When in doubt, keep them.</p>
                      <textarea aria-label="Lock-time lineup and replacement evidence" maxLength={1000} placeholder="Which spot was empty, and which replacement was available before lock (or why none was)?" value={lineupReason[claim.id] ?? ''} onChange={(e) => setLineupReason({ ...lineupReason, [claim.id]: e.target.value })} className="pr-field mt-2 min-h-[80px] w-full rounded-lg px-3 py-2 text-sm" />
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <button disabled={busy || (lineupReason[claim.id] ?? '').trim().length < 10} onClick={() => mutate(commissionerUrl(claim.id), { action: 'lineup_ruling', decision: 'excused', reason: lineupReason[claim.id] })} className="pr-btn-good min-h-[44px] rounded-lg px-3 text-xs font-bold disabled:opacity-45">Keep locks</button>
                        <button disabled={busy || (lineupReason[claim.id] ?? '').trim().length < 10} onClick={() => mutate(commissionerUrl(claim.id), { action: 'lineup_ruling', decision: 'forfeit', reason: lineupReason[claim.id] })} className="pr-btn-bad min-h-[44px] rounded-lg px-3 text-xs font-bold disabled:opacity-45">Remove locks</button>
                      </div>
                    </div>
                  )}
                  {['awaiting_selection', 'selection_expired'].includes(claim.status) && (
                    <div className="pw-recovery mt-2 grid min-w-0 gap-2">
                      <select aria-label="Commissioner player selection" value={commissionerPicks[claim.id] ?? ''} onChange={(e) => setCommissionerPicks({ ...commissionerPicks, [claim.id]: e.target.value })} className="pr-field min-h-[44px] w-full min-w-0 rounded-lg px-3 text-sm">
                        <option value="">Pick for the winner</option>
                        {claimable.map((player) => <option key={player.id} value={player.playerId}>{playerOptionLabel(player, claim.week)}</option>)}
                      </select>
                      <button disabled={busy || !claimableIds.has(commissionerPicks[claim.id])} onClick={() => mutate(commissionerUrl(claim.id), { action: 'select', playerId: commissionerPicks[claim.id] })} className="pr-btn min-h-[44px] rounded-lg px-4 text-xs font-bold disabled:opacity-45">Start response window</button>
                    </div>
                  )}
                  {overdue && (
                    <button disabled={busy} onClick={() => mutate(commissionerUrl(claim.id), { action: 'retry' }, true)} className="pr-btn mt-2 min-h-[44px] rounded-lg px-4 text-xs font-bold disabled:opacity-45">Retry overdue transfer</button>
                  )}
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                    <input aria-label="Reason for voiding claim" maxLength={500} placeholder="Reason to cancel this claim" value={reviewReason[claim.id] ?? ''} onChange={(e) => setReviewReason({ ...reviewReason, [claim.id]: e.target.value })} className="pr-field min-h-[44px] min-w-0 rounded-lg px-3 text-sm" />
                    <button disabled={busy || (reviewReason[claim.id] ?? '').trim().length < 5} onClick={() => mutate(commissionerUrl(claim.id), { action: 'void', reason: reviewReason[claim.id] })} className="pr-btn-bad min-h-[44px] rounded-lg px-4 text-xs font-bold disabled:opacity-45">Void claim</button>
                  </div>
                </details>
              )}
            </div>
          )
        })}
        {!visibleClaims.length && <p className="pr-muted rounded-xl px-4 py-6 text-center text-sm" style={{ border: '1px dashed var(--pr-line2)' }}>{advanceRoster && focus === 'steal' ? 'If you win, the highest eligible player on your list becomes your claim.' : 'No claim is ready. When you win and the matchup is final, eligible players appear here if steals are enabled.'}</p>}
      </div>
      {!focus && missedSteals.length > 0 && (
        <div data-testid="pirate-missed-steals" className="mt-4 pt-4" style={{ borderTop: '1px solid var(--pr-line)' }}>
          <p className="pr-muted text-xs font-bold">Missed steals</p>
          {newMisses.map(missedRow)}
          {oldMisses.length > 0 && (
            <details data-testid="pirate-missed-earlier" className="mt-1">
              <summary className="pr-text2 min-h-[44px] cursor-pointer py-3 text-sm font-semibold">Earlier weeks ({oldMisses.length})</summary>
              {oldMisses.map(missedRow)}
            </details>
          )}
        </div>
      )}
      {voidedClaims.length > 0 && (
        <div data-testid="pirate-cancelled-claims" className="mt-4 pt-4" style={{ borderTop: '1px solid var(--pr-line)' }}>
          <p className="pr-muted text-xs font-bold">Cancelled claims</p>
          {voidedClaims.slice(0, 5).map((claim) => <p key={claim.id} className="pr-text2 mt-2 text-xs">Week {claim.week}: {claim.resolutionNote || 'No reason recorded'}</p>)}
        </div>
      )}
    </section>
  ) : null

  if (preview && result && data) return <PracticeResult result={result} data={data} selected={selected} onNext={onPreviewStep} onDone={onPreviewDone} />

  if (focus) return (
    <div className="pr pr-pirate-focused grid gap-3">
      {preview && <div className="pr-progress">
        <span aria-current={focus === 'protections' ? 'step' : undefined}><Shield size={15} aria-hidden /> 1 · Protect</span>
        <span aria-current={focus === 'steal' ? 'step' : undefined}><Anchor size={15} aria-hidden /> 2 · Steal</span>
      </div>}
      {loading ? <p role="status" className="pr-muted">Loading Pirate actions…</p> : null}
      {error ? <p role="alert" className="pr-alert rounded-xl p-3">{error}</p> : null}
      {message ? <p role="status" className="pr-ok rounded-xl p-3">{message}</p> : null}
      {data && !preview && <WeekGuide data={data}/>}
      {focus === 'protections' ? protectionDeck ?? (data ? <p className="pr-muted">Protections are unavailable for this week.</p> : null) : <>
        {needsMe && claimBoard}
        {advancePick}
        {!needsMe && (!advancePick || visibleClaims.length > 0) ? claimBoard : null}
      </>}
    </div>
  )

  return (
    <div className="pr pr-pirate-deck mx-auto w-full max-w-6xl pb-20">
      {/* One headline: the page header already names the league, so the banner says only what this screen is. */}
      <div className="pr-banner relative isolate overflow-hidden rounded-[24px]">
        <div className="relative flex min-h-[150px] flex-col justify-end gap-2 p-5 sm:min-h-[190px] sm:p-8">
          <p className="pr-banner-gold inline-flex items-center gap-2 text-xs font-bold"><Anchor size={14} aria-hidden /> Pirate League{data ? ` · Week ${data.week}` : ''}</p>
          <p className="pr-on-art max-w-xl text-sm leading-6 sm:text-base">{data?.rules.claimTiming === 'before_matchup' ? 'Lock your players and rank your targets before play. Win to claim your highest eligible pick.' : 'Lock your best players before the first game. Win your matchup, then take one unlocked player from the team you beat.'}</p>
        </div>
      </div>

      {loading && <p className="pr-card pr-text2 mt-6 rounded-2xl p-6 text-sm">Loading the Pirate Deck…</p>}
      {error && <p role="alert" className="pr-alert mt-5 rounded-xl px-4 py-3 text-sm">{error}</p>}
      {message && <p role="status" className={`pr-ok mt-5 rounded-xl px-4 py-3 text-sm${preview ? ' pr-toast' : ''}`}>{message}</p>}
      {data && (
        <>
          <WeeklyDeck data={data} commissioner={isCommissioner} selected={selected} ranking={ranking}/>
          {myRoster && data.league.rosterLimit > 0 && rosterOverflow > 0 && (
            <div role="status" id="pw-over" data-testid="pirate-roster-overflow" className="pr-alert mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl px-4 py-3 text-sm leading-6">
              <p>
                You have {myRoster.players.length} players and room for {data.league.rosterLimit}. Free {rosterOverflow} {rosterOverflow === 1 ? 'spot' : 'spots'}
                {overflowGraceUntil ? ` by ${dateText(overflowGraceUntil)}` : ''} — nobody is dropped for you.
              </p>
              <Link href={`/league/${encodeURIComponent(leagueId)}?tab=roster`} className="pr-link inline-flex min-h-[40px] items-center text-sm font-bold">Free a spot</Link>
            </div>
          )}
          <div className="pw-columns mt-6 grid items-start gap-5 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,.88fr)]">
            {advancePick}
            {needsMe ? [claimBoard, protectionDeck] : [protectionDeck, claimBoard]}
          </div>

          {settledClaims.length > 0 && (
            <section data-testid="pirate-plunder" className="pr-card mt-6 rounded-[20px] p-5 sm:p-6">
              <div className="flex items-center gap-2"><Sparkles size={19} className="pr-gold" aria-hidden /><h3 className="pr-text text-xl font-black">Recent plunder</h3></div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {settledClaims.slice(0, 6).map((claim) => (
                  <div key={claim.id} className="pr-note rounded-xl p-4">
                    <p className="pr-gold text-xs font-bold">Week {claim.week}</p>
                    <p className="pr-text mt-1 text-sm font-semibold">{nameOf(byId.get(claim.winnerRosterId))} took {data.playerPresentation?.[claim.playerId ?? '']?.playerName ?? playerName(rosters, claim.playerId)} from {nameOf(byId.get(claim.loserRosterId))}</p>
                    <div className="mt-2">{showPlayer(claim.playerId, claim.week)}</div>
                    {claim.settledReturnPlayerId && <div className="mt-2">{showPlayer(claim.settledReturnPlayerId, claim.week, undefined, 'Returned: ')}</div>}
                    {isCommissioner && claim.scoreCorrectionNeedsReversal && <details id={`pw-review-${claim.id}`} data-testid={`pirate-reversal-${claim.id}`} className="mt-3 space-y-2">
                      <summary className="pr-bad min-h-[36px] cursor-pointer text-xs font-semibold">The final score changed — review this steal</summary>
                      <p className="pr-muted text-xs">Reverse it after checking both rosters.</p>
                      <input aria-label="Score correction reversal reason" maxLength={500} placeholder="Reason for reversal" value={reviewReason[claim.id] ?? ''} onChange={(e) => setReviewReason({ ...reviewReason, [claim.id]: e.target.value })} className="pr-field min-h-[44px] w-full rounded-lg px-3 text-sm" />
                      <button disabled={busy || (reviewReason[claim.id] ?? '').trim().length < 5} onClick={() => mutate(commissionerUrl(claim.id), { action: 'reverse', reason: reviewReason[claim.id] })} className="pr-btn-bad min-h-[44px] rounded-lg px-4 text-xs font-bold disabled:opacity-45">Reverse this steal</button>
                    </details>}
                    <button onClick={() => {
                      setCelebration({ winner: nameOf(byId.get(claim.winnerRosterId)), loser: nameOf(byId.get(claim.loserRosterId)) })
                      setShowVideo(true)
                    }} className="pr-accent mt-3 min-h-[44px] text-xs font-bold underline underline-offset-4">Replay the steal</button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {houseRules.length > 0 && (
            <section className="pr-card mt-6 rounded-[20px] p-5 sm:p-6" data-testid="pirate-house-rules">
              <h3 className="pr-text text-lg font-black">House rules</h3>
              <ul className="pr-muted mt-2 space-y-2 text-sm leading-6">
                {houseRules.map((line) => <li key={line}>{line}</li>)}
              </ul>
            </section>
          )}

          {isCommissioner && (
            <section className="pr-card mt-6 rounded-[20px] p-5 sm:p-6">
              <h3 className="pr-text text-lg font-black">Commissioner</h3>
              <p className="pr-muted mt-1 text-sm">
                {data.rules.selectionHours} hours to pick · {data.rules.claimHours} hours to answer · {playoffStart
                  ? playoffStart.week == null ? 'playoff steals begin next season' : `playoff steals count from Week ${playoffStart.week} on`
                  : `steals ${data.rules.playoffClaims ? 'continue' : 'stop'} in the playoffs`}.
              </p>
              {/* The one editor is Settings → Pirate rules (it had a second, differently-labelled copy here). */}
              {/* Opens the editor itself: the bare Settings tab left the commissioner to find a card that was not there. */}
              <Link href={`/league/${encodeURIComponent(leagueId)}?view=settings&settingsPanel=pirate-rules`} className="pr-link mt-3 inline-flex min-h-[44px] items-center text-sm" data-testid="pirate-rules-link">Change Pirate rules in League settings</Link>
            </section>
          )}
        </>
      )}

      {showVideo && (
        <div role="dialog" aria-modal="true" aria-label="Pirate claim celebration" className="fixed inset-0 z-[120] flex items-center justify-center p-4 backdrop-blur-md" style={{ background: 'var(--pr-scrim)' }}>
          <div className="pr-banner relative w-full max-w-4xl overflow-hidden rounded-3xl">
            <video autoPlay muted playsInline poster="/images/league-types/pirate-hero.png" onEnded={() => setShowVideo(false)} className="aspect-video w-full object-cover">
              <source src="/media/league-intros/pirate-claim.mp4" type="video/mp4" />
            </video>
            <div className="absolute inset-x-0 bottom-0 px-6 pb-6 pt-12" style={{ background: 'linear-gradient(to top, var(--pr-scrim), transparent)' }}>
              <p className="pr-banner-gold text-xs font-bold">The booty changes hands</p>
              <p className="pr-on-art mt-1 text-2xl font-black sm:text-4xl">{celebration ? `${celebration.winner} claimed from ${celebration.loser}.` : 'A new player joins the crew.'}</p>
            </div>
            <button aria-label="Close celebration" onClick={() => setShowVideo(false)} className="pr-on-art absolute right-3 top-3 flex size-11 items-center justify-center rounded-full" style={{ background: 'var(--pr-scrim)' }}><X size={20} /></button>
          </div>
        </div>
      )}
    </div>
  )
}
