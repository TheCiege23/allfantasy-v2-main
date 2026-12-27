'use client'

/**
 * D.2 — Sleeper-style dense draft pool table (all sports).
 *
 * Column definitions come from **`buildSleeperPoolTableLayout`** →
 * **`lib/draft-room/draftSportStatColumns.ts`**. Stat cells use
 * **`getStatValueForDraftPlayer`** + **`formatDraftStatDisplay`** (em-dash for missing).
 *
 * Virtualized via @tanstack/react-virtual; horizontally scrollable when narrower than **`minWidth`**.
 */

import { soccerPoolPosition } from '@/lib/draft-room/draftPoolPositionGroups'
import { DRAFT_ROWS_READY } from '@/lib/analytics/afterRoomPaint'
import React, { useEffect, useMemo } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { observePoolViewport } from './observePoolViewport'
import { AlertTriangle, Check, Flame, GitCompare, Plus, Sparkles, TrendingUp } from 'lucide-react'

import { PlayerAvatar } from './PlayerAvatar'
import { positionTintHex } from '@/lib/draft-room/positionTint'
import { SKIN_DRAFT_BUTTON, SKIN_ON_FILL } from '@/lib/draft-room/sleeperSkin'
import type { AuctionPoolSides, DraftAiOverlaySignal, PlayerEntry } from './PlayerPanel'
import { poolPlayerSide } from '@/lib/draft-room/draftSides'
import { formatNbaDraftChance, formatRecruitRank, hasCollegeProspectFacts, nbaDraftChanceTitle } from '@/lib/draft-room/collegeProspectFacts'
import { normalizePlayer } from '@/lib/players/normalizePlayer'
import { getPlayerImage } from '@/lib/players/getPlayerImage'
import type { NflDraftProjectionSplits } from '@/lib/draft/analytics/nfl-draft-pool-projection-splits'
import {
  formatDraftStatDisplay,
  getStatValueForDraftPlayer,
  type DraftStatColumnDef,
  type DraftStatColumnOptions,
  type DraftStatPlayerSource,
} from '@/lib/draft-room/draftSportStatColumns'
import {
  buildSleeperPoolTableLayout,
  type SleeperColumnSpec,
  type SleeperPoolTableLayout,
} from '@/lib/draft-room/sleeperPoolTableLayout'
import {
  SLEEPER_POOL_TABLE_HEADER_HEIGHT,
  SLEEPER_POOL_TABLE_ROW_HEIGHT,
  cellTooltip,
} from './SleeperPoolTable.constants'
import {
  ariaSortValue,
  sortKeyForColumn,
  type PoolSortState,
} from './SleeperPoolSort'
import { AF_ADP_MARKET_LABEL, AF_BLUE, afAdpCellTitle, afAdpIsMarketOnly, aiAdpCellTitle, systemAdpCellTitle } from '@/lib/draft-room/adpReadinessCopy'
import { formatSurvival, survivalTone, type LeftAtPick, type SurvivalEstimator } from '@/lib/draft-room/draftPulse'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { DraftPlayerLabelBadge } from './DraftPlayerLabelBadge'
import { AfAdpLockedCell, AfAdpLockedHeader, useAfAdpLock } from './afAdpLock'

/** Re-export sizing constants for stories/tests that imported them from this module. */
export {
  SLEEPER_POOL_TABLE_COLUMNS,
  SLEEPER_POOL_TABLE_HEADER_HEIGHT,
  SLEEPER_POOL_TABLE_MIN_WIDTH,
  SLEEPER_POOL_TABLE_ROW_HEIGHT,
} from './SleeperPoolTable.constants'

interface SleeperPoolTableProps {
  filtered: PlayerEntry[]
  draftedNames: Set<string>
  draftedPlayerIds?: ReadonlySet<string> | null
  selectedPlayer: PlayerEntry | null
  isPlayerQueued?: (player: PlayerEntry) => boolean
  isPlayerDrafted: (player: PlayerEntry) => boolean
  canDraft: boolean
  canNominate?: boolean
  useAiAdp: boolean
  draftSport: string
  /** Drives MLB pitcher/hitter, NHL goalie/skater, NFL IDP vs offense column sets (from position filter). */
  statColumnOptions?: DraftStatColumnOptions
  onDraftRequest: (player: PlayerEntry) => void
  onNominateRequest?: (player: PlayerEntry) => void
  /** A Devy or C2C auction: the sides the manager may not nominate now, each with its reason. */
  auctionSides?: AuctionPoolSides | null
  /** Offline auction, commissioner: the button's words in place of "Nominate". */
  sellLabel?: string
  onAddToQueue: (player: PlayerEntry) => void
  onPlayerSelect: (player: PlayerEntry) => void
  /** Omitted in the simple redraft room (2026-11-28): no per-row Compare there, on a phone or a PC. */
  onCompareTap?: (player: PlayerEntry) => void
  scrollRef: React.RefObject<HTMLDivElement | null>
  compareAnchor: PlayerEntry | null
  rowHeight?: number
  disableVirtualization?: boolean
  sortState?: PoolSortState | null
  onSortChange?: (columnKey: string) => void
  aiOverlaySignals?: Record<string, DraftAiOverlaySignal>
  /** Viewer's next pick — adds the LEFT @ column. Null for spectators / idle drafts. */
  leftAtPick?: LeftAtPick | null
  /**
   * A line across the list at the viewer's next pick: `picksAway` available players sit above it
   * (the ones other teams take first, if the list holds its order). Null draws nothing.
   */
  nextPickLine?: { picksAway: number; text: string; title?: string } | null
  /**
   * Dynasty only: show the shared Rookie / Prospect chip (`resolveDraftRoomPlayerLabel`) beside the
   * position. Off by default so redraft pools render exactly as before.
   */
  showExperienceLabel?: boolean
}

function rowKey(p: PlayerEntry): string {
  return `${p.name.trim().toLowerCase()}|${p.position.trim().toLowerCase()}|${String(p.team ?? '').trim().toLowerCase()}`
}

/** D.7 — scannable position badge, filled in the board's position colour (same sport-aware palette). */
function PositionChip({ pos, sport }: { pos: string | null; sport?: string | null }) {
  // A soccer feed spells positions out; cut to four letters they read MIDF / FORW / GOAL, so use the pill's name.
  const raw = String(sport ?? '').toUpperCase() === 'SOCCER' ? soccerPoolPosition(pos) : (pos ?? '')
  const p = raw.trim().slice(0, 4).toUpperCase() || '—'
  const tint = positionTintHex(p, sport)
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded px-1 py-px text-[11px] font-bold uppercase leading-none"
      style={tint ? { backgroundColor: tint, color: SKIN_ON_FILL } : undefined}
      title={pos ?? undefined}
    >
      {p}
    </span>
  )
}

/** Cell with consistent alignment + tabular numbers. */
function Cell({
  width,
  align,
  children,
  className = '',
  title,
}: {
  width: number
  align: 'left' | 'right'
  children: React.ReactNode
  className?: string
  title?: string
}) {
  return (
    <div
      style={{ width, minWidth: width, maxWidth: width }}
      className={`flex items-center px-1.5 ${align === 'right' ? 'justify-end tabular-nums' : 'justify-start'} ${className}`}
      title={title}
    >
      {children}
    </div>
  )
}

interface SleeperRowProps {
  player: PlayerEntry
  rank: number
  layout: SleeperPoolTableLayout
  statByKey: Map<string, DraftStatColumnDef>
  selected: boolean
  drafted: boolean
  queued: boolean
  canDraft: boolean
  canNominate: boolean
  useAiAdp: boolean
  draftSport: string
  isCompareAnchor: boolean
  rowHeight: number
  minWidth: number
  onSelect: () => void
  onCompareTap?: () => void
  onAddToQueue: () => void
  onDraftRequest: () => void
  onNominateRequest?: () => void
  /** Why this player's side may not be nominated now. */
  sideFull?: { label: string; reason: string } | null
  sellLabel?: string
  testIdBase: string
  aiOverlaySignal?: DraftAiOverlaySignal
  survivalAt: SurvivalEstimator | null
  showExperienceLabel?: boolean
}

function SleeperRow(props: SleeperRowProps) {
  const {
    player: p,
    rank,
    layout,
    statByKey,
    selected,
    drafted,
    queued,
    canDraft,
    canNominate,
    useAiAdp,
    draftSport,
    isCompareAnchor,
    rowHeight,
    minWidth,
    onSelect,
    onCompareTap,
    onAddToQueue,
    onDraftRequest,
    onNominateRequest,
    sideFull,
    sellLabel,
    testIdBase,
    aiOverlaySignal,
    survivalAt,
    showExperienceLabel = false,
  } = props

  const { t } = useOptionalLanguage()
  const isProspect = p.prospectSource === 'fantrax'

  const normalized = useMemo(
    () =>
      normalizePlayer({
        display: p.display ?? undefined,
        name: p.name,
        position: p.position,
        team: p.team,
        adp: useAiAdp ? p.aiAdp ?? undefined : p.adp ?? undefined,
        byeWeek: p.byeWeek ?? undefined,
        sport: draftSport,
      }),
    [p, useAiAdp, draftSport],
  )

  const headshotUrl =
    getPlayerImage(normalized, draftSport) ??
    p.display?.assets?.headshotUrl ??
    p.unifiedProductView?.unified.headshotUrl ??
    null
  const teamLogoUrl = normalized.teamLogoUrl ?? null
  const splits: NflDraftProjectionSplits | null = p.nflDraftProjectionSplits ?? null

  const adpDisplay = p.adp != null ? p.adp.toFixed(1) : '—'
  const aiAdpDisplay = p.aiAdp != null ? p.aiAdp.toFixed(1) : '—'
  const afAdpDisplay = p.afAdp != null && Number.isFinite(Number(p.afAdp)) ? Number(p.afAdp).toFixed(1) : '—'
  const afAdpLocked = useAfAdpLock() != null && p.afAdp == null
  const byeDisplay = p.byeWeek != null ? String(p.byeWeek) : '—'

  const tipFor = (columnKey: string, statLabel: string, rawValue: number | null | undefined): string =>
    cellTooltip(p.name, statLabel, rawValue)

  const renderColumn = (col: SleeperColumnSpec) => {
    const statTestId = `${testIdBase}-${String(col.key).replace(/_/g, '-')}`

    switch (col.key) {
      case 'rk':
        return (
          <Cell key={col.key} width={col.width} align="right">
              <span className="text-white/50 text-[11px] font-medium" data-testid={`${testIdBase}-rk`}>
              {rank}
            </span>
          </Cell>
        )
      case 'player':
        {
          const showAi = Boolean(aiOverlaySignal)
          const badgeTone =
            aiOverlaySignal?.badge === 'ai_pick'
              ? 'border-cyan-300/35 bg-cyan-500/14 text-cyan-100'
              : aiOverlaySignal?.badge === 'risky'
                ? 'border-amber-300/35 bg-amber-500/14 text-amber-100'
                : 'border-emerald-300/35 bg-emerald-500/12 text-emerald-100'
          const badgeLabel =
            aiOverlaySignal?.badge === 'ai_pick'
              ? 'Best pick'
              : aiOverlaySignal?.badge === 'risky'
                ? 'Boom'
                : 'Value'
          const confidencePct =
            typeof aiOverlaySignal?.confidencePct === 'number' && Number.isFinite(aiOverlaySignal.confidencePct)
              ? Math.max(0, Math.min(100, Math.round(aiOverlaySignal.confidencePct)))
              : null
          const nameTitle = drafted
            ? `${p.name} — already drafted`
            : `${p.name}${p.position ? ` (${p.position}${p.team ? `, ${p.team}` : ''})` : ''} — click row to open detail`
        return (
          <Cell key={col.key} width={col.width} align="left" className="gap-2">
            <PlayerAvatar
              headshotUrl={headshotUrl}
              displayName={p.name}
              teamLogoUrl={teamLogoUrl}
              teamAbbr={p.team ?? null}
              position={p.position}
              sport={draftSport}
              size={40}
              testIdBase={`${testIdBase}-avatar`}
              highlighted={selected}
            />
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex min-w-0 items-center gap-1">
                <span
                  className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-tight text-white"
                  data-testid={`${testIdBase}-name`}
                  title={nameTitle}
                >
                  {p.name}
                </span>
                {drafted ? (
                  <span className="flex-shrink-0 rounded border border-white/15 bg-white/[0.05] px-1 py-px text-[11px] text-white/60">
                    Drafted
                  </span>
                ) : null}
              </div>
              <div className="flex min-w-0 items-center gap-1">
                <PositionChip pos={p.position} sport={draftSport} />
                {p.team ? (
                  <span className="truncate text-[11px] text-white/50">{p.team}</span>
                ) : isProspect ? (
                  <span className="truncate text-[11px] text-white/50" data-testid={`${testIdBase}-prospect-unsigned`}>
                    {t('draftRoom.pool.prospectUnsigned')}
                  </span>
                ) : null}
                {isProspect ? (
                  <span
                    className="flex-shrink-0 rounded border border-sky-300/35 bg-sky-500/12 px-1 py-px text-[11px] font-semibold uppercase tracking-[0.06em] text-sky-100"
                    title={t(String(draftSport).toUpperCase() === 'MLB' ? 'draftRoom.pool.prospectTooltipMlb' : String(draftSport).toUpperCase() === 'SOCCER' ? 'draftRoom.pool.prospectTooltipSoccer' : 'draftRoom.pool.prospectTooltip')}
                    data-testid={`${testIdBase}-prospect-badge`}
                  >
                    {t('draftRoom.pool.prospectBadge')}
                  </span>
                ) : null}
                {/* A Fantrax prospect already wears its own chip; never stack a second label on it. */}
                {showExperienceLabel && !isProspect ? (
                  <DraftPlayerLabelBadge
                    player={{
                      isRookie: p.isRookie ?? null,
                      yearsExp: p.yearsExp ?? null,
                      isDevy: p.isDevy ?? null,
                      graduatedToNFL: p.graduatedToNFL ?? null,
                      poolType: p.poolType ?? null,
                    }}
                    className="flex-shrink-0 rounded px-1 py-px"
                  />
                ) : null}
                {/* Last season's numbers beside this season's must not read as this season's. */}
                {p.display?.stats?.seasonLabel && p.display.stats.seasonIsPrevious ? (
                  <span
                    className="shrink-0 rounded border border-amber-300/35 bg-amber-500/12 px-1 py-px text-[11px] font-semibold text-amber-100"
                    title={t('draftRoom.pool.lastSeasonStatsTooltip')}
                    data-testid={`${testIdBase}-last-season-stats`}
                  >
                    {p.display.stats.seasonLabel} · {t('draftRoom.pool.lastSeasonStats')}
                  </span>
                ) : p.display?.stats?.seasonLabel ? <span className="shrink-0 text-[11px] text-cyan-200/70" title="Recorded season statistics. Projections are labeled separately.">{p.display.stats.seasonLabel}</span> : null}
              </div>
              {showAi ? (
                <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1">
                  <span
                    className={`inline-flex items-center gap-1 rounded border px-1 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] ${badgeTone}`}
                    title={aiOverlaySignal?.reason ?? aiOverlaySignal?.strategyNote ?? undefined}
                    data-testid={`${testIdBase}-ai-badge`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {badgeLabel}
                  </span>
                  {aiOverlaySignal?.scarcityLevel ? (
                    <span
                      className="inline-flex items-center gap-1 rounded border border-violet-300/35 bg-violet-500/12 px-1 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-violet-100"
                      title="Positional scarcity warning"
                      data-testid={`${testIdBase}-ai-scarcity`}
                    >
                      <TrendingUp className="h-3.5 w-3.5" />
                      Scarcity
                    </span>
                  ) : null}
                  {aiOverlaySignal?.tierDropAlert ? (
                    <span
                      className="inline-flex items-center gap-1 rounded border border-amber-300/35 bg-amber-500/12 px-1 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-amber-100"
                      title="Tier-drop alert"
                      data-testid={`${testIdBase}-ai-tier-drop`}
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Tier drop
                    </span>
                  ) : null}
                  {aiOverlaySignal?.boomBust ? (
                    <span
                      className={`inline-flex items-center gap-1 rounded border px-1 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] ${
                        aiOverlaySignal.boomBust === 'boom'
                          ? 'border-rose-300/35 bg-rose-500/12 text-rose-100'
                          : 'border-slate-300/35 bg-slate-500/12 text-slate-100'
                      }`}
                      title={aiOverlaySignal.boomBust === 'boom' ? 'Boom potential' : 'Bust risk'}
                      data-testid={`${testIdBase}-ai-boom-bust`}
                    >
                      <Flame className="h-3.5 w-3.5" />
                      {aiOverlaySignal.boomBust === 'boom' ? 'Boom' : 'Bust'}
                    </span>
                  ) : null}
                  {confidencePct != null ? (
                    <span
                      className="inline-flex items-center gap-1 rounded border border-cyan-300/35 bg-cyan-500/10 px-1 py-0.5 text-[11px] font-semibold text-cyan-100"
                      title={`Chimmy confidence ${confidencePct}%`}
                      data-testid={`${testIdBase}-ai-confidence`}
                    >
                      {confidencePct}%
                    </span>
                  ) : null}
                </div>
              ) : null}
              {showAi && confidencePct != null ? (
                <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full border border-cyan-400/20 bg-slate-900/80" data-testid={`${testIdBase}-ai-confidence-bar`}>
                  <div className="h-full bg-gradient-to-r from-cyan-400/75 to-violet-400/75 transition-[width] duration-200" style={{ width: `${confidencePct}%` }} />
                </div>
              ) : null}
            </div>
          </Cell>
        )
        }
      case 'adp': {
        // No unlabelled "+3/−2" beside the number: it was the gap to the AF ADP column printed
        // right next to it, so it said the same thing twice and nobody could tell what it meant.
        return (
          <Cell key={col.key} width={col.width} align="right">
            <span
              className="inline-flex items-center gap-0.5"
              data-testid={`${testIdBase}-adp`}
              title={systemAdpCellTitle(p.adp != null && Number.isFinite(Number(p.adp)))}
            >
              <span>{adpDisplay}</span>
            </span>
          </Cell>
        )
      }
      case 'leftAt': {
        const odds = !drafted && survivalAt ? survivalAt(p.adp) : null
        const tone = odds == null ? null : survivalTone(odds)
        return (
          <Cell key={col.key} width={col.width} align="right">
            <span
              data-testid={`${testIdBase}-left-at`}
              data-tone={tone ?? 'none'}
              title={
                odds == null
                  ? 'No market ADP — no estimate'
                  : `About ${formatSurvival(odds)} chance ${p.name} is still available at your next pick`
              }
              className={`font-semibold tabular-nums ${
                tone === 'likely'
                  ? 'text-emerald-300'
                  : tone === 'coin_flip'
                    ? 'text-amber-300'
                    : tone === 'unlikely'
                      ? 'text-rose-300'
                      : 'text-white/35'
              }`}
            >
              {odds == null ? '—' : formatSurvival(odds)}
            </span>
          </Cell>
        )
      }
      case 'draftChance': {
        const chance = formatNbaDraftChance(p.draftOutlookPct, p.draftOutlookFloor)
        return (
          <Cell key={col.key} width={col.width} align="right">
            <span
              data-testid={`${testIdBase}-draft-chance`}
              title={nbaDraftChanceTitle(p.name, p.draftOutlookPct, p.draftOutlookFloor)}
              className={chance == null ? 'text-white/35' : 'font-semibold tabular-nums text-white'}
            >
              {chance ?? '—'}
            </span>
          </Cell>
        )
      }
      case 'recruitRank': {
        const rank = formatRecruitRank(p.recruitingRank)
        return (
          <Cell key={col.key} width={col.width} align="right">
            <span
              data-testid={`${testIdBase}-recruit-rank`}
              title={rank ? `${p.name}: ranked ${rank} nationally as a recruit` : `${p.name}: not a ranked recruit`}
              className={rank == null ? 'text-white/35' : 'tabular-nums'}
            >
              {rank ?? '—'}
            </span>
          </Cell>
        )
      }
      case 'classYear':
        return (
          <Cell key={col.key} width={col.width} align="right">
            <span data-testid={`${testIdBase}-class-year`} className={p.classYearLabel ? 'truncate' : 'text-white/35'}>
              {p.classYearLabel ?? '—'}
            </span>
          </Cell>
        )
      case 'afAdp':
        if (afAdpLocked) {
          return (
            <Cell key={col.key} width={col.width} align="right">
              <AfAdpLockedCell />
            </Cell>
          )
        }
        {
          const afTitle = afAdpCellTitle({
            hasValue: p.afAdp != null && Number.isFinite(Number(p.afAdp)),
            contributions: p.afAdpContributions ?? null,
            importedSampleSize: p.afAdpImportedSampleSize ?? null,
            ownSampleSize: p.afAdpOwnSampleSize ?? null,
          })
          // No drafts behind it: it is the market's number, so it says Market and drops the AF blue.
          if (p.afAdp != null && afAdpIsMarketOnly(p.afAdpContributions)) {
            return (
              <Cell key={col.key} width={col.width} align="right" title={afTitle}>
                <span className="flex flex-col items-end leading-tight">
                  <span data-testid={`${testIdBase}-af-adp`} className="font-semibold tabular-nums text-white/80">
                    {afAdpDisplay}
                  </span>
                  <span data-testid={`${testIdBase}-af-adp-market`} className="text-[11px] text-white/60">
                    {AF_ADP_MARKET_LABEL}
                  </span>
                </span>
              </Cell>
            )
          }
          return (
            <Cell key={col.key} width={col.width} align="right">
              <span
                data-testid={`${testIdBase}-af-adp`}
                title={afTitle}
                className="font-semibold tabular-nums"
                style={p.afAdp != null ? { color: AF_BLUE } : undefined}
              >
                {afAdpDisplay}
              </span>
            </Cell>
          )
        }
      case 'aiAdp':
        return (
          <Cell key={col.key} width={col.width} align="right">
            <span
              data-testid={`${testIdBase}-ai-adp`}
              data-low-sample={p.aiAdpLowSample ? 'true' : 'false'}
              data-adp-source={p.aiAdpSource ?? 'exact'}
              title={aiAdpCellTitle({
                hasValue: p.aiAdp != null && Number.isFinite(Number(p.aiAdp)),
                lowSample: Boolean(p.aiAdpLowSample),
                sampleSize: p.aiAdpSampleSize ?? null,
                source: p.aiAdpSource ?? null,
                contributingTeamCounts: p.aiAdpTeamCounts ?? null,
              })}
              className="inline-flex items-center gap-1"
            >
              {aiAdpDisplay}
              {/*
                * A cross-size value is projected from other league sizes, not measured at this
                * one. The tilde is the smallest honest mark that survives a dense table: it reads
                * as "approximately" without stealing a column, and the title carries the detail.
                * Rendering it identically to a measured value would present an estimate with the
                * authority of an observation.
                */}
              {p.aiAdpSource === 'cross_size' && p.aiAdp != null ? (
                <span
                  data-testid={`${testIdBase}-ai-adp-projected`}
                  aria-label="projected from other league sizes"
                  className="text-[11px] leading-none text-sky-300/70"
                >
                  ~
                </span>
              ) : null}
              {p.aiAdpLowSample && p.aiAdp != null ? (
                <span
                  aria-hidden
                  data-testid={`${testIdBase}-ai-adp-low-sample`}
                  className="inline-block h-1.5 w-1.5 rounded-full bg-amber-300/70"
                />
              ) : null}
            </span>
          </Cell>
        )
      case 'bye':
        return (
          <Cell key={col.key} width={col.width} align="right">
            <span data-testid={`${testIdBase}-bye`} title={tipFor('bye', col.statLabel ?? 'bye week', p.byeWeek ?? null)}>
              {byeDisplay}
            </span>
          </Cell>
        )
      case 'actions':
        return (
          <Cell key={col.key} width={col.width} align={col.align} className="gap-1">
            {canNominate && sideFull ? (
              <button
                type="button"
                disabled
                title={sideFull.reason}
                data-testid={`${testIdBase}-nominate-full`}
                className="draft-live-action-btn inline-flex h-[40px] cursor-not-allowed items-center rounded-md border border-transparent bg-[#1d2236] px-2 text-[11px] font-semibold text-white/70"
              >
                {sideFull.label}
              </button>
            ) : canNominate && onNominateRequest && !(sellLabel && drafted) ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onNominateRequest()
                }}
                data-testid={`${testIdBase}-nominate`}
                className="draft-live-action-btn inline-flex h-[40px] items-center rounded-md border border-amber-400/45 bg-amber-500/15 px-2 text-[11px] font-semibold text-amber-100 hover:brightness-110"
              >
                {sellLabel ?? 'Nominate'}
              </button>
            ) : (
              <button
                type="button"
                disabled={!canDraft || drafted}
                onClick={(e) => {
                  e.stopPropagation()
                  if (!canDraft || drafted) return
                  onDraftRequest()
                }}
                title={drafted ? 'Player already drafted' : !canDraft ? 'Not your turn' : 'Draft this player'}
                data-testid={`${testIdBase}-draft`}
                className={`draft-live-action-btn inline-flex h-[40px] items-center rounded-md border px-2 text-[11px] font-semibold transition ${
                  drafted
                    ? 'cursor-not-allowed border-transparent bg-[#1d2236] text-white/30'
                    : !canDraft
                      ? 'cursor-not-allowed border-transparent bg-[#1d2236] text-white/40'
                      : `font-bold ${SKIN_DRAFT_BUTTON}`
                }`}
              >
                {drafted ? 'Drafted' : sellLabel ?? 'Draft'}
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                if (drafted) return
                onAddToQueue()
              }}
              disabled={drafted}
              aria-pressed={queued}
              // The name stays the same queued or not (e2e and screen readers find it by name); aria-pressed carries the state.
              aria-label={t('draftRoom.queue.queuePlayer').replace('{{name}}', p.name)}
              data-testid={`${testIdBase}-queue`}
              data-queued={queued ? 'true' : 'false'}
              className={`draft-live-action-btn inline-flex h-[40px] w-[32px] items-center justify-center rounded-md border transition ${
                drafted
                  ? 'cursor-not-allowed border-transparent bg-[#1d2236] text-white/25'
                  : queued
                    ? 'border-transparent bg-white text-[#14172a]'
                    : 'border-transparent bg-[#1d2236] text-white/60 hover:bg-[#2a2f45] hover:text-white'
              }`}
              title={aiOverlaySignal ? 'Chimmy quick action: queue candidate' : undefined}
            >
              {/* Colour alone used to be the only "queued" signal; the glyph changes too now. */}
              {queued && !drafted ? <Check className="h-3.5 w-3.5" strokeWidth={3.5} aria-hidden /> : <Plus className="h-3.5 w-3.5" aria-hidden />}
            </button>
            {onCompareTap ? <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onCompareTap()
              }}
              aria-label={isCompareAnchor ? 'Clear compare selection' : `Compare ${p.name}`}
              data-testid={`${testIdBase}-compare`}
              className={`draft-live-action-btn inline-flex h-[40px] w-[32px] items-center justify-center rounded-md border transition ${
                isCompareAnchor
                  ? 'border-amber-400/60 bg-amber-500/15 text-amber-100'
                  : 'border-transparent bg-[#1d2236] text-white/60 hover:bg-[#2a2f45] hover:text-white'
              }`}
            >
              <GitCompare className="h-3.5 w-3.5" />
            </button> : null}
          </Cell>
        )
      default: {
        const def = statByKey.get(col.key)
        if (!def) return null
        const raw = getStatValueForDraftPlayer(p as DraftStatPlayerSource, def)
        const display = formatDraftStatDisplay(raw, def)
        const tipRaw =
          col.key === 'pts' && splits
            ? splits.projectedPoints ?? null
            : col.key === 'avg' && splits
              ? splits.projectedPointsPerGame ?? null
              : raw
        return (
          <Cell key={col.key} width={col.width} align="right">
            <span
              data-testid={statTestId}
              title={tipFor(col.key, col.statLabel ?? def.label, tipRaw)}
              className={display === '—' ? 'text-white/50' : undefined}
            >
              {display}
            </span>
          </Cell>
        )
      }
    }
  }

  return (
    <div
      role="row"
      tabIndex={0}
      aria-label={`View ${p.name} player details`}
      onKeyDown={event => {
        if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          onSelect()
        }
      }}
      data-testid={testIdBase}
      data-drafted={drafted ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      // Drafted rows open the player card too — looking a player up is not drafting him.
      onClick={() => onSelect()}
      style={{ height: rowHeight, minWidth }}
      className={`flex items-stretch border-b border-white/[0.04] text-xs transition-[background-color,color,border-color] duration-150 ${
        drafted
          ? 'bg-black/30 text-white/34'
          : selected
            ? 'bg-[#2a2f45] text-white'
            : 'bg-transparent text-white/85 hover:bg-[#1d2236] cursor-pointer'
      }`}
    >
      {layout.columns.map((col) => renderColumn(col))}
    </div>
  )
}

const MemoSleeperRow = React.memo(SleeperRow)

/**
 * The row the next-pick line sits above: the one reached after `picksAway` still-available players.
 * Null when the viewer is up now (nothing goes before them) or the list is too short to reach it.
 */
export function nextPickLineRowIndex<T>(rows: readonly T[], picksAway: number, isDrafted: (row: T) => boolean): number | null {
  if (!Number.isFinite(picksAway) || picksAway < 1) return null
  let available = 0
  for (let i = 0; i < rows.length; i += 1) {
    if (isDrafted(rows[i]!)) continue
    if (available === Math.trunc(picksAway)) return i
    available += 1
  }
  return null
}

export function SleeperPoolTable(props: SleeperPoolTableProps) {
  const {
    filtered,
    selectedPlayer,
    isPlayerQueued,
    isPlayerDrafted,
    canDraft,
    canNominate = false,
    useAiAdp,
    draftSport,
    statColumnOptions,
    onDraftRequest,
    onNominateRequest,
    auctionSides,
    sellLabel,
    onAddToQueue,
    onPlayerSelect,
    onCompareTap,
    scrollRef,
    compareAnchor,
    rowHeight = SLEEPER_POOL_TABLE_ROW_HEIGHT,
    disableVirtualization = false,
    sortState = null,
    onSortChange,
    aiOverlaySignals,
    leftAtPick = null,
    nextPickLine = null,
    showExperienceLabel = false,
  } = props

  const leftAtPickLabel = leftAtPick?.label ?? null
  const survivalAt = leftAtPick?.survival ?? null
  // AF ADP shows once any player in the pool has one; a column of dashes is hidden.
  const afAdpLock = useAfAdpLock()
  // A locked viewer keeps the column — locked, with its upgrade link — rather than losing it silently.
  const hasAfAdp = useMemo(
    () => afAdpLock != null || filtered.some((p) => p.afAdp != null && Number.isFinite(Number(p.afAdp))),
    [filtered, afAdpLock],
  )
  // A devy league's college basketball board: its rows carry a recruiting rank or a draft chance (only that
  // board's do), and three columns show them. Like AF ADP, the columns appear only when a row has a value.
  const prospectColumns = useMemo(
    () => String(draftSport ?? '').toUpperCase() === 'NBA' && filtered.some(hasCollegeProspectFacts),
    [draftSport, filtered],
  )
  const layout = useMemo(
    () => buildSleeperPoolTableLayout(draftSport, statColumnOptions, { leftAtPickLabel, hideAfAdp: !hasAfAdp, prospectColumns }),
    [draftSport, statColumnOptions, leftAtPickLabel, hasAfAdp, prospectColumns],
  )

  const statByKey = useMemo(() => new Map(layout.statDefs.map((d) => [d.key, d])), [layout.statDefs])

  const selectedKey = selectedPlayer ? rowKey(selectedPlayer) : null
  const compareKey = compareAnchor ? rowKey(compareAnchor) : null

  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    // Paint a first screen while the scroll container is being measured.
    initialRect: { width: 0, height: rowHeight * 8 },
    observeElementRect: observePoolViewport,
    overscan: 4,
    enabled: !disableVirtualization,
  })

  const nextPickLineIndex = useMemo(
    () => (nextPickLine ? nextPickLineRowIndex(filtered, nextPickLine.picksAway, isPlayerDrafted) : null),
    [filtered, nextPickLine, isPlayerDrafted],
  )

  const items = virtualizer.getVirtualItems()
  const rowsReady = disableVirtualization ? filtered.length > 0 : items.length > 0
  useEffect(() => {
    if (rowsReady) window.dispatchEvent(new Event(DRAFT_ROWS_READY))
  }, [rowsReady])
  const totalSize = disableVirtualization ? filtered.length * rowHeight : virtualizer.getTotalSize()

  const minWidth = layout.minWidth

  return (
    <div
      role="table"
      aria-label="Draft pool players"
      data-testid="sleeper-pool-table"
      data-draft-rows-ready={rowsReady || undefined}
      style={{ minWidth }}
      className="select-none"
    >
      <div
        role="row"
        data-testid="sleeper-pool-table-header"
        className="sticky top-0 z-10 flex items-center border-b border-white/[0.06] bg-[#0d1424] text-[11px] font-semibold uppercase tracking-[0.1em] text-[#8b91a7]"
        style={{ height: SLEEPER_POOL_TABLE_HEADER_HEIGHT, minWidth }}
      >
        {layout.columns.map((col) => {
          const ariaSort = sortState ? ariaSortValue(col.key, sortState, draftSport) : 'none'
          const isActiveSort = ariaSort !== 'none'
          const sortable = Boolean(onSortChange) && sortKeyForColumn(col.key, draftSport) != null

          const indicator = isActiveSort ? (ariaSort === 'ascending' ? '▲' : '▼') : null

          if (col.key === 'afAdp' && afAdpLock) {
            return (
              <Cell key={col.key} width={col.width} align={col.align}>
                <AfAdpLockedHeader lock={afAdpLock} label={col.label} source="lock_af_adp_draft_room" />
              </Cell>
            )
          }

          if (sortable) {
            const sortHint = isActiveSort
              ? ` · click to sort ${ariaSort === 'ascending' ? 'descending' : 'ascending'}`
              : ' · click to sort'
            const buttonTitle = `${col.title ?? col.label}${sortHint}`
            return (
              <Cell key={col.key} width={col.width} align={col.align}>
                <button
                  type="button"
                  aria-sort={ariaSort}
                  aria-label={col.title ?? col.label}
                  title={buttonTitle}
                  data-testid={`sleeper-pool-table-header-${col.key}`}
                  data-sort-active={isActiveSort ? 'true' : 'false'}
                  onClick={() => onSortChange?.(col.key)}
                  className={`inline-flex items-center gap-1 rounded px-1 py-px transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                    isActiveSort
                      ? 'text-white'
                      : 'text-[#8b91a7] hover:text-white'
                  }`}
                >
                  <span style={col.key === 'afAdp' ? { color: AF_BLUE } : undefined}>{col.label}</span>
                  {indicator ? (
                    <span aria-hidden className="text-[11px] leading-none text-white/70">
                      {indicator}
                    </span>
                  ) : null}
                </button>
              </Cell>
            )
          }

          // Non-sortable column (actions, or sort handlers disabled).
          return (
            <Cell key={col.key} width={col.width} align={col.align} title={col.title}>
              <span
                data-testid={`sleeper-pool-table-header-${col.key}`}
                style={col.key === 'afAdp' ? { color: AF_BLUE } : undefined}
              >
                {col.label}
              </span>
            </Cell>
          )
        })}
      </div>

      <div
        style={{
          height: `${totalSize}px`,
          width: '100%',
          position: 'relative',
        }}
      >
        {nextPickLine && nextPickLineIndex != null ? (
          <div
            role="separator"
            aria-label={nextPickLine.text}
            title={nextPickLine.title}
            data-testid="sleeper-pool-next-pick-line"
            data-row-index={nextPickLineIndex}
            className="pointer-events-none absolute left-0 z-[5] h-0 w-full border-t-2 border-cyan-300"
            style={{ top: nextPickLineIndex * rowHeight }}
          >
            <span className="sticky left-2 inline-block -translate-y-1/2 whitespace-nowrap rounded-full bg-cyan-300 px-2 py-px text-[11px] font-extrabold leading-4 text-[#06121f]">
              {nextPickLine.text}
            </span>
          </div>
        ) : null}
        {disableVirtualization ? (
          filtered.map((p, idx) => {
            const k = rowKey(p)
            const drafted = isPlayerDrafted(p)
            const queued = Boolean(isPlayerQueued?.(p))
            return (
              <MemoSleeperRow
                key={p.id ?? k}
                player={p}
                rank={idx + 1}
                layout={layout}
                statByKey={statByKey}
                selected={selectedKey === k}
                drafted={drafted}
                queued={queued}
                canDraft={canDraft}
                canNominate={canNominate}
                useAiAdp={useAiAdp}
                draftSport={draftSport}
                isCompareAnchor={compareKey === k}
                rowHeight={rowHeight}
                minWidth={minWidth}
                onSelect={() => onPlayerSelect(p)}
                onCompareTap={onCompareTap ? () => onCompareTap(p) : undefined}
                onAddToQueue={() => onAddToQueue(p)}
                onDraftRequest={() => onDraftRequest(p)}
                onNominateRequest={onNominateRequest ? () => onNominateRequest(p) : undefined}
                sideFull={auctionSides?.blocked[poolPlayerSide(p)] ?? null}
                sellLabel={sellLabel}
                testIdBase={`sleeper-pool-row-${idx}`}
                aiOverlaySignal={aiOverlaySignals?.[k]}
                survivalAt={survivalAt}
                showExperienceLabel={showExperienceLabel}
              />
            )
          })
        ) : (
          items.map((virtualRow) => {
            const p = filtered[virtualRow.index]
            if (!p) return null
            const k = rowKey(p)
            const drafted = isPlayerDrafted(p)
            const queued = Boolean(isPlayerQueued?.(p))
            return (
              <div
                key={p.id ?? k}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${virtualRow.start}px)`,
                }}
                data-index={virtualRow.index}
              >
                <MemoSleeperRow
                  player={p}
                  rank={virtualRow.index + 1}
                  layout={layout}
                  statByKey={statByKey}
                  selected={selectedKey === k}
                  drafted={drafted}
                  queued={queued}
                  canDraft={canDraft}
                  canNominate={canNominate}
                  useAiAdp={useAiAdp}
                  draftSport={draftSport}
                  isCompareAnchor={compareKey === k}
                  rowHeight={rowHeight}
                  minWidth={minWidth}
                  onSelect={() => onPlayerSelect(p)}
                  onCompareTap={onCompareTap ? () => onCompareTap(p) : undefined}
                  onAddToQueue={() => onAddToQueue(p)}
                  onDraftRequest={() => onDraftRequest(p)}
                  onNominateRequest={onNominateRequest ? () => onNominateRequest(p) : undefined}
                  sideFull={auctionSides?.blocked[poolPlayerSide(p)] ?? null}
                  sellLabel={sellLabel}
                  testIdBase={`sleeper-pool-row-${virtualRow.index}`}
                  survivalAt={survivalAt}
                  aiOverlaySignal={aiOverlaySignals?.[k]}
                  showExperienceLabel={showExperienceLabel}
                />
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
