import 'server-only'

import { prisma } from '@/lib/prisma'
import { RANK_LEVELS, getLevelFromXp, type RankLevelRow } from '@/lib/rank/levels'
import {
  RANK_XP_PER_CHAMPIONSHIP,
  RANK_XP_PER_DISTINCT_SEASON,
  RANK_XP_PER_IMPORT_WIN,
  RANK_XP_PER_PLAYOFF_APPEARANCE,
  RANK_XP_LEAGUE_SIZE_MULTIPLIER,
} from '@/lib/rank/rank-xp-constants'
import { loadCareerLedger, type CareerLedgerRow } from '@/lib/rank/careerLedger'
import { careerXp, type CareerXp } from '@/lib/rank/careerXp'
import { getLeagueStandings } from '@/lib/core-app/leagueStandings'
import { searchPlayers, type PlayerMatch } from '@/lib/core-app/playerFinder'
import { playerRef } from '@/lib/core-app/playerRef'
import {
  BOARD_KEYS,
  DEFAULT_FILTERS,
  FORMAT_LABEL,
  TYPE_LABEL,
  cohortKey,
  easternDateKey,
  fantasyWeekStartKey,
  filterOptions,
  filterParams,
  isDefaultFilters,
  isResultRow,
  matchesFilters,
  movementSince,
  parseBoard,
  parseRankingFilters,
  parseSort,
  platformLabel,
  rankBoard,
  rankingLeagueKey,
  scoreRows,
  seasonTrend,
  seriesFor,
  shiftDateKey,
  sortBoardRows,
  type BoardKey,
  type CommunityEntry,
  type FilterOptions,
  type ManagerScore,
  type RankSnapshot,
  type RankingFilters,
  type ScoringCohorts,
  type SeasonTrendPoint,
  type SortDir,
  type SortKey,
  type TrendPoint,
} from '@/lib/core-app/rankingsEngine'
import { rankCardBoard, rankCardFilters, rankCardParts, type RankCardPart } from '@/lib/core-app/rankCardText'
import { rankShareCardMessages } from '@/lib/core-app/messages/rankShareCard'
import { rankingsDataMessages } from '@/lib/core-app/messages/rankingsData'
import { boardUnavailable, scoreParts } from '@/lib/core-app/rankingsScoreText'
import { messagesFor } from '@/lib/i18n/messages'
import { firstSnapshotDate, readRankSnapshots } from '@/lib/core-app/rankingsSnapshots'
import { communityEntries, handleOf, levelOf, loadCommunity } from '@/lib/core-app/rankingsCommunity'
import { getClassView, getDivisionsForUsers, type ClassView } from '@/lib/class-rating/classView'
import { DIVISION_BAND, divisionBand } from '@/lib/class-rating/divisionGate'
import { getManagerClass } from '@/lib/class-rating/reads'
import { headToHeadWith, type HeadToHead } from '@/lib/core-app/rankingsRivals'
import { getLeaguePower, type LeaguePowerView } from '@/lib/core-app/rankingsLeaguePower'

/**
 * Rankings — the data layer for `/core/rankings` (handoffs 14a ladder and boards,
 * 14b FAQ, 14c compare), rebuilt on the career ledger.
 *
 * ── THREE SCOPES, NEVER MIXED ────────────────────────────────────────────────
 *
 *   global     every ranked AllFantasy manager, on the normalised boards
 *   portfolio  you, across every league you have imported — your score, your
 *              XP, and each of your league-seasons
 *   league     one league's own standings, from that league's own results
 *
 * The screen used to put all three on one page — a portfolio count card above a
 * global leaderboard beside your personal XP — which let "#1" read as any of
 * them. Each now has its own tab, heading and freshness line.
 *
 * ⚠ THE LADDER IS DERIVED FROM `RANK_LEVELS`, NEVER RETYPED, and the tier is
 * always re-derived from XP: `rank_tier` held placeholders ("T21", "T8") on four
 * of the first five ranked profiles.
 *
 * ⚠ NOTHING HERE READS `career_seasons_played` / `career_leagues_played`. See
 * `lib/rank/careerLedger.ts` for how reading those two columns in the wrong
 * orientation flagged sound careers as contradictory on production.
 *
 * ⚠ `language` ONLY CHANGES THE WORDS. Every loader takes it last and defaults to English, so the callers
 * that only want the numbers never think about it. A `ManagerScore` always arrives in English (it is cached
 * for the whole community); the screens word it with `scoreParts`.
 */

type DataWords = typeof rankingsDataMessages.en

/* ────────────────────────────── the ladder ──────────────────────────────── */

export type LadderTier = {
  /** `tierGroup` from the level table, 1–7. */
  group: number
  /** "All-Pro". */
  tier: string
  /** Sub-rank names inside the tier, in level order. */
  subRanks: string[]
  minXp: number
  /** `null` on the last rung — Dynasty has no ceiling. */
  maxXp: number | null
  /** "Level 25 · the last rung" for Dynasty, "Lv 13–17" otherwise. */
  levelRange: string
  firstLevel: number
  lastLevel: number
  /** Hex from the level table, used for the tier-coloured left border. */
  color: string
  isCurrent: boolean
}

/**
 * The seven tiers, with each one's XP range closed against the next tier's
 * floor. The top tier is left open rather than given an invented ceiling.
 */
export function buildLadder(currentLevel: number | null): LadderTier[] {
  const groups = new Map<number, RankLevelRow[]>()
  for (const row of RANK_LEVELS) {
    const list = groups.get(row.tierGroup) ?? []
    list.push(row)
    groups.set(row.tierGroup, list)
  }

  const ordered = [...groups.entries()].sort((a, b) => a[0] - b[0])
  const currentGroup =
    currentLevel != null
      ? (RANK_LEVELS.find((r) => r.level === currentLevel)?.tierGroup ?? null)
      : null

  return ordered.map(([group, rows], i) => {
    const next = ordered[i + 1]?.[1][0] ?? null
    const first = rows[0]
    const last = rows[rows.length - 1]
    return {
      group,
      tier: first.tier,
      subRanks: rows.map((r) => r.name),
      minXp: first.minXp,
      maxXp: next ? next.minXp - 1 : null,
      levelRange:
        first.level === last.level
          ? `Level ${first.level} · the last rung`
          : `Lv ${first.level}–${last.level}`,
      firstLevel: first.level,
      lastLevel: last.level,
      color: first.color,
      isCurrent: currentGroup === group,
    }
  })
}

/* ─────────────────────────────── XP breakdown ───────────────────────────── */

export type XpRow = {
  key: 'wins' | 'championships' | 'playoffs' | 'seasons' | 'leagueSize'
  /** "187 wins × 10" — the rule, spelled out. */
  detail: string
  xp: number
  /** 0..1 share of the largest term, for the proportional bar. */
  share: number
  /** `false` for the league-size bonus, which has no single multiplicand. */
  hasBar: boolean
}

/**
 * How the stored XP total lines up with the published rules over today's ledger.
 *
 * ⚠ THE LEAGUE-SIZE BONUS IS COMPUTED, NOT BACK-SOLVED. The screen used to
 * attribute "stored minus the four other terms" to the bonus, because it could
 * not see the rows. It now can, so every term is computed and a difference from
 * the stored total means exactly one thing: the total was written before the
 * ledger or the rules last changed.
 */
export type XpReconciliation = {
  /** The published rules over the current ledger. */
  computed: number
  /** `xp_total` as stored, or null if the profile was never ranked. */
  stored: number | null
  /** When the stored total was written. */
  storedAt: string | null
  matches: boolean
}

export function buildXpRows(xp: CareerXp, language = 'en'): XpRow[] {
  const m = messagesFor(rankingsDataMessages, language)
  const rows: XpRow[] = [
    {
      key: 'wins',
      detail: m.xp_wins(xp.wins, RANK_XP_PER_IMPORT_WIN),
      xp: xp.wins * RANK_XP_PER_IMPORT_WIN,
      share: 0,
      hasBar: true,
    },
    {
      key: 'championships',
      detail: m.xp_championships(xp.championships, RANK_XP_PER_CHAMPIONSHIP),
      xp: xp.championships * RANK_XP_PER_CHAMPIONSHIP,
      share: 0,
      hasBar: true,
    },
    {
      key: 'playoffs',
      detail: m.xp_playoffs(xp.playoffAppearances, RANK_XP_PER_PLAYOFF_APPEARANCE),
      xp: xp.playoffAppearances * RANK_XP_PER_PLAYOFF_APPEARANCE,
      share: 0,
      hasBar: true,
    },
    {
      key: 'seasons',
      detail: m.xp_seasons(xp.distinctSeasons, RANK_XP_PER_DISTINCT_SEASON),
      xp: xp.distinctSeasons * RANK_XP_PER_DISTINCT_SEASON,
      share: 0,
      hasBar: true,
    },
    {
      key: 'leagueSize',
      detail: m.xp_leagueSize(RANK_XP_LEAGUE_SIZE_MULTIPLIER, xp.leagueSeasons),
      xp: xp.leagueSizeBonus,
      share: 0,
      // A sum over leagues rather than one count times one weight, so a bar
      // would imply a precision the row does not have.
      hasBar: false,
    },
  ]
  const max = Math.max(1, ...rows.filter((r) => r.hasBar).map((r) => r.xp))
  for (const r of rows) r.share = r.hasBar ? r.xp / max : 0
  return rows
}

/* ───────────────────────────── the page payload ─────────────────────────── */

export type RankingsScopeKey = 'global' | 'portfolio' | 'league' | 'class'

export type YourRank = {
  handle: string | null
  level: number
  levelName: string
  tier: string
  tierGroup: number
  totalLevels: number
  xp: number
  progressPct: number
  xpToNext: number | null
  nextLevelName: string | null
} | null

/** One board row, flattened for the client table. */
export type BoardTableRow = {
  userId: string
  rank: number
  handle: string
  avatarUrl: string | null
  level: number
  tierGroup: number
  isYou: boolean
  metric: string
  score: string
  winRate: string
  titles: string
  playoffs: string
  scoring: string
  sample: string
  confidence: ManagerScore['confidence']
  /** Places climbed in seven days; null when there is no snapshot to compare. */
  movement: number | null
  updated: string | null
  explainHref: string
  compareHref: string | null
}

export type PortfolioTableRow = {
  key: string
  season: number
  league: string
  platform: string
  type: string
  format: string
  size: string
  record: string
  ppg: string
  index: string
  finish: string
  /** How the season ended, whatever language `finish` is in. */
  finishKey: FinishKey
  score: number | null
  counted: boolean
  updated: string | null
}

export type Movement = {
  /** Places climbed; null when unknown. */
  sevenDay: number | null
  week: number | null
  season: number | null
}

export type RankingsPanel = 'power' | 'legacy'

export type RankingsData = {
  scope: RankingsScopeKey
  /**
   * A full former page embedded in the hub (2026-10-01): `power` (was /power-rankings) on the
   * league scope, `legacy` (was /af-rankings) on the portfolio scope. Null for the normal view.
   */
  panel: RankingsPanel | null
  signedIn: boolean
  filters: RankingFilters
  filtersLabel: string
  options: FilterOptions
  /** Query string that carries the active filters, board and sort — for links. */
  baseQuery: string
  you: YourRank
  xpRows: XpRow[]
  reconciliation: XpReconciliation | null
  ladder: LadderTier[]
  /** Managers ever ranked — stated, never implied. */
  population: number
  computedAt: string
  shareUrl: string | null
  global: GlobalView | null
  portfolio: PortfolioView | null
  league: LeagueView | null
  /** The Class rating (ADR F2.10a), on `?scope=class`. */
  classView: ClassView | null
}

export type GlobalView = {
  board: BoardKey
  label: string
  metricLabel: string
  unavailable: string | null
  tabs: Array<{ key: BoardKey; label: string; href: string }>
  rows: BoardTableRow[]
  sort: SortKey
  dir: SortDir
  belowSample: number
  unmeasured: number
  /** Movement is recorded for the unfiltered Overall board only. */
  movementTracked: boolean
  trackingSince: string | null
  you: { rank: number; of: number; display: string; movement: Movement } | null
  explain: { handle: string; rank: number; score: ManagerScore; isYou: boolean } | null
  freshness: { newestImport: string | null; stalestManager: string | null; ledgerRows: number }
  /**
   * "My division": the board narrowed to managers within ±DIVISION_BAND of your Class division —
   * the same band public league joins use (ADR F2.10a). Null without an established Class.
   * XP level is NOT the basis: it measures volume, and the owner ruled it out (2026-10-01).
   */
  divisionFilter: { active: boolean; division: number; band: [number, number]; spread: number; href: string } | null
  /** Up to three managers directly above you on this board, closest first. */
  rivals: RivalRow[]
}

export type RivalRow = {
  userId: string
  handle: string
  rank: number
  level: number
  display: string
  yourDisplay: string
  /** Head-to-head across every imported and native league; null when never measured. */
  headToHead: HeadToHead | null
  compareHref: string
}

export type PortfolioView = {
  score: ManagerScore
  globalRank: { rank: number; of: number } | null
  movement: Movement
  seasons: SeasonTrendPoint[]
  daily: TrendPoint[]
  weekly: TrendPoint[]
  trackingSince: string | null
  rows: PortfolioTableRow[]
  psort: 'season' | 'record' | 'index' | 'size'
  pdir: SortDir
  freshness: { newestImport: string | null; rankCalculatedAt: string | null; ledgerRows: number }
}

export type LeagueView = {
  leagues: Array<{ id: string; name: string; platform: string; season: number }>
  selected: {
    id: string
    name: string
    platform: string
    season: number
    lastSyncedAt: string | null
  } | null
  board: {
    available: boolean
    reason: string | null
    rows: Array<{ rosterId: string; rank: number; name: string; record: string; pointsFor: number; average: number | null; movement: number | null; isYou: boolean }>
    week: number | null
    seasonComplete: boolean
  } | null
  /** Power score and trend from the league's stored power ranking, when one has been run. */
  power: LeaguePowerView
}

type Params = Record<string, string | string[] | undefined>

function one(sp: Params, key: string): string | null {
  const v = sp[key]
  const s = Array.isArray(v) ? v[0] : v
  return typeof s === 'string' && s.trim() ? s.trim() : null
}

function qs(pairs: Array<[string, string | null | undefined]>): string {
  const p = new URLSearchParams()
  for (const [k, v] of pairs) if (v != null && v !== '') p.set(k, v)
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** `W-L`, or `W-L-T` when the team has a tie — the same shape the portfolio rows use. */
export function recordText(t: { wins: number; losses: number; ties?: number }): string {
  return `${t.wins}-${t.losses}${t.ties ? `-${t.ties}` : ''}`
}

export function parseScope(raw: string | null, hasLeague: boolean): RankingsScopeKey {
  if (raw === 'global' || raw === 'portfolio' || raw === 'league' || raw === 'class') return raw
  // PR #1753 shipped this tab as `?scope=skill`; any link minted from that branch still lands here.
  if (raw === 'skill') return 'class'
  return hasLeague ? 'league' : 'global'
}

const MOVE_WINDOW_DAYS = 8
const WEEKLY_POINTS = 8

function movementDates(today: string) {
  const sevenBack = [7, 8, 9].map((d) => shiftDateKey(today, -d))
  let weekStart = fantasyWeekStartKey(today)
  if (weekStart === today) weekStart = shiftDateKey(today, -7)
  const daily = Array.from({ length: MOVE_WINDOW_DAYS }, (_, i) => shiftDateKey(today, -(MOVE_WINDOW_DAYS - 1 - i)))
  const thisWeek = fantasyWeekStartKey(today)
  const weekly = Array.from({ length: WEEKLY_POINTS }, (_, i) => shiftDateKey(thisWeek, -7 * (WEEKLY_POINTS - 1 - i)))
  return { sevenBack, weekStart, daily, weekly }
}

function firstPresent(keys: string[], snaps: Map<string, RankSnapshot>): RankSnapshot | null {
  for (const k of keys) {
    const s = snaps.get(k)
    if (s) return s
  }
  return null
}

/**
 * One point per requested date, `null` where no snapshot was written that day —
 * a gap stays a gap rather than being joined across. Empty when no date in the
 * window has a snapshot at all, so the screen can say tracking has not begun.
 */
function pointsFor(userId: string, dateKeys: string[], snaps: Map<string, RankSnapshot>): TrendPoint[] {
  if (!dateKeys.some((d) => snaps.has(d))) return []
  const byDate = new Map(dateKeys.map((d) => [d, snaps.get(d)] as const))
  return dateKeys.map((d) => {
    const snap = byDate.get(d)
    if (!snap) return { label: d, rank: null, score: null }
    return seriesFor(userId, [snap])[0]
  })
}

function fmtPct(n: number | null): string {
  return n == null ? '—' : `${(Math.round(n * 1000) / 10).toFixed(1)}%`
}

type FinishKey =
  | 'draftOnly'
  | 'survived'
  | 'survivalUnknown'
  | 'noResults'
  | 'inProgress'
  | 'champion'
  | 'playoffs'
  | 'completed'
  | 'missed'

function finishKey(r: CareerLedgerRow): FinishKey {
  if (r.specialty === 'draft_only') return 'draftOnly'
  if (r.survival && !r.wonChampionship) return 'survived'
  if ((r.specialty === 'guillotine' || r.specialty === 'survivor') && !r.survival) return 'survivalUnknown'
  if (!isResultRow(r)) return 'noResults'
  if (!r.completed) return 'inProgress'
  if (r.wonChampionship) return 'champion'
  if (r.madePlayoffs) return 'playoffs'
  return r.playoffTeams == null ? 'completed' : 'missed'
}

function finishLabel(r: CareerLedgerRow, m: DataWords): string {
  const key = finishKey(r)
  if (key === 'survived') return r.survival ? m.finishSurvived(r.survival.periods, r.survival.totalPeriods) : m.finish_survivalUnknown
  return m[`finish_${key}`]
}

function formatLabel(r: CareerLedgerRow, m: DataWords): string {
  const parts: string[] = []
  if (r.scoring === 'ppr') parts.push('PPR')
  else if (r.scoring === 'half') parts.push(m.format_half)
  else if (r.scoring === 'standard') parts.push(m.format_standard)
  if (r.superflex) parts.push('SF')
  if (r.tePremium) parts.push('TEP')
  return parts.join(' · ') || '—'
}

function typeLabel(r: CareerLedgerRow, m: DataWords): string {
  const base = r.leagueType === 'unknown' ? '' : r.leagueType.charAt(0).toUpperCase() + r.leagueType.slice(1)
  const special =
    r.specialty === 'bestball' || r.specialty === 'guillotine' || r.specialty === 'survivor' || r.specialty === 'draft_only'
      ? m[`type_${r.specialty}`]
      : ''
  return [base, special].filter(Boolean).join(' · ') || '—'
}

function portfolioRow(r: CareerLedgerRow, cohorts: ScoringCohorts, m: DataWords): PortfolioTableRow {
  const cohort = cohorts.get(cohortKey(r))
  const ppg = r.pointsFor != null && r.gamesPlayed > 0 ? r.pointsFor / r.gamesPlayed : null
  return {
    key: r.key,
    season: r.season,
    league: r.leagueName?.trim() || m.unnamedLeague,
    platform: platformLabel(r.platform),
    type: typeLabel(r, m),
    format: formatLabel(r, m),
    size: r.leagueSizeKnown ? m.size(r.leagueSize, r.playoffTeams ?? null) : '—',
    record: r.gamesPlayed > 0 ? `${r.wins}-${r.losses}${r.ties ? `-${r.ties}` : ''}` : '—',
    ppg: ppg == null ? '—' : ppg.toFixed(1),
    index: ppg != null && cohort ? ((ppg / cohort.mean) * 100).toFixed(1) : '—',
    finish: finishLabel(r, m),
    finishKey: finishKey(r),
    score: scoreRows([r], cohorts).score,
    counted: isResultRow(r),
    updated: r.updatedAt,
  }
}

function sortPortfolio(rows: CareerLedgerRow[], cohorts: ScoringCohorts, psort: PortfolioView['psort'], pdir: SortDir) {
  const sign = pdir === 'asc' ? 1 : -1
  const idx = (r: CareerLedgerRow) => {
    const c = cohorts.get(cohortKey(r))
    return r.pointsFor != null && r.gamesPlayed > 0 && c ? r.pointsFor / r.gamesPlayed / c.mean : null
  }
  const win = (r: CareerLedgerRow) => (r.gamesPlayed > 0 ? (r.wins + r.ties / 2) / r.gamesPlayed : null)
  const val = (r: CareerLedgerRow): number | null =>
    psort === 'season' ? r.season : psort === 'record' ? win(r) : psort === 'index' ? idx(r) : r.leagueSizeKnown ? r.leagueSize : null
  return [...rows].sort((a, b) => {
    const va = val(a)
    const vb = val(b)
    if (va == null && vb == null) return (a.leagueName ?? '').localeCompare(b.leagueName ?? '')
    if (va == null) return 1
    if (vb == null) return -1
    return (va - vb) * sign || (a.leagueName ?? '').localeCompare(b.leagueName ?? '')
  })
}

function toBoardRow(
  row: ReturnType<typeof rankBoard>['rows'][number],
  youId: string | null,
  movement: number | null,
  linkBase: Array<[string, string]>,
  m: DataWords,
): BoardTableRow {
  const s = row.score
  return {
    userId: row.userId,
    rank: row.rank,
    handle: row.handle,
    avatarUrl: row.avatarUrl,
    level: row.level,
    tierGroup: row.tierGroup,
    isYou: youId != null && row.userId === youId,
    metric: row.display,
    score: s.score == null ? '—' : s.score.toFixed(1),
    winRate: fmtPct(s.totals.adjWinRate),
    titles: s.sample.completedSeasons > 0 ? `${s.totals.titles} / ${s.totals.expectedTitles.toFixed(1)}` : '—',
    playoffs: s.totals.playoffRatio == null ? '—' : `${s.totals.playoffRatio.toFixed(2)}×`,
    scoring: s.totals.scoringIndex == null ? '—' : s.totals.scoringIndex.toFixed(1),
    sample: m.sample(s.sample.resultSeasons, s.sample.games),
    confidence: s.confidence,
    movement,
    updated: s.newestUpdate,
    explainHref: `/core/rankings${qs([...linkBase, ['explain', row.userId]])}#rk-explain`,
    compareHref:
      youId != null && row.userId !== youId
        ? `/core/rankings${qs([['view', 'compare'], ['kind', 'managers'], ['user', row.handle], ...linkBase.filter(([k]) => k !== 'scope' && k !== 'board' && k !== 'sort' && k !== 'dir')])}`
        : null,
  }
}

export async function getRankingsData(
  userId: string | null,
  leagueId: string | null = null,
  sp: Params = {},
  now: Date = new Date(),
  language = 'en',
): Promise<RankingsData> {
  const m = messagesFor(rankingsDataMessages, language)
  const filters = parseRankingFilters(sp)
  const scope = parseScope(one(sp, 'scope'), leagueId != null)
  if (scope !== 'portfolio') filters.league = null
  const board = parseBoard(one(sp, 'board'))
  const { sort, dir } = parseSort(one(sp, 'sort'), one(sp, 'dir'))

  const [base, mineRows, visibleLeagues] = await Promise.all([
    loadCommunity(),
    userId ? loadCareerLedger([userId]).catch(() => [] as CareerLedgerRow[]) : Promise.resolve([] as CareerLedgerRow[]),
    userId && scope === 'league'
      ? prisma.league
          .findMany({
            where: { OR: [{ userId }, { teams: { some: { claimedByUserId: userId } } }] },
            select: { id: true, name: true, platform: true, season: true, lastSyncedAt: true },
            orderBy: [{ season: 'desc' }, { name: 'asc' }],
          })
          .catch(() => [])
      : Promise.resolve([] as Array<{ id: string; name: string | null; platform: string; season: number; lastSyncedAt: Date | null }>),
  ])

  const profile = userId ? base.profiles.find((p) => p.userId === userId) ?? null : null

  /*
   * Your own XP is computed from YOUR ledger read directly, not the community
   * memo — you should see an import you finished a moment ago, and you may not
   * be in the ranked population yet.
   */
  let you: YourRank = null
  let xpRows: XpRow[] = []
  let reconciliation: XpReconciliation | null = null
  if (userId && mineRows.length > 0) {
    const xp = careerXp(mineRows)
    xpRows = buildXpRows(xp, language)
    const stored = profile?.xpTotal ?? null
    reconciliation = {
      computed: xp.total,
      stored,
      storedAt: profile?.rankCalculatedAt ?? null,
      matches: stored == null || stored === xp.total,
    }
    const lvl = getLevelFromXp(xp.total)
    you = {
      handle: profile ? handleOf(profile) : null,
      level: lvl.level,
      levelName: lvl.name,
      tier: lvl.tier,
      tierGroup: lvl.tierGroup,
      totalLevels: RANK_LEVELS.length,
      xp: xp.total,
      progressPct: lvl.progressPct,
      xpToNext: lvl.nextLevel ? lvl.nextLevel.minXp - xp.total : null,
      nextLevelName: lvl.nextLevel?.name ?? null,
    }
  }

  const baseParams: Array<[string, string]> = [
    ...(scope !== 'global' ? ([['scope', scope]] as Array<[string, string]>) : []),
    ...(leagueId ? ([['league', leagueId]] as Array<[string, string]>) : []),
    ...filterParams(filters),
    // The division slice survives a board, sort or filter change, like the filters do.
    ...(scope === 'global' && one(sp, 'division') === 'mine' ? ([['division', 'mine']] as Array<[string, string]>) : []),
  ]
  const boardParams: Array<[string, string]> = [
    ...baseParams,
    ...(board !== 'overall' ? ([['board', board]] as Array<[string, string]>) : []),
  ]

  const today = easternDateKey(now)
  const dates = movementDates(today)
  const needSnapshots = scope === 'global' || scope === 'portfolio'
  const [snaps, trackingSince] = needSnapshots
    ? await Promise.all([
        readRankSnapshots([...dates.sevenBack, dates.weekStart, ...dates.daily, ...dates.weekly]),
        firstSnapshotDate(),
      ])
    : [new Map<string, RankSnapshot>(), null]
  const sevenSnap = firstPresent(dates.sevenBack, snaps)
  const weekSnap = snaps.get(dates.weekStart) ?? null

  // The unfiltered Overall board — what snapshots record, and the "where you sit" answer.
  const overallEntries = communityEntries(base, DEFAULT_FILTERS)
  const overall = rankBoard(overallEntries, 'overall', DEFAULT_FILTERS.minSample)
  const maxSeason = base.rows.reduce((m, r) => Math.max(m, r.season), 0)
  const lastSeasonBoard =
    maxSeason > 0 ? rankBoard(communityEntries(base, DEFAULT_FILTERS, maxSeason - 1), 'overall', DEFAULT_FILTERS.minSample) : null
  const overallYou = userId ? overall.rows.find((r) => r.userId === userId) ?? null : null
  const lastSeasonYou = userId && lastSeasonBoard ? lastSeasonBoard.rows.find((r) => r.userId === userId) ?? null : null
  const yourMovement: Movement = {
    sevenDay: userId ? movementSince(userId, overallYou?.rank ?? null, sevenSnap) : null,
    week: userId ? movementSince(userId, overallYou?.rank ?? null, weekSnap) : null,
    season: overallYou && lastSeasonYou ? lastSeasonYou.rank - overallYou.rank : null,
  }

  let global: GlobalView | null = null
  if (scope === 'global') {
    const yourClass = userId ? await getManagerClass(userId) : null
    const yourDivision = yourClass?.status === 'established' ? yourClass.division : null
    const yourBand = yourDivision != null ? divisionBand(yourDivision) : null
    const classMine = yourBand != null && one(sp, 'division') === 'mine'
    const allEntries = isDefaultFilters(filters) ? overallEntries : communityEntries(base, filters)
    const divisions = classMine ? await getDivisionsForUsers(allEntries.map((e) => e.userId)) : null
    const entries =
      classMine && yourBand && divisions
        ? allEntries.filter((e) => {
            const d = divisions.get(e.userId)
            return d != null && d >= yourBand[0] && d <= yourBand[1]
          })
        : allEntries
    const ranked = rankBoard(entries, board, filters.minSample)
    // Snapshots record the whole board, so movement means nothing on a class slice of it.
    const tracked = board === 'overall' && isDefaultFilters(filters) && !classMine
    const rows = sortBoardRows(
      ranked.rows.map((r) => ({ ...r, movement: tracked ? movementSince(r.userId, r.rank, sevenSnap) : null })),
      sort,
      dir,
    )
    const sortParams: Array<[string, string]> = [
      ...boardParams,
      ...(sort !== 'rank' ? ([['sort', sort]] as Array<[string, string]>) : []),
      ...(dir !== parseSort(sort, null).dir ? ([['dir', dir]] as Array<[string, string]>) : []),
    ]
    const tableRows = rows.map((r) => toBoardRow(r, userId, r.movement, sortParams, m))
    const yourRow = userId ? ranked.rows.find((r) => r.userId === userId) ?? null : null
    const explainId = one(sp, 'explain')
    const explainRow = explainId ? ranked.rows.find((r) => r.userId === explainId) ?? null : null
    const filteredRows = base.rows.filter((r) => matchesFilters(r, filters))
    const newestPerManager = base.profiles
      .map((p) => entries.find((e) => e.userId === p.userId)?.score.newestUpdate ?? null)
      .filter((s): s is string => !!s)
      .sort()

    // The three managers directly above you — the next people to pass.
    const above = yourRow
      ? ranked.rows.filter((r) => r.rank < yourRow.rank && r.userId !== userId).slice(-3).reverse()
      : []
    const h2h = userId && above.length ? await headToHeadWith(userId, above.map((r) => r.userId)).catch(() => null) : null
    const rivals: RivalRow[] = yourRow
      ? above.map((r) => {
          const h = h2h?.get(r.userId) ?? null
          return {
            userId: r.userId,
            handle: r.handle,
            rank: r.rank,
            level: r.level,
            display: r.display,
            yourDisplay: yourRow.display,
            headToHead: h && h.wins + h.losses + h.ties > 0 ? h : null,
            compareHref: `/core/rankings${qs([['view', 'compare'], ['kind', 'managers'], ['user', r.handle]])}`,
          }
        })
      : []

    const classParams = boardParams.filter(([k]) => k !== 'division')
    const words = rankCardBoard(board, language)
    global = {
      board,
      label: words.label,
      metricLabel: words.metric,
      unavailable: boardUnavailable(board, language),
      tabs: BOARD_KEYS.map((key) => ({
        key,
        label: rankCardBoard(key, language).label,
        href: `/core/rankings${qs([...baseParams, ...(key !== 'overall' ? ([['board', key]] as Array<[string, string]>) : [])])}`,
      })),
      rows: tableRows,
      sort,
      dir,
      belowSample: ranked.belowSample,
      unmeasured: ranked.unmeasured,
      movementTracked: tracked,
      trackingSince,
      you: yourRow
        ? {
            rank: yourRow.rank,
            of: ranked.rows.length,
            display: yourRow.display,
            movement: tracked ? yourMovement : { sevenDay: null, week: null, season: null },
          }
        : null,
      explain: explainRow
        ? { handle: explainRow.handle, rank: explainRow.rank, score: explainRow.score, isYou: explainRow.userId === userId }
        : null,
      freshness: {
        newestImport: newestPerManager.length ? newestPerManager[newestPerManager.length - 1] : null,
        stalestManager: newestPerManager.length ? newestPerManager[0] : null,
        ledgerRows: filteredRows.length,
      },
      divisionFilter: yourBand && yourDivision != null
        ? {
            active: classMine,
            division: yourDivision,
            band: yourBand,
            spread: DIVISION_BAND,
            href: `/core/rankings${qs(classMine ? classParams : [...classParams, ['division', 'mine']])}`,
          }
        : null,
      rivals,
    }
  }

  let portfolio: PortfolioView | null = null
  if (scope === 'portfolio' && userId) {
    const mine = mineRows.filter((r) => matchesFilters(r, filters))
    const psortRaw = one(sp, 'psort')
    const psort: PortfolioView['psort'] =
      psortRaw === 'record' || psortRaw === 'index' || psortRaw === 'size' ? psortRaw : 'season'
    const pdirRaw = one(sp, 'pdir')
    const pdir: SortDir = pdirRaw === 'asc' || pdirRaw === 'desc' ? pdirRaw : 'desc'
    const stamps = mine.map((r) => r.updatedAt).filter((s): s is string => !!s).sort()
    portfolio = {
      score: scoreRows(mine, base.cohorts),
      globalRank: overallYou ? { rank: overallYou.rank, of: overall.rows.length } : null,
      movement: yourMovement,
      seasons: seasonTrend(mine, base.cohorts),
      daily: pointsFor(userId, dates.daily, snaps),
      weekly: pointsFor(userId, dates.weekly, snaps),
      trackingSince,
      rows: sortPortfolio(mine, base.cohorts, psort, pdir).map((r) => portfolioRow(r, base.cohorts, m)),
      psort,
      pdir,
      freshness: {
        newestImport: stamps.length ? stamps[stamps.length - 1] : null,
        rankCalculatedAt: profile?.rankCalculatedAt ?? null,
        ledgerRows: mine.length,
      },
    }
  }

  let league: LeagueView | null = null
  if (scope === 'league') {
    const selected = leagueId ? visibleLeagues.find((l) => l.id === leagueId) ?? null : null
    let leagueBoard: LeagueView['board'] = null
    let power: LeaguePowerView = null
    if (userId && selected) {
      // Membership is already settled: `selected` comes from the viewer's own leagues.
      power = await getLeaguePower(selected.id, userId, m.powerTeam).catch(() => null)
      const standings = await getLeagueStandings(selected.id, userId).catch(() => null)
      leagueBoard = standings?.available
        ? {
            available: true,
            reason: null,
            week: standings.week,
            seasonComplete: standings.seasonComplete,
            rows: standings.teams.map((team) => ({
              rosterId: team.rosterId,
              rank: team.rank,
              name: team.name ?? m.team(team.rosterId),
              record: recordText(team),
              pointsFor: team.pointsFor,
              average: team.average,
              movement: team.movement,
              isYou: team.isYou,
            })),
          }
        : {
            available: false,
            reason: standings && !standings.available ? standings.reason : m.standingsUnread,
            rows: [],
            week: null,
            seasonComplete: false,
          }
    }
    league = {
      leagues: visibleLeagues.map((l) => ({
        id: l.id,
        name: l.name?.trim() || m.unnamedLeague,
        platform: platformLabel(String(l.platform ?? 'allfantasy').toLowerCase()),
        season: l.season,
      })),
      selected: selected
        ? {
            id: selected.id,
            name: selected.name?.trim() || m.selectedLeague,
            platform: platformLabel(String(selected.platform ?? 'allfantasy').toLowerCase()),
            season: selected.season,
            lastSyncedAt: selected.lastSyncedAt ? selected.lastSyncedAt.toISOString() : null,
          }
        : null,
      board: leagueBoard,
      power,
    }
  }

  const classView = scope === 'class' ? await getClassView(userId, one(sp, 'division')).catch(() => null) : null

  const optionRows = scope === 'portfolio' ? mineRows : base.rows
  const options = filterOptions(optionRows)
  const filterWords = messagesFor(rankShareCardMessages, language)
  options.types = options.types.map((o) => ({ ...o, label: filterWords[`type_${o.value}`] }))
  options.formats = options.formats.map((o) => ({ ...o, label: filterWords[`format_${o.value}`] }))
  if (scope === 'portfolio') {
    const leagues = new Map<string, { value: string; label: string; count: number }>()
    for (const row of mineRows) {
      const value = rankingLeagueKey(row)
      const item = leagues.get(value) ?? {
        value,
        label: `${row.leagueName?.trim() || m.unnamedLeague} · ${platformLabel(row.platform)}`,
        count: 0,
      }
      item.count += 1
      leagues.set(value, item)
    }
    options.leagues = [...leagues.values()].sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value))
  }
  const selectedName = options.leagues?.find((l) => l.value === filters.league)?.label ?? null
  const shareable =
    userId != null && scope === 'global' && global?.you != null
      ? `/api/share/career-card${qs([['design', 'rank'], ...boardParams.filter(([k]) => k !== 'scope' && k !== 'league')])}`
      : userId != null && scope === 'portfolio' && portfolio?.score.score != null
        ? `/api/share/career-card${qs([['design', 'rank'], ['scope', 'portfolio'], ...filterParams(filters)])}`
        : null

  const panelRaw = one(sp, 'panel')
  const panel: RankingsPanel | null =
    panelRaw === 'power' && scope === 'league' ? 'power' : panelRaw === 'legacy' && scope === 'portfolio' ? 'legacy' : null

  return {
    scope,
    panel,
    signedIn: userId != null,
    filters,
    filtersLabel: rankCardFilters(filters, selectedName, language),
    options,
    baseQuery: qs(boardParams),
    you,
    xpRows,
    reconciliation,
    ladder: buildLadder(you?.level ?? null),
    population: base.profiles.length,
    computedAt: base.computedAt,
    shareUrl: shareable,
    global,
    portfolio,
    league,
    classView,
  }
}

/* ────────────────────────────── share card ──────────────────────────────── */

export type RankCardData = {
  handle: string
  avatarUrl: string | null
  scopeLabel: string
  /** "#2 of 5" or null on the portfolio card. */
  rank: { rank: number; of: number } | null
  boardLabel: string
  metricLabel: string
  metric: string
  score: number | null
  components: RankCardPart[]
  filtersLabel: string
  sample: string
  confidence: ManagerScore['confidence']
  level: number
  levelName: string
  tier: string
  computedAt: string
  newestImport: string | null
}

/**
 * The share card's numbers, from the same engine call the page makes, worded in `language`.
 *
 * ⚠ NEVER FROM THE CLIENT. The card route takes only the board and filters from
 * the query; every figure is recomputed server-side for the signed-in viewer.
 */
export async function getRankCardData(userId: string, sp: Params, language = 'en'): Promise<RankCardData | null> {
  const scope = one(sp, 'scope') === 'portfolio' ? 'portfolio' : 'global'
  const data = await getRankingsData(userId, null, { ...sp, scope })
  if (!data.you) return null
  const m = messagesFor(rankShareCardMessages, language)
  const handle = data.you.handle ?? m.unnamed
  const league = data.options.leagues?.find((l) => l.value === data.filters.league)?.label ?? null
  const shared = {
    handle,
    filtersLabel: rankCardFilters(data.filters, league, language),
    level: data.you.level,
    levelName: data.you.levelName,
    tier: data.you.tier,
    computedAt: data.computedAt,
  }

  if (scope === 'portfolio') {
    const p = data.portfolio
    if (!p || p.score.score == null) return null
    return {
      ...shared,
      avatarUrl: null,
      scopeLabel: m.scopePortfolio,
      // The community rank is for the unfiltered board, so it only rides along on an unfiltered card.
      rank: isDefaultFilters(data.filters) ? p.globalRank : null,
      boardLabel: m.managerScore,
      metricLabel: rankCardBoard('overall', language).metric,
      metric: p.score.score.toFixed(1),
      score: p.score.score,
      components: rankCardParts(p.score, language),
      sample: m.sample(p.score.sample.resultSeasons, p.score.sample.games),
      confidence: p.score.confidence,
      newestImport: p.freshness.newestImport,
    }
  }

  const g = data.global
  const row = g?.rows.find((r) => r.isYou)
  if (!g || !g.you || !row) return null
  const base = await loadCommunity()
  const entry = communityEntries(base, data.filters).find((e) => e.userId === userId)
  if (!entry) return null
  const board = rankCardBoard(g.board, language)
  return {
    ...shared,
    avatarUrl: row.avatarUrl,
    scopeLabel: m.scopeGlobal,
    rank: { rank: g.you.rank, of: g.you.of },
    boardLabel: board.label,
    metricLabel: board.metric,
    metric: g.you.display,
    score: entry.score.score,
    components: rankCardParts(entry.score, language),
    sample: m.sample(entry.score.sample.resultSeasons, entry.score.sample.games),
    confidence: entry.score.confidence,
    newestImport: entry.score.newestUpdate,
  }
}

/* ──────────────────────────────── compare ───────────────────────────────── */

/**
 * The A+–D scale, shared verbatim with 14b and any future draft-grade surface.
 * 14c build rule 1: one deterministic scale, never a bespoke one per comparison.
 */
export const GRADE_SCALE = [
  { grade: 'A+', min: 93 },
  { grade: 'A', min: 85 },
  { grade: 'A−', min: 78 },
  { grade: 'B+', min: 70 },
  { grade: 'B', min: 62 },
  { grade: 'C', min: 50 },
  { grade: 'D', min: 0 },
] as const

export function gradeFor(score: number): string {
  return GRADE_SCALE.find((g) => score >= g.min)?.grade ?? 'D'
}

export const COMPARE_PLATFORMS = ['allfantasy', 'sleeper', 'espn', 'yahoo', 'fantrax', 'mfl', 'fleaflicker'] as const

export function parseComparePlatform(value: string | null) {
  return COMPARE_PLATFORMS.find((platform) => platform === value) ?? 'allfantasy'
}

export type CompareKind = 'managers' | 'leagues' | 'teams' | 'players'

export function parseCompareKind(raw: string | null | undefined): CompareKind {
  return raw === 'leagues' || raw === 'teams' || raw === 'players' ? raw : 'managers'
}

export type CompareMetric = {
  label: string
  you: string
  them: string
  /** Which side leads, for the `--good` highlight. `null` when tied or unknown. */
  leader: 'you' | 'them' | null
  /** Championships and the overall score get the accent-soft row background. */
  signature: boolean
  /** Set when the row cannot be filled; the row still renders. */
  unavailable?: string
  /** How the row was measured, shown under its label. */
  note?: string
}

export type CompareManager = {
  handle: string
  avatarUrl: string | null
  level: number
  levelName: string
  tier: string
  tierGroup: number
  leagueSeasons: number
  /** Comparison letter grade from the AF manager score, on the shared scale. */
  grade: string
  gradeScore: number | null
  confidence: ManagerScore['confidence']
}

export type CompareData = {
  you: CompareManager
  them: CompareManager
  filtersLabel: string
  metrics: CompareMetric[]
  /** Seasons both managers have results in, newest first. */
  sharedSeasons: Array<{ season: number; you: string; them: string; youScore: number | null; themScore: number | null }>
  /** League-seasons both managers were in. */
  sharedLeagues: Array<{ season: number; league: string; you: string; them: string }>
  headToHeadNote: string
  titleRate: { you: number | null; them: number | null }
  verdict: { headline: string; body: string } | null
}

export type CompareResult =
  | { ok: true; data: CompareData }
  | { ok: false; reason: 'not-found' | 'not-ranked' | 'self' | 'signed-out'; message: string }

function lead(a: number | null, b: number | null): 'you' | 'them' | null {
  if (a == null || b == null || Math.abs(a - b) < 1e-9) return null
  return a > b ? 'you' : 'them'
}

function toCompareManager(e: CommunityEntry, allRows: CareerLedgerRow[]): CompareManager {
  const lvl = levelOf(allRows)
  return {
    handle: e.handle,
    avatarUrl: e.avatarUrl,
    level: lvl.level,
    levelName: lvl.name,
    tier: lvl.tier,
    tierGroup: lvl.tierGroup,
    leagueSeasons: e.score.sample.resultSeasons,
    grade: e.score.score == null ? '—' : gradeFor(e.score.score),
    gradeScore: e.score.score,
    confidence: e.score.confidence,
  }
}

function recordOf(s: ManagerScore): string {
  const t = s.totals
  return `${t.wins.toLocaleString()}–${t.losses.toLocaleString()}${t.ties ? `–${t.ties}` : ''}`
}

/**
 * Compare the signed-in manager against another by handle, on the ledger.
 *
 * ⚠ HEAD-TO-HEAD IS STILL UNANSWERED, AND SHARED LEAGUES ARE NOT A SUBSTITUTE
 * FOR IT. The ledger now finds league-seasons you both played — both managers'
 * own rows carry the same provider league key — so each of your finishes there
 * is real. What no stored row carries is who played whom in which week.
 */
export async function getCompareData(userId: string | null, handle: string, sp: Params = {}, language = 'en'): Promise<CompareResult> {
  const m = messagesFor(rankingsDataMessages, language)
  if (!userId) {
    return { ok: false, reason: 'signed-out', message: m.signedOut }
  }
  const filters = parseRankingFilters(sp)
  filters.league = null
  const lookup = parseComparePlatform(one(sp, 'lookup'))
  const compareScope = one(sp, 'compareScope')
  if (compareScope === 'all') filters.platform = null
  if (compareScope === 'platform') filters.platform = lookup
  const base = await loadCommunity()
  const entries = communityEntries(base, filters)
  const me = entries.find((e) => e.userId === userId) ?? null
  if (!me) {
    return {
      ok: false,
      reason: 'not-ranked',
      message: m.notRanked,
    }
  }

  const needle = handle.trim().replace(/^@/, '').toLowerCase()
  let identities = lookup === 'allfantasy' ? [] : await prisma.platformIdentity.findMany({
    where: { platform: lookup, platformUsername: { equals: needle, mode: 'insensitive' } },
    distinct: ['userId'],
    select: { userId: true },
    take: 2,
  })
  if (lookup !== 'allfantasy' && identities.length === 0) {
    // Some providers link through a claimed team and do not create a PlatformIdentity row.
    const linked = await prisma.leagueTeam.findMany({
      where: {
        league: { platform: lookup },
        claimedByUserId: { not: null },
        ...(lookup === 'fantrax'
          ? { platformUserId: { equals: `fantrax-user:${needle}`, mode: 'insensitive' } }
          : { platformUserId: { not: null }, ownerName: { equals: needle, mode: 'insensitive' } }),
      },
      select: { claimedByUserId: true },
      distinct: ['claimedByUserId'],
      take: 2,
    })
    identities = linked.flatMap((team) => team.claimedByUserId ? [{ userId: team.claimedByUserId }] : [])
  }
  const themProfile = lookup === 'allfantasy'
    ? base.profiles.find((p) => p.username?.toLowerCase() === needle)
      ?? base.profiles.find((p) => p.displayName?.trim().toLowerCase() === needle)
    : identities.length === 1 ? base.profiles.find((p) => p.userId === identities[0].userId) : null
  if (!themProfile) {
    return {
      ok: false,
      reason: 'not-found',
      message: identities.length > 1
        ? m.ambiguous
        : m.notFound(needle, platformLabel(lookup)),
    }
  }
  if (themProfile.userId === userId) {
    return { ok: false, reason: 'self', message: m.self }
  }
  const them = entries.find((e) => e.userId === themProfile.userId) as CommunityEntry

  const myRows = (base.rowsByUser.get(userId) ?? []).filter((r) => matchesFilters(r, filters))
  const theirRows = (base.rowsByUser.get(them.userId) ?? []).filter((r) => matchesFilters(r, filters))
  const ms = me.score
  const ts = them.score

  const metrics: CompareMetric[] = [
    {
      label: m.metric_score,
      you: ms.score == null ? '—' : ms.score.toFixed(1),
      them: ts.score == null ? '—' : ts.score.toFixed(1),
      leader: lead(ms.score, ts.score),
      signature: true,
      note: m.note_score,
    },
    {
      label: m.metric_record,
      you: recordOf(ms),
      them: recordOf(ts),
      leader: lead(ms.totals.winRate, ts.totals.winRate),
      signature: false,
    },
    {
      label: m.metric_winRate,
      you: fmtPct(ms.totals.adjWinRate),
      them: fmtPct(ts.totals.adjWinRate),
      leader: lead(ms.totals.adjWinRate, ts.totals.adjWinRate),
      signature: false,
      note: m.note_winRate,
    },
    {
      label: m.metric_titles,
      you: m.titlesOf(ms.totals.titles, ms.totals.expectedTitles.toFixed(1)),
      them: m.titlesOf(ts.totals.titles, ts.totals.expectedTitles.toFixed(1)),
      leader: lead(ms.totals.titleRatio, ts.totals.titleRatio),
      signature: true,
      note: m.note_titles,
    },
    {
      label: m.metric_playoffs,
      you: ms.totals.playoffRatio == null ? '—' : `${ms.totals.playoffs} · ${ms.totals.playoffRatio.toFixed(2)}×`,
      them: ts.totals.playoffRatio == null ? '—' : `${ts.totals.playoffs} · ${ts.totals.playoffRatio.toFixed(2)}×`,
      leader: lead(ms.totals.playoffRatio, ts.totals.playoffRatio),
      signature: false,
      note: m.note_playoffs,
    },
    {
      label: m.metric_index,
      you: ms.totals.scoringIndex == null ? '—' : ms.totals.scoringIndex.toFixed(1),
      them: ts.totals.scoringIndex == null ? '—' : ts.totals.scoringIndex.toFixed(1),
      leader: lead(ms.totals.scoringIndex, ts.totals.scoringIndex),
      signature: false,
      note: m.note_index,
      unavailable:
        ms.totals.scoringIndex == null && ts.totals.scoringIndex == null
          ? m.unavailable_index
          : undefined,
    },
    {
      label: m.metric_field,
      you: ms.field.avgSize == null ? '—' : m.fieldTeams(ms.field.avgSize),
      them: ts.field.avgSize == null ? '—' : m.fieldTeams(ts.field.avgSize),
      leader: null,
      signature: false,
      note: m.note_field,
    },
    {
      label: m.metric_prestige,
      you: ms.prestige.toFixed(1),
      them: ts.prestige.toFixed(1),
      leader: lead(ms.prestige, ts.prestige),
      signature: false,
      note: m.note_prestige,
    },
    {
      label: m.metric_seasons,
      you: ms.sample.resultSeasons.toLocaleString(),
      them: ts.sample.resultSeasons.toLocaleString(),
      leader: null,
      signature: false,
    },
  ]

  const seasonsYou = new Map<number, CareerLedgerRow[]>()
  const seasonsThem = new Map<number, CareerLedgerRow[]>()
  for (const r of myRows.filter(isResultRow)) seasonsYou.set(r.season, [...(seasonsYou.get(r.season) ?? []), r])
  for (const r of theirRows.filter(isResultRow)) seasonsThem.set(r.season, [...(seasonsThem.get(r.season) ?? []), r])
  const sharedSeasons = [...seasonsYou.keys()]
    .filter((s) => seasonsThem.has(s))
    .sort((a, b) => b - a)
    .map((season) => {
      const a = scoreRows(seasonsYou.get(season) ?? [], base.cohorts)
      const b = scoreRows(seasonsThem.get(season) ?? [], base.cohorts)
      return {
        season,
        you: m.seasonLine(recordOf(a), a.sample.resultSeasons),
        them: m.seasonLine(recordOf(b), b.sample.resultSeasons),
        youScore: a.score,
        themScore: b.score,
      }
    })

  const theirByKey = new Map(theirRows.map((r) => [r.key, r]))
  const sharedLeagues = myRows
    .filter((r) => theirByKey.has(r.key))
    .sort((a, b) => b.season - a.season)
    .map((r) => {
      const t = theirByKey.get(r.key) as CareerLedgerRow
      const line = (x: CareerLedgerRow) =>
        x.gamesPlayed > 0 ? `${x.wins}-${x.losses}${x.ties ? `-${x.ties}` : ''} · ${finishLabel(x, m)}` : finishLabel(x, m)
      return { season: r.season, league: r.leagueName?.trim() || m.unnamedLeague, you: line(r), them: line(t) }
    })

  const titleConversion = (rows: CareerLedgerRow[]) => {
    const berths = rows.filter((r) => r.completed && isResultRow(r) && !r.survival && (r.madePlayoffs || r.wonChampionship))
    return berths.length ? berths.filter((r) => r.wonChampionship).length / berths.length : null
  }
  const titleRate = { you: titleConversion(myRows), them: titleConversion(theirRows) }

  return {
    ok: true,
    data: {
      you: toCompareManager(me, base.rowsByUser.get(userId) ?? []),
      them: toCompareManager(them, base.rowsByUser.get(them.userId) ?? []),
      filtersLabel: rankCardFilters(filters, null, language),
      metrics,
      sharedSeasons,
      sharedLeagues,
      headToHeadNote: sharedLeagues.length > 0 ? m.h2hShared(sharedLeagues.length) : m.h2hNone,
      titleRate,
      verdict: buildVerdict(me, them, language),
    },
  }
}

/**
 * The comparison verdict.
 *
 * ⚠ EVERY CLAUSE NAMES THE NUMBER BEHIND IT, and anything the trailing manager
 * leads on is kept as a "despite" clause rather than dropped (14c build rule 3).
 * Assembled from the computed components, so it cannot contradict the table.
 */
function buildVerdict(you: CommunityEntry, them: CommunityEntry, language: string): CompareData['verdict'] {
  const m = messagesFor(rankingsDataMessages, language)
  const a = you.score
  const b = them.score
  if (a.score == null || b.score == null) return null
  const gap = a.score - b.score
  if (Math.abs(gap) < 0.05) {
    return {
      headline: m.evenHead,
      body: m.evenBody(a.score.toFixed(1), you.handle, a.totals.titles, them.handle, b.totals.titles),
    }
  }
  const [leader, trailer] = gap > 0 ? [you, them] : [them, you]
  const headline = Math.abs(gap) >= 15 ? m.head_clear : Math.abs(gap) >= 5 ? m.head_ahead : m.head_narrow
  const supports: string[] = []
  const counters: string[] = []
  const theirs = scoreParts(trailer.score, language)
  for (const c of scoreParts(leader.score, language)) {
    const other = theirs.find((x) => x.key === c.key)
    if (!other || !c.available || !other.available || c.credit == null || other.credit == null) continue
    if (Math.abs(c.credit - other.credit) < 0.005) continue
    if (c.credit > other.credit) supports.push(m.verdictPart(c.label, c.short, other.short))
    else counters.push(m.verdictPart(other.label, other.short, c.short))
  }
  return {
    headline: headline(leader.handle),
    body: m.verdictBody(
      (leader.score.score as number).toFixed(1),
      (trailer.score.score as number).toFixed(1),
      supports.length ? joinClauses(supports, m) : null,
      counters.length ? joinClauses(counters, m) : null,
      trailer.handle,
    ),
  }
}

/** "a; b; and c" — semicolons, because each clause has its own commas. */
function joinClauses(parts: string[], m: DataWords): string {
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join('; ')}; ${m.listAnd}${parts[parts.length - 1]}`
}

/* ─────────────────────────── compare: leagues ───────────────────────────── */

export type LeagueCompareSide = {
  key: string
  title: string
  facts: Array<{ label: string; value: string }>
  score: ManagerScore
}

export type LeagueCompareData = {
  options: Array<{ key: string; label: string; season: number }>
  a: LeagueCompareSide | null
  b: LeagueCompareSide | null
  signedIn: boolean
}

/**
 * Two of your league-seasons side by side — the setting each one was, and how
 * you did in it on the same normalised components the boards use.
 */
export async function getLeagueCompareData(userId: string | null, sp: Params, language = 'en'): Promise<LeagueCompareData> {
  const m = messagesFor(rankingsDataMessages, language)
  if (!userId) return { options: [], a: null, b: null, signedIn: false }
  const [rows, base] = await Promise.all([loadCareerLedger([userId]).catch(() => []), loadCommunity()])
  const sorted = [...rows].sort((x, y) => y.season - x.season || (x.leagueName ?? '').localeCompare(y.leagueName ?? ''))
  const side = (key: string | null): LeagueCompareSide | null => {
    const r = key ? sorted.find((x) => x.key === key) : null
    if (!r) return null
    const s = scoreRows([r], base.cohorts)
    const p = portfolioRow(r, base.cohorts, m)
    return {
      key: r.key,
      title: `${p.league} · ${r.season}`,
      facts: [
        { label: m.fact_platform, value: p.platform },
        { label: m.fact_sport, value: r.sport },
        { label: m.fact_type, value: p.type },
        { label: m.fact_scoring, value: p.format },
        { label: m.fact_teams, value: p.size },
        { label: m.fact_odds, value: r.leagueSizeKnown ? m.odds(r.leagueSize) : '—' },
        { label: m.fact_record, value: p.record },
        { label: m.fact_ppg, value: p.ppg },
        { label: m.metric_index, value: p.index },
        { label: m.fact_finish, value: p.finish },
      ],
      score: s,
    }
  }
  return {
    options: sorted.map((r) => ({
      key: r.key,
      label: `${r.season} · ${r.leagueName?.trim() || m.unnamedLeague} (${platformLabel(r.platform)})`,
      season: r.season,
    })),
    a: side(one(sp, 'a')),
    b: side(one(sp, 'b')),
    signedIn: true,
  }
}

/* ──────────────────────────── compare: teams ────────────────────────────── */

export type TeamCompareData = {
  leagues: Array<{ id: string; name: string; season: number }>
  leagueId: string | null
  leagueName: string | null
  teams: Array<{ rosterId: string; name: string }>
  reason: string | null
  a: TeamCompareSide | null
  b: TeamCompareSide | null
}

export type TeamCompareSide = {
  rosterId: string
  name: string
  isYou: boolean
  facts: Array<{ label: string; value: string; raw: number | null; higherIsBetter: boolean }>
}

/** Two teams from one league's own standings. */
export async function getTeamCompareData(userId: string | null, leagueId: string | null, sp: Params, language = 'en'): Promise<TeamCompareData> {
  const m = messagesFor(rankingsDataMessages, language)
  const empty: TeamCompareData = { leagues: [], leagueId, leagueName: null, teams: [], reason: null, a: null, b: null }
  if (!userId) return { ...empty, reason: m.teamsSignedOut }
  const leagues = await prisma.league
    .findMany({
      where: { OR: [{ userId }, { teams: { some: { claimedByUserId: userId } } }] },
      select: { id: true, name: true, season: true },
      orderBy: [{ season: 'desc' }, { name: 'asc' }],
    })
    .catch(() => [])
  const list = leagues.map((l) => ({ id: l.id, name: l.name?.trim() || m.unnamedLeague, season: l.season }))
  if (!leagueId) return { ...empty, leagues: list }
  const standings = await getLeagueStandings(leagueId, userId).catch(() => null)
  if (!standings || !standings.available) {
    return {
      ...empty,
      leagues: list,
      leagueName: list.find((l) => l.id === leagueId)?.name ?? null,
      reason: standings && !standings.available ? standings.reason : m.standingsUnread,
    }
  }
  const pick = (id: string | null): TeamCompareSide | null => {
    const t = id ? standings.teams.find((x) => x.rosterId === id) : null
    if (!t) return null
    const ties = t.ties ?? 0
    const games = t.wins + t.losses + ties
    return {
      rosterId: t.rosterId,
      name: t.name ?? m.team(t.rosterId),
      isYou: t.isYou,
      facts: [
        // A tie is half a win, the same rule the standings board's all-play share uses.
        { label: m.metric_record, value: recordText(t), raw: games > 0 ? (t.wins + ties / 2) / games : null, higherIsBetter: true },
        { label: m.fact_pointsFor, value: Math.round(t.pointsFor).toLocaleString(), raw: t.pointsFor, higherIsBetter: true },
        { label: m.fact_perWeek, value: t.average == null ? '—' : t.average.toFixed(1), raw: t.average, higherIsBetter: true },
        { label: m.fact_pointsRank, value: m.rankOf(t.rank, standings.teams.length), raw: -t.rank, higherIsBetter: true },
        { label: m.fact_weeks, value: String(t.weeksPlayed), raw: null, higherIsBetter: true },
        {
          label: m.fact_move,
          value: t.movement == null ? '—' : t.movement === 0 ? m.noChange : `${t.movement > 0 ? '▲' : '▼'} ${Math.abs(t.movement)}`,
          raw: t.movement,
          higherIsBetter: true,
        },
      ],
    }
  }
  return {
    leagues: list,
    leagueId,
    leagueName: standings.league.name,
    teams: standings.teams.map((t) => ({ rosterId: t.rosterId, name: t.name ?? m.team(t.rosterId) })),
    reason: null,
    a: pick(one(sp, 'a')),
    b: pick(one(sp, 'b')),
  }
}

/* ─────────────────────────── compare: players ───────────────────────────── */

export const PLAYER_POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB'] as const

export type PlayerPickData = {
  position: string | null
  qa: string
  qb: string
  a: string | null
  b: string | null
  matchesA: Array<PlayerMatch & { ref: string }>
  matchesB: Array<PlayerMatch & { ref: string }>
  /** The Player Finder's own side-by-side, once both are picked. */
  compareHref: string | null
}

function positionMatches(p: PlayerMatch, pos: string | null): boolean {
  if (!pos) return true
  const have = String(p.position ?? '').toUpperCase()
  if (pos === 'DEF') return have === 'DEF' || have === 'DST' || have === 'D/ST'
  if (pos === 'DL') return ['DL', 'DE', 'DT', 'EDGE'].includes(have)
  if (pos === 'DB') return ['DB', 'CB', 'S', 'SS', 'FS'].includes(have)
  return have === pos
}

/**
 * Player pickers for the compare hub. The comparison itself is the Player
 * Finder's (`/core/players?player=&vs=`), which prices both players in your own
 * leagues — this only narrows the search by position and hands over the refs.
 */
export async function getPlayerPickData(sp: Params): Promise<PlayerPickData> {
  const posRaw = one(sp, 'pos')?.toUpperCase() ?? null
  const position = posRaw && (PLAYER_POSITIONS as readonly string[]).includes(posRaw) ? posRaw : null
  const qa = one(sp, 'qa') ?? ''
  const qb = one(sp, 'qb') ?? ''
  const a = one(sp, 'a')
  const b = one(sp, 'b')
  const search = async (q: string) =>
    q.length >= 2
      ? (await searchPlayers(q, 24).catch(() => []))
          .filter((p) => positionMatches(p, position))
          .slice(0, 12)
          .map((p) => ({ ...p, ref: playerRef(p.sport, p.externalId, p.source) }))
      : []
  const [matchesA, matchesB] = await Promise.all([search(qa), search(qb)])
  return {
    position,
    qa,
    qb,
    a,
    b,
    matchesA,
    matchesB,
    compareHref:
      a && b
        ? `/core/players${qs([['q', qa || null], ['player', a], ['vs', b]])}`
        : null,
  }
}

/** Labels re-exported for the screens, so they import one module. */
export { TYPE_LABEL, FORMAT_LABEL }
