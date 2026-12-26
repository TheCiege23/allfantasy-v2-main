'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import type { UserLeague } from '@/app/dashboard/types'
import type { RailLeague, RailMatchupSummary } from '@/components/core-app/AfCoreShell'
import { LeagueMark } from '@/components/core-app/LeagueMark'
import { leagueFactText } from '@/components/core-app/LeagueRankParts'
import { useLeagueResults } from '@/components/core-app/LeagueProgress'
import { RailCrest, RailRowBody, mergeRailMatchup, railTapTarget } from '@/components/core-app/RailRowBody'
import { useMessages } from '@/components/i18n/useMessages'
import type { LeagueHub } from '@/lib/core-app/leagueHubGroups'
import type { LeagueDot } from '@/lib/core-app/leagueDot'
import type { LeagueListRank, LeagueListRanks } from '@/lib/core-app/leagueListRank'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import type { PlayoffBracketStatus } from '@/lib/core-app/playoffBracketStatus'
import type { PlayoffPosition } from '@/lib/core-app/playoffPosition'
import { railAttentionFor, type RailAttention } from '@/lib/core-app/railAttention'
import { railTileFlag } from '@/lib/core-app/railTileFlag'
import type { ExileRailStatus } from '@/lib/core-app/survivorExileStatus'
import { useRailOdds } from '@/components/core-app/useRailOdds'
import type { useRailDrag, useRailHold } from '@/components/core-app/RailLeagueMenu'
import type { RailRecord } from '@/lib/core-app/railRecordRank'
import { useLiveRailScores, type LiveRailScore } from '@/components/core-app/useLiveRailScores'
import { coreRefreshIntervalMs } from '@/lib/core-app/coreRefreshPolicy'
import { importedPlatformLabel, isNativePlatform } from '@/lib/dashboard/platform-label'
import { nativeLeaguePhase } from '@/lib/league/nativeLeagueNavigation'
import { leagueRailStatus, unreadBadgeText, type LeagueRailStatus } from '@/lib/league/leagueRailStatus'

/**
 * The /league/[leagueId] league rail, drawn with /core's rail row.
 *
 * ⚠ NOT A SECOND RAIL. The data is `getRailMatchups` (the DB-first loader /core's rail reads,
 * called server-side in app/league/[leagueId]/page.tsx), the live overlay is `useLiveRailScores`
 * polling `/api/core/rail-scores`, and the row body is `RailRowBody` — the component /core's
 * rail renders. This file only maps a `UserLeague` onto those and owns the link.
 *
 * Since 2026-12-24 it is /core's list in full: the same leagues in the same order, the same crest,
 * headings and playoff order (owner: "it looks visually different where it should be visually the same").
 */
export type LeagueRailData = {
  /**
   * `getRailMatchups(...).byLeague` — this week's head-to-head per league id. Absent while it is still on its
   * way: the page streams it in after the list paints, as /core does (railScores.tsx).
   */
  matchups?: Record<string, RailMatchupSummary>
  /** The week those are for, said once above the list. */
  weekLabel?: string | null
  /** Resolved crest per league id (logo, Sleeper avatar, or the league type's artwork). */
  imageUrls: Record<string, string | null>
  /** Your record and place per league — "6-3 · 2nd" (lib/core-app/railRecords.ts). */
  positions?: Record<string, PlayoffPosition | null>
  brackets?: Record<string, PlayoffBracketStatus>
  records?: Record<string, RailRecord>
  /** The account's favorites, pinned on top, and its saved order (leaguePreferences.ts). */
  favoriteIds?: string[]
  order?: string[]
  /** Leagues the account hid from its lists; the rail leaves them out (the open league always stays). */
  hiddenIds?: string[]
  /** What needs you, from the /core tab badges' cached facts (urgencyBadges.ts `readUrgencyLeagueIds`). */
  lineupLeagueIds?: string[]
  offerLeagueIds?: string[]
  /** The rest of what /leagues gives a dot: a draft under way, a starter in doubt (urgencyBadges.ts). */
  leagueMarks?: Record<string, { dot: LeagueDot; reason: string | null }> | null
  /** Where you stand in each league, for the playoff order of the list (leagueListOrder.ts). */
  ranks?: LeagueListRanks
  /** Leagues that wear the gold crown, whose sync is paused, and that belong to a connected group. */
  dynastyIds?: string[]
  pausedIds?: string[]
  hubs?: Record<string, LeagueHub>
  /** An Exile Island: the Survivor league it belongs to, and your place on it. */
  exile?: Record<string, { of: string; status: ExileRailStatus | null }>
}

export type LeagueRailRowView = {
  id: string
  name: string
  /** Lower-cased platform; native spellings all become `native`, which `.af-platform` colours. */
  platform: string
  platformLabel: string
  mark: string
  imageUrl: string | null
  /** The merged matchup — server snapshot with the live poll laid over it. */
  m: RailMatchupSummary | null | undefined
  live: LiveRailScore | null
  /** A live poll row landed within the last 90 seconds: scores are moving right now. */
  isLive: boolean
  delayed: boolean
  freshMinutes: number | null
  /** "Wk 6" from the matchup when there is one, else the league's own week, else its phase. */
  weekLabel: string
  /** Handoff §2: ring colour, the mono line under the crest, and the switcher group. */
  status: LeagueRailStatus
  /** Your win chance this week, from the Matchup board (useRailOdds.ts). */
  pWin?: number | null
  /** An imported league's Matchup screen, for a tap on the head-to-head. Null for a native league. */
  matchupHref?: string | null
  /** Your record and place. Null in a field-race league, or before any game. */
  record?: RailRecord | null
  /** What needs you here: an empty or ruled-out starter, an offer waiting. */
  attention?: RailAttention[]
  /** /leagues' dot for this league (leagueDot.ts), or null. */
  dot?: LeagueDot | null
  /** Where you stand, for the playoff order: the row's group and the line it draws. */
  rank?: LeagueListRank | null
  dynasty?: boolean
  syncPaused?: boolean
  exileStatus?: ExileRailStatus | null
  bracket?: PlayoffBracketStatus
  position?: PlayoffPosition | null
  /** This week's scores have not arrived yet. */
  loading?: boolean
}

const markOf = (name: string) =>
  (Array.from(name.trim() || '•')[0] ?? '•').toUpperCase()

/** Pure: one league's rail row, from the server snapshot, the live poll, and the client clock. */
export function leagueRailRowView(
  row: Pick<UserLeague, 'id' | 'name' | 'platform' | 'currentWeek' | 'lifecycleState' | 'status'>,
  rail: LeagueRailData | null | undefined,
  liveState: { scores: Record<string, LiveRailScore>; delayed: string[] },
  clock: number | null,
  pendingDraft = false,
): LeagueRailRowView {
  const native = isNativePlatform(row.platform)
  const platform = native ? 'native' : String(row.platform ?? '').trim().toLowerCase()
  const saved = rail?.matchups?.[row.id] ?? null
  // A paused sync has no live scores to lay over the last ones it saved.
  const syncPaused = Boolean(rail?.pausedIds?.includes(row.id))
  const live = syncPaused ? null : liveState.scores[row.id] ?? null
  const m = mergeRailMatchup(saved, live)
  const liveAge = live && clock != null ? clock - Date.parse(live.updatedAt) : null
  const delayed = liveState.delayed.includes(row.id) || (liveAge != null && liveAge > 90_000)
  const freshAt = m?.freshAt ? Date.parse(m.freshAt) : Number.NaN
  const freshMinutes = clock != null && Number.isFinite(freshAt)
    ? Math.max(0, Math.floor((clock - freshAt) / 60_000))
    : null
  const week = m?.week ?? row.currentWeek ?? null
  const phase = nativeLeaguePhase(row)
  const weekLabel = week != null && (phase === 'Regular season' || phase === 'Playoffs' || m) ? `Wk ${week}` : phase
  const fieldRace = Boolean(m?.guillotine || m?.standing?.elimination)
  const { attention, mark } = railAttentionFor({
    lineup: Boolean(rail?.lineupLeagueIds?.includes(row.id)),
    offer: Boolean(rail?.offerLeagueIds?.includes(row.id)),
    mark: rail?.leagueMarks?.[row.id],
    pendingDraft,
  })
  const exile = rail?.exile?.[row.id]
  return {
    id: row.id,
    name: row.name,
    platform,
    platformLabel: native ? 'AF' : importedPlatformLabel(row.platform) ?? platform.toUpperCase(),
    mark: markOf(row.name),
    imageUrl: rail?.imageUrls?.[row.id] ?? null,
    m,
    live,
    isLive: Boolean(live && !delayed && m?.scored),
    delayed,
    freshMinutes,
    weekLabel,
    status: leagueRailStatus({ m, phase, weekLabel }),
    matchupHref: !native && m && !m.unpaired && !m.guillotine ? `/core/matchup?league=${encodeURIComponent(row.id)}` : null,
    /* A field race's line is its place among the survivors; a W-L record says nothing there. */
    record: fieldRace ? null : rail?.records?.[row.id] ?? null,
    attention,
    dot: mark,
    rank: rail?.ranks?.byLeague[row.id] ?? null,
    dynasty: Boolean(rail?.dynastyIds?.includes(row.id)),
    syncPaused,
    exileStatus: exile?.status ?? null,
    bracket: rail?.brackets?.[row.id],
    position: rail?.records?.[row.id] && !exile && !syncPaused && !fieldRace ? rail?.positions?.[row.id] ?? null : null,
    loading: rail != null && rail.matchups === undefined && !syncPaused,
  }
}

/**
 * The live overlay for the rail, on /core's own cadence policy. `enabled` is the caller's "is the
 * expanded list on screen", the same gate /core uses (`railOpen`).
 */
export function useLeagueRail(leagues: UserLeague[], rail: LeagueRailData | null | undefined, enabled: boolean) {
  const pausedKey = (rail?.pausedIds ?? []).join('|')
  const pausedIds = useMemo(() => (pausedKey ? pausedKey.split('|') : []), [pausedKey])
  // A paused league is not polled, as on /core.
  const railLeagues = useMemo<RailLeague[]>(
    () => leagues.map(l => ({ id: l.id, name: l.name, platform: String(l.platform ?? '').toLowerCase(), mark: markOf(l.name), sport: l.sport, syncPaused: pausedIds.includes(l.id) })),
    [leagues, pausedIds],
  )
  const progress = useLeagueResults(pausedIds)
  const [clock, setClock] = useState<number | null>(null)
  useEffect(() => {
    setClock(Date.now())
    const tick = window.setInterval(() => setClock(Date.now()), 30_000)
    return () => window.clearInterval(tick)
  }, [])
  /*
   * /core decides "game day" from its own server reads; this page has none, so it asks the
   * snapshot: a live-cache row written in the last 15 minutes means scores are moving, and the
   * poll takes the 20s game-day cadence. Otherwise the idle cadence.
   */
  const gameDay = useMemo(() => {
    if (clock == null) return false
    return Object.values(rail?.matchups ?? {}).some(m =>
      m.source === 'live_cache' && m.scored && m.freshAt != null && clock - Date.parse(m.freshAt) < 15 * 60_000)
  }, [rail, clock])
  /* Native rows (a guillotine line, a native head-to-head) poll the same route, answered from the database. */
  const nativeIds = useMemo(
    () => Object.entries(rail?.matchups ?? {}).filter(([, m]) => m.native).map(([id]) => id),
    [rail],
  )
  const liveState = useLiveRailScores(railLeagues, enabled, coreRefreshIntervalMs(gameDay, 0), nativeIds)
  const odds = useRailOdds(enabled)
  return (row: UserLeague) => ({
    ...leagueRailRowView(row, rail, liveState, clock, pausedIds.includes(row.id) && progress.get(row.id)?.label === 'Pre-Draft'),
    pWin: odds[row.id] ?? null,
  })
}

export function LeagueRailRow({
  view,
  href,
  active,
  expanded,
  compact,
  isCommissioner,
  onClick,
  unread = 0,
  favorite,
  hold,
  drag,
  section,
  label,
  prefetch,
}: {
  view: LeagueRailRowView
  href: string
  active: boolean
  /** False draws the crest alone — the collapsed rail. */
  compact?: boolean
  expanded: boolean
  isCommissioner?: boolean
  onClick?: () => void
  /** Unread league-chat messages (`/api/chat/unread` → byLeague). */
  unread?: number
  /** Pinned on top of the list — draws the star after the name. */
  favorite?: boolean
  /** Press-and-hold / right-click for Pin and Move (RailLeagueMenu.tsx). Absent: no menu. */
  hold?: ReturnType<typeof useRailHold>
  /** Drag to reorder within `section` (RailLeagueMenu.tsx `useRailDrag`). Absent: not draggable. */
  drag?: ReturnType<typeof useRailDrag>
  section?: string
  /** The name to print: the league's own, told apart when two share it, or "Exile Island" under its Survivor league. */
  label?: string
  /** False on a long list: one request per league would warm nothing (railPrefetch.ts). */
  prefetch?: false
}) {
  const msg = useMessages(railRowMessages)
  const badge = unreadBadgeText(unread)
  const { status } = view
  const name = label ?? view.name
  const tileFlag = railTileFlag({ attention: view.attention, mark: view.dot })
  const fact = view.rank?.fact ?? null
  return (
    <Link
      href={href}
      prefetch={prefetch}
      className="nl-rail-tile"
      data-compact-league={compact && !active && !favorite && !view.isLive && !tileFlag && view.rank?.group !== 'hunt' || undefined}
      data-platform={view.platform}
      data-active={active ? 'true' : undefined}
      data-live={view.isLive ? 'true' : undefined}
      aria-current={active ? 'page' : undefined}
      data-ring={status.tone ?? undefined}
      aria-label={`${name} on ${view.platformLabel}, ${status.line}${fact ? `, ${leagueFactText(fact, msg)}` : ''}${view.attention?.length ? msg.attentionAria(view.attention) : ''}${badge ? `, ${badge} unread` : ''}${view.isLive ? ', live' : ''}`}
      title={`${name} · ${status.line} · ${status.mini}`}
      data-favorite={favorite ? 'true' : undefined}
      {...(hold ? hold.handlers(view.id) : {})}
      {...(drag && section ? drag.rowProps(view.id, section) : {})}
      onClick={(event) => {
        if (drag?.swallowClick(event)) return
        if (hold?.swallowClick(event)) return
        /*
         * A tap on the head-to-head opens the Matchup screen; anywhere else, the league. One link
         * either way (see `railTapTarget`). The Matchup screen is /core's, so this is a full
         * navigation out of the workspace.
         */
        const target = expanded ? railTapTarget(event) : null
        if (target) event.preventDefault()
        onClick?.()
        if (target) window.location.assign(target)
      }}
    >
      {drag?.reorderMode && section ? <span className="af-rail-drag-handle" aria-hidden>⠿</span> : null}
      {expanded ? (
        <>
          <RailCrest src={view.imageUrl} letter={view.mark} platform={view.platform} dynasty={view.dynasty}
            alertTone={tileFlag?.tone ?? null} flagged={Boolean(view.attention?.length)} unread={badge} />
          <RailRowBody
            leagueId={view.id}
            name={name}
            platform={view.platform}
            m={view.m}
            exileStatus={view.exileStatus ?? null}
            live={view.live}
            isCommissioner={isCommissioner}
            syncPaused={view.syncPaused}
            delayed={view.delayed}
            delayedShownAbove
            loading={view.loading}
            showScoreStatus
            isLive={view.isLive}
            pWin={view.pWin ?? null}
            attention={view.attention}
            matchupHref={view.matchupHref ?? null}
            record={view.record ?? null}
            playoffBracket={view.bracket}
            playoffPosition={view.position}
            fact={fact}
          />
        </>
      ) : (
        <span className="nl-rail-crest">
          <span className="af-rail-tile-art af-platform nl-rail-art" data-platform={view.platform} data-ring={status.tone ?? undefined}>
            <LeagueMark src={view.imageUrl} letter={view.mark} />
            {view.isLive ? <span className="nl-rail-live-dot" aria-hidden /> : null}
            {badge ? <span className="nl-rail-unread" aria-hidden>{badge}</span> : null}
            <span className="nl-rail-tag" data-platform={view.platform} aria-hidden>{view.platformLabel}</span>
          </span>
          <span className="nl-rail-mini" data-tone={status.tone ?? undefined} aria-hidden>{status.mini}</span>
        </span>
      )}
    </Link>
  )
}
