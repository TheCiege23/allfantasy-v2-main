'use client'

import { ComparisonArrival } from '../ComparisonArrival'
import type { ComparisonIntent } from '@/lib/core-app/comparisonMove'
import { resolveComparisonTrade } from '@/lib/core-app/comparisonMove'
import { WhyFold } from '@/components/core-app/home/WhyFold'
import { LeagueProgress, useLeagueResults } from '@/components/core-app/LeagueProgress'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { PageHeader } from '@/components/core-app/primitives/PageHeader'
import { MoreDetail } from '@/components/core-app/MoreDetail'
import { summarizeTrades, tradesChips, tradesHeadline, type TradesChip } from '@/lib/core-app/tradesGuide'
import { tradesGuideMessages } from '@/lib/core-app/messages/tradesGuide'
import type { TradesBoardData } from '@/lib/core-app/tradesBoard'
import { sleeperOfferEntryHref } from '@/components/trades/SleeperOffersNotice'
import '@/components/core-app/home/af-home-guide.css'
import '@/components/core-app/trades/af-trades-guide.css'
import '@/components/core-app/trades/af-trades-league-guide.css'
import Link from 'next/link'
import type { TradeRecord } from '@/lib/core-app/trades'
import { claimRouteRefresh } from '@/components/core-app/routeRefreshClaim'
import { holdUnsavedWork } from '@/lib/core-app/unsavedWork'
import { decodeTradeDraft, tradeDeviceDraftKey } from './tradeDeviceDraft'
import { valuePositionsAgree } from '@/lib/league-values/playerValueIdentity'
import { SourceActionLink } from '@/components/league-links/SourceActionLink'
import type { SourceScreenLink } from '@/lib/league-links/sourceLinkResolver'
import type { CrossLeagueValueAction } from '@/lib/core-app/crossLeagueValueActions'
import {
  RosterPlayerRow,
  positionGlyph,
  positionTone,
  StockMark,
  TradeAssetPicker,
  type PickedAsset,
  rosterPlayerAsset,
} from '@/components/core-app/screens/TradeAssetPicker'
import { FIRST_ROUND_IN_MARKET_UNITS, pickValueByOverall } from '@/lib/pick-curve'
import { readPickPreviewValue } from '@/lib/trade-value-console/pickPreview'
import { analysisUnpricedReason, pricedOnAnalysisReason } from '@/lib/trade-value/unpricedReason'
/*
 * ⚠ THE SAME RESOLVER THE PICKER USES, DELIBERATELY. This repo already carries FIVE
 * team-logo functions (`getTeamLogo`, three separate `getTeamLogoUrl`s, and
 * `getTeamLogoCandidates`); a sixth spelling of the rule is the last thing it needs. The
 * picker calls this one, so the logo beside a player in the builder is the same asset as
 * the logo beside him in the list he was picked from.
 */
import { teamLogoUrl } from '@/lib/core-app/teamLogo'
import { TradeInbox } from '@/components/core-app/screens/TradeInbox'
import { TradeProposePanel } from '@/components/core-app/screens/TradeProposePanel'
import { GenericTradeAnalyzer } from '@/components/core-app/screens/GenericTradeAnalyzer'
import { useLeagueRosters } from '@/components/core-app/screens/useLeagueRosters'
import { TeamTradeBlock } from '@/components/core-app/screens/TeamTradeBlock'
import { TradeCenterPanel } from '@/components/core-app/screens/TradeCenterPanel'
import { GroupedRosterRows } from '@/components/trades/TradeParts'
import { ProposeTradeModal } from '@/app/league/[leagueId]/tabs/ProposeTradeModal'
import { PirateTradeBlock } from '@/components/pirate/PirateTradeBlock'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { ProposeTradeFlow, ProposeTradeLaunch } from '@/components/core-app/screens/ProposeTradeFlow'
import { useMessages } from '@/components/i18n/useMessages'
import { tradePartnerSelectMessages } from '@/lib/core-app/messages/tradeCenterPanel'
import { COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { TradeFinderPanel } from '@/components/core-app/screens/TradeFinderPanel'
import { InjuryTradeOptions } from '@/components/trades/InjuryTradeOptions'
import type { TradeOption } from '@/components/trades/TradeOptionsPanel'
import { TradeLeagueStrip, type StripLeague } from '@/components/core-app/screens/TradeLeagueStrip'
import { TradeAssetSheet, usePhoneViewport } from '@/components/core-app/screens/TradeAssetSheet'
import {
  TradePartnerSuggestions,
  suggestionToPickedAssets,
  counterIdeaToPickedAssets,
} from '@/components/core-app/screens/TradePartnerSuggestions'
import type { TradeCounterIdea, TradeCounterPlan } from '@/lib/decision-os/trade/tradeAdvice'
import type { PartnerRecommendation } from '@/lib/trade-intel/partnerRanking'
import { RebuildPlanCard } from '@/components/core-app/screens/RebuildPlanCard'
import { CoreDepthGate, CoreDepthLock, FreeUntilNote } from '@/components/core-app/CoreDepthLock'
import { TradeReviewLink } from '@/components/monetization/TradeReviewLink'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import { coreDepthLockCopy, lockSubjectText } from '@/lib/core-app/coreDepthLockCopy'
import { coreLang } from '@/lib/core-app/messages/coreLocale'
import type { CoreDepthAccess } from '@/lib/core-app/coreDepthAccess'
import { TradeCompetitiveEdge, type TradeEdgeState } from '@/components/core-app/screens/TradeCompetitiveEdge'
import { LeagueTypeGradeNote } from '@/components/league/LeagueTypeGradeNote'
import { TradeEvidencePanel } from './TradeEvidencePanel'
import { TradeMarketEvidence } from './TradeMarketEvidence'
import { TradeDecisionSummary } from './TradeDecisionSummary'
import { TradePackageCost } from './TradePackageCost'
import { counterDecision } from '@/lib/decision-os/trade/decisionSummary'
import { tradeVisualCopy } from '@/lib/core-app/tradeVisualCopy'
import { useTradeVisualCopy } from './useTradeVisualCopy'
import { TradeTranslationStatus } from './TradeTranslationStatus'
import { getIntlLocale as tradeIntlLocale } from '@/lib/i18n/constants'
import { TradeEvaluationReceipt } from './TradeEvaluationReceipt'
import { TopicTip } from '@/components/core-app/TopicTip'
import { TradePartnerEvidence } from './TradePartnerEvidence'
import { TradeValueChart, LineupImpactChart } from './TradeImpactCharts'
import { TradeAdvicePanel } from '@/components/trades/TradeAdvicePanel'
import type { TradeAdvice } from '@/lib/decision-os/trade/tradeAdvice'
import { TradeReaction, TradeReactionSettings } from './TradeReactions'
import { usePlayerCard } from '../player-card/PlayerCardProvider'
import { matchOfferToRosters, screenshotDraftNote, screenshotLoadedLine } from '@/lib/trade-screenshot/matchOffer'
import { matchMultiTeamOffer, offerTeamCount, type MultiOfferRefusal } from '@/lib/trade-screenshot/matchMultiOffer'
import { MultiTeamTradeBuilder } from '@/components/core-app/screens/MultiTeamTradeBuilder'
import { multiTeamTradeMessages } from '@/lib/core-app/messages/multiTeamTrade'
import type { MultiAsset } from '@/lib/trade-intel/multiTeamGrade'
import type { OfferRead } from '@/lib/trade-screenshot/offerRead'
import { managerNameBesideLabel } from '@/lib/trade-screenshot/managerHandles'
import { tradeExplainPrompt } from '@/lib/core-app/tradeExplainPrompt'
import { shareCardImage } from '@/components/decide/shareCard'
import type { ProposalCardInput } from '@/lib/share/proposalCard'
import '@/components/core-app/af-core.css'
import '@/components/core-app/af-trade-center.css'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { tradeCenterMessages } from '@/lib/core-app/messages/tradeCenter'
import { PickTradeDeadlineChip, useTradeDeadlineCountdownText } from '@/components/core-app/TradeDeadlineCountdown'
import { tradesLeagueHeadline } from '@/lib/core-app/tradesLeagueGuide'
import { tradesLeagueGuideMessages } from '@/lib/core-app/messages/tradesLeagueGuide'
import { platformLabel } from '@/lib/core-app/platformLinks'
import type { TradeDeadlineCountdown } from '@/lib/trade-deadline/tradeDeadlineCountdown'
import type { PickTradeDeadlineView } from '@/lib/trade-deadline/pickTradeDeadline'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { FallbackImg } from '@/components/core-app/FallbackImg'
import { initialsFor } from '@/lib/draft-room/classify-avatar-source'
import { isBlockingFormatNote } from '@/lib/trade-intel/formatNoteBlocking'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { DynastyPickCapitalPanel, pickDealKey } from './DynastyPickCapitalPanel'
import { TradeMarketMovers } from '@/components/trade-market/TradeMarketMovers'
import { ImportOtherLeaguesCard } from '@/components/import-nudge/ImportOtherLeaguesCard'

/**
 * Screen 36a — Trade Center.
 *
 * Build a deal, get the fairness verdict, and see the advisory context beside
 * it. Replaces the fragmented trade-analyzer / evaluator / finder surfaces with
 * one page.
 *
 * ⚠ THE THREE STATES ARE ORGANIC, NOT A PREVIEW SWITCHER. The design ships a
 * five-way state toggle so a reviewer can see every layout; in production those
 * are situations the same page falls into on its own — a normal analysis, a
 * degraded one, and a format that forbids the deal outright. The switcher is
 * deliberately not reimplemented.
 *
 * ⚠ MULTI-TEAM AND CROSS-PLATFORM ARE NOT BUILT. The handoff is explicit that
 * neither has backing schema: 3+ teams needs the two-sided
 * `sideGive`/`sideGet` input replaced with a per-team shape AND a real answer
 * for how fairness generalises past two sides, and a linked deal needs a
 * `LinkedTradeProposal` record with a status machine, because no platform can
 * enforce the other leg. Rendering either now would be a UI promising a
 * transaction the system cannot make.
 *
 * ⚠ NO NEW API ROUTE. This posts to the existing `/api/trade-value/analyze`.
 * The repo sits at the platform's route ceiling and a page is not worth one.
 *
 * VISUAL UPGRADE (design-refs/trade-center-handoff, Core artboard): a
 * cross-league offers strip above the context bar, platform marks wherever a
 * league is named, a league-aware asset legend, position colour on the position
 * token, a value-balance rail under the builder, the verdict as the hero with
 * a two-ended balance track, and the contender / rebuilder reads the engine
 * already returned but this page never rendered.
 */

/** Asset vocabulary the legend documents, per the handoff. */
const ASSET_TYPES: Array<{ key: string; label: string; glyph: string; color: string }> = [
  { key: 'player', label: 'Player · any position, incl. IDP', glyph: 'P', color: '#22d3ee' },
  { key: 'pick', label: 'Pick', glyph: 'D', color: '#8f97bd' },
  { key: 'faab', label: 'FAAB', glyph: '$', color: '#34d399' },
]

/**
 * Only show asset classes supported by this builder for the known league type.
 * Specialty assets stay hidden until the picker and evaluator support them.
 */
function assetTypesFor(leagueType: string | null | undefined): { types: typeof ASSET_TYPES; scoped: boolean } {
  const type = (leagueType ?? '').toLowerCase()
  if (!type) return { types: ASSET_TYPES, scoped: false }

  const keys = new Set<string>(['player', 'faab'])
  /* Picks exist only where there is a future draft to send them into. */
  if (type === 'dynasty' || type === 'keeper') keys.add('pick')
  return { types: ASSET_TYPES.filter((a) => keys.has(a.key)), scoped: true }
}

type Line = {
  name: string
  position?: string | null
  team?: string | null
  marketValue?: number | null
  pricedSource?: string | null
  /** Why `marketValue` is null, in the words printed under the row; absent when priced. */
  unpricedWhy?: string | null
  /** Absent for a searched player, a pick and FAAB — the glyph covers all three. */
  imageUrl?: string | null
  teamLogoUrl?: string | null
  seasonStatsSummary?: string[]
  sport?: string | null
  /**
   * ⚠ A PICK HAS NO STOCK AND THAT IS NOT AN OVERSIGHT. `PlayerValueSnapshot` holds players only,
   * and a pick's price comes from a static curve whose anchor is not re-solved on a schedule, so
   * there is no thirty-day movement to report. It renders nothing rather than a fabricated `flat`.
   */
  stock?: 'up' | 'down' | 'flat' | null
  stockDelta?: number | null
  /** `form` outside the NFL: the arrow is recent games, not market value (rosters route, 2026-11-30). */
  stockBasis?: 'market' | 'form'
  stockForm?: { recentPerGame: number; earlierPerGame: number; games: number } | null
  /**
   * After an analysis: `marketValue` moved by this league's scoring and your roster need — the
   * number the grade is taken on (Guap, 2026-09-24). Absent before analysis, when every row is the
   * plain market value; null when the line is unpriced.
   */
  leagueValue?: number | null
  /** What moved `marketValue` to `leagueValue`, each with its reason. */
  adjustments?: ValueAdjustment[]
  /** AllFantasy's own weekly projection under this league's scoring. Display only — never graded. */
  afProjection?: number | null
}

type ValueAdjustment = { kind: 'scoring' | 'need'; factor: number; reason: string }

/**
 * One line of the analysis echo.
 *
 * 🛑 `unpriced` MEANS `marketValue` IS A PLACEHOLDER 0, AND IT WAS BEING SHOWN. The engine's
 * pricer returns 0 with this flag when it finds nothing at all; the builder took the 0 as a price,
 * so a team defense read "0" after Analyze — and was not counted as unpriced.
 */
/**
 * The crest beside a trade line, from the same helper the asset picker uses, so a player carries
 * the same badge in the list he was picked from and in the deal.
 *
 * ⚠ THE SAFE HELPER, NOT THE GUESSING RESOLVER. That one built an ESPN path for any abbreviation,
 * so every free agent ("FA") drew a broken image beside his name. A line from the engine carries
 * its sport; one that does not is read as NFL, which can now only cost a crest, never break one.
 */
function crestFor(l: Line): string | null {
  return l.teamLogoUrl ?? teamLogoUrl(l.sport ?? 'NFL', l.team ?? null)
}

type EngineLine = Line & {
  playerId?: string | null
  enrichmentPlayerId?: string | null
  unpriced?: boolean
  sport?: string | null
  valueAdjustments?: ValueAdjustment[]
}

function playerEngineLine(asset: Extract<PickedAsset, { kind: 'player' }>, lines: EngineLine[]) {
  const compatible = lines.filter(line => valuePositionsAgree(asset.position, line.position))
  const sleeperId = asset.providerIdentity?.provider === 'sleeper' ? asset.providerIdentity.id : null
  const exact = compatible.filter(line =>
    (asset.playerId && line.playerId === asset.playerId) ||
    (sleeperId && line.enrichmentPlayerId === sleeperId),
  )
  if (exact.length) return exact.length === 1 ? exact[0] : undefined
  // Older responses have no IDs. A unique compatible name on this side is safe;
  // a conflicting verified provider ID must never fall through to a name.
  const named = compatible.filter(line => line.name.toLowerCase() === asset.name.toLowerCase() &&
    !(sleeperId && line.enrichmentPlayerId && line.enrichmentPlayerId !== sleeperId))
  return named.length === 1 ? named[0] : undefined
}

type AnalyzeResult = {
  visualImpact?: import('@/lib/decision-os/trade/loadVisualImpact').VisualImpactResult | null
  lastUpdated?: string
  tradeAdvice?: TradeAdvice
  evaluationReceipt?: ({ status: 'saved' } & import('@/lib/decision-os/trade/evaluationReceipt').SavedTradeEvaluation) | { status: 'unavailable' } | null
  salaryCap?: import('@/lib/trade-value-console/proposalCap').ProposalCapResult
  counterOffers?: import('@/lib/trade-value-console/counterOffers').EvaluatedCounterOffer[]
  labels?: { fairnessLabel?: string; confidenceLabel?: string }
  fairnessScore?: number | null
  confidenceScore?: number | null
  percentDiff?: number
  degraded?: boolean
  dataGaps?: string[]
  giveTotal?: number
  getTotal?: number
  /** What the grade is priced in; see `lib/trade-value-console/types.ts`. */
  valueBasis?: {
    graded: 'league' | 'market'
    label: string
    scoringAdjusted: boolean
    needAdjusted: boolean
    needGap: string | null
  }
  /** THE grade — the same object every other trade surface shows for this deal. */
  grade?: TradeGradeView
  players?: { give: EngineLine[]; get: EngineLine[] }
  byeNotes?: string[]
  needNotes?: string[]
  leverageNotes?: string[]
  postureNotes?: string[]
  pickNotes?: string[]
  scaleNotes?: string[]
  formatNotes?: string[]
  tradeIntelligence?: {
    whoWinsNow?: string
    whoWinsLongTerm?: string
    contenderRecommendation?: string
    rebuilderRecommendation?: string
    tradeWarnings?: string[]
    rebalanceSuggestions?: string[]
    alternateTargets?: Array<{ name: string; marketValue: number; position: string | null }>
    alternateTargetsNote?: string
    why?: string
  }
  /** The partner's own trade record, bound to this deal — present only for a viewer whose plan has it. */
  competitiveEdge?: TradeEdgeState
}

/**
 * ⚠ AN UNPRICED ASSET IS AN EM DASH, NEVER A ZERO. A defender the market feed
 * cannot price is not worthless, and rendering 0 would say he is.
 */
function money(v: number | null | undefined): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString(getAppIntlLocale()) : '—'
}

/** A reason is written to sit mid-sentence; on its own line it starts with a capital. */
const asSentence = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)

/**
 * The value a row is counted at: the league value once an analysis has priced it, the market value
 * before. One rule for every total on the page, so the totals always add up to the grade beside them.
 */
function valueOf(l: Line): number | null | undefined {
  return l.leagueValue !== undefined ? l.leagueValue : l.marketValue
}

/**
 * AllFantasy's weekly projection summed over one side — the points that side moves THIS WEEK, beside
 * the value total. Display only: the verdict never reads it. Null when no line on the side has one,
 * so a side of picks and FAAB reads as absent rather than as a confident 0.0.
 */
function afWeekTotal(lines: Line[]): number | null {
  const pts = lines.map((l) => l.afProjection).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  if (pts.length === 0) return null
  return Math.round(pts.reduce((a, b) => a + b, 0) * 10) / 10
}

/** Sum that ignores unpriced lines rather than treating them as zero; null when nothing on the side is priced. */
function pricedTotal(lines: Line[]): number | null {
  const priced = lines
    .map(valueOf)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  return priced.length === 0 ? null : priced.reduce((a, b) => a + b, 0)
}

/** "+18%" / "−4%" for a factor. */
function pctOf(factor: number): string {
  const pct = Math.round((factor - 1) * 100)
  return `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`
}

/**
 * How far this league moved a row off its market price, beside the price it moved to. Nothing
 * when it did not move. The reasons are listed in text under the verdict — this is only the marker,
 * so no fact on the page depends on a hover a phone cannot do.
 */
function LeagueMove({ line }: { line: Line }) {
  const { language } = useOptionalLanguage()
  const copy = (value:string) => tradeVisualCopy(value,language)
  const league = line.leagueValue
  const market = line.marketValue
  if (league == null || market == null || market === 0 || league === market) return null
  return (
    <span className="af-tc-league-move" data-dir={league > market ? 'up' : 'down'}>
      {pctOf(league / market)}
      <small>{copy("base ")}{money(market)}</small>
    </span>
  )
}

function unpricedCount(lines: Line[]): number {
  return lines.filter((l) => l.marketValue == null).length
}

/** A line's asset class, read off the position the builder stamps on it. */
function kindOf(line: Line): 'player' | 'pick' | 'faab' {
  return line.position === 'PICK' ? 'pick' : line.position === 'FAAB' ? 'faab' : 'player'
}

function glyphFor(line: Line): { glyph: string; color: string } {
  const t = ASSET_TYPES.find((a) => a.key === kindOf(line)) ?? ASSET_TYPES[0]!
  return { glyph: t.glyph, color: t.color }
}

const NOTE_GROUPS: Array<{ key: keyof AnalyzeResult; tone: string; title: string }> = [
  /* Format notes lead the page as a banner when they BLOCK the deal; when they
     only describe it (a zombie league's trading rules) they are context. */
  { key: 'formatNotes', tone: 'format', title: 'Format' },
  { key: 'scaleNotes', tone: 'scale', title: 'League & roster shape' },
  { key: 'postureNotes', tone: 'posture', title: 'Where each side stands' },
  { key: 'pickNotes', tone: 'pick', title: 'What these picks really are' },
  { key: 'leverageNotes', tone: 'leverage', title: 'Your leverage' },
  { key: 'needNotes', tone: 'need', title: "What it's worth to you" },
  { key: 'byeNotes', tone: 'bye', title: 'Bye-week collisions' },
]

/** "NFL · 18 teams" → 18. The strip's meta is display text, so anything unreadable is null, never a guess. */
function teamCountFromMeta(meta: string | null | undefined): number | null {
  const match = /(\d+)\s+teams?\b/i.exec(meta ?? '')
  return match ? Number(match[1]) : null
}

/** "NFL · 18 teams" → "NFL", only when the first token is a sport this app grades. */
function sportFromMeta(meta: string | null | undefined): string | null {
  const first = (meta ?? '').split('·')[0]?.trim().toUpperCase() ?? ''
  return ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'].includes(first) ? first : null
}

/**
 * The league trade evaluator on its own: a league picker, then that league's builder with Team A as
 * you and Team B a manager dropdown — or, for an offer from somewhere AllFantasy cannot see, the
 * no-league analyzer. The Trades hub renders it in its evaluator section; Home renders it inside a
 * folded card (HomeTradeEvaluatorCard). One component, so the two cannot drift apart.
 */
export function LeagueTradeEvaluator(props: {
  leagues: StripLeague[]
  viewerId?: string | null
  /** The trades guide: say, in one line, how to grade an offer Sleeper has not shared yet. */
  offerHint?: boolean
}) {
  const guide = useMessages(tradesGuideMessages)
  const language = useOptionalLanguage().language
  const copy = (value: string) => tradeVisualCopy(coreUiCopy(value, language), language)
  /*
   * The evaluator's league. Defaults to the first connected league, so Team A — your roster and
   * picks there — is on screen without a click. OUTSIDE is the no-league analyzer, kept for an offer
   * from somewhere AllFantasy cannot see.
   */
  const OUTSIDE = 'outside'
  const results = useLeagueResults(props.leagues.map(l => l.id))
  const [evalLeagueId, setEvalLeagueId] = useState<string>(props.leagues[0]?.id ?? OUTSIDE)
  const evalLeague = props.leagues.find((league) => league.id === evalLeagueId) ?? null
  return (
    <>
      <label className="af-tc-hub-league-select">
        <span>{copy('League')}</span>
        <select value={evalLeagueId} onChange={(event) => setEvalLeagueId(event.target.value)}>
          {props.leagues.map((league) => (
            <option key={league.id} value={league.id}>
              {league.name}{results.has(league.id) ? ' · ' + results.get(league.id)?.label : ''}{league.meta ? ` · ${league.meta}` : ''}
            </option>
          ))}
          <option value={OUTSIDE}>{copy('Outside offer — no league')}</option>
        </select>
      </label>
      {evalLeague ? (
        <>
          <p className="af-tc-row-sub">{copy('Team A is your roster and picks in this league. Choose the manager for Team B.')}</p>
          {/*
            Replaces the long "Trade offers still waiting in Sleeper" box on the all-leagues page with the
            one thing it was for: Sleeper shares a trade only once accepted, so a pending offer is graded
            from a screenshot (SleeperOffersNotice, `?enter=offer`).
          */}
          {props.offerHint && evalLeague.platform.toLowerCase() === 'sleeper' ? (
            <p className="af-tg-hint">
              {guide.sleeperHint}{' '}
              <Link href={sleeperOfferEntryHref(evalLeague.id)}>{guide.sleeperHintLink}</Link>
            </p>
          ) : null}
          {/*
            The league's own Trade Center builder, keyed by league so switching leagues starts a
            clean deal instead of carrying one team's players into another league.
          */}
          <TradeCenter
            key={evalLeague.id}
            embedded
            viewerId={props.viewerId}
            league={{ id: evalLeague.id, name: evalLeague.name, format: null, teamCount: teamCountFromMeta(evalLeague.meta) }}
            platform={evalLeague.platform}
            sport={sportFromMeta(evalLeague.meta)}
          />
        </>
      ) : (
        <GenericTradeAnalyzer viewerId={props.viewerId} />
      )}
    </>
  )
}

/** One headline chip, the same markup and tones as the home, week and live guides. */
function TradesChipView({ chip, guide }: { chip: TradesChip; guide: (typeof tradesGuideMessages)['en'] }) {
  const label =
    chip.key === 'offers' ? guide.chipOffers : chip.key === 'new' ? guide.chipNew : chip.key === 'deadlines' ? guide.chipDeadlines : guide.chipOpen
  // af-hg tones: warn = red, info = accent, ok = muted.
  const tone = chip.tone === 'bad' ? 'warn' : chip.tone === 'plain' ? 'ok' : 'info'
  const body = (
    <>
      <b>{chip.value}</b>
      <span>{label}</span>
    </>
  )
  return chip.href ? (
    <a className="af-hg-chip" data-tone={tone} data-chip={chip.key} href={chip.href}>
      {body}
    </a>
  ) : (
    <span className="af-hg-chip af-tg-chip" data-tone={tone} data-chip={chip.key}>
      {body}
    </span>
  )
}

/**
 * The all-leagues Trades page (2026-11-13, owner: "simplify and make sure that users know what it's
 * supposed to be used for"). It used to open on sixteen "None visible" offer tiles, then a full builder,
 * then the market, then a second "Trades" page title, then an 82-league grid. Now, in the order a
 * manager needs it:
 *
 *   1. one headline (offers waiting › new trades › quiet week) and up to four chips
 *   2. offers waiting — a tile only for a league that has one, a plain line otherwise
 *   3. Check a trade — the builder, with the Sleeper screenshot route said in one line
 *   4. Trades in your leagues — TradesBoard `embedded` (no second h1)
 *   5. Who's rising and falling — the market, below your own leagues
 *   6. All your leagues — the grid, folded
 */
/** How many leagues the switcher lists before "Show all". */
export const SWITCH_LIST_PREVIEW = 12

/**
 * Switch league, as a list (2026-11-13): one line per league — its name and what it is — and a link to
 * its Trades tab. The page you are on is marked, not linked.
 */
export function TradeLeagueSwitchList({ leagues, activeLeagueId }: { leagues: StripLeague[]; activeLeagueId: string | null }) {
  const lg = useMessages(tradesLeagueGuideMessages)
  const { copy } = useTradeVisualCopy()
  const [all, setAll] = useState(false)
  const shown = all ? leagues : leagues.slice(0, SWITCH_LIST_PREVIEW)
  return (
    <div className="af-tlg-switch">
      <ul className="af-tlg-switch-list">
        {shown.map((l) => {
          const active = l.id === activeLeagueId
          const body = (
            <>
              <span className="af-tc-mark af-platform" data-platform={l.platform.toLowerCase()} aria-hidden>
                {copy(l.mark)}
              </span>
              <span className="af-tlg-switch-name">{l.name}</span><LeagueProgress id={l.id} />
              {l.meta ? <span className="af-tlg-switch-meta">{copy(l.meta)}</span> : null}
              {active ? <span className="af-tlg-switch-here">{lg.current}</span> : null}
            </>
          )
          return (
            <li key={l.id}>
              {active ? (
                <span className="af-tlg-switch-row" aria-current="page">{body}</span>
              ) : (
                <Link className="af-tlg-switch-row" href={`/core/trades?league=${encodeURIComponent(l.id)}`}>{body}</Link>
              )}
            </li>
          )
        })}
      </ul>
      {leagues.length > SWITCH_LIST_PREVIEW && !all ? (
        <button type="button" className="af-tlg-switch-more" onClick={() => setAll(true)}>
          {lg.showAllLeagues(leagues.length)}
        </button>
      ) : null}
    </div>
  )
}

function AllLeaguesTradeHub(props: {
  leagues: StripLeague[]
  valueActions: CrossLeagueValueAction[]
  board?: ReactNode
  /** The same TradesBoard data the board renders — the headline and chips are read from it. */
  boardData?: TradesBoardData | null
  viewerId?: string | null
}) {
  const language = useOptionalLanguage().language
  const copy = (value: string) => tradeVisualCopy(coreUiCopy(value, language), language)
  const guide = useMessages(tradesGuideMessages)
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const visibleLeagues = needle
    ? props.leagues.filter((league) => `${league.name} ${league.platform} ${league.meta ?? ''}`.toLowerCase().includes(needle))
    : props.leagues
  const summary = summarizeTrades(props.boardData)
  const head = tradesHeadline(summary)
  const chips = tradesChips(summary)
  const title =
    head.kind === 'offers'
      ? guide.headOffers(head.n)
      : head.kind === 'new'
        ? guide.headNew(head.n)
        : head.kind === 'quiet'
          ? guide.headQuiet
          : guide.headUnknown

  return (
    <div className="af-tc af-tc--hub af-tg">
      <section className="af-hg-head af-tg-head" aria-labelledby="af-tg-h1">
        <PageHeader
          className="af-tc-head af-tc-hub-head"
          eyebrowClassName="af-hg-eyebrow"
          titleClassName="af-hg-title"
          // Not `af-tc-lede`: that class is hidden under 720px, and this line is what the page is for.
          subClassName="af-hg-intro"
          eyebrow={guide.eyebrow(props.leagues.length)}
          title={<span id="af-tg-h1">{title}</span>}
          /* No intro sentence (2026-11-24, the simplify pass): the headline and the chips say what this week holds. */
        />
        {chips.length > 0 ? (
          <ul className="af-hg-chips">
            {chips.map((chip) => (
              <li key={chip.key}>
                <TradesChipView chip={chip} guide={guide} />
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <TradeLeagueStrip leagues={props.leagues} activeLeagueId={null} waitingOnly />

      {/*
        Closed until tapped (2026-11-24, the simplify pass): the full trade builder was ~950px open on a phone
        on every visit, ahead of the trades in your leagues. Its title and sub-line are the summary; the
        builder and its lesson are inside, unchanged.
      */}
      <section className="af-tc-hub-evaluator af-tg-check" aria-labelledby="af-tg-check-h">
        <details className="af-tg-checkfold" data-testid="trades-check-fold">
          <summary className="af-tg-sec-head">
            <h2 id="af-tg-check-h">{guide.checkTitle}</h2>
            <p>{guide.checkSub}</p>
          </summary>
          <LeagueTradeEvaluator leagues={props.leagues} viewerId={props.viewerId} offerHint />
          <WhyFold label={guide.why}>{guide.checkTeach}</WhyFold>
        </details>
      </section>

      {props.board ? <div className="af-tc-hub-board">{props.board}</div> : null}

      {props.valueActions.length > 0 ? (
        <section className="af-tc-hub-actions">
          <div className="af-tc-hub-section-head">
            <div>
              <div className="af-label">{copy('Market moves affecting your teams')}</div>
              <h2>{copy('Turn value changes into actions')}</h2>
            </div>
            <span>{props.valueActions.length} {copy('players moved')}</span>
          </div>
          <div className="af-tc-value-action-list">
            {props.valueActions.slice(0, 6).map((player) => (
              <article key={player.playerId} className="af-tc-value-action" data-direction={player.stock}>
                {player.imageUrl ? <FallbackImg src={player.imageUrl} alt="" width={32} height={32} fallback={<span className="af-tc-glyph">{initialsFor(player.name)}</span>} /> : <span className="af-tc-glyph">{initialsFor(player.name)}</span>}
                <div>
                  <strong>{player.name}</strong>
                  <span>{player.position ?? copy('Player')}{copy(" · ")}{copy(player.stock === 'up' ? 'up' : 'down')} {money(Math.abs(player.stockDelta ?? 0))} {copy('over 30 days')}</span>
                  <span className="af-tc-value-leagues">
                    {player.affectedLeagues.map((league, index) => (
                      <span key={league.id}>{index > 0 ? ' · ' : ''}<Link href={`/core/trades?league=${encodeURIComponent(league.id)}`}>{league.name}</Link></span>
                    ))}
                  </span>
                </div>
                <b>{player.advice}</b>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {/* Your leagues were listed three times (the offer tiles, the builder's picker and this grid); the grid folds. */}
      {/*
        2026-11-20 — that fold is now the page's one "More detail" (MoreDetail.tsx), same class, its old
        summary as the `note`. The market board ("Who's rising and falling") is about every player, not
        your teams, so it moved in here unchanged; the offers board, the evaluator and your value moves
        stay on screen.
      */}
      <MoreDetail
        className="af-tc-hub-leagues af-tg-all"
        note={<><b>{guide.allLeagues(props.leagues.length)}</b> · {guide.allLeaguesSub}</>}
        testId="trades-hub-more"
      >
        <section className="af-tg-market" aria-label={guide.marketTitle}>
          <TradeMarketMovers limit={5} heading={guide.marketTitle} testId="trade-hub-market" />
          <WhyFold label={guide.why}>{guide.marketTeach}</WhyFold>
        </section>
        <label className="af-tc-hub-search">
          <span className="af-sr-only">{copy('Search leagues')}</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={copy('Search league or platform')} />
        </label>
        <div className="af-tc-hub-league-grid">
          {visibleLeagues.map((league) => (
            <Link key={league.id} href={`/core/trades?league=${encodeURIComponent(league.id)}`} className="af-tc-hub-league">
              <span className="af-tc-mark af-platform" data-platform={league.platform.toLowerCase()} aria-hidden>{league.mark}</span>
              <span><strong>{league.name}</strong><LeagueProgress id={league.id} /><small>{league.platform}{league.meta ? ` · ${league.meta}` : ''}</small>{league.syncAge === 'over-day' ? <small>{copy("Last sync over 24 hours ago")}</small> : null}{league.syncAge === 'unknown' ? <small>{copy("Sync time unavailable")}</small> : null}</span>
              <b aria-hidden>{copy("→")}</b>
            </Link>
          ))}
        </div>
        {visibleLeagues.length === 0 ? <p className="af-tc-timeline-empty">{copy('No connected league matches that search.')}</p> : null}
      </MoreDetail>
    </div>
  )
}

/**
 * Into the shape `TradeConsoleAnalyzeInput` accepts.
 *
 * ⚠ A PLAYER WITHOUT AN ID GOES BY NAME, which is what the engine's own schema
 * allows — the FantasyCalc search path returns no id, so requiring one would
 * make the most common search result unusable.
 */
/**
 * ── THE PHONE LAYOUT IS A CALCULATOR, NOT A WIZARD (2026-10-31) ─────────────────────────────────
 *
 * Guap, after building a deal on a phone: "clunky and complicated", with KeepTradeCut's calculator
 * as the bar. The four-step flow (Offers / Send / Get / Review) showed one side of the deal per tab
 * and put the inbox, drafts and partner ideas ahead of the builder, so a manager scrolled past
 * seven blocks before adding a single player.
 *
 * Now both sides are on screen together — "You get" above "You send" on a phone — under a sticky
 * balance bar that grades the deal, and everything that is not the deal folds into two
 * disclosures below the builder. Desktop takes the same order with its existing two-card layout.
 */

/**
 * Can the verdict value this asset?
 *
 * 🛑 A PICK WITH NO ROUND CANNOT, AND IT USED TO BE VALUED AS A FIRST-ROUNDER. The picker has to
 * give every pick a round to build the asset (`round: p.round ?? 1`), and `toInput` sent that
 * default to the analysis — so the verdict priced the pick as a 1st while its own row, since
 * item #5, said "Unpriced". The pick stays in the deal, and in a proposal (which names it by id,
 * not by round); only the valuation leaves it out.
 *
 * ⚠ MEASURED 2026-09-17: NO REAL TRADE HITS THIS TODAY. 0 of 290 staging leagues list a roster
 * pick at all — `Roster.playerData.draftPicks` holds drafted PLAYERS in manual leagues, and real
 * picks live in `future_draft_picks`, whose `round` is NOT NULL. This keeps the verdict and the row
 * agreeing for the first pick that does arrive without a round.
 */
export function valuedByVerdict(a: PickedAsset): boolean {
  return !(a.kind === 'pick' && a.unpricedReason?.code === 'pick_without_round')
}

function toInput(a: PickedAsset) {
  if (a.kind === 'player') {
    return {
      kind: 'player' as const,
      ...(a.playerId ? { playerId: a.playerId } : {}),
      ...(a.providerIdentity ? { providerIdentity: a.providerIdentity } : {}),
      name: a.name,
      ...(a.sportHint ? { sportHint: a.sportHint } : {}),
    }
  }
  if (a.kind === 'pick') {
    return { kind: 'pick' as const, year: a.year, round: a.round, label: a.label }
  }
  return { kind: 'faab' as const, amount: a.amount }
}

/**
 * `completedHistory` as a list, whether the caller passed one or a promise of one.
 *
 * ⚠ RESOLVED INTO STATE, NOT `use()`d. Suspending on it would hold the whole Trade Center — header,
 * builder and all — behind the one read it was split out to stop waiting for. Until a promise lands
 * the offers and timeline render without the imported rows (the timeline's own native rows are read
 * client-side regardless), and `ready` stays false so nothing decides "this trade is not in the
 * history" on a list that has not arrived. A rejected promise counts as an empty list.
 */
export function useCompletedHistory(
  source: readonly TradeRecord[] | PromiseLike<readonly TradeRecord[]> | undefined,
): { ready: boolean; list: readonly TradeRecord[] | undefined } {
  const pending = source != null && typeof (source as PromiseLike<unknown>).then === 'function'
  const [landed, setLanded] = useState<{ from: unknown; list: readonly TradeRecord[] } | null>(null)
  useEffect(() => {
    if (!pending) return
    let live = true
    Promise.resolve(source as PromiseLike<readonly TradeRecord[]>).then(
      (list) => { if (live) setLanded({ from: source, list }) },
      () => { if (live) setLanded({ from: source, list: [] }) },
    )
    return () => { live = false }
  }, [source, pending])
  if (!pending) return { ready: true, list: source as readonly TradeRecord[] | undefined }
  return landed && landed.from === source ? { ready: true, list: landed.list } : { ready: false, list: undefined }
}

export function TradeCenter(props: {
  comparison?: ComparisonIntent | null
  /** Authenticated account identity, supplied by the server for device draft isolation. */
  viewerId?: string | null
  league: { id: string; name: string; format: string | null; teamCount: number | null } | null
  /** Opponent label, when the caller knows one. */
  opponentLabel?: string | null
  deadlineLabel?: string | null
  /** The import snapshot's deadline week — the headline's fallback when there is no countdown verdict. */
  deadlineWeek?: number | null
  /** The enforced deadline as a countdown ("Trade deadline in 3d 4h" / "Trades closed"). Wins over `deadlineLabel`. */
  deadlineCountdown?: TradeDeadlineCountdown | null
  /** A dynasty league's separate rule for pick-only trades; null when pick trades follow the deadline. */
  pickTradeDeadline?: PickTradeDeadlineView | null
  /** Source platform id (sleeper, espn, …) — drives the platform marks. */
  platform?: string | null
  pirate?: boolean
  leagueSettings?: unknown
  /** Resolved league type key (redraft, dynasty, keeper, …) — scopes the asset legend. */
  leagueType?: string | null
  /**
   * A dynasty league (lib/core-app/coreShellDynasty.ts — the rule the shell's gold identity uses).
   * Shows "Your draft capital" above the builder (DynastyPickCapitalPanel.tsx). Absent: nothing.
   */
  dynasty?: boolean
  sport?: string | null
  /** Raw `League.leagueVariant` (zombie, survivor, …) — adds that format's asset classes. */
  leagueVariant?: string | null
  /** Every connected league, for the cross-league offers strip. Omit to hide the strip. */
  leagues?: StripLeague[] | null
  /** Portfolio-wide value changes, already scoped to rosters owned by this manager. */
  valueActions?: CrossLeagueValueAction[] | null
  board?: ReactNode
  /** All-leagues only: the TradesBoard data behind `board`, for the guide's headline and chips. */
  boardData?: TradesBoardData | null
  /**
   * Where to actually send the finished trade — the platform's own trade page.
   * Null for a native league, or when the resolver could not verify a host.
   */
  sourceLink?: SourceScreenLink | null
  /**
   * Trade depth (AF Pro): the breakdown under the verdict, who to trade with, and the finder.
   * The routes withhold that data from a locked viewer; this decides what is drawn. Null renders
   * everything, as before.
   */
  depthAccess?: CoreDepthAccess | null
  /**
   * The league's trade history (the `Trades` screen), rendered after the builder. Passed in rather
   * than rendered beside this component so it can belong to the phone's Offers step instead of
   * trailing every step.
   */
  history?: ReactNode
  /**
   * League activity — adds, drops and claims — streamed under the history (2026-11-14). It is what the
   * Moves tab had that Trades did not; Moves is gone and /core/moves lands here (next.config.js).
   */
  activity?: ReactNode
  /**
   * The league's completed Sleeper trades, merged into the offers fold and the timeline. A promise
   * when the page streams them (`/core/trades`: the history read is the slow one, so the Trade Center
   * paints without it and merges them in when they land); a list when the caller already has them.
   */
  completedHistory?: readonly TradeRecord[] | PromiseLike<readonly TradeRecord[]>
  /**
   * Competitive Edge (AF Pro and the War Room plan): the chosen partner's own trade record, bound to
   * the deal. Its own depth — a War Room plan holder has it without the breakdown above.
   */
  edgeAccess?: CoreDepthAccess | null
  /**
   * Open straight into "Grade a Sleeper offer" — the link on the Sleeper offers notice
   * (`components/trades/SleeperOffersNotice.tsx`, `?enter=offer`). Applied once, on arrival.
   */
  startWithOfferEntry?: boolean
  /**
   * Rendered inside another page (the all-leagues hub's evaluator) rather than as the league's own
   * Trade Center. Drops what belongs to that page — its header and league line, the ranked partner
   * chips, trade ideas, offers and drafts, the proposal panels, value alerts, the trade list and the
   * finder — and keeps the deal: Team A, Team B, the balance, Analyze and the verdict.
   */
  embedded?: boolean
}) {
  const language = useOptionalLanguage().language
  const tcm = useMessages(tradeCenterMessages)
  const depthCopy = coreDepthLockCopy(language)
  const lg = useMessages(tradesLeagueGuideMessages)
  /* The live "Trade deadline in 3d 4h" text, for a deadline with a close time; the headline uses it as is. */
  const liveDeadline = useTradeDeadlineCountdownText(props.deadlineCountdown)
  const depthAccess = props.depthAccess ?? null
  const depthLocked = depthAccess?.unlocked === false
  const [result, setResult] = useState<AnalyzeResult | null>(null)
  const [analyzedAt, setAnalyzedAt] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /*
   * The deal under construction, which is the source of truth for what gets
   * analysed. The engine's echo of it (`result.players`) is used only for the
   * prices it resolved — a line the manager added must not disappear because
   * the feed could not price it.
   */
  const [giveAssets, setGiveAssets] = useState<PickedAsset[]>([])
  const [getAssets, setGetAssets] = useState<PickedAsset[]>([])
  const playerCard = usePlayerCard()
  function cardForTradePlayer(side: 'give' | 'get', index: number) {
    const asset = (side === 'give' ? giveAssets : getAssets)[index]
    if (!asset || asset.kind !== 'player') return null
    const line = playerEngineLine(asset, result?.players?.[side] ?? [])
    const sleeperId = asset.providerIdentity?.provider === 'sleeper' ? asset.providerIdentity.id : line?.enrichmentPlayerId
    const sport = asset.sportHint ?? props.sport ?? line?.sport ?? 'NFL'
    return sleeperId && String(sport).toUpperCase() === 'NFL' ? {sport:'NFL',sleeperId,name:asset.name,position:asset.position,leagueId:props.league?.id} : null
  }
  const [picking, setPicking] = useState<'give' | 'get' | null>(null)
  // Offers poll independently. Rebuilding the full route while editing can remount
  // this form and discard an unsaved proposal or its in-flight analysis.
  const editingProposal = busy || picking !== null || giveAssets.length > 0 || getAssets.length > 0
  useEffect(() => editingProposal ? claimRouteRefresh() : undefined, [editingProposal])
  // And no deploy reload while building: after a deploy the page reloads when it goes into the
  // background, which threw a half-built trade away the moment a manager checked another app.
  useEffect(() => editingProposal ? holdUnsavedWork() : undefined, [editingProposal])
  const [draftNote, setDraftNote] = useState<string | null>(null)
  const [recoverableDraft, setRecoverableDraft] = useState<ReturnType<typeof decodeTradeDraft>>(null)
  const [draftTouched, setDraftTouched] = useState(false)
  /*
   * Non-null means the next send ANSWERS that offer rather than opening a new one.
   * Held here rather than in the propose panel because the inbox arms it and the
   * panel consumes it, and a value two siblings both need belongs to the parent.
   */
  const [countering, setCountering] = useState<{ tradeId: string; label: string } | null>(null)
  /** Bumped after a send lands, so the inbox refetches what the write changed. */
  const [inboxReloadToken, setInboxReloadToken] = useState(0)
  // The guided propose flow (ProposeTradeFlow): every roster as a column, then assets, then send.
  const [rostersOpenAtStart] = useState(
    () => typeof window === 'undefined' || !window.matchMedia?.('(max-width: 720px)').matches,
  )
  const [proposeOpen, setProposeOpen] = useState(false)
  const [pirateTarget, setPirateTarget] = useState<{ playerId: string; rosterId: string | null } | null>(null)
  const pirateNative = props.pirate && isNativePlatform(props.platform)
  /* An action in the trade center changed a trade: the inbox above re-reads too. */
  const bumpInboxReload = useCallback(() => setInboxReloadToken((n) => n + 1), [])
  const partnerSelectCopy = useMessages(tradePartnerSelectMessages)

  const isPhone = usePhoneViewport()
  const verdictRef = useRef<HTMLElement | null>(null)
  /** Offers waiting on this manager, reported by the inbox; badges the folded Offers section. */
  const [needsYou, setNeedsYou] = useState<number | null>(null)

  /*
   * Offers, drafts and alerts fold away below the builder. A trade email or push links to
   * `?trade=<id>`: a pending offer is inside that fold, so the link opens it; a completed trade is
   * in the history further down, which is never folded. Read after mount so the server and client
   * agree on the first paint, and before the focus hook scrolls.
   */
  const [offersOpen, setOffersOpen] = useState(false)
  /* The "More ways to find a trade" fold. A link to `#trade-finder` (the Tools hub) opens it on arrival. */
  const [moreOpen, setMoreOpen] = useState(false)
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('review') === 'offer') setOffersOpen(true)
    if (window.location.hash !== '#trade-finder') return
    setMoreOpen(true)
    requestAnimationFrame(() => document.getElementById('trade-finder')?.scrollIntoView({ block: 'start' }))
  }, [])
  const completedHistory = useCompletedHistory(props.completedHistory)
  useEffect(() => {
    // ⚠ Not before a streamed history has landed: "not in the history" is unknowable until then.
    if (!completedHistory.ready) return
    const tradeId = new URLSearchParams(window.location.search).get('trade')
    if (!tradeId) return
    if (!completedHistory.list?.some((trade) => trade.transactionId === tradeId)) setOffersOpen(true)
  }, [completedHistory.ready, completedHistory.list])
  /* The control that opened the phone sheet — where focus returns on close. */
  const sheetOpenerRef = useRef<HTMLElement | null>(null)

  /** Open one side's asset picker — a sheet on a phone, inline in the card on a desktop. */
  const openPicker = useCallback((side: 'give' | 'get', opener: HTMLElement | null) => {
    sheetOpenerRef.current = opener
    setPicking(side)
  }, [])

  /**
   * Bring the builder into view after something LOADED it — an offer, a screenshot, hand entry.
   *
   * 🛑 "NOTHING HAPPENED" (field report, 2026-09-30). The old step switcher scrolled only when its anchor was ABOVE
   * the viewport, and on a desktop that anchor sits in the phone-only step bar, which is hidden. The
   * Sleeper note and the inbox sit ABOVE the builder, so every button there filled a builder the
   * manager could not see and the page did not move: "Upload a screenshot" read an offer and loaded
   * it, and "Grade a Sleeper offer" cleared the board — both invisibly.
   *
   * Phones too, since the calculator layout (2026-10-31): the inbox, screenshot import and trade
   * ideas that load the builder now sit BELOW it at every width.
   */
  const builderTopRef = useRef<HTMLDivElement | null>(null)
  const revealBuilder = useCallback(() => {
    if (typeof window === 'undefined') return
    const el = builderTopRef.current
    if (!el) return
    const top = el.getBoundingClientRect().top
    if (top < 0 || top > window.innerHeight * 0.4) el.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [])

  /*
   * ── Who you are trading with ──────────────────────────────────────────
   *
   * ⚠ THE COUNTERPARTY LAYER IS DEAD WITHOUT THIS. `buildTradeContextNotes`
   * returns no leverage notes at all unless it is handed an
   * `opponentTeamExternalId` — their roster holes, the waiver wire they would
   * replace from, and how they have historically paid for the position all sit
   * behind that one id. An anonymous "Their team" column silently discards half
   * the ledger.
   *
   * It also names the picks each side can actually send, which is what makes a
   * pick proposable rather than only priceable.
   */
  const [partnerRosterId, setPartnerRosterId] = useState<string | null>(null)
  const proposalFingerprint = JSON.stringify([props.viewerId, props.league?.id, giveAssets, getAssets, partnerRosterId])
  const proposalFingerprintRef = useRef(proposalFingerprint)
  proposalFingerprintRef.current = proposalFingerprint
  useEffect(() => setBusy(false), [proposalFingerprint])

  /** FAAB labels are identical on both sides; players resolve by identity per side. */
  const pricedBy = useMemo(() => {
    const m = new Map<string, EngineLine>()
    for (const l of [...(result?.players?.give ?? []), ...(result?.players?.get ?? [])]) {
      if (l.position === 'FAAB' || l.name.toLowerCase().startsWith('faab $')) m.set(l.name.toLowerCase(), l)
    }
    return m
  }, [result])

  const { data: rosterData, state: rosterState } = useLeagueRosters(
    props.league?.id ?? null,
    Boolean(props.league?.id),
    props.viewerId,
  )

  const toLines = useCallback(
    (assets: PickedAsset[], engineLines?: EngineLine[] | null): Line[] => {
      /*
       * The league value the grade used, when the analysis sent one. Absent on an older response
       * (and in fixtures written before it existed), which leaves the row on its market value.
       */
      const leagueOf = (engine: EngineLine | undefined): Pick<Line, 'leagueValue' | 'adjustments'> =>
        engine && engine.leagueValue !== undefined
          ? { leagueValue: engine.unpriced ? null : (engine.leagueValue ?? null), adjustments: engine.valueAdjustments ?? [] }
          : {}
      /* Index among the assets the analysis was sent — its lines come back in that order. */
      let valuedIndex = 0
      return assets.map((a) => {
        const engineAt = valuedByVerdict(a) ? engineLines?.[valuedIndex++] : undefined
        if (a.kind === 'player') {
          const engine = playerEngineLine(a, engineLines ?? [])
          /*
           * Engine price wins; the list value is the fallback. An engine line flagged `unpriced`
           * wins too — as "no price": its 0 is a placeholder, and the verdict was computed without
           * a real number for him, so showing the list's number would not match it either.
           */
          const marketValue = engine?.unpriced
            ? null
            : (engine?.marketValue ?? a.value ?? null)
          const why =
            marketValue != null
              ? null
              : engine?.unpriced
                ? // The asset's own position first: the engine calls an unmatched player 'UNKNOWN'.
                  analysisUnpricedReason({
                    position: a.position ?? engine.position,
                    sport: a.sportHint ?? engine.sport,
                  })
                : (a.unpricedReason ?? pricedOnAnalysisReason())
          return {
            name: a.name,
            position: a.position,
            team: a.team,
            marketValue,
            unpricedWhy: why?.label ?? null,
            imageUrl: a.imageUrl ?? null,
            teamLogoUrl: a.teamLogoUrl ?? null,
            seasonStatsSummary: Array.isArray(a.seasonStatsSummary) ? a.seasonStatsSummary : undefined,
            sport: a.sportHint ?? engine?.sport ?? props.sport ?? null,
            stock: a.stock ?? null,
            stockDelta: a.stockDelta ?? null,
            ...(a.stockBasis === 'form' ? { stockBasis: 'form' as const, stockForm: a.stockForm ?? null } : {}),
            // A draft restored from this device is parsed, not trusted: only a real number renders.
            afProjection: typeof a.afProjection === 'number' && Number.isFinite(a.afProjection) ? a.afProjection : null,
            ...leagueOf(engine),
          }
        }
        if (a.kind === 'faab') {
          /*
           * FAAB shows the value the ANALYSIS gave it, and nothing before that. User's decision,
           * 2026-09-16 ("yes change FAAB"), replacing "FAAB is deliberately unpriced here".
           *
           * ⚠ ONLY THE ENGINE'S NUMBER, NEVER ONE COMPUTED HERE. The verdict converts FAAB against
           * the league's own budget (`normalizedFaabValue`, which this screen does not know), and
           * the row must show the number the verdict actually used — a client-side conversion would
           * be a second opinion that can disagree with it.
           *
           * 🛑 THE TWO SIDES SPELL THE LINE DIFFERENTLY, which is why nothing ever matched: the
           * analysis names it `FAAB $10`, the builder labels it `$10 FAAB`.
           */
          const engine = pricedBy.get(`faab $${a.amount}`)
          const marketValue = engine && !engine.unpriced ? (engine.marketValue ?? null) : null
          return {
            name: `$${a.amount} FAAB`,
            position: 'FAAB',
            team: null,
            marketValue,
            unpricedWhy: marketValue == null ? pricedOnAnalysisReason().label : null,
            ...leagueOf(engine),
          }
        }
        // A league quote overrides saved draft values, including values from older pricing models.
        const pick: Line = {
          name: a.label,
          position: 'PICK',
          team: null,
          marketValue:
            props.league?.id
              ? (valuedByVerdict(a) ? readPickPreviewValue({ leagueId: props.league.id,
                  book: rosterData?.pickPreviewBook, year: a.year, round: a.round }) : null)
              : a.value ??
            (!a.unpricedReason && Number.isFinite(a.round) && a.round >= 1
              ? pickValueByOverall({
                  round: a.round,
                  teams: props.league?.teamCount ?? null,
                  firstRoundValue: FIRST_ROUND_IN_MARKET_UNITS,
                })
              : null),
        }
        /*
         * ⚠ AFTER AN ANALYSIS A PICK SHOWS THE PRICE THE GRADE USED. The league preview and
         * evaluator share a pricer; an analysis retains its exact value even if the market refreshes. The
         * engine names picks differently from the builder, so the line is matched by its place in the
         * deal (the analysis returns lines in the order it was sent), and only if it IS a pick line.
         */
        if (engineAt && engineAt.pricedSource === 'pick' && engineAt.leagueValue !== undefined) {
          const graded = engineAt.unpriced ? null : (engineAt.leagueValue ?? null)
          pick.marketValue = engineAt.unpriced ? null : (engineAt.marketValue ?? null)
          pick.leagueValue = graded
          pick.adjustments = []
        }
        const why = pick.marketValue == null ? (a.unpricedReason ?? pricedOnAnalysisReason()).label : null
        return {
          ...pick,
          // Said on the row because the verdict below it silently has one asset fewer.
          unpricedWhy: why && !valuedByVerdict(a) ? `${why} — left out of the verdict` : why,
        }
      })
    },
    [pricedBy, props.league?.id, props.league?.teamCount, props.sport, rosterData?.pickPreviewBook],
  )

  const give = toLines(giveAssets, result?.players?.give)
  const get = toLines(getAssets, result?.players?.get)

  /*
   * 🛑 LOADED AS SOON AS THE LEAGUE IS KNOWN, NOT ONLY ONCE SOMEONE STARTS BUILDING.
   *
   * This used to be gated on `picking !== null || assets.length > 0`, which made the roster list
   * added in the previous commit unreachable: on arrival nothing is picked and nothing is added,
   * so the hook stayed disabled, `rosterData` was null, and the section rendered NOTHING. You had
   * to open the "+ Add asset" modal to make the page show you what a team holds — which is the
   * exact flow that list exists to replace. Measured in the dev server log: a full page load fired
   * nine `trades-panel` reads and ZERO `trades/rosters`.
   *
   * ⚠ THE OLD COMMENT POINTED AT A JUSTIFICATION THAT DOES NOT EXIST. It read "see the hook's own
   * note on why it is lazy"; the hook has no such note. The laziness was presumably to avoid a
   * request on load back when this route resolved players ONCE PER ROSTER — twelve queries for a
   * twelve-team league. That is now one, with the value and stock lookups concurrent, so the cost
   * it was avoiding is largely gone.
   *
   * ⚠ THIS DOES ADD ONE REQUEST PER TRADE-PAGE LOAD, and that is the deliberate trade: it is the
   * request that fetches the content the page is for.
   */
  /*
   * ⚠ IDENTITY, NOT THE PROPOSE GATE. `viewerRosterId` is the engine's strict
   * predicate and is null on every imported league, so filtering "everyone but
   * me" by it filters nothing — and the manager gets offered their own team as
   * a trade partner. `viewerTeamRosterId` is who they are on screen, which is
   * the question being asked here.
   */
  const myRoster =
    rosterData?.rosters.find((r) => r.rosterId === rosterData.viewerTeamRosterId) ?? null
  const partnerRoster = rosterData?.rosters.find((r) => r.rosterId === partnerRosterId) ?? null
  const {copy,translationState,retryTranslation}=useTradeVisualCopy({result,giveAssets,getAssets,myRoster,partnerRoster,league:props.league})
  /*
   * ⚠ RANKED WHEN A RANKING ARRIVED, IN ROSTER ORDER OTHERWISE. The chip row lists everyone either
   * way; the ranking only changes who comes first. A team the ranking did not cover keeps its place
   * after the ranked ones rather than disappearing.
   */
  const partnerRanking = rosterData?.partnerRanking ?? null
  const otherRosters = (() => {
    const others = (rosterData?.rosters ?? []).filter((r) => r.rosterId !== rosterData?.viewerTeamRosterId)
    if (!partnerRanking) return others
    const rankOf = new Map(partnerRanking.partners.map((p) => [p.rosterId, p.rank]))
    return others
      .map((r, i) => ({ r, i }))
      .sort((a, b) => (rankOf.get(a.r.rosterId) ?? Infinity) - (rankOf.get(b.r.rosterId) ?? Infinity) || a.i - b.i)
      .map(({ r }) => r)
  })()
  const theirLabel = partnerRoster?.ownerName ?? props.opponentLabel ?? copy('Their team')
  const valueActions = props.valueActions ?? []

  /*
   * 🛑 EVERY CHANGE TO THE DEAL CLEARS THE VERDICT. `loadOffer` below says why — a score left up
   * while the assets change underneath "is the one way this page can state something false" — and
   * yet adding or removing an asset left it up: add a player after analysing and the grade still
   * described the old deal while the totals described the new one. Found by the trade audit
   * (2026-09-24). The verdict now always belongs to the deal on screen, or is absent.
   */
  const addAsset = useCallback(
    (side: 'give' | 'get', asset: PickedAsset) => {
      setDraftTouched(true)
      setRecoverableDraft(null)
      const setter = side === 'give' ? setGiveAssets : setGetAssets
      /* Immutable update — never write into the existing array. */
      setter((prev) => [...prev, asset])
      setPicking(null)
      setResult(null)
      setError(null)
    },
    [],
  )

  const removeAsset = useCallback((side: 'give' | 'get', index: number) => {
    setDraftTouched(true)
    const setter = side === 'give' ? setGiveAssets : setGetAssets
    setter((prev) => prev.filter((_, i) => i !== index))
    setResult(null)
    setError(null)
  }, [])

  /**
   * Take a pending offer from the inbox and make it the deal under
   * construction.
   *
   * ⚠ REPLACES, NEVER APPENDS. Merging an incoming offer into whatever was
   * already on the board would produce a deal nobody proposed, and the verdict
   * would be about that invented deal.
   *
   * ⚠ CLEARS THE VERDICT. The score on screen belongs to the previous deal.
   * Leaving it up while the assets change underneath is the one way this page
   * can state something false.
   */
  const loadOffer = useCallback(
    (give: PickedAsset[], get: PickedAsset[], note: string | null) => {
      setDraftTouched(true)
      setRecoverableDraft(null)
      setGiveAssets(give)
      setGetAssets(get)
      setResult(null)
      setError(null)
      setDraftNote(note ?? 'Offer loaded — analyse it to get a verdict.')
      revealBuilder()
      /*
       * Loading a PROVIDER offer is not answering an AllFantasy one, so it leaves
       * counter mode. Without this, a counter armed a moment ago would still be
       * armed, and the next send would close an offer the manager is no longer
       * looking at.
       */
      setCountering(null)
    },
    [revealBuilder],
  )

  /**
   * An offer the manager can see on Sleeper and we cannot. Sleeper's public feed carries a trade
   * only once it is accepted (see TradeInbox), so the manager types it in. It is the builder, not
   * a separate form: the same assets, league values and grader as every other trade on this page,
   * and the note says where the deal came from so the verdict is not read as an offer we fetched.
   */
  const enterOfferByHand = useCallback(() => {
    setDraftTouched(true)
    setRecoverableDraft(null)
    setGiveAssets([])
    setGetAssets([])
    setPartnerRosterId(null)
    setCountering(null)
    setPicking(null)
    setResult(null)
    setError(null)
    setDraftNote('Entering an offer from Sleeper: pick the manager who sent it, add what you would send and what you would get exactly as Sleeper shows it, then analyze.')
    revealBuilder()
  }, [revealBuilder])

  /* Arrived from the Sleeper offers notice: open the hand-entry builder, once. */
  const startedOfferEntry = useRef(false)
  useEffect(() => {
    if (!props.startWithOfferEntry || startedOfferEntry.current) return
    startedOfferEntry.current = true
    enterOfferByHand()
  }, [props.startWithOfferEntry, enterOfferByHand])

  /**
   * A screenshot of the offer as Sleeper shows it on the manager's phone — the only place a pending
   * Sleeper offer exists (no feed, no email). The server only READS the image; placing it on this
   * league's rosters happens here, on the rosters this page already loaded
   * (`lib/trade-screenshot/matchOffer.ts`).
   *
   * ⚠ IT LOADS THE BUILDER AND STOPS. The manager checks each asset against Sleeper and presses Analyze
   * — a misread name would otherwise become a confident grade on a trade nobody offered. Replaces the
   * board, as loading any offer does.
   */
  /* `done` says what loaded, beside the button that did it — the builder may be off screen. */
  const [screenshotRead, setScreenshotRead] = useState<{ busy: boolean; error: string | null; done?: string | null }>({ busy: false, error: null })
  /*
   * 2 teams (the full analyzer) or 3–4 teams (MultiTeamTradeBuilder, graded on league value only),
   * 2026-11-14. A 3–4 team screenshot switches to the second and loads into it; `key` remounts it so it
   * starts from what was read.
   */
  const [tradeMode, setTradeMode] = useState<'two' | 'multi'>('two')
  const [multiLoad, setMultiLoad] = useState<{ key: number; initial: { teamIds: string[]; assets: MultiAsset[] } | null }>({ key: 0, initial: null })
  const mt = useMessages(multiTeamTradeMessages)
  const readOfferScreenshot = useCallback(
    async (file: File) => {
      const leagueId = props.league?.id
      if (!leagueId) return
      if (!rosterData) {
        setScreenshotRead({ busy: false, error: 'This league’s rosters are still loading — try again in a moment.' })
        return
      }
      setScreenshotRead({ busy: true, error: null })
      try {
        const body = new FormData()
        body.append('image', file)
        const r = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/trades/screenshot`, { method: 'POST', body })
        const j = (await r.json().catch(() => null)) as { read?: OfferRead; error?: string } | null
        if (!r.ok || !j?.read) {
          setScreenshotRead({ busy: false, error: j?.error ?? 'We could not read that screenshot. Enter the offer by hand.' })
          return
        }
        /* 3 or 4 teams: the multi-team matcher and builder. Two teams: unchanged, below. */
        if (offerTeamCount(j.read) >= 3) {
          const mm = matchMultiTeamOffer({ read: j.read, rosters: rosterData.rosters, viewerRosterId: rosterData.viewerTeamRosterId })
          if (!mm.ok) {
            const r: MultiOfferRefusal = mm.reason
            setScreenshotRead({
              busy: false,
              error:
                r.code === 'team_count'
                  ? mt.refusedTeamCount(r.count)
                  : r.code === 'unplaced'
                    ? mt.refusedUnplaced
                    : r.code === 'duplicate'
                      ? mt.refusedDuplicate
                      : mt.refusedUnreadable,
            })
            return
          }
          setMultiLoad((prev) => ({ key: prev.key + 1, initial: { teamIds: mm.teamIds, assets: mm.assets } }))
          setTradeMode('multi')
          const notes = [
            mt.loaded(mm.teamIds.length, mm.assets.length),
            mm.unmatched.length > 0 ? mt.notPlaced(mm.unmatched.join(', ')) : null,
            mm.faabLeftOut.length > 0 ? mt.faabLeftOut(mm.faabLeftOut.map((n) => `$${n}`).join(', ')) : null,
          ]
          setScreenshotRead({ busy: false, error: null, done: notes.filter(Boolean).join(' ') })
          revealBuilder()
          return
        }
        const m = matchOfferToRosters({ read: j.read, rosters: rosterData.rosters, viewerRosterId: rosterData.viewerTeamRosterId })
        if (!m.ok) {
          setScreenshotRead({ busy: false, error: m.reason })
          return
        }
        setDraftTouched(true)
        setRecoverableDraft(null)
        setGiveAssets(m.give)
        setGetAssets(m.get)
        setPartnerRosterId(m.partnerRosterId)
        setCountering(null)
        setPicking(null)
        setResult(null)
        setError(null)
        setDraftNote(screenshotDraftNote(m))
        setScreenshotRead({ busy: false, error: null, done: screenshotLoadedLine(m) })
        revealBuilder()
      } catch {
        setScreenshotRead({ busy: false, error: 'The screenshot did not upload. Check your connection and try again.' })
      }
    },
    [props.league?.id, rosterData, revealBuilder, mt],
  )

  /**
   * Arm counter mode: the builder holds their deal, seen from this manager, and the
   * send goes to `/counter` with the parent attached.
   *
   * ⚠ THE COUNTERPARTY IS SET HERE TOO, deliberately. `TradeProposePanel` sends to
   * whoever the builder has selected; if that still pointed at the last person a
   * manager was browsing, the counter would answer one offer and be addressed to
   * someone else entirely — a wrong trade with no error anywhere.
   */
  const startCounter = useCallback(
    (input: { tradeId: string; give: PickedAsset[]; get: PickedAsset[]; partnerRosterId: string; label: string }) => {
      setDraftTouched(true)
      setRecoverableDraft(null)
      setGiveAssets(input.give)
      setGetAssets(input.get)
      setResult(null)
      setError(null)
      setPartnerRosterId(input.partnerRosterId)
      setCountering({ tradeId: input.tradeId, label: input.label })
      setDraftNote(`Countering ${input.label} — change it, analyse it, then send it back.`)
      revealBuilder()
    },
    [revealBuilder],
  )

  /**
   * Put a suggested partner's opening deal in the builder.
   *
   * ⚠ THE SAME CONTRACT AS LOADING AN OFFER: replaces the board, clears the verdict and leaves
   * counter mode — a suggestion is a new deal, not an answer to anyone. The partner is set with it,
   * because the deal only makes sense against that roster.
   *
   * ⚠ AN ASSET THAT CANNOT BE REBUILT IS NAMED, not silently left out; a shorter deal analyses as a
   * different one.
   */
  const startSuggestedDeal = useCallback(
    // Only the partner and the two sides are read, so a rebuild-plan package loads through here too.
    (p: Pick<PartnerRecommendation, 'rosterId' | 'ownerName' | 'suggestion'>) => {
      if (!p.suggestion || !rosterData) return
      setDraftTouched(true)
      setRecoverableDraft(null)
      const target = rosterData.rosters.find((r) => r.rosterId === p.rosterId) ?? null
      const mine = rosterData.rosters.find((r) => r.rosterId === rosterData.viewerTeamRosterId) ?? null
      const { give, get, dropped } = suggestionToPickedAssets(p.suggestion, mine, target)
      setGiveAssets(give)
      setGetAssets(get)
      setResult(null)
      setError(null)
      setCountering(null)
      setPartnerRosterId(p.rosterId)
      setDraftNote(
        dropped.length > 0
          ? `Started from a suggested deal with ${p.ownerName ?? 'that manager'}, without ${dropped.join(', ')} — that asset could not be rebuilt.`
          : `Started from a suggested deal with ${p.ownerName ?? 'that manager'} — adjust it, then analyse it.`,
      )
      revealBuilder()
    },
    [rosterData, revealBuilder],
  )

  /*
   * ⚠ THE BLOCKED STATE LEADS AND SUPPRESSES THE VERDICT. When the format says
   * this deal cannot happen, a fairness score is arithmetic about an impossible
   * transaction — showing it beneath a blocking banner would still invite
   * someone to read it.
   */
  const loadTradeOption = useCallback((option: TradeOption) => {
    const target = rosterData?.rosters.find((roster) => roster.rosterId === option.teamId) ?? null
    const mine = rosterData?.rosters.find((roster) => roster.rosterId === rosterData.viewerTeamRosterId) ?? null
    const pickId = option.pick ? target?.picks.find((pick) => pick.pickId === option.get.id || pick.pickId.endsWith(':' + option.get.id))?.pickId : null
    const suggestion: NonNullable<PartnerRecommendation['suggestion']> = {
      give: [{ ...option.give, kind: 'player', value: option.giveValue }],
      get: [{ ...option.get, id: pickId ?? option.get.id, kind: option.pick ? 'pick' : 'player', value: option.getValue }],
      percentApart: Math.abs(option.leagueValuePct),
    }
    if (suggestionToPickedAssets(suggestion, mine, target).dropped.length) {
      setDraftNote('One of the suggested assets is no longer in the builder’s roster list. Refresh the league and search again.')
      return
    }
    startSuggestedDeal({ rosterId: option.teamId, ownerName: option.team, suggestion })
  }, [rosterData, startSuggestedDeal])

  /**
   * Put a suggested counter on the board. Answering an AllFantasy offer keeps counter mode, so sending it closes that
   * offer; an offer from another platform is only built here and sent there.
   */
  const loadCounterIdea = useCallback((plan: TradeCounterPlan, idea: TradeCounterIdea, answering: { tradeId: string; label: string } | null) => {
    const mine = rosterData?.rosters.find((roster) => roster.rosterId === rosterData.viewerTeamRosterId) ?? null
    const target = rosterData?.rosters.find((roster) => roster.rosterId === plan.partnerRosterId) ?? null
    const { give, get, dropped } = counterIdeaToPickedAssets(idea, mine, target)
    if (dropped.length) {
      setDraftNote(`${dropped.join(', ')} could not be found in the builder’s roster list. Refresh the league and check the offer again.`)
      revealBuilder()
      return
    }
    if (answering) {
      startCounter({ tradeId: answering.tradeId, give, get, partnerRosterId: plan.partnerRosterId, label: answering.label })
      return
    }
    setDraftTouched(true)
    setRecoverableDraft(null)
    setGiveAssets(give)
    setGetAssets(get)
    setResult(null)
    setError(null)
    setCountering(null)
    setPartnerRosterId(plan.partnerRosterId)
    setDraftNote(`Started from a suggested counter to ${plan.partner}. Adjust it, then send it on your league platform.`)
    revealBuilder()
  }, [rosterData, revealBuilder, startCounter])

  const blocked = isBlockingFormatNote((result?.formatNotes ?? [])[0])

  const noSignal = useMemo(() => {
    if (!result) return false
    /*
     * With the server's grade, "no signal" means exactly "the grade is withheld" — the same rule
     * every other surface follows. A data gap that does not touch the price (an opponent roster we
     * could not read) no longer hides a letter the offer card beside it is showing.
     */
    if (result.grade) return !result.grade.graded
    const allUnpriced = [...give, ...get].every((l) => l.marketValue == null)
    return Boolean(result.degraded) || (give.length + get.length > 0 && allUnpriced)
  }, [result, give, get])

  const analyze = useCallback(async () => {
    const analyzedProposal = proposalFingerprintRef.current
    const sendGive = giveAssets.filter(valuedByVerdict)
    const sendGet = getAssets.filter(valuedByVerdict)
    /*
     * A side that holds only unvaluable assets would reach the route empty and come back as "add at
     * least one asset on each side" — false, the manager did. Say what actually happened instead.
     */
    if ((giveAssets.length > 0 && sendGive.length === 0) || (getAssets.length > 0 && sendGet.length === 0)) {
      setError(
        'Nothing on one side can be valued: a pick with no round is left out of the verdict. Add a player, or a pick whose round is known.',
      )
      setResult(null)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const r = await fetch('/api/trade-value/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sportFilter: 'ALL',
          leagueId: props.league?.id ?? null,
          /*
           * ⚠ BOTH OF THESE ARE REQUIRED BY THE ROUTE'S SCHEMA, NOT OPTIONAL
           * EXTRAS. `strategy` and `teamContext` carry no `.default()` in
           * app/api/trade-value/analyze/route.ts, so omitting them fails zod
           * and the request comes back 400 before any analysis runs — the
           * button looked wired and never was.
           *
           * 'neutral' is the honest posture: this page does not ask the manager
           * whether they are contending, and guessing one would tilt the
           * narrative on an assumption they never made. 'my_team' is a fact,
           * not a guess — the give side IS the viewer's roster.
           */
          strategy: 'neutral',
          teamContext: 'my_team',
          advicePerspective: 'give',
          /*
           * ⚠ THIS IS `LeagueTeam.externalId`, NOT A ROSTER ID AND NOT A USER
           * ID. The analyzer resolves the counterparty through LeagueTeam, and
           * an id from the wrong space returns no opponent rather than an
           * error — the leverage notes simply never appear and nothing says
           * why.
           */
          opponentTeamExternalId: partnerRoster?.teamExternalId ?? null,
          sideGive: sendGive.map(toInput),
          sideGet: sendGet.map(toInput),
        }),
      })
      const j = (await r.json().catch(() => ({}))) as AnalyzeResult & { error?: string }
      if (proposalFingerprintRef.current !== analyzedProposal) return
      if (!r.ok) {
        setError(j.error ?? 'Analysis failed.')
        setResult(null)
        return
      }
      setResult(j)
      setAnalyzedAt(new Date().toISOString())
    } catch {
      if (proposalFingerprintRef.current !== analyzedProposal) return
      setError('Network error.')
      setResult(null)
    } finally {
      if (proposalFingerprintRef.current === analyzedProposal) setBusy(false)
    }
  }, [props.league?.id, giveAssets, getAssets, partnerRoster?.teamExternalId])

  /*
   * On a phone the verdict lands below both sides and the value bar — off screen, under a sticky
   * bar, after a wait of several seconds. Bring it up when it arrives, unless it is already visible.
   * `scroll-margin-top` in the stylesheet keeps it clear of the sticky step bar.
   */
  useEffect(() => {
    if (!result || !isPhone) return
    const el = verdictRef.current
    if (!el) return
    const top = el.getBoundingClientRect().top
    if (top < 0 || top > window.innerHeight * 0.6) el.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [result, isPhone])

  /*
   * 🛑 THE LETTERS COME FROM THE SERVER'S GRADE, OR THERE ARE NONE (2026-09-24; fallback removed
   * 2026-09-27). This is the one object the league page, the inbox, /core Trades and Chimmy show for
   * the same deal. A response without it used to fall back to `projectedLetterFor(percentDiff)` —
   * a second copy of the arithmetic, run in the browser, which is how a surface drifts onto its own
   * scale. No grade on the response means no badge: the analyze route always sends one now.
   */
  const serverGrade = result?.grade ?? null
  const rotoAdvice = Boolean(result?.tradeAdvice?.you?.roto || result?.tradeAdvice?.rotoGap)
  const yourGrade = serverGrade?.graded ? serverGrade.letter : null
  const theirGrade = serverGrade?.graded ? serverGrade.partnerLetter : null

  /*
   * ── Draft persistence ──────────────────────────────────────────
   *
   * ⚠ THE ACCOUNT FIRST, THE BROWSER AS A FALLBACK, AND THE BANNER SAYS WHICH
   * ONE IT GOT. `TradeDraft` is a real table now, so a deal built on a phone can
   * be picked up on a laptop. But the migration is applied by hand on this
   * project, so the server save can legitimately fail — and when it does the
   * draft still has to go somewhere, with the manager told it went to this
   * browser only. "Saved" with no qualifier implies it will be on their phone
   * later, and half the time it would not be.
   *
   * ⚠ BOTH ARE ALWAYS WRITTEN. Writing only to whichever one succeeded would
   * mean a manager who saved while offline and then came back online silently
   * loses the newer copy to a stale server row.
   */
  const draftKey = tradeDeviceDraftKey(props.viewerId, props.league?.id)
  const workingDraftKey = tradeDeviceDraftKey(props.viewerId, props.league?.id, true)
  const [hydratedDraftKey, setHydratedDraftKey] = useState<string | null>(null)
  const [deviceDraftAvailable, setDeviceDraftAvailable] = useState<boolean | null>(null)
  const draftContext = JSON.stringify([props.viewerId, props.league?.id])
  const draftContextRef = useRef(draftContext)
  draftContextRef.current = draftContext

  useEffect(() => {
    let recovered: ReturnType<typeof decodeTradeDraft> = null
    if (workingDraftKey) {
      try {
        const raw = window.localStorage.getItem(workingDraftKey)
        recovered = raw ? decodeTradeDraft(JSON.parse(raw)) : null
      } catch { /* Storage can be unavailable on a private device. */ }
    }
    // A browser scratchpad can outlive an accepted provider trade. Keep the board blank until
    // the manager explicitly resumes it, so an old direction never looks like a new offer.
    setGiveAssets([])
    setGetAssets([])
    setRecoverableDraft(recovered)
    setDraftTouched(false)
    setPicking(null)
    setPartnerRosterId(null)
    setCountering(null)
    setResult(null)
    setError(null)
    setDraftNote(recovered && (recovered.give.length || recovered.get.length)
      ? 'An unfinished proposal is saved on this device. Resume it only if you still want that trade.' : null)
    setDeviceDraftAvailable(null)
    setHydratedDraftKey(workingDraftKey)
  }, [workingDraftKey, props.league?.id, props.viewerId])

  useEffect(() => {
    // Do not overwrite recovery data with the initial empty render, or an old
    // account/league's assets while the new context is being restored.
    if (!workingDraftKey || hydratedDraftKey !== workingDraftKey || !draftTouched) return
    try {
      if (!giveAssets.length && !getAssets.length) window.localStorage.removeItem(workingDraftKey)
      else window.localStorage.setItem(workingDraftKey, JSON.stringify({ give: giveAssets, get: getAssets, partnerRosterId, at: Date.now() }))
      setDeviceDraftAvailable(true)
    } catch { setDeviceDraftAvailable(false) }
  }, [workingDraftKey, hydratedDraftKey, draftTouched, giveAssets, getAssets, partnerRosterId])

  const saveDraft = useCallback(async () => {
    const leagueId = props.league?.id
    if (!leagueId) return
    const savingContext = draftContextRef.current

    let local = false
    try {
      if (draftKey) window.localStorage.setItem(
        draftKey,
        JSON.stringify({ give: giveAssets, get: getAssets, at: Date.now() }),
      )
      local = Boolean(draftKey)
    } catch {
      /* Private browsing and full quotas both throw. */
    }

    let remote = false
    try {
      const r = await fetch(
        `/api/league/trades-panel?leagueId=${encodeURIComponent(leagueId)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ give: giveAssets, get: getAssets }),
        },
      )
      remote = r.ok
    } catch {
      /* Offline is a fallback, not a failure. */
    }

    if (draftContextRef.current !== savingContext) return
    setDraftNote(
      remote
        ? 'Saved to your account — it will be here on your other devices.'
        : local
          ? 'Saved on this device only. We could not reach your account, so it will not follow you.'
          : 'Nothing could store this draft — not your account, and not this browser.',
    )
  }, [draftKey, giveAssets, getAssets, props.league?.id])

  const applyDraft = useCallback((give: unknown, get: unknown, note: string) => {
    setDraftTouched(true)
    setRecoverableDraft(null)
    setGiveAssets(Array.isArray(give) ? (give as PickedAsset[]) : [])
    setGetAssets(Array.isArray(get) ? (get as PickedAsset[]) : [])
    /* A restored deal is not an analysed one. */
    setResult(null)
    setCountering(null)
    setPartnerRosterId(null)
    setDraftNote(note)
  }, [])

  const restoreDraft = useCallback(async () => {
    const leagueId = props.league?.id
    if (!leagueId) return
    const restoringContext = draftContextRef.current
    const restoringProposal = proposalFingerprintRef.current

    /*
     * ⚠ THE ACCOUNT WINS WHEN BOTH EXIST, and that is a choice rather than an
     * accident: the account copy is the one reachable from anywhere, so
     * preferring the browser would strand a manager on one machine. The browser
     * is consulted only when the account has nothing.
     */
    try {
      const r = await fetch(`/api/league/trades-panel?leagueId=${encodeURIComponent(leagueId)}`)
      const j = (await r.json().catch(() => ({}))) as {
        draft?: { payload?: { give?: unknown; get?: unknown } } | null
      }
      if (draftContextRef.current !== restoringContext || proposalFingerprintRef.current !== restoringProposal) return
      const payload = decodeTradeDraft(j?.draft?.payload)
      if (r.ok && payload) {
        applyDraft(
          payload.give,
          payload.get,
          'Draft restored from your account — analyse it again to get a verdict.',
        )
        return
      }
    } catch {
      /* Fall through to the browser copy. */
    }

    if (draftContextRef.current !== restoringContext || proposalFingerprintRef.current !== restoringProposal) return
    try {
      const raw = draftKey ? window.localStorage.getItem(draftKey) : null
      if (!raw) {
        setDraftNote('No saved draft for this league, on your account or in this browser.')
        return
      }
      const parsed = decodeTradeDraft(JSON.parse(raw))
      if (!parsed) { setDraftNote('That saved draft could not be read.'); return }
      applyDraft(
        parsed.give,
        parsed.get,
        'Draft restored from this browser — analyse it again to get a verdict.',
      )
    } catch {
      setDraftNote('That saved draft could not be read.')
    }
  }, [draftKey, props.league?.id, applyDraft])

  const intel = result?.tradeIntelligence

  /*
   * ── Value balance ────────────────────────────────────────────────────
   *
   * The two priced totals side by side, before any verdict. It is the
   * arithmetic the manager can check themselves, which is why it sits under
   * the builder rather than inside the verdict card.
   *
   * ⚠ UNPRICED LINES ARE EXCLUDED, AND THE RAIL SAYS SO. Counting a defender
   * the feed cannot price as zero would tilt the bar against whichever side
   * holds him — the same rule as the em dash on his row.
   */
  /*
   * THE GRADE'S ROSTER-SPOT CREDIT, ADDED TO THE SAME SIDE THE GRADE ADDED IT TO
   * (`lib/trade-value/rosterSpotCharge.ts`). Without it the bar read Get 8,433 / +1,679 while the
   * grade and every counter sentence on the same screen measured 8,485 / 1,731 — the 52 the side
   * receiving fewer players earns for its open spot (reported 2026-11-11). Safe to read off the
   * result: any change to the assets clears it, so a grade on screen is always this deal's.
   */
  const spotCredit = serverGrade?.graded && serverGrade.rosterSpot ? serverGrade.rosterSpot : null
  const sideTotal = (lines: Line[], side: 'give' | 'get'): number | null => {
    const t = pricedTotal(lines)
    return t != null && spotCredit?.side === side ? t + spotCredit.value : t
  }
  const balance = (() => {
    const g = sideTotal(give, 'give')
    const k = sideTotal(get, 'get')
    if (g == null && k == null) return null
    if (g == null || k == null || g + k === 0) {
      return { give: g, get: k, givePct: null as number | null, diff: null as number | null, pct: null as number | null }
    }
    const givePct = Math.round((g / (g + k)) * 100)
    const diff = k - g
    const pct = Math.round((Math.abs(diff) / Math.max(g, k)) * 100)
    return { give: g, get: k, givePct, diff, pct }
  })()

  /* The rows this league moved off their market price — listed under the verdict with each reason. */
  const movedLines = [...give, ...get].filter((l) => (l.adjustments ?? []).length > 0 && l.leagueValue != null)

  const legend = assetTypesFor(props.leagueType)

  const valueSources = Array.from(
    new Set(
      [...(result?.players?.give ?? give), ...(result?.players?.get ?? get)]
        .map((line) => line.pricedSource?.trim())
        .filter((source): source is string => typeof source === 'string' && source.length > 0 && !['unknown', 'placeholder', 'unpriced'].includes(source.toLowerCase())),
    ),
  )
  const yourIncentive = noSignal
    ? 'We couldn’t value the whole trade. Check the players we could value and your roster before deciding.'
    : intel?.contenderRecommendation ?? intel?.why ??
    (balance?.diff != null && balance.diff >= 0
      ? `You get about ${money(balance.diff)} more in value.`
      : 'It could still help your roster even if the values are close.')
  const theirIncentive = balance?.diff != null && balance.diff <= 0
    ? `They get about ${money(Math.abs(balance.diff))} more in value.`
    : `They get ${give.length} asset${give.length === 1 ? '' : 's'} that may fit their plans or fill a need.`
  const agreementBlocker = noSignal
    ? serverGrade && !serverGrade.graded ? serverGrade.reason : 'We couldn’t value the whole trade.'
    : intel?.tradeWarnings?.[0] ??
    (balance?.diff != null && balance.diff > 0
      ? `You come out ${money(balance.diff)} ahead, so they may ask for more.`
      : unpricedCount([...give, ...get]) > 0
        ? 'Some players have no value yet, so this grade is less certain.'
        : 'They might still say no because of their roster, their plans, or personal preference.')

  /*
   * Hand the deal to Chimmy.
   *
   * ⚠ PREFILL, NEVER SEND. The comms contract is explicit: a screen that fires a
   * question off on the user's behalf has spent their request allowance on
   * something they never typed and cannot take back. The question lands in the
   * box and they press send.
   *
   * The prefill names the actual assets rather than saying "this trade", because
   * the drawer does not carry the builder's state and a vague question produces
   * a vague answer.
   */
  const askChimmy = useCallback(() => {
    /* A side's total on screen: the grade's league value when analysed, else market; null if any is unpriced. */
    const total = (lines: Line[]) =>
      lines.every((l) => (l.leagueValue ?? l.marketValue) != null)
        ? lines.reduce((s, l) => s + (l.leagueValue ?? l.marketValue ?? 0), 0)
        : null
    const verdict = noSignal
      ? 'The proposal grade is unavailable.'
      : result?.labels?.fairnessLabel
      ? `The analyzer says: ${result.labels.fairnessLabel}.`
      : null

    window.dispatchEvent(
      new CustomEvent(COMMS_OPEN_EVENT, {
        detail: {
          tab: 'chimmy',
          prefill: tradeExplainPrompt({
            language,
            leagueName: props.league?.name ?? null,
            give: giveAssets,
            get: getAssets,
            myName: myRoster?.ownerHandles?.[0] ?? myRoster?.ownerName ?? null,
            partnerName: partnerRoster?.ownerHandles?.[0] ?? partnerRoster?.ownerName ?? null,
            partnerTeamName: partnerRoster?.ownerName ?? null,
            giveValue: total(give),
            getValue: total(get),
            verdict,
          }),
        },
      }),
    )
  }, [give, get, giveAssets, getAssets, myRoster, partnerRoster, props.league?.name, result, noSignal])

  /*
   * The share card: this screen's trade, both sides, the grade and the verdict, drawn as an image by
   * /api/share/proposal-card. Offered only on a graded result — an ungraded card would share a
   * verdict nobody computed.
   */
  const [cardState, setCardState] = useState<'idle' | 'working' | 'shared' | 'downloaded' | 'failed'>('idle')
  const shareProposalCard = useCallback(() => {
    if (!props.league?.id || !result || noSignal) return
    const clip = (s: string) => s.trim().slice(0, 60) || 'Asset'
    const assets = (lines: Line[]) => lines.slice(0, 8).map((l) => ({ name: clip(l.name), value: l.leagueValue ?? l.marketValue ?? null }))
    const letter = (v: string | null | undefined) => (v && /^[A-F][+-]?$/.test(v) ? v : null)
    const body: ProposalCardInput = {
      leagueId: props.league.id,
      myLabel: clip(myRoster?.ownerName ?? 'You'),
      theirLabel: clip(partnerRoster?.ownerName ?? theirLabel),
      give: assets(give),
      get: assets(get),
      myLetter: letter(yourGrade),
      theirLetter: letter(theirGrade),
      score: typeof result.fairnessScore === 'number' ? Math.max(0, Math.min(100, result.fairnessScore)) : null,
      language: coreLang(language),
      verdict: clip(copy(result.labels?.fairnessLabel ?? 'Graded')),
      basis: (result.valueBasis?.label ?? result.grade?.basis ?? 'League value').slice(0, 100),
      asOf: result.evaluationReceipt?.status === 'saved' ? result.evaluationReceipt.evaluatedAt : analyzedAt ?? new Date().toISOString(),
      uncertainty: result.dataGaps?.length ? `${result.dataGaps.length} data gap${result.dataGaps.length === 1 ? '' : 's'}` : result.grade?.graded && result.grade.lines.some((line) => line.leagueValue == null) ? 'Some assets unpriced' : result.labels?.confidenceLabel?.slice(0, 100) ?? 'Value estimate',
    }
    setCardState('working')
    void shareCardImage('/api/share/proposal-card', 'trade-check.png', copy('Trade check'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then(setCardState)
  }, [props.league?.id, result, noSignal, myRoster, partnerRoster, theirLabel, give, get, yourGrade, theirGrade, analyzedAt, language, copy])

  if (!props.league) {
    return <AllLeaguesTradeHub leagues={props.leagues ?? []} valueActions={valueActions} board={props.board} boardData={props.boardData} viewerId={props.viewerId} />
  }

  const hasAssets = giveAssets.length > 0 || getAssets.length > 0

  /**
   * One side's picker, with the props that make it send from the RIGHT roster.
   *
   * Extracted so the inline (desktop) and sheet (phone) placements cannot drift: the rule that
   * each column picks from its own roster was written once and must stay written once.
   */
  const renderPicker = (side: 'give' | 'get') => {
    const r = side === 'give' ? myRoster : partnerRoster
    return (
      <TradeAssetPicker
        sport={null}
        leagueId={props.league?.id}
        onClose={() => setPicking(null)}
        onPick={(a) => addAsset(side, a)}
        /*
          Each column sends from its OWN roster, so each gets its own
          picks. Passing the wrong side's would offer a manager a pick
          they do not hold and the engine would refuse it on send.
        */
        rosterPicks={r?.picks ?? []}
        pickPreviewBook={rosterData?.pickPreviewBook}
        rosterLabel={side === 'give' ? 'Your' : partnerRoster?.ownerName ?? null}
        teamCount={props.league?.teamCount ?? null}
        rosterKnown={Boolean(r)}
        pickCoverage={rosterData?.pickCoverage}
        pickPolicy={rosterData?.pickPolicy ?? null}
        /*
          Same rule as the picks directly above, for the same reason: each column sends
          from its OWN roster. Offering a player from the wrong side builds an asset the
          manager does not hold, and the engine only refuses it at send.
        */
        rosterPlayers={r?.players ?? []}
        faabAvailable={r?.faabRemaining ?? null}
        managerName={side === 'give' ? myRoster?.ownerName ?? 'You' : partnerRoster?.ownerName ?? null}
        managerAvatarUrl={r?.avatarUrl ?? null}
        /*
          ⚠ NULL ONLY WHEN THE ROSTER IS UNKNOWN, never because the record is 0-0-0.
          Pre-season every team is 0-0-0 and that is a real record, so collapsing it to
          null here would make the header say "no record" for the whole of September.
        */
        managerRecord={r ? { wins: r.wins, losses: r.losses, ties: r.ties } : null}
      />
    )
  }

  /*
   * What the balance bar's button does right now.
   *
   * ⚠ AN EMPTY SIDE OPENS THAT SIDE'S SEARCH RATHER THAN THE ANALYSER. The analyze route refuses a
   * one-sided deal ("Add at least one asset on each side."), so a manager who added only what they
   * want would get an error box after a network round trip. Naming the missing side is the same
   * information a turn earlier, as a control instead of a complaint — and never a dead button.
   * "You get" is checked first because it is the side shown first.
   */
  /*
   * ON A PHONE EACH ROSTER STARTS FOLDED. Both teams' full lists open at once meant scrolling past
   * every one of your players before Team B's card began. Search still reaches every asset, and
   * "Browse roster" opens the list. Read once at mount: after that the manager's toggle owns it.
   * `matchMedia` is absent under jsdom and on the server, which both read as "not a phone".
   */
  const comparison = props.comparison?.league === props.league?.id && !props.embedded ? props.comparison : null
  const offer = comparison && rosterData
    ? resolveComparisonTrade(comparison, rosterData.rosters, rosterData.viewerTeamRosterId) : null
  const activeDraft = Boolean(giveAssets.length || getAssets.length || countering || partnerRosterId || tradeMode !== 'two')
  const occupied = activeDraft || Boolean(recoverableDraft?.give.length || recoverableDraft?.get.length)
  const inBuilder = Boolean(offer && tradeMode === 'two' && partnerRosterId === offer.partner &&
    getAssets.some(a => a.kind === 'player' && a.playerId === offer.receive.id) &&
    (!offer.give || giveAssets.some(a => a.kind === 'player' && a.playerId === offer.give?.id)))
  function loadComparison() {
    if (!offer || occupied || busy || hydratedDraftKey !== workingDraftKey) return
    setPartnerRosterId(offer.partner)
    setGiveAssets(offer.give ? [rosterPlayerAsset(offer.give, props.sport)] : [])
    setGetAssets([rosterPlayerAsset(offer.receive, props.sport)])
    setDraftTouched(true)
    setDraftNote(null)
    setResult(null)
    setError(null)
    revealBuilder()
  }

  const bothSides = giveAssets.length > 0 && getAssets.length > 0
  const analyzeLabel = busy ? 'Grading…' : result ? 'Grade again' : 'Grade with AF'
  const primary: { label: string; disabled: boolean; run: (opener: HTMLElement) => void } = bothSides
    ? { label: analyzeLabel, disabled: busy, run: () => void analyze() }
    : getAssets.length === 0
      ? { label: 'Add what you get', disabled: false, run: (opener) => openPicker('get', opener) }
      : { label: 'Add what you send', disabled: false, run: (opener) => openPicker('give', opener) }

  /*
   * Where the deal leans, in words. Under 5% apart is called even — the same band the partner
   * suggestions use for "a realistic opening" — rather than declaring a winner over rounding noise.
   */
  const lean =
    balance?.diff == null || balance.pct == null
      ? null
      : balance.pct <= 5
        ? { tone: 'even', text: 'Even trade' }
        : balance.diff > 0
          ? { tone: 'good', text: 'Leans your way' }
          : { tone: 'bad', text: "You're paying more" }

  /* The snapshot week; a caller that passes only the old "Deadline · week 11" label still gets its week read. */
  const snapshotWeek = props.deadlineWeek ?? (Number(props.deadlineLabel?.match(/week\s*(\d+)/i)?.[1]) || null)
  const headline = tradesLeagueHeadline(props.deadlineCountdown, snapshotWeek)
  const headlineText =
    headline.kind === 'weeks'
      ? lg.headWeeks(headline.week, headline.weeksLeft)
      : headline.kind === 'counting'
        ? liveDeadline ?? lg.headBuild
        : headline.kind === 'closed'
          ? lg.headClosed(headline.week)
          : headline.kind === 'scheduled'
            ? lg.headScheduled(headline.week)
            : headline.kind === 'deadline'
              ? lg.headDeadline(headline.week)
            : headline.kind === 'open'
              ? lg.headOpen
              : lg.headBuild

  return (
    <div className="af-tc">
      {comparison && <ComparisonArrival mode="trade" move={comparison} offer={offer}
        inBuilder={inBuilder} occupied={occupied} active={activeDraft} onLoad={loadComparison} onView={revealBuilder}
        loading={rosterState === 'loading' || hydratedDraftKey !== workingDraftKey || busy} />}
      <TradeTranslationStatus state={translationState} language={language} retry={retryTranslation} />
      <Suspense fallback={null}><TradeEvaluationReceipt leagueId={props.league?.id ?? null} viewerId={props.viewerId} /></Suspense>
      {props.embedded ? null : (
      <PageHeader
        className="af-tc-head"
        subClassName="af-tc-lede"
        /*
          2026-11-13: the headline is the trade deadline — the one fact about trading here that changes
          what to do this week — said once (lib/core-app/tradesLeagueGuide.ts). It used to read "Trade
          Center" over two sentences, with the deadline repeated in a chip, a row under the builder and
          on every league tile.
        */
        eyebrow={props.league ? lg.eyebrow(props.league.name) : copy('Trades')}
        title={headlineText}
        sub={lg.intro(props.sourceLink ? platformLabel(props.platform) : null)}
        actions={
          /*
            🛑 WHERE THE TRADE IS ACTUALLY SENT, AND THIS SCREEN HAD NO SUCH LINK.
            AllFantasy is read-only on every connected platform — Sleeper's API has
            no write endpoint at all — so a deal built here does not exist until it
            is re-entered on the source platform. My Team and Matchup have carried a
            `sourceLink` for that reason since they shipped; the trade builder, the
            one screen whose entire output is an action the user must take
            somewhere else, did not. The flow dead-ended on a verdict.

            `screen: 'trade'` lands on the platform's own trade page (Sleeper
            /trades, ESPN's team page, Yahoo's proposetrade) rather than the league
            home, and renders nothing at all for a native league or an unresolved
            host — never a guessed href.
          */
          props.pirate ? (
            <button type="button" className="af-btn" onClick={() => { setPirateTarget(null); setProposeOpen(true) }}>Propose a trade</button>
          ) : props.sourceLink ? (
            <div className="af-tc-handoff">
              <SourceActionLink link={props.sourceLink} className="af-tc-handoff-link" />
            </div>
          ) : null
        }
      />
      )}

      {/*
        2026-11-14: no longer the league's name, format and team count — the eyebrow and the top bar say
        those. The row stays only for what nothing else says: the opponent chip and a dynasty's separate
        pick-trade deadline.
      */}
      {props.league && !props.embedded && (props.opponentLabel || props.pickTradeDeadline) ? (
        <div className="af-tc-context">
          {props.opponentLabel ? <span className="af-tc-chip">{props.opponentLabel}</span> : null}
          {/* The trade deadline is the headline now; only a dynasty's separate pick-trade rule stays here. */}
          <PickTradeDeadlineChip view={props.pickTradeDeadline} className="af-tc-chip af-tc-chip--deadline" />
        </div>
      ) : null}
      {/*
        Redraft /core shell only (batch B4) drew the deadline as a bar here. The headline says it now
        (2026-11-13), so the bar is omitted rather than saying it a second time.
      */}

      {/* Dynasty only: every pick you hold, by draft year; a tap puts it on your side of the deal. */}
      {props.dynasty && !props.pirate && props.league && myRoster ? (
        <DynastyPickCapitalPanel
          picks={myRoster.picks ?? []}
          coverage={rosterData?.pickCoverage}
          leagueId={props.league.id}
          book={rosterData?.pickPreviewBook}
          inDeal={new Set(giveAssets.flatMap((a) => (a.kind === 'pick' ? [pickDealKey(a)] : [])))}
          onAdd={(asset) => addAsset('give', asset)}
        />
      ) : null}

      {/* Every league at a glance — folded to one line; see the strip's own header. */}
      {/* Inside a league the top bar switches leagues (2026-11-14); the fold stays on the all-leagues page. */}
      {props.leagues && props.leagues.length > 0 && !props.league ? (
        <details className="af-tc-switcher">
          <summary>{lg.switchLeague} <span>{lg.leaguesConnected(props.leagues.length)}</span></summary>
          {/*
            2026-11-13: one line per league. The full strip drew a tile for every league, each saying
            "None visible · open offers live in Sleeper · No recent offer in this feed · Check source
            offers" — the same non-answer 82 times. Offers waiting still get a tile (`waitingOnly`), and
            the Sleeper note is said once there.
          */}
          {/* Only drawn with no league selected, so there is no active league to mark. */}
          <TradeLeagueStrip leagues={props.leagues} activeLeagueId={null} waitingOnly />
          <TradeLeagueSwitchList leagues={props.leagues} activeLeagueId={null} />
        </details>
      ) : null}

      {/* Dynasty only — the board is measured on the dynasty chart. Folded so the builder still leads. */}
      {/*
        "What real trades say" (market risers and fallers) is gone from a league's Trades tab (2026-11-14):
        it is the whole market, not this league, and it sat between the headline and the builder.
      */}

      {/*
        ⚠ FORMAT BLOCKERS LEAD THE PAGE. This is a correctness statement rather
        than another piece of advice, which is why it is not styled like the
        note cards below.
      */}
      {blocked ? (
        <div className="af-tc-banner af-tc-banner--blocked">
          <span className="af-tc-banner-glyph">{copy("!")}</span>
          <div>
            <p className="af-tc-banner-title">{copy('We can’t grade this trade as it is')}</p>
            {(result?.formatNotes ?? []).map((n) => (
              <p key={n}>{n}</p>
            ))}
          </div>
        </div>
      ) : null}

      {/*
        ── PHONE BALANCE BAR ───────────────────────────────────────────────────────────────────────
        🛑 STUCK TO THE TOP, BECAUSE THE BOTTOM IS TAKEN. On /core the bottom of the viewport is the
        shell's: its tab bar (z 40), the league pill (z 60) and the Comms launcher (z 59). Measured at
        390px, a bottom-stuck row had "Analyze this trade" under the league pill. The top of the
        viewport is the one edge the shell leaves free.

        Both totals, a meter of where the deal leans, and the one button that finishes the job.
        Hidden above 720px by the stylesheet; the desktop page has its own balance and actions.
      */}
      {tradeMode === 'two' ? (
      <div className="af-tc-stepbar">
        <div className="af-tc-stepbar-row">
          {/*
            ⚠ THE SAME PRICED-ONLY TOTALS AS THE VALUE RAIL, AND THE SAME EM DASH. A side with
            nothing priced reads "—", never "0", for the reason every other total here gives.
          */}
          {/*
            No totals until there is something to total (2026-11-23, "crowded"): an empty deal read
            "Get — Send —" above a builder saying "Nothing added yet". The button stays — on an empty
            deal it opens the picker, which is the point of the bar.
          */}
          {giveAssets.length > 0 || getAssets.length > 0 ? (
          <span className="af-tc-stepbar-totals af-num" aria-live="polite">
            <span>{copy('Get')} <b>{balance?.get != null ? balance.get.toLocaleString(getAppIntlLocale()) : '—'}</b></span>
            <span>{copy('Send')} <b>{balance?.give != null ? balance.give.toLocaleString(getAppIntlLocale()) : '—'}</b></span>
            {balance?.diff != null && balance.diff !== 0 ? (
              <span className="af-tc-stepbar-delta" data-tone={balance.diff > 0 ? 'good' : 'bad'}>
                {balance.diff > 0 ? '+' : '−'}
                {Math.abs(balance.diff).toLocaleString(getAppIntlLocale())}
              </span>
            ) : null}
          </span>
          ) : null}
          <button
            type="button"
            className="af-btn af-tc-stepbar-primary"
            disabled={primary.disabled}
            onClick={(e) => primary.run(e.currentTarget)}
          >
            {copy(primary.label)}
          </button>
        </div>
        {/*
          The meter fills with the GET side's share, so a bar past the middle is a deal in your
          favour. Only drawn when both sides are priced; half a comparison is not a lean.
        */}
        {balance?.givePct != null && lean ? (
          <div className="af-tc-meter" data-tone={lean.tone}>
            <span className="af-tc-meter-track" aria-hidden>
              <span className="af-tc-meter-fill" style={{ width: `${100 - balance.givePct}%` }} />
            </span>
            <span className="af-tc-meter-label">{copy(lean.text)}</span>
          </div>
        ) : null}
      </div>
      ) : null}

      {/*
        Naming the other side is not decoration. It is what turns on the whole
        counterparty half of the ledger, and what lets each column offer the
        picks that roster actually holds. The pick itself is the dropdown in Team B's
        card; this row is the ranked shortcut to the same choice, on the league page only.
      */}
      <div ref={builderTopRef} aria-hidden />
      {/*
        ── CREATE A TRADE (2026-11-14) ─────────────────────────────────────────────────────────────
        The builder gets a heading, and the screenshot upload sits beside it. It used to live only in the
        inbox's Sleeper note, inside "Offers, drafts and alerts", inside "More ways to find a trade": two
        folds deep, so nobody found it. Same reader (readOfferScreenshot), same result: both sides filled
        in, ready to analyze.
      */}
      {props.league?.id && !props.embedded ? (
        <div className="af-tc-create" data-testid="trade-create">
          <div className="af-tc-create-head">
            <h2 className="af-tc-create-title">{lg.createTitle}</h2>
            <label className="af-btn af-btn--ghost af-tc-create-upload" aria-disabled={screenshotRead.busy || undefined}>
              {screenshotRead.busy ? lg.readingShot : lg.uploadShot}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="sr-only"
                disabled={screenshotRead.busy}
                data-testid="trade-create-screenshot-input"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0]
                  // Cleared so choosing the same file again still fires.
                  e.currentTarget.value = ''
                  if (file) readOfferScreenshot(file)
                }}
              />
            </label>
          </div>
          {screenshotRead.error ? (
            <p className="af-tc-create-note" role="alert">{copy(screenshotRead.error)}</p>
          ) : screenshotRead.done ? (
            <p className="af-tc-create-note" role="status">{copy(screenshotRead.done)}</p>
          ) : (
            <p className="af-tc-create-note">{lg.uploadHint}</p>
          )}
          {(rosterData?.rosters.length ?? 0) >= 3 ? (
            <div className="af-tc-seg af-tc-create-mode" role="radiogroup" aria-label={mt.modeLabel} data-testid="trade-create-mode">
              <button type="button" role="radio" aria-checked={tradeMode === 'two'} onClick={() => setTradeMode('two')}>
                {mt.modeTwo}
              </button>
              <button type="button" role="radio" aria-checked={tradeMode === 'multi'} onClick={() => setTradeMode('multi')}>
                {mt.modeMulti}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {tradeMode === 'multi' && rosterData && !props.embedded ? (
        <div className="af-tc-mstep-wrap">
          <MultiTeamTradeBuilder
            key={multiLoad.key}
            rosters={rosterData.rosters}
            viewerRosterId={rosterData.viewerTeamRosterId}
            sendHref={props.sourceLink?.href ?? null}
            platformLabel={props.sourceLink?.providerLabel ?? null}
            initial={multiLoad.initial}
          />
        </div>
      ) : (
      <>
      {otherRosters.length > 0 && !props.embedded ? (
        <div className="af-tc-partner">
          <span className="af-label">{copy('Trading with')}</span>
          <div className="af-tc-partner-chips">
            {otherRosters.map((r) => (
              <button
                key={r.rosterId}
                type="button"
                className="af-tc-chip af-tc-partner-chip"
                data-on={partnerRosterId === r.rosterId}
                onClick={() => {
                  setPartnerRosterId((prev) => (prev === r.rosterId ? null : r.rosterId))
                  /* The verdict belonged to the previous counterparty. */
                  setResult(null)
                }}
              >
                {r.ownerName ?? copy('Another manager')}
                {(() => {
                  const manager = managerNameBesideLabel(r.ownerName, r.ownerHandles)
                  return manager ? <span className="af-tc-partner-chip-manager">{copy(" · ")}{manager}</span> : null
                })()}
              </button>
            ))}
          </div>
          {partnerRoster ? null : (
            <p className="af-tc-row-sub">
              {copy('Pick a team to see their roster needs, waiver alternatives and past trades beside the verdict.')}
            </p>
          )}
        </div>
      ) : null}

      <div className="af-tc-builder">
        {([
          { side: 'give' as const, label: myRoster?.ownerName ?? copy('Your team'), handle: '@you', isYou: true, lines: give },
          {
            side: 'get' as const,
            label: theirLabel,
            handle: '',
            isYou: false,
            lines: get,
          },
        ]).map((side) => (
          <div key={side.side} className="af-tc-team" data-side={side.side}>
            <div className="af-tc-team-head">
              {/*
                The manager's league image beside their name, so the two teams read as two people
                before anything is added. Only once that roster is known: an unpicked "You get" side
                has no manager to show, and a placeholder face would claim one.
              */}
              {(() => {
                const r = side.isYou ? myRoster : partnerRoster
                if (!r) return null
                const initial = (r.ownerName ?? '?').slice(0, 1).toUpperCase()
                return (
                  <span className="af-tc-manager-avatar af-tc-team-avatar" aria-hidden="true">
                    {r.avatarUrl ? (
                      <FallbackImg
                        src={r.avatarUrl}
                        alt=""
                        loading="lazy"
                        fallback={<span className="af-tc-headshot-fallback">{initial}</span>}
                      />
                    ) : (
                      <span className="af-tc-headshot-fallback">{initial}</span>
                    )}
                  </span>
                )
              })()}
              {/*
                TEAM B'S NAME IS THE DROPDOWN. Every other manager in the league, in name order, and
                never you — `otherRosters` already excludes the viewer's own team. Choosing one loads
                that manager's players and picks below, under their name and league image. It used to
                be a second control under a heading that said the same name; one is enough.
              */}
              {!side.isYou && otherRosters.length > 0 ? (
                <label className="af-tc-partner-select af-tc-team-picker">
                  <span className="sr-only">{partnerSelectCopy.allManagers}</span>
                  <select
                    value={partnerRosterId ?? ''}
                    onChange={(e) => {
                      setPartnerRosterId(e.target.value || null)
                      /* The verdict belonged to the previous counterparty. */
                      setResult(null)
                    }}
                  >
                    <option value="">{partnerSelectCopy.chooseManager}</option>
                    {[...otherRosters]
                      .sort((a, b) => (a.ownerName ?? '').localeCompare(b.ownerName ?? ''))
                      .map((r) => (
                        <option key={r.rosterId} value={r.rosterId}>
                          {r.ownerName ?? copy('Another manager')} ({partnerSelectCopy.record(r.wins, r.losses, r.ties)})
                        </option>
                      ))}
                  </select>
                </label>
              ) : (
                <span className="af-tc-team-name">{side.label}</span>
              )}
              {side.isYou ? <span className="af-tc-you">{copy('YOU')}</span> : null}
            </div>
            {/*
              The side's label and running total in one bar, KTC-style, so the two numbers being
              compared sit at the top of each side instead of below a roster list.
            */}
            <div className="af-tc-total af-tc-side-bar">
              <span>
                {copy(side.isYou ? 'You send' : 'You get')}
                {unpricedCount(side.lines) > 0 ? (
                  <span className="af-tc-total-note">{copy(" · ")}{unpricedCount(side.lines)}{copy(" unpriced")}</span>
                ) : null}
                {spotCredit?.side === side.side ? (
                  <span className="af-tc-total-note" data-testid="trade-side-roster-spot">{copy(" · ")}{copy(spotCredit.spots === 1 ? 'incl. open roster spot' : 'incl. open roster spots')} {money(spotCredit.value)}</span>
                ) : null}
              </span>
              <b className="af-num">{(() => { const t = sideTotal(side.lines, side.side); return t == null ? '—' : t.toLocaleString(getAppIntlLocale()) })()}</b>
            </div>

            {side.lines.length === 0 ? (
              <p className="af-tc-row-sub">{copy('Nothing added yet.')}</p>
            ) : (
              side.lines.map((l, i) => (
                <div
                  key={`${side.label}-${l.name}-${i}`}
                  className="af-tc-row"
                  data-kind={kindOf(l)}
                >
                  {/*
                    ⚠ THE GLYPH IS THE FALLBACK, NOT THE LOSER. A headshot is absent for every pick,
                    every FAAB line and every player added by search, so replacing the glyph
                    outright would leave those rows with a hole where the others have a face. The
                    two occupy the same slot and the same size, so a mixed side stays aligned.
                  */}
                  {l.imageUrl ? (
                    <span className="af-tc-headshot" aria-hidden="true">
                      <FallbackImg
                        src={l.imageUrl}
                        alt=""
                        loading="lazy"
                        fallback={
                          <span className="af-tc-glyph" style={{ background: glyphFor(l).color }}>
                            {glyphFor(l).glyph}
                          </span>
                        }
                      />
                    </span>
                  ) : kindOf(l) === 'player' && l.position ? (
                    /* A player with no headshot reads the same here as in the roster list: position, in its colour. */
                    <span className="af-tc-headshot" aria-hidden="true" data-pos={positionTone(l.position)}>
                      <span className="af-tc-headshot-fallback">{positionGlyph(l.position, l.name)}</span>
                    </span>
                  ) : (
                    <span className="af-tc-glyph" style={{ background: glyphFor(l).color }}>
                      {glyphFor(l).glyph}
                    </span>
                  )}
                  <span className="af-tc-row-body">
                    {cardForTradePlayer(side.side, i) ? <button type="button" className="af-tc-row-name" style={{background:'none',border:0,color:'inherit',padding:0,textAlign:'left',cursor:'pointer'}} onClick={() => {const card=cardForTradePlayer(side.side,i);if(card)playerCard.open(card)}} aria-label={`Open ${l.name} player card and value history`}>{l.name}</button> : <span className="af-tc-row-name">{l.name}</span>}
                    <span className="af-tc-row-sub">
                      {l.position ? (
                        <span className="af-tc-pos" data-pos={positionTone(l.position)}>
                          {l.position}
                        </span>
                      ) : null}
                      {l.team ? (
                        <span className="af-tc-row-team">
                          {crestFor(l) ? <FallbackImg src={crestFor(l) as string} alt="" loading="lazy" fallback={null} /> : null}
                          {l.team}
                        </span>
                      ) : null}
                      {/*
                        An asset with no price gets a tag, not a zero — a player or a pick. A pick
                        is unpriced only when it has no round, which is rare but real.
                        FAAB gets no tag: before Analyze it is waiting for the verdict's
                        conversion rather than missing a price, and the reason below says so.
                      */}
                      {/* AllFantasy's own projection for this week — display only, never graded. */}
                      {l.afProjection != null ? (
                        <span className="af-tc-af" title={copy("AllFantasy projection this week, under this league's scoring")}>{copy("AF ")}{l.afProjection.toFixed(1)}
                        </span>
                      ) : null}
                      {l.marketValue == null && kindOf(l) !== 'faab' ? (
                        <span className="af-tc-tag" data-tone="bad">
                          {copy('Unpriced')}
                        </span>
                      ) : null}
                    </span>
                    {l.seasonStatsSummary?.length ? <span className="af-tc-row-sub">{l.seasonStatsSummary.join(' · ')}</span> : null}
                    {/*
                      WHY, IN WORDS (item #5). The dash and the tag said "no price"; they never said
                      whether that is a defender the feed will never cover, a feed that failed to
                      load, or a player we could not identify — three different next steps.
                    */}
                    {l.marketValue == null && l.unpricedWhy ? (
                      <span className="af-tc-unpriced-why">{l.unpricedWhy}</span>
                    ) : null}
                  </span>
                  <StockMark stock={l.stock} delta={l.stockDelta} basis={l.stockBasis} form={l.stockForm} />
                  <span
                    className="af-tc-row-value"
                    data-unpriced={valueOf(l) == null ? 'true' : undefined}
                  >
                    {money(valueOf(l))}
                    <LeagueMove line={l} />
                  </span>
                  <button
                    type="button"
                    className="af-tc-remove"
                    onClick={() => removeAsset(side.side, i)}
                    aria-label={`Remove ${l.name}`}
                  >{copy(" × ")}</button>
                </div>
              ))
            )}

            {/*
              ⚠ ON A PHONE THE PICKER IS A SHEET AND THE BUTTON STAYS. The sheet is portalled to
              <body> so no ancestor's transform or backdrop-filter can become its containing block
              and clip a `position: fixed` overlay to the card; the button remains in place so the
              card does not jump when the sheet opens or closes.
            */}
            {picking === side.side && !isPhone ? (
              renderPicker(side.side)
            ) : (
              <button
                type="button"
                className="af-tc-add"
                aria-haspopup={isPhone ? 'dialog' : undefined}
                onClick={(e) => openPicker(side.side, e.currentTarget)}
              >
                <span className="af-tc-add-icon" aria-hidden>⌕</span>
                {copy(side.isYou ? 'Search your players, picks or FAAB' : 'Search their players or picks')}
              </button>
            )}
            {picking === side.side && isPhone && typeof document !== 'undefined'
              ? createPortal(
                  /*
                    ⚠ THE TOKENS LIVE ON `.af-core` AND `.af-tc`, AND A PORTAL LEAVES BOTH BEHIND.
                    Without this wrapper every `var(--surface)` in the sheet resolves to nothing.
                    `display: contents` (af-trade-center.css) keeps the wrapper out of layout while
                    custom properties still inherit through it; the theme itself is keyed on
                    `html[data-mode]`, so light and AF modes reach the sheet unchanged.
                  */
                  <div className="af-core af-tc af-tc-sheet-root">
                    <TradeAssetSheet
                      label={side.side === 'give' ? 'Add an asset you send' : `Add an asset ${theirLabel} sends`}
                      onClose={() => setPicking(null)}
                      openerRef={sheetOpenerRef}
                    >
                      {renderPicker(side.side)}
                    </TradeAssetSheet>
                  </div>,
                  document.body,
                )
              : null}

            {/*
              🛑 WHAT THIS TEAM ACTUALLY HAS, ON THE SCREEN.
              Guap: "right now I don't know what either team has." The roster was already fetched
              and already passed to the picker — it was just rendered INSIDE the modal, so the
              page never showed it. Adding an asset should not be the only way to find out who is
              on a roster.

              ⚠ THE SAME ROW COMPONENT THE PICKER USES. A second copy of this markup is how the
              pick price ended up needing three separate fixes; one player must not look different
              in the list and in the deal.
            */}
            {(() => {
              const r = side.side === 'give' ? myRoster : partnerRoster
              const chosen = side.side === 'give' ? giveAssets : getAssets
              /*
                ⚠ MATCHED ON ID, NOT NAME. Two players share a name often enough that a name key
                would grey out the wrong man, and `playerId` is what the roster rows carry.
              */
              const inDeal = new Set(
                chosen.flatMap((a) => (a.kind === 'player' && a.playerId ? [a.playerId] : [])),
              )
              if (!r) {
                /*
                  ⚠ "WE DO NOT KNOW WHOSE ROSTER" IS NOT "THEY HOLD NOTHING", and the copy has to
                  keep them apart — the same rule the picker and the cross-league strip carry.
                */
                return side.side === 'get' ? (
                  <p className="af-tc-row-sub">{copy(" Pick a team above to see what they hold. ")}</p>
                ) : null
              }
              const players = r.players ?? []
              if (players.length === 0) {
                return (
                  <p className="af-tc-row-sub">{copy(" No players are listed on this roster yet. ")}</p>
                )
              }
              return (
                <details className="af-tc-roster" open={rostersOpenAtStart}>
                  <summary className="af-tc-roster-head">
                    <span className="af-label af-tc-roster-label">
                      {/* "Gridiron Ghosts' roster", not "Gridiron Ghosts's roster". */}
                      {copy(r.ownerName ? `${r.ownerName}${/s$/i.test(r.ownerName) ? "'" : "'s"} roster` : 'On this roster')}{copy(" · ")}{players.length}
                    </span>
                    <span className="af-tc-row-sub af-tc-roster-hint">{copy("Tap a player to add them")}</span>
                    <span className="af-tc-row-sub af-tc-roster-browse">{copy('Browse roster')}</span>
                    <span className="af-tc-roster-chev" aria-hidden="true" />
                  </summary>
                  {/*
                    Capped and scrollable: two full rosters open at once would push the verdict —
                    the thing the page exists for — below the fold on every screen.
                  */}
                  <div className="af-tc-roster-list">
                    <GroupedRosterRows players={players} render={(pl) => (
                      <RosterPlayerRow
                        key={pl.id}
                        player={pl}
                        sport={props.sport}
                        onAdd={() => addAsset(side.side, rosterPlayerAsset(pl, props.sport))}
                        added={Boolean(pl.id && inDeal.has(pl.id))}
                      />
                    )} />
                  </div>
                </details>
              )
            })()}

            {/* This week's AllFantasy points on this side, beside the value total. Not part of the grade. */}
            {/*
              The explanation was a `title` on this row — hover-only, so a phone never showed it. It is
              the shared "?" now, on the first card that has the total (two identical tips side by side
              are noise; see InfoTip).
            */}
            {afWeekTotal(side.lines) != null ? (
              <div className="af-tc-total af-tc-total--af">
                <span>
                  {copy("AF this week")}
                  {side.side === (afWeekTotal(give) != null ? 'give' : 'get') ? <TopicTip topic="tradeAfThisWeek" /> : null}
                </span>
                <b className="af-num">{afWeekTotal(side.lines)!.toFixed(1)}</b>
              </div>
            ) : null}
          </div>
        ))}
      </div>

      {/*
        ⚠ HIDDEN WHEN THE FORMAT BLOCKS THE DEAL, for the same reason the
        verdict is: a bar under a "this cannot happen" banner still gets read as
        a comparison.
      */}
      {balance && !blocked ? (
        <div className="af-tc-balance">
          <div className="af-tc-balance-head">
            <span className="af-label">{copy('Value balance')}</span>
            <TopicTip topic="tradeValueBalance" />
            <span className="af-tc-row-sub">{copy('priced assets only')}</span>
            <span className="af-tc-spacer" />
            <span
              className="af-tc-balance-delta af-num"
              data-tone={
                balance.diff == null ? 'faint' : balance.diff > 0 ? 'good' : balance.diff < 0 ? 'bad' : 'muted'
              }
            >
              {balance.diff == null
                ? copy('Nothing priced on one side')
                : balance.diff === 0
                  ? copy('Even on priced value')
                  : `${balance.diff > 0 ? '+' : '−'}${Math.abs(balance.diff).toLocaleString(getAppIntlLocale())} ${copy('to you')} · ${balance.pct}% ${copy('apart')}`}
            </span>
          </div>
          {/*
            ONE BAR, THE PHONE METER'S READING. It was two colours meeting where the sides split —
            red for what you send, green for what you get — which read as bad and good rather than
            as a lean. Now the fill is your GET share against a middle tick, coloured by where the
            deal leans, with the same words the phone bar uses.
          */}
          {balance.givePct != null && lean ? (
            <div className="af-tc-meter af-tc-balance-meter" data-tone={lean.tone}>
              <span className="af-tc-meter-track" aria-hidden>
                <span className="af-tc-meter-fill" style={{ width: `${100 - balance.givePct}%` }} />
              </span>
              <span className="af-tc-meter-label">{copy(lean.text)}</span>
            </div>
          ) : null}
          <div className="af-tc-balance-ends af-num">
            <span data-side="give">{copy('You send')}{copy(" · ")}{money(balance.give)}</span>
            <span data-side="get">{copy('You get')}{copy(" · ")}{money(balance.get)}</span>
          </div>
        </div>
      ) : null}

      {error ? <p className="af-tc-nosignal">{error}</p> : null}

      <div className="af-tc-actions">
        <p className="af-tc-caption">{copy(" Grades here are projected, not realized — they price the deal as it stands today rather than how it turns out. ")}</p>
        {/*
          Hidden at phone width by the stylesheet: there the pinned balance bar carries the one
          button that grades the deal, and a second one down here read as a different action.
        */}
        <button
          type="button"
          className="af-btn af-tc-actions-analyze"
          onClick={analyze}
          disabled={busy || (giveAssets.length === 0 && getAssets.length === 0)}
        >
          {copy(busy ? 'Analyzing…' : 'Analyze this trade')}
        </button>
        <button
          type="button"
          className="af-btn af-btn--ghost"
          onClick={() => void saveDraft()}
          disabled={!props.league?.id || (giveAssets.length === 0 && getAssets.length === 0)}
        >{copy(" Save draft ")}</button>
        <button type="button" className="af-btn af-btn--ghost" onClick={askChimmy}>{copy(" Ask Chimmy to explain ")}</button>
        {result && !noSignal && give.length > 0 && get.length > 0 ? (
          <button type="button" className="af-btn af-btn--ghost" onClick={shareProposalCard} disabled={cardState === 'working'}>
            {cardState === 'working'
              ? 'Building card…'
              : cardState === 'downloaded'
                ? 'Card saved ✓'
                : cardState === 'shared'
                  ? 'Shared ✓'
                  : cardState === 'failed'
                    ? 'Retry share card'
                    : 'Share card'}
          </button>
        ) : null}
      </div>

      {/*
        ⚠ THE VERDICT IS SUPPRESSED WHEN THE FORMAT BLOCKS THE DEAL. A score
        beneath a "this cannot happen" banner still gets read as a score.
      */}
      {/*
        The analysis takes several seconds — league values plus a written read. The only sign of it
        used to be the button label, on a control the manager had just scrolled away from, so the
        page looked idle. The slot the verdict will fill says what is happening instead.
      */}
      {busy && !result ? (
        <section className="af-tc-verdict af-tc-verdict--pending" aria-busy="true" aria-live="polite">
          <span className="af-label af-tc-verdict-eyebrow">{copy('The verdict')}</span>
          <p className="af-tc-verdict-pending-copy">
            {copy('Pricing this deal against your league’s values and rosters — usually 5 to 15 seconds.')}
          </p>
          <span className="af-tc-verdict-pending-bar" aria-hidden />
        </section>
      ) : null}

      {result && !blocked ? (
        <section ref={verdictRef} className="af-tc-verdict">
          <div className="af-tc-verdict-head">
            <span className="af-label af-tc-verdict-eyebrow">{copy(rotoAdvice ? 'Rotisserie trade outlook' : 'The verdict')}</span>
            <span className="af-tc-row-sub">
              {copy(rotoAdvice ? 'Projected category standings and player values'
                : serverGrade?.graded && serverGrade.letterBasis === 'your_team' ? 'value today, for each team — not a points forecast'
                : 'value today — not roster fit or future points')}
            </span>
            <TopicTip topic="tradeGrade" />
          </div>

          {/*
            What the grade is priced in, always, so a letter never appears without its rules.
            The shared trade-value letter uses this league's chart and scoring. Personal roster
            utility is shown separately, so completion cannot remove a factor from the headline grade.
          */}
          {result.valueBasis ? (
            <p className="af-tc-basis">
              <b>{copy(rotoAdvice ? 'Player value reference' : result.valueBasis.graded === 'league' ? 'Graded on league value' : 'Graded on market value')}</b>
              <span>{copy(result.valueBasis.label)}</span>
            </p>
          ) : null}
          <details className="af-tc-grade-method">
            <summary>{copy(rotoAdvice ? 'How player values were calculated' : 'How this was graded')}</summary>
            <p>{copy(result.grade?.basis ?? result.valueBasis?.label ?? 'Current available market values.')}</p>
            <p>{copy(serverGrade?.graded && serverGrade.letterBasis === 'your_team'
              ? 'Your grade compares value, adjusted for your roster and your place in the standings. It doesn’t predict whether they’ll accept or how players will score.'
              : 'The grade compares value only. Roster fit, whether they’ll accept, and how players score are separate.')}</p>
            {analyzedAt ? <p>{copy('Evaluated')} {new Date(analyzedAt).toLocaleString(tradeIntlLocale(language))}{copy(".")}</p> : null}
            {serverGrade?.graded ? <ul>{serverGrade.lines.map((line, index) => <li key={`${line.side}-${line.name}-${index}`}>{copy(line.side === 'give' ? 'You send' : 'You receive')} {line.name}{copy(": ")}{line.leagueValue == null ? copy('unpriced') : money(line.leagueValue)}</li>)}
              {/* The roster-spot credit is already inside the totals (`rosterSpotCharge.ts`); shown so they add up. */}
              {serverGrade.rosterSpot ? <li data-testid="trade-roster-spot">{copy(serverGrade.rosterSpot.side === 'give'
                ? 'Roster spot you give up — you receive more players, so a full roster drops one'
                : 'Roster spot you gain — you receive fewer players, so you can add one')}{serverGrade.rosterSpot.spots > 1 ? ` ×${serverGrade.rosterSpot.spots}` : ''}{copy(": ")}{money(serverGrade.rosterSpot.value)}</li> : null}</ul> : null}
          </details>
          {/*
            Which league type that chart is for, and whether anyone confirmed it. The league-type
            control sits in this page's header (CoreLeagueContextBar, `#league-type`).
          */}
          {result.tradeAdvice ? <TradeAdvicePanel advice={result.tradeAdvice} onDraft={rosterData ? loadTradeOption : undefined} /> : null}
          {serverGrade ? <TradeDecisionSummary grade={serverGrade} evaluatedAt={analyzedAt} gaps={result.dataGaps} visual={result.visualImpact} /> : null}
          {serverGrade?.graded && !depthLocked ? <TradeEvidencePanel grade={serverGrade} evaluatedAt={analyzedAt} gaps={result.dataGaps} /> : null}
          {serverGrade && !depthLocked ? <TradeValueChart grade={serverGrade} /> : null}
          {result.visualImpact ? <><LineupImpactChart impact={result.visualImpact.impact} /><p className="af-tc-row-sub">{copy(result.visualImpact.reason??'')} {result.visualImpact.rostersStale ? copy('Roster data may be stale; sync before acting.') : ''} {copy('Picks and FAAB are outside the weekly lineup simulation.')}</p></> : null}
          <TradeReactionSettings />
          <TradePackageCost cost={result.visualImpact?.packageCost} />
          {serverGrade?.graded ? (
            <div className="af-tc-grade-row" data-testid="trade-grade-row">
              <span>{copy(serverGrade.letterBasis === 'your_team' ? 'Your grade, for your team' : 'Your grade')} {serverGrade.letter} <TradeReaction letter={serverGrade.letter} /></span>
              {serverGrade.letterBasis === 'your_team' && serverGrade.market ? (
                <span data-testid="trade-grade-market">{copy('Market')} {serverGrade.market.letter}</span>
              ) : null}
              <span>{copy(serverGrade.partnerLetterBasis === 'their_team' ? 'Their grade, for their team' : serverGrade.letterBasis === 'your_team' ? 'Their grade, on the market' : 'Their grade')} {serverGrade.partnerLetter} <TradeReaction letter={serverGrade.partnerLetter} /></span>
            </div>
          ) : null}
          {/* A letter the standings moved always says so, for both teams, with or without the paid detail. */}
          {serverGrade?.graded && (serverGrade.standingNotes?.you || serverGrade.standingNotes?.partner) ? (
            <div data-testid="trade-standing-notes">
              {serverGrade.standingNotes.you ? <p className="af-tc-row-sub"><b>{copy('You')}</b>{copy(": ")}{copy(serverGrade.standingNotes.you)}</p> : null}
              {serverGrade.standingNotes.partner ? <p className="af-tc-row-sub"><b>{theirLabel}</b>{copy(": ")}{copy(serverGrade.standingNotes.partner)}</p> : null}
            </div>
          ) : null}
          {/* Why the values moved, measured from completed trades — verbatim from the grade, as Chimmy cites it. */}
          {!depthLocked ? <TradeMarketEvidence grade={serverGrade} copy={copy} /> : null}
          <LeagueTypeGradeNote basis={result.grade?.leagueType} confirmHref="#league-type" />
          {serverGrade?.graded ? (
            <p className="af-tc-row-sub" data-testid="trade-value-grade-basis">
              {copy(serverGrade.letterBasis === 'your_team'
                ? 'Your grade is for your team: league value, adjusted for your roster and whether you’re playing for this season. A player who fills an empty starting spot counts for more; extra depth counts for less. The market grade is the same trade on league value alone — that’s what trade history shows. Values change over time, so a later grade can differ.'
                : 'This grade uses the same rules as your trade history and emails. Values change over time, so a later grade can differ.')}
              {serverGrade.partnerLetterBasis === 'their_team' ? <>{' '}{copy('The other team is graded the same way, on its own roster and standing, so both teams can win a trade.')}</> : null}
            </p>
          ) : null}
          {result?.evaluationReceipt?.status === 'saved' ? <p><Link href={result.evaluationReceipt.href}>{copy('Open this saved grade')}</Link>{copy(" · ")}{copy('Values saved')} {new Date(result.evaluationReceipt.evaluatedAt).toLocaleString(tradeIntlLocale(language))}{copy(".")}</p>
            : result?.evaluationReceipt?.status === 'unavailable' ? <p role="status">{copy('We couldn’t save this grade. Take a screenshot if you want to keep it.')}</p> : null}
          {serverGrade?.graded && serverGrade.rosterFit && !depthLocked ? (
            <div className="af-tc-cap-check" data-testid="trade-roster-fit">
              <div className="af-label">{copy(serverGrade.letterBasis === 'your_team' ? 'How it fits your roster · used for your grade' : 'How it fits your roster')} <TopicTip topic="tradeRosterFit" /></div>
              <p>{copy('Value to your team:')} {money(Math.round(serverGrade.rosterFit.giveValue))} {copy('sent,')} {money(Math.round(serverGrade.rosterFit.getValue))} {copy('received.')}
                {' '}{copy('This shows how the trade fits your roster. It doesn’t predict who wins the trade.')}</p>
              {serverGrade.rosterFit.moves.map((move, index) => (
                <p key={`${move.side}:${move.name}:${index}`}>
                  {move.name}{copy(": ")}{money(Math.round(move.base))} {copy('market →')} {money(Math.round(move.leagueValue))} {copy('for your team.')} {asSentence(move.reasons.map(reason=>copy(reason)).join('; '))}{copy(". ")}</p>
              ))}
            </div>
          ) : null}

          {result.salaryCap && result.salaryCap.status !== 'not_applicable' ? (
            <div className="af-tc-cap-check" role="status">
              <div className="af-label">{copy("Salary-cap affordability")}</div>
              {result.salaryCap.status === 'unavailable' ? (
                <p>{copy(result.salaryCap.reason)}{copy(" The value grade does not establish cap legality.")}</p>
              ) : (
                <>
                  <p>{copy(result.salaryCap.legal ? 'Both teams satisfy configured cap and floor rules across recorded commitment years.' : 'This package fails configured cap or floor rules. Review the years below before proposing it.')}</p>
                  <ul>
                    {result.salaryCap.contracts.map((c, i) => <li key={`${c.side}-${c.name}-${i}`}>{c.side === 'give' ? 'You send' : 'You receive'} {c.name}{copy(": salary ")}{money(c.salary)}{copy(" through ")}{c.expires}</li>)}
                  </ul>
                  <ul>
                    {result.salaryCap.impact.years?.map(y => <li key={y.capYear}>
                      <strong>{y.capYear}</strong>{copy(" · Your post-trade cap room ")}{money(y.fromCap - y.fromCapHit)}{copy(" · ")}{theirLabel} {money(y.toCap - y.toCapHit)}
                      <span className="af-tc-row-sub">{copy("Your commitments ")}{money(y.fromCapHit)}{copy(" / cap ")}{money(y.fromCap)}{copy(" · Their commitments ")}{money(y.toCapHit)}{copy(" / cap ")}{money(y.toCap)}{copy(" · ")}{copy(y.fromLegal && y.toLegal ? 'Passes configured rules' : 'Fails cap or floor rules')}</span>
                    </li>)}
                  </ul>
                  <p className="af-tc-row-sub">{copy("Includes current contracts and dead money, but not unsigned rookies or future moves. It’s checked again when the trade is accepted.")}</p>
                </>
              )}
            </div>
          ) : null}
          <div className="af-tc-verdict-row">
            {yourGrade || theirGrade ? (
              <div className="af-tc-grade-row">
                {[
                  // A your-team letter is labelled as one, and the league-value letter sits beside it (2026-10-10).
                  ...(serverGrade?.graded && serverGrade.letterBasis === 'your_team' && serverGrade.market
                    ? [
                        { label: copy('You, for your team'), letter: yourGrade },
                        { label: copy('Market'), letter: serverGrade.market.letter },
                        { label: `${theirLabel}${copy(serverGrade.partnerLetterBasis === 'their_team' ? ', for their team' : ', on the market')}`, letter: theirGrade },
                      ]
                    : [
                        { label: copy('You'), letter: yourGrade },
                        { label: theirLabel, letter: theirGrade },
                      ]),
                ].map((g) =>
                  g.letter ? (
                    <div key={g.label} className="af-tc-grade" data-letter={g.letter}>
                      <span className="af-tc-grade-letter">{g.letter}</span>
                      <span className="af-tc-grade-for">{g.label}</span>
                    </div>
                  ) : null,
                )}
              </div>
            ) : null}
            <span className="af-tc-spacer" />
            <div className="af-tc-score">
              {!noSignal && typeof result.fairnessScore === 'number' ? (
                <span className="af-tc-score-num af-num">
                  {Math.round(result.fairnessScore)}
                  <small>{copy("/100")}</small>
                </span>
              ) : null}
              <span className="af-tc-score-labelrow">
                <strong className="af-tc-score-label">
                  {noSignal ? copy('Grade unavailable') : result.labels?.fairnessLabel ? copy(result.labels.fairnessLabel) : copy('No verdict')}
                </strong>
                {!noSignal && typeof result.fairnessScore === 'number' ? <TopicTip topic="tradeFairnessScore" /> : null}
              </span>
              {!noSignal && !serverGrade?.graded && result.labels?.confidenceLabel ? (
                <span className="af-tc-conf">{copy(result.labels.confidenceLabel)}</span>
              ) : null}
            </div>
          </div>

          {/*
            ⚠ THE TRACK IS SIGNED, AND THE ENDS SAY WHICH WAY. The console's
            fairnessScore is `50 + 50·tanh((get − give) / …)` — 50 is even,
            below it the deal favours the other side, above it favours the
            viewer. The dot used to sit on an unlabelled bar; a manager reading
            41 could not tell whether that was good or bad for them.
          */}
          {!noSignal && typeof result.fairnessScore === 'number' ? (
            <div className="af-tc-track-wrap">
              <div className="af-tc-track">
                <span className="af-tc-track-mid" aria-hidden />
                <span
                  className="af-tc-dot"
                  style={{ left: `${Math.max(0, Math.min(100, result.fairnessScore))}%` }}
                />
              </div>
              <div className="af-tc-track-ends af-label" aria-hidden>
                <span>{copy('Favours')} {theirLabel}</span>
                <span>{copy('Even')}</span>
                <span>{copy('Favours you')}</span>
              </div>
            </div>
          ) : null}

          {/*
            gradeScale.ts: C spans a wide band, so a trade we know nothing about
            lands mid-C and reads identically to a genuinely even one. This is
            the callout that keeps those apart.
          */}
          {noSignal ? (
            serverGrade && !serverGrade.graded ? (
              <p className="af-tc-nosignal">
                {copy('Not graded:')} {copy(serverGrade.reason)}
              </p>
            ) : (
              <p className="af-tc-nosignal">
                {copy('We could not price enough of this deal to stand behind a verdict.')}
              </p>
            )
          ) : null}

          {props.sourceLink ? <div className="af-tc-handoff af-tc-handoff--verdict">
            <SourceActionLink link={props.sourceLink} className="af-tc-handoff-link" />
            <span className="af-tc-handoff-note">{copy("Build here, then send the offer on your league platform.")}</span>
          </div> : null}

          {!noSignal && serverGrade?.graded ? <div className="af-tc-partner-summary">
            <div><strong>{copy("Why ")}{theirLabel}{copy(" might accept")}</strong><p>{copy(theirIncentive)}</p></div>
            <p>{copy(agreementBlocker)}</p>
            <small>{copy("A fair trade isn’t always an accepted one. Their needs and preferences matter too.")}</small>
            {!depthLocked ? <TradePartnerEvidence notes={result.leverageNotes ?? []} rosterRead={serverGrade.partnerLetterBasis === 'their_team'} copy={copy} /> : null}
            {!depthLocked && result.counterOffers?.[0] ? <div className="af-tc-partner-counter">
              <strong>{copy("Make it more even: ")}{copy(result.counterOffers[0].addTo === 'get' ? 'ask for' : 'offer')} {result.counterOffers[0].name}</strong>
              <span>{result.counterOffers[0].balanced ? copy('About even') : `${Math.abs(result.counterOffers[0].grade.percentDiff)}% ${copy('apart')}`}{copy(" once it’s added.")}</span>
              <button type="button" className="af-btn af-btn-ghost" onClick={() => {
                const counter = result.counterOffers?.[0]
                if (!counter) return
                addAsset(counter.addTo, { kind: 'player', name: counter.name,
                  playerId: counter.asset.kind === 'player' ? counter.asset.playerId ?? (counter.asset.providerIdentity ? counter.rosterPlayerId : null) : null,
                  providerIdentity: counter.asset.kind === 'player' ? counter.asset.providerIdentity : undefined,
                  position: counter.position, team: null, value: counter.marketValue })
              }}>{copy("Try this deal")}</button>
            </div> : null}
          </div> : null}

          {movedLines.length > 0 || result.valueBasis?.needGap ? (
            <div className="af-tc-moves">
              <div className="af-label">{copy('Why the values moved')} <TopicTip topic="tradeLeagueValue" /></div>
              {movedLines.length > 0 ? (
                <ul>
                  {movedLines.map((l) => (
                    <li key={l.name}>
                      <span className="af-tc-moves-name">{l.name}</span>
                      <span className="af-num">
                        {money(l.marketValue)}{copy(" &rarr; ")}{money(l.leagueValue)}
                      </span>
                      {(l.adjustments ?? []).map((a) => (
                        <span key={`${a.kind}-${copy(a.reason)}`} className="af-tc-moves-why" data-dir={a.factor > 1 ? 'up' : 'down'}>
                          <b>{pctOf(a.factor)}</b> {copy(a.reason)}
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
              ) : null}
              {result.valueBasis?.needGap ? (
                <p className="af-tc-row-sub">{copy('Roster need was not priced: we could not see')} {copy(result.valueBasis.needGap)}{copy(".")}</p>
              ) : null}
            </div>
          ) : null}

          {!noSignal && (result.counterOffers ?? []).length > 0 ? (
            <div className="af-tc-moves af-tc-counters">
              <div className="af-label">{copy('Ways to even it out')}</div>
              <p className="af-tc-row-sub">{copy('Each idea is graded the same way as your trade. Grades compare value only — they don’t predict whether the other manager will accept.')}</p>
              <ul>
                {result.counterOffers!.map(counter => (
                  <li key={`${counter.addTo}-${counter.rosterPlayerId}`}>
                    <strong>{copy(counter.addTo === 'get' ? 'Ask for' : 'Offer')} {counter.name}</strong>
                    {serverGrade ? <p className="af-tc-row-sub">{copy(counterDecision({before:serverGrade,after:counter.grade,addTo:counter.addTo,cost:result.visualImpact?.packageCost,language}))}</p> : null}
                    <span className="af-tc-row-sub">{copy('Market value')} {money(counter.marketValue)}{copy(" · ")}{copy('Value in your league')} {money(counter.assetLeagueValue)}</span>
                    <span className="af-tc-row-sub">
                      {copy('You')} {counter.grade.letter}{copy(" / ")}{theirLabel} {counter.grade.partnerLetter}{copy(" · ")}{counter.balanced ? copy('About even') : `${Math.abs(counter.grade.percentDiff)}% ${copy('apart')}`}{copy(" · ")}{money(counter.remainingGap)} {copy('gap left')}
                    </span>
                    <button type="button" className="af-btn af-btn-ghost" onClick={() => addAsset(counter.addTo, { kind: 'player', name: counter.name,
                      playerId: counter.asset.kind === 'player'
                        ? counter.asset.playerId ?? (counter.asset.providerIdentity ? counter.rosterPlayerId : null) : null,
                      providerIdentity: counter.asset.kind === 'player' ? counter.asset.providerIdentity : undefined,
                      position: counter.position, team: null, value: counter.marketValue })}>
                      {copy('Add to proposal')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {(result.dataGaps ?? []).length > 0 ? (
            <>
              <div className="af-label">{copy('What we couldn’t see')}</div>
              <ul className="af-tc-gaps">
                {(result.dataGaps ?? []).map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}

      {/* A moment of value: re-ask once, after one dismissal, under a trade grade (lib/import-nudge). */}
      {result && !blocked && props.league?.id ? <ImportOtherLeaguesCard placement="value_moment" leagueId={props.league.id} /> : null}

      {/*
        The proposal sits AFTER the verdict, not beside the builder. Sending a
        deal is the last thing you do, and putting the button next to the assets
        invites sending one before it has been priced.
      */}
      {/*
        Wrapped rather than tagged: the panel owns its own root element. `display: contents` on the
        wrapper (stylesheet) keeps it out of the page's flex gap on every width.
      */}
      {props.embedded ? null : (
        <>
      <div className="af-tc-mstep-wrap">
      <TradeProposePanel
        leagueId={props.league?.id ?? null}
        give={giveAssets}
        get={getAssets}
        rosters={rosterData?.rosters ?? null}
        viewerRosterId={rosterData?.viewerRosterId ?? null}
        partnerRosterId={partnerRosterId}
        onChoosePartner={setPartnerRosterId}
        sport={props.sport}
        onDraftEdit={busy ? undefined : (side, draft) => {
          setDraftTouched(true)
          setRecoverableDraft(null)
          setPicking(null)
          setResult(null)
          setAnalyzedAt(null)
          setError(null)
          if (side === 'give') setGiveAssets(draft)
          else setGetAssets(draft)
        }}
        counteringTradeId={countering?.tradeId ?? null}
        counteringLabel={countering?.label ?? null}
        onCancelCounter={() => setCountering(null)}
        onSent={() => {
          /*
           * Counter mode is armed for ONE send. Leaving it armed after a successful
           * counter would point the next send at a trade the engine has already
           * closed, and the second attempt would fail with a message about a trade
           * the manager thinks they are done with.
           */
          setCountering(null)
          setInboxReloadToken((n) => n + 1)
        }}
      />
      </div>
        </>
      )}

      {/* Additive context. Never merged with the verdict above. */}
      {result ? (
        <details className="af-tc-analysis-fold">
          <summary>{copy("Schedule, roster, and format notes")}</summary>
          <div className="af-tc-notes">
          {NOTE_GROUPS.map((g) => {
            const notes = (result[g.key] as string[] | undefined) ?? []
            if (notes.length === 0) return null
            /* Already on screen as the banner that suppressed the verdict. */
            if (g.key === 'formatNotes' && blocked) return null
            return (
              <div key={g.tone} className="af-tc-note" data-tone={g.tone}>
                <p className="af-tc-note-title">{copy(g.title)}</p>
                {notes.map((n) => (
                  <p key={n}>{n}</p>
                ))}
              </div>
            )
          })}
          </div>
        </details>
      ) : null}

      {result && depthAccess && depthLocked && !blocked && !noSignal ? (
        <div className="af-tc-mstep-wrap">
          <CoreDepthLock
            access={depthAccess}
            what={lockSubjectText('The full trade breakdown', language)}
            benefit={depthCopy.tradeBreakdownBenefit}
            showExample
            source="lock_trade_breakdown"
            lang={language}
          >
            <TradeReviewLink
              draft={{
                give: giveAssets.filter(valuedByVerdict),
                get: getAssets.filter(valuedByVerdict),
                leagueId: props.league?.id,
                format: props.dynasty ? 'dynasty' : props.leagueType === 'keeper' ? 'keeper' : 'redraft',
                sport: normalizeToSupportedSport(props.sport),
              }}
              source="lock_trade_breakdown"
              viewerId={props.viewerId}
              storageError={depthCopy.tradeDraftStorageError}
            >
              {depthCopy.tradeReviewWithTokens}
            </TradeReviewLink>
          </CoreDepthLock>
        </div>
      ) : !depthLocked && intel ? (
        <details className="af-tc-analysis-fold">
        <summary>{copy("Deeper trade strategy and partner context")}</summary>
        <section className="af-tc-dos" data-section="breakdown">
          {/* Was "Decision OS · this deal" — internal name; the section reads this deal. */}
          <div className="af-label">{copy('This deal')}</div>
          {depthAccess ? <FreeUntilNote access={depthAccess} lang={language} /> : null}
          {noSignal ? <p className="af-tc-why">{copy('Proposal grade unavailable. Priced assets and roster context alone do not establish that the complete trade is fair.')}</p> : intel.why ? <p className="af-tc-why">{copy(intel.why)}</p> : null}

          <div className="af-tc-pairs">
            <div className="af-tc-pair">
              <div className="af-tc-pair-label">{copy('Asset production lean')} <TopicTip topic="tradeProductionLean" /></div>
              <div className="af-tc-pair-value">{intel.whoWinsNow === 'unknown' ? copy('Unavailable') : intel.whoWinsNow ?? '—'}</div>
            </div>
            <div className="af-tc-pair">
              <div className="af-tc-pair-label">{copy('League value lean')}</div>
              <div className="af-tc-pair-value">{noSignal || intel.whoWinsLongTerm === 'unknown' ? copy('Unavailable') : intel.whoWinsLongTerm ?? '—'}</div>
            </div>
          </div>

          <div className="af-tc-incentives">
            <div className="af-tc-incentive" data-side="you">
              <div className="af-tc-pair-label">{copy('Why you may accept')}</div>
              <p>{yourIncentive}</p>
            </div>
            <div className="af-tc-incentive" data-side="them">
              <div className="af-tc-pair-label">{copy('Why')} {theirLabel} {copy('may accept')}</div>
              <p>{copy(theirIncentive)}</p>
            </div>
            <div className="af-tc-incentive" data-side="blocker">
              <div className="af-tc-pair-label">{copy('What may stop agreement')}</div>
              <p>{copy(agreementBlocker)}</p>
            </div>
          </div>

          <div className="af-label">{copy('How these values become advice')}</div>
          <div className="af-tc-value-layers">
            <div><span>{copy('League value')}</span><strong>{money(balance?.give)} {copy('sent value')}{copy(" · ")}{money(balance?.get)} {copy('received value')}</strong></div>
            <div><span>{copy('Roster need')}</span><strong>{result?.needNotes?.[0] ?? copy('No league-specific roster-need edge was measured.')}</strong></div>
            <div><span>{copy('Consolidation')}</span><strong>{give.length} {copy('assets out')}{copy(" · ")}{get.length} {copy('assets in')}{result?.scaleNotes?.[0] ? ` · ${result.scaleNotes[0]}` : ''}</strong></div>
            <div><span>{copy('Team direction')}</span><strong>{result?.postureNotes?.[0] ?? intel?.rebuilderRecommendation ?? copy('Use the contender and rebuilder reads for your current direction.')}</strong></div>
            <div><span>{copy('Data freshness')}</span><strong>{valueSources.length ? `${copy('Latest available')} ${valueSources.join(' + ')} ${copy('snapshots')}` : copy('No priced source was returned for this deal.')}</strong></div>
            <div><span>{copy('Source agreement')}</span><strong>{noSignal ? copy('Pricing coverage is incomplete; no source consensus or proposal verdict is available.') : valueSources.length > 1 ? `${copy('Pricing methods in this deal:')} ${valueSources.join(', ')}. ${copy('Different methods can price different assets; this does not establish independent source agreement.')}` : valueSources.length === 1 ? `${copy('One market source')} (${valueSources[0]}) ${copy('priced the deal, so there is no cross-source consensus yet.')}` : copy('No source comparison is possible until the assets are priced.')}</strong></div>
          </div>

          {/*
            The engine has always returned both reads; this page rendered
            neither. They are the two honest answers to "should I do this",
            because the right one depends on a fact only the manager knows.
          */}
          {!noSignal && (intel.contenderRecommendation || intel.rebuilderRecommendation) ? (
            <div className="af-tc-reads">
              {intel.contenderRecommendation ? (
                <div className="af-tc-read" data-tone="contender">
                  <div className="af-tc-pair-label">{copy('Contender read')}</div>
                  <p>{copy(intel.contenderRecommendation)}</p>
                </div>
              ) : null}
              {intel.rebuilderRecommendation ? (
                <div className="af-tc-read" data-tone="rebuilder">
                  <div className="af-tc-pair-label">{copy('Rebuilder read')}</div>
                  <p>{copy(intel.rebuilderRecommendation)}</p>
                </div>
              ) : null}
            </div>
          ) : null}

          {(intel.tradeWarnings ?? []).length > 0 ? (
            <>
              <div className="af-label">{copy('Warnings')}</div>
              <ul className="af-tc-list af-tc-list--warn">
                {(intel.tradeWarnings ?? []).map((w) => (
                  <li key={w}>{copy(w)}</li>
                ))}
              </ul>
            </>
          ) : null}

          {!noSignal && (intel.rebalanceSuggestions ?? []).length > 0 ? (
            <>
              <div className="af-label">{copy('Rebalance ideas')}</div>
              <ul className="af-tc-list">
                {(intel.rebalanceSuggestions ?? []).map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </>
          ) : null}

          {(intel.alternateTargets ?? []).length > 0 ? (
            <>
              <div className="af-label">{copy('Counter targets')}</div>
              <ul className="af-tc-list">
                {(intel.alternateTargets ?? []).map((t) => (
                  <li key={t.name}>
                    {t.name}
                    {t.position ? ` · ${t.position}` : ''}{copy(" — ")}{money(t.marketValue)}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {intel.alternateTargetsNote ? (
            <p className="af-tc-row-sub">{copy(intel.alternateTargetsNote)}</p>
          ) : null}
        </section>
        </details>
      ) : null}

      {/* Competitive Edge: the partner's own trade record, once there is a deal with them to read it against. */}
      {result && partnerRoster ? (
        <div className="af-tc-mstep-wrap">
          <TradeCompetitiveEdge
            access={props.edgeAccess ?? null}
            edge={result.competitiveEdge}
            partnerName={theirLabel}
          />
        </div>
      ) : null}

      </>
      )}

      {/*
        ── EVERYTHING ELSE, IN ONE FOLD (2026-11-13) ───────────────────────────────────────────────
        Trade ideas, offers and drafts, the trade finder, value alerts and the propose flow each used to
        be its own block between the builder and its Analyze button. They are one fold now, under the
        verdict; its summary says when an offer is waiting on you, so folding hides nothing urgent. A
        `?trade=` link (offersOpen) or a `#trade-finder` link opens it. Children stay mounted while
        closed, so the inbox still loads and still reports its count.
      */}
      {/*
        2026-11-20 — that fold is now the page's one "More detail" (MoreDetail.tsx), same class, same open
        rule; its old summary line ("Trade ideas, offers and drafts…", or the offers-waiting count) is the
        `note`. The Rebuild plan, which sat just above it as a second page-level fold, moved inside
        unchanged. The trade center panel, the history and the league activity below stay on screen.
        Its `onToggle` keeps the same open-state sync the bare <details> had.
      */}
      {props.embedded ? null : (
        <MoreDetail
          id="af-tc-more"
          className="af-tc-fold af-tlg-more"
          open={moreOpen || offersOpen}
          onToggle={(open) => {
            setMoreOpen(open)
            if (!open) setOffersOpen(false)
          }}
          note={needsYou ? <span className="af-tc-fold-badge af-num">{lg.moreWaiting(needsYou)}</span> : lg.moreNote}
          testId="trades-more"
        >
        {/*
          The rebuild plan (lib/trade-intel/rebuildAdvisor.ts) — the healthy alternative to tanking, for a
          team out of the race or rebuilding by choice in a dynasty or keeper league. Open by default for a
          team that is out: that is the moment it matters. AF Pro, behind the same lock as the trade ideas.
        */}
        {(rosterData?.rebuildPlan || rosterData?.rebuildPlanLocked) && !props.embedded ? (
          /* Folded by default (2026-11-14): open, it pushed your offers and the trade history a screen down. */
          <details className="af-tc-fold af-tc-rebuild-fold">
            <summary>
              <span>{copy('Rebuild plan')}</span>
              <span className="af-tc-fold-note">{copy('What to sell, what to keep, who to target')}</span>
            </summary>
            {rosterData?.rebuildPlanLocked && depthAccess ? (
              <CoreDepthLock access={depthAccess} what={lockSubjectText('Your rebuild plan', language)} lang={language} />
            ) : (
              <RebuildPlanCard
                plan={rosterData?.rebuildPlan ?? null}
                onStartWith={(pkg) =>
                  startSuggestedDeal({ rosterId: pkg.rosterId, ownerName: pkg.ownerName, suggestion: { give: pkg.give, get: pkg.get, percentApart: pkg.percentApart } })
                }
              />
            )}
          </details>
        ) : null}

        {otherRosters.length > 0 && !props.embedded ? (
          <details className="af-tc-fold af-tc-ideas">
            <summary>
              <span>{copy('Trade ideas')}</span>
              <span className="af-tc-fold-note">{copy('Who has what you need')}</span>
            </summary>
            {/* Item #8: who is worth trading with, and a deal to start from. */}
            {depthAccess && depthLocked ? (
              <CoreDepthLock access={depthAccess} what={lockSubjectText('Who to trade with', language)} lang={language} />
            ) : (
              <TradePartnerSuggestions
                ranking={partnerRanking}
                selectedRosterId={partnerRosterId}
                onChoose={(rosterId) => {
                  setPartnerRosterId(rosterId)
                  setResult(null)
                }}
                onStartWith={startSuggestedDeal}
              />
            )}
          </details>
        ) : null}

        {props.embedded ? null : (
        <details
          id="af-review-offers"
          className="af-tc-fold af-tc-offers"
          open={offersOpen}
          onToggle={(e) => setOffersOpen(e.currentTarget.open)}
        >
          <summary>
            <span>{copy('Offers, drafts and alerts')}</span>
            {needsYou ? (
              <span className="af-tc-fold-badge af-num">{needsYou} {copy('waiting on you')}</span>
            ) : (
              <span className="af-tc-fold-note">{copy('Inbox, saved drafts, screenshot import')}</span>
            )}
          </summary>
          {props.league?.id ? (
            <div className="af-tc-draft">
              <span>{copy('Saved drafts go to your account, so a deal you start on a phone is here on a laptop.')}</span>
              {workingDraftKey ? <span className="af-tc-row-sub">{copy(deviceDraftAvailable === false
                ? 'Device recovery is unavailable. Use Save draft to save to your account.'
                : 'Unfinished proposals can be resumed on this device. Use Save draft to sync across devices.')}</span> : null}
              <span className="af-tc-spacer" />
              <button type="button" className="af-btn af-btn--ghost" onClick={() => void restoreDraft()}>
                {copy('Restore draft')}
              </button>
              {recoverableDraft && (recoverableDraft.give.length > 0 || recoverableDraft.get.length > 0) ? (
                <button type="button" className="af-btn af-btn--ghost" onClick={() => {
                  setDraftTouched(true)
                  setGiveAssets(recoverableDraft.give)
                  setGetAssets(recoverableDraft.get)
                  setPartnerRosterId(recoverableDraft.partnerRosterId ?? null)
                  setRecoverableDraft(null)
                  setResult(null)
                  setDraftNote('Resumed the unfinished proposal from this device. Analyze it again for current values.')
                  revealBuilder()
                }}>{copy('Resume unfinished proposal')}</button>
              ) : null}
              <button type="button" className="af-btn af-btn--ghost" onClick={() => {
                setDraftTouched(true)
                setRecoverableDraft(null)
                setGiveAssets([])
                setGetAssets([])
                setPartnerRosterId(null)
                setCountering(null)
                setPicking(null)
                setResult(null)
                setError(null)
                setDraftNote('Started a new trade. Your account-saved draft is still available through Restore draft.')
                revealBuilder()
              }}>{copy('Start new trade')}</button>
              {draftNote ? <span className="af-tc-row-sub">{copy(draftNote)}</span> : null}
            </div>
          ) : null}

          <div className="af-tc-mstep-wrap">
            <TradeInbox
              view="offers"
              leagueId={props.league?.id ?? null}
              onLoad={loadOffer}
              onEnterByHand={enterOfferByHand}
              onScreenshot={readOfferScreenshot}
              screenshotBusy={screenshotRead.busy}
              screenshotError={screenshotRead.error}
              screenshotDone={screenshotRead.done ?? null}
              onCounter={startCounter}
              onDraftAlternative={rosterData ? loadTradeOption : undefined}
              onCounterIdea={rosterData ? loadCounterIdea : undefined}
              reloadToken={inboxReloadToken}
              importedHistory={completedHistory.list}
              onNeedsYouCount={setNeedsYou}
            />
          </div>
          {/*
            The asset vocabulary this LEAGUE can trade, shown regardless of what this
            deal contains. Scoped by the league's type when the caller knows it; the
            full six otherwise, because an unknown type must not read as a rule.
          */}
          <div className="af-tc-legend">
            <span className="af-tc-legend-label">
              {copy(legend.scoped ? 'Available in this builder for this format' : 'Supported by this builder')}
            </span>
            {legend.types.map((a) => (
              <span key={a.key} className="af-tc-asset-pill">
                <span className="af-tc-glyph" style={{ background: a.color }}>{a.glyph}</span>
                {copy(a.label)}
              </span>
            ))}
          </div>
        </details>
        )}

        {/*
          The finder answers "who should I trade with", which is the question of the "You get" step.
          ⚠ Its root reuses `.af-tc-dos`, the same class as the Decision OS section above, which is
          why that section carries `data-section="breakdown"` and neither is selected by class alone.
        */}
        {props.embedded ? null : (
          /* `#trade-finder`: where the Tools hub and the retired /trade-finder page land (2026-11-12). */
          <div className="af-tc-mstep-wrap" id="trade-finder">
            {props.league?.id && <InjuryTradeOptions key={props.league.id} leagueId={props.league.id} onDraft={rosterData ? loadTradeOption : undefined} />}
            <CoreDepthGate access={depthAccess} what={lockSubjectText('The trade finder', language)} lang={language} showFreeUntil={false}>
              <TradeFinderPanel leagueId={props.league?.id ?? null} />
            </CoreDepthGate>
          </div>
        )}

        {/*
          Construction and analysis lead the page after pending offers. The unified timeline and
          imported history follow the builder, including below the verdict on the phone's Review step.
        */}
        {valueActions.length > 0 && !props.embedded ? (
          <details className="af-tc-value-actions">
            <summary><span>{copy("Value change alerts")}</span><b>{valueActions.length}{copy(" players across your leagues")}</b></summary>
            {/* Not in the <summary>: a tap there toggles the panel. */}
            <p className="af-tc-row-sub af-tc-value-actions-how">{copy('How these moves are measured')} <TopicTip topic="tradeValueAlerts" /></p>
            <div className="af-tc-value-action-list">
              {valueActions.map((player) => (
                <div key={player.playerId} className="af-tc-value-action" data-direction={player.stock}>
                  {player.imageUrl ? <FallbackImg src={player.imageUrl} alt="" width={32} height={32} fallback={<span className="af-tc-glyph">{initialsFor(player.name)}</span>} /> : <span className="af-tc-glyph">{initialsFor(player.name)}</span>}
                  <div>
                    <strong>{player.name}</strong>
                    <span>{player.position ?? 'Player'}{copy(" · ")}{player.stock === 'up' ? `up ${money(Math.abs(player.stockDelta ?? 0))}` : `down ${money(Math.abs(player.stockDelta ?? 0))}`}{copy(" over 30 days")}</span>
                    <span className="af-tc-value-leagues">
                      {player.affectedLeagues.map((league, index) => (
                        <span key={league.id}>{index > 0 ? ' · ' : ''}<Link href={`/core/trades?league=${encodeURIComponent(league.id)}`}>{league.name}</Link></span>
                      ))}
                    </span>
                  </div>
                  <b>{player.advice}</b>
                </div>
              ))}
            </div>
          </details>
        ) : null}
        {props.league?.id && !props.embedded && !props.pirate ? (
          <ProposeTradeLaunch rosterData={rosterData} onOpen={() => setProposeOpen(true)} />
        ) : null}
        </MoreDetail>
      )}
      {proposeOpen && !props.embedded && props.league?.id && props.pirate ? (
        <ProposeTradeModal open leagueId={props.league.id} teams={[]} platform={props.platform} leagueSettings={props.leagueSettings}
          sport={props.sport} connectedHandoff={pirateNative ? undefined : props.sourceLink ? { href: props.sourceLink.href, label: 'Open ' + platformLabel(props.platform) } : null}
          initialPartnerRosterId={pirateTarget?.rosterId} initialGetPlayerId={pirateTarget?.playerId}
          onClose={() => setProposeOpen(false)} onSubmitted={bumpInboxReload} />
      ) : proposeOpen && !props.embedded && props.league?.id && rosterData?.viewerRosterId ? (
        <ProposeTradeFlow
          leagueId={props.league.id}
          rosters={rosterData.rosters}
          viewerRosterId={rosterData.viewerRosterId}
          onClose={() => setProposeOpen(false)}
          onSent={bumpInboxReload}
        />
      ) : null}
      <div className="af-tc-mstep-wrap">
        {/*
          The trade center: Active · Review · History, one card per trade and a per-team detail pane with
          the engine's own accept / decline / counter / cancel and veto-vote routes. History is the
          unified timeline this slot used to render on its own.
        */}
        {props.league?.id && !props.embedded ? (
          <TradeCenterPanel
            leagueId={props.league.id}
            onLoad={loadOffer}
            onCounter={startCounter}
            onCounterIdea={rosterData ? loadCounterIdea : undefined}
            onDraftAlternative={rosterData ? loadTradeOption : undefined}
            reloadToken={inboxReloadToken}
            onChanged={bumpInboxReload}
            importedHistory={completedHistory.list}
            sport={props.sport}
          />
        ) : null}
      </div>
      {props.league?.id && !props.embedded && (
        <div className="af-tc-mstep-wrap">
          {pirateNative ? <PirateTradeBlock leagueId={props.league.id} sport={props.sport ?? 'NFL'} onPropose={(playerId, rosterId) => {
            setPirateTarget({ playerId, rosterId }); setProposeOpen(true)
          }} /> : <TeamTradeBlock key={props.league.id} leagueId={props.league.id} />}
        </div>
      )}
      {props.history ? (
        <div className="af-tc-mstep-wrap">
          {props.history}
        </div>
      ) : null}
      {props.activity ? <div className="af-tc-mstep-wrap">{props.activity}</div> : null}
    </div>
  )
}
