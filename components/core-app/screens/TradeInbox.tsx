'use client'
import { readerLocale } from '@/lib/i18n/appLocale'
import type { TradeRecord } from '@/lib/core-app/trades'
import { assetValues, gradeReasons, importedTradeTimelineRows, mergeImportedTradeTimelineRows, type TimelineAsset } from '@/lib/core-app/importedTradeTimeline'

import { fetchTradesPanel } from '@/components/core-app/screens/tradesPanelFetch'
import { useVisibleRefresh } from '@/hooks/useVisibleRefresh'

import { useCallback, useEffect, useState } from 'react'
import type { PickedAsset } from '@/components/core-app/screens/TradeAssetPicker'
import { lineupImpactDirection, lineupImpactLine, type LineupImpactSummary } from '@/lib/decision-os/trade/rosterImpactSummary'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { gradeMoment } from '@/lib/decision-os/trade/gradeMoment'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { tradeInboxMessages } from '@/lib/core-app/messages/tradeInbox'
import { tradeCenterPanelMessages } from '@/lib/core-app/messages/tradeCenterPanel'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { tradeUiCopy } from '@/lib/core-app/tradeUiCopy'
import { ImpactNowReview, type ImpactNowRef } from './ImpactNowReview'
import { TradeOfferAdvice } from '@/components/trades/TradeOfferAdvice'
import type { TradeCounterIdea, TradeCounterPlan } from '@/lib/decision-os/trade/tradeAdvice'
import { TradeCategorySnapshot } from '@/components/trades/TradeCategorySnapshot'
import type { TradeOption } from '@/components/trades/TradeOptionsPanel'
import { TradeSettlementReview } from '@/components/trades/TradeSettlementReview'
import { TradeReaction, TradeReactionSettings, AcceptedTradeReaction } from './TradeReactions'
import { TopicTip } from '@/components/core-app/TopicTip'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { FilterChips } from '@/components/core-app/primitives/FilterChips'
import { FallbackImg } from '@/components/core-app/FallbackImg'
import { TradeMarketEvidence } from './TradeMarketEvidence'

/**
 * Inbox & Sent on the Trade Center.
 *
 * WHAT CHANGED: both panels used to be a flat refusal — "pending offers are not
 * ingested" — which was true of the database and false of the platform. Sleeper
 * does expose open offers at `/league/<id>/transactions/<week>` with
 * `status: "pending"`, and `scanPendingSleeperTrades` has read them for the
 * league Trades tab for a while. This brings them onto the surface where a
 * manager can actually do something with one.
 *
 * ⚠ AN EMPTY INBOX IS TWO DIFFERENT FACTS AND THEY MUST NOT LOOK ALIKE. "We
 * looked and nothing is waiting" and "we never looked" are both zero rows. The
 * route now returns `pending.scanned` precisely so this component can tell them
 * apart, and NOTHING here may render "no offers waiting" unless `scanned` is
 * true. Getting this wrong tells a Yahoo manager their inbox is clear when we
 * have never once read it.
 *
 * ⚠ PROVIDER OFFERS ARE READ-ONLY, BY THE PROVIDER'S CONSTRUCTION. Sleeper's
 * public API has no write endpoint, so a Sleeper offer gets no accept, no reject
 * and no counter — those controls would be lies with buttons on them. What we can
 * do is price it: "Load into builder" drops it into the analyzer on this page, and
 * the manager acts on Sleeper.
 *
 * ⚠ AF-NATIVE OFFERS ARE A DIFFERENT STREAM AND THIS DISTINCTION IS THE WHOLE
 * REASON BOTH LISTS EXIST HERE. A native offer lives in our own tables, so it CAN
 * be answered — and incoming ones now carry a Counter control that arms the builder
 * below. The sentence above used to read "no counter here" without qualification,
 * which was true when nothing could be countered and became a false absence claim
 * the moment the native path shipped.
 *
 * ⚠ NO NEW API ROUTE. Reads the existing `/api/league/trades-panel`.
 */

/** One row of `AfLeagueTradeItem` as `GET /api/leagues/<id>/trades/<tradeId>` returns it. */
export type NativeTradeItem = {
  itemType: string
  itemReference: string | null
  fromRosterId: string
  toRosterId: string
  faabAmount?: number | null
  metadata?: unknown
}

type OfferAsset = {
  playerId: string | null
  name: string
  position: string | null
  team: string | null
  isPick: boolean
  pickYear: number | null
  pickRound: number | null
  faabAmount: number | null
}

type Offer = {
  provider?: 'sleeper' | 'yahoo' | 'espn'
  transactionId: string
  /** ESPN conditional drop, already worded: "and they drop Marvin Harrison Jr." */
  dropNote?: string | null
  /** When ESPN says the offer lapses. */
  expiresAt?: string | null
  /** The viewer's lineup effect (ESPN). Absent: not computed for this provider; null: unavailable. */
  rosterImpact?: LineupImpactSummary | null
  /**
   * Answer-in-AllFantasy actions (ESPN). EMPTY while `ESPN_TRADE_OFFER_ACTIONS` is off or no ESPN
   * write is captured (contracts/espn/GAPS.md T-03e) — and then no button renders at all.
   */
  actions?: Array<'accept' | 'decline' | 'counter'>
  direction: 'incoming' | 'outgoing'
  partnerName: string
  proposedAt: string | null
  give: OfferAsset[]
  get: OfferAsset[]
  /** THE grade for this offer, from the viewer's side — the same letter the builder gives it. */
  leagueGrade?: TradeGradeView | null
}

/**
 * An `activeTrades` row as `/api/league/trades-panel` returns it.
 *
 * ⚠ THIS TYPE IS A HAND-WRITTEN MIRROR OF THE WIRE SHAPE, so it drifts silently:
 * nothing links it to the route, and a field the route sends is simply absent here
 * until someone needs it. `sent` and `received` were exactly that — returned by
 * `buildNativeActiveTrades` since it was written, undeclared here, and so unusable
 * without a type error the moment the counter row tried to count them.
 */
type NativeRow = {
  impactRef?: ImpactNowRef
  sideALabel?: string
  sideBLabel?: string
  realizedGrade?: string | null
  realizedNote?: string | null
  id: string
  direction: 'incoming' | 'outgoing' | 'complete'
  partnerName: string
  status?: string
  /** Leaving the viewer's roster / arriving on it. See `assetLabel` and `TimelineAsset`. */
  sent: TimelineAsset[]
  received: TimelineAsset[]
  /** Short names for each team's grade chip. Absent: "You" and `partnerName`. */
  sideAName?: string
  sideBName?: string
  /**
   * THE grade. `give` is `sent` when `leagueGradeSide` is 'viewer' — the only orientation the
   * per-team letters and asset values are read from. A 'proposer' grade on a native offer the viewer
   * RECEIVED is the other way round, and reading it as 'viewer' would hand each team the other's letter.
   */
  leagueGrade?: TradeGradeView | null
  leagueGradeSide?: 'viewer' | 'proposer'
  timestamp?: string
  executedAt?: string
  proposerName?: string
  receiverName?: string
  proposalGrade?: string | null
  proposalValueGiven?: number | null
  proposalValueReceived?: number | null
  currentGrade?: string | null
  currentValueGiven?: number | null
  currentValueReceived?: number | null
  currentPricedAt?: string | null
  currentPricingComplete?: boolean
  currentUnresolvedAssets?: string[]
  decisionAction?: 'accept' | 'counter' | 'decline' | 'review'
  decisionRecommendation?: string | null
  /** Open offers the viewer is party to. Absent: not computed. `null`: asked for, not produced. */
  rosterImpact?: LineupImpactSummary | null
}

type PanelResponse = {
  categoryUpload?: boolean
  activeTrades?: NativeRow[]
  historyTrades?: NativeRow[]
  pending?: {
    scanned: boolean
    reason: string | null
    platform: string
    leagueUrl: string | null
    weeksUnanswered: number
    weeksRequested?: number
    weeksAnswered?: number
  }
  pendingOffers?: Offer[]
  error?: string
}

/**
 * Back into the builder's asset vocabulary.
 *
 * Returns the assets it could rebuild AND the ones it could not, because a
 * silently shortened offer analyses as a different deal — one side lighter than
 * what the manager was actually sent.
 */
export function toPickedAssets(assets: OfferAsset[], provider?: 'sleeper' | 'yahoo'): {
  picked: PickedAsset[]
  dropped: string[]
} {
  const picked: PickedAsset[] = []
  const dropped: string[] = []

  for (const a of assets) {
    if (a.faabAmount != null) {
      picked.push({ kind: 'faab', amount: a.faabAmount })
      continue
    }
    if (a.isPick) {
      if (a.pickYear != null && a.pickRound != null) {
        picked.push({
          kind: 'pick',
          year: a.pickYear,
          round: a.pickRound,
          label: `${a.pickYear} round ${a.pickRound}`,
        })
      } else {
        /* A pick with no year or round cannot be priced as one. */
        dropped.push(a.name)
      }
      continue
    }
    picked.push({
      kind: 'player',
      // The provider ID is qualified separately from the application's player ID.
      playerId: null,
      ...(provider && a.playerId ? { providerIdentity: {
        provider, id: a.playerId,
        ...(a.position ? { position: a.position } : {}),
        ...(a.team ? { team: a.team } : {}),
      } } : {}),
      name: a.name,
      position: a.position,
      team: a.team,
      value: null,
    })
  }

  return { picked, dropped }
}

function whenLabel(iso: string | null): string | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return null
  const days = Math.floor((Date.now() - t) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  return `${days} days ago`
}

function localizedWhenLabel(iso: string | null, language: string): string | null {
  const label = whenLabel(iso)
  if (!label || language !== 'es') return label
  const days = label.match(/^(\d+) days ago$/)
  return days ? `hace ${days[1]} días` : coreUiCopy(label, language)
}

function assetLine(a: OfferAsset): string {
  if (a.faabAmount != null) return a.name
  if (a.isPick) return a.name
  const meta = [a.position, a.team].filter(Boolean).join(' · ')
  return meta ? `${a.name} — ${meta}` : a.name
}

type TimelineFilter = 'all' | 'needs_you' | 'sent' | 'received' | 'completed' | 'closed'

function statusLabel(status?: string): string {
  const normalized = String(status ?? '').toLowerCase()
  if (normalized.startsWith('completed_on_') || normalized === 'processed') return 'Completed'
  if (normalized === 'rejected') return 'Declined'
  if (normalized === 'cancelled') return 'Cancelled'
  if (normalized === 'countered') return 'Countered'
  if (normalized === 'expired') return 'Expired'
  /*
   * 🛑 NOT "EXPIRED". A provider offer that stopped appearing may have been withdrawn, expired, or
   * missed by a rate-limited sweep — we know it is gone and not why. Naming one of those causes
   * would be stating something nobody observed, which is the distinction the ledger keeps.
   */
  if (normalized === 'vanished') return 'Withdrawn or expired'
  if (normalized === 'vetoed') return 'Vetoed'
  if (normalized === 'reversed') return 'Reversed'
  if (normalized === 'awaiting_votes') return 'League vote'
  if (normalized === 'awaiting_commissioner') return 'Commissioner review'
  if (normalized === 'accepted' || normalized === 'scheduled') return 'Processing'
  return 'Open'
}

function isCompleteStatus(status?: string): boolean {
  const value = String(status ?? '').toLowerCase()
  return value === 'processed' || value.startsWith('completed_on_') || value === 'reversed'
}

/*
 * ⚠ `vanished` IS LISTED HERE RATHER THAN RELABELLED UPSTREAM. Mapping it to `expired` where the
 * rows are built would have been one character and would have made the ledger claim a cause it
 * never observed. Widening the predicate keeps the honest status all the way to the screen.
 */
function isClosedStatus(status?: string): boolean {
  return ['rejected', 'cancelled', 'countered', 'expired', 'vetoed', 'vanished'].includes(
    String(status ?? '').toLowerCase(),
  )
}

function valueNet(given?: number | null, received?: number | null): number | null {
  return given != null && received != null ? received - given : null
}

function formatTradeValue(value: number | null): string {
  if (value == null) return '—'
  return `${value >= 0 ? '+' : '−'}${Math.abs(Math.round(value)).toLocaleString(getAppIntlLocale())}`
}

function assetGlyph(asset: TimelineAsset): string {
  if (asset.id.startsWith('pick') || /^\d{4}\b/.test(asset.label)) return 'PK'
  return asset.label.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?'
}

/**
 * One side of a timeline row: face, name, and the league value THE grade priced it at. A value is
 * drawn only where the grade supplied one (`assetValues`) — no number is better than a guessed one
 * beside a real letter.
 *
 * ⚠ NO `title` ON THE NUMBER. It said "League value today", which was wrong for a completed trade
 * (its grade's lines are the ones it was given, not today's), and a hover is invisible on a phone
 * anyway. What the number is lives in the timeline's one "?" (`tradeTimeline`), at its heading.
 */
function TimelineAssetList({ assets, values, language }: { assets: TimelineAsset[]; values: Array<number | null>; language: string }) {
  if (assets.length === 0) return <b>{coreUiCopy('Nothing', language)}</b>
  return (
    <ul className="af-tc-timeline-assetlist">
      {assets.map((asset, i) => {
        const value = values[i] ?? null
        return (
          <li key={`${asset.id}-${i}`}>
            {asset.headshotUrl ? (
              <img src={asset.headshotUrl} alt="" loading="lazy" width={24} height={24} />
            ) : (
              <span className="af-tc-timeline-glyph" aria-hidden>{assetGlyph(asset)}</span>
            )}
            <span className="af-tc-timeline-asset-name">
              <b>{asset.label}</b>
              {asset.sublabel || asset.teamLogoUrl ? (
                <small className="af-tc-row-team">
                  {asset.teamLogoUrl ? <FallbackImg src={asset.teamLogoUrl} alt="" width={14} height={14} fallback={null} /> : null}
                  {asset.sublabel}
                </small>
              ) : null}
              {asset.seasonStatsSummary?.length ? <small>{asset.seasonStatsSummary.join(' · ')}</small> : null}
            </span>
            {value != null ? <em className="af-num">{Math.round(value).toLocaleString(getAppIntlLocale())}</em> : null}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Rebuild a NATIVE trade's items as builder assets, seen from the roster that
 * received the offer.
 *
 * 🛑 THIS IS NOT `toPickedAssets`, AND THE DIFFERENCE IS WHAT MAKES A COUNTER
 * SENDABLE. That converter reads a PROVIDER offer, where the only identifier is a
 * Sleeper id we deliberately do not pass on, so it rebuilds players by NAME and
 * drops picks entirely — fine for pricing, useless for proposing.
 *
 * A native trade stores our own identifiers in `itemReference`: a player id the
 * reconciler can match against the roster, and for a pick the stored pick id the
 * engine matches on. Carrying those through is why the counter arrives as a
 * complete deal instead of tripping the panel's partial-deal refusal.
 */
export function nativeItemsToAssets(
  items: NativeTradeItem[],
  receiverRosterId: string,
): { give: PickedAsset[]; get: PickedAsset[] } {
  const give: PickedAsset[] = []
  const get: PickedAsset[] = []

  for (const it of items) {
    // Seen from the receiver: leaving their roster is a give, arriving is a get.
    const bucket = it.fromRosterId === receiverRosterId ? give : it.toRosterId === receiverRosterId ? get : null
    if (!bucket) continue

    if (it.itemType === 'faab' && it.faabAmount != null) {
      bucket.push({ kind: 'faab', amount: it.faabAmount })
      continue
    }

    const meta = it.metadata && typeof it.metadata === 'object' ? (it.metadata as Record<string, unknown>) : {}
    const str = (k: string): string | null => (typeof meta[k] === 'string' && meta[k] ? (meta[k] as string) : null)

    if (it.itemType === 'rookie_pick' || it.itemType === 'future_pick') {
      // A native future pick's item carries `pickSeason`, and `pickLabel` when it has terms
      // (lib/league-trade-engine/pickTerms.ts) — the label is how the receiver sees them.
      const year = Number(meta.pickYear ?? meta.pickSeason)
      const round = Number(meta.pickRound)
      bucket.push({
        kind: 'pick',
        year: Number.isFinite(year) ? year : 0,
        round: Number.isFinite(round) ? round : 0,
        label: str('pickLabel') ?? str('playerName') ?? (Number.isFinite(year) && Number.isFinite(round) ? `${year} round ${round}` : 'Pick'),
        // The stored id is the whole point — a pick without one cannot be proposed.
        pickId: it.itemReference,
        itemType: it.itemType,
      })
      continue
    }

    bucket.push({
      kind: 'player',
      playerId: it.itemReference,
      name: str('playerName') ?? it.itemReference ?? 'Player',
      position: str('position'),
      team: str('team'),
      value: null,
    })
  }

  return { give, get }
}

export function TradeInbox(props: {
  leagueId: string | null
  /** Render the actionable inbox before the builder, or the archive after it. */
  view?: 'offers' | 'timeline' | 'all'
  /** Hands a whole offer to the builder on this page. */
  onLoad: (give: PickedAsset[], get: PickedAsset[], note: string | null) => void
  /**
   * Clears the builder so the manager can type in an offer they can see on Sleeper and we cannot.
   * Absent: the screen has no builder, so the control is not drawn.
   */
  onEnterByHand?: () => void
  onDraftAlternative?: (option: TradeOption) => void
  /**
   * Opens a suggested counter in the builder. `answering` is the AllFantasy offer it answers; absent for an offer on
   * another platform, which the manager answers there.
   */
  onCounterIdea?: (plan: TradeCounterPlan, idea: TradeCounterIdea, answering: { tradeId: string; label: string } | null) => void
  /**
   * Reads a screenshot of the offer as Sleeper shows it into the builder (TradeCenter
   * `readOfferScreenshot`). Absent: no builder, so no upload control.
   */
  onScreenshot?: (file: File) => void
  screenshotBusy?: boolean
  /** Why the last screenshot could not be loaded, in words the manager can act on. */
  screenshotError?: string | null
  /** What the last screenshot loaded — said here, beside the button, because the builder may be off screen. */
  screenshotDone?: string | null
  /**
   * Hands a NATIVE offer to the builder in counter mode. Absent means the screen
   * cannot counter, and no counter control is rendered — a button that cannot
   * finish what it starts is the thing this panel already refuses to draw.
   */
  onCounter?: (input: {
    tradeId: string
    give: PickedAsset[]
    get: PickedAsset[]
    partnerRosterId: string
    label: string
  }) => void
  /**
   * Bumped by the screen after a send lands. Sending a counter CLOSES the offer it
   * answers, so without a refetch that offer keeps its Counter button and a second
   * press answers a trade the engine has already moved on from.
   *
   * ⚠ Forced past the share window on purpose. `fetchTradesPanel` collapses reads
   * inside 5s so this component and the league strip make one request — correct on
   * load, wrong here, because the write that just happened is exactly what the
   * cached response predates.
   */
  reloadToken?: number
  importedHistory?: readonly TradeRecord[]
  /**
   * How many offers are waiting on this manager — Sleeper offers they received plus AllFantasy
   * proposals addressed to them. Null until the panel has loaded. The phone step bar badges the
   * Offers tab with it, so an offer is visible from the builder without leaving it.
   */
  onNeedsYouCount?: (count: number | null) => void
  /**
   * The trade center's History tab (TradeCenterPanel): settled trades only — open offers live in its
   * Active and Review tabs — filtered All · Sent · Received · Complete · Rejected.
   */
  historyMode?: boolean
}) {
  const language = useOptionalLanguage().language
  const m = useMessages(tradeInboxMessages)
  const hm = useMessages(tradeCenterPanelMessages)
  const copy = useCallback((value: string) => coreUiCopy(value, language), [language])
  const [data, setData] = useState<PanelResponse | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const [countering, setCountering] = useState<{ id: string; state: 'loading' | 'failed' } | null>(null)
  const [timelineFilter, setTimelineFilter] = useState<TimelineFilter>('all')
  const [timelineLimit, setTimelineLimit] = useState(5)
  /** When the feed last answered — the freshness line under the Sleeper notice. */
  const [checkedAt, setCheckedAt] = useState<Date | null>(null)

  const { leagueId, onLoad, onCounter, onEnterByHand, onScreenshot, reloadToken = 0 } = props
  useEffect(() => { setTimelineLimit(5) }, [leagueId, timelineFilter])

  const load = useCallback(async (opts?: { background?: boolean }) => {
    if (!leagueId) return
    const background = opts?.background === true
    // A background refresh must not flash the inbox back to "loading" under the manager's eyes.
    if (!background) setState('loading')
    try {
      /*
       * ⚠ SHARED WITH TradeLeagueStrip, which also reads this league's panel on the same
       * load. Two components, one request — see tradesPanelFetch for the measurement.
       * A non-zero reloadToken means a write just landed, so that sharing is skipped:
       * the cached response is older than the change we are refetching to see. A background
       * refresh skips it too: it exists to see what changed since the last read.
       */
      const r = await fetchTradesPanel(leagueId, reloadToken > 0 || background ? { force: true } : undefined)
      const j = r.data as PanelResponse
      if (!r.ok) {
        // ⚠ A failed BACKGROUND read keeps what is on screen: one blip must not empty the inbox.
        if (background) return
        setData(null)
        setState('failed')
        return
      }
      setData(j)
      setState('idle')
      if (j.pending?.scanned) setCheckedAt(new Date())
    } catch {
      if (background) return
      setData(null)
      setState('failed')
    }
    // reloadToken is a dependency, not decoration: bumping it is what re-runs the read.
  }, [leagueId, reloadToken])

  useEffect(() => {
    void load()
  }, [load])

  /*
   * A Sleeper offer sent while this inbox is open now appears on its own — on return to the page
   * and once a minute while it is in view. See useVisibleRefresh; the server reads the current
   * weeks at most 45 s old (scanPendingSleeperTrades), so a refresh can actually see it.
   */
  useVisibleRefresh(() => load({ background: true }), { enabled: Boolean(leagueId) && props.view !== 'timeline' })

  const { onNeedsYouCount } = props
  useEffect(() => {
    if (!onNeedsYouCount) return
    if (!data) {
      onNeedsYouCount(null)
      return
    }
    // The same two streams the inbox renders as incoming: Sleeper offers, and native proposals.
    const sleeper = (data.pendingOffers ?? []).filter((o) => o.direction === 'incoming').length
    const native = (data.activeTrades ?? []).filter(
      (t) => t.status !== 'pending_on_sleeper' && t.direction === 'incoming',
    ).length
    onNeedsYouCount(sleeper + native)
  }, [data, onNeedsYouCount])

  const loadOffer = useCallback(
    (o: Offer) => {
      // ESPN ids are not a provider identity the builder resolves; ESPN offers reload by name.
      const provider = o.provider === 'espn' ? undefined : o.provider
      const g = toPickedAssets(o.give, provider)
      const k = toPickedAssets(o.get, provider)
      const dropped = [...g.dropped, ...k.dropped]
      onLoad(
        g.picked,
        k.picked,
        dropped.length > 0
          ? `${copy('Loaded without')} ${dropped.join(', ')} — ${copy('that asset could not be rebuilt, so the verdict is short one piece.')}`
          : null,
      )
    },
    [onLoad, copy],
  )

  /*
   * ⚠ THE PANEL'S OWN ASSET SHAPE IS NOT ENOUGH TO COUNTER WITH, so this re-reads
   * the trade. `assetLabel` in the panel route keeps a label and a position and
   * DISCARDS `itemReference` — fine for a list, fatal for a proposal, because the
   * engine matches players and picks by that id. The detail route returns the raw
   * items, so the counter is built from identifiers rather than from display text.
   */
  const counterOffer = useCallback(
    async (t: { id: string; partnerName?: string | null }) => {
      if (!leagueId || !onCounter) return
      setCountering({ id: t.id, state: 'loading' })
      try {
        const r = await fetch(
          `/api/leagues/${encodeURIComponent(leagueId)}/trades/${encodeURIComponent(t.id)}`,
          { cache: 'no-store' },
        )
        const j = (await r.json().catch(() => ({}))) as {
          trade?: { items?: NativeTradeItem[]; receiverRosterId?: string; proposerRosterId?: string }
        }
        const trade = j.trade
        if (!r.ok || !trade?.items || !trade.receiverRosterId || !trade.proposerRosterId) {
          setCountering({ id: t.id, state: 'failed' })
          return
        }
        const { give, get } = nativeItemsToAssets(trade.items, trade.receiverRosterId)
        onCounter({
          tradeId: t.id,
          give,
          get,
          /* The viewer received this offer, so the counterparty is whoever proposed it. */
          partnerRosterId: trade.proposerRosterId,
          label: t.partnerName ? `${t.partnerName}’s offer` : copy('their offer'),
        })
        setCountering(null)
      } catch {
        setCountering({ id: t.id, state: 'failed' })
      }
    },
    [leagueId, onCounter, copy],
  )

  if (!leagueId) return null

  const view = props.view ?? 'all'
  const offers = data?.pendingOffers ?? []
  const inbox = offers.filter((o) => o.direction === 'incoming')
  const sent = offers.filter((o) => o.direction === 'outgoing')
  const pending = data?.pending ?? null

  /*
   * AF-native proposals are a separate stream: they live in our own tables and
   * they DO have accept/reject — on the league page, not here. Counting them is
   * honest; rendering action buttons that this screen cannot honour is not.
   */
  const nativeOpen = (data?.activeTrades ?? []).filter(
    (t) => t.status !== 'pending_on_sleeper' && t.direction !== 'complete',
  )

  /*
   * ⚠ ONLY INCOMING OFFERS CAN BE COUNTERED, and the restriction is the engine's,
   * not a UI preference: countering marks the offer you are answering 'countered'.
   * Offering that on your OWN outgoing proposal would let you close your own offer
   * and call it a negotiation — `cancel` is the control for that, and it exists.
   */
  const nativeIncoming = nativeOpen.filter((t) => t.direction === 'incoming')

  const timeline = (() => {
    const unique: NativeRow[] = mergeImportedTradeTimelineRows(importedTradeTimelineRows(props.importedHistory ?? []),
      [...(data?.activeTrades ?? []), ...(data?.historyTrades ?? [])])
    return unique
      .filter((row) => !props.historyMode || isCompleteStatus(row.status) || isClosedStatus(row.status))
      .filter((row) => {
        if (timelineFilter === 'received') return row.direction === 'incoming'
        if (timelineFilter === 'needs_you') return row.direction === 'incoming' && !isCompleteStatus(row.status) && !isClosedStatus(row.status)
        if (timelineFilter === 'sent') return row.direction === 'outgoing'
        if (timelineFilter === 'completed') return isCompleteStatus(row.status)
        if (timelineFilter === 'closed') return isClosedStatus(row.status)
        return true
      })
      .sort((a, b) => Date.parse(b.executedAt ?? b.timestamp ?? '') - Date.parse(a.executedAt ?? a.timestamp ?? ''))
  })()

  const column = (title: string, rows: Offer[], emptyWhenScanned: string) => (
    <section className="af-tc-inbox-col">
      <div className="af-label">{copy(title)}</div>

      {/*
        ⚠ THE ORDER OF THESE BRANCHES IS THE WHOLE POINT. "Not scanned" is
        checked before "empty", so a league we never read never renders as a
        league with nothing in it.
      */}
      {state === 'failed' ? (
        <p className="af-tc-row-sub">
          {copy('We couldn’t load this league’s offers just now.')}
        </p>
      ) : state === 'loading' && data == null ? (
        <p className="af-tc-row-sub">{copy('Checking…')}</p>
      ) : pending && !pending.scanned ? (
        <p className="af-tc-row-sub">
          {copy(pending.reason ?? 'Pending offers have not been read for this league.')}
        </p>
      ) : rows.length === 0 ? (
        <p className="af-tc-row-sub">
          {pending?.platform === 'sleeper'
            ? copy('None we can see. Sleeper doesn’t share an offer until it’s accepted — see the note above.')
            : copy(emptyWhenScanned)}
          {pending && pending.weeksUnanswered > 0
            ? ` ${copy('Sleeper did not answer for')} ${pending.weeksUnanswered} ${copy('of the weeks we asked about, so this is short of a full read.')}`
            : ''}
        </p>
      ) : (
        rows.map((o) => (
          <article key={o.transactionId} className="af-tc-offer">
            <header className="af-tc-offer-head">
              <span className="af-tc-offer-partner">{o.partnerName}</span>
              {localizedWhenLabel(o.proposedAt, language) ? (
                <span className="af-tc-row-sub">{localizedWhenLabel(o.proposedAt, language)}</span>
              ) : null}
            </header>

            {o.leagueGrade ? (
              o.leagueGrade.graded ? (
                <p className="af-tc-offer-grade" data-letter={o.leagueGrade.letter}>
                  <strong className="af-num">{o.leagueGrade.letter}</strong>
                  <span>
                    {copy(o.leagueGrade.label)} · {copy('you get')} {o.leagueGrade.getValue.toLocaleString(getAppIntlLocale())} {m.valueFor}{' '}
                    {o.leagueGrade.giveValue.toLocaleString(getAppIntlLocale())} {copy('in league value')}
                  </span>
                </p>
              ) : (
                <p className="af-tc-offer-grade" data-letter="none">
                  <span>{copy('Not graded:')} {copy(o.leagueGrade.reason)}</span>
                </p>
              )
            ) : null}

            <div className="af-tc-offer-sides">
              <div>
                <span className="af-tc-sends">{copy('You send')}</span>
                {o.give.length === 0 ? (
                  <p className="af-tc-row-sub">{copy('Nothing')}</p>
                ) : (
                  o.give.map((a, i) => (
                    <p key={`${o.transactionId}-g-${i}`} className="af-tc-offer-asset">
                      {assetLine(a)}
                    </p>
                  ))
                )}
              </div>
              <div>
                <span className="af-tc-sends">{copy('You get')}</span>
                {o.get.length === 0 ? (
                  <p className="af-tc-row-sub">{copy('Nothing')}</p>
                ) : (
                  o.get.map((a, i) => (
                    <p key={`${o.transactionId}-r-${i}`} className="af-tc-offer-asset">
                      {assetLine(a)}
                    </p>
                  ))
                )}
              </div>
            </div>
            {o.dropNote ? <p className="af-tc-row-sub af-tc-offer-drop">{copy(o.dropNote)}</p> : null}
            {o.provider === 'espn' && lineupImpactLine(o.rosterImpact) ? (
              <p className="af-tc-row-sub af-tc-offer-lineup" data-direction={lineupImpactDirection(o.rosterImpact)}>
                {copy(lineupImpactLine(o.rosterImpact) ?? '')}
              </p>
            ) : null}

            {leagueId && o.direction === 'incoming' ? <TradeOfferAdvice leagueId={leagueId}
              onDraft={props.onDraftAlternative} onCounter={props.onCounterIdea ? (plan, idea) => props.onCounterIdea!(plan, idea, null) : undefined} trade={{ kind: 'provider', provider: o.provider ?? 'sleeper', providerTradeId: o.transactionId }} /> : null}
            <div className="af-tc-offer-actions">
              <button type="button" className="af-btn af-btn--ghost" onClick={() => loadOffer(o)}>
                {copy('Load into builder')}
              </button>
              {/* Hidden unless the server enabled ESPN actions (it does not until a write is captured). */}
              {o.provider === 'espn' && leagueId
                ? (o.actions ?? []).map((action) => (
                    <button
                      key={`${o.transactionId}-${action}`}
                      type="button"
                      className="af-btn af-btn--ghost"
                      onClick={() => {
                        void fetch('/api/league/espn-trade-offers/action', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ leagueId, offerId: o.transactionId, action }),
                        }).then(() => load({ background: true })).catch(() => undefined)
                      }}
                    >
                      {copy(action === 'accept' ? 'Accept' : action === 'decline' ? 'Decline' : 'Counter')}
                    </button>
                  ))
                : null}
              {/*
                Not an accept button. The provider has no write endpoint, so the
                only truthful action is to send them where the offer lives.
              */}
              {pending?.leagueUrl ? (
                <a
                  className="af-tc-offer-link"
                  href={pending.leagueUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {copy(o.provider === 'espn' ? 'Act on it in ESPN' : o.provider === 'yahoo' ? 'Act on it in Yahoo' : 'Act on it in Sleeper')}
                </a>
              ) : null}
            </div>
          </article>
        ))
      )}
    </section>
  )

  return (
    <div className="af-tc-inbox">
      {view !== 'timeline' ? <>
      {leagueId && data?.categoryUpload && <TradeCategorySnapshot key={leagueId} leagueId={leagueId} />}
      {/*
        🛑 SLEEPER'S PUBLIC FEED DOES NOT CARRY AN OFFER UNTIL IT IS ACCEPTED. Measured on
        production 2026-09-28: 2,154 Sleeper trades swept into `provider_trade_offers` over 12
        days of 5-minute sweeps, and 28,167 trade rows in `dw_transaction_facts` — every one
        `complete`, not one ever seen pending. Sleeper's docs list no proposal endpoint and no
        authenticated API. So an empty Inbox here is not "nothing is waiting"; it is "Sleeper
        does not tell us", and the manager can see what we cannot. The honest path is to say so
        and let them type the offer in, graded by the same builder as every other trade.
      */}
      {pending?.platform === 'sleeper' ? (
        <div className="af-tc-scan-receipt af-tc-sleeper-offers" role="note">
          <b>{copy('Offers waiting in Sleeper don’t appear here')}</b>
          {copy('Sleeper only shares a trade once it’s accepted, so an offer still waiting for an answer never reaches AllFantasy. Screenshot it in Sleeper and upload it, or enter it yourself — either way it gets the same grade as any trade in this league.')}
          <span className="af-tc-offer-actions">
            {onScreenshot ? (
              <label className="af-btn af-btn--ghost" aria-disabled={props.screenshotBusy || undefined}>
                {copy(props.screenshotBusy ? 'Reading screenshot…' : 'Upload a screenshot')}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="sr-only"
                  disabled={props.screenshotBusy}
                  data-testid="trade-offer-screenshot-input"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0]
                    // Cleared so choosing the same file again still fires.
                    e.currentTarget.value = ''
                    if (file) onScreenshot(file)
                  }}
                />
              </label>
            ) : null}
            {onEnterByHand ? (
              <button type="button" className="af-btn af-btn--ghost" onClick={onEnterByHand}>
                {copy('Grade a Sleeper offer')}
              </button>
            ) : null}
            {pending.leagueUrl ? (
              <a className="af-tc-offer-link" href={pending.leagueUrl} target="_blank" rel="noreferrer noopener">
                {copy('Open Sleeper')}
              </a>
            ) : null}
          </span>
          {props.screenshotError ? (
            <span className="af-tc-row-sub" role="alert">
              {props.screenshotError}
            </span>
          ) : props.screenshotDone ? (
            <span className="af-tc-row-sub" role="status">
              {props.screenshotDone}
            </span>
          ) : null}
          {pending.scanned && checkedAt ? (
            <span className="af-tc-row-sub">
              {copy('Accepted trades last checked at')}{' '}
              {checkedAt.toLocaleTimeString(readerLocale(), { hour: 'numeric', minute: '2-digit' })}
              {pending.weeksRequested
                ? ` · ${copy('Sleeper answered')} ${pending.weeksAnswered ?? pending.weeksRequested - pending.weeksUnanswered} ${copy('of')} ${pending.weeksRequested} ${copy('weeks')}`
                : ''}
              .
            </span>
          ) : null}
        </div>
      ) : pending?.scanned && pending.weeksRequested ? (
        <p className="af-tc-scan-receipt">
          <b>{copy('Public transaction feed check')}</b>
          {copy('Sleeper answered')} {pending.weeksAnswered ?? pending.weeksRequested - pending.weeksUnanswered} {copy('of')} {pending.weeksRequested} {copy('transaction weeks.')} {' '}
          {copy('Offers returned by that feed appear here. Sleeper may show additional live proposals in its app; accept, decline, or counter them there.')}
        </p>
      ) : null}
      {column('Inbox', inbox, 'Nothing waiting on you right now.')}
      {column('Sent', sent, 'You have no offers out.')}

      {/*
        🛑 THIS NOTE USED TO SAY "accept, reject and counter live on the league page".
        Accept and reject do. Counter did not live anywhere — the route existed with
        zero UI callers, so the sentence sent people looking for a control nobody had
        built. Countering is now done here, and the note claims only what is true.
      */}
      {nativeIncoming.length > 0 && onCounter ? (
        <div className="af-tc-inbox-native">
          <div className="af-label">{copy('Open AllFantasy offers')}</div>
          {nativeIncoming.map((t) => (
            <div key={t.id} className="af-tc-offer-actions af-tc-native-row">
              <span className="af-tc-row-sub">
                {t.partnerName ?? 'A manager'} — {t.received.length} for {t.sent.length}
              </span>
              <a className="af-tc-offer-link" href={`/league/${encodeURIComponent(leagueId)}?view=trades`}>
                Accept or decline in league
              </a>
              <button
                type="button"
                className="af-btn af-btn--ghost"
                onClick={() => void counterOffer(t)}
                disabled={countering?.id === t.id && countering.state === 'loading'}
              >
                {copy(countering?.id === t.id && countering.state === 'loading' ? 'Loading…' : 'Counter')}
              </button>
              {leagueId && t.impactRef && t.impactRef.kind !== 'archive' ? <TradeOfferAdvice leagueId={leagueId} trade={t.impactRef} onDraft={props.onDraftAlternative}
                onCounter={props.onCounterIdea ? (plan, idea) => props.onCounterIdea!(plan, idea,
                  { tradeId: t.id, label: t.partnerName ? `${t.partnerName}’s offer` : copy('their offer') }) : undefined} /> : null}
              {countering?.id === t.id && countering.state === 'failed' ? (
                <span className="af-tc-nosignal">{copy('Could not load that offer to counter it.')}</span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {nativeOpen.length > nativeIncoming.length || (nativeOpen.length > 0 && !onCounter) ? (
        <p className="af-tc-row-sub af-tc-inbox-note">
          {nativeOpen.length} {copy(nativeOpen.length === 1 ? 'open proposal made inside AllFantasy — accept and reject live on the league page.' : 'open proposals made inside AllFantasy — accept and reject live on the league page.')}
        </p>
      ) : null}

      </> : null}

      {view !== 'offers' ? (
      <section className="af-tc-timeline" aria-labelledby="trade-timeline-title">
        <header className="af-tc-timeline-head">
          <div>
            {/* The "?" sits beside the labelling <h2>, never inside it: it would join the region's name. */}
            <div className="af-label">{copy('Unified trade timeline')} <TopicTip topic="tradeTimeline" /></div>
            <h2 id="trade-timeline-title">{copy('Every offer, outcome and regrade')}</h2>
            {/*
              Conditional on purpose. "Then" is a proposal-time grade only where one was saved; without
              one the trades-panel route repeats today's grade there (or leaves it empty), so "proposal-time
              grades stay beside today's" promised a comparison many rows do not have.
            */}
            <p>{copy('Where a grade was saved when an offer was made, it stays beside today’s so you can see how the decision aged.')}</p>
          </div>
          {props.historyMode ? (
            <FilterChips<TimelineFilter>
              className="af-tc-timeline-filters"
              ariaLabel={hm.historyFiltersLabel}
              value={timelineFilter}
              onChange={setTimelineFilter}
              scrollOnPhone
              options={[
                { id: 'all', label: hm.filterAll },
                { id: 'sent', label: hm.filterSent },
                { id: 'received', label: hm.filterReceived },
                { id: 'completed', label: hm.filterComplete },
                { id: 'closed', label: hm.filterRejected },
              ]}
            />
          ) : (
            /* Same chips, and now announced: these buttons had no pressed state at all before. */
            <FilterChips<TimelineFilter>
              className="af-tc-timeline-filters"
              ariaLabel={copy('Filter trade timeline')}
              value={timelineFilter}
              onChange={setTimelineFilter}
              scrollOnPhone
              options={[
                { id: 'all', label: copy('All') },
                { id: 'needs_you', label: copy('Needs you') },
                { id: 'sent', label: copy('Sent') },
                { id: 'completed', label: copy('Completed') },
                { id: 'closed', label: copy('Declined & expired') },
              ]}
            />
          )}
        </header>

        {state === 'loading' && data == null ? (
          <p className="af-tc-row-sub">{copy('Loading the timeline…')}</p>
        ) : timeline.length === 0 ? (
          <p className="af-tc-timeline-empty">{copy('No trades match this view yet.')}</p>
        ) : (
          <div className="af-tc-timeline-list">
            {timeline.slice(0, timelineLimit).map((trade) => {
              const proposedNet = valueNet(trade.proposalValueGiven, trade.proposalValueReceived)
              const currentNet = valueNet(trade.currentValueGiven, trade.currentValueReceived)
              const isCompleted = isCompleteStatus(trade.status)
              /*
               * ⚠ OPEN ROWS ONLY, EVEN IF A ROW SOMEHOW CARRIES IT. A settled trade's roster already
               * holds the result, so a lineup effect beside a completed or declined offer would be
               * describing a decision that is no longer open.
               */
              const lineupLine = !isCompleted && !isClosedStatus(trade.status) ? lineupImpactLine(trade.rosterImpact) : null
              const party = trade.proposerName && trade.receiverName
                ? `${trade.proposerName} ↔ ${trade.receiverName}`
                : trade.partnerName || 'Trade partner'
              /*
               * 🛑 THE GRADE WAS ON THE ROW AND NEVER DRAWN (2026-09-27). A completed trade showed one
               * letter, or "— → —", with no value beside any asset and no reason — while the row carried
               * the whole grade. Each team now gets its letter, every asset its league value, and the
               * grade's own sentences say why. Only a 'viewer'-oriented grade is read here: see
               * `NativeRow.leagueGradeSide`.
               */
              const grade = trade.leagueGrade && trade.leagueGradeSide !== 'proposer' ? trade.leagueGrade : null
              const graded = grade?.graded ? grade : null
              const sentValues = graded ? assetValues(trade.sent, graded.lines, 'give') : []
              const receivedValues = graded ? assetValues(trade.received, graded.lines, 'get') : []
              const sideAName = trade.sideAName ?? (trade.proposerName || copy('You'))
              const sideBName = trade.sideBName ?? (trade.receiverName || trade.partnerName || copy('Partner'))
              const teamGrades = isCompleted && graded ? graded : null
              const reasons = teamGrades ? gradeReasons(teamGrades, sideAName, sideBName).map((line) => tradeUiCopy(line, language)) : []
              const withheld = isCompleted && grade && !grade.graded ? grade.reason : null
              return (
                <article key={trade.id} className="af-tc-timeline-row" data-status={isCompleted ? 'complete' : isClosedStatus(trade.status) ? 'closed' : 'open'}>
                  <div className="af-tc-timeline-marker" aria-hidden />
                  <div className="af-tc-timeline-main">
                    <div className="af-tc-timeline-titleline">
                      <strong>{party}</strong>
                      <span className="af-tc-timeline-status">{copy(statusLabel(trade.status))}</span>
                      <time>{localizedWhenLabel(trade.executedAt ?? trade.timestamp ?? null, language) ?? copy('date unavailable')}</time>
                    </div>
                    {/*
                      🛑 A COMPLETED TRADE LISTS WHAT EACH TEAM RECEIVED, NOT WHAT IT SENT (2026-10-01).
                      It used to read "<A> sent" over `sent`, so the A beside A's name sat above the
                      assets A GAVE AWAY. Checked against KeepTradeCut — whose columns are "Team 1
                      gets…" — every AF grade read as the opposite verdict, when the two agreed on
                      both trades reported. Side A's column is now side A's `received`, under the
                      same name and in the same order as the grade column, so a name, its assets and
                      its letter line up. An open offer keeps "You send / You receive".
                    */}
                    <div className="af-tc-timeline-assets">
                      {isCompleted ? (
                        <>
                          <div><span>{trade.sideALabel ?? `${sideAName} ${copy('received')}`}</span><TimelineAssetList assets={trade.received} values={receivedValues} language={language} /></div>
                          <div><span>{trade.sideBLabel ?? `${sideBName} ${copy('received')}`}</span><TimelineAssetList assets={trade.sent} values={sentValues} language={language} /></div>
                        </>
                      ) : (
                        <>
                          <div><span>{trade.sideALabel ?? (trade.proposerName ? `${trade.proposerName} ${copy('sent')}` : trade.direction === 'complete' ? copy('Side A sent') : copy('You send'))}</span><TimelineAssetList assets={trade.sent} values={sentValues} language={language} /></div>
                          <div><span>{trade.sideBLabel ?? (trade.receiverName ? `${trade.receiverName} ${copy('sent')}` : trade.direction === 'complete' ? copy('Side B sent') : copy('You receive'))}</span><TimelineAssetList assets={trade.received} values={receivedValues} language={language} /></div>
                        </>
                      )}
                    </div>
                    {reasons.length > 0 ? (
                      <ul className="af-tc-timeline-why" aria-label={copy('Why it graded this way')}>
                        {reasons.map((line) => <li key={line}>{line}</li>)}
                      </ul>
                    ) : null}
                    {withheld ? <p className="af-tc-timeline-gap">{copy('Not graded:')} {copy(withheld)}</p> : null}
                    {/* Why the values moved, measured from completed trades — open offers and settled trades alike. */}
                    <TradeMarketEvidence grade={graded} copy={copy} />
                    {trade.decisionRecommendation ? <p className="af-tc-timeline-advice">{trade.decisionRecommendation}</p> : null}
                    {trade.realizedGrade ? <p className="af-tc-timeline-advice">{copy('Realized outcome:')} {trade.realizedGrade}. {trade.realizedNote}</p> : null}
                    {isCompleted && trade.status !== 'reversed' && leagueId && trade.impactRef ? <ImpactNowReview leagueId={leagueId} trade={trade.impactRef} original={grade} /> : null}
                    {isCompleted && leagueId && trade.impactRef &&
                      (trade.impactRef.kind === 'af' || trade.impactRef.kind === 'redraft') ?
                      <TradeSettlementReview leagueId={leagueId} trade={trade.impactRef} /> : null}
                    {(isCompleted && trade.status !== 'reversed') || trade.status === 'accepted' || trade.status === 'scheduled' ? <><TradeReactionSettings /><AcceptedTradeReaction completed={isCompleted} /></> : null}
                    {lineupLine ? (
                      <p className="af-tc-timeline-lineup" data-direction={lineupImpactDirection(trade.rosterImpact)}>
                        {lineupLine}
                      </p>
                    ) : null}
                    {trade.currentUnresolvedAssets && trade.currentUnresolvedAssets.length > 0 ? (
                      <p className="af-tc-timeline-gap">{copy('Current grade excludes:')} {trade.currentUnresolvedAssets.join(', ')}</p>
                    ) : null}
                  </div>
                  {teamGrades ? (
                    /*
                     * A settled trade has no "then" — nothing recorded a grade when it was proposed —
                     * so the column answers the question a finished deal actually has: who won it.
                     * The two letters are one grade seen from each side (`partnerLetter` is exact).
                     */
                    /*
                     * A FROZEN original (`frozenCompletedGrade.ts`) is labelled with the day it was
                     * first graded, and today's letter shows under it only when the market moved it —
                     * the original and the re-evaluation are two facts, never one.
                     */
                    <div
                      className="af-tc-timeline-grades"
                      data-mode="teams"
                      aria-label={`${copy('Grade for each team, on league value')} ${gradeMoment(teamGrades, language)}`}
                    >
                      <div data-letter={teamGrades.letter}>
                        <span title={sideAName}>{sideAName}</span>
                        <strong>{teamGrades.letter}</strong>
                        <TradeReaction letter={teamGrades.letter} completed />
                        <small>{teamGrades.getValue.toLocaleString(getAppIntlLocale())} {m.valueFor} {teamGrades.giveValue.toLocaleString(getAppIntlLocale())}</small>
                        {teamGrades.current && teamGrades.current.letter !== teamGrades.letter
                          ? <small>{copy('Today')} {teamGrades.current.letter}</small>
                          : null}
                      </div>
                      <div data-letter={teamGrades.partnerLetter}>
                        <span title={sideBName}>{sideBName}</span>
                        <strong>{teamGrades.partnerLetter}</strong>
                        <TradeReaction letter={teamGrades.partnerLetter} completed />
                        <small>{teamGrades.giveValue.toLocaleString(getAppIntlLocale())} {m.valueFor} {teamGrades.getValue.toLocaleString(getAppIntlLocale())}</small>
                        {teamGrades.current && teamGrades.current.partnerLetter !== teamGrades.partnerLetter
                          ? <small>{copy('Today')} {teamGrades.current.partnerLetter}</small>
                          : null}
                      </div>
                    </div>
                  ) : (
                    <div className="af-tc-timeline-grades" aria-label={copy('Trade grade then and now')}>
                      <div><span>{copy('Then')}</span><strong>{trade.proposalGrade ?? '—'}</strong><small>{formatTradeValue(proposedNet)}</small></div>
                      <span className="af-tc-timeline-arrow" aria-hidden>→</span>
                      <div><span>{copy('Now')}</span><strong>{trade.currentGrade ?? (isCompleted ? '—' : trade.proposalGrade ?? '—')}</strong><small>{formatTradeValue(currentNet ?? proposedNet)}</small></div>
                    </div>
                  )}
                </article>
              )
            })}
            <div className="af-tc-timeline-controls">
              <p className="af-tc-row-sub" aria-live="polite">{copy('Showing')} {Math.min(timelineLimit, timeline.length)} {copy('of')} {timeline.length} {copy('trades')}</p>
              {timelineLimit < timeline.length ? <button type="button" className="af-btn af-btn--ghost" onClick={() => setTimelineLimit((limit) => limit + 5)}>{copy('Show more trades')}</button> : null}
              {timelineLimit > 5 ? <button type="button" className="af-btn af-btn--ghost" onClick={() => setTimelineLimit(5)}>{copy('Show fewer trades')}</button> : null}
            </div>
          </div>
        )}
      </section>
      ) : null}
    </div>
  )
}
