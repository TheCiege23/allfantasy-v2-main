'use client'

import React, { useMemo, useState } from 'react'
import type { PlayerDisplayModel, PlayerAssetModel } from '@/lib/draft-sports-models/types'
import type { UnifiedPlayerProductView } from '@/lib/player-data/unifiedPlayerProductView'
import type { NflDraftProjectionSplits } from '@/lib/draft/analytics/nfl-draft-pool-projection-splits'
import { formatNflStatCell } from '@/lib/draft/analytics/nfl-draft-pool-projection-splits'
import { NflDraftPoolStatsRow } from '@/components/app/draft-room/NflDraftPoolStatsStrip'
import { LazyDraftImage } from './LazyDraftImage'
import { PlayerAvatar } from './PlayerAvatar'
import { normalizePlayer } from '@/lib/players/normalizePlayer'
import { getPlayerImage } from '@/lib/players/getPlayerImage'
import { DEFAULT_SPORT } from '@/lib/sport-scope'
import { isDisplayableInjuryDesignation } from '@/lib/injuries/injuryStatusDisplay'
import { DraftPlayerLabelBadge } from './DraftPlayerLabelBadge'
import { positionTintHex } from '@/lib/draft-room/positionTint'
import { SKIN_ON_FILL } from '@/lib/draft-room/sleeperSkin'

type DraftPlayerCardProps = {
  /** Normalized display model (preferred) */
  display?: PlayerDisplayModel | null
  /** Unified product layer — fallback headshot / injury when display assets omit data */
  unifiedProductView?: UnifiedPlayerProductView | null
  /** Fallback when display not provided: minimal fields for list row */
  name: string
  position: string
  team?: string | null
  adp?: number | null
  byeWeek?: number | null
  /** League sport for logo + asset resolution */
  draftSport?: string
  /** Draft state */
  isDrafted?: boolean
  /** Show compact row (list) vs larger card */
  variant?: 'row' | 'card'
  /** Devy: from college/devy pool */
  isDevy?: boolean
  /** Devy: school (e.g. "Ohio State") */
  school?: string | null
  classYearLabel?: string | null
  /** A college prospect's rank and draft chance, already worded (lib/draft-room/collegeProspectFacts.ts). */
  prospectFacts?: readonly string[]
  draftGrade?: string | null
  projectedLandingSpot?: string | null
  /** Devy: promoted to NFL */
  graduatedToNFL?: boolean
  /** C2C: 'college' | 'pro' for Campus-to-Canton */
  poolType?: 'college' | 'pro'
  /** Rookie indicator from normalized pool row when available. */
  isRookie?: boolean
  /** Optional: primary action (e.g. Draft button) */
  primaryAction?: React.ReactNode
  /** Optional: secondary action (e.g. Add to queue) */
  secondaryAction?: React.ReactNode
  /** Optional: compare / vs action (shown before secondary in row layout) */
  compareAction?: React.ReactNode
  /** Loading state */
  loading?: boolean
  /** Error state (e.g. failed to load asset) */
  error?: string | null
  /** Optional card click handler for player detail drill-down. */
  onSelect?: () => void
  /** Optional explicit test id */
  testId?: string
  /** War Room / Chimmy helper badge on list rows */
  aiWarRoomBadge?: 'ai_pick' | 'value' | 'risky' | null
  presentationVariant?: 'default' | 'redraft_snake'
  /** List row keyboard/click selection highlight */
  isSelected?: boolean
  /** Matches a player on the user&apos;s draft queue */
  isQueued?: boolean
  /** Label for the ADP column (e.g. Chimmy ADP when sorting by Chimmy ADP). */
  adpMetricLabel?: string
  /** NFL redraft pool: projection + split stats (from `/draft/pool`). */
  compactStats?: string | null
  nflDraftProjectionSplits?: NflDraftProjectionSplits | null
}

function formatAdpDisplay(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(Number(v))) return '—'
  const n = Number(v)
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

function formatBye(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '—'
  return String(Math.floor(v))
}

/** E.1: thin wrapper around the shared PlayerAvatar so DraftPlayerCard's existing call sites
 * keep their headshotUrl + displayName + size props but get the URL-classifier behavior
 * (data URIs + team-logo paths fall through to silhouette+initials instead of being shown
 * as the main avatar). Team-logo overlay is rendered separately by the card layout below
 * (TeamLogoOrFallback), so we don't pass teamLogoUrl here. */
function HeadshotOrFallback({
  headshotUrl,
  displayName,
  size = 32,
  className = '',
  testIdBase = 'draft-player-headshot',
  initialsClassName,
}: {
  headshotUrl: string | null
  displayName: string
  size?: number
  className?: string
  testIdBase?: string
  initialsClassName?: string
}) {
  return (
    <PlayerAvatar
      headshotUrl={headshotUrl}
      displayName={displayName}
      size={size}
      testIdBase={testIdBase}
      className={className}
      initialsClassName={initialsClassName}
    />
  )
}

function TeamLogoOrFallback({
  logoUrl,
  teamAbbr,
  size = 20,
  className = '',
  testIdBase = 'draft-player-team-logo',
}: {
  logoUrl: string | null
  teamAbbr: string | null
  size?: number
  className?: string
  testIdBase?: string
}) {
  const [imgError, setImgError] = useState(false)
  const showImg = logoUrl && !imgError

  if (showImg) {
    return (
      <LazyDraftImage
        src={logoUrl}
        alt={teamAbbr ?? ''}
        width={size}
        height={size}
        testId={`${testIdBase}-image`}
        className={`rounded object-contain ${className}`}
        lazy
        onError={() => setImgError(true)}
      />
    )
  }
  return (
    <span
      data-testid={`${testIdBase}-fallback`}
      className={`inline-flex items-center justify-center rounded border border-white/15 bg-[#141e35] text-[11px] font-bold text-white/90 flex-shrink-0 shadow-sm ${className}`}
      style={{ width: size, height: size }}
    >
      {teamAbbr ? teamAbbr.slice(0, 3).toUpperCase() : '—'}
    </span>
  )
}

/**
 * The team logo pinned to the corner of a row's avatar. It shows only once a logo image has
 * loaded, and is removed when the image fails.
 * - The text fallback (three letters at 11px) is wider than this 14px badge, so for a team with no
 *   logo, every college school among them, it printed "UCO" across the player's initials.
 * - While the image was still loading, the badge was an empty dark box over the second initial.
 *   For a school that is every time: the address guessed for it does not exist.
 * The team is named in the row's meta line either way.
 */
function AvatarTeamBadge({
  logoUrl,
  teamAbbr,
  size,
  testIdBase,
}: {
  logoUrl: string | null
  teamAbbr: string | null
  size: number
  testIdBase: string
}) {
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  if (!logoUrl || failed) return null
  return (
    // `invisible`, not `hidden`: the image decides when to load by watching its own box, and a
    // box that is not laid out is never seen.
    <div
      className={`absolute -bottom-0.5 -right-0.5 rounded border border-white/10 bg-[#0d1424] p-px ${loaded ? '' : 'invisible'}`}
      data-testid={`${testIdBase}-badge`}
      data-loaded={loaded ? 'true' : 'false'}
    >
      <LazyDraftImage
        src={logoUrl}
        alt={teamAbbr ?? ''}
        width={size}
        height={size}
        testId={`${testIdBase}-image`}
        className="rounded object-contain"
        lazy
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
    </div>
  )
}

/** Two labels name the same team when they match once case and outer spaces are ignored. */
function sameTeamLabel(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = (a ?? '').trim().toLowerCase()
  return left.length > 0 && left === (b ?? '').trim().toLowerCase()
}

function DraftPlayerCardInner({
  display,
  unifiedProductView = null,
  name,
  position,
  team,
  adp,
  byeWeek,
  draftSport = DEFAULT_SPORT,
  isDrafted = false,
  variant = 'row',
  primaryAction,
  secondaryAction,
  compareAction,
  loading = false,
  error = null,
  onSelect,
  testId,
  isDevy = false,
  school = null,
  classYearLabel = null,
  prospectFacts,
  draftGrade = null,
  projectedLandingSpot = null,
  graduatedToNFL = false,
  poolType,
  isRookie = false,
  aiWarRoomBadge = null,
  presentationVariant = 'default',
  isSelected = false,
  isQueued = false,
  adpMetricLabel = 'ADP',
  nflDraftProjectionSplits = null,
  compactStats = null,
}: DraftPlayerCardProps) {
  const rs = presentationVariant === 'redraft_snake'
  const posU = position.trim().toUpperCase()
  const isNfl = String(draftSport).toUpperCase() === 'NFL'
  const showNflSplitGrid =
    rs && isNfl && nflDraftProjectionSplits != null && posU !== 'K'
  const showNflKickerSplits =
    rs && isNfl && nflDraftProjectionSplits != null && posU === 'K' && nflDraftProjectionSplits.kicking
  const assets: PlayerAssetModel | null = display?.assets ?? null
  const teamAbbr = display?.metadata?.teamAbbreviation ?? team ?? null
  const displayName = display?.displayName ?? name
  const primaryStat = display?.stats?.primaryStatValue ?? adp
  const bye = display?.metadata?.byeWeek ?? display?.stats?.byeWeek ?? byeWeek
  const rawInjuryStatus =
    display?.metadata?.injuryStatus ?? unifiedProductView?.unified.injuryStatus ?? unifiedProductView?.injuryStatus ?? null
  // The pool stores 'UNKNOWN' (and 'ACTIVE' for a healthy player) as the status; neither is an
  // injury, and badging them put a red UNKNOWN chip on every NBA/NHL player (2026-10-28).
  const injuryStatus = isDisplayableInjuryDesignation(rawInjuryStatus) ? rawInjuryStatus : null
  // Bye weeks exist only in football.
  const showBye = isNfl || String(draftSport).toUpperCase() === 'NCAAF'
  const resolvedSchool = school ?? display?.metadata?.collegeOrPipeline ?? null
  const resolvedClassYearLabel = display?.metadata?.classYearLabel ?? classYearLabel
  const resolvedDraftGrade = display?.metadata?.draftGrade ?? draftGrade
  const resolvedProjectedLandingSpot = display?.metadata?.projectedLandingSpot ?? projectedLandingSpot
  const devyLabel = resolvedSchool ?? (isDevy ? 'Devy' : null)
  const showPromoted = graduatedToNFL
  const showProBadge = poolType === 'pro'
  const showCollegeBadge = poolType === 'college' || (isDevy && !showProBadge)
  // Rookie / Prospect: one resolver for every sport (lib/draft-room/draftRoomPlayerLabel).
  const labelInput = { isRookie, isDevy, graduatedToNFL, poolType }

  const normalized = useMemo(
    () =>
      normalizePlayer({
        display: display ?? undefined,
        name,
        position,
        team,
        adp: primaryStat,
        byeWeek: bye,
        sport: draftSport,
        school,
        classYearLabel,
        draftGrade,
        projectedLandingSpot,
        isDevy,
        graduatedToNFL,
        poolType,
      }),
    [
      display,
      name,
      position,
      team,
      primaryStat,
      bye,
      draftSport,
      school,
      classYearLabel,
      draftGrade,
      projectedLandingSpot,
      isDevy,
      graduatedToNFL,
      poolType,
    ],
  )
  // The ADP cell shows the value its label names. `normalized.adp` falls back to the display
  // model's primary stat, so an "AI ADP" label could sit over market ADP or even FPPG.
  const modelMarketAdp = display?.stats?.adp ?? (display?.stats?.primaryStatLabel === 'ADP' ? display.stats.primaryStatValue : null)
  const adpCellValue = adp === undefined && adpMetricLabel === 'ADP' ? modelMarketAdp : adp ?? null

  // Position tag filled in the board's colour for that position (null for a blank position).
  const positionTint = positionTintHex(position, draftSport)
  const positionChipStyle = positionTint ? { backgroundColor: positionTint, color: SKIN_ON_FILL } : undefined
  const headshotUrl =
    getPlayerImage(normalized, draftSport) ??
    assets?.headshotUrl ??
    unifiedProductView?.unified.headshotUrl ??
    null
  const teamLogoUrl = normalized.teamLogoUrl ?? assets?.teamLogoUrl ?? null
  const rowHeadshotSize = rs ? 36 : 32
  const rowLogoSize = rs ? 16 : 14
  // The row's crest sits over the avatar's bottom-right corner, which is where the second initial
  // of a player with no photo is drawn ("TY" read as "T" and a crest). With a crest, the initials
  // move up and left by a quarter of the crest, clear of it.
  const rowInitialsNudge = teamLogoUrl ? (rs ? '-left-[5px] -top-[5px]' : '-left-1 -top-1') : ''
  // Commit P — surface the explicit `projection` field as a stat-line
  // fallback when the upstream summary is absent. Pre-Commit-P the row
  // showed "No stats available" even when the resolver had a projected-
  // points number on the normalized payload (the field was computed in
  // `normalizePlayer` but never read by the card).
  const projectedPoints =
    typeof normalized.projection === 'number' && Number.isFinite(normalized.projection)
      ? normalized.projection
      : null
  const nbaRates = String(draftSport).toUpperCase() === 'NBA'
    ? [
        ['PPG', display?.stats?.pointsPerGame],
        ['RPG', display?.stats?.reboundsPerGame],
        ['MPG', display?.stats?.minutesPerGame],
      ].filter((item): item is [string, number] => typeof item[1] === 'number' && Number.isFinite(item[1]))
        .map(([label, value]) => `${label} ${value.toFixed(1)}`)
        .join(' · ')
    : ''
  const storedSummary = normalized.stats?.summary
  const meaningfulSummary = storedSummary && !/^(No stats available$|(?:Chimmy |Chimmy )?ADP\b|Bye\b)/i.test(storedSummary) ? storedSummary : null
  const statLine = meaningfulSummary ?? (projectedPoints != null ? `Proj ${projectedPoints.toFixed(1)} pts` : '')
  const boxScoreLine = compactStats || nbaRates
  // A player with no game this season carries last season's line; the label says so.
  const seasonLabel = display?.stats?.seasonLabel
    ? `${display.stats.seasonLabel}${display.stats.seasonIsPrevious ? ' (last season)' : ''}`
    : null
  const displayStatLine = boxScoreLine ? [seasonLabel, boxScoreLine].filter(Boolean).join(' · ') : statLine
  const headshotTestBase = testId ? `${testId}-headshot` : 'draft-player-headshot'
  const teamLogoTestBase = testId ? `${testId}-team-logo` : 'draft-player-team-logo'

  if (loading) {
    return (
      <div
        className="flex animate-pulse items-center gap-2 rounded-xl border border-white/15 bg-[#1f2d47]/90 px-2 py-2"
        aria-busy="true"
      >
        <div className="h-10 w-10 shrink-0 rounded-full bg-white/10" />
        <div className="flex-1 space-y-1">
          <div className="h-3 w-28 bg-white/10 rounded" />
          <div className="h-2 w-40 bg-white/10 rounded" />
        </div>
        <div className="h-8 w-20 shrink-0 rounded-md bg-white/[0.06]" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-2 text-xs text-amber-200">
        {error}
      </div>
    )
  }

  if (variant === 'card') {
    return (
      <div
        data-draft-player-card="true"
        data-variant="card"
        data-drafted={isDrafted ? 'true' : 'false'}
        data-testid={testId}
        onClick={onSelect}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onSelect?.()
        }}
        role={onSelect ? 'button' : undefined}
        tabIndex={onSelect ? 0 : undefined}
        className={`rounded-2xl border bg-[#151b2e] p-3.5 transition duration-200 hover:bg-[#1d2236] ${
          isDrafted ? 'border-white/5 opacity-75' : 'border-white/[0.06]'
        } ${isDevy ? 'ring-1 ring-inset ring-violet-500/35' : ''}`}
      >
        <div className="flex items-start gap-3.5">
          <div className="relative h-[54px] w-[54px] shrink-0">
            <HeadshotOrFallback
              headshotUrl={headshotUrl}
              displayName={displayName}
              size={54}
              testIdBase={headshotTestBase}
            />
            <div className="absolute -bottom-1 -right-1 rounded border border-white/10 bg-[#0d1424] p-px">
              <TeamLogoOrFallback logoUrl={teamLogoUrl} teamAbbr={teamAbbr} size={20} testIdBase={teamLogoTestBase} />
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <p className="truncate text-[15px] font-bold tracking-tight text-white/98">{displayName}</p>
              <span className="rounded-md px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.08em]" style={positionChipStyle}>
                {position}
              </span>
              <span className="rounded-md bg-[#1d2236] px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/85">
                {teamAbbr ?? 'FA'}
              </span>
              <DraftPlayerLabelBadge player={labelInput} />
              {devyLabel && (
                <span className="rounded bg-violet-500/25 px-1.5 py-0.5 text-[11px] font-medium text-violet-200" title="Devy / college">
                  {devyLabel}
                </span>
              )}
              {showPromoted && (
                <span className="rounded bg-emerald-500/25 px-1.5 py-0.5 text-[11px] font-medium text-emerald-200" title="Promoted to NFL">
                  Promoted
                </span>
              )}
            </div>
            <p className="mt-1 text-[11px] text-white/65">
              {[adpMetricLabel, formatAdpDisplay(adpCellValue), ...(showBye ? ['Bye', formatBye(normalized.byeWeek)] : [])].join(' · ')}
            </p>
            {injuryStatus ? (
              <span className="mt-1 inline-flex max-w-full truncate rounded-md border border-rose-400/35 bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-rose-100">
                {injuryStatus}
              </span>
            ) : null}
            <p className="mt-1 text-[11px] text-white/78 line-clamp-2">{displayStatLine}</p>
          </div>
          {(compareAction || primaryAction || secondaryAction) && (
            <div
              className="mt-0.5 flex shrink-0 flex-col gap-1"
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
            >
              {primaryAction}
              <div className="flex items-center gap-1">
                {compareAction}
                {secondaryAction}
              </div>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <li
      data-draft-player-card="true"
      data-variant="row"
      data-drafted={isDrafted ? 'true' : 'false'}
      data-testid={testId}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onSelect?.()
      }}
      role={onSelect ? 'button' : undefined}
      tabIndex={onSelect ? 0 : undefined}
      className={`group flex min-w-0 flex-col gap-0.5 rounded-xl border px-2 py-1.5 text-[11px] backdrop-blur-sm transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 active:scale-[0.98] ${
        isDrafted
          ? 'border-white/[0.06] bg-black/30 opacity-50 saturate-50'
          : isSelected
            ? 'border-white/40 bg-[#2a2f45]'
            : 'border-white/[0.06] bg-[#151b2e] hover:bg-[#1d2236]'
      } ${isDevy ? 'border-l-[3px] border-l-violet-500/70' : ''}`}
    >
      {/*
        ⚠ BELOW md THE CARD IS ONE ROW (2026-10-29). The right column stacked an ADP/Bye box over
        three actions the touch CSS lifts to 44px, and the team appeared as a badge AND a line, so a
        phone showed ~2.5 players. On a phone: the team moves into the meta line beside ADP and Bye,
        the ADP box and the team badge are hidden, and the name row does not wrap — so the row is as
        tall as its 44px actions. Tap targets are unchanged; md+ renders exactly as before.
      */}
      <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
      <div className={`relative shrink-0 ${rs ? 'h-9 w-9' : 'h-8 w-8'}`}>
        <HeadshotOrFallback
          headshotUrl={headshotUrl}
          displayName={displayName}
          initialsClassName={rowInitialsNudge}
          size={rowHeadshotSize}
          testIdBase={headshotTestBase}
        />
        <AvatarTeamBadge logoUrl={teamLogoUrl} teamAbbr={teamAbbr} size={rowLogoSize} testIdBase={teamLogoTestBase} />
      </div>

      <div className="min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap max-md:flex-nowrap max-md:overflow-hidden">
          <p
            className={`truncate font-bold text-white ${rs ? 'text-sm tracking-tight' : ''}`}
            data-testid={testId ? `${testId}-name` : 'draft-player-name'}
          >
            {displayName}
          </p>
          {rs && (
            <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide" style={positionChipStyle}>
              {position}
            </span>
          )}
          {!rs ? (
            <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.08em]" style={positionChipStyle}>
              {position}
            </span>
          ) : null}
          <span className="shrink-0 rounded-md bg-[#1d2236] px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/85 max-md:hidden">
            {teamAbbr ?? 'FA'}
          </span>
          <DraftPlayerLabelBadge player={labelInput} className="shrink-0" />
          {isQueued && (
            /* Not on phones (2026-11-19): the row's queue button already shows a tick, and this pill
               squeezed the name to "N…" on a 375px screen. */
            <span
              className="shrink-0 rounded-full border border-amber-400/35 bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-100 max-md:hidden"
              title="On your queue"
            >
              Queued
            </span>
          )}
          {showProBadge && (
            <span className="rounded bg-[#1d2236] px-1 py-0.5 text-[11px] font-semibold text-white/85 shrink-0" title="Pro / NFL">
              Pro
            </span>
          )}
          {/*
            Not when the school IS the row's team: a college prospect's team is his school, so the
            chip repeated the name the meta line under it starts with (and, from md up, the team
            chip beside it), and on a phone a long school name pushed the name row onto two lines.
          */}
          {showCollegeBadge && devyLabel && !sameTeamLabel(devyLabel, teamAbbr) && (
            <span
              className="rounded bg-violet-500/25 px-1 py-0.5 text-[11px] font-medium text-violet-200 shrink-0"
              title="College / devy"
              data-testid={testId ? `${testId}-school-chip` : 'draft-player-school-chip'}
            >
              {devyLabel}
            </span>
          )}
          {resolvedDraftGrade && (
            <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[11px] font-medium text-amber-100 shrink-0" title="Draft grade">
              {resolvedDraftGrade}
            </span>
          )}
          {showPromoted && (
            <span className="rounded bg-emerald-500/25 px-1 py-0.5 text-[11px] font-medium text-emerald-200 shrink-0" title="Promoted to NFL">
              Promoted
            </span>
          )}
          {aiWarRoomBadge === 'ai_pick' && (
            <span className="rounded bg-emerald-500/30 px-1 py-0.5 text-[11px] font-semibold text-emerald-100 shrink-0" title="Chimmy recommendation">
              Chimmy pick
            </span>
          )}
          {aiWarRoomBadge === 'value' && (
            <span className="rounded bg-amber-500/28 px-1 py-0.5 text-[11px] font-semibold text-amber-100 shrink-0" title="Strong value">
              Great Value
            </span>
          )}
          {aiWarRoomBadge === 'risky' && (
            <span className="rounded bg-rose-500/30 px-1 py-0.5 text-[11px] font-semibold text-rose-100 shrink-0" title="Elevated risk">
              Risky
            </span>
          )}
        </div>
        <p className="text-[11px] text-white/70">
          <span className="font-medium text-white/88">{teamAbbr ?? 'Free agent'}</span>
          {!rs ? ` · ${position}` : ''}
          {resolvedClassYearLabel ? ` · ${resolvedClassYearLabel}` : ''}
          {/*
            Each fact wraps as a unit: a narrow phone breaks between facts, never inside "19% NBA draft chance".
            The separator sits OUTSIDE the unbreakable span. Inside it, two facts in a row had no place to break
            between them and ran as one line past a 280px cover screen.
          */}
          {(prospectFacts ?? []).map((fact) => (
            <span key={fact}>
              {' · '}
              <span className="whitespace-nowrap" data-testid={testId ? `${testId}-prospect-fact` : 'draft-player-prospect-fact'}>{fact}</span>
            </span>
          ))}
          {resolvedProjectedLandingSpot ? ` · ${resolvedProjectedLandingSpot}` : ''}
          {/* Phone only: the ADP/Bye box is hidden there, so its two numbers ride this line. */}
          {adpCellValue != null ? <span className="md:hidden" data-testid={testId ? `${testId}-adp-inline` : 'draft-player-adp-inline'}>
            {/* Same value and Bye rule as the md+ box: adpCellValue, and Bye only where the sport has one. */}
            {` · ${adpMetricLabel} `}
            <span className="text-white">{formatAdpDisplay(adpCellValue)}</span>
            {showBye ? (
              <>
                {' · Bye '}
                <span className="text-white">{formatBye(normalized.byeWeek)}</span>
              </>
            ) : null}
          </span> : null}
        </p>
        {injuryStatus ? (
          <span
            className={`mt-0.5 inline-block max-w-full truncate rounded border px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
              rs ? 'border-rose-400/35 bg-rose-500/15 text-rose-100' : 'border-rose-400/25 bg-rose-500/10 text-rose-100/90'
            }`}
            data-testid={testId ? `${testId}-injury-status` : 'draft-player-injury-status'}
          >
            {injuryStatus}
          </span>
        ) : null}
        <p
          data-testid={testId ? `${testId}-stats-summary` : 'draft-player-stats-summary'}
          className={`truncate text-[11px] text-white/60 ${rs ? 'mt-1 max-md:mt-0' : ''} ${
            // statSummaryFromDisplay falls back to "ADP n" / "No stats available"; on a phone the
            // meta line above already carries ADP, so only a line with real stats earns the height.
            !displayStatLine || /^ADP\b/.test(displayStatLine) || displayStatLine === 'No stats available' ? 'max-md:hidden' : ''
          }`}
          title={displayStatLine}
        >
          {displayStatLine}
        </p>
        {rs &&
        display?.stats?.secondaryStatLabel != null &&
        display.stats.secondaryStatValue != null ? (
          <p
            className="text-[11px] text-white/55 truncate"
            title={`${display.stats.secondaryStatLabel} ${display.stats.secondaryStatValue}`}
          >
            {display.stats.secondaryStatLabel} {display.stats.secondaryStatValue}
          </p>
        ) : null}
      </div>

      <div
        className="flex shrink-0 flex-col items-end gap-1.5"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <div
          className={`text-right text-[11px] tabular-nums font-semibold text-white max-md:hidden ${rs ? 'rounded-lg bg-[#1d2236] px-1.5 py-1' : ''}`}
        >
          {adpCellValue != null ? <div>
            <span className={rs ? 'text-[11px] font-medium text-white/45' : ''}>{adpMetricLabel}</span>{' '}
            <span
              className="text-white"
              data-testid={testId ? `${testId}-adp` : 'draft-player-adp'}
            >
              {formatAdpDisplay(adpCellValue)}
            </span>
          </div> : null}
          {showBye ? (
            <div className={rs ? 'mt-0.5' : ''}>
              Bye{' '}
              <span
                className="text-white"
                data-testid={testId ? `${testId}-bye` : 'draft-player-bye'}
              >
                {formatBye(normalized.byeWeek)}
              </span>
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-1">{compareAction}{secondaryAction}{primaryAction}</div>
      </div>
      </div>
      {showNflKickerSplits && nflDraftProjectionSplits?.kicking ? (
        <div className="border-t border-white/[0.06] pt-1.5 pl-2 sm:pl-[52px]">
          <p className="text-[11px] tabular-nums text-emerald-100/75">
            FG {formatNflStatCell(nflDraftProjectionSplits.kicking.fg)} · XP{' '}
            {formatNflStatCell(nflDraftProjectionSplits.kicking.xpt)}
          </p>
        </div>
      ) : null}
      {showNflSplitGrid && nflDraftProjectionSplits ? (
        // Slice D.1.5: the per-row stat strip used to be hidden behind `max-sm:hidden sm:block`,
        // which meant any pool panel narrower than 640px (the typical draft layout) had no visible
        // stats and the column header at the top of the panel had nothing aligned beneath it.
        // Now we always render it; the inner div allows horizontal scroll on narrow widths.
        // mt-2 + bg accent gives the strip its own visual band so 13 dashes don't blend into the
        // 1px border above.
        <div className="mt-2 rounded-md bg-white/[0.03] border border-white/[0.06] py-1 px-2 sm:pl-[52px]">
          <div className="-mx-1 overflow-x-auto overscroll-x-contain px-1 [scrollbar-color:rgba(56,189,248,0.35)_rgba(15,23,42,0.5)]">
            <NflDraftPoolStatsRow splits={nflDraftProjectionSplits} />
          </div>
        </div>
      ) : null}
    </li>
  )
}

export const DraftPlayerCard = React.memo(DraftPlayerCardInner)
