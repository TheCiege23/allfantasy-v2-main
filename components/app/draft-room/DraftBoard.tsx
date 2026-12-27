'use client'

import './universal-draft.css'
import { ManagerPortrait } from './TournamentTools'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { SurvivorTribeBadge, SurvivorTribeMark } from '@/components/league/survivor/SurvivorTribeBadge'
import { ArrowLeft, ArrowLeftRight, ArrowRight, ChevronLeft, ChevronRight, Gavel, Lock, UserRound } from 'lucide-react'
import { DraftBoardCell, type DraftBoardCellPick, type PickHighlightTone } from './DraftBoardCell'
import type { DraftPickSnapshot, SlotOrderEntry, TradedPickRecord } from '@/lib/live-draft-engine/types'
import type { KeeperSessionSnapshot } from '@/lib/live-draft-engine/types'
import { getSlotInRoundForOverall } from '@/lib/live-draft-engine/DraftOrderService'
import { isDraftPickRowEmptyFromSnapshot } from '@/lib/live-draft-engine/draftPickEmpty'
import { buildPickOwnerResolver } from '@/lib/live-draft-engine/PickOwnershipResolver'
import { getRoundNavigationState } from '@/lib/draft-room/DraftBoardRenderer'
import { getManagerColorBySlot, withAlpha } from '@/lib/draft-room'
import type { DraftRoomDisplayPlayerLike } from '@/lib/player-data/adapters/draftRoomDisplayFields'
import { mergePoolPlayerIntoBoardPickDisplay } from '@/lib/player-data/adapters/draftRoomDisplayFields'
import type { DraftTeamStripTeamMeta } from './DraftTeamStrip'
import type { TileSignatureChip } from '@/lib/draft-room/leagueSignature'
import type { SlotSalary } from '@/lib/draft-room/leagueNote'
import { keeperPlayerKeys } from '@/lib/keeper/keeperPlayerKey'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { draftRoomHeaderMessages } from '@/lib/core-app/messages/draftRoomHeader'
import { findVerticalScroller, pinnedBarHeight, useStickyBoardHeader } from './useStickyBoardHeader'
import { OPEN_SEAT_LABEL, seatDisplayName } from '@/lib/draft-room/seatLabel'
import { tradeForPickTileEligible } from '@/lib/draft-room/tradeForPick'
import { pickIsCollege } from '@/lib/draft-room/draftSides'
import { isRoundReversed as pickOrderRoundReversed } from '@/lib/draft-order/pickOrder'

/**
 * One board column. Sleeper-style: the board spans the full width with short, wide tiles; past
 * 84px per column (a large league on a narrow screen) it scrolls sideways instead of squashing.
 */
const BOARD_COLUMN = 'minmax(84px, var(--af-board-col-max, 1fr))'
/** Narrow round-label column: Sleeper shows the snake direction on the tiles themselves. */
const ROUND_COLUMN = '28px'

/**
 * Survivor signature: a seat's tribe colour, or null. Tribes reach the board on `slotOrder[].tribe`
 * only once the commissioner locks the pre-draft tribe plan (`attachSurvivorTribeBadges`), so a
 * room without locked tribes draws nothing.
 */
function tribeColorHex(tribe: SlotOrderEntry['tribe'] | null | undefined): string | null {
  const hex = tribe?.colorHex?.trim()
  return hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex : null
}

type DraftBoardProps = {
  picks: DraftPickSnapshot[]
  slotOrder: SlotOrderEntry[]
  tradedPicks?: TradedPickRecord[]
  teamCount: number
  rounds: number
  draftType: 'snake' | 'linear' | 'auction'
  thirdRoundReversal: boolean
  /** Reversal at any round (step 4b): the session's round, null when unset (3RR from the flag). */
  reversalRound?: number | null
  tradedPickColorMode?: boolean
  showNewOwnerInRed?: boolean
  keeperLocks?: KeeperSessionSnapshot['locks']
  devyRounds?: number[]
  c2cCollegeRounds?: number[]
  currentOverallPick?: number | null
  sport?: string
  currentUserRosterId?: string | null
  aiManagedRosterIds?: string[]
  /** Teams picking by themselves right now (auto-pick on, or Chimmy-run). Marked AUTO in the header. */
  autoDraftRosterIds?: string[]
  /** Rosters whose manager has the room open right now (lib/draft-room/draftPresence.ts). */
  onlineRosterIds?: string[]
  /** Auto draft (execution mode `auto`): the current tile reads "Picking", not "On the clock". */
  autoDraft?: boolean
  orderSourceLabel?: string | null
  /** Open pick-trade modal from a cell with rounds / receiver prefilled (logged-in user must have a roster). */
  onCellTrade?: (ctx: {
    round: number
    ownerSlot: number
    ownerRosterId: string
    overall: number
  }) => void
  /**
   * "Trade for this pick" (slow drafts only — the caller decides with `tradeForPickDraftEligible`). When set,
   * another team's upcoming pick in their own slot becomes a ≥44px tap target that opens the pick-trade
   * composer asking for that pick (`tradeForPickTileEligible` picks the tiles).
   */
  onTradeForPick?: (ctx: { round: number; slot: number; overall: number; ownerRosterId: string }) => void
  /** Open the read-only pick-trade history modal. */
  onOpenTradeHistory?: () => void
  /** Premium chrome for live redraft snake route. */
  presentationVariant?: 'default' | 'redraft_snake'
  /**
   * Open the trade-history modal with a specific row pre-focused. Parent
   * routes to PickTradeHistoryModal's `focusRound` / `focusOriginalRosterId`
   * props so the matching traded-pick row highlights and scrolls into view.
   */
  onViewCellTradeHistory?: (ctx: { round: number; originalRosterId: string }) => void
  /** When true, board cells render a commissioner-only edit affordance. Caller still gates by paused/non-auction state. */
  canCommissionerEditPicks?: boolean
  /** Click handler for the commissioner edit affordance on a cell. */
  onCommissionerEditPick?: (overall: number) => void
  /** Tap a filled tile to open that player's card. */
  onOpenPlayer?: (overall: number) => void
  /** Auction only: each team's money left, max bid and open spots, for the column headers. */
  auctionTeamLines?: ReadonlyArray<{ rosterId: string; left: number; max: number | null; spots: number | null; sides?: { pro: number; college: number } | null }> | null
  /** Auction only: the team nominating now, marked in its column header. */
  auctionOnClockRosterId?: string | null
  /** Live draft pool rows by player id — enriches tiles only; does not change stored picks */
  poolPlayerById?: Record<string, DraftRoomDisplayPlayerLike>
  /** overall → (overall − market ADP), only for picks worth a steal/reach badge. See lib/draft-room/draftPulse. */
  adpDeltaByOverall?: Record<number, number>
  /** League signature chip per made pick (`tileSignatureChipsByOverall`): age or class year. */
  signatureByOverall?: Record<number, TileSignatureChip>
  /** Snake salary-cap slot salaries by overall pick (`loadDraftRoomLeagueFacts`); empty and made tiles. */
  slotSalaryByOverall?: Record<number, SlotSalary>
  /** Stage 2/3 tournament: each seat's previous-stage seed (`loadDraftRoomLeagueFacts`). */
  seedByRosterId?: Record<string, number> | null
  /** Keeper league: a kept player's year as a keeper (`loadDraftRoomLeagueFacts`), 2+ only. */
  keeperYearsByPlayer?: Record<string, number> | null
  /**
   * Team avatars / orphan / bot-personality for the sticky column header. Snake and linear
   * boards have no separate team strip, so the header is where this lives.
   */
  teamMetaByRoster?: Record<string, DraftTeamStripTeamMeta> | null
}

type SequentialBoardEntry = {
  round: number
  overall: number
  pick: DraftBoardCellPick
}

type AuctionBoardColumn = {
  rosterId: string
  slot: number
  displayName: string
  tintHex: string
  picks: DraftBoardCellPick[]
  tribe: SlotOrderEntry['tribe']
}

function isSnakeRoundReversed(round: number, draftType: 'snake' | 'linear' | 'auction', thirdRoundReversal: boolean, reversalRound?: number | null): boolean {
  // The one rule (lib/draft-order/pickOrder.ts): the board draws the order the engine picks in.
  return pickOrderRoundReversed(round, { snake: draftType === 'snake', reversalRound: reversalRound ?? (thirdRoundReversal ? 3 : null) })
}

export function describeBoardMode(
  draftType: 'snake' | 'linear' | 'auction',
  thirdRoundReversal: boolean,
  orderSourceLabel: string | null | undefined,
  t: (key: string) => string,
  /** The session's reversal round (step 4b). A 7RR board read "3RR snake" before (NFL 3RR/7RR pass, 2026-11-29). */
  reversalRound?: number | null,
): string {
  if (draftType === 'auction') return t('draftRoom.board.mode.auction')
  const reversal = draftType === 'snake' ? (reversalRound ?? (thirdRoundReversal ? 3 : null)) : null
  const mode = reversal != null
    ? reversal === 3
      ? t('draftRoom.board.mode.thirdRoundReversal')
      : t('draftRoom.board.mode.reversalRound').split('{{n}}').join(String(reversal))
    : draftType === 'linear'
      ? t('draftRoom.board.mode.linear')
      : t('draftRoom.board.mode.snake')
  return orderSourceLabel ? `${mode} | ${orderSourceLabel}` : mode
}

function managerInitials(value: string): string {
  const parts = String(value ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
  if (parts.length === 0) return 'AF'
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase()
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase()
}

function buildAuctionCellPick(
  pick: DraftPickSnapshot,
  tintHex: string,
  sport: string | undefined,
  ownerRosterId: string,
): DraftBoardCellPick {
  return {
    overall: pick.overall,
    round: pick.round,
    slot: pick.slot,
    pickLabel: `N${pick.overall}`,
    playerName: pick.playerName,
    position: pick.position,
    team: pick.team ?? null,
    playerId: pick.playerId ?? null,
    playerImageUrl: pick.playerImageUrl ?? null,
    teamLogoUrl: pick.teamLogoUrl ?? null,
    sport: sport ?? null,
    injuryStatus: null,
    byeWeek: pick.byeWeek ?? null,
    displayName: pick.displayName ?? null,
    tradedPickMeta: pick.tradedPickMeta ?? null,
    managerTintColor: tintHex,
    amount: pick.amount ?? null,
    source: pick.source,
    ownerRosterId,
  }
}

/** Above this many teams the board opens on one round. */
const BIG_BOARD_TEAMS = 16

function DraftBoardInner({
  picks,
  slotOrder,
  tradedPicks = [],
  teamCount,
  rounds,
  draftType,
  thirdRoundReversal,
  reversalRound = null,
  tradedPickColorMode = false,
  showNewOwnerInRed = false,
  keeperLocks = [],
  devyRounds = [],
  c2cCollegeRounds = [],
  currentOverallPick = null,
  sport,
  currentUserRosterId = null,
  aiManagedRosterIds = [],
  autoDraftRosterIds = [],
  onlineRosterIds = [],
  autoDraft = false,
  orderSourceLabel,
  onCellTrade,
  onTradeForPick,
  onOpenTradeHistory,
  onViewCellTradeHistory,
  canCommissionerEditPicks = false,
  auctionTeamLines = null,
  auctionOnClockRosterId = null,
  onCommissionerEditPick,
  onOpenPlayer,
  presentationVariant = 'default',
  poolPlayerById,
  adpDeltaByOverall,
  signatureByOverall,
  slotSalaryByOverall,
  seedByRosterId,
  keeperYearsByPlayer,
  teamMetaByRoster = null,
}: DraftBoardProps) {
  const rs = presentationVariant === 'redraft_snake'
  const { t } = useOptionalLanguage()
  const headerCopy = useMessages(draftRoomHeaderMessages)
  // A big league opens on the current round: every round of 100+ teams is thousands of cells (2026-11-24).
  const [viewMode, setViewMode] = useState<'all' | 'single'>(() => (teamCount > BIG_BOARD_TEAMS ? 'single' : 'all'))
  const [selectedRound, setSelectedRound] = useState(1)
  const boardRef = useRef<HTMLElement | null>(null)
  const teamGridRef = useRef<HTMLDivElement | null>(null)
  const teamHeaderRef = useRef<HTMLDivElement | null>(null)
  // Manager names stay visible while scrolling down the rounds — see useStickyBoardHeader for why
  // `position: sticky` cannot do this here.
  useStickyBoardHeader(teamGridRef, teamHeaderRef, draftType !== 'auction')
  const lastFollowedOverallRef = useRef<number | null>(null)
  /*
   * FOLLOW THE LIVE PICK — UNTIL THE MANAGER LOOKS ELSEWHERE. The board used to scroll to the
   * current cell (and jump the focused round) after EVERY pick, so anyone studying another team's
   * column or an earlier round was dragged back mid-read — the "draft board keeps reverting to its
   * original position" complaint about Yahoo's 2026 room. Any scroll, swipe or round change made by
   * the person pauses following; "Back to live pick" resumes it. Programmatic scrolls do not count:
   * only wheel / touch / keyboard input from the person does.
   */
  const [followLive, setFollowLive] = useState(true)
  const followLiveRef = useRef(true)
  followLiveRef.current = followLive
  useEffect(() => {
    const el = boardRef.current
    if (!el || draftType === 'auction') return
    const pause = () => {
      if (followLiveRef.current) setFollowLive(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) pause()
    }
    el.addEventListener('wheel', pause, { passive: true })
    el.addEventListener('touchmove', pause, { passive: true })
    el.addEventListener('keydown', onKey)
    return () => {
      el.removeEventListener('wheel', pause)
      el.removeEventListener('touchmove', pause)
      el.removeEventListener('keydown', onKey)
    }
  }, [draftType])
  const pickRound = (manual: (prev: number) => number) => {
    setFollowLive(false)
    const next = Math.min(rounds, Math.max(1, manual(selectedRound)))
    setSelectedRound(next)
    // Scroll the vertical pane only. scrollIntoView also resets the team column on phones.
    window.requestAnimationFrame(() => {
      const grid = teamGridRef.current
      const row = grid?.querySelector<HTMLElement>(`[data-testid="draft-board-round-${next}"]`)
      if (!grid || !row) return
      const pane = findVerticalScroller(grid)
      const bounds = row.getBoundingClientRect()
      const top = (pane ? pane.getBoundingClientRect().top + pinnedBarHeight(pane) : 0)
        + (teamHeaderRef.current?.offsetHeight ?? 0)
      const bottom = pane ? pane.getBoundingClientRect().top + pane.clientHeight : window.innerHeight
      const delta = bounds.top < top ? bounds.top - top : Math.max(0, bounds.bottom - bottom + 4)
      if (delta) (pane ?? window).scrollBy({ top: delta, behavior: 'instant' })
    })
  }
  const scrollToLivePick = () => {
    if (currentOverallPick == null) return
    const el = boardRef.current?.querySelector<HTMLElement>(`[data-testid="draft-board-cell-${currentOverallPick}"]`)
    el?.scrollIntoView?.({
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'nearest',
      inline: 'nearest',
    })
    el?.classList.add('draft-live-focus-ring')
    window.setTimeout(() => el?.classList.remove('draft-live-focus-ring'), 900)
  }
  const resumeFollowing = () => {
    setFollowLive(true)
    if (currentOverallPick == null) return
    const round = Math.ceil(currentOverallPick / teamCount)
    setSelectedRound(Math.min(rounds, Math.max(1, round)))
    // After the round switch paints, so the cell exists in a single-round view.
    window.requestAnimationFrame(() => scrollToLivePick())
  }

  useEffect(() => {
    setSelectedRound((prev) => Math.min(Math.max(1, prev), Math.max(1, rounds)))
  }, [rounds])

  /** After each new pick, focus the board on the current round (single-round view) unless the user chose “All rounds”. */
  useEffect(() => {
    if (draftType === 'auction' || currentOverallPick == null) return
    const prev = lastFollowedOverallRef.current
    lastFollowedOverallRef.current = currentOverallPick
    if (prev === null) return
    if (currentOverallPick <= prev) return
    if (!followLiveRef.current) return
    const round = Math.ceil(currentOverallPick / teamCount)
    setSelectedRound((r) => Math.min(rounds, Math.max(1, round)))
    setViewMode((mode) => (mode === 'all' ? 'all' : 'single'))
  }, [currentOverallPick, teamCount, rounds, draftType])

  useEffect(() => {
    if (draftType === 'auction' || currentOverallPick == null) return
    if (!followLiveRef.current) return
    const raf = window.requestAnimationFrame(() => scrollToLivePick())
    return () => window.cancelAnimationFrame(raf)
    // scrollToLivePick reads only refs and currentOverallPick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentOverallPick, draftType])

  const slotOrderBySlot = useMemo(() => new Map(slotOrder.map((entry) => [entry.slot, entry])), [slotOrder])
  const slotOrderByRosterId = useMemo(() => new Map(slotOrder.map((entry) => [entry.rosterId, entry])), [slotOrder])

  const pickHighlight = (existing: DraftPickSnapshot | undefined): PickHighlightTone => {
    const rid = existing?.rosterId
    if (!rid) return 'none'
    if (currentUserRosterId && rid === currentUserRosterId) return 'user'
    if (aiManagedRosterIds.length && aiManagedRosterIds.includes(rid)) return 'ai'
    return 'none'
  }

  const lastFilledPickOverall = useMemo(() => {
    const filled = picks.filter(
      (p) =>
        !isDraftPickRowEmptyFromSnapshot({
          playerName: p.playerName,
          position: p.position,
          pickMetadata: (p as { pickMetadata?: unknown }).pickMetadata,
          pickEditorEmpty: p.pickEditorEmpty,
        }),
    )
    if (filled.length === 0) return null
    return filled[filled.length - 1].overall
  }, [picks])

  const pickByKey = useMemo(() => {
    const map: Record<string, DraftPickSnapshot> = {}
    for (const pick of picks) {
      map[`${pick.round}-${pick.slot}`] = pick
    }
    return map
  }, [picks])

  const keeperByKey = useMemo(() => {
    const map: Record<string, (typeof keeperLocks)[number]> = {}
    for (const lock of keeperLocks) {
      map[`${lock.round}-${lock.slot}`] = lock
    }
    return map
  }, [keeperLocks])

  /** Picks by overall number: a cell finds its pick in constant time (the board looked each one up in a full scan). */
  const pickByOverall = useMemo(() => new Map(picks.map((entry) => [entry.overall, entry])), [picks])

  const keeperCountByRoster = useMemo(() => {
    const counts = new Map<string, number>()
    for (const lock of keeperLocks) counts.set(lock.rosterId, (counts.get(lock.rosterId) ?? 0) + 1)
    return counts
  }, [keeperLocks])

  /** Per-round map of draft slot (column) → cell data. Columns match `orderedSlots` (slot 1…N left to right). */
  const boardRowsByRoundAndSlot = useMemo(() => {
    const totalPicks = rounds * teamCount
    const byRoundSlot: Record<number, Map<number, SequentialBoardEntry>> = {}
    const ownerOf = buildPickOwnerResolver(slotOrder, tradedPicks)

    for (let overall = 1; overall <= totalPicks; overall += 1) {
      const round = Math.ceil(overall / teamCount)
      const pickInRound = ((overall - 1) % teamCount) + 1
      const ownerSlot = getSlotInRoundForOverall({
        overall,
        teamCount,
        draftType,
        thirdRoundReversal, reversalRound,
      })
      const key = `${round}-${ownerSlot}`
      const existing = pickByKey[key]
      const lock = keeperByKey[key]
      const resolved = ownerOf(round, ownerSlot)
      const defaultOwner = slotOrderBySlot.get(ownerSlot) ?? null
      const ownerRosterId = resolved?.rosterId ?? defaultOwner?.rosterId ?? null
      const currentOwner = resolved?.rosterId ? (slotOrderByRosterId.get(resolved.rosterId) ?? null) : null
      const tintSlot = currentOwner?.slot ?? defaultOwner?.slot ?? ownerSlot
      const ownerColor = getManagerColorBySlot(tintSlot)
      const resolvedTradedMeta = (existing?.tradedPickMeta ?? resolved?.tradedPickMeta)
        ? {
            ...(existing?.tradedPickMeta ?? resolved?.tradedPickMeta),
            tintColor: (existing?.tradedPickMeta ?? resolved?.tradedPickMeta)?.tintColor ?? ownerColor.tintHex,
          }
        : null
      const source = String((existing as { source?: string | null } | undefined)?.source ?? '').toLowerCase()
      // An auction's pick says which side he was won on; its place on the board does not (lib/draft-room/draftSides.ts).
      const isDevyRound = pickIsCollege({ round, assetType: existing?.assetType }, devyRounds, draftType)
      const isCollegeRound = pickIsCollege({ round, assetType: existing?.assetType }, c2cCollegeRounds, draftType)
      const c2cEnabled = c2cCollegeRounds.length > 0
      const isCollegePick = c2cEnabled && !!existing && (source === 'college' || isCollegeRound)
      const isProPick = c2cEnabled && !!existing && !isCollegePick
      const isDevyPick =
        !c2cEnabled &&
        (source === 'devy' ||
          source === 'college' ||
          (!!existing && isDevyRound && source !== 'promoted_devy'))
      const isPromotedFromDevy = source === 'promoted_devy'
      const useLock = !existing && lock

      if (!byRoundSlot[round]) byRoundSlot[round] = new Map()
      const basePick = {
        overall,
        round,
        slot: ownerSlot,
        pickLabel: `${round}.${String(pickInRound).padStart(2, '0')}`,
        playerName: existing?.playerName ?? lock?.playerName ?? null,
        position: existing?.position ?? lock?.position ?? null,
        team: existing?.team ?? lock?.team ?? null,
        playerId: existing?.playerId ?? lock?.playerId ?? null,
        playerImageUrl: existing?.playerImageUrl ?? null,
        // A drafted college prospect's school crest, put on the pick by the server. The tile used to
        // be built without it, so it guessed a logo from the school's name instead.
        teamLogoUrl: existing?.teamLogoUrl ?? null,
        sport: sport ?? null,
        injuryStatus: (existing as { injuryStatus?: string | null } | undefined)?.injuryStatus ?? null,
        byeWeek: existing?.byeWeek ?? null,
        displayName: existing?.displayName ?? lock?.displayName ?? resolved?.displayName ?? null,
        tradedPickMeta: resolvedTradedMeta,
        managerTintColor: ownerColor.tintHex,
        amount: existing?.amount ?? null,
        isKeeper: useLock ? true : undefined,
        isViewerKeeper:
          useLock && currentUserRosterId && lock?.rosterId === currentUserRosterId ? true : undefined,
        isDevyPick: isDevyPick || undefined,
        isCollegePick: isCollegePick || undefined,
        isProPick: isProPick || undefined,
        isPromotedFromDevy: isPromotedFromDevy || undefined,
        source: source || undefined,
        ownerRosterId,
        adpDelta: existing?.playerName ? adpDeltaByOverall?.[overall] ?? null : null,
        signatureChip: existing?.playerName ? signatureByOverall?.[overall] ?? null : null,
        // A kept player is not a draft-slot contract; every other tile shows its slot's salary.
        slotSalary: useLock ? null : slotSalaryByOverall?.[overall] ?? null,
        keeperPlacementNote: useLock ? lock?.placementNote ?? null : null,
        keeperYear: useLock && lock && keeperYearsByPlayer
          ? keeperPlayerKeys(lock).map((key) => keeperYearsByPlayer[key]).find((n) => typeof n === 'number') ?? null
          : null,
      }
      const pid = existing?.playerId ? String(existing.playerId).trim() : ''
      const poolEntry = pid && poolPlayerById ? poolPlayerById[pid] : undefined
      const mergedPick =
        poolEntry && existing?.playerId
          ? mergePoolPlayerIntoBoardPickDisplay(basePick, poolEntry)
          : basePick
      byRoundSlot[round]!.set(ownerSlot, {
        round,
        overall,
        pick: mergedPick,
      })
    }

    return byRoundSlot
  }, [
    rounds,
    teamCount,
    draftType,
    thirdRoundReversal,
    reversalRound,
    pickByKey,
    keeperByKey,
    currentUserRosterId,
    slotOrder,
    tradedPicks,
    slotOrderBySlot,
    slotOrderByRosterId,
    devyRounds,
    c2cCollegeRounds,
    sport,
    poolPlayerById,
    adpDeltaByOverall,
    signatureByOverall,
    slotSalaryByOverall,
    keeperYearsByPlayer,
  ])

  const auctionColumns = useMemo(() => {
    if (draftType !== 'auction') return [] as AuctionBoardColumn[]

    return slotOrder
      .slice()
      .sort((a, b) => a.slot - b.slot)
      .map((entry) => {
        const tintHex = getManagerColorBySlot(entry.slot).tintHex
        const ownedPicks = picks
          .filter((pick) => pick.rosterId === entry.rosterId)
          .sort((a, b) => a.overall - b.overall)
          .map((pick) => {
            const base = buildAuctionCellPick(pick, tintHex, sport, entry.rosterId)
            const pid = pick.playerId ? String(pick.playerId).trim() : ''
            return pid && poolPlayerById?.[pid]
              ? mergePoolPlayerIntoBoardPickDisplay(base, poolPlayerById[pid])
              : base
          })

        return {
          rosterId: entry.rosterId,
          slot: entry.slot,
          displayName: entry.displayName,
          tintHex,
          picks: ownedPicks,
          tribe: entry.tribe ?? null,
        }
      })
  }, [draftType, picks, slotOrder, sport, poolPlayerById])

  const navigation = getRoundNavigationState(selectedRound, rounds)
  const orderedSlots = useMemo(
    () => slotOrder.slice().sort((a, b) => a.slot - b.slot),
    [slotOrder],
  )
  /** One legend entry per tribe on the board, in seat order. */
  const tribeLegend = useMemo(() => {
    const seen = new Map<string, { id: string; name: string; color: string }>()
    for (const entry of orderedSlots) {
      const color = tribeColorHex(entry.tribe)
      if (entry.tribe && color && !seen.has(entry.tribe.id)) {
        seen.set(entry.tribe.id, { id: entry.tribe.id, name: entry.tribe.name, color })
      }
    }
    return [...seen.values()]
  }, [orderedSlots])
  const visibleRounds =
    viewMode === 'single'
      ? [navigation.round]
      : Array.from({ length: rounds }, (_, index) => index + 1)

  // Every roster spot, as Sleeper's auction board shows it (owner, 2026-12-01: "the full draft board
  // doesn't show, just every pick"); a team that bought past the roster size still shows all it bought.
  const auctionMaxRows = useMemo(
    () => Math.max(1, rounds, ...auctionColumns.map((column) => column.picks.length)),
    [auctionColumns, rounds],
  )
  const auctionLineByRoster = useMemo(
    () => new Map((auctionTeamLines ?? []).map((line) => [line.rosterId, line])),
    [auctionTeamLines],
  )

  const boardModeLabel = describeBoardMode(draftType, thirdRoundReversal, orderSourceLabel, t, reversalRound)
  const currentRoundDirection =
    draftType === 'auction'
      ? 'Budgets and sold players update live during bidding.'
      : isSnakeRoundReversed(navigation.round, draftType, thirdRoundReversal, reversalRound)
        ? 'Owner flow reverses on this round.'
        : 'Owner flow runs in the original order on this round.'
  const currentOwnerSlot = useMemo(() => {
    if (draftType === 'auction' || currentOverallPick == null) return null
    return getSlotInRoundForOverall({
      overall: currentOverallPick,
      teamCount,
      draftType,
      thirdRoundReversal, reversalRound,
    })
  }, [draftType, currentOverallPick, teamCount, thirdRoundReversal, reversalRound])

  return (
    <section
      ref={boardRef}
      className={
        rs
          ? 'relative flex flex-col overflow-hidden rounded-2xl border border-cyan-400/20 bg-[linear-gradient(165deg,rgba(15,23,42,0.92)_0%,rgba(6,13,26,0.98)_45%,rgba(4,9,17,1)_100%)] shadow-[0_24px_72px_rgba(0,0,0,0.55),0_0_0_1px_rgba(34,211,238,0.06),inset_0_1px_0_rgba(255,255,255,0.06)]'
          : 'relative flex flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-gradient-to-b from-[#070f22] via-[#060d1e] to-[#050a14] shadow-[0_20px_60px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.04)]'
      }
      data-draft-view="option-a" data-draft-format={draftType}
      data-testid="draft-board"
    >
      <div
        className={`pointer-events-none absolute inset-x-3 top-0 h-px bg-gradient-to-r ${rs ? 'via-cyan-300/35' : 'via-cyan-400/20'} from-transparent to-transparent`}
        aria-hidden
      />
      <div
        className={`border-b px-3 py-1 text-xs text-white/70 backdrop-blur-sm sm:px-4 ${rs ? 'border-cyan-500/15 bg-[linear-gradient(180deg,rgba(7,15,29,0.96),rgba(6,13,30,0.9))]' : 'border-white/[0.08] bg-[linear-gradient(180deg,rgba(6,13,30,0.95),rgba(5,10,22,0.88))]'}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {/* Phones: the title, mode chip and legend cost a row of a ~570px board; the round controls stay. */}
            <span className={`text-sm font-bold tracking-tight drop-shadow-sm max-md:hidden ${rs ? 'bg-gradient-to-r from-white to-cyan-100/90 bg-clip-text text-transparent' : 'text-white'}`}>
              Draft board
            </span>
            <span
              className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] shadow-sm max-md:hidden ${rs ? 'border-white/18 bg-white/[0.08] text-cyan-100/85' : 'border-white/12 bg-white/[0.06] text-white/60'}`}
            >
              {boardModeLabel}
            </span>
            {/*
              8b legend. The board carries four cell states at once — on the clock, just picked,
              your picks, unfilled — and until now nothing said which colour meant what. A reader
              had to infer that gold was urgency from watching it move. Gold is listed first
              because it is the only one that asks the reader to do something.

              `currentUserRosterId` gates the "your picks" swatch: a spectator or a commissioner
              with no roster has no such cells, and naming a state that cannot appear is noise.
            */}
            <span
              className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] uppercase tracking-[0.12em] text-white/50 max-md:hidden"
              data-testid="draft-board-legend"
            >
              {/* Each swatch is a miniature of the real cell: same tile, same ring. The old legend
                  showed filled dots for states the board draws as outlines, and "your picks" used a
                  cyan ring next to a cyan on-the-clock ring, which is why it read as wrong. */}
              {/* gap-x-4: the offset rings need room. */}
              {/* An auction with nobody nominating (held in person) has no such cell. */}
              {draftType === 'auction' && !auctionOnClockRosterId ? null : (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3.5 rounded-[3px] bg-[#0d1020] ring-2 ring-[color:var(--af-league-accent,#67e8f9)]" aria-hidden data-testid="draft-board-legend-on-clock" />
                  on the clock
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3.5 rounded-[3px] bg-[#3a4160] ring-2 ring-emerald-300 ring-offset-2 ring-offset-[#0b1428]" aria-hidden data-testid="draft-board-legend-just-picked" />
                just picked
              </span>
              {currentUserRosterId ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3.5 rounded-[3px] bg-[#3a4160] ring-2 ring-white ring-offset-2 ring-offset-[#0b1428]" aria-hidden data-testid="draft-board-legend-your-picks" />
                  your picks
                </span>
              ) : null}
              {tribeLegend.map((tribe) => (
                <span
                  key={tribe.id}
                  className="inline-flex items-center gap-1 normal-case tracking-normal"
                  data-testid={`draft-board-legend-tribe-${tribe.id}`}
                >
                  <span className="h-[3px] w-3 rounded-full" style={{ backgroundColor: tribe.color }} aria-hidden />
                  <span className="font-semibold" style={{ color: tribe.color }}>{tribe.name}</span>
                </span>
              ))}
            </span>
            {tradedPicks.length > 0 ? (
              onOpenTradeHistory ? (
                <button
                  type="button"
                  onClick={onOpenTradeHistory}
                  data-testid="draft-board-open-trade-history"
                  className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/12 px-2.5 py-1 text-[11px] font-medium text-amber-100/95 shadow-[0_0_16px_rgba(251,191,36,0.12)] transition duration-150 hover:bg-amber-500/22"
                  title="View pick trade history"
                >
                  <ArrowLeftRight className="h-3 w-3" />
                  {tradedPicks.length} traded {tradedPicks.length === 1 ? 'pick' : 'picks'}
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/25 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-100/88">
                  <ArrowLeftRight className="h-3 w-3" />
                  {tradedPicks.length} traded {tradedPicks.length === 1 ? 'pick' : 'picks'}
                </span>
              )
            ) : null}
            {draftType === 'auction' ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/30 bg-cyan-500/12 px-2 py-1 text-[11px] font-medium text-cyan-100/90 shadow-[0_0_14px_rgba(34,211,238,0.12)]">
                <Gavel className="h-3 w-3" />
                {picks.length} sold
              </span>
            ) : null}
          </div>

          {draftType !== 'auction' ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="draft-board-prev-round"
                onClick={() => pickRound((prev) => Math.max(1, prev - 1))}
                disabled={!navigation.canGoPrev}
                className="rounded-lg border border-white/20 bg-black/35 px-2 py-1 text-[11px] text-white/80 shadow-sm transition duration-150 hover:border-cyan-300/35 hover:bg-white/12 active:scale-95 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <select
                value={navigation.round}
                data-testid="draft-board-round-selector"
                onChange={(event) => {
                  const round = Math.max(1, Number(event.target.value) || 1)
                  pickRound(() => round)
                }}
                className="rounded-lg border border-white/20 bg-black/40 px-2 py-1 text-[11px] text-white shadow-inner"
                aria-label="Draft board round selector"
              >
                {Array.from({ length: rounds }, (_, index) => index + 1).map((round) => (
                  <option key={round} value={round}>
                    Round {round}
                  </option>
                ))}
              </select>
              <button
                type="button"
                data-testid="draft-board-next-round"
                onClick={() => pickRound((prev) => Math.min(rounds, prev + 1))}
                disabled={!navigation.canGoNext}
                className="rounded-lg border border-white/20 bg-black/35 px-2 py-1 text-[11px] text-white/80 shadow-sm transition duration-150 hover:border-cyan-300/35 hover:bg-white/12 active:scale-95 disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-testid="draft-board-toggle-view-mode"
                onClick={() => {
                  // Focusing lands on the round being picked. That is what the old separate
                  // "Current" button did, so the two are one control now.
                  if (viewMode === 'all' && currentOverallPick != null) {
                    const round = Math.ceil(currentOverallPick / teamCount)
                    setSelectedRound(Math.min(rounds, Math.max(1, round)))
                  }
                  setViewMode((prev) => (prev === 'all' ? 'single' : 'all'))
                }}
                // Not on a phone (polish pass, 2026-12-02): the phone board scrolls every round, and the arrows move it.
                className="rounded-lg border border-cyan-400/40 bg-cyan-500/12 px-2.5 py-1 text-[11px] font-medium text-cyan-100 shadow-[0_0_14px_rgba(34,211,238,0.1)] transition duration-150 hover:bg-cyan-500/22 active:scale-95 max-md:hidden"
              >
                {viewMode === 'all' ? 'Focus round' : 'All rounds'}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div
        className={`border-b px-3 py-1 text-[11px] sm:px-4 ${draftType === 'auction' ? '' : `max-md:hidden ${viewMode === 'all' ? 'md:hidden' : ''}`} ${rs ? 'border-cyan-500/10 bg-cyan-500/[0.07] text-cyan-100/72' : 'border-white/[0.08] bg-white/[0.03] text-white/60'}`}
        data-testid="draft-board-round-label"
      >
        {draftType === 'auction'
          ? 'Every team’s roster spots, filled as players are sold, with money left and max bid.'
          : viewMode === 'all'
            ? `All rounds (${rounds}) • ${currentRoundDirection}`
            : `${navigation.label} • ${currentRoundDirection}`}
      </div>

      {draftType === 'auction' ? (
        <div className="snap-x snap-mandatory overflow-x-auto overscroll-x-contain overflow-y-visible px-2 py-3 pb-4 [-webkit-overflow-scrolling:touch]">
          <div
            className="grid min-w-min gap-3"
            data-testid="draft-board-grid"
            style={{ gridTemplateColumns: `repeat(${Math.max(1, auctionColumns.length)}, minmax(136px, 1fr))` }}
          >
            {auctionColumns.map((column) => (
              <section
                key={column.rosterId}
                className="snap-start overflow-hidden rounded-xl border bg-[#0a1227] shadow-[0_8px_30px_rgba(0,0,0,0.35)] transition duration-150 hover:shadow-[0_12px_40px_rgba(0,0,0,0.45)]"
                style={{
                  borderColor: withAlpha(column.tintHex, 0.22),
                  backgroundColor: withAlpha(column.tintHex, 0.05),
                }}
              >
                <div
                  className="border-b px-2 py-2"
                  style={{ borderColor: withAlpha(column.tintHex, 0.18) }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="min-w-0 truncate text-sm font-semibold text-white">
                      <span className="mr-1 inline-flex h-6 w-6 overflow-hidden rounded-full align-middle">
                        <ManagerPortrait name={column.displayName || 'Open seat'} url={teamMetaByRoster?.[column.rosterId]?.avatarUrl}/>
                      </span>
                      {column.displayName}
                      {currentUserRosterId && column.rosterId === currentUserRosterId ? <span className="ml-1 text-[11px] font-bold uppercase text-cyan-300">You</span> : null}
                    </p>
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: withAlpha(column.tintHex, 0.95) }}
                      aria-hidden
                    />
                  </div>
                  {(() => {
                    // Money left and max bid per team, the numbers an auction is decided on.
                    const line = auctionLineByRoster.get(column.rosterId)
                    if (!line) return null
                    return (
                      <p className={`mt-1 flex items-baseline justify-between gap-2 text-[11px] text-white/60${line.sides ? ' flex-wrap gap-y-0.5' : ''}`} data-testid="auction-board-team-money">
                        <span>
                          <b className="text-[14px] font-extrabold text-emerald-300">${line.left}</b> left
                        </span>
                        {line.max != null ? <span>max ${line.max}</span> : null}
                        {line.sides ? (
                          <span className="basis-full text-[12px] text-white/75" data-testid="auction-board-team-sides">
                            Pro {line.sides.pro} · College {line.sides.college} left
                          </span>
                        ) : null}
                      </p>
                    )
                  })()}
                  <p className="mt-0.5 flex items-center justify-between gap-1 text-[11px] uppercase tracking-[0.1em] text-white/38">
                    <span>{column.picks.length} / {Math.max(rounds, column.picks.length)} spots</span>
                    {auctionOnClockRosterId && column.rosterId === auctionOnClockRosterId ? (
                      <span className="rounded-full bg-amber-400 px-1.5 py-px text-[11px] font-extrabold tracking-[0.04em] text-[#1a1203]" data-testid="auction-board-nominating">Nominating</span>
                    ) : null}
                  </p>
                  {column.tribe ? <SurvivorTribeBadge tribe={column.tribe} className="mt-1 max-w-full" /> : null}
                </div>

                <div className="space-y-1.5 p-1.5">
                  {Array.from({ length: auctionMaxRows }, (_, index) => {
                    const pick = column.picks[index]
                    if (!pick) {
                      return (
                        <div
                          key={`${column.rosterId}-open-${index + 1}`}
                          className="flex min-h-[44px] items-center rounded-lg border border-dashed border-white/[0.07] bg-[#0d1424]/70 px-2 text-[11px] text-white/25"
                          data-testid="auction-board-open-spot"
                        >
                          {index + 1}
                        </div>
                      )
                    }

                    const existing = pickByOverall.get(pick.overall)
                    return (
                      <DraftBoardCell
                        key={pick.overall}
                        pick={pick}
                        isEmpty={false}
                        tribeColor={tribeColorHex(column.tribe)}
                        presentationVariant={presentationVariant}
                        sport={sport}
                        isRecentPick={Boolean(pick.playerName?.trim() && pick.overall === lastFilledPickOverall)}
                        tradedPickColorMode={tradedPickColorMode}
                        showNewOwnerInRed={showNewOwnerInRed}
                        pickHighlight={pickHighlight(existing)}
                        isOwnPick={Boolean(currentUserRosterId && pick.ownerRosterId === currentUserRosterId)}
                        onTradeFromCell={
                          currentUserRosterId && onCellTrade && pick.ownerRosterId && typeof pick.slot === 'number'
                            ? () =>
                                onCellTrade({
                                  round: pick.round,
                                  ownerSlot: pick.slot,
                                  ownerRosterId: pick.ownerRosterId ?? '',
                                  overall: pick.overall,
                                })
                            : undefined
                        }
                        onViewTradeHistory={
                          onViewCellTradeHistory && pick.tradedPickMeta?.originalRosterId
                            ? () =>
                                onViewCellTradeHistory({
                                  round: pick.round,
                                  originalRosterId: pick.tradedPickMeta!.originalRosterId!,
                                })
                            : undefined
                        }
                        onCommissionerEditPick={
                          canCommissionerEditPicks && onCommissionerEditPick
                            ? () => onCommissionerEditPick(pick.overall)
                            : undefined
                        }
                        onOpenPlayer={onOpenPlayer ? () => onOpenPlayer(pick.overall) : undefined}
                      />
                    )
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      ) : (
        <div className="snap-x snap-mandatory overflow-x-auto overscroll-x-contain overflow-y-visible px-2 py-2 pb-3 [-webkit-overflow-scrolling:touch]">
          {/*
            ⚠ PHONE COLUMNS ARE CAPPED (2026-10-29). Below sm the grid is `min-w-max`, and a `1fr`
            track there grows to its longest content — one "steve21011gmailcom's Team" made every
            column ~157px, so a phone showed 2.6 teams. Below md `--af-board-col-max` pins a column
            to 84px (names wrap; the header cell's `title` keeps the full name). md+ leaves it
            unset, so BOARD_COLUMN resolves to its plain `minmax(84px, 1fr)`.
          */}
          <div ref={teamGridRef} className="min-w-max sm:min-w-full max-md:[--af-board-col-max:84px]" data-testid="draft-board-grid">
            <div
              ref={teamHeaderRef}
              /*
               * Solid, not glass. This row is pinned over the rounds as the board scrolls, and with a
               * 95% background plus `backdrop-blur` a manager's browser drew the tiles straight through
               * it during a live draft (reported 2026-11-25: "the manager names have blended into the
               * draft board"). An opaque fill has nothing to composite, and the rounds below sit in
               * their own lower stacking context, so no tile can paint over a name.
               */
              className={`relative z-20 grid will-change-transform gap-[4px] border-b pb-0.5 ${
                rs
                  ? 'border-cyan-500/25 bg-[#070d1c] shadow-[0_16px_40px_rgba(0,0,0,0.6)]'
                  : 'border-white/[0.12] bg-[#0b1428] shadow-[0_12px_32px_rgba(0,0,0,0.55)]'
              }`}
              style={{ gridTemplateColumns: `${ROUND_COLUMN} repeat(${teamCount}, ${BOARD_COLUMN})` }}
              data-testid="draft-board-team-header"
            >
              <div
                className={`flex h-10 items-center justify-center text-[11px] font-bold uppercase tracking-[0.16em] ${
                  rs ? 'text-cyan-100/55' : 'text-white/45'
                }`}
              >
                Rd
              </div>
              {orderedSlots.map((entry) => {
                const meta = teamMetaByRoster?.[entry.rosterId] ?? null
                const isUser = Boolean(currentUserRosterId) && entry.rosterId === currentUserRosterId
                const headerName = seatDisplayName(meta?.teamName, entry.displayName)
                return (
                <div
                  key={entry.rosterId}
                  data-turn={currentOwnerSlot === entry.slot}
                  data-testid={`draft-board-team-header-slot-${entry.slot}`}
                  title={[headerName, entry.tribe ? `${entry.tribe.name} tribe` : null, meta?.aiArchetypeLabel ?? null].filter(Boolean).join(' · ')}
                  className={`group relative flex min-h-12 md:h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-md px-0.5 transition duration-150 ${
                    currentOwnerSlot === entry.slot ? 'text-cyan-100' : 'text-white/85'
                  } ${isUser ? 'bg-white/[0.16] ring-1 ring-inset ring-white/70' : ''}`}
                  data-viewer={isUser ? 'true' : undefined}
                >
                  {/* Unclipped wrapper: the avatar below is overflow-hidden and round, so a mark inside
                      it loses its corner (measured: the presence dot showed as a sliver). */}
                  <span className="relative inline-flex shrink-0">
                  <span
                    className={`relative inline-flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full border text-[11px] font-bold uppercase tracking-[0.03em] shadow-sm ${
                      currentOwnerSlot === entry.slot
                        ? 'border-cyan-300/75 bg-cyan-500/20 text-cyan-50 shadow-[0_0_16px_rgba(34,211,238,0.40)]'
                        : isUser
                          ? 'border-white/80 bg-white/10 text-white'
                          : 'border-white/15 bg-white/[0.05] text-white/85'
                    }`}
                  >
                    {meta?.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={meta.avatarUrl}
                        alt=""
                        className="h-full w-full object-cover"
                        onError={(e) => {
                          ;(e.currentTarget as HTMLImageElement).style.display = 'none'
                        }}
                      />
                    ) : headerName === OPEN_SEAT_LABEL ? (
                      // An empty seat has no manager to take initials from ("OS" read as a name).
                      <UserRound className="h-3.5 w-3.5 opacity-70" aria-hidden data-testid="draft-board-open-seat-icon" />
                    ) : (
                      managerInitials(headerName)
                    )}
                    {meta?.isOrphan && !autoDraftRosterIds.includes(entry.rosterId) ? (
                      <span
                        className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border border-[#0b1428] bg-amber-400"
                        title="Orphan roster"
                        data-testid={`draft-board-team-header-orphan-${entry.slot}`}
                      />
                    ) : null}
                    {entry.tribe ? (
                      <SurvivorTribeMark tribe={entry.tribe} className="absolute -bottom-0.5 -right-0.5" />
                    ) : null}
                  </span>
                    {/* In the room now. Yahoo's 2026 room: "I couldn't tell who was in the draft. No
                        logo change or icon change when they were in. Or out." Bottom-left: the orphan
                        mark owns top-right and the tribe mark bottom-right. */}
                    {onlineRosterIds.includes(entry.rosterId) ? (
                      <span
                        className="absolute -bottom-0.5 -left-0.5 z-10 h-2.5 w-2.5 rounded-full border border-[#0b1428] bg-emerald-400"
                        title="In the draft room"
                        data-testid={`draft-board-team-header-online-${entry.slot}`}
                      />
                    ) : null}
                  </span>
                  <span
                    className={`w-full md:truncate max-md:[overflow-wrap:anywhere] max-md:leading-[12px] text-center text-[11px] leading-none ${
                      isUser ? 'font-bold text-white' : 'font-medium text-white/72'
                    }`}
                  >
                    {headerName}
                    {onlineRosterIds.includes(entry.rosterId) ? <span className="sr-only">, in the draft room</span> : null}
                  </span>
                  {tribeColorHex(entry.tribe) ? (
                    <span
                      className="absolute inset-x-1 top-0 h-[3px] rounded-full"
                      style={{ backgroundColor: tribeColorHex(entry.tribe) ?? undefined }}
                      aria-hidden
                      data-testid={`draft-board-team-header-tribe-bar-${entry.slot}`}
                    />
                  ) : null}
                  {autoDraftRosterIds.includes(entry.rosterId) ? (
                    <span
                      className="absolute left-0.5 top-0 rounded-[3px] bg-emerald-500/90 px-1 text-[11px] font-extrabold leading-[13px] tracking-[0.04em] text-[#04130b]"
                      title="Drafting automatically"
                      data-testid={`draft-board-team-header-auto-${entry.slot}`}
                    >
                      AUTO
                    </span>
                  ) : null}
                  {isUser ? (
                    <span
                      className={`absolute right-0.5 rounded-[3px] bg-white px-1 text-[11px] font-extrabold uppercase leading-[13px] tracking-[0.04em] text-[#0b1428] ${keeperCountByRoster.get(entry.rosterId) ? "top-[15px]" : "top-0"}`}
                      data-testid="draft-board-team-header-you"
                    >
                      {headerCopy.you}
                    </span>
                  ) : null}
                  {currentOwnerSlot === entry.slot ? (
                    <span className="absolute bottom-0 inset-x-2 h-[2px] rounded-full bg-cyan-300/60 shadow-[0_0_6px_rgba(34,211,238,0.6)]" aria-hidden />
                  ) : null}
                  {seedByRosterId?.[entry.rosterId] ? (
                    <span
                      className="absolute left-0.5 top-0 rounded-full bg-white/10 px-1 text-[11px] font-bold leading-[14px] tabular-nums text-white/75"
                      title={headerCopy.seed(seedByRosterId[entry.rosterId]!)}
                      aria-label={headerCopy.seed(seedByRosterId[entry.rosterId]!)}
                      data-testid={`draft-board-team-header-seed-${entry.slot}`}
                    >
                      #{seedByRosterId[entry.rosterId]}
                    </span>
                  ) : null}
                  {keeperCountByRoster.get(entry.rosterId) ? (
                    <span
                      className="absolute right-0.5 top-0 inline-flex items-center gap-0.5 rounded-full bg-amber-400/15 px-1 text-[11px] font-bold leading-[14px] text-amber-300"
                      title={`${keeperCountByRoster.get(entry.rosterId)} kept`}
                      data-testid={`draft-board-team-header-keepers-${entry.slot}`}
                    >
                      <Lock className="h-2.5 w-2.5" strokeWidth={3} aria-hidden />
                      {keeperCountByRoster.get(entry.rosterId)}
                    </span>
                  ) : null}
                </div>
                )
              })}
            </div>

            <div className="relative z-0 isolate space-y-[2px] pt-0.5" data-testid="draft-board-rounds">
              {visibleRounds.map((round) => (
                <section key={round} data-testid={`draft-board-round-${round}`}>
                    <div
                      className="grid gap-[4px]"
                      style={{ gridTemplateColumns: `${ROUND_COLUMN} repeat(${teamCount}, ${BOARD_COLUMN})` }}
                    >
                    {(() => {
                      const reversed = isSnakeRoundReversed(round, draftType, thirdRoundReversal, reversalRound)
                      const isSnake = draftType === 'snake'
                      return (
                        <div
                          className="flex h-full flex-col items-center justify-center gap-0.5 rounded-[4px] text-[11px] text-white/55"
                          title={
                            isSnake
                              ? reversed
                                ? 'Snake direction: reversed (right → left)'
                                : 'Snake direction: forward (left → right)'
                              : 'Linear order (left → right)'
                          }
                          data-testid={`draft-board-round-${round}-direction`}
                          data-direction={reversed ? 'reverse' : 'forward'}
                        >
                          <span className="font-bold tabular-nums">{round}</span>
                          {reversed ? (
                            <ArrowLeft className="h-3 w-3 text-white/40" aria-label="reverse" />
                          ) : (
                            <ArrowRight className="h-3 w-3 text-white/40" aria-label="forward" />
                          )}
                        </div>
                      )
                    })()}

                    {orderedSlots.map((slotEntry) => {
                      const cell = boardRowsByRoundAndSlot[round]?.get(slotEntry.slot)
                      if (!cell) {
                        return (
                          <div
                            key={`${round}-${slotEntry.slot}-missing`}
                            className="h-[68px] w-full rounded-lg bg-red-500/15"
                            title="Missing cell data for this slot"
                          />
                        )
                      }
                      const { pick, overall } = cell
                      const existing = pickByOverall.get(overall)
                      const isPickDisplayEmpty =
                        pick.isKeeper
                          ? false
                          : existing
                            ? isDraftPickRowEmptyFromSnapshot({
                                playerName: existing.playerName,
                                position: existing.position,
                                pickMetadata: (existing as { pickMetadata?: unknown }).pickMetadata,
                                pickEditorEmpty: existing.pickEditorEmpty,
                              })
                            : !String(pick.playerName ?? '').trim()
                      const isCurrentPick = currentOverallPick != null && overall === currentOverallPick
                      const emptyCellDirection =
                        draftType === 'snake' && isSnakeRoundReversed(round, draftType, thirdRoundReversal, reversalRound)
                          ? 'reverse'
                          : 'forward'

                      return (
                        <div
                          key={`${round}-${slotEntry.slot}`}
                          className="rounded-[9px] p-[1px] transition-colors bg-transparent"
                        >
                          <DraftBoardCell
                            pick={pick}
                            isEmpty={isPickDisplayEmpty}
                            isCurrentPick={isCurrentPick}
                            tribeColor={tribeColorHex(slotEntry.tribe)}
                            presentationVariant={presentationVariant}
                            sport={sport}
                            isRecentPick={Boolean(!isPickDisplayEmpty && overall === lastFilledPickOverall)}
                            tradedPickColorMode={tradedPickColorMode}
                            showNewOwnerInRed={showNewOwnerInRed}
                            isDevyRound={devyRounds.includes(round) && isPickDisplayEmpty}
                            isCollegeRound={c2cCollegeRounds.includes(round) && isPickDisplayEmpty}
                            pickHighlight={isCurrentPick ? 'none' : pickHighlight(existing)}
                            autoDraft={autoDraft}
                            viewerUpcomingLabel={
                              isPickDisplayEmpty && Boolean(currentUserRosterId) && pick.ownerRosterId === currentUserRosterId
                                ? headerCopy.yourPick
                                : null
                            }
                            emptyCellDirection={emptyCellDirection}
                            isOwnPick={Boolean(currentUserRosterId && pick.ownerRosterId === currentUserRosterId)}
                            onTradeForPick={
                              onTradeForPick &&
                              pick.ownerRosterId &&
                              tradeForPickTileEligible({
                                viewerRosterId: currentUserRosterId,
                                ownerRosterId: pick.ownerRosterId,
                                slotRosterId: slotEntry.rosterId,
                                made: !isPickDisplayEmpty,
                                keeperLocked: Boolean(pick.isKeeper || keeperByKey[`${round}-${slotEntry.slot}`]),
                              })
                                ? () =>
                                    onTradeForPick({
                                      round,
                                      slot: slotEntry.slot,
                                      overall,
                                      ownerRosterId: pick.ownerRosterId ?? '',
                                    })
                                : undefined
                            }
                            onTradeFromCell={
                              currentUserRosterId && onCellTrade && pick.ownerRosterId && typeof pick.slot === 'number'
                                ? () =>
                                    onCellTrade({
                                      round: pick.round,
                                      ownerSlot: pick.slot,
                                      ownerRosterId: pick.ownerRosterId ?? '',
                                      overall: pick.overall,
                                    })
                                : undefined
                            }
                            onViewTradeHistory={
                              onViewCellTradeHistory && pick.tradedPickMeta?.originalRosterId
                                ? () =>
                                    onViewCellTradeHistory({
                                      round: pick.round,
                                      originalRosterId: pick.tradedPickMeta!.originalRosterId!,
                                    })
                                : undefined
                            }
                            onCommissionerEditPick={
                              canCommissionerEditPicks && onCommissionerEditPick
                                ? () => onCommissionerEditPick(pick.overall)
                                : undefined
                            }
                            onOpenPlayer={onOpenPlayer ? () => onOpenPlayer(pick.overall) : undefined}
                          />
                        </div>
                      )
                    })}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </div>
      )}
      {/* Fixed, not absolute: the board is taller than the screen, so its own bottom edge is off-screen.
          Hidden below lg while the "You're up" alert is showing (polish pass, 2026-12-02): both sat at the bottom of a
          phone and overlapped, and the alert already offers the next step. */}
      {!followLive && draftType !== 'auction' && currentOverallPick != null ? (
        <button
          type="button"
          data-testid="draft-board-follow-live"
          onClick={resumeFollowing}
          className="max-lg:[html:has([data-testid=draft-youre-up-alert])_&]:hidden fixed bottom-[calc(env(safe-area-inset-bottom)+112px)] left-1/2 z-[60] min-h-[44px] -translate-x-1/2 rounded-full border border-cyan-300/50 bg-[#06263a] px-4 text-[12px] font-semibold text-cyan-50 shadow-[0_8px_24px_rgba(0,0,0,0.5)] transition hover:bg-[#0a3550] active:scale-95"
        >
          Back to live pick · #{currentOverallPick}
        </button>
      ) : null}
    </section>
  )
}

export const DraftBoard = React.memo(DraftBoardInner)
