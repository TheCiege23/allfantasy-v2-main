'use client'

import { LeagueActions } from '@/components/core-app/LeagueActions'
import { TeamFuturePicks } from '@/components/league/TeamFuturePicks'
import { isDynastyLeague } from '@/lib/league/isDynastyLeague'
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import type { LeagueTeam } from '@prisma/client'
import type { UserLeague } from '@/app/dashboard/types'
import type { UnifiedPlayerWireDto } from '@/lib/player-data/serializeUnifiedPlayerForApi'
import { ZombieRoleActions } from '@/components/zombie/ZombieRoleActions'
import { ZombieUseItem } from '@/components/zombie/ZombieUseItem'
import { isZombieLeagueLike } from '@/lib/zombie/isZombieLeagueLike'
import { formatStoredPlayerSeasonStats } from '@/lib/player-data/adapters/waiverPlayerAdapter'
import type { PlayerMap } from '@/lib/hooks/useSleeperPlayers'
import type { ExpandedStarterSlot } from '@/lib/league/lineup-expand-template'
import { buildDisplayPlayerMap, type DisplayPlayerMap, type DisplayPlayerRecord } from '@/lib/player-data/adapters/redraftDisplayPlayers'
import { buildPlayerRow, buildSwapCandidates, initOrSyncLineupLists, type RosterLineupLists } from '@/app/league/[leagueId]/tabs/team-tab-roster-helpers'
import { resolveLineupMove, resolveLineupTap, seatStartersInSlots, startersOnBye, type LineupMoveContext, type LineupSpot, type LineupTap } from '@/lib/league/native/lineupMoves'
import { PirateProtectedBadge, usePirateRosterProtection } from '@/components/pirate/PirateRosterProtection'
import { hasPirateSurface } from '@/lib/pirate/surface'
import { isIrEligibleStatus, type IrRules } from '@/lib/roster-lineup-engine/irEligibility'
import { evaluateLineupLock } from '@/lib/league/lineup-lock'
import { writeAuthorityCopy } from '@/lib/league/write-authority'
import { invalidateIntelligence } from '@/lib/dashboard/intelligence-events'
import { useLeagueRealtimeRefresh } from '@/hooks/useLeagueRealtimeRefresh'
import { fmt1, formatRecord, optimalLineupListsRespectingLocks, ordinal, projectedTotal } from '@/lib/league/native/nativeScreenModels'
import { slotCategory } from '@/lib/league-runtime/redraftSlotType'
import type { DailyLineupDay, DailyLineupView } from '@/lib/redraft/dailyLineupView'
import { lockRowLabel } from '@/lib/league/native/lockRowLabel'
import { isGuillotineAtmosphereLeague } from '@/lib/guillotine/guillotineAtmosphere'
import { planSafeLineup } from '@/lib/guillotine/safeLineup'
import { Card, FootballRosterLegend, InjuryFlag, NflDraftDeclarationBadge, PosPill, ScreenHead, Segmented, OpponentRankChip, PlayerAvatar, PlayerNameButton, WeatherChip, rankedOpponentText, useNativePlayerCard } from './NativeScreenParts'
import { pendingFootballDraftDeclarations } from '@/lib/league/collegePro/footballDraftDeclarations'
import { WeekByPlayerCard, WeekStripCells, WeekStripHead } from './WeekByPlayerCard'
import { keepStatsTogether } from '@/lib/category-scoring/categoryLine'
import { GoalieStartChip, useGoalieStarts } from './GoalieStartChip'
import { weekByPlayer } from '@/lib/league/native/weekByPlayer'
import { AutoBenchByeToggle } from './AutoBenchByeToggle'
import { MyTeamAutomations } from './MyTeamAutomations'
import { AutomaticChangesLog } from '@/components/league/AutomaticChangesLog'
import { WelcomeBackCard } from '@/components/league/WelcomeBackCard'
import { SLEEPER_PROJECTION_SOURCE, SLEEPER_PROJECTION_TITLE } from '@/lib/redraft/nflRosterOutlookModel'
import { AF_FORM_PROJECTION_EXPLAINER, AF_FORM_PROJECTION_SOURCE, AF_POSITION_RANK_TITLE, readablePositionRank } from '@/lib/projections/dailySportFormLabels'
import { buildOfflineLineupSnapshot, readOfflineLineupSnapshot, saveOfflineLineupSnapshot, snapshotAgeLabel, type OfflineLineupSnapshot } from '@/lib/pwa/offlineLineupSnapshots'
import {
  OFFLINE_LINEUP_SYNC_EVENT,
  flushQueuedLineupEdits,
  queueLineupEdit,
  readOfflineRosterData,
  readQueuedLineupEdit,
  saveOfflineRosterData,
  type LineupSyncResult,
  type QueuedLineupEdit,
} from '@/lib/pwa/offlineLineupQueue'
import { OfflineLineupSnapshotView } from './OfflineLineupSnapshotView'
import { TeamWeekCard, useTeamWeek } from './TeamWeekCard'
import { nativeLeaguePhase } from '@/lib/league/nativeLeagueNavigation'
import { dailyOffDayIds, isOnBye } from '@/lib/league-media/redraftScreens'
import { RedraftBadge, RedraftScreen, useRedraftScreen } from './RedraftScreenParts'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { usesDynastyBackground } from '@/lib/league-media/dynastyBackground'
import { isRookieByExperience, taxiSeasonOf } from '@/lib/dynasty-core/dynastyDetails'
import { GuillotineTonightCard, useGuillyTonight } from '@/components/guillotine/GuillotineTonightCard'
import { isNativeGuillotineLeague } from '@/lib/guillotine/nativeGuillotineScreens'
import '@/components/dynasty/dynasty-details.css'

/**
 * My team / Lineup — handoff §3, `Lineup.png` / `MobileLineup.png`.
 *
 * Same reads and the same write as the existing Team tab: `/api/league/roster` for the roster and
 * slot template, `/api/leagues/roster/save` for the lineup. Swap candidates come from the Team
 * tab's own helpers (`team-tab-roster-helpers`), so eligibility is decided in one place, and the
 * server still validates every save. "Optimize lineup" proposes the exact optimum over the
 * players whose games have not started; it never moves a locked player.
 *
 * Moves work by TAP TO SWAP (tap a player or slot, then tap where he goes — Sleeper's model, the one
 * that works on a phone), by the "Move" list, or by DRAG (the grip handle, @dnd-kit). All go through
 * `resolveLineupMove`, so slot eligibility (`playerEligibleForSlot`), lock and IR rules are decided
 * once, and both end in the same `save`. Dropping on an occupied slot swaps; dropping a starter on
 * the bench leaves his slot empty; IR takes only an IR-eligible designation under the league's flags.
 * Each saved starter carries his slot index (lib/league/lineupSlotPositions.ts), so the empty slot is
 * still where he left it after a reload.
 *
 * Guilly leagues only (2026-12-03): "Safe lineup" beside Optimize. In a chopped league avoiding last place matters
 * more than the most points, so it proposes the lineup with the highest FLOOR (lib/guillotine/safeLineup.ts — the
 * same lock-respecting optimiser, scored on projection less a position and injury volatility penalty). It shows the
 * swaps first and applies them through the same `save` as every other move; nothing new writes a lineup.
 */
type DbRoster = {
  source?: string
  roster: unknown
  unifiedRoster?: UnifiedPlayerWireDto[]
  nativePlayerFallback?: PlayerMap
  rosterId?: string
  /** Echoed back on save as `expectedLineupVersion` (lib/roster/lineupVersion.ts). */
  lineupVersion?: string
  faabRemaining?: number | null
  leagueWeek?: number
  starterSlots?: ExpandedStarterSlot[]
  canEditLineup?: boolean
  lineupLockHelp?: string | null
  /** Daily-lineup leagues only: the week day by day (`lib/redraft/dailyLineupView.ts`). */
  dailyLineups?: DailyLineupView | null
  slotLimits?: { bench?: number | null; ir?: number | null; taxi?: number | null } | null
  /** Per-player locks from the server's lock context (kickoff, daily-lineup schedule locks). */
  lineupLock?: { locked?: boolean; reason?: string | null; lockedPlayerIds?: string[] | null; perPlayerReasons?: Record<string, string> | null } | null
  irRules?: IrRules | null
  /**
   * Dynasty taxi tenure (lib/taxi/taxiMaxYears.ts): the league's max seasons on the squad (null is no
   * limit) and each taxi player's completed seasons on one. Absent outside a native dynasty league.
   */
  taxiTenure?: { maxYears: number | null; seasonsUsed: Record<string, number> } | null
  /** MLB/NHL Fantrax prospects and SOCCER youth now on a pro roster (lib/devy/prospectCallUps.ts); absent elsewhere. */
  calledUpProspects?: string[] | null
}
/** Absent `irRules` (older server): only explicit IR designations qualify, never a league option. */
const STRICT_IR_RULES: IrRules = { irAllowOut: false, irAllowCovid: false, irAllowSuspended: false, irAllowNA: false, irAllowDNR: false, irAllowDoubtful: false }
const DRAG_PREFIX = 'player:'

function spotFromDropId(id: string): LineupSpot | null {
  if (id === 'bench') return { kind: 'bench' }
  if (id === 'ir') return { kind: 'ir' }
  if (id === 'taxi') return { kind: 'taxi' }
  const m = /^slot:(\d+)$/.exec(id)
  return m ? { kind: 'starter', slotIndex: Number(m[1]) } : null
}

/** Pointer first (touch and mouse land where the finger is); keyboard drags have no pointer. */
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args)
  return hits.length ? hits : closestCenter(args)
}

/** A drop target. `state` is set only while a drag is live: would this drop be accepted? */
function DropZone({ id, state, as = 'div', className, label, moving, row, children }: { id: string; state?: 'ok' | 'no'; as?: 'div' | 'section'; className?: string; label?: string; moving?: boolean; row?: boolean; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id })
  const Tag = as
  return (
    <Tag ref={setNodeRef} className={className} aria-label={label} data-moving={moving || undefined} data-dnd={row || undefined} data-drop={state} data-over={(isOver && Boolean(state)) || undefined}>
      {children}
    </Tag>
  )
}

function DragHandle({ id, name }: { id: string; name: string }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `${DRAG_PREFIX}${id}` })
  return (
    <button type="button" ref={setNodeRef} className="nls-drag" data-dragging={isDragging || undefined} {...attributes} {...listeners} aria-label={`Drag ${name}`}>
      <svg viewBox="0 0 10 16" width="10" height="16" aria-hidden="true"><g fill="currentColor"><circle cx="2" cy="2" r="1.5" /><circle cx="8" cy="2" r="1.5" /><circle cx="2" cy="8" r="1.5" /><circle cx="8" cy="8" r="1.5" /><circle cx="2" cy="14" r="1.5" /><circle cx="8" cy="14" r="1.5" /></g></svg>
    </button>
  )
}
type Move = { kind: 'starter'; slotIndex: number } | { kind: 'bench'; playerId: string }

const TAP_HELP = 'Tap a position badge, then tap where that player goes or who he swaps with. Tap a name for the player card. You can also drag by the handle.'

function sameTap(a: LineupTap, b: LineupTap): boolean {
  if (a.kind === 'slot' && b.kind === 'slot') return a.slotIndex === b.slotIndex
  if (a.kind === 'player' && b.kind === 'player') return a.playerId === b.playerId
  return false
}

/** What a screen reader hears for the tap target on a row. */
function tapLabel(o: { name?: string; empty: boolean; slot: string; picked: boolean; target?: 'ok' | 'no'; waiting: boolean }): string {
  const who = o.empty ? `Empty ${o.slot} slot` : `${o.name ?? 'Player'}, ${o.slot}`
  if (o.picked) return `${who}. Selected. Tap again to cancel.`
  if (o.waiting) return o.target === 'ok' ? `${who}. Tap to move here.` : `${who}. Not a legal move.`
  return o.empty ? `${who}. Tap to select.` : `${who}. Open player card.`
}

/**
 * The slot badge is the swap control, as in Sleeper: tap it, then tap where the player goes. The
 * name beside it opens the player card, so one row no longer has to mean both things.
 */
function SlotTapButton({ picked, label, disabled, onTap, children }: { picked: boolean; label: string; disabled: boolean; onTap: () => void; children: ReactNode }) {
  return (
    <button type="button" className="nls-slotbtn" aria-pressed={picked} aria-label={label} disabled={disabled} onClick={onTap} data-testid="lineup-slot-tap">
      {children}
    </button>
  )
}

/** The player cell: a button while the lineup is editable, so a row is one tap target on a phone. */
function PlayerCell({ tappable, picked, label, disabled, onTap, refAttrs, children }: { tappable: boolean; picked: boolean; label: string; disabled: boolean; onTap: (origin: HTMLElement) => void; refAttrs?: Record<string, string>; children: ReactNode }) {
  if (!tappable) return <div className="nls-player">{children}</div>
  return (
    <button type="button" className="nls-player nls-tap" aria-pressed={picked} aria-label={label} disabled={disabled} onClick={(e) => onTap(e.currentTarget)} data-testid="lineup-tap" {...refAttrs}>
      {children}
    </button>
  )
}

function kickoff(p: DisplayPlayerRecord | undefined): Date | null {
  const iso = p?.kickoffTimeIso
  if (!iso) return null
  const d = new Date(iso)
  return Number.isFinite(d.getTime()) ? d : null
}

function gameDone(p: DisplayPlayerRecord | undefined): boolean {
  const s = String(p?.gameStatus ?? p?.liveGameStatus ?? '').toLowerCase()
  return /final|complete|closed|post/.test(s)
}

/** A player is locked once his game has kicked off (per-game lock, Sleeper default). */
function isGameLocked(p: DisplayPlayerRecord | undefined, now: Date): boolean {
  const s = String(p?.gameStatus ?? p?.liveGameStatus ?? '').toLowerCase()
  if (/live|in_progress|inprogress|final|complete|closed|halftime/.test(s)) return true
  const k = kickoff(p)
  return k != null && k.getTime() <= now.getTime()
}

function gameLine(p: DisplayPlayerRecord | undefined): string {
  if (!p) return ''
  const bits: string[] = []
  if (p.team) bits.push(p.team)
  if (String(p.opponent ?? '').toUpperCase() === 'BYE') bits.push('Bye week')
  else if (p.opponent) bits.push(`${p.homeAway === 'away' ? '@' : 'vs'} ${p.opponent}`)
  if (gameDone(p)) bits.push('Final')
  else if (p.gameClock) bits.push(p.gameClock)
  else {
    const k = kickoff(p)
    if (k) bits.push(kickoffLabel(k))
  }
  return bits.join(' · ')
}

/**
 * "Fri 7:30 PM": the start in the reader's own time zone, as Sleeper shows it. The zone name was dropped
 * (polish pass, 2026-12-01): it is always the reader's own, and "EST" pushed the line to wrap on a phone.
 */
function kickoffLabel(k: Date): string {
  return k.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

/**
 * The game line, without the player's own club when his picture already carries it (the crest, or the club's
 * letters as the corner chip): every size, not only a phone (polish pass, 2026-12-01: "KC · vs SF" beside a KC badge).
 */
function gameLineNode(p: DisplayPlayerRecord | undefined, crestShown: boolean): ReactNode {
  const line = gameLine(p)
  const text = crestShown && p?.team && line.startsWith(`${p.team} · `) ? line.slice(p.team.length + 3) : line
  return rankedOpponentText(text, p?.opponent, p?.opponentRank)
}

/** `2026-10-20` → `Tue 20`, read as the calendar day it names (not shifted by the viewer's zone). */
function dayLabel(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', timeZone: 'UTC' })
}

/** NBA / NHL / MLB: "#12 C" beside the name — rank within position by season points in this league's scoring. */
function RankTag({ p }: { p: DisplayPlayerRecord | undefined }) {
  const label = readablePositionRank(p?.positionRankLabel)
  if (!p || !label) return null
  // One unit: "#18" and "PG" never split across lines on a phone.
  return <span className="nls-player-pos" style={{ whiteSpace: 'nowrap' }} title={AF_POSITION_RANK_TITLE} data-testid={`lineup-position-rank-${p.id}`}> {label}</span>
}

/** "Bye 7": the club's bye week, left off in the bye week itself (the game line already says so). */
function ByeTag({ p, onBye }: { p: DisplayPlayerRecord | undefined; onBye: boolean }) {
  // In the bye week itself the row already carries the "Bye" badge and the game line says "Bye week".
  if (!p || p.byeWeek == null || onBye || String(p.opponent ?? '').toUpperCase() === 'BYE') return null
  return <small className="nls-bye" data-testid={`lineup-bye-week-${p.id}`}>Bye {p.byeWeek}</small>
}

function untilLabel(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000))
  const h = Math.floor(m / 60)
  const d = Math.floor(h / 24)
  if (d >= 1) return `${d}d ${h % 24}h`
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`
}

export function NativeLineupScreen({ league, userTeam, onSelectTab }: { league: UserLeague; userTeam: LeagueTeam | null; onSelectTab: (id: string) => void }) {
  const declared = pendingFootballDraftDeclarations(league.sport, league.settings)
  const [data, setData] = useState<DbRoster | null>(null)
  const [lists, setLists] = useState<RosterLineupLists | null>(null)
  const { t, tInterpolate, language } = useOptionalLanguage()
  const dynasty = usesDynastyBackground(league)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [move, setMove] = useState<Move | null>(null)
  const openCard = useNativePlayerCard(league.sport)
  // This week, Sleeper-style: the team's score, projection, opponent and win chance, and each starter's points.
  const teamWeek = useTeamWeek(league.id, league.season)
  // NHL: each goalie's next start — projected from recent starts, "in net" once his game is on.
  const goalieStart = useGoalieStarts(String(league.sport ?? '').toUpperCase() === 'NHL')
  const isGoalie = (p: { position?: string | null } | undefined) => String(p?.position ?? '').toUpperCase() === 'G'
  /** Tap to swap: the first tap, waiting for the second. */
  const [picked, setPicked] = useState<LineupTap | null>(null)
  const [pendingClaims, setPendingClaims] = useState<number | null>(null)
  const [nextRunAt, setNextRunAt] = useState<string | null>(null)
  const [faabBudget, setFaabBudget] = useState<number | null>(null)
  const [now, setNow] = useState(() => new Date())
  const [pickedDay, setPickedDay] = useState<string | null>(null)
  /** Set only when the roster fetch failed for lack of a network and a saved copy exists. */
  const [offlineSnapshot, setOfflineSnapshot] = useState<OfflineLineupSnapshot | null>(null)
  /** When the roster on screen came from this device's copy rather than the server: that copy's time. */
  const [offlineSince, setOfflineSince] = useState<string | null>(null)
  /** A lineup change kept on this device and not yet accepted by the server (lib/pwa/offlineLineupQueue.ts). */
  const [pendingEdit, setPendingEdit] = useState<QueuedLineupEdit | null>(null)
  const copy =useMemo(() => writeAuthorityCopy('lineup', { platform: league.platform, settings: league.settings ?? null }), [league.platform, league.settings])
  /** Only the newest load may land: switching days quickly must not let an older day's answer win. */
  const loadSeq = useRef(0)

  /** Puts a roster answer on screen, with a not-yet-sent change on top of it when there is one for it. */
  const showRoster = useCallback((json: DbRoster, pending: QueuedLineupEdit | null) => {
    setData(json)
    const mine = pending && pending.rosterId === json.rosterId && pending.week === (json.leagueWeek ?? 1) ? pending : null
    setPendingEdit(mine)
    const slots = json.starterSlots ?? []
    if (mine) setLists(mine.lists)
    else if (slots.length) {
      const base = initOrSyncLineupLists(json.roster, slots)
      // A lineup saved with slot positions comes back slot-for-slot, holes included, and the re-seat
      // leaves it alone. One saved without them (before positions) is compacted; re-seat it.
      const byId = buildDisplayPlayerMap(json.nativePlayerFallback, json.unifiedRoster ?? [])
      setLists({ ...base, starters: seatStartersInSlots(base.starters, slots, (pid) => byId[pid]?.position) })
    } else setLists(null)
  }, [])

  const load = useCallback(async () => {
    if (!userTeam) {
      setLoading(false)
      return
    }
    const seq = ++loadSeq.current
    setLoading(true)
    setError(null)
    try {
      // Daily leagues: the AF projection, its games and the opponent are for the day being looked at.
      const dayParam = pickedDay ? `&day=${encodeURIComponent(pickedDay)}` : ''
      const res = await fetch(`/api/league/roster?leagueId=${encodeURIComponent(league.id)}${dayParam}`, { cache: 'no-store' })
      const json = (await res.json().catch(() => ({}))) as DbRoster
      const pending = await readQueuedLineupEdit(league.id)
      if (seq !== loadSeq.current) return
      if (!res.ok) {
        setError(res.status === 404 ? 'No roster yet for your team.' : 'We could not load your roster.')
        setData(null)
        return
      }
      showRoster(json, pending)
      setOfflineSince(null)
      setOfflineSnapshot(null)
      // The editor's own data, so the whole screen — editing included — opens with no network next time.
      if (!pickedDay) void saveOfflineRosterData(league.id, json)
    } catch {
      // The fetch itself failed — no network, not a server answer. Fall back to what this screen kept
      // on its last online load: the full roster if there is one (editable; changes are queued), else the
      // read-only snapshot. Only an error when there is nothing to show.
      const cached = pickedDay ? null : await readOfflineRosterData<DbRoster>(league.id)
      const pending = await readQueuedLineupEdit(league.id)
      const snapshot = cached ? null : await readOfflineLineupSnapshot(league.id)
      if (seq !== loadSeq.current) return
      if (cached) {
        showRoster(cached.data, pending)
        setOfflineSince(cached.savedAt)
      } else if (snapshot) setOfflineSnapshot(snapshot)
      else setError('We could not load your roster.')
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }, [league.id, userTeam, pickedDay, showRoster])

  useEffect(() => {
    void load()
  }, [load])
  // Back online: reload, which replaces the offline copy with the live lineup.
  useEffect(() => {
    const onOnline = () => void load()
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [load])
  // A change kept on this device was sent (components/pwa/OfflineLineupSync.tsx says how it went):
  // show what the server now holds.
  useEffect(() => {
    const onSync = (e: Event) => {
      const r = (e as CustomEvent<LineupSyncResult>).detail
      if (r?.leagueId !== league.id || r.outcome === 'kept') return
      setPendingEdit(null)
      void load()
    }
    window.addEventListener(OFFLINE_LINEUP_SYNC_EVENT, onSync)
    return () => window.removeEventListener(OFFLINE_LINEUP_SYNC_EVENT, onSync)
  }, [league.id, load])
  useLeagueRealtimeRefresh(league.id, (env) => {
    const t = String(env.eventType ?? '')
    if (t === 'player_changed' || t === 'league_changed' || t.includes('score')) void load()
  })
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(t)
  }, [])
  useEffect(() => {
    const id = encodeURIComponent(league.id)
    let cancelled = false
    void Promise.all([
      fetch(`/api/waiver-wire/leagues/${id}/claims`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`/api/waiver-wire/leagues/${id}/state`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`/api/waiver-wire/leagues/${id}/settings`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([claims, state, settings]) => {
      if (cancelled) return
      const rows = Array.isArray(claims?.claims) ? (claims.claims as Array<{ status?: string }>) : null
      setPendingClaims(rows ? rows.filter((c) => !c.status || c.status === 'pending').length : null)
      const nr = state?.state?.nextRunAt
      setNextRunAt(typeof nr === 'string' ? nr : null)
      const b = Number(settings?.faabBudget)
      setFaabBudget(settings?.waiverType === 'faab' && Number.isFinite(b) && b > 0 ? b : null)
    })
    return () => {
      cancelled = true
    }
  }, [league.id])

  const players: DisplayPlayerMap = useMemo(() => buildDisplayPlayerMap(data?.nativePlayerFallback, data?.unifiedRoster ?? []), [data])
  const recordedRosterStats = useMemo(() => {
    const summary = new Map<string, string[]>()
    if (dynasty) for (const player of data?.unifiedRoster ?? []) {
      const recorded = player.normalizedStats?.cacheStats
      const line = formatStoredPlayerSeasonStats(player.sport || league.sport || '', recorded, 2)
      if (line.length) summary.set(player.id, line)
    }
    return summary
  }, [data?.unifiedRoster, dynasty, league.sport])

  // Redraft (lib/league-media/redraftIdentity.ts): sport position chips and the bye / off-day badge.
  const rd = useRedraftScreen(league)
  // A Guilly league with daily lineups: "What you need tonight" on game days (lib/guillotine/tonightNeed.ts). The
  // server answers null on a day with no games, so the card is simply absent then.
  const guillyTonight = useGuillyTonight(league.id, isNativeGuillotineLeague(league) && Boolean(data?.dailyLineups))
  const tournament = league.leagueVariant === 'season_tournament' ||
    Boolean((league.settings as { seasonTournament?: unknown } | null)?.seasonTournament)
  // Daily leagues: players whose team has no game on the day shown — only when the day's schedule was read.
  const offDay = useMemo(() => (rd && data?.dailyLineups ? dailyOffDayIds(data.unifiedRoster as Array<{ id: string; periodOpponent?: string | null }> | undefined) : new Set<string>()), [rd, data])
  const slots = useMemo(() => data?.starterSlots ?? [], [data])
  const daily = data?.dailyLineups ?? null
  // A category or roto league has no fantasy points, so the week reads in its categories, never as points a day.
  const weekCategories = daily?.categories ?? null
  const weekRows = useMemo(() => (daily?.categories ? null : weekByPlayer(daily)), [daily])
  /*
   * The week on each lineup row (owner, 2026-12-02: one view, "a combination of sleeper, fantrax and AF"): the days of
   * this week for the strip, even before anyone has a stat line (the cells are then blank), and each player's row.
   */
  const stripDays = useMemo(
    () => (daily?.categories ? null : weekRows?.days ?? daily?.days.map((d) => ({ day: d.day, status: d.status, starterPoints: d.starterPoints })) ?? null),
    [weekRows, daily],
  )
  const weekRowById = useMemo(() => new Map((weekRows?.rows ?? []).map((r) => [r.playerId, r])), [weekRows])
  const weekLock = useMemo(
    () =>
      data?.leagueWeek
        ? evaluateLineupLock({ sport: String(league.sport ?? 'NFL'), now, leagueWeek: data.leagueWeek, editingWeek: data.leagueWeek, dailyLineups: Boolean(daily) })
        : null,
    [data?.leagueWeek, league.sport, now, daily],
  )
  // Daily leagues: the day being looked at. Only today is edited; a save applies to today and every later day.
  // A week that has not started yet (a league drafted mid-season starts at the next week) opens on its
  // first day, which is edited: a save made before the week decides every day of it from the first.
  const weekNotStarted = Boolean(daily && daily.days.length && daily.days.every((d) => d.status === 'future'))
  const fallbackDay = daily ? (daily.days.find((d) => d.status === 'today') ?? (weekNotStarted ? daily.days[0] : daily.days[daily.days.length - 1]) ?? null) : null
  const viewDay: DailyLineupDay | null = daily ? daily.days.find((d) => d.day === (pickedDay ?? daily.today)) ?? fallbackDay : null
  const editsFirstDay = weekNotStarted && Boolean(viewDay && viewDay.day === daily?.days[0]?.day)
  const viewingOtherDay = Boolean(viewDay && viewDay.status !== 'today' && !editsFirstDay)
  // Today outside the week: ask for the shown day's games and projections, not today's (often none).
  const fallbackDayKey = fallbackDay?.day ?? null
  const todayInWeek = Boolean(daily?.days.some((d) => d.status === 'today'))
  useEffect(() => {
    if (!pickedDay && fallbackDayKey && !todayInWeek) setPickedDay(fallbackDayKey)
  }, [pickedDay, fallbackDayKey, todayInWeek])
  // The server's lock (resolveFullLineupLockContext) is the rule: per player, from the schedule, in every
  // sport. The time-of-day guess below is only for a payload without one — re-applying it locked every
  // player from Sunday 1 PM ET, so a Sunday-night starter could not be swapped before his game.
  const lineupOpen = typeof data?.lineupLock?.locked === 'boolean' ? !data.lineupLock.locked : Boolean(weekLock && !weekLock.locked)
  const editable = Boolean(data?.rosterId && lists && data.canEditLineup !== false && lineupOpen && !viewingOtherDay)
  const serverLocked = useMemo(() => new Set(data?.lineupLock?.lockedPlayerIds ?? []), [data])
  const locked = useCallback((id: string) => serverLocked.has(id) || isGameLocked(players[id], now), [serverLocked, players, now])
  const lockReason = useCallback(
    (id: string): string | undefined => {
      const r = data?.lineupLock?.perPlayerReasons?.[id]
      if (r) return r
      if (isGameLocked(players[id], now)) return 'His game has started.'
      if (!serverLocked.has(id)) return undefined
      // A daily league locks a started player for today only (lineupLockService's own wording), not the week
      // (polish pass, 2026-12-02: NBA rows read "Until next week").
      return daily ? "This player's game today has started; he is locked until tomorrow." : 'Locked for this scoring period.'
    },
    [data, players, now, serverLocked, daily],
  )
  const canIr = useCallback((id: string) => isIrEligibleStatus(data?.irRules ?? STRICT_IR_RULES, players[id]?.injuryStatus), [data, players])
  const pirate = hasPirateSurface(league)
  const protections = usePirateRosterProtection(pirate ? league.id : null)
  const irReturns = pirate ? (lists?.ir ?? []).filter(id => {
    const status = players[id]?.injuryStatus?.trim().toUpperCase()
    return Boolean(status && !['UNKNOWN', 'UNDISCLOSED', 'UNAVAILABLE'].includes(status) &&
      !/^(IR\+|IL\+|IL\s?\d+)$|INJURED (LIST|RESERVE)/.test(status) && !canIr(id))
  }) : []
  const irCapacity = data?.slotLimits?.ir ?? null
  /** Bench spots the commissioner set (roster positions → BN); each unfilled one shows as an open slot. */
  const benchCapacity = data?.slotLimits?.bench ?? null
  const hasIr = (irCapacity ?? 0) > 0 || Boolean(lists?.ir.some(Boolean))
  const taxiCapacity = data?.slotLimits?.taxi ?? null
  /** Shown when the league has a taxi squad, or when someone already sits on one. */
  const hasTaxi = (taxiCapacity ?? 0) > 0 || Boolean(lists?.taxi.some(Boolean))

  const nextLock = useMemo(() => {
    if (!lists) return null
    let best: Date | null = null
    for (const id of [...lists.starters, ...lists.bench]) {
      const k = kickoff(players[id])
      if (k && k.getTime() > now.getTime() && (!best || k < best)) best = k
    }
    return best
  }, [lists, players, now])

  /** Weekly lineups only: a daily league has no bye weeks, only days without a game. */
  const byeStarters = useMemo(
    () => (lists && editable && !daily ? startersOnBye(lists.starters, (id) => players[id], data?.leagueWeek) : []),
    [lists, editable, daily, players, data?.leagueWeek],
  )

  const savingRef = useRef(false)
  const save = useCallback(
    async (next: RosterLineupLists) => {
      if (!data?.rosterId || !editable || savingRef.current) return false
      savingRef.current = true
      setSaving(true)
      try {
        const roster = {
          // Each starter carries his slot, so an empty slot reloads where the manager left it.
          starters: next.starters.flatMap((id, slotIndex) => (id ? [{ ...buildPlayerRow(id, players), slotIndex }] : [])),
          bench: next.bench.map((id) => buildPlayerRow(id, players)),
          // The save route admits an IR row by its status, so send the real designation, not 'healthy'.
          ir: next.ir.map((id) => ({ ...buildPlayerRow(id, players), status: String(players[id]?.injuryStatus ?? 'healthy').toLowerCase() })),
          taxi: next.taxi.map((id) => buildPlayerRow(id, players)),
          devy: next.devy.map((id) => buildPlayerRow(id, players)),
        }
        const rosterId = data.rosterId
        const week = data.leagueWeek ?? 1
        // No network: keep the change on this device; it is sent, and judged by the server, on reconnect.
        // A change already waiting goes the same way even online, so the two are sent as one, in order.
        const keep = async (quiet: boolean) => {
          const stored = await queueLineupEdit({ leagueId: league.id, rosterId, week, roster, lists: next, baseVersion: data.lineupVersion ?? null })
          if (!stored) {
            toast.error('Lineup was not saved. You are offline and this device could not keep the change.')
            return false
          }
          setPendingEdit(stored)
          setLists(next)
          setMove(null)
          setPicked(null)
          if (!quiet) toast.success('Saved on this device', { description: 'It will be sent when you are back online. A player whose game starts before then cannot be moved.' })
          return true
        }
        const online = !offlineSince && (typeof navigator === 'undefined' || navigator.onLine !== false)
        if (!online) return await keep(false)
        if (pendingEdit) {
          const kept = await keep(true)
          if (kept) void flushQueuedLineupEdits()
          return kept
        }
        let res: Response
        try {
          res = await fetch('/api/leagues/roster/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ leagueId: league.id, rosterId, week, roster, ...(data.lineupVersion ? { expectedLineupVersion: data.lineupVersion } : {}) }),
          })
        } catch {
          // The request never reached the server — the connection dropped. Keep it rather than lose it.
          return await keep(false)
        }
        const j = (await res.json().catch(() => ({}))) as { writeAuthority?: { copy?: { title?: string; detail?: string } }; error?: string; code?: string; lineupVersion?: string }
        if (!res.ok) {
          toast.error(j.error ? `Lineup was not saved: ${j.error}` : 'Lineup was not saved. Your previous lineup is still active.')
          // Built on a roster that has since changed: show the current one rather than the stale screen.
          if (j.code === 'LINEUP_CONFLICT') void load()
          return false
        }
        const c = j.writeAuthority?.copy ?? copy
        toast.success(c.title ?? copy.title, { description: c.detail || undefined })
        // The next move is built on this save, before the reload below lands.
        if (j.lineupVersion) setData((d) => (d ? { ...d, lineupVersion: j.lineupVersion } : d))
        setLists(next)
        setMove(null)
        setPicked(null)
        invalidateIntelligence({ leagueId: league.id, reason: 'lineup_saved' })
        void load()
        return true
      } catch {
        toast.error('Lineup was not saved. Your previous lineup is still active.')
        return false
      } finally {
        savingRef.current = false
        setSaving(false)
      }
    },
    [data, editable, players, league.id, copy, load, offlineSince, pendingEdit],
  )

  const moveCtx: LineupMoveContext | null = useMemo(
    () =>
      lists
        ? { lists, slots, positionOf: (id: string) => players[id]?.position, isLocked: locked, lockReason, canIr, limits: { bench: data?.slotLimits?.bench ?? null, ir: hasIr ? irCapacity : 0, taxi: hasTaxi ? taxiCapacity : 0 } }
        : null,
    [lists, slots, players, locked, lockReason, canIr, data?.slotLimits?.bench, hasIr, irCapacity, hasTaxi, taxiCapacity],
  )
  const tryMove = useCallback((playerId: string, target: LineupSpot) => (moveCtx ? resolveLineupMove(moveCtx, playerId, target) : null), [moveCtx])
  const doMove = useCallback(
    (playerId: string, target: LineupSpot) => {
      const r = tryMove(playerId, target)
      if (!r || !editable) return
      if (!r.ok) {
        if (!r.noop) toast.error(r.reason)
        return
      }
      void save(r.next)
    },
    [tryMove, editable, save],
  )

  const [dragId, setDragId] = useState<string | null>(null)
  const sensors = useSensors(
    // A short travel before a drag starts, so a tap on the handle (or a scroll) is never a drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor),
  )
  const onDragStart = useCallback((e: DragStartEvent) => {
    const id = String(e.active.id)
    setDragId(id.startsWith(DRAG_PREFIX) ? id.slice(DRAG_PREFIX.length) : null)
  }, [])
  const onDragEnd = useCallback(
    (e: DragEndEvent) => {
      setDragId(null)
      const id = String(e.active.id)
      const target = e.over ? spotFromDropId(String(e.over.id)) : null
      if (!id.startsWith(DRAG_PREFIX) || !target) return
      doMove(id.slice(DRAG_PREFIX.length), target)
    },
    [doMove],
  )
  const spotLabel = useCallback(
    (dropId: string) => {
      const t = spotFromDropId(dropId)
      if (!t) return 'nowhere'
      return t.kind === 'starter' ? `the ${slots[t.slotIndex]?.label ?? ''} slot` : t.kind === 'ir' ? 'injured reserve' : t.kind === 'taxi' ? 'the taxi squad' : 'the bench'
    },
    [slots],
  )
  const nameOf = useCallback((dragKey: string | number) => players[String(dragKey).slice(DRAG_PREFIX.length)]?.name ?? 'player', [players])
  const announcements: Announcements = useMemo(
    () => ({
      onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}.`,
      onDragOver: ({ active, over }) => (over ? `${nameOf(active.id)} is over ${spotLabel(String(over.id))}.` : `${nameOf(active.id)} is not over a lineup spot.`),
      onDragEnd: ({ active, over }) => (over ? `${nameOf(active.id)} dropped on ${spotLabel(String(over.id))}.` : `${nameOf(active.id)} was dropped.`),
      onDragCancel: ({ active }) => `Moving ${nameOf(active.id)} was cancelled.`,
    }),
    [nameOf, spotLabel],
  )
  /** While dragging, every target says whether the drop would be accepted. */
  const dropState = (target: LineupSpot): 'ok' | 'no' | undefined => {
    if (!dragId) return undefined
    return tryMove(dragId, target)?.ok ? 'ok' : 'no'
  }

  /** Tap to swap: what the second tap would do, for every row and section while a first tap waits. */
  const tapMove = (second: LineupTap) => (picked && lists ? resolveLineupTap(lists, picked, second) : null)
  const tapState = (second: LineupTap): 'ok' | 'no' | undefined => {
    if (!picked || dragId || sameTap(picked, second)) return undefined
    const m = tapMove(second)
    return m && tryMove(m.playerId, m.target)?.ok ? 'ok' : 'no'
  }
  const onTap = (tap: LineupTap) => {
    if (!editable || saving || !lists) return
    if (picked && sameTap(picked, tap)) return setPicked(null)
    const m = picked ? tapMove(tap) : null
    if (m) {
      setPicked(null)
      doMove(m.playerId, m.target)
      return
    }
    // A first tap, or a second tap that makes no move: it becomes the new first tap.
    if (tap.kind === 'section') return setPicked(null)
    const id = tap.kind === 'player' ? tap.playerId : lists.starters[tap.slotIndex] ?? ''
    if (id && locked(id)) {
      toast.error(lockReason(id) ?? 'This player is locked.')
      return setPicked(null)
    }
    setMove(null)
    setPicked(tap)
  }
  useEffect(() => {
    if (!picked) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPicked(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picked])
  /** Section header button: "Move here" while a first tap could land in this section. */
  const sectionTap = (section: 'bench' | 'ir' | 'taxi', label: string) =>
    picked && tapState({ kind: 'section', section }) === 'ok' ? (
      <button type="button" className="nls-btn" data-size="sm" disabled={saving} onClick={() => onTap({ kind: 'section', section })}>
        Move to {label}
      </button>
    ) : null

  const optimal = useMemo(() => (lists && editable ? optimalLineupListsRespectingLocks(slots, lists, players, locked) : null), [lists, editable, slots, players, locked])
  // Guilly: the safest legal lineup (lib/guillotine/safeLineup.ts). Never in a best ball league, which sets nothing.
  const guilly = isGuillotineAtmosphereLeague(league) && !league.bestBallMode
  const safePlan = useMemo(
    () => (guilly && lists && editable ? planSafeLineup({ slots, lists, players, isLocked: locked, offDay }) : null),
    [guilly, lists, editable, slots, players, locked, offDay],
  )
  const [safeOpen, setSafeOpen] = useState(false)

  // Keep the device's offline copy current. Only the live lineup is saved — a past or future day in a
  // daily league is a view of another day, not what the reader would want to see with no signal.
  const teamName = userTeam?.teamName ?? ''
  useEffect(() => {
    // Not while a change is unsent: the cold-launch page would show it as the lineup the server holds.
    if (!data || !lists || !slots.length || !teamName || viewingOtherDay || pendingEdit) return
    void saveOfflineLineupSnapshot(
      buildOfflineLineupSnapshot({
        leagueId: league.id,
        leagueName: league.name,
        sport: String(league.sport ?? ''),
        teamName,
        week: data.leagueWeek,
        slots,
        lists,
        players,
      }),
    )
  }, [data, lists, slots, players, teamName, viewingOtherDay, pendingEdit, league.id, league.name, league.sport])

  if (!userTeam) {
    return (
      <div className="nls" data-testid="native-lineup-screen">
        <ScreenHead title="My team" />
        <Card><p>You have not claimed a team in this league yet. Ask your commissioner for an invite.</p></Card>
      </div>
    )
  }

  const record = formatRecord({ wins: userTeam.wins, losses: userTeam.losses, ties: userTeam.ties })
  const place = ordinal(userTeam.currentRank)
  const startersProj = lists ? projectedTotal(lists.starters, players) : null
  // Headshots and crests on every sport: a row with no image still gets initials and its club's
  // abbreviation in the crest corner (PlayerAvatar), so rows read the same across sports.
  const showMedia = tournament || Object.values(players).some((p) => p.headshotUrl || p.imageUrl || p.teamLogoUrl || p.team)
  const afFormProjected = Object.values(players).some((p) => p.projectionsSource === AF_FORM_PROJECTION_SOURCE)
  const faab = data?.faabRemaining ?? null
  const runLabel = nextRunAt ? new Date(nextRunAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : null

  const lastDay = daily?.days[daily.days.length - 1]?.day
  const lockText = !data
    ? null
    : editsFirstDay && viewDay
      ? `Your season starts ${dayLabel(viewDay.day)}. Set your lineup now: it carries to every day until you change it. ${TAP_HELP}`
      : viewDay && viewDay.status === 'past'
      ? `${dayLabel(viewDay.day)} is over. This is the lineup that scored that day.`
      : viewDay && viewDay.status === 'future'
        ? `Your lineup carries forward to ${dayLabel(viewDay.day)}. Changes you make today apply to every remaining day this week.`
        : !editable
          ? (typeof data.lineupLock?.locked === 'boolean' ? data.lineupLock.reason : weekLock?.reason) ?? data.lineupLockHelp ?? 'Lineup changes are closed right now.'
          : daily
            ? `Each player locks when his game starts. Changes apply today${lastDay ? ` through ${new Date(`${lastDay}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })}` : ''}. ${TAP_HELP}`
            : `${data.lineupLockHelp ?? 'Each game locks at kickoff.'} ${TAP_HELP}`

  /** Redraft only: a real bye (weekly) or a day with no game (daily). Nothing when the data does not say. */
  const dayBadge = (id: string) => {
    if (!rd || !id) return null
    if (daily) return offDay.has(id) && (!viewDay || viewDay.status !== 'past') ? <RedraftBadge tone="off" testId={`lineup-off-day-${id}`}>Off day</RedraftBadge> : null
    return isOnBye(players[id], data?.leagueWeek) ? <RedraftBadge tone="off" testId={`lineup-bye-${id}`}>Bye</RedraftBadge> : null
  }

  const renderPastDay = (d: DailyLineupDay) => {
    const ids = Object.keys(d.slots)
    const starters = ids.filter((id) => slotCategory(d.slots[id]) === 'starter')
    const others = ids.filter((id) => slotCategory(d.slots[id]) !== 'starter')
    const row = (id: string) => (
      <li key={`${d.day}-${id}`}>
        <div className="nls-lrow" data-cols="3">
          <PosPill label={slotCategory(d.slots[id]) === 'starter' ? d.slots[id] : slotCategory(d.slots[id]) === 'bench' ? 'BN' : d.slots[id].toUpperCase()} />
          <div className="nls-pl">
            <PlayerAvatar name={players[id]?.name} headshotUrl={players[id]?.headshotUrl ?? players[id]?.imageUrl} teamLogoUrl={players[id]?.teamLogoUrl} team={players[id]?.team} sport={league.sport} empty={!players[id]} />
            <div className="nls-player"><strong>{players[id]?.name ?? 'Unknown player'}</strong><small data-line={d.lines?.[id] ? 'true' : undefined}>{d.points[id] != null ? keepStatsTogether(d.lines?.[id] || 'Played') : 'No game'}</small></div>
          </div>
          <span className="nls-proj">{weekCategories ? null : d.points[id] != null ? fmt1(d.points[id]) : '—'}</span>
        </div>
      </li>
    )
    return (
      <>
        <section className="nls-card nls-card-flush" aria-label={`Starters on ${dayLabel(d.day)}`}>
          <h3 className="nls-label nls-card-head"><span>Starters · {dayLabel(d.day)}</span><span>{weekCategories ? null : `${fmt1(d.starterPoints)} pts`}</span></h3>
          <ul className="nls-rows">{starters.length ? starters.map(row) : <li><div className="nls-lrow nls-lrow-empty"><span>No lineup was recorded for this day.</span></div></li>}</ul>
        </section>
        {others.length ? (
          <section className="nls-card nls-card-flush" aria-label={`Bench on ${dayLabel(d.day)}`}>
            <h3 className="nls-label nls-card-head">Bench</h3>
            <ul className="nls-rows">{others.map(row)}</ul>
          </section>
        ) : null}
      </>
    )
  }

  type RowKind = 'starter' | 'bench' | 'ir' | 'taxi'
  /** Dynasty taxi rows only: a Rookie badge (no completed pro seasons) and which taxi season this is. */
  const renderTaxiBadges = (id: string) => {
    const rookie = isRookieByExperience(players[id]?.years_exp)
    const tenure = data?.taxiTenure ? taxiSeasonOf(data.taxiTenure.seasonsUsed[id] ?? 0, data.taxiTenure.maxYears) : null
    // A prospect who reached the majors/NHL (owner, 2026-11-30): say so, and offer the one-tap promote.
    const calledUp = Boolean(data?.calledUpProspects?.includes(id))
    if (!rookie && !tenure && !calledUp) return null
    return (
      <>
        {calledUp ? (
          <span className="dyd-badge" data-kind="called-up" data-testid="taxi-called-up-badge" title={tInterpolate('dynasty.badge.calledUpTitle', { name: players[id]?.name ?? '' })}>
            {t('dynasty.badge.calledUp')}
          </span>
        ) : null}

        {rookie ? <span className="dyd-badge" data-kind="rookie" data-testid="taxi-rookie-badge">{t('dynasty.badge.rookie')}</span> : null}
        {tenure ? (
          <span className="dyd-badge" data-kind="taxi" data-testid="taxi-season-badge" title={tInterpolate('dynasty.badge.taxiSeasonTitle', { season: tenure.season, of: tenure.of })}>
            {tInterpolate('dynasty.badge.taxiSeason', { season: tenure.season, of: tenure.of })}
          </span>
        ) : null}
      </>
    )
  }
  const renderRow = (id: string, slot: { label: string; index?: number } | null, kind: RowKind, slotIndex?: number) => {
    const p = id ? players[id] : undefined
    const irReturn = kind === 'ir' && irReturns.includes(id)
    const showGame = !pirate || (kind !== 'ir' && !isOnBye(p, data?.leagueWeek))
    const isLocked = id ? locked(id) : false
    const reason = id && isLocked ? lockReason(id) : undefined
    const moving = Boolean(
      move &&
        ((move.kind === 'starter' && kind === 'starter' && move.slotIndex === slotIndex) ||
          (move.kind === 'bench' && kind === 'bench' && move.playerId === id)),
    )
    const pill = kind === 'starter' ? slot?.label ?? '—' : kind === 'ir' ? 'IR' : kind === 'taxi' ? 'TX' : 'BN'
    // The week's day strip on a starter or bench row of a daily-lineup league (WeekStripCells).
    const withStrip = Boolean(stripDays && (kind === 'starter' || kind === 'bench'))
    const rowClass = withStrip ? 'nls-lrow nls-lrow-week' : 'nls-lrow'
    // Redraft: a bench / IR / taxi row shows the player's own position chip (the section already says where he is).
    const rdPill = rd && kind !== 'starter' && p?.position ? p.position : null
    const tap: LineupTap = kind === 'starter' ? { kind: 'slot', slotIndex: slotIndex ?? 0 } : { kind: 'player', playerId: id }
    const isPicked = Boolean(picked && sameTap(picked, tap))
    const tapTarget = tapState(tap)
    const reasonId = reason ? `nls-lock-${kind}-${slotIndex ?? id}` : undefined
    const cardPlayer = { id: p?.id ?? id, name: p?.name, position: p?.position, team: p?.team, imageUrl: p?.headshotUrl ?? p?.imageUrl }
    /*
     * Sleeper: tapping a lineup row lists who can fill that slot (owner, 2026-12-01: "when I click the player
     * slot, it opens the player card … show me the available players for that roster slot"). The list is the
     * same swap list the Move button opens. Taps on the name, photo, badge or any button keep their own job.
     */
    const rowOpensSwap = editable && !picked && !isLocked && (kind === 'starter' || (kind === 'bench' && Boolean(id)))
    const onRowClick = rowOpensSwap
      ? (e: ReactMouseEvent) => {
          if ((e.target as HTMLElement).closest('button, a, input, select, .nls-swapper')) return
          setMove(moving ? null : kind === 'starter' ? { kind: 'starter', slotIndex: slotIndex ?? 0 } : { kind: 'bench', playerId: id })
        }
      : undefined
    const cells = (
      <>
        {editable ? <span className="nls-drag-cell">{id && !isLocked ? <DragHandle id={id} name={p?.name ?? 'player'} /> : null}</span> : null}
        {editable ? (
          <SlotTapButton
            picked={isPicked}
            label={isPicked ? `Cancel moving ${p?.name ?? `the empty ${pill} slot`}.` : `Move ${p?.name ?? `the empty ${pill} slot`}. Tap, then tap where he goes.`}
            disabled={saving}
            onTap={() => onTap(tap)}
          >
            <PosPill label={rdPill ?? pill} tone={rdPill ?? (kind === 'starter' ? slot?.label : pill)} />
          </SlotTapButton>
        ) : (
          <PosPill label={rdPill ?? pill} tone={rdPill ?? (kind === 'starter' ? slot?.label : pill)} />
        )}
        <PlayerCell
          // Editable and nothing selected: the row itself opens the swap list (Sleeper), so the cell is
          // not one big button; only the name and photo open the card. Read-only, or finishing a
          // two-tap move, the cell stays one tap target.
          tappable={editable ? Boolean(picked) : Boolean(p)}
          picked={isPicked}
          label={tapLabel({ name: p?.name, empty: !id, slot: pill, picked: isPicked, target: tapTarget, waiting: Boolean(picked) })}
          disabled={saving}
          onTap={(el) => (editable ? onTap(tap) : openCard(cardPlayer, el))}
          refAttrs={p && !editable ? openCard.refAttrs(cardPlayer) : undefined}
        >
          <span className="nls-pl" data-media={showMedia || undefined}>
            {showMedia ? (
              editable && !picked && p ? (
                <button type="button" className="nls-avatarbtn" onClick={(e) => openCard(cardPlayer, e.currentTarget)} aria-label={`Open ${p.name ?? 'player'} player card`} data-testid="lineup-avatar-card" tabIndex={-1}>
                  <PlayerAvatar name={p.name} headshotUrl={p.headshotUrl ?? p.imageUrl} teamLogoUrl={p.teamLogoUrl} team={p.team} sport={league.sport} />
                </button>
              ) : <PlayerAvatar name={p?.name} headshotUrl={p?.headshotUrl ?? p?.imageUrl} teamLogoUrl={p?.teamLogoUrl} team={p?.team} sport={league.sport} empty={!p} />
            ) : null}
            <span className="nls-pl-text">
              <strong>
                {editable && !picked && p?.name ? (
                  <PlayerNameButton name={p.name} refAttrs={openCard.refAttrs(cardPlayer)} onOpen={(el) => openCard(cardPlayer, el)}>{p.name}</PlayerNameButton>
                ) : p?.name ?? (id ? 'Unknown player' : 'Empty')}
                {id && declared.has(id) ? <NflDraftDeclarationBadge /> : null}
                {kind !== 'starter' && p?.position && !rdPill ? <span className="nls-player-pos"> {p.position}</span> : null}
                <RankTag p={p} />
                <InjuryFlag status={p?.injuryStatus} />
                {irReturn ? <span className="nls-ir-return-tag">IR ineligible</span> : null}
                {isGoalie(p) ? <GoalieStartChip entry={goalieStart(p?.name)} /> : null}
                {dayBadge(id)}
              </strong>
              {protections?.playerIds.has(id) ? <PirateProtectedBadge week={protections.week} /> : null}
              {showGame || isPicked ? <small>{kind === 'taxi' && dynasty && id ? renderTaxiBadges(id) : null}{isPicked ? 'Selected · tap where he goes' : gameLineNode(p, showMedia) || (id ? '—' : 'Open slot')}</small> : null}
              {tournament && !isPicked && p?.fantasyPointsPerGame != null && (
                <small title="Fantasy points per game">{fmt1(p.fantasyPointsPerGame)} avg</small>
              )}
              {isPicked || !id || !recordedRosterStats.has(id) ? null : (
                <small data-testid={`lineup-recorded-stats-${id}`} title="Recorded season stats">
                  {recordedRosterStats.get(id)?.join(' · ')}
                </small>
              )}
              {isPicked ? null : (
                <span className="nls-pl-meta">
                  {showGame ? <><OpponentRankChip id={p?.id} opponent={p?.opponent} rank={p?.opponentRank} />
                  <WeatherChip id={p?.id} weather={p?.gameWeather} /></> : null}
                  <ByeTag p={p} onBye={isOnBye(p, data?.leagueWeek)} />
                </span>
              )}
            </span>
          </span>
        </PlayerCell>
        {/* The one-tap promote for a called-up prospect: outside PlayerCell, which is itself a button. */}
        {kind === 'taxi' && dynasty && id && editable && data?.calledUpProspects?.includes(id) && tryMove(id, { kind: 'bench' })?.ok ? (
          <button type="button" className="nls-btn" data-size="sm" data-testid="taxi-promote" disabled={saving} onClick={() => doMove(id, { kind: 'bench' })}>
            {t('dynasty.lineup.promote')}
          </button>
        ) : null}
        {withStrip ? <WeekStripCells row={id ? weekRowById.get(id) : undefined} days={stripDays!} /> : null}
        {(() => {
          // Sleeper's column: this week's points on top once his game has started, the projection beneath.
          const wk = kind === 'starter' && id && !daily ? teamWeek?.points.get(id) : undefined
          // A bench player's points this week are shown (and say so), never counted (owner 2026-11-30).
          const benchPts = kind === 'bench' && id && !daily ? teamWeek?.benchPoints?.get(id) : undefined
          const scored = wk && wk.state !== 'upcoming' ? wk : benchPts != null ? { points: benchPts, state: 'bench' } : null
          return (
            <span className="nls-proj" data-has={p?.projectedPoints != null || scored != null || undefined} data-scored={scored ? scored.state : undefined}>
              {scored ? <b className="nls-proj-pts" data-testid={`lineup-points-${id}`} title={scored.state === 'bench' ? 'Bench points: shown, did not count' : undefined}>{fmt1(scored.points)}</b> : null}
              {scored ? (p?.projectedPoints != null ? <small>{fmt1(p.projectedPoints)}</small> : null) : fmt1(p?.projectedPoints ?? null)}
              {p?.projectedPoints != null && p.projectionsSource === SLEEPER_PROJECTION_SOURCE ? (
                <small data-testid={`lineup-proj-source-${p.id}`} title={SLEEPER_PROJECTION_TITLE}>Sleeper</small>
              ) : !scored && showMedia && p?.projectedPoints != null ? <small>proj</small> : null}
            </span>
          )
        })()}
        <span className="nls-lrow-action">
          {editable ? (
            isLocked ? (
              // A short "until when" on the row; the full sentence is the tooltip and the screen-reader text
              // (lib/league/native/lockRowLabel.ts).
              <span className="nls-lock" title={reason} data-testid={`lineup-lock-${id}`}>
                <button type="button" className="nls-lock-pill" disabled aria-describedby={reasonId}>
                  <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></svg>
                  Locked
                </button>
                <small className="nls-lock-when" aria-hidden="true">{lockRowLabel(reason)}</small>
                {reason ? <span className="nls-sr-only" id={reasonId}>{reason}</span> : null}
              </span>
            ) : kind === 'ir' || kind === 'taxi' ? (
              <button type="button" className="nls-btn" data-size="sm" disabled={saving} aria-label={`Move ${p?.name ?? 'player'} to bench`} onClick={() => doMove(id, { kind: 'bench' })}>
                To bench
              </button>
            ) : (
              <button
                type="button"
                className="nls-btn"
                data-size="sm"
                aria-expanded={moving}
                disabled={saving}
                onClick={() => setMove(moving ? null : kind === 'starter' ? { kind: 'starter', slotIndex: slotIndex ?? 0 } : { kind: 'bench', playerId: id })}
              >
                {moving ? 'Cancel' : 'Move'}
              </button>
            )
          ) : null}
        </span>
      </>
    )
    return (
      <li key={`${kind}-${slotIndex ?? id}`} id={irReturn ? 'native-ir-' + id : undefined} data-ir-return={irReturn || undefined} onClick={onRowClick} data-row-swap={rowOpensSwap || undefined} data-testid={rowOpensSwap ? 'lineup-row' : undefined}>
        {kind === 'starter' && editable ? (
          <DropZone id={`slot:${slotIndex}`} className={rowClass} row moving={moving || isPicked} state={dragId ? dropState({ kind: 'starter', slotIndex: slotIndex ?? 0 }) : tapTarget}>
            {cells}
          </DropZone>
        ) : (
          <div className={rowClass} data-moving={moving || isPicked || undefined} data-dnd={editable || undefined} data-drop={tapTarget}>
            {cells}
          </div>
        )}
        {moving && lists && (kind === 'starter' || kind === 'bench') ? renderSwapper(kind, id, slotIndex) : null}
      </li>
    )
  }

  /** The day labels above a section's rows, in the same columns as each row's strip (wide screens only). */
  const renderStripHead = (label: string) =>
    stripDays ? (
      <li key="strip-head" aria-hidden="true">
        <div className="nls-lrow nls-lrow-week nls-lrow-head" data-dnd={editable || undefined}>
          {editable ? <span /> : null}
          <span />
          <span>{label}</span>
          <WeekStripHead days={stripDays} />
          <span className="nls-proj-h">Proj</span>
          <span />
        </div>
      </li>
    ) : null

  /** Bench / IR moves for the open row, below its swap list. Every one goes through `doMove`. */
  const renderSectionMoves = (id: string, kind: 'starter' | 'bench') => {
    if (!id) return null
    const name = players[id]?.name ?? 'this player'
    const bench = kind === 'starter' ? tryMove(id, { kind: 'bench' }) : null
    const ir = hasIr && canIr(id) ? tryMove(id, { kind: 'ir' }) : null
    const taxi = hasTaxi ? tryMove(id, { kind: 'taxi' }) : null
    if (!bench && !ir && !taxi) return null
    return (
      <div className="nls-swapper-actions">
        {bench ? (
          <button type="button" className="nls-btn" data-size="sm" disabled={!bench.ok || saving} title={bench.ok ? undefined : bench.reason} onClick={() => doMove(id, { kind: 'bench' })}>
            Move to bench <span className="nls-muted">· leave slot empty</span>
          </button>
        ) : null}
        {ir ? (
          <button type="button" className="nls-btn" data-size="sm" disabled={!ir.ok || saving} title={ir.ok ? `Move ${name} to injured reserve` : ir.reason} onClick={() => doMove(id, { kind: 'ir' })}>
            Move to IR
          </button>
        ) : null}
        {taxi ? (
          <button type="button" className="nls-btn" data-size="sm" disabled={!taxi.ok || saving} title={taxi.ok ? `Move ${name} to the taxi squad` : taxi.reason} onClick={() => doMove(id, { kind: 'taxi' })}>
            {t('dynasty.lineup.moveToTaxi')}
          </button>
        ) : null}
      </div>
    )
  }

  const renderSwapper = (kind: 'starter' | 'bench', id: string, slotIndex?: number) => {
    if (!lists) return null
    if (kind === 'starter' && slotIndex != null) {
      const slot = slots[slotIndex]
      // Only players who can legally fill this slot, best projection first, as Sleeper lists them.
      const candidates = buildSwapCandidates({ lists, slot, slotIndex, players })
        .filter((c) => c.badge !== 'IR' && c.badge !== 'TX' && c.badge !== 'DV')
        .filter((c) => tryMove(c.id, { kind: 'starter', slotIndex })?.ok)
        .sort((a, b) => (players[b.id]?.projectedPoints ?? -Infinity) - (players[a.id]?.projectedPoints ?? -Infinity))
      return (
        <div className="nls-swapper">
          <p className="nls-swapper-title"><span>Swap into {slot.label}</span></p>
          {candidates.length ? (
            <ul>
              {candidates.map((c) => {
                const r = tryMove(c.id, { kind: 'starter', slotIndex })
                return (
                  <li key={c.id}>
                    <button type="button" disabled={!r?.ok || saving} onClick={() => doMove(c.id, { kind: 'starter', slotIndex })} title={r && !r.ok ? r.reason : undefined}>
                      <PosPill label={c.position} />
                      <span className="nls-pl">
                        <PlayerAvatar name={c.name} headshotUrl={players[c.id]?.headshotUrl ?? players[c.id]?.imageUrl} teamLogoUrl={players[c.id]?.teamLogoUrl} team={players[c.id]?.team ?? c.team} sport={league.sport} />
                        <span className="nls-player"><strong>{c.name}</strong><small>{c.badge === 'S' ? 'Starter' : 'Bench'} · {gameLine(players[c.id]) || c.team}</small></span>
                      </span>
                      <span className="nls-proj nls-mono">{fmt1(players[c.id]?.projectedPoints ?? null)}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="nls-muted">No one on your roster can fill this slot.</p>
          )}
          {renderSectionMoves(id, 'starter')}
        </div>
      )
    }
    const p = players[id]
    const targets = slots.map((s, i) => ({ s, i })).filter(({ i }) => tryMove(id, { kind: 'starter', slotIndex: i })?.ok)
    return (
      <div className="nls-swapper">
        <p className="nls-swapper-title"><span>Start {p?.name ?? 'this player'} in…</span></p>
        {targets.length ? (
          <ul>
            {targets.map(({ s, i }) => {
              const out = lists.starters[i] ? players[lists.starters[i]] : undefined
              return (
                <li key={i}>
                  <button type="button" disabled={saving} onClick={() => doMove(id, { kind: 'starter', slotIndex: i })}>
                    <PosPill label={s.label} />
                    <span className="nls-pl">
                      <PlayerAvatar name={out?.name} headshotUrl={out?.headshotUrl ?? out?.imageUrl} teamLogoUrl={out?.teamLogoUrl} team={out?.team} sport={league.sport} empty={!out} />
                      <span className="nls-player"><strong>{out ? `Replace ${out.name}` : 'Empty slot'}</strong><small>{out ? gameLine(out) : s.label}</small></span>
                    </span>
                    <span className="nls-proj nls-mono">{fmt1(out?.projectedPoints ?? null)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="nls-muted">No open starting slot fits his position right now.</p>
        )}
        {renderSectionMoves(id, 'bench')}
      </div>
    )
  }

  const devyIds = (lists?.devy ?? []).filter(Boolean)
  /*
   * Before the draft (Sleeper pass 2, owner 2026-11-28): no players yet, so the trade / add-drop / optimize
   * buttons, the roster-moves card and the automations have nothing to act on. Just the empty slots and the
   * way to the draft. A league that already has players in its setup phase (a dynasty offseason) is not this.
   */
  const phase = nativeLeaguePhase(league)
  const predraft = (phase === 'Setup' || phase === 'Draft') && !(lists && [...lists.starters, ...lists.bench].some(Boolean))

  return (
    <RedraftScreen identity={rd}>
    <div className="nls" data-testid="native-lineup-screen" data-rd-screen={rd ? 'lineup' : undefined}>
      <TeamWeekCard
        teamName={userTeam.teamName}
        avatarUrl={userTeam.avatarUrl}
        // "5–3 · 3rd · PF 1042.6", as the rail writes a record and place (polish pass, 2026-12-02): with "place" the
        // line wrapped on a phone and left a dot hanging at the end of the first line.
        line={`${record}${place ? `\u00a0·\u00a0${place}` : ''}\u00a0·\u00a0PF\u00a0${fmt1(userTeam.pointsFor)}`}
        week={teamWeek}
        actions={
          /*
           * One action (Sleeper pass 2): Optimize. Propose trade lives on the player card and the League tab;
           * Add / drop is the Players tab, one tap away in the bottom bar.
           */
          predraft ? null : (
            <>
              {optimal || saving ? (
                <button type="button" className="nls-btn" data-size="sm" data-variant="primary" hidden={Boolean(league.bestBallMode)} disabled={!optimal || saving} title="Start the highest projected legal lineup" onClick={() => optimal && void save(optimal)}>
                  Optimize lineup
                </button>
              ) : (
                /* Nothing to change: a quiet check, not a disabled bar that reads as broken (polish pass, 2026-12-01). */
                <span className="nls-optimal" role="status" hidden={Boolean(league.bestBallMode)} data-testid="lineup-optimal">
                  ✓ Lineup is optimal
                </span>
              )}
              {guilly && lists && editable ? (
                <button
                  type="button"
                  className="nls-btn"
                  data-size="sm"
                  aria-expanded={safeOpen}
                  disabled={!safePlan || saving}
                  title={safePlan ? 'Start the lineup with the highest floor: the safest way to stay off the bottom' : 'Your lineup already has the highest floor'}
                  onClick={() => setSafeOpen((o) => !o)}
                  data-testid="lineup-safe-button"
                >
                  {safePlan ? 'Safe lineup' : '✓ Lineup is safest'}
                </button>
              ) : null}
            </>
          )
        }
      />

      {lists && !predraft && !loading && !error && !viewingOtherDay && slots.length > 0 && (
        <LeagueActions screen="my-team" slots={slots.length} automatic={Boolean(league.bestBallMode)}
          open={slots.filter((_, i) => !lists.starters[i]).length} />
      )}
      {isZombieLeagueLike(league) && !predraft && <section className="nls-card space-y-3" aria-label="Zombie actions">
        <div className="flex flex-wrap items-center gap-2">
          <ZombieUseItem leagueId={league.id} onChange={() => void load()} />
          <a className="nls-btn inline-flex min-h-11 items-center" href={'/chimmy/chat?leagueId=' + encodeURIComponent(league.id) + '&prompt=' + encodeURIComponent('Given my Zombie league rules, eligible free agents, matchup and items, what should I do before my lineup locks?')}>Ask Chimmy</a>
        </div>
        <ZombieRoleActions leagueId={league.id} onChanged={() => void load()} />
      </section>}
      {!predraft ? <GuillotineTonightCard need={guillyTonight} lang={language} variant="lineup" /> : null}
      {safeOpen && safePlan && !predraft ? (
        <div className="nls-card" data-tone="accent" role="region" aria-label="Safe lineup" data-testid="lineup-safe-preview">
          <p>
            Play it safe: the lineup with the highest floor, so a bad week is less likely to be the bottom score. Floor{' '}
            {fmt1(safePlan.floorBefore)} → {fmt1(safePlan.floorAfter)}; projected {fmt1(safePlan.projectedBefore)} → {fmt1(safePlan.projectedAfter)}.
          </p>
          <ul style={{ margin: '12px 0 0', paddingLeft: 18 }}>
            {safePlan.swaps.map((sw) => (
              <li key={sw.slotIndex} data-testid={`lineup-safe-swap-${sw.slotIndex}`}>
                <b>{sw.slotLabel}</b>: {sw.outId ? players[sw.outId]?.name ?? 'Player' : 'Empty'} → {sw.inId ? players[sw.inId]?.name ?? 'Player' : 'Empty'}{' '}
                <span className="nls-player-pos">(floor {fmt1(sw.outFloor)} → {fmt1(sw.inFloor)})</span>
              </li>
            ))}
          </ul>
          <div className="nls-actions" style={{ marginTop: 16 }}>
            <button
              type="button"
              className="nls-btn"
              data-variant="primary"
              disabled={saving}
              onClick={() => void save(safePlan.next).then((ok) => ok && setSafeOpen(false))}
              data-testid="lineup-safe-apply"
            >
              Apply safe lineup
            </button>
            <button type="button" className="nls-btn" onClick={() => setSafeOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {predraft ? (
        <div className="nls-card" data-testid="lineup-predraft">
          <p>Your roster fills in at the draft.</p>
          <div className="nls-actions nls-actions-top">
            <button type="button" className="nls-btn" data-variant="primary" data-block="true" onClick={() => onSelectTab('draft')}>
              Go to draft
            </button>
          </div>
        </div>
      ) : null}

      {/*
        A best ball manager landed on a lineup to arrange and an Optimize button, with nothing saying
        that neither changes a score: the week's best legal lineup is counted automatically.
      */}
      {league.bestBallMode ? (
        <p className="nls-empty" role="note" data-testid="lineup-best-ball-note">
          Best ball: you don&apos;t set a lineup. Each week your highest-scoring legal lineup is counted automatically, whoever is in these slots. See the Best Ball tab for the players that counted.
        </p>
      ) : null}

      {error ? <p className="nls-error" role="alert">{error}</p> : null}
      {loading && !data ? <p className="nls-empty" role="status">Loading your roster…</p> : null}
      {!data && offlineSnapshot ? <OfflineLineupSnapshotView snapshot={offlineSnapshot} /> : null}

      {data ? (
        <div>
          <div className="nls nls-stack">
            {irReturns.length > 0 ? <aside className="nls-ir-return" aria-label="Roster change needed">
              <strong>Roster change needed</strong>
              <p>Move {irReturns.map((id, index) => <span key={id}>{index > 0 ? ', ' : ''}<a href={`#native-ir-${id}`}>{players[id]?.name ?? 'Player'}</a></span>)} to the bench. Free a roster spot first if your bench is full.</p>
            </aside> : null}
            {pendingEdit ? (
              <div className="nls-lockbar" role="status" data-testid="lineup-pending-sync">
                <span className="nls-chip" data-tone="warn">Not sent yet</span>
                <span>Your lineup changes are saved on this device and will be sent when you are back online. A player whose game starts before then cannot be moved.</span>
              </div>
            ) : offlineSince ? (
              <div className="nls-lockbar" role="status" data-testid="lineup-offline">
                <span className="nls-chip" data-tone="warn">Offline</span>
                <span>{snapshotAgeLabel(offlineSince)}. Changes you make are saved on this device and sent when you reconnect.</span>
              </div>
            ) : null}
            {lockText && !predraft ? (
              /*
               * One line, not a paragraph (2026-11-28, Sleeper pass): the lock and the first sentence stay
               * in view; how to move players folds under "How to set your lineup", so the starters are no
               * longer a screen below the fold on a phone. The full text stays in the DOM for readers.
               */
              <div className="nls-lockbar" data-tone={editable ? undefined : 'locked'} data-compact="true" role="status">
                {editable && nextLock ? <span className="nls-chip" data-tone="warn">Next lock {untilLabel(nextLock.getTime() - now.getTime())}</span> : null}
                {lockText.includes(TAP_HELP) ? (
                  <details className="nls-lockhelp">
                    <summary>{lockText.replace(TAP_HELP, '').trim() || 'How to set your lineup'}</summary>
                    <span>{TAP_HELP}</span>
                  </details>
                ) : (
                  <span>{lockText}</span>
                )}
              </div>
            ) : null}

            {daily ? (
              <div className="nls-daypick" data-testid="daily-day-picker">
                <Segmented
                  label="Lineup day"
                  value={viewDay?.day ?? ''}
                  onChange={setPickedDay}
                  options={daily.days.map((d) => ({ id: d.day, label: d.status === 'today' ? 'Today' : dayLabel(d.day) }))}
                />
                {weekCategories ? (
                  <p className="nls-muted" data-testid="daily-week-categories">Week {daily.week} so far: <strong>{weekCategories.map((c) => `${c.value}\u00a0${c.label}`).join(' · ')}</strong></p>
                ) : (
                  <p className="nls-muted">Week {daily.week} so far: <strong>{fmt1(daily.weekPoints)}</strong> {daily.lockIn ? 'pts from the games that count.' : <>pts from each day&apos;s starters.</>}</p>
                )}
                {daily.lockIn ? <p className="nls-muted" data-testid="lineup-lock-in-help">Lock-In: one game per starter counts. Tap a starter&apos;s name to lock in a finished game before his next one starts. Bench him first and none of his games count.</p> : null}
              </div>
            ) : null}


            {viewDay?.status === 'past' ? (
              renderPastDay(viewDay)
            ) : (
              predraft && slots.length ? (
                /* Before the draft: the slots to fill, read-only. Nothing to move, lock or optimize yet. */
                <>
                  <section className="nls-card nls-card-flush" aria-label="Starters" data-testid="lineup-predraft-slots">
                    <h3 className="nls-label nls-card-head"><span>Starters</span></h3>
                    <ul className="nls-rows">
                      {slots.map((s, i) => (
                        <li key={`pre-${s.label}-${i}`}>
                          <div className="nls-lrow nls-lrow-empty"><PosPill label={s.label} /><div className="nls-player"><strong>Empty</strong></div></div>
                        </li>
                      ))}
                    </ul>
                  </section>
                  {benchCapacity ? (
                    /* One row per bench spot, so a manager sees how many there are (owner, 2026-11-28). */
                    <section className="nls-card nls-card-flush" aria-label="Bench" data-testid="lineup-predraft-bench">
                      <h3 className="nls-label nls-card-head"><span>Bench</span><span>{benchCapacity} spots</span></h3>
                      <ul className="nls-rows">
                        {Array.from({ length: benchCapacity }, (_, i) => (
                          <li key={`pre-bn-${i}`}>
                            <div className="nls-lrow nls-lrow-empty"><PosPill label="BN" /><div className="nls-player"><strong>Empty</strong></div></div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : null}
                  {/* Injured reserve and taxi spots too, so the whole roster layout is visible before the draft. */}
                  {([
                    ['ir', 'IR', irCapacity, 'IR'],
                    ['taxi', 'Taxi', taxiCapacity, 'TX'],
                  ] as const).map(([key, title, cap, pill]) =>
                    cap ? (
                      <section key={key} className="nls-card nls-card-flush" aria-label={title} data-testid={`lineup-predraft-${key}`}>
                        <h3 className="nls-label nls-card-head"><span>{title}</span><span>{cap} {cap === 1 ? 'spot' : 'spots'}</span></h3>
                        <ul className="nls-rows">
                          {Array.from({ length: cap }, (_, i) => (
                            <li key={`pre-${key}-${i}`}>
                              <div className="nls-lrow nls-lrow-empty"><PosPill label={pill} /><div className="nls-player"><strong>Empty</strong></div></div>
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null,
                  )}
                </>
              ) : lists && slots.length ? (
                <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)} accessibility={{ announcements }}>
                  {byeStarters.length ? (
                    <p className="nls-error" role="alert" data-testid="lineup-bye-warning">
                      {byeStarters.length === 1
                        ? `${players[byeStarters[0]]?.name ?? 'A starter'} is on bye this week and will score 0. Swap him out before lock.`
                        : `${byeStarters.length} starters are on bye this week and will score 0: ${byeStarters.map((id) => players[id]?.name ?? 'Unknown').join(', ')}. Swap them out before lock.`}
                    </p>
                  ) : null}
                  {/* Back from a break: said first, it is about the lineup below. */}
                  {data?.rosterId ? <WelcomeBackCard leagueId={league.id} /> : null}
                  <section className="nls-card nls-card-flush" aria-label="Starters">
                    <h3 className="nls-label nls-card-head"><span>Starters</span><span>{startersProj != null ? `Proj ${fmt1(startersProj)}` : ''}</span></h3>
                    <ul className="nls-rows">{renderStripHead('Player')}{slots.map((s, i) => renderRow(lists.starters[i] ?? '', s, 'starter', i))}</ul>
                    {afFormProjected ? <p className="nls-muted" data-testid="lineup-af-projection-note">{AF_FORM_PROJECTION_EXPLAINER}{daily && viewDay ? ` Projections are for ${viewDay.status === 'today' ? 'today' : dayLabel(viewDay.day)}.` : ''}</p> : null}
                  </section>
                  <DropZone as="section" id="bench" className="nls-card nls-card-flush nls-dropzone" label="Bench" state={dragId ? dropState({ kind: 'bench' }) : tapState({ kind: 'section', section: 'bench' })}>
                    <h3 className="nls-label nls-card-head"><span>Bench{!daily && teamWeek?.benchPoints && teamWeek.benchPoints.size > 0 ? <small className="nls-muted" data-testid="lineup-bench-total" title="Bench points are shown, never counted toward your score"> · {fmt1([...teamWeek.benchPoints.values()].reduce((a, b) => a + b, 0))} pts, not counted</small> : null}</span>{dragId ? <span>Drop to bench</span> : sectionTap('bench', 'bench') ?? (benchCapacity != null ? <span>{lists.bench.filter(Boolean).length} / {benchCapacity}</span> : null)}</h3>
                    <ul className="nls-rows">
                      {lists.bench.some(Boolean) ? renderStripHead('Bench') : null}
                      {lists.bench.filter(Boolean).map((id) => renderRow(id, null, 'bench'))}
                      {benchCapacity != null
                        ? Array.from({ length: Math.max(0, benchCapacity - lists.bench.filter(Boolean).length) }, (_, i) => (
                            <li key={`bn-open-${i}`} data-testid="bench-open-slot">
                              <div className="nls-lrow nls-lrow-empty"><PosPill label="BN" /><div className="nls-player"><strong>Empty</strong><small>Open slot</small></div></div>
                            </li>
                          ))
                        : !lists.bench.some(Boolean) ? (
                            <li><div className="nls-lrow nls-lrow-empty"><PosPill label="BN" /><span>No one on the bench.</span></div></li>
                          ) : null}
                    </ul>
                  </DropZone>
                  {hasIr ? (
                    <DropZone as="section" id="ir" className="nls-card nls-card-flush nls-dropzone" label="Injured reserve" state={dragId ? dropState({ kind: 'ir' }) : tapState({ kind: 'section', section: 'ir' })}>
                      <h3 className="nls-label nls-card-head"><span title="Injured reserve">IR</span>{sectionTap('ir', 'IR') ?? <span>{irCapacity != null ? `${lists.ir.filter(Boolean).length} / ${irCapacity}` : ''}</span>}</h3>
                      <ul className="nls-rows">
                        {lists.ir.filter(Boolean).map((id) => renderRow(id, null, 'ir'))}
                        {!lists.ir.some(Boolean) ? (
                          <li><div className="nls-lrow nls-lrow-empty"><PosPill label="IR" /><span>Empty — move an injured player here to free a roster spot.</span></div></li>
                        ) : null}
                      </ul>
                    </DropZone>
                  ) : null}
                  {hasTaxi ? (
                    <DropZone as="section" id="taxi" className="nls-card nls-card-flush nls-dropzone" label={t('dynasty.lineup.taxiSquad')} state={dragId ? dropState({ kind: 'taxi' }) : tapState({ kind: 'section', section: 'taxi' })}>
                      <h3 className="nls-label nls-card-head"><span title={t('dynasty.lineup.taxiSquad')}>Taxi</span>{sectionTap('taxi', 'taxi') ?? <span>{taxiCapacity != null && taxiCapacity > 0 ? `${lists.taxi.filter(Boolean).length} / ${taxiCapacity}` : ''}</span>}</h3>
                      <ul className="nls-rows">
                        {lists.taxi.filter(Boolean).map((id) => renderRow(id, null, 'taxi'))}
                        {!lists.taxi.some(Boolean) ? (
                          <li><div className="nls-lrow nls-lrow-empty"><PosPill label="TX" /><span>Empty: stash a young player here and he stays off your active roster.</span></div></li>
                        ) : null}
                      </ul>
                    </DropZone>
                  ) : null}
                  {/*
                    Automations sit under the roster (2026-11-28, Sleeper pass): above it they pushed the
                    starters off the first screen. What AllFantasy changed is still listed, and undoable.
                  */}
                  {devyIds.length ? (
                    <section className="nls-card nls-card-flush" aria-label="College" data-testid="lineup-devy">
                      <h3 className="nls-label nls-card-head"><span>College</span><span>{devyIds.length}</span></h3>
                      <ul className="nls-rows">
                        {devyIds.map((id) => {
                          const p = players[id]
                          return (
                            <li key={id}>
                              <div className="nls-lrow" data-cols="3">
                                <PosPill label={p?.position ?? '—'} />
                                <div className="nls-player"><strong>{p?.name ?? 'Unknown player'}<RankTag p={p} /><InjuryFlag status={p?.injuryStatus} /></strong><small>{gameLine(p) || '—'}</small></div>
                                <span className="nls-proj">{fmt1(p?.projectedPoints ?? null)}</span>
                              </div>
                            </li>
                          )
                        })}
                      </ul>
                    </section>
                  ) : null}
                  {/*
                    Dynasty: the team's future draft picks, each labelled "Your pick", "via <the team it came from>"
                    or "to <the team it went to>" (owner 2026-11-30). The list existed only on the classic Team tab,
                    which a hosted dynasty league never opens.
                  */}
                  {isDynastyLeague(league) && data?.rosterId ? <TeamFuturePicks leagueId={league.id} /> : null}
                  {/* The three automation blocks fold into one row (Sleeper pass 2); nothing to automate before the draft. */}
                  {data?.rosterId && !predraft ? (
                    <details className="nls-card" data-testid="lineup-automations">
                      <summary className="nls-label">Lineup automations</summary>
                      {!daily ? <AutoBenchByeToggle leagueId={league.id} /> : null}
                      <AutomaticChangesLog leagueId={league.id} className="nls-card" onUndone={() => void load()} />
                      <MyTeamAutomations leagueId={league.id} />
                    </details>
                  ) : null}
                  <DragOverlay dropAnimation={null}>
                    {league.sport === 'NCAAF' ? <FootballRosterLegend /> : null}
                    {dragId ? <div className="nls-drag-overlay"><PosPill label={players[dragId]?.position ?? '—'} /><strong>{players[dragId]?.name ?? 'Player'}</strong></div> : null}
                  </DragOverlay>
                </DndContext>
              ) : (
                <Card><p>Your league has no starting lineup template yet, so there is nothing to set. Your commissioner can set roster slots in league settings.</p></Card>
              )
            )}
            {(() => {
              /*
               * The week now lives on each lineup row (WeekStripCells, owner 2026-12-02). What is left for this table is a
               * player who scored for the team earlier this week and is no longer on the roster (dropped, traded) — or, on a
               * past day's view, the whole week, since the past-day rows carry no strip.
               */
              if (!weekRows || !weekRows.rows.length) return null
              const onRoster = new Set(lists ? [...lists.starters, ...lists.bench, ...lists.ir, ...lists.taxi].filter(Boolean) : [])
              const showAll = viewDay?.status === 'past' || !lists
              const rows = showAll ? weekRows.rows : weekRows.rows.filter((r) => !onRoster.has(r.playerId))
              if (!rows.length) return null
              return (
              <details className="nls-card nls-wbp-fold" data-testid="week-by-player-fold">
                <summary className="nls-label">{showAll ? `Week ${weekRows.week} totals by player` : `Earlier this week · ${rows.length === 1 ? 'a player no longer on your roster' : `${rows.length} players no longer on your roster`}`}</summary>
              <WeekByPlayerCard
                data={{ ...weekRows, rows }}
                renderName={(id) => {
                  const p = players[id]
                  if (!p?.name) return <span>Unknown player</span>
                  const who = { id: p.id ?? id, name: p.name, position: p.position, team: p.team, imageUrl: p.headshotUrl ?? p.imageUrl }
                  return (
                    <PlayerNameButton name={p.name} refAttrs={openCard.refAttrs(who)} onOpen={(el) => openCard(who, el)}>
                      {p.name}
                    </PlayerNameButton>
                  )
                }}
              />
              </details>
              )
            })()}
          </div>

          {/* The Roster moves card (FAAB, pending claims) went in Sleeper pass 2: both live on the Players tab. */}
        </div>
      ) : null}
    </div>
    </RedraftScreen>
  )
}
