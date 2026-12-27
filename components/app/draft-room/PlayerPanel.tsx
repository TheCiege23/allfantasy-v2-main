'use client'

import { canDisplayAiAdp } from '@/lib/draft-room/adpPresentation'

import React, { useCallback, useEffect, useState, useMemo, useRef } from 'react'
import { ProgressiveDraftPlayerList } from './ProgressiveDraftPlayerList'
import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { Check, Search, Plus, GitCompare, LayoutGrid, Rows3, SlidersHorizontal, X } from 'lucide-react'
import { usePlayerComparisonUIOptional } from '@/components/player-comparison-ui'
import { useLanguage, useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { applyDraftFilters, getPickConfirmationLabel, getPositionFilterOptionsForSport } from '@/lib/draft-room'
import { DEFENDER_GROUPS } from '@/lib/draft-room/DraftPlayerSearchResolver'
import { collegeProspectFactLabels, isCollegeBasketballBoard } from '@/lib/draft-room/collegeProspectFacts'
import type { DraftStatPlayerSource } from '@/lib/draft-room/draftSportStatColumns'
import { DRAFT_PHONE_LAYOUT_QUERY } from '@/lib/draft-room/phoneDraftLayout'
import { compactDraftPlayerStats } from '@/lib/draft-room/compactDraftPlayerStats'
import { DraftPlayerCard } from './DraftPlayerCard'
import { SleeperPoolTable } from './SleeperPoolTable'
import { applyPoolSort, defaultSortDirectionForKey, nextSortState, sortKeyForColumn, type PoolSortKey } from './SleeperPoolSort'
import { phonePoolSortOptions } from './phonePoolSortOptions'
// NflDraftPoolStatsGroupHeader import removed in Slice D.1.5 Path B; re-add when D.2 ships the
// Sleeper-style table mode and rows actually align to those columns.
import dynamic from 'next/dynamic'
import type { DraftAssistantRoomContext } from './PlayerDetailModal'
const PlayerDetailModal = dynamic(() => import('./PlayerDetailModal').then(m => m.PlayerDetailModal), { ssr: false })
import type { PlayerDraftOutlook } from '@/lib/draft-room/playerDraftOutlook'
import type { NormalizedDraftEntry, PlayerDisplayModel } from '@/lib/draft-sports-models/types'
import type { UnifiedPlayerProductView } from '@/lib/player-data/unifiedPlayerProductView'
import { normalizePlayer } from '@/lib/players/normalizePlayer'
import { DRAFT_ROOM } from '@/lib/analytics/eventNames'
import { sendProductAnalyticsBeacon } from '@/lib/analytics/client'
import type { DraftCopilotInsight } from '@/lib/draft-room/draft-copilot-types'
import type { NflDraftProjectionSplits } from '@/lib/draft/analytics/nfl-draft-pool-projection-splits'
import { isRookieEligibleForFilter, isVetEligibleForFilter } from '@/lib/draft-room/rookieFilterPredicate'
import { sleeperPoolStatOptionsFromPositionFilter } from '@/lib/draft-room/sleeperPoolTableLayout'
import { getDraftRoomRookieDataState, type DraftRoomRookiePlayerLike } from '@/lib/draft-room/draftPlayerRookie'
import type { RookieFilterState } from '@/lib/draft-room/rookieFilterState'
import { RookieFilterFallbackBanner } from '@/components/app/draft-room/RookieFilterFallbackBanner'
import { buildRookieSignalDiagnostics } from '@/lib/draft-room/draftRoomRookieDiagnostics'
import {
  getDraftRoomPositionGroupCounts,
  poolPlayerMatchesPositionPill,
  soccerPoolPosition,
} from '@/lib/draft-room/draftPoolPositionGroups'
import {
  logDraftPoolAdpDiagnosticsIfNeeded,
  logDraftPoolPositionDiagnosticsIfNeeded,
} from '@/lib/draft-room/draftPoolDiagnostics'
import { formatAiAdpUnavailableBanner } from '@/lib/draft-room/adpReadinessCopy'
import { positionTintHex } from '@/lib/draft-room/positionTint'
import { SKIN_CONTROL, SKIN_DRAFT_BUTTON, SKIN_FOCUS, SKIN_ON_FILL, SKIN_PANEL, SKIN_PILL_ACTIVE, SKIN_PILL_IDLE } from '@/lib/draft-room/sleeperSkin'
import { getDraftRoomDisplayHeadshot, getDraftRoomDisplayInjury } from '@/lib/player-data/adapters/draftRoomDisplayFields'
import { NflRedraftPremiumPlayerCardShells } from '@/components/redraft-premium'
import { draftRowIdentityKey, draftRowIdentitySet } from '@/lib/draft-room/draftPoolRenderHelpers'
import type { LeftAtPick } from '@/lib/draft-room/draftPulse'
import { poolPlayerSide } from '@/lib/draft-room/draftSides'
import type { AuctionSide } from '@/lib/live-draft-engine/auction/auctionSeatSides'

const DRAFT_WATCHLIST_STORAGE_KEY = 'af:draft-room-watchlist-v1'
const AI_ADP_NOT_READY_COPY = 'Chimmy ADP data not ready'

/** Align with draft room session: drafted name set is normalized lowercase. */
function isPlayerNameDrafted(name: string, draftedNames: Set<string>): boolean {
  return draftedNames.has(name.trim().toLowerCase())
}

/** Prefer stable player IDs when pool rows carry them — avoids ambiguity + matches pick API guards. */
export function isPlayerDraftedEntry(
  p: PlayerEntry,
  draftedNames: Set<string>,
  draftedPlayerIds?: ReadonlySet<string> | null,
): boolean {
  const ids = draftedPlayerIds
  if (ids && ids.size > 0) {
    const pid =
      (p.display?.playerId != null ? String(p.display.playerId).trim() : '') ||
      (p.id != null ? String(p.id).trim() : '')
    if (pid && ids.has(pid)) return true
  }
  return isPlayerNameDrafted(p.name, draftedNames)
}

export type PlayerEntry = Pick<
  NormalizedDraftEntry,
  'rookieVerdict' | 'draftYear' | 'rookieYear' | 'debutYear' | 'firstSeasonYear' | 'classYear'
> & {
  id?: string
  sport?: string | null
  age?: number | null
  /** Stable sport / provider id when the pool row carries it (may mirror `display.playerId`). */
  playerId?: string | null
  name: string
  position: string
  team: string | null
  adp?: number | null
  byeWeek?: number | null
  aiAdp?: number | null
  aiAdpSampleSize?: number
  aiAdpLowSample?: boolean
  /*
   * Where the AI ADP number came from. 'cross_size' means PROJECTED from drafts at other
   * league sizes (lib/adp/crossSizeAdp.ts), not measured at this one. The pool cell marks it so
   * an estimate is not read with the authority of an observation.
   */
  aiAdpSource?: 'exact' | 'cross_size' | null
  /** Cross-size only: the league sizes the projection drew on. */
  aiAdpTeamCounts?: number[] | null
  /** AF ADP: market + imported-league drafts + AllFantasy drafts (lib/adp/afAdp.ts). */
  afAdp?: number | null
  afAdpContributions?: { market: number; imported: number; af: number } | null
  afAdpImportedSampleSize?: number | null
  afAdpOwnSampleSize?: number | null
  /** Normalized display model for player image, team logo, stats */
  display?: PlayerDisplayModel | null
  /** Devy: true when from college/devy pool */
  isDevy?: boolean
  /** Devy: school (e.g. "Ohio State") */
  school?: string | null
  classYearLabel?: string | null
  /** A college prospect's national recruiting rank (1 is best); orders a devy board that has no ADP. */
  recruitingRank?: number | null
  /** College basketball: chance of being drafted in the drafts he has left, 0-100. A devy board lists it before rank. */
  draftOutlookPct?: number | null
  /** True when that figure is a lower rank band's, so he is at least this likely. */
  draftOutlookFloor?: boolean
  /** A college player's transfer-portal move, one line (lib/devy/portalMoves.ts). */
  transferNote?: string | null
  /** A college football player's place at his school by usage (lib/college/usageDepth.ts). */
  depthNote?: string | null
  draftGrade?: string | null
  projectedLandingSpot?: string | null
  /** Devy: promoted to NFL */
  graduatedToNFL?: boolean
  /** C2C: 'college' | 'pro' for Campus-to-Canton */
  poolType?: 'college' | 'pro'
  nflDraftProjectionSplits?: NflDraftProjectionSplits | null
  /** D.7 — NFL years of pro experience (Sleeper). 0 = rookie, null/undefined = unknown. */
  yearsExp?: number | null
  /** D.7 — derived rookie flag (true when yearsExp === 0 or upstream marked as rookie). */
  isRookie?: boolean
  /** NHL rookie drafts: a Fantrax-only prospect; `team` is his NHL org, null when unsigned. */
  prospectSource?: 'fantrax'
  /** Provider-prioritized unified layer for fallback image/injury/source metadata */
  unifiedProductView?: UnifiedPlayerProductView | null
}

export type DraftAiOverlaySignal = {
  badge: 'ai_pick' | 'value' | 'risky'
  confidencePct?: number | null
  valueDelta?: number | null
  scarcityLevel?: 'high' | 'medium' | null
  tierDropAlert?: boolean
  stackAvailable?: boolean
  byeWeekConflict?: boolean
  safetyLevel?: 'safe' | 'upside' | null
  boomBust?: 'boom' | 'bust' | null
  strategyNote?: string | null
  reason?: string | null
}

/** Which side the pool opens on (null: both), and the sides the manager may not nominate now, each with its reason. */
export type AuctionPoolSides = {
  next: AuctionSide | null
  blocked: Partial<Record<AuctionSide, { label: string; reason: string }>>
}

export type PlayerPanelProps = {
  players: PlayerEntry[]
  draftedNames: Set<string>
  /** Draft session pick playerIds — disables rows by id when available (reduces name-only ambiguity). */
  draftedPlayerIds?: ReadonlySet<string>
  sport: string
  /** When user is on clock, show Draft button */
  canDraft: boolean
  onAddToQueue: (player: PlayerEntry) => void
  onMakePick: (player: PlayerEntry) => void
  /** Show current user's drafted roster (roster view) */
  currentRoster?: Array<{ playerName: string; position: string; team: string | null }>
  useAiAdp?: boolean
  onUseAiAdpChange?: (value: boolean) => void
  loading?: boolean
  loadingMessage?: string
  /** When true, Chimmy ADP is enabled but no data (show message, keep sort controls working) */
  aiAdpUnavailable?: boolean
  /** Optional message when Chimmy ADP is enabled but unavailable */
  aiAdpUnavailableMessage?: string | null
  /** When true, Chimmy ADP snapshot is older than freshness window */
  aiAdpStaleWarning?: boolean
  /** When true, segment or entries have low sample size (show warning) */
  aiAdpLowSampleWarning?: boolean
  /** Auction: when true, show Nominate as primary action (instead of Draft) */
  canNominate?: boolean
  /** Auction: called when user clicks Nominate for a player */
  onNominate?: (player: PlayerEntry) => void
  /** A Devy or C2C auction that fills pro spots and college seats. Absent in every other draft. */
  auctionSides?: AuctionPoolSides | null
  /** Offline auction, commissioner: the button reads this ("Sell") and only fills the sale form, so it asks nothing first. */
  sellLabel?: string
  /** Devy: when enabled, show Pro/Devy filter and devy round hint */
  devyConfig?: { enabled: boolean; devyRounds: number[] }
  /** Startup taxi rounds: taxi-eligible (rookie) picks only, which go to the taxi squad (lib/taxi/startupTaxiRounds.ts). */
  taxiRounds?: number[]
  /** C2C: when enabled, show College/Pro filter and college/pro round hint */
  c2cConfig?: { enabled: boolean; collegeRounds: number[] }
  combinedAnnualDraft?: boolean
  /** Current draft round (for devy/C2C round hints) */
  currentRound?: number
  /** When 'IDP', position filter includes Offense, DL, LB, DB, DE, DT, CB, S, IDP FLEX */
  formatType?: string
  /** Optional external selection target (e.g. from helper recommendation click). */
  selectedPlayerTarget?: { name: string; position: string; team?: string | null } | null
  /** League context for premium comparison (coach lens when API supports it). */
  leagueId?: string
  /** War Room Chimmy row hints keyed by `name|position` (lowercase). */
  aiRowBadges?: Record<string, 'ai_pick' | 'value' | 'risky'>
  /** Rich inline Chimmy overlays keyed by `name|position` (lowercase). */
  aiOverlaySignals?: Record<string, DraftAiOverlaySignal>
  /** Viewer's next pick — the pool table adds a LEFT @ survival column when set. */
  leftAtPick?: LeftAtPick | null
  /** The viewer's next pick, drawn as a line in the list when it is in its default order and unfiltered. */
  nextPickLine?: { picksAway: number; text: string; title?: string } | null
  /** Player card "draft outlook" for the selected player; null when the draft is not running. */
  getDraftOutlook?: (player: PlayerEntry) => PlayerDraftOutlook | null
  /** Shared Chimmy overlay visibility state from parent surfaces (queue/helper/top bar). */
  showAiOverlays?: boolean
  /** Called when user toggles Chimmy overlays from the pool toolbar. */
  onShowAiOverlaysChange?: (value: boolean) => void
  presentationVariant?: 'default' | 'redraft_snake'
  /** Redraft snake room (Sleeper pass 5): no Compare, no Table/Card switch on a phone, Chimmy toggles live in the Chimmy tab. */
  simpleRoom?: boolean
  /** D.2 — explicit pool layout opt-out. Defaults to 'auto' which picks
   * Sleeper-style table for NFL redraft/snake on desktop and falls back to
   * the existing card layout everywhere else. Pass 'card' to force the legacy
   * card layout (useful for non-NFL sports or modal/detail contexts that reuse
   * PlayerPanel internals). */
  poolLayout?: 'auto' | 'card' | 'sleeper_table'
  /** Redraft live room: player detail “copilot” copy from recommendations + War Room. */
  getDraftCopilotInsight?: (player: PlayerEntry) => DraftCopilotInsight | null
  /** Headline / injury / digest strip from assistant-context for the selected player. */
  getAssistantRoomContext?: (player: PlayerEntry) => DraftAssistantRoomContext | null
  /** Mark rows that match the user's draft queue (best-effort name + position). */
  isPlayerQueued?: (player: PlayerEntry) => boolean
  /** Calendar season for rookie-class inference (NFL/NCAAF draft year match). Defaults internally if omitted. */
  draftSeasonYear?: number
  /** When true, pool fetch completed with a network or server error (distinguishes from a legitimately empty pool). */
  poolError?: boolean
  /**
   * From the pool API. `fallback_no_rookie_data` = the session is rookies-only but no pool entry
   * carries a rookie flag, so the server kept the full pool; `partial_rookie_data` (MLB/NBA/NHL) =
   * only proven non-rookies were removed. The panel explains either with a banner.
   */
  rookieFilterState?: RookieFilterState
  /** Dynasty leagues: the pool table shows the Rookie / Prospect chip. Redraft pools are unchanged. */
  isDynasty?: boolean
  /**
   * A rookie draft (`draftModeLabel === 'rookie'`) opens with "Rookies only" on. The manager can
   * still turn it off, and "Clear all" still clears it.
   */
  defaultRookiesOnly?: boolean
}

/** D.3 — re-exposed from SleeperPoolSort. Kept as `SortKey` for legacy call sites. */
type SortKey = PoolSortKey

function PlayerListCards({
  filtered,
  draftedNames,
  draftedPlayerIds,
  presentationVariant,
  selectedPlayer,
  isPlayerQueued,
  canDraft,
  canNominate,
  useAiAdp,
  onDraftRequest,
  onAddToQueue,
  onNominateRequest,
  auctionSides,
  sellLabel,
  onPlayerSelect,
  compareAnchor,
  onCompareTap,
  draftSport,
  aiRowBadges,
  simpleRoom = false,
  auctionRoom = false,
}: {
  /** Redraft snake room (Sleeper pass 5): no per-card Compare button. */
  simpleRoom?: boolean
  /** An auction room: there is no "Draft" here, only Nominate on your turn (the simple room hides the dead button). */
  auctionRoom?: boolean
  filtered: PlayerEntry[]
  draftedNames: Set<string>
  draftedPlayerIds?: ReadonlySet<string> | null
  presentationVariant?: 'default' | 'redraft_snake'
  selectedPlayer: PlayerEntry | null
  isPlayerQueued?: (player: PlayerEntry) => boolean
  canDraft: boolean
  canNominate: boolean
  useAiAdp: boolean
  draftSport: string
  onDraftRequest: (player: PlayerEntry) => void
  onAddToQueue: (player: PlayerEntry) => void
  onNominateRequest?: (player: PlayerEntry) => void
  auctionSides?: AuctionPoolSides | null
  sellLabel?: string
  onPlayerSelect: (player: PlayerEntry) => void
  compareAnchor: PlayerEntry | null
  onCompareTap: (player: PlayerEntry) => void
  aiRowBadges?: Record<string, 'ai_pick' | 'value' | 'risky'>
}) {
  const rowKey = (p: PlayerEntry) =>
    `${p.name.trim().toLowerCase()}|${p.position.trim().toLowerCase()}|${String(p.team ?? '').trim().toLowerCase()}`
  const selectedKey = selectedPlayer ? rowKey(selectedPlayer) : null
  const { t } = useOptionalLanguage()

  return (
    <ProgressiveDraftPlayerList
      items={filtered}
      itemKey={p => p.id ?? rowKey(p)}
      renderItem={(p, index) => {
        const sel = selectedKey != null && rowKey(p) === selectedKey
        const queued = Boolean(isPlayerQueued?.(p))
        const sideFull = auctionSides?.blocked[poolPlayerSide(p)]
        return (
          <div
            key={p.id ?? rowKey(p)}
          >
            <DraftPlayerCard
              display={p.display ?? null}
              unifiedProductView={p.unifiedProductView ?? null}
              name={p.name}
              position={p.position}
              team={p.team}
              adp={useAiAdp ? p.aiAdp : p.adp}
              adpMetricLabel={useAiAdp ? 'Chimmy ADP' : 'ADP'}
              byeWeek={p.byeWeek}
              draftSport={draftSport}
              presentationVariant={presentationVariant}
              isSelected={sel}
              isQueued={queued}
              aiWarRoomBadge={aiRowBadges?.[`${p.name.trim().toLowerCase()}|${p.position.trim().toLowerCase()}`] ?? null}
              isDrafted={isPlayerDraftedEntry(p, draftedNames, draftedPlayerIds)}
              variant="row"
              isDevy={p.isDevy}
              school={p.school}
              classYearLabel={p.classYearLabel}
              prospectFacts={collegeProspectFactLabels(p)}
              draftGrade={p.draftGrade}
              projectedLandingSpot={p.projectedLandingSpot}
              graduatedToNFL={p.graduatedToNFL}
              poolType={p.poolType}
              isRookie={p.isRookie ?? false}
              compactStats={compactDraftPlayerStats(p as unknown as DraftStatPlayerSource, draftSport, p.position)}
              nflDraftProjectionSplits={p.nflDraftProjectionSplits ?? null}
              testId={`draft-player-card-${index}`}
              onSelect={() => onPlayerSelect(p)}
              compareAction={simpleRoom ? undefined : 
                <button
                  type="button"
                  onClick={() => onCompareTap(p)}
                  data-testid={`draft-compare-player-${index}`}
                  className={`inline-flex min-h-[44px] min-w-[44px] touch-manipulation items-center justify-center rounded-lg border px-2 transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 active:scale-95 sm:min-w-0 sm:px-2 ${
                    compareAnchor?.name === p.name
                      ? 'border-amber-400/60 bg-amber-500/15 text-amber-100'
                      : SKIN_PILL_IDLE
                  }`}
                  aria-label={
                    compareAnchor?.name === p.name
                      ? 'Clear compare selection'
                      : 'Select player for head-to-head compare'
                  }
                  title="Compare: pick a second player"
                >
                  <GitCompare className="h-4 w-4" />
                </button>
              }
              primaryAction={
                simpleRoom && auctionRoom && !canNominate ? null : canNominate && onNominateRequest ? (
                  sideFull ? (
                    <button
                      type="button"
                      disabled
                      title={sideFull.reason}
                      data-testid={`draft-nominate-full-${index}`}
                      className="inline-flex min-h-[44px] min-w-[44px] cursor-not-allowed items-center justify-center rounded-lg border border-transparent bg-[#1d2236] px-3 py-2 text-xs font-semibold text-white/70 sm:px-2 sm:py-1"
                    >
                      {sideFull.label}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onNominateRequest(p)}
                      data-testid={`draft-nominate-player-${index}`}
                      className="inline-flex min-h-[44px] min-w-[44px] touch-manipulation items-center justify-center rounded-lg border border-amber-400/45 bg-gradient-to-br from-amber-500/18 to-amber-600/8 px-3 py-2 text-xs font-semibold text-amber-100 shadow-[0_4px_20px_rgba(245,158,11,0.15)] transition duration-150 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/50 active:scale-95 sm:min-w-0 sm:px-2 sm:py-1"
                    >
                      {sellLabel ?? 'Nominate'}
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    disabled={!canDraft || isPlayerDraftedEntry(p, draftedNames, draftedPlayerIds)}
                    title={
                      isPlayerDraftedEntry(p, draftedNames, draftedPlayerIds)
                        ? 'Player already drafted'
                        : !canDraft
                          ? 'Not your turn'
                          : 'Draft this player'
                    }
                    onClick={() => {
                      if (!canDraft || isPlayerDraftedEntry(p, draftedNames, draftedPlayerIds)) return
                      onDraftRequest(p)
                    }}
                    data-testid={`draft-player-button-${index}`}
                    className={`inline-flex min-h-[44px] min-w-[44px] touch-manipulation items-center justify-center rounded-lg border px-3 py-2 text-xs font-bold transition duration-150 ${SKIN_FOCUS} active:scale-95 sm:min-w-0 sm:px-2 sm:py-1 ${
                      isPlayerDraftedEntry(p, draftedNames, draftedPlayerIds)
                        ? 'cursor-not-allowed border-transparent bg-[#1d2236] text-white/30'
                        : !canDraft
                          ? 'cursor-not-allowed border-transparent bg-[#1d2236] text-white/40'
                          : SKIN_DRAFT_BUTTON
                    }`}
                  >
                    {isPlayerDraftedEntry(p, draftedNames, draftedPlayerIds) ? 'Drafted' : 'Draft'}
                  </button>
                )
              }
              secondaryAction={
                <button
                  type="button"
                  onClick={() => onAddToQueue(p)}
                  data-testid={`draft-queue-add-${index}`}
                  data-queued={queued ? 'true' : 'false'}
                  aria-pressed={queued}
                  className={`inline-flex min-h-[44px] min-w-[44px] touch-manipulation items-center justify-center rounded-lg border transition duration-150 active:scale-95 ${SKIN_FOCUS} ${queued ? SKIN_PILL_ACTIVE : SKIN_PILL_IDLE}`}
                  // The name stays the same queued or not; aria-pressed carries the state.
                  aria-label={t('draftRoom.queue.addPlayer').replace('{{name}}', p.name)}
                >
                  {/* This button used to look identical before and after a tap. */}
                  {queued ? <Check className="h-4 w-4" strokeWidth={3} aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
                </button>
              }
            />
          </div>
        )
      }}
    />
  )
}

function PlayerPanelInner({
  players,
  draftedNames,
  draftedPlayerIds,
  sport,
  canDraft,
  onAddToQueue,
  onMakePick,
  currentRoster = [],
  useAiAdp = false,
  onUseAiAdpChange,
  loading = false,
  loadingMessage,
  aiAdpUnavailable = false,
  aiAdpUnavailableMessage = null,
  aiAdpStaleWarning = false,
  aiAdpLowSampleWarning = false,
  canNominate = false,
  onNominate,
  auctionSides = null,
  sellLabel,
  devyConfig,
  taxiRounds,
  c2cConfig,
  combinedAnnualDraft = false,
  currentRound,
  formatType,
  selectedPlayerTarget = null,
  leagueId,
  aiRowBadges,
  aiOverlaySignals,
  leftAtPick = null,
  nextPickLine = null,
  getDraftOutlook,
  showAiOverlays,
  onShowAiOverlaysChange,
  presentationVariant = 'default',
  simpleRoom = false,
  poolLayout = 'auto',
  getDraftCopilotInsight,
  getAssistantRoomContext,
  isPlayerQueued,
  draftSeasonYear,
  poolError = false,
  rookieFilterState,
  isDynasty = false,
  defaultRookiesOnly = false,
}: PlayerPanelProps) {
  const effectiveUseAiAdp = canDisplayAiAdp(useAiAdp, aiAdpUnavailable, players)
  const marketAdpUnavailable = !loading && players.length > 0 && !players.some(p => typeof p.adp === 'number' && Number.isFinite(p.adp) && p.adp > 0)
  const rs = presentationVariant === 'redraft_snake'
  const draftedIdsForRows = draftedPlayerIds?.size ? draftedPlayerIds : undefined
  const { t } = useLanguage()
  const compareUi = usePlayerComparisonUIOptional()
  const [phoneLayout, setPhoneLayout] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  // Not `React.useId()`: that id can differ from the server's here (useHydrationSafeId says why).
  const filterRegionId = useHydrationSafeId()
  useEffect(() => {
    const query = window.matchMedia(DRAFT_PHONE_LAYOUT_QUERY)
    const update = () => setPhoneLayout(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const [compareAnchor, setCompareAnchor] = useState<PlayerEntry | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  /** User-facing view-mode override; null defers to the auto rule below. */
  const [viewModeOverride, setViewModeOverride] = useState<'sleeper_table' | 'card' | null>(null)
  const [positionFilter, setPositionFilter] = useState('All')
  const [teamFilter, setTeamFilter] = useState('All')
  const [poolFilter, setPoolFilter] = useState<'All' | 'Pro' | 'Devy' | 'College'>('All')
  const [sortBy, setSortBy] = useState<SortKey>('adp')
  /** D.3 — sort direction. Toolbar buttons + table headers both flip this when re-clicked. */
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc')
  useEffect(() => {
    setSortBy(previous => effectiveUseAiAdp ? 'aiAdp' : previous === 'aiAdp' ? 'adp' : previous)
    setSortDirection('asc')
  }, [effectiveUseAiAdp])
  const [showRosterView, setShowRosterView] = useState(false)
  const [selectedPlayer, setSelectedPlayer] = useState<PlayerEntry | null>(null)
  const [pendingNomination, setPendingNomination] = useState<PlayerEntry | null>(null)
  const [watchlistOnly, setWatchlistOnly] = useState(false)
  const [showAiOverlaysLocal, setShowAiOverlaysLocal] = useState(true)
  const aiOverlaysEnabled = showAiOverlays ?? showAiOverlaysLocal
  const [rookiesOnly, setRookiesOnly] = useState(defaultRookiesOnly)
  /*
   * The session snapshot can arrive after the panel mounts, so the default may flip from false
   * to true once. Apply it on that transition only — never re-assert it after the manager has
   * turned the filter off.
   */
  const appliedRookieDefaultRef = useRef(defaultRookiesOnly)
  useEffect(() => {
    if (!defaultRookiesOnly || appliedRookieDefaultRef.current) return
    appliedRookieDefaultRef.current = true
    setRookiesOnly(true)
    setVetsOnly(false)
  }, [defaultRookiesOnly])
  /** Commit N — companion to `rookiesOnly`. Mutually exclusive with rookies-only;
   *  toggling one turns the other off so the user can't accidentally produce an
   *  empty intersection. */
  const [vetsOnly, setVetsOnly] = useState(false)
  const [hideDrafted, setHideDrafted] = useState(true)
  /*
   * ⚠ ON A PHONE THE FILTER HEADER WAS A THIRD OF THE SCREEN. Search, position pills, team + view
   * mode, the AI ADP row and the toggle chips stacked to ~330px at Pixel 7 size (the room's touch
   * CSS lifts every control to 44px), leaving ~250px of list. Below md only search and positions
   * show; the rest sits behind "Filters". At md+ the wrappers are `display: contents`/block, so
   * the desktop header is unchanged.
   */
  const [watchlistKeys, setWatchlistKeys] = useState<Set<string>>(new Set())
  // An auction has no rounds to go by: which side to buy comes from what the manager has left, not from the pick number.
  const isDevyRound = Boolean(!auctionSides && devyConfig?.enabled && !c2cConfig?.enabled && currentRound != null && devyConfig.devyRounds?.includes(currentRound))
  const isTaxiRound = Boolean(currentRound != null && taxiRounds?.includes(currentRound))
  /*
   * Entering a taxi round opens the pool on rookies, once per round: the pick check refuses anyone else there. The
   * manager can still clear the filter to look around.
   */
  const taxiFilterRoundRef = useRef<number | null>(null)
  useEffect(() => {
    if (!isTaxiRound || currentRound == null || taxiFilterRoundRef.current === currentRound) return
    taxiFilterRoundRef.current = currentRound
    setRookiesOnly(true)
    setVetsOnly(false)
  }, [isTaxiRound, currentRound])
  const isCollegeRound = Boolean(!auctionSides && !combinedAnnualDraft && c2cConfig?.enabled && currentRound != null && c2cConfig.collegeRounds?.includes(currentRound))
  const isProRound = Boolean(!auctionSides && !combinedAnnualDraft && c2cConfig?.enabled && currentRound != null && !c2cConfig.collegeRounds?.includes(currentRound))
  const showPoolFilter = Boolean(devyConfig?.enabled || c2cConfig?.enabled)
  const hasAiOverlaySignals = Boolean(aiOverlaySignals && Object.keys(aiOverlaySignals).length > 0)

  /*
   * A college basketball board in an NBA league. College players are listed G, F or C, so the NBA pills
   * (PG, SG, SF, PF) could never match one: four of the five read 0/0 through a whole college draft. When every
   * player on the board is a college prospect, the pills are college basketball's.
   */
  const collegeBasketballBoard = useMemo(() => isCollegeBasketballBoard(sport, players), [sport, players])
  const positionOptions = useMemo(
    () => getPositionFilterOptionsForSport(collegeBasketballBoard ? 'NCAAB' : sport, formatType),
    [sport, formatType, collegeBasketballBoard],
  )

  /**
   * D.6.1 — pill counts. Shows `<drafted>/<available>` per position so the user can
   * see at a glance "I've drafted 0 RBs out of 88 available". `drafted` comes from
   * the viewer's currentRoster prop; `available` is the count of pool players that
   * still match this position filter (excluding already-drafted players).
   *
   * For "All", `available` is the full undrafted pool.
   */
  const positionPillCounts = useMemo(() => {
    const draftedByPos: Record<string, number> = {}
    for (const r of currentRoster ?? []) {
      const raw = String(r.position ?? '').trim().toUpperCase()
      // A soccer pick counts toward its pill whatever the feed called the position ("Midfielder" → MID).
      const k = String(sport ?? '').toUpperCase() === 'SOCCER' ? soccerPoolPosition(raw) : raw
      if (!k) continue
      draftedByPos[k] = (draftedByPos[k] ?? 0) + 1
    }
    // The matcher only sees a position, sport and format. Resolve aliases
    // once per distinct position instead of once per player for every pill.
    const frequencies = new Map<PlayerEntry['position'], number>()
    let total = 0
    for (const player of players) {
      if (isPlayerDraftedEntry(player, draftedNames, draftedPlayerIds)) continue
      frequencies.set(player.position, (frequencies.get(player.position) ?? 0) + 1)
      total++
    }
    const available = (filterValue: string): number => {
      if (filterValue.trim().toUpperCase() === 'ALL') return total
      let count = 0
      frequencies.forEach((frequency, position) => {
        if (poolPlayerMatchesPositionPill(position, filterValue, { sport, formatType })) count += frequency
      })
      return count
    }
    return positionOptions.map((opt) => {
      const k = String(opt.value).trim().toUpperCase()
      // Same alias group as the available-count above: DEF/DST/D/ST
      // pillside drafted total should sum across all defense rows.
      const draftedCount =
        k === 'K'
          ? (draftedByPos.K ?? 0) + (draftedByPos.PK ?? 0)
          : k === 'DEF' || k === 'DST' || k === 'D/ST'
            ? (draftedByPos.DEF ?? 0) + (draftedByPos.DST ?? 0) + (draftedByPos['D/ST'] ?? 0)
            : formatType === 'IDP' && DEFENDER_GROUPS[k]
              ? [...DEFENDER_GROUPS[k]].reduce((sum, position) => sum + (draftedByPos[position] ?? 0), 0)
              : (draftedByPos[k] ?? 0)
      return {
        value: opt.value,
        label: opt.label,
        drafted: draftedCount,
        available: available(String(opt.value)),
      }
    })
  }, [positionOptions, players, currentRoster, draftedNames, draftedPlayerIds, sport, formatType])

  const rookieFilterContext = useMemo(
    () => ({
      sport,
      seasonYear: draftSeasonYear,
      devyEnabled: devyConfig?.enabled,
      c2cEnabled: c2cConfig?.enabled,
    }),
    [sport, draftSeasonYear, devyConfig?.enabled, c2cConfig?.enabled],
  )

  const rookieDataState = useMemo(
    () => getDraftRoomRookieDataState(players, rookieFilterContext),
    [players, rookieFilterContext],
  )

  /** Filters hidden behind the phone's "Filters" button that differ from their defaults. */
  const collapsedFilterCount =
    Number(teamFilter !== 'All') + Number(poolFilter !== 'All') + Number(watchlistOnly) +
    Number(rookiesOnly) + Number(vetsOnly) + Number(!hideDrafted)

  const hasSecondaryPoolFilters = useMemo(
    () =>
      searchQuery.trim().length > 0 ||
      positionFilter !== 'All' ||
      teamFilter !== 'All' ||
      poolFilter !== 'All' ||
      watchlistOnly ||
      vetsOnly ||
      !hideDrafted,
    [searchQuery, positionFilter, teamFilter, poolFilter, watchlistOnly, vetsOnly, hideDrafted],
  )

  useEffect(() => {
    if (process.env.NODE_ENV === 'production' || players.length === 0) return
    const undrafted = players.filter((p) => !isPlayerDraftedEntry(p, draftedNames, draftedPlayerIds))
    const counts = getDraftRoomPositionGroupCounts(undrafted, { sport, formatType })
    logDraftPoolPositionDiagnosticsIfNeeded({
      sport,
      leagueId: leagueId ?? null,
      totalPlayers: undrafted.length,
      counts,
      samplePositions: undrafted.slice(0, 40).map((p) => String(p.position ?? '')),
    })
    let sys = 0
    let ai = 0
    let neither = 0
    for (const p of undrafted) {
      const hasS = p.adp != null && Number.isFinite(Number(p.adp))
      const hasA = p.aiAdp != null && Number.isFinite(Number(p.aiAdp))
      if (hasS) sys += 1
      if (hasA) ai += 1
      if (!hasS && !hasA) neither += 1
    }
    logDraftPoolAdpDiagnosticsIfNeeded({
      sport,
      leagueId: leagueId ?? null,
      withSystemAdp: sys,
      withAiAdp: ai,
      withNeither: neither,
    })
  }, [players, draftedNames, draftedPlayerIds, sport, formatType, leagueId])

  const teamOptions = useMemo(() => {
    const teams = new Set(players.map((p) => p.team).filter(Boolean) as string[])
    return ['All', ...Array.from(teams).sort()]
  }, [players])

  /** Aligns pool sort + Sleeper table columns with the active position pill (IDP / MLB SP / NHL G). */
  const sleeperStatOpts = useMemo(
    () => sleeperPoolStatOptionsFromPositionFilter(sport, positionFilter),
    [sport, positionFilter],
  )
  /** Phone only: the card list has no column headers, so it sorts from this list instead. */
  const phoneSortOptions = useMemo(
    () => phonePoolSortOptions(sport, sleeperStatOpts, effectiveUseAiAdp),
    [sport, sleeperStatOpts, effectiveUseAiAdp],
  )

  // The table's first layout effect runs before the parent div receives its ref.
  // Publish the node through state so the virtualizer subscribes on first mount.
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const watchKeyFor = useCallback((p: PlayerEntry) => {
    return [String(p.id ?? '').trim(), p.name.trim().toLowerCase(), p.position.trim().toLowerCase(), String(p.team ?? '').trim().toLowerCase()].join('|')
  }, [])

  const selectedNormalized = useMemo(
    () => (selectedPlayer ? normalizePlayer(selectedPlayer) : null),
    [selectedPlayer],
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      const raw = window.localStorage.getItem(DRAFT_WATCHLIST_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as string[]
      if (Array.isArray(parsed)) {
        setWatchlistKeys(new Set(parsed.filter((v) => typeof v === 'string' && v.length > 0)))
      }
    } catch {
      // ignore malformed storage
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      window.localStorage.setItem(DRAFT_WATCHLIST_STORAGE_KEY, JSON.stringify(Array.from(watchlistKeys)))
    } catch {
      // ignore storage failure
    }
  }, [watchlistKeys])

  const sortedCandidates = useMemo(() => {
    let list = hideDrafted && (draftedNames.size > 0 || draftedIdsForRows?.size)
      ? players.filter((p) => !isPlayerDraftedEntry(p, draftedNames, draftedIdsForRows))
      : [...players]
    if (watchlistOnly) {
      list = list.filter((p) => watchlistKeys.has(watchKeyFor(p)))
    }
    if (rookiesOnly) {
      list = list.filter((p) => isRookieEligibleForFilter(p, rookieFilterContext))
    }
    // Commit N — Vets Only filter. Predicate is evidence-required (not a
    // simple negation of rookie) so rows with missing metadata don't get
    // accidentally counted as vets.
    if (vetsOnly) {
      list = list.filter((p) => isVetEligibleForFilter(p))
    }
    if (teamFilter !== 'All') {
      list = list.filter((p) => p.team === teamFilter)
    }
    if (c2cConfig?.enabled && poolFilter !== 'All') {
      if (poolFilter === 'College') list = list.filter((p) => p.poolType === 'college' || (p.isDevy === true && p.poolType !== 'pro'))
      else if (poolFilter === 'Pro') list = list.filter((p) => p.poolType === 'pro' || (p.isDevy !== true && p.poolType !== 'college'))
    } else if (devyConfig?.enabled && poolFilter !== 'All') {
      if (poolFilter === 'Devy') list = list.filter((p) => p.isDevy === true)
      else if (poolFilter === 'Pro') list = list.filter((p) => p.isDevy !== true)
    }
    /** D.3 — single sort path covers both toolbar (adp/aiAdp/projected/name) and table-header
     * sorts (bye/pts/avg + rushing/receiving/passing splits). Nulls always sort last; tiebreak is ADP asc then name asc. */
    list = applyPoolSort<PlayerEntry>(list, { key: sortBy, direction: sortDirection }, sport, sleeperStatOpts)
    return list
  }, [
    players,
    draftedNames,
    draftedIdsForRows,
    hideDrafted,
    watchlistOnly,
    rookiesOnly,
    vetsOnly,
    watchlistKeys,
    watchKeyFor,
    teamFilter,
    poolFilter,
    devyConfig?.enabled,
    c2cConfig?.enabled,
    sortBy,
    sortDirection,
    useAiAdp,
    sport,
    sleeperStatOpts,
    rookieFilterContext,
  ])

  // Search and position are order-preserving subsets. Reuse the sorted rows
  // across keystrokes, including when clearing the search field.
  const filtered = useMemo(() => {
    let list = sortedCandidates
    // The default view already excluded drafted players by ID and normalized name.
    // Avoid rebuilding the same pool as DTOs, identity strings and a Set on mount.
    if (searchQuery.trim() || (positionFilter && positionFilter !== 'All')) {
      const filteredDraft = applyDraftFilters(list, {
        searchQuery,
        positionFilter,
        draftedNames,
        showDrafted: !hideDrafted,
      })
      const searchLower = searchQuery.trim().toLowerCase()
      // A Set, not `filteredDraft.some(...)` per row: that was O(n^2), ~12.6M comparisons on a
      // 5,022-player pool every time this list rebuilt (lib/draft-room/draftPoolRenderHelpers.ts).
      const resolvedKeys = draftRowIdentitySet(filteredDraft)
      list = list.filter((p) => {
        const inResolved = resolvedKeys.has(draftRowIdentityKey(p))
        const schoolMatch = Boolean(searchLower && (p.school ?? '').toLowerCase().includes(searchLower))
        const landingSpotMatch = Boolean(searchLower && (p.projectedLandingSpot ?? '').toLowerCase().includes(searchLower))
        return inResolved || schoolMatch || landingSpotMatch
      })
    }
    return list
  }, [sortedCandidates, searchQuery, positionFilter, draftedNames, hideDrafted])

  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return
    if (!rookiesOnly) return
    if (filtered.length > 0) return
    if (players.length === 0) return
    const seasonYear = rookieFilterContext.seasonYear ?? new Date().getUTCFullYear()
    console.info(
      '[draft-room] rookies-only empty — signal diagnostics',
      buildRookieSignalDiagnostics(players as DraftRoomRookiePlayerLike[], sport, seasonYear),
    )
  }, [rookiesOnly, filtered.length, players, sport, rookieFilterContext])

  const selectedIsWatchlisted = selectedPlayer ? watchlistKeys.has(watchKeyFor(selectedPlayer)) : false

  // Opens on the side the manager fills next, and moves over when that side is full. Undefined outside such an auction.
  const nextSide = auctionSides?.next
  useEffect(() => {
    if (!showPoolFilter || nextSide === undefined) return
    setPoolFilter(nextSide === 'pro' ? 'Pro' : nextSide === null ? 'All' : c2cConfig?.enabled ? 'College' : 'Devy')
  }, [showPoolFilter, nextSide, c2cConfig?.enabled])

  useEffect(() => {
    if (!showPoolFilter || currentRound == null || combinedAnnualDraft || nextSide !== undefined) return
    if (c2cConfig?.enabled) {
      setPoolFilter(isCollegeRound ? 'College' : 'Pro')
      return
    }
    if (devyConfig?.enabled) {
      setPoolFilter(isDevyRound ? 'Devy' : 'Pro')
    }
  }, [showPoolFilter, currentRound, combinedAnnualDraft, c2cConfig?.enabled, devyConfig?.enabled, isCollegeRound, isDevyRound, nextSide])

  useEffect(() => {
    if (!selectedPlayerTarget?.name) return
    const match = players.find(
      (p) =>
        p.name.toLowerCase() === selectedPlayerTarget.name.toLowerCase() &&
        p.position.toLowerCase() === (selectedPlayerTarget.position || '').toLowerCase()
    )
    if (!match) return
    setShowRosterView(false)
    setSelectedPlayer(match)
    setSearchQuery(match.name)
  }, [selectedPlayerTarget?.name, selectedPlayerTarget?.position, players])

  /** D.3 — single sort change entry point used by both the legacy toolbar buttons
   * and the new SleeperPoolTable header buttons. Same key → flip direction; new
   * key → switch to that key's default direction. */
  const handleSortChange = useCallback(
    (requestedKey: SortKey) => {
      const next = nextSortState({ key: sortBy, direction: sortDirection }, requestedKey)
      setSortBy(next.key)
      setSortDirection(next.direction)
    },
    [sortBy, sortDirection],
  )

  /** D.3 — adapter used by SleeperPoolTable header buttons. The table emits column keys
   * ('rk', 'player', 'avg', 'pa_int' …); we resolve them through `sortKeyForColumn`. */
  const handleColumnHeaderSort = useCallback(
    (columnKey: string) => {
      const sortKey = sortKeyForColumn(columnKey, sport)
      if (!sortKey) return
      handleSortChange(sortKey)
    },
    [handleSortChange, sport],
  )

  const onCompareTap = useCallback(
    (p: PlayerEntry) => {
      if (!compareAnchor) {
        setCompareAnchor(p)
        return
      }
      if (compareAnchor.name === p.name) {
        setCompareAnchor(null)
        return
      }
      const payload = {
        playerA: compareAnchor.name,
        playerB: p.name,
        sport,
        leagueId: leagueId ?? null,
        source: 'draft' as const,
      }
      if (compareUi) {
        compareUi.openComparison(payload)
      } else if (typeof window !== 'undefined') {
        const q = new URLSearchParams({
          playerA: payload.playerA,
          playerB: payload.playerB,
          sport: payload.sport,
        })
        if (leagueId) q.set('leagueId', leagueId)
        window.location.href = `/player-comparison-lab?${q.toString()}`
      }
      setCompareAnchor(null)
    },
    [compareAnchor, compareUi, leagueId, sport]
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onFocusSearch = () => {
      searchInputRef.current?.focus()
      searchInputRef.current?.select()
    }
    window.addEventListener('af:draft-player-search-focus', onFocusSearch)
    return () => window.removeEventListener('af:draft-player-search-focus', onFocusSearch)
  }, [])

  useEffect(() => {
    if (!leagueId) return
    const q = searchQuery.trim()
    if (q.length < 2) return
    const id = window.setTimeout(() => {
      sendProductAnalyticsBeacon(DRAFT_ROOM.SEARCH, { leagueId, len: q.length })
    }, 750)
    return () => window.clearTimeout(id)
  }, [searchQuery, leagueId])

  useEffect(() => {
    if (!selectedPlayer) return
    if (isPlayerDraftedEntry(selectedPlayer, draftedNames, draftedIdsForRows)) {
      setSelectedPlayer(null)
    }
  }, [draftedNames, draftedIdsForRows, selectedPlayer])

  const clearAllFilters = useCallback(() => {
    setSearchQuery('')
    setPositionFilter('All')
    setTeamFilter('All')
    setPoolFilter('All')
    setWatchlistOnly(false)
    setRookiesOnly(false)
    setVetsOnly(false)
    setHideDrafted(true)
  }, [])

  /**
   * Commit N — mutual exclusion between rookies-only and vets-only. Toggling
   * one off when the other is being turned on prevents the empty
   * intersection (a player can't be both a rookie and a vet).
   */
  const toggleRookiesOnly = useCallback(() => {
    setRookiesOnly((v) => {
      const next = !v
      if (next) setVetsOnly(false)
      return next
    })
  }, [])

  const toggleVetsOnly = useCallback(() => {
    setVetsOnly((v) => {
      const next = !v
      if (next) setRookiesOnly(false)
      return next
    })
  }, [])

  return (
    <section
      className={
        rs
          ? `relative flex h-full min-h-0 max-h-full flex-1 flex-col overflow-hidden rounded-xl ${SKIN_PANEL}`
          : `relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl ${SKIN_PANEL}`
      }
      data-testid="draft-player-panel"
      data-phone-layout={phoneLayout ? 'true' : 'false'}
      data-filters-expanded={filtersOpen}
    >
      <div
        className="sticky top-0 z-20 shrink-0 border-b border-white/[0.06] bg-[#0d1424]"
      >
        <div data-testid="draft-player-toolbar" className={`flex flex-wrap items-center gap-1.5 border-b border-white/[0.06] px-2 py-1 ${rs ? 'gap-y-1' : ''}`}>
          {/* Phone: search takes its own row. Sharing it with Filters and the sort control squeezed
              the field to a few characters ("Search p…", measured at 390px, 2026-11-28). */}
          <div
            data-testid="draft-player-search"
            // ⚠ Not `flex-1` on a phone: its `flex: 1 1 0%` resets the basis to 0 and beats `basis-full`
            // (measured: the field stayed 134px wide beside Filters with both classes present).
            className={`flex min-h-[30px] items-center gap-1.5 rounded-full border px-2.5 py-1 touch-manipulation transition duration-150 focus-within:ring-2 focus-within:ring-white/25 md:max-w-[280px] ${SKIN_CONTROL} ${
              rs ? 'min-w-[150px]' : ''
            } ${phoneLayout ? 'w-full basis-full min-h-[44px]' : 'flex-1'}`}
          >
            <Search className="h-4 w-4 shrink-0 text-white/45" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search players, teams…"
              className="min-w-0 flex-1 bg-transparent text-base md:text-sm text-white placeholder:text-white/40 focus:outline-none"
              aria-label="Search players"
              data-testid="draft-player-search-input"
            />
          </div>
          <button type="button" className="draft-filter-toggle rounded-lg border border-white/15 px-3 text-sm text-cyan-100"
            data-testid="draft-mobile-filters-toggle" aria-expanded={filtersOpen} aria-controls={filterRegionId ? `draft-player-more-filters ${filterRegionId}` : 'draft-player-more-filters'}
            aria-label={`Filters, ${filtered.length} players`}
            onClick={() => setFiltersOpen(open => !open)}>
            <SlidersHorizontal className="h-4 w-4 inline-block mr-1" aria-hidden />
            <span data-testid="draft-player-filter-toggle">{filtersOpen ? 'Done' : 'Filters'}</span>
            {collapsedFilterCount > 0 ? <span data-testid="draft-mobile-filters-count">{collapsedFilterCount}</span> : null}
          </button>
          {/* Phone sort (2026-11-28). The desktop table sorts from its headers; the phone card list
              had no sort at all ("you weren't able to sort by average points per game last year").
              Same sort state and keys as the headers, so switching layout keeps the order. */}
          {phoneLayout ? (
            <div className="flex items-center gap-1" data-testid="draft-mobile-sort">
              <label className="sr-only" htmlFor={filterRegionId ? `${filterRegionId}-sort` : undefined}>Sort players by</label>
              <select
                id={filterRegionId ? `${filterRegionId}-sort` : undefined}
                data-testid="draft-mobile-sort-key"
                value={phoneSortOptions.some((o) => o.key === sortBy) ? sortBy : ''}
                onChange={(e) => {
                  const key = e.target.value
                  if (!key) return
                  setSortBy(key)
                  setSortDirection(defaultSortDirectionForKey(key))
                }}
                className="min-h-[44px] max-w-[120px] rounded-lg border border-white/15 bg-black/40 px-2 text-sm text-cyan-100"
              >
                {phoneSortOptions.some((o) => o.key === sortBy) ? null : <option value="">Sorted</option>}
                {phoneSortOptions.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                data-testid="draft-mobile-sort-direction"
                onClick={() => setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'))}
                aria-label={sortDirection === 'asc' ? 'Sorted low to high. Switch to high to low' : 'Sorted high to low. Switch to low to high'}
                className="min-h-[44px] min-w-[44px] rounded-lg border border-white/15 px-2 text-sm text-cyan-100"
              >
                {sortDirection === 'asc' ? '↑' : '↓'}
              </button>
            </div>
          ) : null}
          {/* D.6.1 — position pills replacing the legacy <select>. Each pill shows the
              available pool count for that position; the active pill fills with that
              position's board colour, and idle pills carry it in their label.
              The legacy `data-testid="draft-position-filter"` lives on the wrapper so e2e
              selectors that expect to find it still resolve. */}
          <div
            role="radiogroup"
            aria-label="Position filter"
            data-testid="draft-position-filter"
            className="flex h-7 min-w-0 basis-full flex-nowrap items-center gap-1 overflow-x-auto whitespace-nowrap [scrollbar-width:none] md:basis-auto [&::-webkit-scrollbar]:hidden"
          >
            {positionPillCounts.map((opt) => {
              const isActive = positionFilter === opt.value
              const isAll = String(opt.value).toUpperCase() === 'ALL'
              const tint = isAll ? null : positionTintHex(String(opt.value), sport)
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  data-testid={`draft-position-pill-${String(opt.value).toLowerCase().replace(/\s+/g, '-')}`}
                  data-active={isActive ? 'true' : 'false'}
                  onClick={() => {
                    if (leagueId) sendProductAnalyticsBeacon(DRAFT_ROOM.FILTER_POSITION, { leagueId, value: opt.value })
                    setPositionFilter(opt.value)
                  }}
                  className={`inline-flex h-[22px] shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-bold uppercase tracking-[0.08em] transition ${SKIN_FOCUS} ${
                    isActive ? SKIN_PILL_ACTIVE : 'border-transparent bg-[#1d2236] hover:bg-[#2a2f45]'
                  }`}
                  style={
                    isActive && tint
                      ? { backgroundColor: tint, color: SKIN_ON_FILL }
                      : !isActive && tint
                        ? { color: tint }
                        : undefined
                  }
                >
                  <span>{opt.label}</span>
                  <span
                    className={`text-[11px] font-medium tabular-nums ${
                      isActive ? 'opacity-70' : 'text-white/50'
                    }`}
                  >
                    {opt.drafted}/{opt.available}
                  </span>
                </button>
              )
            })}
          </div>
          <div
            id="draft-player-more-filters"
            data-testid="draft-player-more-filters"
            className={filtersOpen ? 'flex basis-full flex-wrap items-center gap-1.5 md:contents' : 'hidden md:contents'}
          >
          <select
            value={teamFilter}
            onChange={(e) => {
              const v = e.target.value
              if (leagueId) sendProductAnalyticsBeacon(DRAFT_ROOM.FILTER_TEAM, { leagueId, value: v })
              setTeamFilter(v)
            }}
            className={`min-h-[30px] rounded-full border px-2 py-1 text-[11px] touch-manipulation transition duration-150 ${SKIN_FOCUS} ${SKIN_CONTROL}`}
            aria-label="Team filter"
            data-testid="draft-team-filter"
          >
            {teamOptions.slice(0, 32).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          {/* View-mode toggle: Table (dense) ↔ Cards. Computes the same `useTable`
              rule the body uses; clicking flips the override. Null override defers
              to the auto rule (NFL → table, others → cards). */}
          <div
            role="radiogroup"
            aria-label="Player pool view mode"
            data-testid="draft-pool-view-mode"
            className={`${simpleRoom ? 'max-md:hidden ' : ''}ml-auto inline-flex items-center gap-1 rounded-lg border border-transparent bg-[#1d2236] p-0.5`}
          >
            <button
              type="button"
              role="radio"
              aria-checked={viewModeOverride === 'sleeper_table' || (viewModeOverride === null && (poolLayout === 'sleeper_table' || poolLayout === 'auto'))}
              onClick={() => setViewModeOverride('sleeper_table')}
              data-testid="draft-pool-view-table"
              title="Table view"
              className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition ${
                viewModeOverride === 'sleeper_table' || (viewModeOverride === null && (poolLayout === 'sleeper_table' || poolLayout === 'auto'))
                  ? 'bg-white text-[#14172a]'
                  : 'text-white/55 hover:bg-[#2a2f45] hover:text-white'
              }`}
            >
              <Rows3 className="h-4 w-4" aria-hidden />
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={viewModeOverride === 'card' || (viewModeOverride === null && poolLayout !== 'sleeper_table' && poolLayout !== 'auto')}
              onClick={() => setViewModeOverride('card')}
              data-testid="draft-pool-view-cards"
              title="Card view"
              className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition ${
                viewModeOverride === 'card' || (viewModeOverride === null && poolLayout !== 'sleeper_table' && poolLayout !== 'auto')
                  ? 'bg-white text-[#14172a]'
                  : 'text-white/55 hover:bg-[#2a2f45] hover:text-white'
              }`}
            >
              <LayoutGrid className="h-4 w-4" aria-hidden />
            </button>
          </div>
          {showPoolFilter && (
            <select
              value={poolFilter}
              onChange={(e) => {
                const v = e.target.value as 'All' | 'Pro' | 'Devy' | 'College'
                if (leagueId) sendProductAnalyticsBeacon(DRAFT_ROOM.POOL_FILTER, { leagueId, value: v })
                setPoolFilter(v)
              }}
              className={`min-h-[30px] rounded-full border px-2 py-1 text-[11px] touch-manipulation transition duration-150 ${SKIN_FOCUS} ${SKIN_CONTROL}`}
              aria-label="Pool filter"
              data-testid="draft-pool-filter"
            >
              <option value="All">All</option>
              {c2cConfig?.enabled ? (
                <>
                  <option value="College">College</option>
                  <option value="Pro">Pro</option>
                </>
              ) : (
                <>
                  <option value="Pro">Pro</option>
                  <option value="Devy">Devy</option>
                </>
              )}
            </select>
          )}
          </div>
        </div>
        {isCollegeRound && (
          <div className="border-b border-violet-400/20 bg-violet-500/10 px-2 py-1 text-[11px] text-violet-100">
            College round (C2C) — select a college-eligible player.
          </div>
        )}
        {isProRound && (
          <div className="border-b border-transparent bg-[#1d2236] px-2 py-1 text-[11px] text-white/85">
            Pro round (C2C) — select an NFL player.
          </div>
        )}
        {isDevyRound && (
          <div className="border-b border-amber-400/20 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-100">
            Devy round — select a college/devy-eligible player.
          </div>
        )}
        {isTaxiRound && (
          <div data-testid="draft-taxi-round-banner" className="border-b border-cyan-400/20 bg-cyan-500/10 px-2 py-1 text-[11px] text-cyan-100">
            Taxi round — pick a taxi-eligible player (a rookie). He goes straight to your taxi squad.
          </div>
        )}

        <div data-testid="draft-player-more-filter-rows" data-expanded={filtersOpen} id={filterRegionId} className={filtersOpen ? 'block' : 'hidden'}><div data-testid="draft-extra-player-filters">
        <div
          className="flex flex-wrap items-center gap-1 border-b border-white/[0.06] bg-[#0d1424] px-2 py-1 sm:px-3"
        >
          {/* G.1 — Sort buttons (ADP / AI ADP / Proj / Name) removed.
              They duplicated the SleeperPoolTable's clickable column headers, which
              are the canonical sort UI. The "Use Chimmy ADP" toggle, AI-ADP warnings,
              and the "My roster / Pool" view-toggle remain in this row because they
              don't belong on the table header. */}
          {effectiveUseAiAdp && !simpleRoom && (
            <span className="rounded border border-cyan-300/25 bg-cyan-500/10 px-1.5 py-0.5 text-[11px] text-cyan-100" title="AllFantasy ADP enabled">
              Chimmy ADP
            </span>
          )}
          {onUseAiAdpChange && (
            <label className="min-h-[32px] flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-[11px] text-white/70 hover:bg-white/5 touch-manipulation transition">
              <input
                type="checkbox"
                checked={useAiAdp}
                onChange={(e) => {
                  if (leagueId) {
                    sendProductAnalyticsBeacon(DRAFT_ROOM.AI_ADP_SORT, { leagueId, enabled: e.target.checked })
                  }
                  onUseAiAdpChange(e.target.checked)
                }}
                className="rounded border-white/20 w-4 h-4 shrink-0"
                aria-label="Use Chimmy ADP for sort order"
              />
              Use Chimmy ADP
            </label>
          )}
          {marketAdpUnavailable && (
            <span className="text-[11px] text-amber-300/90" data-testid="draft-market-adp-unavailable" role="status">
              Market ADP unavailable. Unranked players appear by name.
            </span>
          )}
          {aiAdpUnavailable && !marketAdpUnavailable && (
            <span
              className="text-[11px] text-amber-400/90"
              data-testid="draft-ai-adp-unavailable-banner"
              title={formatAiAdpUnavailableBanner(aiAdpUnavailableMessage) ?? AI_ADP_NOT_READY_COPY}
            >
              {formatAiAdpUnavailableBanner(aiAdpUnavailableMessage) ?? AI_ADP_NOT_READY_COPY}
            </span>
          )}
          {useAiAdp && aiAdpStaleWarning && !aiAdpUnavailable && (
            <span className="text-[11px] text-amber-300/90" title="Chimmy ADP is stale and will refresh after the daily job">
              Stale snapshot
            </span>
          )}
          {useAiAdp && aiAdpLowSampleWarning && !aiAdpUnavailable && (
            <span className="text-[11px] text-amber-400/90" title="Some ADP values based on few drafts">
              Low sample
            </span>
          )}
          {hasAiOverlaySignals && !simpleRoom ? (
            <button
              type="button"
              onClick={() => {
                const next = !aiOverlaysEnabled
                if (onShowAiOverlaysChange) onShowAiOverlaysChange(next)
                else setShowAiOverlaysLocal(next)
              }}
              data-testid="draft-toggle-ai-overlays"
              className={`min-h-[30px] rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${SKIN_FOCUS} ${
                aiOverlaysEnabled ? SKIN_PILL_ACTIVE : SKIN_PILL_IDLE
              }`}
              title="Toggle inline Chimmy recommendation overlays"
            >
              Chimmy overlays
            </button>
          ) : null}
          {/* "My roster" was removed here (2026-11-19): the My team tab is the one roster view. */}
        </div>
        <div
          className="flex flex-wrap items-center justify-between gap-1 border-b border-white/[0.06] bg-[#0d1424] px-2 py-1 text-[11px] text-white/60"
        >
          <span className={rs ? 'tabular-nums' : undefined}>
            <span className="font-semibold text-white/85">{filtered.length}</span> shown
            {hideDrafted ? <span className="text-white/45"> · drafted hidden</span> : null}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              data-testid="draft-filter-watchlist-only"
              onClick={() => setWatchlistOnly((v) => !v)}
              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${SKIN_FOCUS} ${watchlistOnly ? SKIN_PILL_ACTIVE : SKIN_PILL_IDLE}`}
            >
              Watchlist
            </button>
            <button
              type="button"
              data-testid="draft-filter-hide-drafted"
              onClick={() => setHideDrafted((v) => !v)}
              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${SKIN_FOCUS} ${hideDrafted ? SKIN_PILL_ACTIVE : SKIN_PILL_IDLE}`}
            >
              Hide drafted
            </button>
            {/* D.7 — Rookies Only filter. NFL redraft uses Sleeper `years_exp === 0`
                via the resolved draft pool; devy/C2C leagues additionally include
                isDevy / classYearLabel rows. When no rookie metadata is available
                for the pool, the empty state surfaces "Rookie data unavailable". */}
            <button
              type="button"
              data-testid="draft-filter-rookies-only"
              onClick={toggleRookiesOnly}
              aria-pressed={rookiesOnly}
              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${SKIN_FOCUS} ${rookiesOnly ? SKIN_PILL_ACTIVE : SKIN_PILL_IDLE}`}
            >
              Rookies only
            </button>
            {/* Commit N — Vets Only companion filter. Evidence-required predicate
                (yearsExp ≥ 1 or graduated devy); mutually exclusive with
                rookies-only via toggleVetsOnly. */}
            <button
              type="button"
              data-testid="draft-filter-vets-only"
              onClick={toggleVetsOnly}
              aria-pressed={vetsOnly}
              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${SKIN_FOCUS} ${vetsOnly ? SKIN_PILL_ACTIVE : SKIN_PILL_IDLE}`}
            >
              Vets only
            </button>
          </div>
          <button
            type="button"
            data-testid="draft-clear-filters"
            onClick={clearAllFilters}
            className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${SKIN_FOCUS} ${SKIN_PILL_IDLE}`}
          >
            Clear filters
          </button>
        </div>
        </div></div>
      </div>
      {compareAnchor && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-400/25 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-100"
          data-testid="draft-compare-anchor-hint"
        >
          <span>
            Compare: <span className="font-semibold text-white">{compareAnchor.name}</span> — tap another player, or tap again to cancel.
          </span>
          <button
            type="button"
            onClick={() => setCompareAnchor(null)}
            className="shrink-0 rounded border border-amber-400/35 bg-black/20 px-2 py-1 text-[11px] text-amber-50 hover:bg-black/35 transition"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
      {selectedPlayer && (
        <PlayerDetailModal
          scoringLeagueId={leagueId ?? null}
          open={true}
          onClose={() => setSelectedPlayer(null)}
          draftOutlook={getDraftOutlook?.(selectedPlayer) ?? null}
          normalized={selectedNormalized}
          player={{
            id: (() => {
              const candidates = [selectedPlayer.id, selectedPlayer.display?.playerId]
              for (const c of candidates) {
                if (c == null || String(c).trim() === '') continue
                const s = String(c)
                // Synthetic fallback ids break Sleeper headshots and game logs; omit so APIs use name/team.
                if (s.startsWith('name:')) continue
                return s
              }
              return null
            })(),
            name: selectedPlayer.name,
            position: selectedPlayer.position ?? null,
            team: selectedPlayer.team ?? null,
            byeWeek: selectedPlayer.byeWeek ?? null,
            adp: effectiveUseAiAdp ? (selectedPlayer.aiAdp ?? null) : (selectedPlayer.adp ?? null),
            headshotUrl:
              getDraftRoomDisplayHeadshot(selectedPlayer) ??
              selectedNormalized?.imageUrl ??
              selectedPlayer.display?.assets?.headshotUrl ??
              null,
            teamLogoUrl: selectedNormalized?.teamLogoUrl ?? selectedPlayer.display?.assets?.teamLogoUrl ?? null,
            status: getDraftRoomDisplayInjury(selectedPlayer) ?? selectedPlayer.display?.metadata?.injuryStatus ?? null,
            transferNote: selectedPlayer.transferNote ?? null,
            depthNote: selectedPlayer.depthNote ?? null,
            college: selectedPlayer.school ?? selectedPlayer.display?.metadata?.collegeOrPipeline ?? null,
            age: selectedPlayer.display?.metadata?.age ?? null,
            heightIn: null,
            weightLbs: null,
            // Commit N — pass the resolved Sleeper years_exp through so the
            // detail modal can render rookie/vet status accurately. Was
            // hardcoded to `null`, which silently dropped rookie metadata
            // for every player on the board.
            yearsExp:
              typeof selectedPlayer.yearsExp === 'number' && Number.isFinite(selectedPlayer.yearsExp)
                ? selectedPlayer.yearsExp
                : null,
            jersey: null,
          }}
          sport={sport}
          canDraft={canDraft && !isPlayerDraftedEntry(selectedPlayer, draftedNames, draftedIdsForRows)}
          onMakePick={() => {
            onMakePick(selectedPlayer)
            setSelectedPlayer(null)
          }}
          onAddToQueue={() => {
            onAddToQueue(selectedPlayer)
            setSelectedPlayer(null)
          }}
          isWatchlisted={selectedIsWatchlisted}
          onToggleWatchlist={() => {
            const key = watchKeyFor(selectedPlayer)
            setWatchlistKeys((prev) => {
              const next = new Set(prev)
              if (next.has(key)) next.delete(key)
              else next.add(key)
              return next
            })
          }}
          draftCopilot={getDraftCopilotInsight ? getDraftCopilotInsight(selectedPlayer) : null}
          assistantRoomContext={
            rs && getAssistantRoomContext ? getAssistantRoomContext(selectedPlayer) : null
          }
          presentationVariant={rs ? 'redraft_snake' : 'default'}
          adpDisplayLabel={effectiveUseAiAdp ? 'Chimmy ADP' : 'ADP'}
          draftUnavailableReason={
            selectedPlayer && isPlayerDraftedEntry(selectedPlayer, draftedNames, draftedIdsForRows)
              ? 'already_drafted'
              : selectedPlayer && !canDraft
                ? 'not_your_pick'
                : null
          }
          nflDraftProjectionSplits={
            sport === 'NFL' ? (selectedPlayer.nflDraftProjectionSplits ?? null) : null
          }
        />
      )}
      {selectedPlayer && leagueId ? (
        <div className="border-b border-white/[0.06] bg-[#07101f] p-2.5" data-testid="draft-player-card-premium-shell">
          <NflRedraftPremiumPlayerCardShells
            leagueId={leagueId}
            playerId={selectedPlayer.unifiedProductView?.playerId ?? selectedPlayer.playerId ?? selectedPlayer.id ?? null}
            teamId={selectedPlayer.team}
            compact
          />
        </div>
      ) : null}
      {players.length > 0 ? <RookieFilterFallbackBanner rookieFilterState={rookieFilterState} t={t} sport={sport} /> : null}
      <div
        ref={setScrollElement}
        data-testid="draft-player-list-scroll"
        className={`min-h-0 flex-1 overscroll-contain p-2 pb-3 sm:p-2.5 ${
          rs
            ? `overflow-y-auto bg-[#0d1424] [scrollbar-gutter:stable] [scrollbar-color:rgba(255,255,255,0.18)_transparent] [scrollbar-width:thin] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/15 [&::-webkit-scrollbar-thumb:hover]:bg-white/25`
            : 'overflow-auto bg-[#0d1424]'
        }`}
      >
        {loading ? (
          <div className="space-y-2 py-1" aria-busy="true">
            <p
              className="py-3 text-center text-sm text-white/65"
              data-testid="draft-pool-loading-message"
            >
              {loadingMessage ?? 'Loading player pool...'}
            </p>
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="flex animate-pulse items-center gap-2 rounded-lg border border-white/10 bg-[#0a1228]/90 px-2 py-2"
              >
                <div className="h-7 w-7 shrink-0 rounded-full bg-white/10" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-2.5 w-24 rounded bg-white/10" />
                  <div className="h-2 w-40 max-w-full rounded bg-white/[0.07]" />
                </div>
                <div className="h-8 w-16 shrink-0 rounded-md bg-white/[0.06]" />
              </div>
            ))}
          </div>
        ) : showRosterView ? (
          <ul className="space-y-1">
            {currentRoster.length === 0 ? (
              <li className="text-[11px] text-white/50">{t('draftRoom.playerPanel.noPicksYet')}</li>
            ) : (
              currentRoster.map((p, i) => (
                <li
                  key={`${p.playerName}-${i}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0a1228] px-2 py-1.5 text-[11px] hover:border-white/20 transition"
                >
                  <span className="font-medium text-white">{p.playerName}</span>
                  <span className="text-white/55">{p.position}{p.team ? ` · ${p.team}` : ''}</span>
                </li>
              ))
            )}
          </ul>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-4 py-14 text-center">
            {players.length === 0 ? (
              poolError ? (
                <>
                  <p
                    className="text-sm font-medium text-red-400/90"
                    data-testid="draft-pool-error-state"
                  >
                    Failed to load player pool.
                  </p>
                  <p className="max-w-xs text-xs text-white/45">
                    There was a problem loading players. Refresh the draft room to try again.
                  </p>
                </>
              ) : (
                <>
                  <p
                    className="text-sm font-medium text-white/75"
                    data-testid="draft-pool-empty-unloaded"
                  >
                    {rookieFilterState === 'applied' ? 'No eligible rookies available yet.' : 'No players loaded for this pool.'}
                  </p>
                  <p className="max-w-xs text-xs text-white/45">
                    {rookieFilterState === 'applied' ? 'Only verified, unrostered rookies are eligible.' : 'Wait for the pool to finish loading, or refresh the draft room if this persists.'}
                  </p>
                </>
              )
            ) : rookiesOnly && !hasSecondaryPoolFilters && rookieDataState.reason === 'no_rookie_metadata' ? (
              <>
                <p
                  className="text-sm font-medium text-white/75"
                  data-testid="draft-rookie-metadata-missing"
                >
                  Rookie metadata is not available for this pool yet.
                </p>
                <p className="max-w-xs text-xs text-white/45">
                  We could not read rookie signals (experience, flags, or draft year) on these rows. Toggle Rookies Only off to see the full list.
                </p>
                <button
                  type="button"
                  onClick={() => setRookiesOnly(false)}
                  data-testid="draft-rookie-data-unavailable-clear"
                  className="rounded-full border border-violet-400/35 bg-violet-500/12 px-4 py-2 text-xs font-medium text-violet-100 transition hover:bg-violet-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/45"
                >
                  Turn off Rookies Only
                </button>
              </>
            ) : rookiesOnly && !hasSecondaryPoolFilters && rookieDataState.reason === 'no_rookies_for_context' ? (
              <>
                <p
                  className="text-sm font-medium text-white/75"
                  data-testid="draft-rookie-none-for-context"
                >
                  No rookies found for this draft context.
                </p>
                <p className="max-w-xs text-xs text-white/45">
                  The pool has rookie signals, but no players matched as rookies for this sport/season. Toggle Rookies Only off to see everyone.
                </p>
                <button
                  type="button"
                  onClick={() => setRookiesOnly(false)}
                  data-testid="draft-rookie-none-for-context-clear"
                  className="rounded-full border border-violet-400/35 bg-violet-500/12 px-4 py-2 text-xs font-medium text-violet-100 transition hover:bg-violet-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/45"
                >
                  Turn off Rookies Only
                </button>
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-white/75">No players match your filters</p>
                <p className="max-w-xs text-xs text-white/45">Widen search, reset position or team, or clear filters to see the pool again.</p>
                <button
                  type="button"
                  onClick={clearAllFilters}
                  data-testid="draft-empty-clear-filters"
                  className="rounded-full border border-transparent bg-[#1d2236] px-4 py-2 text-xs font-medium text-white/85 transition hover:bg-[#2a2f45] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
                >
                  Clear filters
                </button>
              </>
            )}
          </div>
        ) : (
          (() => {
            /**
             * D.2 — choose between Sleeper-style dense table and legacy card layout.
             *
             * Auto rule: NFL pools render the table; everything else stays on cards.
             * E.2.7 makes this safe — `nflDraftProjectionSplits` now hydrates with
             * real PPG / passing / rushing / receiving values, so the table's stat
             * columns aren't full of em-dashes.
             *
             * The horizontal-scroll container honors small viewports — on mobile,
             * the table scrolls sideways rather than squishing column widths.
             */
            // Phone browsing keeps readable cards; desktop defaults to the sport's stat table.
            const useTable = !phoneLayout && (
              viewModeOverride === 'sleeper_table' ||
              (viewModeOverride === null &&
                (poolLayout === 'sleeper_table' || poolLayout === 'auto')))

            if (!useTable) {
              return (
                <PlayerListCards
                  simpleRoom={simpleRoom}
                  auctionRoom={Boolean(onNominate)}
                  filtered={filtered}
                  draftedNames={draftedNames}
                  draftedPlayerIds={draftedIdsForRows}
                  presentationVariant={presentationVariant}
                  selectedPlayer={selectedPlayer}
                  isPlayerQueued={isPlayerQueued}
                  canDraft={canDraft}
                  canNominate={canNominate}
                  useAiAdp={effectiveUseAiAdp}
                  draftSport={sport}
                  onDraftRequest={onMakePick}
                  onAddToQueue={onAddToQueue}
                  onNominateRequest={sellLabel ? onNominate : (player) => setPendingNomination(player)}
                  sellLabel={sellLabel}
                  auctionSides={auctionSides}
                  onPlayerSelect={setSelectedPlayer}
                  compareAnchor={compareAnchor}
                  onCompareTap={onCompareTap}
                  aiRowBadges={aiRowBadges}
                />
              )
            }

            return (
              <div className="overflow-x-auto" data-testid="sleeper-pool-table-scroll">
                <SleeperPoolTable
                  filtered={filtered}
                  draftedNames={draftedNames}
                  draftedPlayerIds={draftedIdsForRows ?? null}
                  selectedPlayer={selectedPlayer}
                  isPlayerQueued={isPlayerQueued}
                  isPlayerDrafted={(player) =>
                    isPlayerDraftedEntry(player, draftedNames, draftedIdsForRows)
                  }
                  canDraft={canDraft}
                  canNominate={canNominate}
                  useAiAdp={effectiveUseAiAdp}
                  draftSport={sport}
                  statColumnOptions={sleeperStatOpts}
                  onDraftRequest={onMakePick}
                  onAddToQueue={onAddToQueue}
                  onNominateRequest={sellLabel ? onNominate : (player) => setPendingNomination(player)}
                  sellLabel={sellLabel}
                  auctionSides={auctionSides}
                  onPlayerSelect={setSelectedPlayer}
                  scrollRef={{ current: scrollElement }}
                  compareAnchor={compareAnchor}
                  onCompareTap={simpleRoom ? undefined : onCompareTap}
                    aiOverlaySignals={aiOverlaysEnabled ? aiOverlaySignals : undefined}
                  sortState={{ key: sortBy, direction: sortDirection }}
                  onSortChange={handleColumnHeaderSort}
                  leftAtPick={leftAtPick}
                  nextPickLine={
                    // Only in the default order with nothing filtered out: "N players above the line"
                    // means nothing in a position-filtered or re-sorted list.
                    !hasSecondaryPoolFilters && sortDirection === 'asc' && (sortBy === 'adp' || sortBy === 'aiAdp')
                      ? nextPickLine
                      : null
                  }
                  showExperienceLabel={isDynasty}
                />
              </div>
            )
          })()
        )}
      </div>
      {pendingNomination && (
        <div className="border-t border-white/8 bg-[#050c1d] p-2.5 space-y-2" data-testid="draft-pick-confirmation">
          <p className="text-xs text-white/80">
            Confirm nomination:
            <span className="ml-1 font-medium text-[#8b91a7]">
              {getPickConfirmationLabel(pendingNomination.name, pendingNomination.position, pendingNomination.team)}
            </span>
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="draft-confirm-pick-button"
              onClick={() => {
                onNominate?.(pendingNomination)
                setPendingNomination(null)
              }}
              className="rounded border border-transparent bg-[#1d2236] px-3 py-1.5 text-xs text-white/85 hover:bg-[#2a2f45] transition"
            >
              Confirm
            </button>
            <button
              type="button"
              data-testid="draft-cancel-pick-button"
              onClick={() => setPendingNomination(null)}
              className="rounded border border-white/15 bg-black/20 px-3 py-1.5 text-xs text-white/70 hover:bg-white/10 transition"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

export const PlayerPanel = React.memo(PlayerPanelInner)
