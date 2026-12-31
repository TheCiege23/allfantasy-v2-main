'use client'

import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import { mayShowFantasyCalc } from '@/lib/fantasycalc-credit'
import '@/components/core-app/af-core.css'
import { TradeOfferReviewPanel } from '@/components/core-app/screens/TradeOfferReviewPanel'
import { draftAfterChange, type DraftChange } from '@/lib/league-trade-engine/draftCounterEdit'
import { TradeDropsPicker } from '@/components/trades/TradeDropsPicker'
import { readTradeDropsNeeded, type TradeDropsNeeded } from '@/lib/league-trade-engine/tradeDropsClient'
import '@/components/league/league-transactions.css'
import '@/components/league/trade-proposer.css'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { toast } from 'sonner'
import {
  saveActionLabel,
  shadowDisclosure,
  sourcePlatformLabel,
  writeAuthorityCopy,
} from '@/lib/league/write-authority'
import { pirateKeeperCostLabel, type PirateTradePlayer } from '@/lib/pirate/tradeViewTypes'
import { AppModal } from '@/components/ui/AppModal'
import { PlayerAvatar } from '@/components/league/native/screens/NativeScreenParts'
import type { LeagueTeamSlot } from '@/app/dashboard/types'
import type { TradeableRoster, TradeableRosterPlayer } from '@/app/api/leagues/[leagueId]/trades/rosters/route'
import type {
  MultiTeamTradeSuggestion,
  SuggestedMultiTeamLeg,
  TradePartnerSuggestion,
  SuggestedTradePackage,
} from '@/lib/league-trade-engine/proposalSuggestions'
import { CHIMMY_HELPER_OFF_MESSAGE } from '@/lib/league/chimmyHelperSwitches'
import type { SuggestionGrade } from '@/lib/trade-intel/partnerRanking'
import type { ComposerAsset } from '@/lib/league-trade-engine/proposalPackageGrades'
import { MAX_MULTI_TEAMS } from '@/lib/trade-intel/multiTeamGrade'
import { ComposerGradeLine } from './ComposerGradeLine'
import { DealGrade, GroupedRosterRows, TradeSentence } from '@/components/trades/TradeParts'
import { standingReasons } from '@/lib/trades/gradeReasons'
import { pairGrades, type DealGrades } from '@/lib/trades/teamGrades'
import { sentenceAssetFromCard, sentencePick } from '@/lib/trades/tradeSentence'

/**
 * The most teams one trade can hold, the server's cap (`MAX_TRADE_TEAMS`, owner 2026-12-02: "up to 5 teams").
 * The builder holds you plus up to four partners; "Add a team" is hidden once five are in.
 */
export const MAX_BUILDER_TEAMS = MAX_MULTI_TEAMS

/** What the viewer sends to, or gets from, ONE partner: players, picks and FAAB. */
export type TradeBundle = { players: ReadonlySet<string>; picks: ReadonlySet<string>; faab: string }
const EMPTY_BUNDLE: TradeBundle = { players: new Set(), picks: new Set(), faab: '' }

/** True when the bundle moves anything. */
export function bundleHasAssets(b: TradeBundle | undefined): boolean {
  return Boolean(b && (b.players.size + b.picks.size > 0 || Number(b.faab) > 0))
}

/** "third" / "fourth" / "fifth": the team a still-open seat will be. */
export function seatWord(teamNumber: number): string {
  return ({ 3: 'third', 4: 'fourth', 5: 'fifth' } as Record<number, string>)[teamNumber] ?? `${teamNumber}th`
}

/** `data-side` of a partner's column, by seat: the first partner keeps 'first' (and 'second' the next). */
const PARTNER_SIDES = ['first', 'second', 'third', 'fourth'] as const

/** One side of the composed deal, in the grade preview's shape. Picks carry their season and round. */
export function composerSide(
  roster: TradeableRoster,
  playerIds: ReadonlySet<string>,
  pickIds: ReadonlySet<string>,
  faab: string,
): ComposerAsset[] {
  const players = [...playerIds].map((id): ComposerAsset => ({ kind: 'player', id, name: roster.players.find((p) => p.id === id)?.name ?? id }))
  const picks = [...pickIds].map((id): ComposerAsset => {
    const pick = roster.picks.find((p) => p.pickId === id)
    // The id rides along: a redraft league's current-draft pick is found by it (`composerGradeInputs`).
    return { kind: 'pick', season: pick?.season ?? null, round: pick?.round ?? null, label: pick?.label ?? id, id }
  })
  const amount = Math.floor(Number(faab))
  return [...players, ...picks, ...(amount > 0 ? [{ kind: 'faab' as const, amount }] : [])]
}

/** A 3 to 5 team deal's preview: every team's grade, and one line on whether it is even across them. */
export type ComposedMultiGrade = {
  teams: Array<{ rosterId: string; grade: SuggestionGrade }>
  fairness: { kind: 'fair' | 'uneven' | 'lopsided'; label: string } | null
  reason?: string
}

/**
 * A package's reason without its "stays within N% of the priced value" clause — the suggester's own
 * value gap, which could read against the grade shown beside it. Everything else in the reason stays.
 */
export function reasonWithoutValueGap(reason: string): string {
  return reason.replace(/;?\s*the package stays within \d+% of the priced value,?/i, ';').replace(/;\s*;/g, ';').replace(/^;\s*/, '').trim()
}

export type ProposeTradeModalProps = {
  open: boolean
  onClose: () => void
  leagueId: string
  teams: LeagueTeamSlot[]
  onSubmitted: () => void
  /**
   * `League.platform`. Drives Write Authority: on an imported (SHADOW) league this builder
   * creates a proposal that exists only in AllFantasy — the trade partner, who plays on
   * ESPN/Yahoo/Sleeper, will never receive it. Omitted/native leagues send a real offer.
   */
  platform?: string | null
  /** `League.settings`: an imported league made official on AllFantasy sends real offers. Absent reads as not official. */
  leagueSettings?: unknown
  sport?: string | null
  connectedHandoff?: { href: string; label: string } | null
  /** Pending native offer being answered, when composing a counter. */
  counterTradeId?: string | null
  /**
   * Opened from the Propose grid (components/league/TradeProposeGrid.tsx): the manager tapped, and
   * the player tapped on their roster. Applied once, after the rosters load.
   */
  initialPartnerRosterId?: string | null
  initialGetPlayerId?: string | null
}

/** "Jahmyr Gibbs" → "J. Gibbs"; a one-word name (a team defense) stays whole. */
export function tileName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length < 2) return name.trim()
  return `${parts[0]![0]}. ${parts.slice(1).join(' ')}`
}

/** The three steps, in order. A counteroffer opens on `assets`: its partner is fixed. */
export type ProposeStep = 'partner' | 'assets' | 'review'

/** Offer lifetimes the trade engine accepts (`expiresInHours`; it defaults to 48). */
export const TRADE_EXPIRY_OPTIONS: ReadonlyArray<{ hours: number; label: string }> = [
  { hours: 24, label: '1 day' },
  { hours: 48, label: '2 days' },
  { hours: 72, label: '3 days' },
  { hours: 168, label: '1 week' },
]

type PirateTradeContext = { keeper: boolean; protectedOnly: boolean; disabled: boolean }

function normalizeRosterQuery(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/[\p{Diacritic}’'.]/gu, '')
}

function pirateRosterSlot(slot: string | undefined) {
  if (!slot) return null
  if (['BENCH', 'BN'].includes(slot.toUpperCase())) return 'Bench'
  if (['IR', 'IL', 'IL+', 'RESERVE', 'TAXI'].includes(slot.toUpperCase())) return slot.toUpperCase()
  return 'Starter'
}

type TradeContext = {
  valueBook: string
  proposalModel?: string
  managerStrategy?: string
  strategyConfirmed?: boolean
  contextualGradeComplete?: boolean
  missing: string[]
}

/**
 * Native AllFantasy trade builder for NFL redraft leagues: partner picker, real roster asset
 * checkboxes on both sides, submits to the real `AfLeagueTrade` engine
 * (`POST /api/leagues/[leagueId]/trades`) — the same engine verified end-to-end (create, accept,
 * commissioner review, roster sync) — not the Sleeper-deeplink / simulation-only trade finder.
 */
export function ProposeTradeModal({
  open,
  onClose,
  leagueId,
  onSubmitted,
  platform,
  leagueSettings,
  sport,
  connectedHandoff,
  counterTradeId = null,
  initialPartnerRosterId = null,
  initialGetPlayerId = null,
}: ProposeTradeModalProps) {
  const [step, setStep] = useState<ProposeStep>(counterTradeId ? 'assets' : 'partner')
  const [expiresInHours, setExpiresInHours] = useState(48)
  const [sendDirectMessage, setSendDirectMessage] = useState(true)
  // A 3-to-5 team trade put one "FAAB to …" box per partner in your section: up to four empty boxes. They open on demand.
  const [faabToOpen, setFaabToOpen] = useState(false)
  const preselectApplied = useRef(false)
  const { data: session } = useSession()
  const myUserId = session?.user?.id ?? null
  const authoritySource = useMemo(() => ({ platform, settings: leagueSettings ?? null }), [platform, leagueSettings])
  const tradeCopy = useMemo(() => writeAuthorityCopy('trade', authoritySource), [authoritySource])
  const submitLabel = useMemo(() => saveActionLabel('trade', authoritySource), [authoritySource])
  const shadowNotice = useMemo(() => shadowDisclosure(authoritySource), [authoritySource])
  const sourceLabel = useMemo(() => sourcePlatformLabel(platform), [platform])

  const [pirateTrade, setPirateTrade] = useState<PirateTradeContext | null>(null)
  const [rosterSearch, setRosterSearch] = useState('')
  const [rosterPosition, setRosterPosition] = useState('')
  const [eligibleOnly, setEligibleOnly] = useState(false)
  const [blockOnly, setBlockOnly] = useState(false)
  const [mobileRoster, setMobileRoster] = useState<'both' | 'mine' | 'first'>('both')
  const isConnectedPlan = connectedHandoff !== undefined
  const [rosters, setRosters] = useState<TradeableRoster[] | null>(null)
  const [viewerRosterId, setViewerRosterId] = useState<string | null>(null)
  const [viewerTeamRosterId, setViewerTeamRosterId] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<TradePartnerSuggestion[]>([])
  const [multiTeamSuggestions, setMultiTeamSuggestions] = useState<MultiTeamTradeSuggestion[]>([])
  /** The commissioner turned Chimmy's trade advice off in this league; the composer says so once. */
  const [chimmyTradeOff, setChimmyTradeOff] = useState(false)
  const [tradeContext, setTradeContext] = useState<TradeContext | null>(null)
  const [savingStrategy, setSavingStrategy] = useState(false)
  const [loading, setLoading] = useState(false)
  /*
   * Up to four partners (five teams, the server's cap). `seats` is how many partners the deal is meant to have:
   * "Add a team" opens one more seat, and the next manager tapped fills it. What the viewer sends to and gets
   * from each partner is kept by that partner's roster id, so freeing one seat never moves another's assets.
   */
  const [partnerIds, setPartnerIds] = useState<string[]>([])
  const [seats, setSeats] = useState(1)
  const [giveTo, setGiveTo] = useState<Record<string, TradeBundle>>({})
  const [getFrom, setGetFrom] = useState<Record<string, TradeBundle>>({})
  const multiTeam = seats > 1
  const partnerRosterId = partnerIds[0] ?? null
  const [directPartnerLegs, setDirectPartnerLegs] = useState<SuggestedMultiTeamLeg[]>([])
  const [selectedSuggestionId, setSelectedSuggestionId] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [counterReady, setCounterReady] = useState(false)
  const [counterLoading, setCounterLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dropsNeeded, setDropsNeeded] = useState<TradeDropsNeeded | null>(null)

  const loadTradeData = useCallback(async () => {
    setError(null)
    setLoading(true)
    try {
      const response = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/trades/rosters`)
      if (!response.ok) throw new Error('Failed to load rosters')
      const data = (await response.json()) as { rosters?: TradeableRoster[]; viewerRosterId?: string | null; viewerTeamRosterId?: string | null; suggestions?: TradePartnerSuggestion[]; multiTeamSuggestions?: MultiTeamTradeSuggestion[]; tradeContext?: TradeContext; pirateTrade?: PirateTradeContext }
      setRosters(Array.isArray(data.rosters) ? data.rosters : [])
      setPirateTrade(data.pirateTrade ?? null)
      setViewerRosterId(data.viewerRosterId ?? null)
      setViewerTeamRosterId(data.viewerTeamRosterId ?? data.viewerRosterId ?? null)
      setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : [])
      setMultiTeamSuggestions(Array.isArray(data.multiTeamSuggestions) ? data.multiTeamSuggestions : [])
      setTradeContext(data.tradeContext ?? null)
      setChimmyTradeOff((data as { chimmyTradeHelp?: boolean }).chimmyTradeHelp === false)
    } catch {
      setError('Could not load rosters for this league.')
    } finally {
      setLoading(false)
    }
  }, [leagueId])

  useEffect(() => {
    if (!open) return
    void loadTradeData()
  }, [open, loadTradeData])

  async function updateManagerStrategy(active: 'win-now' | 'balanced' | 'rebuild') {
    setSavingStrategy(true)
    setError(null)
    try {
      const response = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/trades/strategy`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active }),
      })
      const body = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) throw new Error(body.error ?? 'Could not save trade strategy.')
      await loadTradeData()
      toast.success('Trade strategy saved')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save trade strategy.')
    } finally {
      setSavingStrategy(false)
    }
  }

  useEffect(() => {
    if (!open) {
      setPartnerIds([])
      setSeats(1)
      setGiveTo({})
      setGetFrom({})
      setDirectPartnerLegs([])
      setSelectedSuggestionId(null)
      setError(null)
      setCounterReady(false)
      setCounterLoading(false)
      setExpiresInHours(48)
      setSendDirectMessage(true)
      setRosterSearch('')
      setRosterPosition('')
      setEligibleOnly(false)
      setBlockOnly(false)
      setMobileRoster('both')
      preselectApplied.current = false
      setStep(counterTradeId ? 'assets' : 'partner')
    }
  }, [open, counterTradeId])

  // A counter has its partner fixed, so it opens straight on the assets.
  useEffect(() => {
    if (open && counterTradeId) setStep('assets')
  }, [open, counterTradeId])

  // Opened from the Propose grid: select the tapped manager and player once the rosters are in.
  useEffect(() => {
    if (!open || counterTradeId || preselectApplied.current || !rosters || (!initialPartnerRosterId && !initialGetPlayerId)) return
    // The Players screen's Trade tab knows the player and may not know his team's roster id here:
    // the team is then whichever other roster holds him.
    const mine = viewerTeamRosterId ?? viewerRosterId
    const partner =
      (initialPartnerRosterId ? rosters.find((r) => r.rosterId === initialPartnerRosterId) : undefined) ??
      (initialGetPlayerId ? rosters.find((r) => r.rosterId !== mine && r.players.some((p) => p.id === initialGetPlayerId)) : undefined)
    if (!partner) return
    preselectApplied.current = true
    setPartnerIds([partner.rosterId])
    if (initialGetPlayerId && partner.players.some((p) => p.id === initialGetPlayerId && !p.pirate?.tradeHold)) {
      setGetFrom({ [partner.rosterId]: { ...EMPTY_BUNDLE, players: new Set([initialGetPlayerId]) } })
    }
    setStep('assets')
  }, [open, counterTradeId, rosters, initialPartnerRosterId, initialGetPlayerId, viewerTeamRosterId, viewerRosterId])

  const myRoster = useMemo(
    () => rosters?.find((r) => r.rosterId === viewerTeamRosterId) ?? rosters?.find((r) => r.rosterId === viewerRosterId) ?? rosters?.find((r) => r.platformUserId === myUserId) ?? null,
    [rosters, viewerTeamRosterId, viewerRosterId, myUserId],
  )
  useEffect(() => {
    if (!open || !counterTradeId || !myRoster || !rosters || counterReady) return
    let active = true
    setCounterLoading(true)
    setError(null)
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/trades/${encodeURIComponent(counterTradeId)}`, { cache: 'no-store' })
      .then(async response => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error ?? 'Could not load the offer.')
        const trade = data.trade as { status?: string; proposerRosterId?: string; receiverRosterId?: string; items?: Array<{ itemType: string; itemReference?: string | null; fromRosterId: string; toRosterId: string; faabAmount?: number | null }> } | undefined
        if (!trade || trade.status !== 'pending' || !Array.isArray(trade.items)) throw new Error('This offer is no longer available to counter.')
        const ids = [...new Set([trade.proposerRosterId, trade.receiverRosterId, ...trade.items.flatMap(item => [item.fromRosterId, item.toRosterId])].filter((id): id is string => Boolean(id)))]
        if (ids.length !== 2 || !ids.includes(myRoster.rosterId)) throw new Error('Only two-team offers involving your team can be opened as a counter.')
        const partner = rosters.find(r => ids.includes(r.rosterId) && r.rosterId !== myRoster.rosterId && r.canReceiveProposal)
        if (!partner) throw new Error('This trade partner is no longer available.')
        const givePlayers = new Set<string>(), getPlayers = new Set<string>(), givePicks = new Set<string>(), getPicks = new Set<string>()
        let giveBudget = 0, getBudget = 0
        for (const item of trade.items) {
          const giving = item.fromRosterId === myRoster.rosterId && item.toRosterId === partner.rosterId
          const receiving = item.fromRosterId === partner.rosterId && item.toRosterId === myRoster.rosterId
          if (!giving && !receiving) throw new Error('This offer contains an unsupported trade leg.')
          const owner = giving ? myRoster : partner
          if (pirateTrade && item.itemType.endsWith('_pick')) continue
          const id = item.itemReference ?? ''
          if (item.itemType === 'player' && owner.players.some(p => p.id === id)) (giving ? givePlayers : getPlayers).add(id)
          else if (['rookie_pick', 'devy_pick', 'future_pick'].includes(item.itemType) && owner.picks.some(p => p.pickId === id)) (giving ? givePicks : getPicks).add(id)
          else if (item.itemType === 'faab' && typeof item.faabAmount === 'number' && item.faabAmount > 0) { if (giving) giveBudget += item.faabAmount; else getBudget += item.faabAmount }
          else throw new Error('An original asset is unavailable or cannot be edited. Review the offer before building a new trade.')
        }
        if (!active) return
        setPartnerIds([partner.rosterId])
        setSeats(1)
        setGiveTo({ [partner.rosterId]: { players: givePlayers, picks: givePicks, faab: giveBudget ? String(giveBudget) : '' } })
        setGetFrom({ [partner.rosterId]: { players: getPlayers, picks: getPicks, faab: getBudget ? String(getBudget) : '' } })
        setCounterLoading(false)
        setCounterReady(true)
      })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Could not load the offer.') })
      .finally(() => { if (active) setCounterLoading(false) })
    return () => { active = false }
  }, [open, counterTradeId, leagueId, myRoster, rosters, counterReady, pirateTrade])

  const partnerRoster = useMemo(
    () => (partnerRosterId ? (rosters?.find((r) => r.rosterId === partnerRosterId) ?? null) : null),
    [rosters, partnerRosterId],
  )
  /** Every partner chosen so far, in seat order. */
  const chosenPartners = useMemo(
    () => partnerIds.map((id) => rosters?.find((r) => r.rosterId === id) ?? null).filter((r): r is TradeableRoster => Boolean(r)),
    [rosters, partnerIds],
  )
  const partnerRosters = useMemo(
    () => (rosters ?? []).filter((r) => r.rosterId !== myRoster?.rosterId && (isConnectedPlan || Boolean(shadowNotice) || r.canReceiveProposal)),
    [rosters, myRoster, shadowNotice, isConnectedPlan],
  )
  /*
   * Open seats (owner, 2026-11-28: "right now it doesnt show anything"). A team with no manager cannot accept an
   * offer, so it is never a partner, but it is listed, greyed out, so an empty list explains itself.
   */
  const openSeats = useMemo(
    () => (shadowNotice || isConnectedPlan ? [] : (rosters ?? []).filter((r) => r.rosterId !== myRoster?.rosterId && !r.canReceiveProposal)),
    [rosters, myRoster, shadowNotice, isConnectedPlan],
  )
  // Before the draft no team holds a player; this year's draft picks are what can be traded.
  const predraftTrade = useMemo(() => (rosters ?? []).length > 0 && (rosters ?? []).every((r) => r.players.length === 0), [rosters])
  const visibleSuggestions = useMemo(
    () => suggestions.filter((suggestion) => partnerRosters.some((roster) => roster.rosterId === suggestion.rosterId)),
    [suggestions, partnerRosters],
  )
  const visibleMultiTeamSuggestions = useMemo(() => {
    const reachable = new Set(partnerRosters.map((roster) => roster.rosterId))
    return multiTeamSuggestions.filter((suggestion) => suggestion.rosterIds.slice(1).every((rosterId) => reachable.has(rosterId)))
  }, [multiTeamSuggestions, partnerRosters])
  const activeSuggestion = useMemo(
    () => suggestions.find((suggestion) => suggestion.rosterId === partnerRosterId) ?? null,
    [suggestions, partnerRosterId],
  )

  function markCustomChange() {
    setSelectedSuggestionId(null)
    setDirectPartnerLegs([])
  }

  /** Change one partner's bundle (what the viewer sends it, or gets from it). */
  function patchBundle(which: 'give' | 'get', rosterId: string, change: (b: TradeBundle) => TradeBundle) {
    const setter = which === 'give' ? setGiveTo : setGetFrom
    setter((prev) => ({ ...prev, [rosterId]: change(prev[rosterId] ?? EMPTY_BUNDLE) }))
  }

  /** Toggle a player or pick in one partner's bundle. */
  function toggleIn(which: 'give' | 'get', rosterId: string, kind: 'player' | 'pick', id: string) {
    markCustomChange()
    patchBundle(which, rosterId, (b) => {
      const key = kind === 'player' ? 'players' : 'picks'
      const next = new Set(b[key])
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { ...b, [key]: next }
    })
  }

  const giveBundle = (rosterId: string | null | undefined) => (rosterId ? giveTo[rosterId] ?? EMPTY_BUNDLE : EMPTY_BUNDLE)
  const getBundle = (rosterId: string | null | undefined) => (rosterId ? getFrom[rosterId] ?? EMPTY_BUNDLE : EMPTY_BUNDLE)
  /** A partner is in the deal once something moves between it and anyone. */
  const partnerHasAssets = (rosterId: string) =>
    bundleHasAssets(giveTo[rosterId]) || bundleHasAssets(getFrom[rosterId]) ||
    directPartnerLegs.some((leg) => leg.fromRosterId === rosterId || leg.toRosterId === rosterId)
  const firstHasAssets = Boolean(partnerRosterId) && (bundleHasAssets(giveTo[partnerRosterId!]) || bundleHasAssets(getFrom[partnerRosterId!]))
  /** Every seat filled, and every partner moving something. */
  const everyPartnerIn = Boolean(partnerRosterId) && firstHasAssets && partnerIds.length === seats && chosenPartners.length === seats && partnerIds.every(partnerHasAssets)
  const canSubmit = Boolean(myRoster && partnerRoster && everyPartnerIn && !submitting && (!counterTradeId || counterReady) && !counterLoading)

  /*
   * THE grade for the deal as composed (2026-09-28): re-asked 450 ms after the last change, two-team
   * only, from the viewer's side (`/trades/grade-preview`). A stale answer is dropped by sequence, so
   * a slow response can never paint the letter of a deal the manager has already changed.
   */
  const [composedGrade, setComposedGrade] = useState<SuggestionGrade | null>(null)
  const [composedGradeLoading, setComposedGradeLoading] = useState(false)
  const composedSeq = useRef(0)
  const [composedMulti, setComposedMulti] = useState<ComposedMultiGrade | null>(null)
  const bundleKey = (bundles: Record<string, TradeBundle>) =>
    Object.entries(bundles).map(([id, b]) => [id, [...b.players], [...b.picks], b.faab])
  const composedKey = JSON.stringify([
    partnerIds, seats, bundleKey(giveTo), bundleKey(getFrom),
    directPartnerLegs.map((leg) => `${leg.fromRosterId}>${leg.toRosterId}:${leg.asset.id}`),
  ])
  useEffect(() => {
    const seq = ++composedSeq.current
    setComposedGrade(null)
    setComposedMulti(null)
    if (open && multiTeam && myRoster && partnerRoster && everyPartnerIn) {
      /*
       * Three to five teams (2026-12-02; five since 2026-12-03): every team is graded on what it sends against
       * what it gets, by the same grader as a two-team deal (`/trades/grade-preview` with `teams` and `moves`).
       */
      const leg = (from: TradeableRoster, to: TradeableRoster, assets: ComposerAsset[]) =>
        assets.map((asset) => ({ from: from.rosterId, to: to.rosterId, asset }))
      const teams = [myRoster.rosterId, ...chosenPartners.map((r) => r.rosterId)]
      const moves = [
        ...chosenPartners.flatMap((partner) => {
          const give = giveBundle(partner.rosterId)
          const get = getBundle(partner.rosterId)
          return [
            ...leg(myRoster, partner, composerSide(myRoster, give.players, give.picks, give.faab)),
            ...leg(partner, myRoster, composerSide(partner, get.players, get.picks, get.faab)),
          ]
        }),
        ...directPartnerLegs.map((direct) => ({
          from: direct.fromRosterId,
          to: direct.toRosterId,
          asset: (direct.asset.kind === 'player'
            ? { kind: 'player', id: direct.asset.id, name: direct.asset.name }
            : direct.asset.kind === 'faab'
              ? { kind: 'faab', amount: direct.asset.amount ?? 0 }
              : (() => {
                  const pick = rosters?.find((r) => r.rosterId === direct.fromRosterId)?.picks.find((p) => p.pickId === direct.asset.id)
                  return { kind: 'pick', season: pick?.season ?? null, round: pick?.round ?? null, label: pick?.label ?? direct.asset.name, id: direct.asset.id }
                })()) as ComposerAsset,
        })),
      ]
      setComposedGradeLoading(true)
      const timer = window.setTimeout(async () => {
        const failed: ComposedMultiGrade = { teams: [], fairness: null, reason: 'This trade could not be graded just now.' }
        try {
          const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/trades/grade-preview`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ teams, moves }),
          })
          const data = (await res.json().catch(() => null)) as { multi?: ComposedMultiGrade } | null
          if (seq !== composedSeq.current) return
          setComposedMulti(res.ok && data?.multi ? data.multi : failed)
        } catch {
          if (seq === composedSeq.current) setComposedMulti(failed)
        } finally {
          if (seq === composedSeq.current) setComposedGradeLoading(false)
        }
      }, 450)
      return () => window.clearTimeout(timer)
    }
    if (!open || multiTeam || !myRoster || !partnerRoster || !firstHasAssets) {
      setComposedGradeLoading(false)
      return
    }
    const give = composerSide(myRoster, giveBundle(partnerRoster.rosterId).players, giveBundle(partnerRoster.rosterId).picks, giveBundle(partnerRoster.rosterId).faab)
    const get = composerSide(partnerRoster, getBundle(partnerRoster.rosterId).players, getBundle(partnerRoster.rosterId).picks, getBundle(partnerRoster.rosterId).faab)
    if (give.length === 0 || get.length === 0) {
      setComposedGrade({ graded: false, reason: 'Add something to both sides to see the grade.' })
      setComposedGradeLoading(false)
      return
    }
    setComposedGradeLoading(true)
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/trades/grade-preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ give, get, partnerRosterId: partnerRoster.rosterId }),
        })
        const data = (await res.json().catch(() => null)) as { grade?: SuggestionGrade } | null
        if (seq !== composedSeq.current) return
        setComposedGrade(res.ok && data?.grade ? data.grade : { graded: false, reason: 'This trade could not be graded just now.' })
      } catch {
        if (seq === composedSeq.current) setComposedGrade({ graded: false, reason: 'This trade could not be graded just now.' })
      } finally {
        if (seq === composedSeq.current) setComposedGradeLoading(false)
      }
    }, 450)
    return () => window.clearTimeout(timer)
    // `composedKey` stands for every input the grade depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, composedKey, myRoster, partnerRoster, chosenPartners, leagueId])

  function applySuggestion(partnerId: string, proposal: SuggestedTradePackage) {
    setSeats(1)
    setDirectPartnerLegs([])
    setSelectedSuggestionId(proposal.id)
    setPartnerIds([partnerId])
    setGiveTo({ [partnerId]: {
      players: new Set(proposal.send.filter((a) => a.kind === 'player').map((a) => a.id)),
      picks: new Set(proposal.send.filter((a) => a.kind === 'pick').map((a) => a.id)),
      faab: String(proposal.send.find((a) => a.kind === 'faab')?.amount ?? ''),
    } })
    setGetFrom({ [partnerId]: {
      players: new Set(proposal.receive.filter((a) => a.kind === 'player').map((a) => a.id)),
      picks: new Set(proposal.receive.filter((a) => a.kind === 'pick').map((a) => a.id)),
      faab: String(proposal.receive.find((a) => a.kind === 'faab')?.amount ?? ''),
    } })
    setStep('assets')
  }

  function applyMultiTeamSuggestion(suggestion: MultiTeamTradeSuggestion) {
    const partners = suggestion.rosterIds.slice(1, MAX_BUILDER_TEAMS)
    const viewerId = myRoster?.rosterId
    if (!viewerId || partners.length === 0) return
    setSeats(partners.length)
    setPartnerIds(partners)
    setSelectedSuggestionId(suggestion.id)
    const playersBetween = (from: string, to: string) =>
      new Set(suggestion.legs.filter((leg) => leg.fromRosterId === from && leg.toRosterId === to && leg.asset.kind === 'player').map((leg) => leg.asset.id))
    setGiveTo(Object.fromEntries(partners.map((id) => [id, { ...EMPTY_BUNDLE, players: playersBetween(viewerId, id) }])))
    setGetFrom(Object.fromEntries(partners.map((id) => [id, { ...EMPTY_BUNDLE, players: playersBetween(id, viewerId) }])))
    setDirectPartnerLegs(suggestion.legs.filter((leg) => leg.fromRosterId !== viewerId && leg.toRosterId !== viewerId))
    setStep('assets')
  }

  /**
   * Step 1: tap a manager. The tap fills the next open seat; a tap on a chosen one frees its seat (and what
   * moved with it). With every seat full, a tap swaps the last seat's manager: what you were sending goes with
   * the seat, what you were getting is cleared.
   */
  function choosePartner(rosterId: string) {
    markCustomChange()
    const without = (rec: Record<string, TradeBundle>, id: string) => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== id))
    const forget = (id: string) => {
      setGiveTo((prev) => without(prev, id))
      setGetFrom((prev) => without(prev, id))
    }
    if (partnerIds.includes(rosterId)) {
      setPartnerIds(partnerIds.filter((id) => id !== rosterId))
      forget(rosterId)
      return
    }
    if (partnerIds.length < seats) {
      setPartnerIds([...partnerIds, rosterId])
      return
    }
    const replaced = partnerIds[partnerIds.length - 1]
    setPartnerIds([...partnerIds.slice(0, -1), rosterId])
    if (replaced) {
      const sending = giveTo[replaced]
      setGetFrom((prev) => without(prev, replaced))
      setGiveTo((prev) => (sending ? { ...without(prev, replaced), [rosterId]: sending } : without(prev, replaced)))
    }
  }

  /** "Add a team": one more seat, up to five teams. Hidden at five, and while a seat is still open. */
  const canAddTeam = !counterTradeId && seats < MAX_BUILDER_TEAMS - 1 && partnerIds.length === seats && partnerRosters.length > seats
  function addTeam() {
    markCustomChange()
    setSeats((n) => Math.min(MAX_BUILDER_TEAMS - 1, n + 1))
  }
  /** Close the open seat "Add a team" made, before a manager fills it. */
  function cancelAddTeam() {
    setSeats(Math.max(1, partnerIds.length))
  }

  /**
   * Step 2, a tile on YOUR roster. Two teams: in or out. Three or more: each tap moves it on, out → to the
   * first partner → to the next → … → out, and the tile says where it is going.
   */
  function cycleMine(kind: 'player' | 'pick', id: string) {
    markCustomChange()
    const key = kind === 'player' ? 'players' : 'picks'
    const at = partnerIds.findIndex((pid) => giveTo[pid]?.[key].has(id))
    const remove = (b: TradeBundle) => { const n = new Set(b[key]); n.delete(id); return { ...b, [key]: n } }
    const add = (b: TradeBundle) => ({ ...b, [key]: new Set(b[key]).add(id) })
    if (at < 0) {
      if (partnerIds[0]) patchBundle('give', partnerIds[0], add)
      return
    }
    patchBundle('give', partnerIds[at]!, remove)
    const nextPartner = multiTeam ? partnerIds[at + 1] : undefined
    if (nextPartner) patchBundle('give', nextPartner, add)
  }

  function applyCounter(change: DraftChange) {
    if (!myRoster || !partnerRoster?.canReceiveProposal || !canSubmit || isConnectedPlan ||
      multiTeam || directPartnerLegs.length || dropsNeeded) return false
    const partnerId = partnerRoster.rosterId
    const sends = (roster: TradeableRoster, bundle: TradeBundle) => ({ roster,
      now: { players: [...bundle.players], picks: [...bundle.picks], faab: Math.max(0, Math.floor(Number(bundle.faab)) || 0) } })
    const give = sends(myRoster, giveBundle(partnerId))
    const get = sends(partnerRoster, getBundle(partnerId))
    const edit = draftAfterChange(change, give, get)
    if (!edit) return false
    const { players, picks, faab } = edit.next
    const from = edit.side === 'give' ? give : get
    if (from.roster.players.some((p) => players.includes(p.id) && !from.now.players.includes(p.id) && p.pirate?.tradeHold)) return false
    markCustomChange()
    setError(null)
    patchBundle(edit.side, partnerId, () => ({ players: new Set(players), picks: new Set(picks), faab: faab ? String(faab) : '' }))
    return true
  }

  function proposalAssets(myRoster: TradeableRoster, partnerRoster: TradeableRoster) {
    const findPlayer = (roster: TradeableRoster, id: string): TradeableRosterPlayer | undefined =>
      roster.players.find((p) => p.id === id)
    const legAssets = (partner: TradeableRoster, state: {
      givePlayers: ReadonlySet<string>; getPlayers: ReadonlySet<string>; givePicks: ReadonlySet<string>; getPicks: ReadonlySet<string>; giveFaab: string; getFaab: string
    }) => [
      ...[...state.givePlayers].map((id) => {
        const player = findPlayer(myRoster, id)
        return {
          itemType: 'player' as const,
          itemReference: id,
          fromRosterId: myRoster.rosterId,
          toRosterId: partner.rosterId,
          metadata: { playerName: player?.name ?? id, position: player?.position ?? null, team: player?.team ?? null, headshotUrl: player?.imageUrl ?? null },
        }
      }),
      ...[...state.getPlayers].map((id) => {
        const player = findPlayer(partner, id)
        return {
          itemType: 'player' as const,
          itemReference: id,
          fromRosterId: partner.rosterId,
          toRosterId: myRoster.rosterId,
          metadata: { playerName: player?.name ?? id, position: player?.position ?? null, team: player?.team ?? null, headshotUrl: player?.imageUrl ?? null },
        }
      }),
      ...[...state.givePicks].map((id) => {
        const pick = myRoster.picks.find((p) => p.pickId === id)
        return { itemType: pick?.itemType ?? 'future_pick' as const, itemReference: id, fromRosterId: myRoster.rosterId, toRosterId: partner.rosterId, metadata: { label: pick?.label ?? id } }
      }),
      ...[...state.getPicks].map((id) => {
        const pick = partner.picks.find((p) => p.pickId === id)
        return { itemType: pick?.itemType ?? 'future_pick' as const, itemReference: id, fromRosterId: partner.rosterId, toRosterId: myRoster.rosterId, metadata: { label: pick?.label ?? id } }
      }),
      ...(Number(state.giveFaab) > 0 ? [{ itemType: 'faab' as const, fromRosterId: myRoster.rosterId, toRosterId: partner.rosterId, faabAmount: Math.floor(Number(state.giveFaab)), metadata: { amount: Math.floor(Number(state.giveFaab)) } }] : []),
      ...(Number(state.getFaab) > 0 ? [{ itemType: 'faab' as const, fromRosterId: partner.rosterId, toRosterId: myRoster.rosterId, faabAmount: Math.floor(Number(state.getFaab)), metadata: { amount: Math.floor(Number(state.getFaab)) } }] : []),
    ]
    // Every team and every asset: what you send each partner and get from it, then legs between partners.
    const dealPartners = multiTeam ? chosenPartners : [partnerRoster]
    const assets = [
      ...dealPartners.flatMap((partner) => {
        const give = giveBundle(partner.rosterId)
        const get = getBundle(partner.rosterId)
        return legAssets(partner, { givePlayers: give.players, getPlayers: get.players, givePicks: give.picks, getPicks: get.picks, giveFaab: give.faab, getFaab: get.faab })
      }),
      ...directPartnerLegs.map((leg) => {
        const sourceRoster = [myRoster, ...dealPartners].find((roster) => roster?.rosterId === leg.fromRosterId)
        const player = leg.asset.kind === 'player' ? sourceRoster?.players.find((row) => row.id === leg.asset.id) : null
        return {
          itemType: leg.asset.itemType,
          itemReference: leg.asset.kind === 'faab' ? undefined : leg.asset.id,
          fromRosterId: leg.fromRosterId,
          toRosterId: leg.toRosterId,
          ...(leg.asset.kind === 'faab' ? { faabAmount: leg.asset.amount ?? 0 } : {}),
          metadata: { playerName: leg.asset.name, position: leg.asset.position, team: player?.team ?? null, headshotUrl: player?.imageUrl ?? null, amount: leg.asset.amount },
        }
      }),
    ]
    return { assets, dealPartners }
  }

  async function handleSubmit(proposerDrops?: string[]) {
    if (isConnectedPlan || !myRoster || !partnerRoster || !assetsReady) return
    setSubmitting(true)
    setError(null)
    try {
      const { assets, dealPartners } = proposalAssets(myRoster, partnerRoster)
      const selectedPackage = suggestions.flatMap((suggestion) => suggestion.packages).find((proposal) => proposal.id === selectedSuggestionId)
      const selectedMultiPackage = multiTeamSuggestions.find((proposal) => proposal.id === selectedSuggestionId)

      const endpoint = `/api/leagues/${encodeURIComponent(leagueId)}/trades${counterTradeId ? `/${encodeURIComponent(counterTradeId)}/counter` : ''}`
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proposerRosterId: myRoster.rosterId,
          receiverRosterId: partnerRoster.rosterId,
          assets,
          decisionEvidenceToken: selectedPackage?.decisionEvidenceToken ?? selectedMultiPackage?.decisionEvidenceToken ?? null,
          expiresInHours,
          ...(proposerDrops?.length ? { proposerDrops } : {}),
          metadata: {
            sendDirectMessage,
            multiTeam: dealPartners.length > 1,
            participantRosterIds: [myRoster.rosterId, ...dealPartners.map((r) => r.rosterId)],
            acceptedRosterIds: [],
            proposalSource: 'league_partner_suggestions',
            gradeScope: 'league-specific-context-pending',
            suggestionId: selectedSuggestionId,
            suggestionModelVersion: 'league-proposal-v3',
            predictedAcceptance: selectedPackage?.acceptanceLikelihood ?? null,
            projectedOutcomeDelta: selectedPackage?.simulation?.deltaPct ?? selectedMultiPackage?.simulation?.deltaPct ?? null,
          },
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        writeAuthority?: { copy?: { title?: string; detail?: string } }
      }
      // Over the roster limit: choose who to drop, then send it again (lib/league-trade-engine/tradeDrops.ts).
      const needed = res.status === 409 ? readTradeDropsNeeded(data) : null
      if (needed) {
        setDropsNeeded(needed)
        return
      }
      setDropsNeeded(null)
      if (!res.ok) {
        setError(data.error ?? 'Failed to submit trade.')
        return
      }
      // Server envelope is authoritative; the local builder is the fallback. On a SHADOW league
      // this says "Shadow trade created — send this offer in ESPN to make it real", never
      // "Trade offer sent", which would imply the partner was notified on their platform.
      const created = data.writeAuthority?.copy ?? tradeCopy
      toast.success(counterTradeId ? 'Counteroffer sent' : (created.title ?? tradeCopy.title), { description: counterTradeId ? 'The original offer is now marked as countered.' : (created.detail || undefined) })
      onSubmitted()
      onClose()
    } catch {
      setError('Failed to submit trade.')
    } finally {
      setSubmitting(false)
    }
  }

  const participants = [myRoster, ...(multiTeam ? chosenPartners : partnerRoster ? [partnerRoster] : [])].filter(
    (r): r is TradeableRoster => Boolean(r),
  )
  const nameOf = (id: string) => (id === myRoster?.rosterId ? 'You' : rosters?.find((r) => r.rosterId === id)?.ownerName ?? 'Manager')
  const dealLine = `${participants.length}-way trade: ${participants.map((r) => nameOf(r.rosterId)).join(', ')}`

  /** Every asset moving, one leg each, with the way to take it back out. Feeds the summary and the review. */
  const legs: TradeLeg[] = []
  if (myRoster && partnerRoster) {
    /** One bundle's legs; `which`/`partnerId` say which bundle a × takes the asset back out of. */
    const add = (from: TradeableRoster, to: TradeableRoster, which: 'give' | 'get', partnerId: string) => {
      const bundle = which === 'give' ? giveBundle(partnerId) : getBundle(partnerId)
      const drop = (key: 'players' | 'picks', id: string) => () => {
        markCustomChange()
        patchBundle(which, partnerId, (b) => { const next = new Set(b[key]); next.delete(id); return { ...b, [key]: next } })
      }
      for (const id of bundle.players) {
        const p = from.players.find((x) => x.id === id)
        legs.push({ key: `p:${from.rosterId}:${to.rosterId}:${id}`, from: from.rosterId, to: to.rosterId, kind: 'player', label: p?.name ?? id, position: p?.position ?? null, team: p?.team ?? null, headshotUrl: p?.imageUrl ?? null, teamLogoUrl: p?.teamLogoUrl, seasonStatsSummary: p?.seasonStatsSummary, pirate: p?.pirate, remove: drop('players', id) })
      }
      for (const id of bundle.picks) {
        legs.push({ key: `k:${from.rosterId}:${to.rosterId}:${id}`, from: from.rosterId, to: to.rosterId, kind: 'pick', label: from.picks.find((x) => x.pickId === id)?.label ?? id, position: null, team: null, headshotUrl: null, remove: drop('picks', id) })
      }
      const amount = Math.floor(Number(bundle.faab))
      if (amount > 0) {
        legs.push({ key: `f:${from.rosterId}:${to.rosterId}`, from: from.rosterId, to: to.rosterId, kind: 'faab', label: `$${amount} FAAB`, position: null, team: null, headshotUrl: null, remove: () => { markCustomChange(); patchBundle(which, partnerId, (b) => ({ ...b, faab: '' })) } })
      }
    }
    for (const partner of multiTeam ? chosenPartners : [partnerRoster]) {
      add(myRoster, partner, 'give', partner.rosterId)
      add(partner, myRoster, 'get', partner.rosterId)
    }
    for (const leg of directPartnerLegs) {
      const source = rosters?.find((r) => r.rosterId === leg.fromRosterId)
      const p = leg.asset.kind === 'player' ? source?.players.find((x) => x.id === leg.asset.id) : null
      legs.push({ key: `d:${leg.fromRosterId}:${leg.toRosterId}:${leg.asset.id}`, from: leg.fromRosterId, to: leg.toRosterId, kind: leg.asset.kind === 'player' ? 'player' : leg.asset.kind === 'faab' ? 'faab' : 'pick', label: leg.asset.name, position: leg.asset.position ?? null, team: p?.team ?? null, headshotUrl: p?.imageUrl ?? null, teamLogoUrl: p?.teamLogoUrl, seasonStatsSummary: p?.seasonStatsSummary, pirate: p?.pirate, remove: null })
    }
  }

  /** The deal in one sentence, and the letters in the shape every trade screen draws. */
  const sentenceTeams = participants.map((r) => ({ id: r.rosterId, name: nameOf(r.rosterId), isViewer: r.rosterId === myRoster?.rosterId }))
  const dealSentence = (size: 'lead' | 'row') => (
    <TradeSentence
      size={size}
      teams={sentenceTeams}
      proposerId={myRoster?.rosterId}
      moves={legs.map((l) => ({
        from: l.from,
        to: l.to,
        asset: l.kind === 'pick' ? sentencePick({ label: l.label }) : sentenceAssetFromCard({ label: l.label }, l.from, () => null),
      }))}
    />
  )
  const dealGrades: DealGrades | null = multiTeam
    ? composedMulti?.teams.length
      ? { teams: composedMulti.teams, fairness: composedMulti.fairness, why: standingReasons(composedMulti.teams.find((t) => t.rosterId === myRoster?.rosterId)?.grade) }
      : composedMulti && myRoster ? { teams: [{ rosterId: myRoster.rosterId, grade: { graded: false, reason: composedMulti.reason ?? 'This trade could not be graded just now.' } }] } : null
    : composedGrade && myRoster && partnerRoster
      ? { teams: pairGrades(composedGrade, myRoster.rosterId, partnerRoster.rosterId), why: standingReasons(composedGrade) }
      : null

  const partnersReady = Boolean(partnerRoster) && partnerIds.length === seats && chosenPartners.length === seats
  const piratePlayerLegs = legs.filter(leg => leg.kind === 'player')
  const piratePlayerCount = piratePlayerLegs.filter(leg => leg.from === myRoster?.rosterId).length
  const pirateDealBlocked = Boolean(pirateTrade && (pirateTrade.disabled || legs.some(leg => leg.kind === 'pick' || leg.pirate?.tradeHold) ||
    (pirateTrade.protectedOnly && piratePlayerLegs.length > 0 && (multiTeam || piratePlayerCount * 2 !== piratePlayerLegs.length))))
  const assetsReady = Boolean(myRoster && partnerRoster && everyPartnerIn && !pirateDealBlocked)
  const title = counterTradeId
    ? 'Counter offer'
    : step === 'partner'
      ? (isConnectedPlan ? 'Build a trade' : shadowNotice ? 'Build a shadow trade' : 'Propose a trade')
      : step === 'assets'
        ? pirateTrade ? 'Build a trade' : 'Add trade assets'
        : 'Review trade offer'
  const stepNumber = step === 'partner' ? 1 : step === 'assets' ? 2 : 3

  function teamBadge(roster: TradeableRoster | null | undefined) {
    if (!roster) return null
    const name = nameOf(roster.rosterId)
    return roster.avatarUrl ? (
      // Provider avatar hosts are dynamic and are intentionally not constrained to Next Image domains.
      // eslint-disable-next-line @next/next/no-img-element
      <img className="af-tp-team-avatar" src={roster.avatarUrl} alt="" />
    ) : (
      <span className="af-tp-team-avatar" aria-hidden>{(roster.ownerName ?? name).slice(0, 1).toUpperCase()}</span>
    )
  }

  /** One roster's column. `seat` is the partner's place in the deal (0 = the first partner); absent for yours. */
  function rosterColumn(roster: TradeableRoster, seat?: number) {
    const mine = seat == null
    const side = mine ? 'mine' : PARTNER_SIDES[seat] ?? 'first'
    const get = mine ? null : getBundle(roster.rosterId)
    /** Which partner one of your assets is going to, by name. */
    const destination = (id: string, kind: 'player' | 'pick'): string | null => {
      const key = kind === 'player' ? 'players' : 'picks'
      const to = partnerIds.find((pid) => giveTo[pid]?.[key].has(id))
      return to ? nameOf(to) : null
    }
    const sentPicks = new Set(partnerIds.flatMap((pid) => [...(giveTo[pid]?.picks ?? [])]))
    const query = normalizeRosterQuery(rosterSearch.trim())
    const players = pirateTrade ? roster.players.filter(player =>
      (!query || normalizeRosterQuery([player.name, player.position, player.team].filter(Boolean).join(' ')).includes(query)) &&
      (!rosterPosition || player.position === rosterPosition) && (!eligibleOnly || !player.pirate?.tradeHold) &&
      (!blockOnly || player.pirate?.onTradeBlock)) : roster.players
    return (
      <section key={roster.rosterId} className="af-tp-col" data-side={side} aria-label={mine ? 'Your roster' : `${nameOf(roster.rosterId)} roster`}>
        <header className="af-tp-col-head">
          {teamBadge(roster)}
          <strong>{pirateTrade ? roster.ownerName ?? nameOf(roster.rosterId) : nameOf(roster.rosterId)}</strong>
          <small>{roster.wins}-{roster.losses}{roster.ties ? `-${roster.ties}` : ''}</small>
        </header>
        {roster.players.length === 0 && roster.picks.length === 0 ? (
          <p className="af-tp-empty">
            {predraftTrade && !pirateTrade ? 'No draft picks to trade. Before the draft only this year’s picks can be traded, and the commissioner can turn pick trading on in League settings.' : 'No tradeable players yet.'}
          </p>
        ) : null}
        {(() => {
          /*
           * A whole draft spot (owner, 2026-11-28: "trade single draft picks, multiple draft picks or whole draft
           * spots"): every pick this team holds, in one tap. The engine trades picks one by one, so a spot is all of
           * them; tapping again clears them. Yours go to the first partner; a tap on a pick sends it on.
           */
          const tradable = roster.picks.filter((p) => p.proposable !== false).map((p) => p.pickId)
          if (tradable.length < 2) return null
          const all = tradable.every((id) => (mine ? sentPicks.has(id) : Boolean(get?.picks.has(id))))
          return (
            <button
              type="button"
              className="af-tp-whole-spot"
              aria-pressed={all}
              onClick={() => {
                markCustomChange()
                const strip = (b: TradeBundle) => ({ ...b, picks: new Set([...b.picks].filter((id) => !tradable.includes(id))) })
                if (mine) {
                  if (all) for (const pid of partnerIds) patchBundle('give', pid, strip)
                  else if (partnerIds[0]) patchBundle('give', partnerIds[0], (b) => ({ ...b, picks: new Set([...b.picks, ...tradable.filter((id) => !sentPicks.has(id))]) }))
                } else {
                  patchBundle('get', roster.rosterId, (b) => (all ? strip(b) : { ...b, picks: new Set([...b.picks, ...tradable]) }))
                }
              }}
              data-testid={`propose-trade-whole-spot-${side}`}
            >
              {all ? 'Clear the whole draft spot' : `Whole draft spot (all ${tradable.length} picks)`}
            </button>
          )
        })()}
        <div className="af-tp-tiles">
          {pirateTrade && players.length === 0 && roster.players.length > 0 ? <p className="af-tp-empty">No players match these filters.</p> : null}
          <GroupedRosterRows players={players} render={(p) => {
            const dest = mine ? destination(p.id, 'player') : null
            const on = mine ? Boolean(dest) : Boolean(get?.players.has(p.id))
            const hold = pirateTrade?.disabled ? 'Trading is disabled' : p.pirate?.tradeHold
            const slot = pirateRosterSlot(p.pirate?.slotType)
            return (
              <button
                key={p.id}
                type="button"
                className="af-tp-tile"
                data-pos={(p.position ?? '').toLowerCase() || undefined}
                aria-pressed={on}
                disabled={Boolean(hold) && !on}
                title={hold ?? undefined}
                aria-label={`${p.name}${p.position ? `, ${p.position}` : ''}${p.team ? `, ${p.team}` : ''}${multiTeam && dest ? `, to ${dest}` : ''}`}
                onClick={() => (mine ? cycleMine('player', p.id) : toggleIn('get', roster.rosterId, 'player', p.id))}
              >
                <PlayerAvatar name={p.name} headshotUrl={p.imageUrl} teamLogoUrl={p.teamLogoUrl} team={p.team} sport={sport} />
                <span className="af-tp-tile-text">
                  <span className="af-tp-tile-meta">{p.position ?? '—'}{p.team ? ` · ${p.team}` : ''}</span>
                  <span className="af-tp-tile-name">{pirateTrade ? p.name : tileName(p.name)}</span>
                  {pirateTrade && (slot || hold || p.pirate?.onTradeBlock) ? <span className="af-tp-tile-meta">{[p.pirate?.onTradeBlock ? 'On the Block' : slot, hold].filter(Boolean).join(' · ')}</span> : null}
                  {p.seasonStatsSummary?.length ? <span className="af-tp-tile-meta" data-detail="stats">{p.seasonStatsSummary.join(' · ')}</span> : null}
                  {multiTeam && dest ? <span className="af-tp-tile-to">To {dest}</span> : null}
                </span>
                <span className="af-tp-tile-check" aria-hidden />
              </button>
            )
          }} picks={!pirateTrade ? roster.picks : []} renderPick={(p) => {
            const dest = mine ? destination(p.pickId, 'pick') : null
            const on = mine ? Boolean(dest) : Boolean(get?.picks.has(p.pickId))
            const locked = p.proposable === false
            return (
              <button
                key={p.pickId}
                type="button"
                className="af-tp-tile"
                data-kind="pick"
                aria-pressed={on}
                disabled={locked && !on}
                title={locked ? 'This pick can only be traded on its own platform.' : undefined}
                aria-label={`${p.label}${multiTeam && dest ? `, to ${dest}` : ''}`}
                onClick={() => (mine ? cycleMine('pick', p.pickId) : toggleIn('get', roster.rosterId, 'pick', p.pickId))}
              >
                <span className="af-tp-pick-icon" aria-hidden>PICK</span>
                <span className="af-tp-tile-text">
                  {/* "Own pick", not "Draft pick": the PICK badge says it, and "Draft pi…" was cut off on a phone (2026-12-02). */}
                  <span className="af-tp-tile-meta">{p.fromTeam ? `From ${p.fromTeam}` : 'Own pick'}</span>
                  <span className="af-tp-tile-name">{p.label}</span>
                  {multiTeam && dest ? <span className="af-tp-tile-to">To {dest}</span> : null}
                </span>
                <span className="af-tp-tile-check" aria-hidden />
              </button>
            )
          }} />
        </div>
        {roster.faabRemaining != null && (!mine || !multiTeam || partnerIds.length <= 1) ? (
          <label className="af-tp-faab">
            <span>{mine ? 'FAAB you send' : 'FAAB you get'}</span>
            <input
              type="number"
              inputMode="numeric"
              min="0"
              max={roster.faabRemaining}
              value={mine ? giveBundle(partnerRosterId).faab : get?.faab ?? ''}
              placeholder="0"
              aria-label={`FAAB — ${nameOf(roster.rosterId)}`}
              onChange={(e) => {
                markCustomChange()
                const target = mine ? partnerRosterId : roster.rosterId
                if (target) patchBundle(mine ? 'give' : 'get', target, (b) => ({ ...b, faab: e.target.value }))
              }}
            />
            <small>of ${roster.faabRemaining}</small>
          </label>
        ) : null}
        {mine && multiTeam && partnerIds.length > 1 && myRoster?.faabRemaining != null && !faabToOpen && !chosenPartners.some((x) => Number(giveBundle(x.rosterId).faab) > 0) ? (
          <button type="button" className="af-tp-link" onClick={() => setFaabToOpen(true)} data-testid="propose-trade-send-faab">
            Send FAAB
          </button>
        ) : null}
        {mine && multiTeam && partnerIds.length > 1 && myRoster?.faabRemaining != null && (faabToOpen || chosenPartners.some((x) => Number(giveBundle(x.rosterId).faab) > 0))
          ? chosenPartners.map((partner) => {
              const othersSent = chosenPartners.filter((x) => x.rosterId !== partner.rosterId).reduce((sum, x) => sum + Number(giveBundle(x.rosterId).faab || 0), 0)
              return (
                <label key={partner.rosterId} className="af-tp-faab">
                  <span>FAAB to {nameOf(partner.rosterId)}</span>
                  <input type="number" inputMode="numeric" min="0" max={Math.max(0, (myRoster?.faabRemaining ?? 0) - othersSent)} value={giveBundle(partner.rosterId).faab} placeholder="0" aria-label={`FAAB to ${nameOf(partner.rosterId)}`} onChange={(e) => { markCustomChange(); patchBundle('give', partner.rosterId, (b) => ({ ...b, faab: e.target.value })) }} />
                </label>
              )
            })
          : null}
      </section>
    )
  }

  function summary(editable: boolean) {
    return (
      <div className="af-tp-summary" data-testid="propose-trade-summary">
        {(pirateTrade && !multiTeam ? participants.slice(0, 1) : participants).map((r) => {
          const receives = legs.filter((l) => l.to === r.rosterId)
          const sends = legs.filter((l) => l.from === r.rosterId)
          const item = (l: TradeLeg, dir: 'from' | 'to') => (
            <li key={l.key} className="af-tp-sum-item">
              {l.kind === 'player' ? (
                <PlayerAvatar name={l.label} headshotUrl={l.headshotUrl} teamLogoUrl={l.teamLogoUrl} team={l.team} sport={sport} />
              ) : (
                <span className="af-tp-pick-icon" aria-hidden>{l.kind === 'faab' ? '$' : 'PICK'}</span>
              )}
              <span className="af-tp-sum-text">
                <b>{l.label}</b>
                <small>
                  {l.position && l.kind === 'player' ? `${l.position}${l.team ? ` · ${l.team}` : ''} · ` : ''}
                  {dir === 'from' ? `From ${nameOf(l.from)}` : `To ${nameOf(l.to)}`}
                </small>
                {l.seasonStatsSummary?.length ? <small>{l.seasonStatsSummary.join(' · ')}</small> : null}
                {pirateTrade?.keeper && l.kind === 'player' ? <small className="af-tp-keeper-cost">{pirateKeeperCostLabel(l.pirate?.keeperCost)}</small> : null}
              </span>
              {editable && l.remove ? (
                <button type="button" className="af-tp-x" aria-label={`Remove ${l.label}`} onClick={l.remove}>×</button>
              ) : null}
            </li>
          )
          return (
            // In a two-team trade the partner's block is the viewer's mirrored; a phone hides it (polish pass, 2026-12-02).
            <section key={r.rosterId} className="af-tp-sum-team" data-testid="propose-trade-review-team" data-mirror={participants.length === 2 && r.rosterId !== (viewerTeamRosterId ?? viewerRosterId) ? true : undefined}>
              <header>{teamBadge(r)}<strong>{nameOf(r.rosterId)}</strong></header>
              <div className="af-tp-sum-cols">
                <div>
                  {/* "Gets" / "Gives": "You Receives" read wrong (2026-12-02). */}
                  <p className="af-tp-sum-label" data-dir="in">{pirateTrade && !multiTeam ? 'You receive' : 'Gets'}</p>
                  {receives.length ? <ul>{receives.map((l) => item(l, 'from'))}</ul> : <p className="af-tp-empty">Nothing yet</p>}
                </div>
                <div>
                  <p className="af-tp-sum-label" data-dir="out">{pirateTrade && !multiTeam ? 'You send' : 'Gives'}</p>
                  {sends.length ? <ul>{sends.map((l) => item(l, 'to'))}</ul> : <p className="af-tp-empty">Nothing yet</p>}
                </div>
              </div>
            </section>
          )
        })}
      </div>
    )
  }

  const footNote =
    step === 'partner'
      ? partnerRoster
        ? partnerIds.length < seats
          ? `Pick the ${seatWord(partnerIds.length + 2)} team`
          : dealLine
        : 'Choose who you are trading with'
      : step === 'assets'
        ? !firstHasAssets
          ? pirateTrade ? 'Select players to build your offer' : 'Tap players or picks to add them'
          : (() => {
              const waiting = multiTeam ? chosenPartners.slice(1).find((r) => !partnerHasAssets(r.rosterId)) : undefined
              return waiting
                ? `${nameOf(waiting.rosterId)} isn’t in the deal yet`
                : `You send ${legs.filter((l) => l.from === myRoster?.rosterId).length} · You get ${legs.filter((l) => l.to === myRoster?.rosterId).length}`
            })()
        : dealLine

  const footer = (
    <div className="af-tp-foot">
      <span className="af-tp-foot-note" data-testid="propose-trade-foot-note">{loading ? '' : footNote}</span>
      <div className="af-tp-foot-btns">
        {step === 'partner' || (step === 'assets' && counterTradeId) ? (
          <button type="button" className="af-tp-btn" onClick={onClose}>Cancel</button>
        ) : (
          <button type="button" className="af-tp-btn" onClick={() => setStep(step === 'review' ? 'assets' : 'partner')}>Back</button>
        )}
        {step === 'review' && isConnectedPlan ? (
          connectedHandoff ? <a className="af-tp-btn" data-variant="primary" href={connectedHandoff.href} target="_blank" rel="noopener noreferrer">{connectedHandoff.label} ↗</a>
            : <button type="button" className="af-tp-btn" data-variant="primary" onClick={onClose}>Done</button>
        ) : step === 'review' ? (
          <button
            type="button"
            className="af-tp-btn"
            data-variant="primary"
            onClick={() => void handleSubmit()}
            disabled={!canSubmit || !assetsReady}
            data-testid="propose-trade-submit"
          >
            {submitting ? 'Sending…' : counterTradeId ? 'Send counteroffer' : submitLabel}
          </button>
        ) : (
          <button
            type="button"
            className="af-tp-btn"
            data-variant="primary"
            disabled={step === 'partner' ? !partnersReady : !assetsReady || counterLoading}
            onClick={() => setStep(step === 'partner' ? 'assets' : 'review')}
            data-testid="propose-trade-next"
          >
            {pirateTrade && step === 'assets' ? 'Review trade' : 'Next'}
          </button>
        )}
      </div>
    </div>
  )

  return (
    <AppModal
      open={open}
      onClose={onClose}
      title={title}
      description={`Step ${stepNumber} of 3${step === 'assets' ? pirateTrade ? ' · choose players from either roster' : ' · tap a player or pick to add it' : ''}`}
      size="xl"
      className="af-core af-league-transactions af-transaction-dialog"
      footer={footer}
    >
      <div className="af-tp" data-step={step} data-testid={`propose-trade-step-${step}`}>
        {/*
          Shown before any selection is made. A manager building a trade for an imported league
          needs to know up front that the offer stops at AllFantasy — discovering it in the
          success toast is too late to be honest about it.
        */}
        {isConnectedPlan && step !== 'assets' ? <p className="af-tp-notice">Compare both rosters here. Send your offer on {sourceLabel ?? 'your league platform'}.</p> : null}
        {shadowNotice && !isConnectedPlan && step === 'partner' ? (
          <p data-testid="shadow-league-trade-notice" className="af-tp-notice">
            This proposal stays inside AllFantasy — {sourceLabel ?? 'your host platform'} is not notified.
            Use it as a plan, then send the offer in {sourceLabel ?? 'your host platform'}.
          </p>
        ) : null}
        {error ? <p className="af-tp-error" role="alert">{error}</p> : null}
        {pirateTrade?.disabled ? <p className="af-tp-notice">Trading is disabled in this Pirate league.</p> : null}
        {dropsNeeded ? (
          <TradeDropsPicker
            needed={dropsNeeded}
            busy={submitting}
            confirmLabel={counterTradeId ? 'Send counter' : 'Send offer'}
            onConfirm={(ids) => void handleSubmit(ids)}
            onCancel={() => setDropsNeeded(null)}
          />
        ) : null}
        {loading || rosters === null ? (
          <p className="af-tp-empty" role="status">Loading rosters…</p>
        ) : step === 'partner' ? (
          <>
            {!counterTradeId && chimmyTradeOff ? (
              <p className="af-tp-empty" role="note" data-testid="chimmy-trade-help-off">
                Chimmy&apos;s trade ideas: {CHIMMY_HELPER_OFF_MESSAGE}
              </p>
            ) : null}
            {!counterTradeId && visibleSuggestions.length > 0 ? (
              <section aria-label="Chimmy's suggested partners">
                <div className="af-tp-section-head">
                  <h3>Chimmy&apos;s suggested partners</h3>
                  {tradeContext ? (
                    <label className="af-tp-goal">
                      Your goal
                      <select
                        aria-label="My trade strategy"
                        value={tradeContext.strategyConfirmed ? (tradeContext.managerStrategy ?? 'balanced') : ''}
                        disabled={savingStrategy}
                        onChange={(event) => void updateManagerStrategy(event.target.value as 'win-now' | 'balanced' | 'rebuild')}
                      >
                        <option value="" disabled>Choose</option>
                        <option value="win-now">Win now</option>
                        <option value="balanced">Balanced</option>
                        <option value="rebuild">Rebuild</option>
                      </select>
                    </label>
                  ) : null}
                </div>
                <div className="af-tp-suggest">
                  {visibleSuggestions.slice(0, 3).map((suggestion) => {
                    const roster = rosters?.find((r) => r.rosterId === suggestion.rosterId)
                    const best = suggestion.packages[0]
                    return (
                      <button key={suggestion.rosterId} type="button" className="af-tp-card" onClick={() => (best ? applySuggestion(suggestion.rosterId, best) : choosePartner(suggestion.rosterId))} data-testid={`suggested-trade-partner-${suggestion.rosterId}`}>
                        <span className="af-tp-card-head">
                          {teamBadge(roster)}
                          <b>{roster?.ownerName ?? 'Manager'}</b>
                          <span className="af-tp-fit">{suggestion.fitScore}% fit</span>
                        </span>
                        {best ? <span className="af-tp-card-line">Send {best.send.map((a) => a.name).join(' + ')} for {best.receive.map((a) => a.name).join(' + ')}</span> : null}
                        {best ? <ComposerGradeLine grade={best.grade} partnerName={roster?.ownerName} testId="composer-partner-grade" /> : null}
                      </button>
                    )
                  })}
                </div>
              </section>
            ) : null}
            {!counterTradeId && visibleMultiTeamSuggestions.length > 0 ? (
              <section aria-label="Multi-team ideas">
                <div className="af-tp-section-head"><h3>Multi-team ideas</h3></div>
                <div className="af-tp-suggest">
                  {visibleMultiTeamSuggestions.map((suggestion) => (
                    <button key={suggestion.id} type="button" className="af-tp-card" data-tone="violet" onClick={() => applyMultiTeamSuggestion(suggestion)}>
                      <b>{suggestion.rosterIds.slice(1).map((id) => nameOf(id)).join(' + ')}</b>
                      <span className="af-tp-card-line">{suggestion.reason}</span>
                      {suggestion.simulation?.available ? <span className="af-tp-card-line" data-tone={(suggestion.simulation.deltaPct ?? 0) >= 0 ? 'good' : 'bad'}>{suggestion.simulation.metric === 'survival' ? 'Survival' : 'Playoff'} odds {(suggestion.simulation.deltaPct ?? 0) >= 0 ? '+' : ''}{suggestion.simulation.deltaPct?.toFixed(1)}%</span> : null}
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
            <section aria-label="Managers">
              <div className="af-tp-section-head">
                <h3>{seats === 1 ? 'Pick a manager' : `Pick ${({ 2: 'two', 3: 'three', 4: 'four' } as Record<number, string>)[seats] ?? seats} managers`}</h3>
                {/*
                  One action, "Add a team" (2026-12-03: up to five teams, the server's cap). It opens one more seat and
                  the next manager tapped fills it; hidden at five teams. While a seat is open it reads "Cancel".
                */}
                {partnerIds.length < seats && seats > 1 ? (
                  <button type="button" className="af-tp-link" onClick={cancelAddTeam} data-testid="propose-trade-cancel-team">Cancel</button>
                ) : canAddTeam ? (
                  <button type="button" className="af-tp-link" onClick={addTeam} data-testid="propose-trade-add-team">Add a team</button>
                ) : null}
              </div>
              {partnerRosters.length === 0 ? (
                <p className="af-tp-empty">
                  {openSeats.length ? 'No other manager has joined yet. Open seats cannot trade; invite managers to fill them.' : 'No other manager can receive an offer yet.'}
                </p>
              ) : null}
              <div className="af-tp-managers">
                {partnerRosters.map((r) => {
                  const seat = partnerIds.indexOf(r.rosterId) + 1
                  return (
                    <button
                      key={r.rosterId}
                      type="button"
                      className="af-tp-manager"
                      aria-pressed={seat > 0}
                      onClick={() => choosePartner(r.rosterId)}
                      data-testid={`propose-trade-partner-${r.rosterId}`}
                    >
                      {teamBadge(r)}
                      <span className="af-tp-manager-text">
                        <b>{r.ownerName ?? 'Manager'}</b>
                        <small>{predraftTrade ? `${r.picks.length} draft pick${r.picks.length === 1 ? '' : 's'}` : `${r.wins}-${r.losses}${r.ties ? `-${r.ties}` : ''} · ${r.players.length} players`}</small>
                      </span>
                      <span className="af-tp-tile-check" aria-hidden />
                    </button>
                  )
                })}
                {openSeats.map((r) => (
                  <button key={r.rosterId} type="button" className="af-tp-manager" disabled aria-disabled title="No manager yet: an open seat cannot accept a trade" data-testid={`propose-trade-open-seat-${r.rosterId}`}>
                    {teamBadge(r)}
                    <span className="af-tp-manager-text">
                      <b>{nameOf(r.rosterId)}</b>
                      <small>Open seat · no manager yet</small>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </>
        ) : step === 'assets' ? (
          <>
            {counterLoading ? <p className="af-tp-empty" role="status">Loading the offer…</p> : null}
            {!counterTradeId && activeSuggestion?.packages.length ? (
              <details className="af-tp-ideas">
                <summary>Chimmy&apos;s package ideas for {partnerRoster ? nameOf(partnerRoster.rosterId) : 'this manager'} · {activeSuggestion.packages.length}</summary>
                <div className="af-tp-suggest">
                  {activeSuggestion.packages.map((proposal, index) => (
                    <button key={`${activeSuggestion.rosterId}-${index}`} type="button" className="af-tp-card" onClick={() => applySuggestion(activeSuggestion.rosterId, proposal)}>
                      <span className="af-tp-card-line"><b>Send</b> {proposal.send.map((asset) => asset.name).join(' + ')}</span>
                      <span className="af-tp-card-line"><b>Get</b> {proposal.receive.map((asset) => asset.name).join(' + ')}</span>
                      {/*
                        🛑 THE GRADE, NOT "N% VALUE MATCH" (2026-09-28). `fairness` is the suggester's own
                        value gap; when the package is graded it is not shown, and the reason's clause that
                        quotes it is cut — it could read against the letter beside it.
                      */}
                      <ComposerGradeLine grade={proposal.grade} partnerName={partnerRoster?.ownerName} testId="composer-package-grade" />
                      <span className="af-tp-card-line">
                        {proposal.grade ? reasonWithoutValueGap(proposal.reason) : `${proposal.fairness}% value match · ${proposal.reason}`}
                      </span>
                      {proposal.simulation?.available ? <span className="af-tp-card-line" data-tone={(proposal.simulation.deltaPct ?? 0) >= 0 ? 'good' : 'bad'}>{proposal.simulation.metric === 'survival' ? 'Survival' : 'Playoff'} odds {proposal.simulation.beforePct?.toFixed(1)}% → {proposal.simulation.afterPct?.toFixed(1)}%</span> : null}
                    </button>
                  ))}
                </div>
              </details>
            ) : null}
            {myRoster && partnerRoster ? (
              <div className="af-tp-assets" data-pirate={Boolean(pirateTrade) || undefined}>
                {pirateTrade ? <div className="af-tp-pirate-tools">
                  {pirateTrade.protectedOnly ? <p className="af-tp-notice">During play, trade equal numbers of protected players between two teams.</p> : null}
                  <div className="af-tp-pirate-filters">
                    <input type="search" aria-label="Search both rosters" placeholder="Search both rosters" value={rosterSearch} onChange={e => setRosterSearch(e.target.value)} />
                    <select aria-label="Filter by position" value={rosterPosition} onChange={e => setRosterPosition(e.target.value)}>
                      <option value="">All positions</option>
                      {[...new Set(participants.flatMap(r => r.players.flatMap(p => p.position ? [p.position] : [])))].sort().map(position => <option key={position}>{position}</option>)}
                    </select>
                    <label><input type="checkbox" checked={eligibleOnly} onChange={e => setEligibleOnly(e.target.checked)} /> Eligible only</label>
                    <label><input type="checkbox" checked={blockOnly} onChange={e => setBlockOnly(e.target.checked)} /> On the Block</label>
                  </div>
                  {!multiTeam ? <div className="af-tp-pirate-roster-tabs" aria-label="Roster to show">
                    <button type="button" aria-pressed={mobileRoster === 'both'} onClick={() => setMobileRoster('both')}>Both</button>
                    <button type="button" aria-label={`Your roster · ${myRoster.players.length}`} aria-pressed={mobileRoster === 'mine'} onClick={() => setMobileRoster('mine')}>Yours · {myRoster.players.length}</button>
                    <button type="button" aria-label={`Their roster · ${partnerRoster.players.length}`} aria-pressed={mobileRoster === 'first'} onClick={() => setMobileRoster('first')}>Theirs · {partnerRoster.players.length}</button>
                  </div> : null}
                </div> : null}
                <div className="af-tp-board" data-teams={participants.length} data-roster-tab={pirateTrade && !multiTeam ? mobileRoster : undefined}>
                  {rosterColumn(myRoster)}
                  {(multiTeam ? chosenPartners : [partnerRoster]).map((r, i) => rosterColumn(r, i))}
                </div>
                <aside className="af-tp-aside" data-no-assets={pirateTrade && legs.length === 0 || undefined} aria-label="Trade summary">
                  <h3>Trade summary</h3>
                  {pirateDealBlocked && !pirateTrade?.disabled ? <p className="af-tp-hint" role="status">Remove locked assets and balance the number of protected players before continuing.</p> : null}
                  {multiTeam ? <p className="af-tp-hint">Tap your player again to send him to the next team.</p> : null}
                  {legs.length > 0 ? dealSentence('row') : null}
                  {summary(true)}
                </aside>
              </div>
            ) : partnerRosterId ? (
              <p className="af-tp-empty">This manager has no tradeable roster yet.</p>
            ) : (
              <p className="af-tp-empty">Pick a manager first.</p>
            )}
          </>
        ) : (
          <div className="af-tp-review" data-testid="propose-trade-review">
            {dealSentence('lead')}
            {!isConnectedPlan && !multiTeam && myRoster && partnerRoster && assetsReady && (
              <TradeOfferReviewPanel leagueId={leagueId} proposerRosterId={myRoster.rosterId}
                receiverRosterId={partnerRoster.rosterId} partnerName={partnerRoster.ownerName}
                onApply={canSubmit && partnerRoster.canReceiveProposal && !dropsNeeded && !directPartnerLegs.length ? applyCounter : undefined}
                assets={proposalAssets(myRoster, partnerRoster).assets} parentTradeId={counterTradeId} />
            )}
            {!isConnectedPlan ? <label className="af-tp-row">
              <span>Trade expires in</span>
              <select value={expiresInHours} onChange={(e) => setExpiresInHours(Number(e.target.value))} data-testid="propose-trade-expiry">
                {TRADE_EXPIRY_OPTIONS.map((o) => <option key={o.hours} value={o.hours}>{o.label}</option>)}
              </select>
            </label> : null}
            {summary(false)}
            {/* THE grade for the deal as composed, before it is sent (2026-09-28). */}
            <div className="af-tp-grade" data-testid="composer-deal-grade-box">
              <p className="af-tp-sum-label">How this trade grades</p>
              <DealGrade teams={sentenceTeams} grades={dealGrades} loading={composedGradeLoading} testId="composer-deal-grade" />
              {mayShowFantasyCalc(sport) ? <FantasyCalcCredit /> : null}
            </div>
            {!isConnectedPlan ? <label className="af-tp-row">
              <span>Send direct message</span>
              <input
                type="checkbox"
                role="switch"
                className="af-tp-toggle"
                checked={sendDirectMessage}
                onChange={(e) => setSendDirectMessage(e.target.checked)}
                data-testid="propose-trade-send-dm"
              />
            </label> : null}
            {multiTeam && !isConnectedPlan ? <p className="af-tp-hint">Every manager must accept before the league reviews it. Direct messages go to two-team offers only.</p> : null}
          </div>
        )}
      </div>
    </AppModal>
  )
}

/** One asset moving between two teams, as the summary draws it. `remove` is null for a leg the viewer is not party to. */
type TradeLeg = {
  key: string
  from: string
  to: string
  kind: 'player' | 'pick' | 'faab'
  label: string
  position: string | null
  team: string | null
  headshotUrl: string | null
  teamLogoUrl?: string | null
  seasonStatsSummary?: string[]
  pirate?: PirateTradePlayer
  remove: (() => void) | null
}
