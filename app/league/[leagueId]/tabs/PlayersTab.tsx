'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ClipboardList, Search } from 'lucide-react'
import { usesDynastyBackground } from '@/lib/league-media/dynastyBackground'
import type { UserLeague } from '@/app/dashboard/types'
import { PlayerHeadshot } from '@/components/league/PlayerHeadshot'
import { TeamLogo } from '@/app/components/TeamLogo'
import type { SlimPlayer } from '@/lib/hooks/useSleeperPlayers'
import { useSleeperPlayers } from '@/lib/hooks/useSleeperPlayers'
import { ProjectionDisplay } from '@/components/weather/ProjectionDisplay'
import { ProjectionValue } from '@/components/league/ProjectionValue'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import { isNflRedraftCoreDashboardFromUserLeague } from '@/lib/league/is-nfl-redraft-core-dashboard'
import { getNcaafBetaStatus, getNcaafBetaBannerInfo, isNcaafPlayerPoolPending } from '@/lib/league/ncaaf-beta-guard'
import { NcaafBetaDataBanner } from '@/components/NcaafBetaDataBanner'
import {
  fmtStat,
  parseRollingInsightsStatsJson,
  type RollingInsightsTableStats,
} from '@/lib/players/rolling-insights-stats-display'
import { StartVsComparisonLauncher } from '@/components/app/player-comparison/StartVsComparisonLauncher'
import WaiverWirePage from '@/components/waiver-wire/WaiverWirePage'
import type { UnifiedPlayerWireDto } from '@/lib/player-data/serializeUnifiedPlayerForApi'
import type { LeaguePlayerMetric, LeaguePlayerMetrics } from '@/lib/af-projections/leaguePlayerMetrics'
import { mergeNbaCampusPlayers } from '@/lib/league/collegePro/mergeNbaCampusPlayers'
import { displayPlayerFromUnifiedRow, type DisplayPlayerRecord } from '@/lib/player-data/adapters/redraftDisplayPlayers'
// Roster codes ("ACT"/"INACT") are not injuries — this used to dot every healthy RI-mapped player.
import { injuryNeedsAttention } from '@/lib/injuries/injuryStatusDisplay'
import { REDRAFT_POSITION_FILTERS, isFootballTheme } from '@/lib/league-media/redraftScreens'
import { PosPill } from '@/components/league/native/screens/NativeScreenParts'
import { ProjectionFactorLine } from '@/components/projections/ProjectionFactorLine'
import { RedraftScreen, useRedraftScreen } from '@/components/league/native/screens/RedraftScreenParts'

type RiBatchEntry = {
  season: string | null
  fantasyPointsPerGame: number | null
  fantasyPointsSeason: number | null
  gamesPlayed: number | null
  injuryStatus: string | null
  stats: RollingInsightsTableStats | null
  source: 'rolling_insights'
}

type PlayersTabProps = {
  league: UserLeague
  onPlayerClick: (playerId: string) => void
  sport?: string
}

type PosFilter = string
type PlayerSubtab = 'available' | 'waivers' | 'freeAgents' | 'claims'
type PlayerPoolRow = DisplayPlayerRecord & {
  normalizedStats?: Record<string, unknown>
  afProjectionPlayerId?: string | null
  alternateIds?: string[]
}

const NFL_FILTERS: PosFilter[] = ['ALL', 'QB', 'RB', 'WR', 'TE', 'DL', 'LB', 'DB', 'K', 'DEF', 'MORE']

const NBA_FILTERS: PosFilter[] = ['ALL', 'PG', 'SG', 'SF', 'PF', 'C', 'MORE']

const GENERIC_FILTERS: PosFilter[] = ['ALL', 'QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'MORE']

function watchlistStorageKey(leagueId: string): string {
  return `af-league-players-watchlist-${leagueId}`
}

function readWatchlist(leagueId: string): Set<string> {
  if (typeof window === 'undefined') return new Set()
  try {
    const raw = window.localStorage.getItem(watchlistStorageKey(leagueId))
    const arr = raw ? (JSON.parse(raw) as unknown) : []
    if (!Array.isArray(arr)) return new Set()
    return new Set(arr.map((x) => String(x)))
  } catch {
    return new Set()
  }
}

function badgePosition(p: SlimPlayer): string {
  if (p.position === 'DST') return 'DEF'
  return p.position
}

function matchesPosition(sportU: string, p: SlimPlayer, pos: PosFilter): boolean {
  if (pos === 'ALL') return true
  const up = (p.position || '').toUpperCase()
  if (pos === 'DEF') return up === 'DEF' || up === 'DST'
  if (pos === 'DL') return ['DL', 'DE', 'DT', 'NT'].includes(up)
  if (pos === 'DB') return ['DB', 'CB', 'S', 'SS', 'FS', 'NB'].includes(up)
  if (pos === 'LB') return up === 'LB'
  if (pos === 'MORE') {
    const known = new Set(
      sportU === 'NBA'
        ? ['PG', 'SG', 'SF', 'PF', 'C', 'G', 'F']
        : sportU === 'NFL' || sportU === 'NCAAF'
          ? ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DST', 'DL', 'DE', 'DT', 'LB', 'DB', 'CB', 'S', 'OL', 'T', 'G', 'C']
          : ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DST'],
    )
    return !known.has(up)
  }
  return up === pos
}

type FaRow = { id: string; name: string; position: string | null; team: string | null; afProjectionPlayerId?: string | null }

const PLAYER_SUBTABS: Array<{ id: PlayerSubtab; label: string }> = [
  { id: 'available', label: 'Available Players' },
  { id: 'waivers', label: 'Waivers' },
  { id: 'freeAgents', label: 'Free Agents' },
  { id: 'claims', label: 'My Claims' },
]

export function PlayersTab({ league, onPlayerClick, sport }: PlayersTabProps) {
  const resolvedSport = normalizeToSupportedSport(sport ?? league.sport) ?? 'NFL'
  const sportU = resolvedSport.toUpperCase()
  const normalizedPlayerSurfaceEnabled =
    sportU === 'NFL' && isNflRedraftCoreDashboardFromUserLeague(league)
  const { players, loading: sleeperLoading } = useSleeperPlayers(resolvedSport)
  /*
   * Redraft (lib/league-media/redraftIdentity.ts). Sleeper's player map exists for NFL and NBA only, and the
   * hook answers every other sport with the NFL map — so an NHL, MLB, soccer or college league listed NFL
   * players here. A redraft league in those sports lists ITS OWN pool instead (the league's waiver-wire
   * players route, the same DB-backed read the Free Agents view uses); the football stat columns are shown
   * for football only; the position filters are the sport's.
   */
  const rd = useRedraftScreen(league)
  const leaguePool = Boolean(rd && rd.sport !== 'nfl' && rd.sport !== 'nba')
  const campusPoolEnabled = sportU === 'NBA' && league.platform === 'fantrax' && league.leagueType?.trim().toLowerCase() === 'c2c'
  const footballStats = !campusPoolEnabled && (!rd || isFootballTheme(rd.sport))
  const seasonYear = new Date().getFullYear()
  const [selectedWeek, setWeekNum] = useState<number | null>(null)
  const [selectedSeason, setSeasonSel] = useState(seasonYear)
  const [campusBoard, setCampusBoard] = useState<LeaguePlayerMetrics | null>(null)
  const [campusLoading, setCampusLoading] = useState(campusPoolEnabled)
  const activeCampusBoard = campusBoard?.leagueId === league.id && (selectedWeek == null || campusBoard.week === selectedWeek)
    ? campusBoard : null
  // The league's current week, not Week 1 (polish pass, 2026-12-02: the picker read "Week 1" in Week 9).
  const currentWeek = Number(league.currentWeek) > 0 ? Number(league.currentWeek) : 1
  const weekNum = selectedWeek ?? (campusPoolEnabled ? activeCampusBoard?.week ?? currentWeek : null) ?? currentWeek
  const [pos, setPos] = useState<PosFilter>('ALL')
  const [projection, setProjection] = useState(true)
  const seasonSel = campusPoolEnabled && projection
    ? activeCampusBoard?.season ?? (Number(league.season) || seasonYear) : selectedSeason
  const [activeSubtab, setActiveSubtab] = useState<PlayerSubtab>('available')
  const [watchlist, setWatchlist] = useState(false)
  const [rookies, setRookies] = useState(false)
  const [playerQuery, setPlayerQuery] = useState('')
  const [teamQuery, setTeamQuery] = useState('')
  // Phone only: the team search, view, season, week, watchlist / rookies and Start A vs B fold behind "Filters", so
  // the list starts near the top (polish pass, 2026-12-02: six rows of controls came first). From sm up all show.
  const [filtersOpen, setFiltersOpen] = useState(false)
  const phoneFold = filtersOpen ? '' : 'max-sm:hidden'
  const [faRows, setFaRows] = useState<FaRow[] | null>(null)
  const [faLoading, setFaLoading] = useState(false)
  const [wlIds, setWlIds] = useState<Set<string>>(() => readWatchlist(league.id))
  const [riBySleeper, setRiBySleeper] = useState<Record<string, RiBatchEntry>>({})
  const [redraftSeasonId, setRedraftSeasonId] = useState<string | null>(null)
  const [normalizedRows, setNormalizedRows] = useState<UnifiedPlayerWireDto[]>([])
  const [normalizedLoading, setNormalizedLoading] = useState(false)
  const [normalizedError, setNormalizedError] = useState<string | null>(null)
  const freeAgents = activeSubtab === 'freeAgents'
  const waiverSurfaceMode = activeSubtab === 'waivers' || activeSubtab === 'claims'

  useEffect(() => {
    if (!campusPoolEnabled || waiverSurfaceMode) return
    const controller = new AbortController()
    setCampusLoading(true)
    setCampusBoard(null)
    const params = new URLSearchParams({ leagueId: league.id, sport: 'NBA', view: 'weekly-player-pool' })
    if (selectedWeek != null) params.set('week', String(selectedWeek))
    void fetch('/api/projections/af?' + params, { cache: 'no-store', signal: controller.signal })
      .then(async (res) => res.ok ? (await res.json()) as LeaguePlayerMetrics : null)
      .then((data) => { if (!controller.signal.aborted) setCampusBoard(data) })
      .catch(() => {})
      .finally(() => { if (!controller.signal.aborted) setCampusLoading(false) })
    return () => controller.abort()
  }, [campusPoolEnabled, waiverSurfaceMode, league.id, selectedWeek])

  const positionRow = useMemo(() => {
    if (rd) return ['ALL', ...REDRAFT_POSITION_FILTERS[rd.sport]]
    if (sportU === 'NBA') return NBA_FILTERS
    if (sportU === 'NFL' || sportU === 'NCAAF') return NFL_FILTERS
    return GENERIC_FILTERS
  }, [sportU, rd])

  useEffect(() => {
    setWlIds(readWatchlist(league.id))
  }, [league.id])

  useEffect(() => {
    if (!normalizedPlayerSurfaceEnabled) {
      setRedraftSeasonId(null)
      setNormalizedRows([])
      setNormalizedLoading(false)
      setNormalizedError(null)
      return
    }
    let cancelled = false
    setNormalizedError(null)
    fetch(`/api/redraft/season?leagueId=${encodeURIComponent(league.id)}`, {
      credentials: 'include',
      cache: 'no-store',
    })
      .then(async (r) => {
        if (!r.ok) throw new Error('Could not load redraft season.')
        return (await r.json()) as { season?: { id?: string | null } }
      })
      .then((data) => {
        if (cancelled) return
        const nextSeasonId = data.season?.id?.trim() ?? null
        setRedraftSeasonId(nextSeasonId)
        if (!nextSeasonId) {
          setNormalizedRows([])
          setNormalizedError('Redraft season is still syncing for this league.')
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRedraftSeasonId(null)
          setNormalizedRows([])
          setNormalizedError('Normalized player data is unavailable right now.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [normalizedPlayerSurfaceEnabled, league.id])

  const persistWatchlist = useCallback(
    (next: Set<string>) => {
      setWlIds(next)
      try {
        window.localStorage.setItem(watchlistStorageKey(league.id), JSON.stringify([...next]))
      } catch {
        /* ignore */
      }
    },
    [league.id],
  )

  const toggleWatchPlayer = useCallback(
    (player: PlayerPoolRow) => {
      const next = new Set(wlIds)
      const ids = [player.id, ...(player.alternateIds ?? [])]
      if (ids.some((id) => next.has(id))) ids.forEach((id) => next.delete(id))
      else next.add(player.id)
      persistWatchlist(next)
    },
    [wlIds, persistWatchlist],
  )

  useEffect(() => {
    if (!(freeAgents || (leaguePool && !waiverSurfaceMode)) || normalizedPlayerSurfaceEnabled) {
      setFaRows(null)
      return
    }
    let cancelled = false
    setFaLoading(true)
    const t = window.setTimeout(() => {
      const q = [playerQuery, teamQuery].filter(Boolean).join(' ').trim().toLowerCase()
      const posQ =
        pos === 'ALL' || pos === 'MORE'
          ? ''
          : pos === 'DEF'
            ? 'DEF'
            : pos
      const url = `/api/waiver-wire/leagues/${encodeURIComponent(league.id)}/players?limit=100${posQ ? `&position=${encodeURIComponent(posQ)}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`
      fetch(url, { credentials: 'include' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { players?: FaRow[] } | null) => {
          if (cancelled || !d?.players) return
          setFaRows(d.players)
        })
        .catch(() => {
          if (!cancelled) setFaRows([])
        })
        .finally(() => {
          if (!cancelled) setFaLoading(false)
        })
    }, 200)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [freeAgents, leaguePool, waiverSurfaceMode, normalizedPlayerSurfaceEnabled, league.id, pos, playerQuery, teamQuery])

  useEffect(() => {
    if (!normalizedPlayerSurfaceEnabled || waiverSurfaceMode || !redraftSeasonId) {
      if (!normalizedPlayerSurfaceEnabled) {
        setNormalizedRows([])
        setNormalizedLoading(false)
      }
      return
    }
    let cancelled = false
    setNormalizedLoading(true)
    setNormalizedError(null)
    const t = window.setTimeout(() => {
      const params = new URLSearchParams({
        seasonId: redraftSeasonId,
        limit: '400',
      })
      if (playerQuery.trim()) params.set('search', playerQuery.trim())
      if (pos !== 'ALL' && pos !== 'MORE') {
        params.set('position', pos === 'DEF' ? 'DEF' : pos)
      }
      fetch(`/api/redraft/players?${params.toString()}`, {
        credentials: 'include',
        cache: 'no-store',
      })
        .then(async (r) => {
          if (!r.ok) throw new Error('Could not load players.')
          return (await r.json()) as { players?: UnifiedPlayerWireDto[] }
        })
        .then((data) => {
          if (cancelled) return
          setNormalizedRows(Array.isArray(data.players) ? data.players : [])
        })
        .catch(() => {
          if (!cancelled) {
            setNormalizedRows([])
            setNormalizedError('Player data is still syncing. Refresh shortly to try again.')
          }
        })
        .finally(() => {
          if (!cancelled) setNormalizedLoading(false)
        })
    }, 200)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [normalizedPlayerSurfaceEnabled, waiverSurfaceMode, redraftSeasonId, playerQuery, pos])

  const normalizedPoolList = useMemo(
    (): PlayerPoolRow[] =>
      normalizedRows.map((row) => ({
        ...displayPlayerFromUnifiedRow(row),
        normalizedStats: row.normalizedStats,
      })),
    [normalizedRows],
  )

  const campusMetricsById = useMemo(() => {
    const byId = new Map<string, LeaguePlayerMetric>()
    for (const row of activeCampusBoard?.rows ?? []) {
      byId.set(row.playerId, row)
      if (row.rosterPlayerId) byId.set(row.rosterPlayerId, row)
      if (row.availabilityId) byId.set(row.availabilityId, row)
    }
    return byId
  }, [activeCampusBoard])

  const poolList = useMemo((): PlayerPoolRow[] => {
    if (normalizedPlayerSurfaceEnabled && !waiverSurfaceMode) {
      return normalizedPoolList
    }
    if ((freeAgents || leaguePool) && faRows) {
      return faRows.map((r) => ({
        id: r.id,
        name: r.name,
        position: r.position ?? '—',
        team: r.team?.trim() || 'FA',
        afProjectionPlayerId: r.afProjectionPlayerId,
      }))
    }
    // Redraft, not NFL/NBA: never fall back to the NFL map (see `leaguePool`).
    if (leaguePool) return []
    if (campusPoolEnabled && projection && !freeAgents) {
      return mergeNbaCampusPlayers(activeCampusBoard?.rows ?? [], Object.values(players))
    }
    return Object.values(players)
  }, [normalizedPlayerSurfaceEnabled, waiverSurfaceMode, normalizedPoolList, freeAgents, leaguePool, faRows, players, campusPoolEnabled, projection, activeCampusBoard])

  const weeklyProjectionFor = useCallback((player: PlayerPoolRow) => campusPoolEnabled
    ? campusMetricsById.get(player.afProjectionPlayerId ?? player.id)?.weekly ?? null
    : player.projectedPoints ?? player.fantasyPointsPerGame ?? riBySleeper[player.id]?.fantasyPointsPerGame ?? null,
  [campusPoolEnabled, campusMetricsById, riBySleeper])

  const filtered = useMemo(() => {
    let rows = poolList.filter((p) => p.position)
    rows = rows.filter((p) => matchesPosition(sportU, p, pos))
    const pq = playerQuery.trim().toLowerCase()
    const tq = teamQuery.trim().toLowerCase()
    if (pq) {
      rows = rows.filter(
        (p) =>
          p.name.toLowerCase().includes(pq) ||
          p.id.toLowerCase().includes(pq) ||
          p.name.split(/\s+/).some((part) => part.toLowerCase().startsWith(pq)),
      )
    }
    if (tq) {
      rows = rows.filter((p) => (p.team || '').toLowerCase().includes(tq))
    }
    if (rookies) {
      rows = rows.filter((p) => p.years_exp === 0)
    }
    if (watchlist) {
      rows = rows.filter((p) => wlIds.has(p.id) || p.alternateIds?.some((id) => wlIds.has(id)))
    }
    rows.sort((a, b) => {
      // Honest sort: only REAL metrics rank; players with no sourced value sort last
      // instead of being ranked by a fabricated baseline (Honesty Pack 1A).
      const pa = weeklyProjectionFor(a)
      const pb = weeklyProjectionFor(b)
      if (pa == null && pb == null) return 0
      if (pa == null) return 1
      if (pb == null) return -1
      return pb - pa
    })
    return rows.slice(0, 100)
  }, [poolList, pos, playerQuery, teamQuery, rookies, watchlist, wlIds, sportU, weeklyProjectionFor])

  const filteredIdsKey = useMemo(
    () => [...filtered.map((p) => p.id)].sort().join(','),
    [filtered],
  )

  useEffect(() => {
    if (normalizedPlayerSurfaceEnabled && !waiverSurfaceMode) {
      setRiBySleeper({})
      return
    }
    const sleeperIds = filteredIdsKey ? filteredIdsKey.split(',').filter(Boolean) : []
    if (sleeperIds.length === 0) {
      setRiBySleeper({})
      return
    }
    let cancelled = false
    const t = window.setTimeout(() => {
      void fetch('/api/players/rolling-insights/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          sport: sportU,
          sleeperIds,
          season: String(seasonSel),
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { bySleeperId?: Record<string, RiBatchEntry> } | null) => {
          if (cancelled || !d?.bySleeperId) return
          setRiBySleeper(d.bySleeperId)
        })
        .catch(() => {
          if (!cancelled) setRiBySleeper({})
        })
    }, 280)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [normalizedPlayerSurfaceEnabled, waiverSurfaceMode, filteredIdsKey, seasonSel, sportU])

  const busy =
    waiverSurfaceMode
      ? false
      : normalizedPlayerSurfaceEnabled
        ? normalizedLoading
        : leaguePool
          ? faLoading || faRows == null
          : (campusPoolEnabled ? campusLoading : sleeperLoading) || (freeAgents && faLoading)

  return (
    <RedraftScreen identity={rd}>
    <div className="rdp flex min-h-0 flex-1 flex-col" data-rd-screen={rd ? 'players' : undefined}>
      {(() => {
        const betaStatus = getNcaafBetaStatus(league)
        const bannerInfo = getNcaafBetaBannerInfo(betaStatus)
        if (bannerInfo) {
          return (
            <div className="px-5 pt-4">
              <NcaafBetaDataBanner info={bannerInfo} />
            </div>
          )
        }
        return null
      })()}
      {isNcaafPlayerPoolPending(league) ? (
        <div
          className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center"
          data-testid="player-pool-pending-state"
        >
          {usesDynastyBackground(league) ? (
            <ClipboardList className="h-7 w-7 text-[var(--dyn-faint,#9AA4B2)]" aria-hidden />
          ) : (
            <p className="text-[28px]">📋</p>
          )}
          <p className="text-[14px] font-semibold text-white/80">Draft player pool pending</p>
          <p className="max-w-xs text-[12px] leading-relaxed text-white/40">
            Player data import is not connected yet for this league format. Roster shells, scoring
            settings, and league structure are ready — player pool data will appear once the NCAAF
            import pipeline is complete.
          </p>
        </div>
      ) : null}
      {normalizedPlayerSurfaceEnabled && normalizedError ? (
        <div className="px-5 pt-4">
          <div
            className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-100"
            data-testid="players-tab-normalized-warning"
          >
            {normalizedError}
          </div>
        </div>
      ) : null}
      {/* Sticky from md up only (2026-11-24): on a phone the bar is ~600px, taller than the screen, and a sticky
          block that tall would leave the list scrolling behind it. */}
      <div className="rdp-bar z-10 space-y-3 md:sticky md:top-0 border-b border-white/[0.07] bg-[#07071a] px-1 pb-3 pt-4 sm:px-5">
        {/* One sideways-scrolling row on a phone, wrapping from sm up (2026-11-24): two rows of chips said nothing more. */}
        <div className="flex flex-nowrap gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible [scrollbar-width:none]" data-testid="players-tab-waiver-subnav">
          {PLAYER_SUBTABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubtab(tab.id)}
              data-testid={`players-tab-subtab-${tab.id}`}
              aria-pressed={activeSubtab === tab.id}
              className={`rdp-sub shrink-0 whitespace-nowrap rounded-lg border px-3 py-1.5 text-[11px] font-semibold transition ${
                activeSubtab === tab.id
                  ? 'border-[#ff3d81]/60 bg-[#ff3d81]/20 text-[#ffd7e5]'
                  : 'border-white/10 bg-white/[0.03] text-white/55 hover:border-white/25 hover:text-white/80'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {!waiverSurfaceMode && (
          <>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[140px] flex-1 max-sm:min-w-0">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/30" />
            <input
              type="search"
              value={playerQuery}
              onChange={(e) => setPlayerQuery(e.target.value)}
              placeholder="Find player"
              className="rdp-input w-full rounded-xl border border-white/[0.08] bg-[#0c0c1e] py-2 pl-8 pr-3 text-xs text-white placeholder:text-white/35"
              data-testid="players-tab-search-name"
            />
          </div>
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            aria-expanded={filtersOpen}
            className="rdp-toggle shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold sm:hidden"
            data-testid="players-tab-filters-toggle"
          >
            {filtersOpen ? 'Hide filters' : 'Filters'}
          </button>
          <div className={`relative min-w-[120px] flex-1 max-sm:basis-full ${phoneFold}`}>
            <input
              type="search"
              value={teamQuery}
              onChange={(e) => setTeamQuery(e.target.value)}
              placeholder="Team (abbr)"
              className="rdp-input w-full rounded-xl border border-white/[0.08] bg-[#0c0c1e] py-2 px-3 text-xs text-white placeholder:text-white/35"
              data-testid="players-tab-search-team"
            />
          </div>
        </div>

        <div className="flex flex-nowrap gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible [scrollbar-width:none]" data-testid="players-tab-positions">
          {positionRow.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPos(p)}
              aria-pressed={pos === p}
              className={`rdp-posbtn shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                pos === p
                  ? 'border-[#ff3d81] bg-[#ff3d81]/20 text-[#ff3d81]'
                  : 'border-white/10 bg-white/5 text-white/50 hover:border-white/20'
              }`}
              data-testid={`players-tab-pos-${p}`}
            >
              {p}
            </button>
          ))}
        </div>

        <div className={`flex flex-wrap items-center gap-2 ${phoneFold}`} data-testid="players-tab-more-filters">
          <div className="rdp-seg inline-flex rounded-lg border border-white/[0.08] bg-white/[0.04] p-0.5">
            <button
              type="button"
              aria-pressed={projection}
              onClick={() => setProjection(true)}
              className={`rounded-md px-3 py-1 text-[11px] font-semibold ${
                projection ? 'bg-white/15 text-white' : 'text-white/45'
              }`}
            >
              Projection
            </button>
            <button
              type="button"
              aria-pressed={!projection}
              onClick={() => setProjection(false)}
              className={`rounded-md px-3 py-1 text-[11px] font-semibold ${
                !projection ? 'bg-white/15 text-white' : 'text-white/45'
              }`}
            >
              Stats
            </button>
          </div>
          <label className="text-[11px] text-white/45">
            <span className="sr-only">Season</span>
            <select
              value={seasonSel}
              onChange={(e) => setSeasonSel(Number(e.target.value))}
              disabled={campusPoolEnabled && projection}
              className="rdp-select rounded-lg border border-white/[0.08] bg-[#0c0c1e] px-2 py-1 text-[11px] text-white"
            >
              {(campusPoolEnabled && projection ? [seasonSel] : [seasonYear - 1, seasonYear, seasonYear + 1]).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label className="text-[11px] text-white/45">
            <span className="sr-only">Week</span>
            <select
              value={weekNum}
              onChange={(e) => setWeekNum(Number(e.target.value))}
              className="rdp-select rounded-lg border border-white/[0.08] bg-[#0c0c1e] px-2 py-1 text-[11px] text-white"
            >
              {Array.from({ length: sportU === 'NFL' || sportU === 'NCAAF' ? 18 : 24 }, (_, i) => i + 1).map(
                (w) => (
                  <option key={w} value={w}>
                    Week {w}
                  </option>
                ),
              )}
            </select>
          </label>

          {(
            [
              ['watchlist', watchlist, () => setWatchlist((v) => !v), 'Watchlist'],
              ['rookies', rookies, () => setRookies((v) => !v), 'Rookies'],
            ] as const
          ).map(([key, on, toggle, label]) => (
            <button
              key={key}
              type="button"
              onClick={toggle}
              aria-pressed={on}
              className={`rdp-toggle inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                on
                  ? 'border-[#ff3d81]/50 bg-[#ff3d81]/15 text-[#ffb8d1]'
                  : 'border-white/10 bg-transparent text-white/45 hover:border-white/20'
              }`}
              data-testid={`players-tab-toggle-${key}`}
            >
              <span
                className={`flex h-3.5 w-3.5 items-center justify-center rounded border text-[11px] ${
                  on ? 'border-[#ff3d81] bg-[#ff3d81] text-black' : 'border-white/25'
                }`}
              >
                {on ? '✓' : ''}
              </span>
              {label}
            </button>
          ))}

          {/* The "Advanced filters" icon went 2026-11-24: it had no handler, so it was a button that did nothing. */}
        </div>
        {/* What the list is, said once (2026-11-24, the simplify pass). The second sentence named the data
            pipeline ("the normalized redraft player foundation"), which tells a manager nothing. */}
        <p className={`rdp-note text-[11px] text-white/35 ${phoneFold}`}>
          Showing top <span className="text-white/55">100</span> by projected points for this filter.
          {freeAgents ? ' Free agents are not on any roster in this league.' : null}
        </p>

        {/* Start A vs B, folded until asked for (2026-11-24) — as the Scores tab already does: open, its two empty
            name fields and hint were ~300px between the filters and the list. */}
        <details className={`rdp-compare ${phoneFold} rounded-xl border border-white/[0.08] bg-[#0a1228]/40 p-3`} data-testid="players-tab-compare">
          <summary className="cursor-pointer text-[11px] font-bold uppercase tracking-wide text-white/45">Start A vs B</summary>
          <div className="mt-2">
            <StartVsComparisonLauncher
              leagueId={league.id}
              sport={resolvedSport}
              weekOrPeriod={`Week ${weekNum}`}
              showNameInputs
            />
          </div>
        </details>
          </>
        )}
      </div>

      {waiverSurfaceMode ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-6 pt-4 sm:px-5">
          <WaiverWirePage
            leagueId={league.id}
            initialTab={activeSubtab === 'claims' ? 'pending' : 'available'}
            lockedTab={activeSubtab === 'claims'}
            chrome="embedded"
          />
        </div>
      ) : (
      <div className="min-h-0 flex-1 overflow-x-auto overflow-y-auto px-1 pb-6 sm:px-5">
        {/* On a phone the list is name + points; the 960px stat table starts at sm (polish pass, 2026-12-02: it
            pushed the points off the right edge, so the PTS column read blank). */}
        <div className={footballStats ? 'min-w-0 sm:min-w-[960px]' : 'min-w-0'}>
          <div className="rdp-thead sticky top-0 z-[1] border-b border-white/[0.07] bg-[#07071a]">
            <div className="flex py-1 text-[11px] font-semibold uppercase tracking-wide text-white/35">
              <div className="w-8 shrink-0" />
              <div className={footballStats ? 'min-w-0 flex-1 sm:w-[200px] sm:flex-none sm:shrink-0' : 'min-w-0 flex-1'}>Player</div>
              <div className="rdp-pts w-16 shrink-0 text-right text-[#ff9ec0]/90">{campusPoolEnabled && projection ? 'WK PROJ' : 'PTS'}</div>
              {footballStats ? (
                <>
                  <div className="hidden w-[120px] shrink-0 text-center sm:block">Rushing</div>
                  <div className="hidden w-[160px] shrink-0 text-center sm:block">Receiving</div>
                  <div className="hidden min-w-0 flex-1 text-center sm:block">Passing</div>
                </>
              ) : null}
            </div>
            {footballStats ? (
            <div className="hidden border-t border-white/[0.04] py-1.5 text-[11px] font-semibold uppercase tracking-wide text-white/25 sm:flex">
              <div className="w-8 shrink-0" />
              <div className="w-[200px] shrink-0" />
              <div className="w-16 shrink-0 text-right">Fantasy</div>
              <div className="flex w-[120px] shrink-0 justify-end gap-2 pr-1">
                <span className="w-6 text-right">Att</span>
                <span className="w-7 text-right">Yd</span>
                <span className="w-6 text-right">TD</span>
              </div>
              <div className="flex w-[160px] shrink-0 justify-end gap-1.5 pr-1">
                <span className="w-6 text-right">Rec</span>
                <span className="w-6 text-right">Tar</span>
                <span className="w-7 text-right">Yd</span>
                <span className="w-6 text-right">TD</span>
              </div>
              <div className="flex min-w-0 flex-1 justify-end gap-1.5 pr-1">
                <span className="w-6 text-right">Cmp</span>
                <span className="w-6 text-right">Att</span>
                <span className="w-7 text-right">Yd</span>
                <span className="w-6 text-right">TD</span>
              </div>
            </div>
            ) : null}
          </div>
          <div className="rdp-rows divide-y divide-white/[0.05]">
            {busy ? (
              Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="flex animate-pulse items-center gap-2 py-2">
                  <span className="h-7 w-7 shrink-0 rounded-full bg-white/10" />
                  <span className="h-7 w-7 shrink-0 rounded-full bg-white/10" />
                  <div className="min-w-0 flex-1 space-y-1.5 sm:w-[200px] sm:flex-none sm:shrink-0">
                    <div className="h-3 w-28 rounded bg-white/10" />
                    <div className="h-2.5 w-20 rounded bg-white/[0.06]" />
                  </div>
                  <div className="w-16 shrink-0 text-right">
                    <div className="ml-auto h-3 w-6 rounded bg-white/[0.06]" />
                  </div>
                  <div className="hidden w-[120px] shrink-0 text-right sm:block">
                    <div className="ml-auto h-2.5 w-16 rounded bg-white/[0.05]" />
                  </div>
                  <div className="hidden w-[160px] shrink-0 text-right sm:block">
                    <div className="ml-auto h-2.5 w-20 rounded bg-white/[0.05]" />
                  </div>
                  <div className="hidden min-w-0 flex-1 text-right sm:block">
                    <div className="ml-auto h-2.5 w-24 rounded bg-white/[0.05]" />
                  </div>
                </div>
              ))
            ) : (
              filtered.map((p) => {
                const ri = riBySleeper[p.id]
                const normalizedStats = parseRollingInsightsStatsJson(p.normalizedStats ?? null)
                // Honest projection: real tiers only — no fabricated baseline (Honesty Pack 1A).
                const projPts = weeklyProjectionFor(p)
                // The measured factors that moved this projection (injury designation, rest, form …), verbatim from the
                // learner. Present only for AF Intelligence viewers — the server strips `afFactors` for everyone else.
                const factorReasons = projection && campusPoolEnabled ? campusMetricsById.get(p.afProjectionPlayerId ?? p.id)?.afFactors?.reasons ?? [] : []
                const seasonFp =
                  ri?.fantasyPointsSeason ??
                  (ri?.fantasyPointsPerGame != null && ri?.gamesPlayed != null
                    ? ri.fantasyPointsPerGame * ri.gamesPlayed
                    : null)
                const inj = p.injuryStatus ?? ri?.injuryStatus
                const watched = wlIds.has(p.id) || p.alternateIds?.some((id) => wlIds.has(id)) || false
                return (
                  <div
                    key={p.id}
                    className="rdp-row flex w-full items-center gap-1 py-2 text-left transition hover:bg-white/[0.03]"
                  >
                    <button
                      type="button"
                      onClick={() => toggleWatchPlayer(p)}
                      aria-pressed={watched}
                      className={`rdp-watch flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] transition ${
                        watched
                          ? 'border-[#ff3d81]/50 bg-[#ff3d81]/20 text-[#ffb8d1]'
                          : 'border-white/20 text-white/60 hover:border-[#ff3d81]/40'
                      }`}
                      aria-label={watched ? 'Remove from watchlist' : 'Add to watchlist'}
                      title="Watchlist"
                    >
                      {watched ? '★' : '+'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onPlayerClick(p.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      data-testid={`players-tab-row-${p.id}`}
                    >
                      <PlayerHeadshot
                        playerId={p.id}
                        sport={resolvedSport}
                        useResolver={sportU === 'NFL'}
                        playerName={p.name}
                        headshotUrl={p.headshotUrl ?? p.imageUrl ?? null}
                        position={p.position}
                        espnId={players[p.id]?.espn_id}
                        nbaId={players[p.id]?.nba_id}
                        team={p.team}
                        size={28}
                        variant="round"
                      />
                      <div className="min-w-0 flex-1 sm:w-[200px] sm:flex-none sm:shrink-0">
                        <p className="rdp-name flex items-center gap-1.5 text-xs font-semibold text-white">
                          <span className="min-w-0 truncate">{p.name}</span>
                          {injuryNeedsAttention(inj) ? (
                            <span
                              className="inline-flex h-2 w-2 shrink-0 rounded-full bg-amber-500/90 ring-1 ring-amber-400/30"
                              title={inj ?? 'Injury'}
                              aria-label={`Injury status: ${inj ?? 'unknown'}`}
                            />
                          ) : null}
                        </p>
                        <div className="rdp-meta flex flex-wrap items-center gap-1 text-[11px] text-white/40">
                          {rd ? (
                            <PosPill label={badgePosition(p)} />
                          ) : (
                            <span className="rounded border border-white/15 bg-white/5 px-1 text-[11px] font-semibold text-white/60">
                              {badgePosition(p)}
                            </span>
                          )}
                          {p.team && p.team !== 'FA' ? (
                            <>
                              {/* The abbreviation follows, so a club with no crest draws nothing rather than a clipped "BU". */}
                              <TeamLogo
                                teamAbbr={p.team}
                                sport={resolvedSport}
                                logoUrl={p.teamLogoUrl ?? null}
                                size={16}
                                hideWhenMissing
                              />
                              <span className="text-white/45">{p.team}</span>
                            </>
                          ) : (
                            <span className="text-white/45">FA</span>
                          )}
                        </div>
                        <ProjectionFactorLine reasons={factorReasons} testId={`players-tab-factors-${p.id}`} />
                      </div>
                    </button>
                    <div className="rdp-pts-cell w-16 shrink-0 text-right text-[11px] text-white/60">
                      {projection && projPts == null ? (
                        <ProjectionValue
                          projection={{ state: 'unavailable', value: null, source: null, reason: 'provider_missing' }}
                          className="text-[11px] text-white/35"
                        />
                      ) : null}
                      {projection ? (
                        <ProjectionDisplay
                          projection={projPts}
                          precision={campusPoolEnabled ? 2 : undefined}
                          suffix=""
                          pointsClassName="text-[11px] text-white/60"
                          afCrestProps={{
                            playerId: p.id,
                            playerName: p.name,
                            sport: resolvedSport,
                            position: p.position || '—',
                            week: weekNum,
                            season: seasonSel,
                            size: 'xs',
                          }}
                        />
                      ) : seasonFp != null && Number.isFinite(seasonFp) ? (
                        <span className="tabular-nums text-white/70">{seasonFp.toFixed(1)}</span>
                      ) : (
                        <span className="text-white/35">—</span>
                      )}
                    </div>
                    {footballStats ? (
                      <div className="hidden sm:contents">
                        <RushStatRow stats={normalizedStats ?? ri?.stats ?? null} />
                        <RecStatRow stats={normalizedStats ?? ri?.stats ?? null} />
                        <PassStatRow stats={normalizedStats ?? ri?.stats ?? null} />
                      </div>
                    ) : null}
                  </div>
                )
              })
            )}
          </div>
          {!busy && filtered.length === 0 ? (
            <p className="rdp-empty py-8 text-center text-sm text-white/40">
              {campusPoolEnabled && projection && !freeAgents && !activeCampusBoard
                ? 'Weekly AF projections are unavailable right now.'
                : 'No players match filters.'}
            </p>
          ) : null}
        </div>
      </div>
      )}
    </div>
    </RedraftScreen>
  )
}

const dash = 'rdp-stat text-[11px] text-white/40 tabular-nums'

function RushStatRow({ stats }: { stats: RollingInsightsTableStats | null }) {
  const s = stats
  return (
    <div className={`flex w-[120px] shrink-0 justify-end gap-2 pr-1 ${dash}`}>
      <span className="w-6 text-right">{fmtStat(s?.rushAtt)}</span>
      <span className="w-7 text-right">{fmtStat(s?.rushYd)}</span>
      <span className="w-6 text-right">{fmtStat(s?.rushTd)}</span>
    </div>
  )
}

function RecStatRow({ stats }: { stats: RollingInsightsTableStats | null }) {
  const s = stats
  return (
    <div className={`flex w-[160px] shrink-0 justify-end gap-1.5 pr-1 ${dash}`}>
      <span className="w-6 text-right">{fmtStat(s?.rec)}</span>
      <span className="w-6 text-right">{fmtStat(s?.tar)}</span>
      <span className="w-7 text-right">{fmtStat(s?.recYd)}</span>
      <span className="w-6 text-right">{fmtStat(s?.recTd)}</span>
    </div>
  )
}

function PassStatRow({ stats }: { stats: RollingInsightsTableStats | null }) {
  const s = stats
  return (
    <div className={`flex min-w-0 flex-1 justify-end gap-1.5 pr-1 ${dash}`}>
      <span className="w-6 text-right">{fmtStat(s?.passCmp)}</span>
      <span className="w-6 text-right">{fmtStat(s?.passAtt)}</span>
      <span className="w-7 text-right">{fmtStat(s?.passYd)}</span>
      <span className="w-6 text-right">{fmtStat(s?.passTd)}</span>
    </div>
  )
}
