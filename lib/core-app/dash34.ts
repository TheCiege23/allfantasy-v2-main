import { teamLoadTiming } from '@/lib/observability/teamLoadTiming'
import { isGuillotineLeague } from '@/lib/core-app/teamElimination'
import { sleeperIdsBySportWhere } from '@/lib/player-identity/externalIdNamespace'
import { readInjurySyncFreshness } from '@/lib/injuries/injurySyncState'
import { leagueImageUrl } from '@/lib/core-app/leagueArt'
import { attachSurvivorExileLinks } from '@/lib/core-app/attachSurvivorExileLinks'
import 'server-only'
import type { LineupVerification } from './lineupVerification'
import { currentSleeperRoster } from './currentSleeperRoster'
import { isForeignIdSpace, isKnownNonNflSport, sleeperReadableRosters } from './rosterIdSpace'
import { importedChoppedLeagues, type ChopCandidate } from './importedChopInference'
import { leagueWeekFromSettings } from './seasonTimeline'
import { importedGuillyFormat } from '@/lib/guillotine/importedGuillyHealth'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { lineupActionability } from './lineupActionability'
import { lineupSeasonOpen } from '@/lib/season-week/seasonCouldHaveStarted'
import { getByeWeeks } from './byeWeeks'
import { isRuledOut } from './injuryStatus'

import { unstable_cache } from 'next/cache'

import { prisma } from '@/lib/prisma'
import { loadLatestPlayerValueSnapshots } from '@/lib/player-values/latestPlayerValueSnapshots'
import { createInjuryRowMatcher } from '@/lib/injuries/matchInjuryRows'
import { composePlayerIdentities } from './playerIdentityCompose'
import { getTeamInfo, normalizeTeamAbbrev } from '@/lib/team-abbrev'
import { leagueDisplayName } from './leagueHome'
import { selectKickoffLeague } from './kickoffContext'
import { isBestBallLeagueRow } from './leagueBestBall'
import { isTop25Sport, pollIsKnown, showCollegeGame } from '@/lib/live/collegeTop25'
import { readFollowedTeams, readRankBook } from '@/lib/live/collegeTop25Store'
import { bestBallDepthAlerts, type DepthAlert } from './bestBallDepth'
import { startingSeats } from './slotEligibility'
import { slateWeekLabel } from './slateWeekLabel'
import { clubKey, indexFixturesByWeek, weekVerdict } from './lineupWeekFixtures'
import { coverOptions, type CoverCandidate, type CoverOptions } from './lineupCover'
import { loadAfNflWeek } from '@/lib/af-projections/nflLeagueWeek'
import { nflWeeklyWithFactors } from '@/lib/af-projections/nflWeeklyFactors'
import { computeLeagueProjectedPoints, extractScoringSettings } from '@/lib/projections/leagueScoring'
import { viewerHasAfIntelligence } from './afIntelligenceViewer'
import { canStillPlay, optimizeLineup, type OptimizerPlayer } from '@/lib/decision-os/lineup/bestLineup'
import { stepsFromChanges } from './lineupPlan'
import { inferSlotLabel } from './positionLabels'
import { startingSlotTemplate, storedStarterSlotLabels } from './rosterSlots'
import { canStartIn } from './seatEligibility'
import { lineupFixLink } from './platformLinks'
import { buildLineupFixes, pickWatchGame, type OpenSpot, type SpotAnswer, type WatchGame } from './lineupFixes'
import { recordAdvice } from '@/lib/chimmy-advice/adviceStore'
import { AF_TIP_SURFACE } from '@/lib/chimmy-advice/adviceSurfaces'
import { mapWithConcurrency } from '@/lib/concurrency/mapWithConcurrency'
import type {
  Dash34Brief,
  Dash34Data,
  Dash34League,
  Dash34StateChip,
} from '@/components/core-app/screens/Dashboard34'

/**
 * The loader behind Dashboard 34a — the post-sign-in home.
 *
 * ⚠ WHAT THIS SCREEN CAN HONESTLY SHOW WAS MEASURED, NOT ASSUMED. Counted on
 * production 2026-08-17, and every omission below is one of these numbers:
 *
 *   - `LeagueTeam` rows with ANY result: **0 of 893**. No wins, no losses, no
 *     points-for anywhere in the table. So there is no record, no standing and
 *     no "today's record" — the card is omitted rather than rendering 0–0, which
 *     would read as a real result rather than as the absence of one.
 *   - `League.lastSyncedAt` non-null: **0 of 98**. Sync has never run. That is
 *     one fact about the account, so it is stated once as a notice instead of
 *     once per league — the 604-row flood this design exists to fix.
 *   - `LeagueSettings.draftDateUtc` non-null: **0**. The `draft_upcoming`
 *     detector can never fire, so a draft is not a candidate for the countdown.
 *   - `SportsGame` rows: **21,017, of which 4,278 are in the future**. Kickoff
 *     times are real, so the countdown is real — but it is a KICKOFF, not a
 *     lineup lock, and it says so. We hold no per-league lock rules.
 *   - `SportsInjury` rows: **5,153**, refreshed within the hour. Joined to
 *     rosters this produces a genuine "moving your book".
 *
 * ⚠ RE-COUNTED ON PRODUCTION 2026-08-18, BEFORE BUILDING THE BRIEF. Nothing that
 * was missing has arrived, so no line below was upgraded from "omitted" to
 * "shown" on the strength of a hope:
 *
 *   - `leagues.lastSyncedAt` non-null: **54 of 98, and that changed WHILE this
 *     was being written.** It read 0 of 98 at 13:00 and 54 of 98 at 13:52, with
 *     `syncStatus` going from `pending`×56 to `synced`×54 / `failed`×2. Sleeper
 *     sync is genuinely running now — the notice below correctly stops firing for
 *     an account whose leagues have been read, and `everSynced` is what decides
 *     that rather than a constant.
 *   - `league_teams` with ANY result (W/L/T/PF/PA): **still 0 of 893, AFTER those
 *     54 syncs landed.** THIS IS THE LOAD-BEARING NUMBER, NOT THE ONE ABOVE. Sync
 *     running is not the same as results existing: it is writing `lastSyncedAt`
 *     and no wins, losses or points. So "you're 19 behind" and "78% to win" still
 *     have no operand, and every line that depends on a score stays omitted.
 *
 *     ⚠ DO NOT TREAT A FRESH `lastSyncedAt` AS PERMISSION TO SHOW A SCORE. The
 *     two moved independently once already; re-count `league_teams` before
 *     un-omitting anything that needs a result.
 *   - `league_teams.currentRank` non-null: **798** — a dense 1..N per league.
 *     ⚠ IT IS NOT USED HERE AND MUST NOT BE. It is an ordering written over rows
 *     whose wins, losses and points are all zero, so it ranks nothing. Surfacing
 *     it would be the "a C grade means zero data" failure with a number instead
 *     of a letter.
 *   - `WeeklyMatchup`: **262 rows, every one season 2025**, 204 with points, over
 *     6 league ids — and **0 of those ids join `leagues.id`**. They are platform
 *     league ids, the other of the two id spaces. There is no current-season
 *     scored matchup for anybody.
 *   - `SportsGame` future rows: **4,268 (608 NFL)**, and all 32 NFL clubs appear
 *     in one. Per-club kickoff times ARE stored — the handoff assumed they were
 *     not — so "when does this player next play" is real, and it is the only
 *     time-pressure claim on the design's brief that survives.
 *   - `SportsInjury`: **5,209 rows, `date` non-null on all 5,209**, 1,144 fetched
 *     inside the last hour, NFL rows dated to today. So the design's "30 min ago"
 *     is a real timestamp and does not have to be synthesised.
 *
 * ⚠ AF LEGACY BOARD ROWS ARE NOT LEAGUES YOU PLAY. One production account
 * carries 60 claimed teams and **543** `LegacyLeague` board rows — historical
 * season snapshots from the Sleeper career import, flagged
 * `hasUnifiedRecord: false`. Those 603 rows are what produced 604 identical
 * "League data is stale" issues on the old home. They belong to Career &
 * Legacy, which is where this sends them, and the count is stated rather than
 * silently dropped.
 *
 * ⚠ THE INJURY JOIN IS BY NAME AND THAT IS THE WEAK LINK. `SportsInjury` carries
 * no usable player id, so this is the same lossy join `playerImpact.ts` and
 * `myTeam.ts` already use — deliberately the same, so the three surfaces cannot
 * disagree about who is hurt. A miss shows nothing; it never shows "healthy",
 * because we cannot know that.
 *
 * Nothing here calls a provider. Every read is Postgres.
 */

/** The list rows carry more than `UserLeague` declares; these are the fields used. */
export type Dash34LeagueRow = {
  id: string
  name?: string | null
  platform?: string | null
  sport?: string | null
  season?: number | string | null
  scoring?: string | null
  leagueType?: string | null
  isDynasty?: boolean | null
  teamCount?: number | null
  leagueSize?: number | null
  status?: string | null
  lifecycleState?: string | null
  isCommissioner?: boolean | null
  lastSyncedAt?: Date | string | null
  avatarUrl?: string | null
  logoUrl?: string | null
  settings?: unknown
  platformLeagueId?: string | null
  sleeperLeagueId?: string | null
  hasUnifiedRecord?: boolean | null
}

/** One best ball position worth a glance, in one league. */
export type Dash34DepthAlert = DepthAlert & {
  leagueId: string
  leagueName: string
  platform: string
  href: string
  /** Null where the league has waivers switched off. */
  waiversHref: string | null
}

export type Dash34Result = Dash34Data & {
  /** Best ball depth checks — positions where the healthy room has thinned. Empty most weeks. */
  depthAlerts?: Dash34DepthAlert[]
  /** The next slate's game with the most of your starters in it (lineupFixes.ts). Football only. */
  watch?: WatchGame | null
  injuryCheckedAt?: string | null
  /** Rows excluded from the list because they are historical, not played. */
  legacyCount: number
  /**
   * "NFL WK 2" — or "NFL PRE WK 3" when the next game is a stated preseason
   * fixture — for the shell's top bar. Taken from the next scheduled game in a
   * sport you play — the only place a week number is actually recorded. Null when
   * no schedule is ingested for your sports, because a guessed week is worse than
   * none: every deadline on this product hangs off it.
   */
  weekLabel: string | null
  /**
   * What the prices on the book's rows actually are, so a surface can state it
   * once instead of implying a number tuned to a league it never saw. Null
   * when no row carries a price at all.
   */
  valueBasis: { format: 'DYNASTY' | 'REDRAFT'; qbFormat: 'ONE_QB' } | null
}

/* ── Injury vocabulary ───────────────────────────────────────────────────── */

/**
 * Statuses that carry no injury information.
 *
 * ⚠ THE FEED IS NOT ONE VOCABULARY. NFL rows say "Questionable" / "IR" /
 * "Sidelined"; NHL, NBA, MLB and soccer rows put the BODY PART in `status`
 * ("Lower Body", "Ankle", "Cruciate ligament tear"). So this cannot be a list of
 * known-bad values — it has to be a list of known-GOOD ones, and everything else
 * is surfaced verbatim. An unrecognised string is shown as written rather than
 * translated into a severity we did not read.
 */
const HEALTHY = new Set(['active', 'healthy', 'available', 'playing', 'none', 'no injury', 'fit'])

/** Cannot enter a lineup at all, as opposed to "might be limited". Mirrors playerImpact.ts. */
function isUnavailable(status: string): boolean {
  return isRuledOut(status)
}


/**
 * Designations that hold for a season, not a news cycle. IR, PUP, NFI and a
 * suspension stay true for months, so a report older than the freshness
 * window is still the current fact. Built on the same normalized strings
 * `isUnavailable` reads, so the two can never disagree about what "IR" means.
 */
function isSeasonScoped(status: string): boolean {
  const s = status.trim().toLowerCase()
  return (
    s === 'ir' ||
    s.includes('inj res') ||
    s.includes('injured reserve') ||
    s.includes('pup') ||
    s.includes('nfi') ||
    s.startsWith('susp')
  )
}

/**
 * How old a week-to-week designation may be before it stops being shown.
 * "Questionable, reported 8w ago" is a claim about a game long since played —
 * rendering it as current news is an invented fact. Season-scoped statuses
 * (see `isSeasonScoped`) are exempt: an IR stint is still true two months on.
 */
const STALE_REPORT_MS = 45 * 24 * 3_600_000

/* ── Formatting ──────────────────────────────────────────────────────────── */

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * The countdown string.
 *
 * Rendered here so the server paint is correct and the row reserves its width;
 * `Dash34Countdown` takes over on the client and ticks from `countdownTo`, which
 * is why this value must be the same shape the ticker produces.
 */
export function formatCountdown(ms: number): string {
  if (ms <= 0) return '0:00:00'
  const total = Math.floor(ms / 1000)
  const days = Math.floor(total / 86_400)
  const hours = Math.floor((total % 86_400) / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (days > 0) return `${days}d ${pad(hours)}:${pad(mins)}`
  return `${hours}:${pad(mins)}:${pad(secs)}`
}

/**
 * "30 min ago" — how old a fact is.
 *
 * ⚠ SAME CONTRACT AS `formatCountdown`: the server renders this so the row paints
 * with its real width, and `Dash34Ago` re-derives it on the client from the ISO
 * instant. Both sides must produce the same shape from the same elapsed time or
 * the value visibly jumps on hydration, so this function is the single definition
 * and the client copy mirrors it exactly.
 *
 * Negative elapsed time is possible and is not an error: `SportsInjury.date` is
 * the provider's stamp, not ours, and a feed a few minutes ahead of our clock
 * would otherwise render "-1 min ago". It clamps to "just now".
 */
export function formatAgo(ms: number): string {
  if (ms < 60_000) return 'just now'
  const mins = Math.floor(ms / 60_000)
  if (mins < 60) return `${mins} min ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  const weeks = Math.floor(days / 7)
  if (weeks < 5) return `${weeks}w ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months}mo ago`
  return `${Math.floor(days / 365)}y ago`
}

/**
 * Player initials for the book avatars.
 *
 * ⚠ CODE POINTS, NOT CODE UNITS — the same defect as `initials` in Dashboard34.tsx,
 * where slicing a name mid-surrogate emitted a lone surrogate that the server and
 * client serialised differently and took hydration down for the whole page. Player
 * names are less likely to start with an emoji than league names, but "less likely"
 * is not a reason to leave the same trap in place twice.
 */
const ALNUM = /[\p{L}\p{N}]/u

function initialsOf(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '??'
  const firstAlnum = trimmed
    .split(/\s+/)
    .map((w) => Array.from(w).find((ch) => ALNUM.test(ch)))
    .filter((ch): ch is string => Boolean(ch))
  if (firstAlnum.length >= 2) return (firstAlnum[0] + firstAlnum[1]).toUpperCase()
  if (firstAlnum.length === 1) {
    return Array.from(trimmed).filter((ch) => ALNUM.test(ch)).slice(0, 2).join('').toUpperCase()
  }
  return Array.from(trimmed)[0] ?? '??'
}

/**
 * "2026 · 12-team · Dynasty · PPR Superflex", built only from fields that are set.
 * A label with holes in it ("· · PPR") reads as a rendering bug, so empty parts
 * are dropped rather than joined through.
 */
function formatLabelOf(row: Dash34LeagueRow): string | null {
  const size = row.teamCount ?? row.leagueSize ?? null
  const type = row.leagueType ?? (row.isDynasty ? 'Dynasty' : null)
  const parts = [
    row.season != null ? String(row.season) : null,
    size && size > 0 ? `${size}-team` : null,
    type ? type.charAt(0).toUpperCase() + type.slice(1) : null,
    row.scoring ?? null,
  ].filter((p): p is string => Boolean(p && p.trim()))
  return parts.length > 0 ? parts.join(' · ') : null
}

/**
 * The league avatar.
 *
 * `logoUrl` is a commissioner upload and always a URL. `avatarUrl` is not — on
 * Sleeper rows it is an avatar *id*, which rendered straight into `src` would be
 * a broken image on every row. Anything that is not obviously a URL is treated as
 * a Sleeper id, and anything else falls through to initials.
 */
/** The league's own artwork, else its AF crest (see `leagueImageUrl`). */
export function imageOf(row: Dash34LeagueRow): string | null {
  return leagueImageUrl(row)
}

/**
 * ⚠ SLEEPER WRITES "0" INTO A STARTING SLOT IT HAS NO PLAYER FOR. It is a
 * sentinel, not an id — and `.filter(Boolean)` keeps it, because "0" is a
 * perfectly good non-empty string. So every empty slot in a lineup was being
 * carried around as though it were a rostered player: counted in exposure
 * totals, counted in starter counts, and looked up against the player table
 * where it quietly resolved to nothing.
 */
const EMPTY_SLOT = '0'

function asIds(v: unknown): string[] {
  return Array.isArray(v)
    ? v.map((x) => (x == null ? '' : String(x))).filter((x) => Boolean(x) && x !== EMPTY_SLOT)
    : []
}

/** How many starting slots this lineup has left unfilled. */
function countEmptySlots(v: unknown): number {
  return Array.isArray(v) ? v.filter((x) => String(x ?? '') === EMPTY_SLOT).length : 0
}

/** Your handle in a league — the platform owner name, never the team's nickname. */
function identityOf(team: { ownerName?: string | null; teamName?: string | null } | null): string | null {
  const owner = team?.ownerName?.trim()
  if (owner && owner.toLowerCase() !== 'unknown') return owner
  const name = team?.teamName?.trim()
  if (name && name.toLowerCase() !== 'unknown') return name
  return null
}

/**
 * Where a league is in its year.
 *
 * ⚠ `status` AND `lifecycleState` DISAGREE ON PRODUCTION ROWS — one league reads
 * `status: 'pre_draft'` beside `lifecycleState: 'in_season'`. `status` is written
 * by the platform import and `lifecycleState` by our own state machine, which has
 * never run for imported leagues, so the platform's word wins and ours is the
 * fallback. Picking the other way round labels 60 undrafted leagues "in season".
 */
function stageOf(row: Dash34LeagueRow): string | null {
  const raw = String(row.status ?? row.lifecycleState ?? '').toLowerCase().trim()
  return raw || null
}

/* ── Global reads, shared across users ───────────────────────────────────── */

/*
 * The injury feed, the next-40 games and the NFL fixture list are the three
 * reads in this loader that carry NO userId — every signed-in home in the same
 * sports asks the exact same three queries. They are shared through
 * `unstable_cache` (60s revalidate, keyed by the sorted sports list) so sixty
 * concurrent home loads cost three queries, not one hundred and eighty. The
 * user-scoped reads (teams, rosters, players) are deliberately NOT cached.
 *
 * ⚠ `unstable_cache` SERIALISES THROUGH JSON, so a Date column comes back as
 * an ISO STRING on a cache hit but as a Date on a miss. Each cached reader
 * therefore stores ISO strings explicitly and its wrapper revives them, so
 * `getDash34Data` sees real Dates on both paths.
 *
 * ⚠ THE CLOCK INSIDE THE CACHED READ IS ITS OWN. `now` cannot be part of the
 * cache key — a millisecond timestamp would defeat the cache — so each query
 * filters on its own `new Date()` and the wrapper re-filters against the
 * caller's `now`, dropping games that started inside the revalidation window.
 */

const readNextGamesCached = unstable_cache(
  async (sports: string[]) => {
    const rows = await prisma.sportsGame
      .findMany({
        where: { sport: { in: sports }, startTime: { gte: new Date() } },
        orderBy: { startTime: 'asc' },
        /*
         * 200, not 40: college games outside the Top 25 are filtered out below (readNextGames), and a
         * Saturday NCAAF slate alone is 50+ fixtures — 40 could all be unranked and leave the first
         * kickoff with nothing to name. Shared by every user for 60s, so the wider read is cheap.
         */
        take: 200,
        select: {
          sport: true,
          startTime: true,
          week: true,
          season: true,
          homeTeam: true,
          awayTeam: true,
          /*
           * Which slate `week` counts within — "pre" | "regular" | "post", or
           * null meaning "no source has said", never "regular". Selected
           * explicitly (this model is never read with a bare findMany — the
           * column reached production before every deployed client knew it,
           * and a bare read 500s in that window). See
           * prisma/migrations/20260820200000_sports_game_season_type.
           */
          seasonType: true,
        },
      })
    /*
     * ⚠ NO `.catch` INSIDE A CACHED FUNCTION. Whatever this returns, `unstable_cache` stores for 60s,
     * so a swallowed failure became a cached "no games" served to every user for a minute — and to
     * the portfolio summary (lib/core-app/homePortfolioSummary.ts) for its whole TTL. A rejection is
     * not cached; the caller below falls back and reports it (`Dash34Options.onReadError`).
     */
    return rows.map((g) => ({ ...g, startTime: g.startTime ? g.startTime.toISOString() : null }))
  },
  ['dash34-next-games'],
  { revalidate: 60 },
)

async function readNextGames(sports: string[], now: Date, options: Dash34Options = {}, userId: string | null = null) {
  const rows = await readNextGamesCached([...sports].sort()).catch(fellBack(options, 'next-games', []))
  /*
   * ⚠ COLLEGE: THE TOP 25 PLUS YOUR TEAMS (founder, 2026-10-08). "First kickoff" and the next-24h
   * list named Sam Houston at Liberty over Bucs–Cowboys because an unranked Thursday game kicked off
   * first. Same rule and rank book as /core/live (lib/live/collegeTop25.ts); fails open with no poll.
   */
  const top25 = new Map(
    await Promise.all(
      sports.filter((s) => isTop25Sport(s)).map(async (s) => {
        const [book, follows] = await Promise.all([
          readRankBook(s).catch(() => null),
          readFollowedTeams(userId, s).catch(() => []),
        ])
        return [s.toUpperCase(), { book, follows, known: pollIsKnown(book, []) }] as const
      }),
    ),
  )
  return rows
    .map((g) => ({ ...g, startTime: g.startTime ? new Date(g.startTime) : null }))
    .filter((g) => g.startTime != null && g.startTime.getTime() >= now.getTime())
    .filter((g) => {
      const t = top25.get(String(g.sport ?? '').toUpperCase())
      if (!t) return true
      const side = (team: string | null) => ({ abbrev: team, name: team, rank: null })
      return showCollegeGame({ home: side(g.homeTeam), away: side(g.awayTeam) }, t.book, t.follows, t.known)
    })
}

/**
 * Market value and rank for a set of players, newest capture per player.
 *
 * ⚠ THIS IS THE FIX FOR "IT SHOULDN'T BE RANDOM". The book used to order by
 * how many of your lineups a player sat in, then how many leagues held him,
 * then ALPHABETICALLY — so a deep-bench IR stash rostered in thirty leagues
 * outranked a starting RB1 rostered in seven, and ties were broken by name.
 * Nothing in that ordering knew a first-round back from a waiver flier.
 * `overallRank` does, and it is cross-positional, so an RB and a WR can be
 * compared at all.
 *
 * ⚠ FANTASYCALC ONLY, DELIBERATELY. The other ingested source is
 * FantasyPros-derived and carries a licence restriction this product cannot
 * meet — the same boundary lib/core-app/trades.ts draws and documents.
 *
 * ⚠ AND THE PRICE IS NOT YOUR LEAGUE'S PRICE. It is captured at 12 teams and
 * full PPR, varying only dynasty/redraft and 1QB/superflex, so it is not
 * adjusted for TE premium or your scoring. The card says so rather than
 * implying a number tuned to a league it never saw. NFL only: FantasyCalc
 * prices no other sport, and a missing row renders NOTHING — never a zero,
 * never a last-place rank, because "no data" and "worthless" must not look
 * alike.
 *
 * Cached like the injury feed: the answer is identical for every user, so
 * concurrent home loads share one read.
 */
const readPlayerValuesCached = unstable_cache(
  async (sleeperIds: string[], format: string, qbFormat: string) => {
    if (sleeperIds.length === 0) return []
    /*
     * Newest row per id only. The old read returned every dated snapshot, and this function's
     * result is what `unstable_cache` STORES — so the cache entry grew by a day's rows daily too.
     */
    const rows = await loadLatestPlayerValueSnapshots({
      sleeperIds,
      source: 'FANTASYCALC',
      format,
      qbFormat,
    })
    // No `.catch` here — see the note in `readNextGamesCached`.
    return rows.map((r) => ({
      sleeperId: r.sleeperId,
      value: r.value,
      overallRank: r.overallRank,
      positionRank: r.positionRank,
      capturedAt: r.capturedAt.toISOString(),
    }))
  },
  ['dash34-player-values'],
  { revalidate: 60 },
)

export type PlayerValueRead = {
  value: number
  overallRank: number | null
  positionRank: number | null
  capturedAt: string
}

/** Newest capture per player. Rows arrive newest-first, so first wins. */
async function readPlayerValues(
  sleeperIds: string[],
  format: 'DYNASTY' | 'REDRAFT',
  qbFormat: 'ONE_QB' | 'SUPERFLEX',
  options: Dash34Options = {},
): Promise<Map<string, PlayerValueRead>> {
  const out = new Map<string, PlayerValueRead>()
  const rows = await readPlayerValuesCached([...sleeperIds].sort(), format, qbFormat).catch(
    fellBack(options, 'player-values', []),
  )
  for (const r of rows) {
    if (!out.has(r.sleeperId)) {
      out.set(r.sleeperId, {
        value: r.value,
        overallRank: r.overallRank,
        positionRank: r.positionRank,
        capturedAt: r.capturedAt,
      })
    }
  }
  return out
}

const readInjuryFeedCached = unstable_cache(
  async (sports: string[]) => {
    const rows = await prisma.sportsInjury
      .findMany({
        /*
         * ⚠ `expiresAt` IS THE WRITER'S OWN FRESHNESS CONTRACT — every ingest
         * (lib/injuries/rollingInsightsInjuries.ts) stamps it, and retiring a
         * feed is done by expiring its rows. Reading past it resurrects rows a
         * writer has already declared dead.
         */
        where: { sport: { in: sports }, expiresAt: { gt: new Date() } },
        orderBy: { fetchedAt: 'desc' },
        take: 4000,
        /*
         * ⚠ `date` IS THE REPORT'S OWN TIMESTAMP; `fetchedAt` IS WHEN WE POLLED.
         * The card says "reported 30 min ago", which is a claim about the report,
         * so it reads `date` and shows nothing when `date` is null rather than
         * silently substituting the poll time — those are two different facts and
         * only one of them answers "is this news".
         */
        /*
         * `position` and `team` are selected only to DISAMBIGUATE a shared
         * name — two athletes called Josh Allen are told apart by them, and
         * without them the matcher can only refuse. Neither is rendered.
         */
        select: {
          playerName: true,
          status: true,
          description: true,
          date: true,
          position: true,
          team: true,
        },
      })
    // No `.catch` here — see the note in `readNextGamesCached`.
    return rows.map((i) => ({ ...i, date: i.date ? i.date.toISOString() : null }))
  },
  ['dash34-injury-feed'],
  { revalidate: 60 },
)

async function readInjuryFeed(sports: string[], options: Dash34Options = {}) {
  const rows = await readInjuryFeedCached([...sports].sort()).catch(fellBack(options, 'injury-feed', []))
  return rows.map((i) => ({ ...i, date: i.date ? new Date(i.date) : null }))
}

const readNflFixturesCached = unstable_cache(
  async () => {
    const rows = await prisma.sportsGame
      .findMany({
        where: { sport: 'NFL', startTime: { gte: new Date() } },
        orderBy: { startTime: 'asc' },
        take: 200,
        // `week` so a lineup can be paired with ITS week's game — see `lineupWeekFixtures.ts`.
        select: { startTime: true, homeTeam: true, awayTeam: true, week: true },
      })
    // No `.catch` here — see the note in `readNextGamesCached`.
    return rows.map((g) => ({ ...g, startTime: g.startTime ? g.startTime.toISOString() : null }))
  },
  ['dash34-nfl-fixtures'],
  { revalidate: 60 },
)

async function readNflFixtures(now: Date, options: Dash34Options = {}) {
  const rows = await readNflFixturesCached().catch(fellBack(options, 'nfl-fixtures', []))
  return rows
    .map((g) => ({ ...g, startTime: g.startTime ? new Date(g.startTime) : null }))
    .filter((g) => g.startTime != null && g.startTime.getTime() >= now.getTime())
}

/* ── The loader ──────────────────────────────────────────────────────────── */

/** The reads `getDash34Data` degrades on — a failure in any of them yields an emptier result, not an error. */
export type Dash34Read =
  | 'teams'
  | 'rosters'
  | 'players'
  | 'next-games'
  | 'injury-feed'
  | 'nfl-fixtures'
  | 'player-values'

export type Dash34Options = {
  /**
   * Told about every read that FAILED and fell back to empty.
   *
   * ⚠ THE RESULT STILL LOOKS COMPLETE. Every read degrades to `[]`, so a failed roster read renders
   * as "no empty slots" and a failed injury read as "nobody hurt" — plausible values, which is fine
   * for the one render that shows them and wrong for anything that KEEPS them. The portfolio summary
   * uses this to refuse to cache such a result; a live render can ignore it.
   */
  onReadError?: (read: Dash34Read, error: unknown) => void
}

function fellBack<T>(options: Dash34Options, read: Dash34Read, fallback: T): (error: unknown) => T {
  return (error) => {
    try {
      options.onReadError?.(read, error)
    } catch {
      // A reporter must never turn a degraded read into a failed render.
    }
    return fallback
  }
}

/** How many Sleeper leagues the live lineup check reads at once. */
const LIVE_SLEEPER_LEAGUE_BOUND = 8

/** Moved to lib/concurrency/mapWithConcurrency.ts; re-exported so existing importers keep working. */
export { mapWithConcurrency }

export async function getDash34Data(
  userId: string,
  leagueRows: Dash34LeagueRow[],
  now: Date = new Date(),
  options: Dash34Options = {},
): Promise<Dash34Result> {
  const timing = teamLoadTiming('core-summary')
  try {
    return await loadDash34Data(userId, leagueRows, now, options, timing)
  } finally {
    timing.finish()
  }
}

async function loadDash34Data(
  userId: string,
  leagueRows: Dash34LeagueRow[],
  now: Date,
  options: Dash34Options,
  timing: ReturnType<typeof teamLoadTiming>,
): Promise<Dash34Result> {
  /*
   * Historical board rows out of the list first, before anything expensive keys
   * off them. These are the 543-row tail; fanning roster and injury reads across
   * them would be the same fan-out that took production Postgres to a 53200 OOM.
   */
  const active = leagueRows.filter((l) => l.hasUnifiedRecord !== false)
  const legacyCount = leagueRows.length - active.length

  if (active.length === 0) {
    return {
      firstLock: null,
      today: null,
      next24: null,
      leagues: [],
      quiet: null,
      totalLeagues: 0,
      brief: null,
      book: null,
      valueBasis: null,
      legacyCount,
      weekLabel: null,
    }
  }

  const activeIds = active.map((l) => l.id)
  const sports = [...new Set(active.map((l) => String(l.sport ?? 'NFL').toUpperCase()))]

  // These reads do not depend on a claimed team or a provider response.
  // Start the shared feeds now, keeping their existing fallback and cache rules.
  const injuryRowsPromise = timing.read('injuries', () => readInjuryFeed(sports, options))
  const nflFixturesPromise = timing.read('schedule', () =>
    sports.includes('NFL') ? readNflFixtures(now, options) : Promise.resolve([]))
  const teamsRead = timing.read('league', () => prisma.leagueTeam.findMany({
    where: { claimedByUserId: userId, leagueId: { in: activeIds } },
    select: {
      leagueId: true, id: true, teamName: true, ownerName: true,
      platformUserId: true, externalId: true, isCommissioner: true, isCoCommissioner: true,
    },
  }).catch(fellBack(options, 'teams', [])))
  const contextRead = Promise.all([
    readNextGames(sports, now, options, userId),
    Promise.all(sports.filter(s => s !== 'SOCCER').map(s => readInjurySyncFreshness(s))),
    timing.read('format', () => prisma.league.findMany({
      where: { id: { in: activeIds } },
      select: { id: true, platform: true, bestBallMode: true, guillotineMode: true, leagueVariant: true, settings: true },
    }).catch(() => [])),
    prisma.guillotineRosterState.findMany({
      where: { leagueId: { in: activeIds }, choppedAt: { not: null } },
      select: { leagueId: true, rosterId: true },
    }).catch(() => []),
  ])
  // Ownership alone gates roster reads. Let the bounded provider pool work while
  // unrelated league context loads. Observe early rejection until the join below,
  // which still propagates the original failure.
  void contextRead.catch(() => {})
  const teams = await teamsRead
  const teamByLeague = new Map(teams.map((t) => [t.leagueId, t]))
  /*
   * ⚠ ROSTERS ARE MATCHED PER LEAGUE, NOT AGAINST ONE GLOBAL CANDIDATE LIST.
   * `LeagueTeam.externalId` holds values like "4" — a global `platformUserId IN
   * (...)` would happily match a stranger's roster in a different league and
   * report their injuries as yours. One OR clause per league keeps the pairing
   * intact and still costs a single query.
   *
   * All three candidates are needed: matching on platformUserId and externalId
   * alone found a roster for 38 of 106 claimed teams, because `Roster.platformUserId`
   * sometimes holds our own User uuid. Same predicate as myTeam.ts and portfolio.ts.
   */
  const rosterOr = teams.map((t) => ({
    leagueId: t.leagueId,
    platformUserId: {
      in: [t.platformUserId, t.externalId, userId].filter((v): v is string => Boolean(v)),
    },
  }))

  const sleeperLeagues = active.filter((l) => String(l.platform).toLowerCase() === 'sleeper')
  const [storedRosters, eliminatedRows, liveRosters, context] = await Promise.all([
    timing.read('roster', () => rosterOr.length
      ? prisma.roster.findMany({
          where: { OR: rosterOr },
          /*
           * Newest first, because `rosterByLeague` keeps the FIRST roster per league. A re-import can
           * leave a stale second roster for the same team under another owner id (ESPN `565010384`:
           * one frozen since 2026-09-17 still listing 15 players beside the emptied current one), and
           * unordered it could win — flagging "Fix lineup" on a team knocked out weeks ago.
           */
          orderBy: { updatedAt: 'desc' },
          select: { id: true, leagueId: true, playerData: true },
        }).catch(fellBack(options, 'rosters', []))
      : Promise.resolve([])),
    timing.read('elimination', () => prisma.guillotineElimination.findMany({
      where: { leagueId: { in: activeIds }, eliminatedOwnerId: { in: [userId, ...teams.map(t => t.platformUserId).filter((id): id is string => Boolean(id))] } },
      select: { leagueId: true, season: { select: { season: true } } },
    }).catch(() => [])),
    timing.read('provider', async () => {
      /*
       * Keep the eight-league bound and authoritative current lineup checks.
       *
       * ⚠ A POOL, NOT BATCHES (2026-11-22). This ran eight leagues, waited for ALL eight, then
       * started the next eight — so every batch cost its slowest league, and on a 90-league account
       * the step took 6.6s. Now a league starts the moment any running one finishes. Still at most
       * eight at once; results keep the league order the batches gave.
       */
      const found = await mapWithConcurrency(sleeperLeagues, LIVE_SLEEPER_LEAGUE_BOUND, async (l) => {
        const team = teamByLeague.get(l.id)
        const sourceId = l.platformLeagueId ?? l.sleeperLeagueId
        if (!team || !sourceId) return null
        const playerData = await currentSleeperRoster(sourceId, team)
        return playerData ? { leagueId: l.id, playerData } : null
      })
      return found.flatMap((row) => (row ? [row] : []))
    }),
    contextRead,
  ])
  const [nextGames, injuryChecks, formatRows, chopped] = context
  const formatByLeague = new Map(formatRows.map(l => [l.id, l]))
  const platformByLeague = new Map(active.map((l) => [l.id, formatByLeague.get(l.id)?.platform ?? l.platform]))
  // A native league of another sport holds Rolling Insights ids, never Sleeper ids (rosterIdSpace.ts).
  const sportByLeague = new Map(active.map((l) => [l.id, l.sport]))
  const choppedTeams = new Set(chopped.map(r => `${r.leagueId}:${r.rosterId}`))
  const sleeperIds = new Set(sleeperLeagues.map((l) => l.id))
  // In Sleeper ids: an ESPN roster translated (ESPN 12483 is Stafford, Sleeper 12483 Jack Bech), any
  // other foreign one emptied. One read covers every ESPN league.
  const rosters = await timing.read('identities', () => sleeperReadableRosters(
    [...storedRosters.filter((r) => !sleeperIds.has(r.leagueId)), ...liveRosters],
    (r) => platformByLeague.get(r.leagueId),
    (r) => sportByLeague.get(r.leagueId),
  ))

  /**
   * leagueId → the roster, split by slot.
   *
   * ⚠ ALL FOUR SETS ARE KEPT, AND THREE OF THEM USED TO BE THROWN AWAY. The
   * first cut collapsed everything into `all` + `starters`, so the book could
   * say "starting in 4" and nothing else — a manager looking at an injured
   * player across 61 leagues cannot act on that. "Starter in 3, bench in 5, IR
   * in 1" is the sentence, and reserve/taxi were already parsed to build `all`.
   */
  const rosterByLeague = new Map<
    string,
    {
      all: string[]
      starters: Set<string>
      reserve: Set<string>
      taxi: Set<string>
      /** Starting slots Sleeper holds no player for — a guaranteed zero. */
      emptyStarters: number
      orderedStarters: string[]
      /** Which spot each starter holds, for a platform that sends no list of spots (ESPN). */
      starterSlotById?: unknown
      verification: LineupVerification | null
      leagueStatus?: string
      bestBall: boolean
      waiversEnabled: boolean | null
      eliminated: boolean
    }
  >()
  const everyPlayerId = new Set<string>()
  for (const r of rosters) {
    // A Fleaflicker/MFL/Fantrax/Yahoo id collides with a real Sleeper id: that roster names nobody.
    const pd = (r.playerData ?? {}) as Record<string, unknown>
    const starters = asIds(pd.starters)
    const reserve = asIds(pd.reserve)
    const taxi = asIds(pd.taxi)
    const all = [...new Set([...asIds(pd.players), ...starters, ...reserve, ...taxi])]
    // First roster wins — a league should only produce one for a given user, and
    // overwriting on a duplicate would silently pick an arbitrary one.
    if (!rosterByLeague.has(r.leagueId)) {
      rosterByLeague.set(r.leagueId, {
        all,
        starters: new Set(starters),
        reserve: new Set(reserve),
        taxi: new Set(taxi),
        emptyStarters: countEmptySlots(pd.starters),
        orderedStarters: Array.isArray(pd.starters) ? pd.starters.map(String) : [],
        starterSlotById: pd.starter_slot_by_id,
        verification: (pd.verification as LineupVerification | undefined) ?? null,
        leagueStatus: typeof pd.leagueStatus === 'string' ? pd.leagueStatus : undefined,
        bestBall: pd.bestBall === true,
        waiversEnabled: typeof pd.waiversEnabled === 'boolean' ? pd.waiversEnabled : null,
        eliminated: pd.eliminated === true,
      })
    }
    for (const id of all) everyPlayerId.add(id)
  }

  const playerIds = [...everyPlayerId]
  /*
   * 🛑 EACH ID IN ITS OWN LEAGUE'S SPORT. Sleeper reuses ids across sports — NFL 1466 Travis Kelce,
   * NBA 1466 JaVale McGee — so one `sleeperId IN (...)` over a user's NFL and NBA rosters returns
   * both people per id. One arm per sport; an id rostered in both is refused by the composer.
   * (A league with no sport is NFL, as everywhere else in this file — `String(l.sport ?? 'NFL')`.)
   */
  const playerWhere = sleeperIdsBySportWhere(
    [...rosterByLeague].map(([leagueId, roster]) => [String(sportByLeague.get(leagueId) ?? 'NFL'), roster.all] as const),
  )

  const [playerRows, injuryRows, nflFixtures] = await Promise.all([
    timing.read('players', () => playerIds.length
      ? prisma.sportsPlayer
          .findMany({
            where: playerWhere,
            /*
             * `sport` is selected only to gate the kickoff join below. Club codes
             * are NOT unique across sports — ATL, CHI, DET, MIA and PHI are all
             * both an NFL and an NBA club — so joining a player's code straight
             * into `lib/team-abbrev.ts` (which is an NFL table) would tell an NBA
             * owner their Hawks forward kicks off with the Falcons.
             */
            select: {
              sleeperId: true,
              name: true,
              position: true,
              team: true,
              sport: true,
              imageUrl: true,
              // Identify the authoritative Sleeper row; see `composePlayerIdentities`.
              source: true,
              fetchedAt: true,
            },
          })
          .catch(fellBack(options, 'players', []))
      : Promise.resolve([])),
    /*
     * The injury feed — filtered to unexpired rows in SQL and shared through
     * the 60s cache above. The 45-day report-age gate is applied below in the
     * loader, where the brief, the chips, the urgent counts and the book all
     * inherit it at once.
     */
    injuryRowsPromise,
    /*
     * Next kickoff per NFL club, for "when does this player actually play".
     *
     * Read unconditionally when an NFL league is in play rather than after the
     * book is built, so it stays inside this one Promise.all instead of adding a
     * serial round-trip to the home page's critical path. 200 rows is roughly
     * eight days of fixtures — production carries the same game from two sources
     * (one row with `week`, one without), so the raw count overstates the number
     * of distinct games by about half and the map takes first-seen per club.
     * Global — shared through the 60s cache above.
     */
    nflFixturesPromise,
  ])

  /**
   * Full club name → its next kickoff. `SportsGame` stores "Atlanta Falcons"
   * while `SportsPlayer.team` stores "ATL", which is why this is keyed on the
   * long form and the lookup runs the short form through `getTeamInfo` first.
   * Ascending order means the first row seen for a club IS its next game.
   */
  const nextKickoffByClub = new Map<string, Date>()
  for (const g of nflFixtures) {
    if (!g.startTime) continue
    for (const club of [g.homeTeam, g.awayTeam]) {
      const key = club?.trim().toLowerCase()
      if (!key || nextKickoffByClub.has(key)) continue
      nextKickoffByClub.set(key, g.startTime)
    }
  }

  /** The fixture-table key for an NFL club code, or null when we cannot resolve it. */
  function nflClubKey(sport: string | null, team: string | null): string | null {
    if (String(sport ?? '').toUpperCase() !== 'NFL') return null
    const info = getTeamInfo(team)
    // getTeamInfo returns null for anything outside the 32-club table, so free
    // agents and unrecognised codes fall out here rather than matching loosely.
    return info ? clubKey(info.fullName) : null
  }

  /** Next kickoff for an NFL club code, or null when we cannot resolve it. */
  function kickoffFor(sport: string | null, team: string | null): Date | null {
    const key = nflClubKey(sport, team)
    return key ? nextKickoffByClub.get(key) ?? null : null
  }

  /*
   * 🛑 A LINEUP IS A WEEK'S LINEUP, AND ITS STARTER'S "NEXT KICKOFF" MAY BE NEXT WEEK'S. See
   * `lineupWeekFixtures.ts`: on the Monday of week 3 a starter whose club played Sunday was raised
   * as an urgent "cannot play · kicks off in 6d" — a settled slot, alerted against week 4's game.
   * `startsThisWeek` answers whether the slot can still change; `unknown` keeps the old behaviour
   * rather than hiding an alert on the strength of missing data.
   */
  const fixturesByWeek = indexFixturesByWeek(nflFixtures)
  /*
   * Only Sleeper says which week its lineup is for. ESPN, Yahoo, MFL and AllFantasy lineups came with none, so none of
   * their games could be read as over: a starter who was out on Thursday was still "replace him" on Friday. Theirs is
   * the week of the next game on the schedule, which is the week every one of those platforms is playing.
   */
  const scheduleWeek = nflFixtures.find((g) => g.week != null)?.week ?? null
  function starterWeek(sport: string | null, team: string | null, week: number | null | undefined) {
    return weekVerdict(fixturesByWeek, nflClubKey(sport, team), week ?? scheduleWeek)
  }

  /*
   * ⚠ `sleeperId` IS NOT UNIQUE IN `SportsPlayer` — 501 distinct roster ids
   * resolved to 1,231 rows. The count of *players* is taken from the id set
   * rather than from the row count, which would have overstated every exposure
   * figure on this screen by roughly 2.5×.
   *
   * ⚠ AND THE DUPLICATES ARE NOT "NEAR-IDENTICAL RECORDS", WHICH IS WHAT THIS
   * COMMENT USED TO SAY. They are one athlete as four vendors describe him, and
   * they disagree about the fields this screen renders: `rolling_insights`
   * stores a BARE FILENAME where a headshot URL belongs, `thesportsdb` spells
   * the position and club out in full, and only the `sleeper` row carries a
   * usable CDN headshot beside a code. `findMany` has no `orderBy`, so "first
   * wins" was a coin toss — and the losing side of it renders as a grey initial
   * in the triage rail, or as a BROKEN IMAGE, because a bare filename is truthy
   * and went straight into `<img src>`.
   *
   * Composed field by field instead. Same fix, same module, as `/core/matchup`
   * and `/core/my-team`; see `composePlayerIdentities` for the measurement.
   */
  const composedById = composePlayerIdentities(playerRows)
  const playerById = new Map<
    string,
    {
      name: string
      position: string | null
      team: string | null
      sport: string | null
      imageUrl: string | null
    }
  >()
  for (const [sleeperId, p] of composedById) {
    playerById.set(sleeperId, {
      /*
       * `SportsPlayer.name` is non-nullable, so this is unreachable in practice —
       * but `name` is a `string` every consumer renders and sorts on, and a blank
       * one would read as a rendering fault rather than a missing row.
       */
      name: p.name ?? `Unnamed player ${sleeperId}`,
      position: p.position,
      team: p.team,
      sport: p.sport,
      imageUrl: p.imageUrl,
    })
  }

  /*
   * ⚠ THE JOIN THAT CAN MAKE A PLAYER VANISH. `SportsInjury` carries no usable
   * player id, so a designation is bound to a roster player by NAME. The first
   * cut lowercased both sides and took the first hit, which fails two ways:
   * a suffix or punctuation difference drops the player out of the book
   * entirely — silently, because a miss is indistinguishable from healthy —
   * and two athletes sharing a name get each other's injury.
   *
   * `resolveVerifiedMatch` is the repo's canonical matcher (the one
   * lib/injuries/injuryReadPort.ts uses): it verifies a shared name against
   * position and club, and REFUSES rather than guessing when it still cannot
   * tell them apart — the QB-Josh-Allen-versus-LB-Josh-Allen case. Refusals
   * are collected and stated in the coverage list instead of disappearing.
   *
   * Only the MATCHING moves here. The feed read stays the shared, cached,
   * user-independent query it was, so sixty concurrent home loads still cost
   * one read rather than sixty.
   */
  /*
   * ⚠ THE TEAM SIDE OF THIS INDEX IS FOLDED, BECAUSE `SportsInjury.team` HOLDS
   * TWO VOCABULARIES IN ONE COLUMN. Measured on production 2026-08-30: of 6,550
   * NFL rows, 3,013 store a code ("ARI") and 3,537 store the full name
   * ("Arizona Cardinals"). `resolveVerifiedMatch` compares teams with a bare
   * `trim().toUpperCase()`, so "ATL" and "ATLANTA FALCONS" never match.
   *
   * That matters more than it looks. Team narrowing only runs when a name has
   * several candidates — and 1,016 of 1,536 distinct NFL injury names do. When
   * the narrowing fails the result is `ambiguous`, which this loader treats as
   * "we hold nothing", so the player DROPS OUT of the injury book entirely.
   * A vocabulary mismatch does not show as a wrong badge; it shows as a healthy
   * player, which is the more expensive of the two.
   *
   * Folding here rather than in `verifiedNameMatch` on purpose: that module has
   * four other callers and no reason to know about an NFL club table. Both
   * sides of THIS join now speak codes — the player side via
   * `composePlayerIdentities`, which folds on the same NFL-only rule.
   *
   * Non-NFL rows are untouched: `normalizeTeamAbbrev` passes them through
   * upper-cased, which is exactly what the matcher's own `normalizeToken` was
   * going to do to them anyway.
   */
  /*
   * 🛑 ONE CANDIDATE PER (NAME, TEAM), NOT ONE PER ROW — AND THE STATUS COMES FROM THAT CANDIDATE.
   * Measured 2026-10-11, two defects in the read this replaced:
   *  - The index held every ROW, so one athlete reported by several feeds (ESPN writes a row per
   *    news item, plus RI and the live Sleeper fold) was several candidates. When two of them shared
   *    his position the matcher could not narrow to one and REFUSED — 77 live NFL names, among them
   *    DeVonta Smith (Out). A refusal reads as "no designation", so an Out starter looked healthy.
   *  - After verifying the athlete, the status was read from a map keyed by NAME alone, first row
   *    wins — so a verified Vikings WR Justin Jefferson could still be handed a Browns LB's status.
   * `createInjuryRowMatcher` collapses rows to one candidate per (name, team) with NFL teams folded
   * to codes (the vocabulary fold described above), and hands back that athlete's own rows.
   *
   * ⚠ AND THE NEWEST ROW DECIDES, HEALTHY INCLUDED. Rows arrive newest `fetchedAt` first. A healthy
   * newest row used to be skipped, so an older "Out" from another feed survived after the player was
   * cleared — the founder-reported false "Out" (2026-10-11) had exactly that shape available to it.
   */
  const matchInjury = createInjuryRowMatcher(
    injuryRows.filter((i) => Boolean(i.status)),
    'NFL',
  )
  const ambiguousInjuryNames = new Set<string>()

  function currentDesignation(
    rows: ReadonlyArray<(typeof injuryRows)[number]>,
  ): { status: string; description: string | null; reportedAt: Date | null } | null {
    for (const i of rows) {
      if (!i.status) continue
      if (HEALTHY.has(i.status.trim().toLowerCase())) return null
      /*
       * ⚠ THE FRESHNESS GATE LIVES HERE, IN THE LOADER, so the brief, the triage
       * chips, the urgent counts and the book all inherit it at once. A dated
       * report older than 45 days is last season's news unless the status itself
       * spans a season (IR, PUP, NFI, suspension — `isSeasonScoped`). A row with
       * no `date` cannot be judged stale and is kept: it already passed the
       * writer's own `expiresAt`, and dropping it would hide a designation on
       * the strength of a missing timestamp rather than a stale one. Kept rows
       * still carry `reportedAt`, so "reported 3w ago" renders exactly as before.
       */
      if (
        i.date != null &&
        now.getTime() - i.date.getTime() > STALE_REPORT_MS &&
        !isSeasonScoped(i.status)
      ) {
        continue
      }
      return { status: i.status, description: i.description, reportedAt: i.date }
    }
    return null
  }

  /** Designation for a roster id, or null when we hold none. Never "healthy". */
  function designationOf(playerId: string): {
    name: string
    position: string | null
    team: string | null
    sport: string | null
    status: string
    description: string | null
    reportedAt: Date | null
    imageUrl: string | null
  } | null {
    const p = playerById.get(playerId)
    if (!p) return null

    /*
     * Verified identity first. A refusal is recorded and treated as "we hold
     * nothing" — which is the honest answer, and never "healthy".
     */
    const hit = matchInjury({ name: p.name, position: p.position, team: p.team })
    if (hit && 'ambiguous' in hit) {
      ambiguousInjuryNames.add(p.name)
      return null
    }
    if (!hit) return null

    const inj = currentDesignation(hit.rows)
    if (!inj) return null
    return {
      name: p.name,
      position: p.position,
      team: p.team,
      sport: p.sport,
      status: inj.status,
      description: inj.description,
      reportedAt: inj.reportedAt,
      imageUrl: p.imageUrl ?? null,
    }
  }

  /* ── Per-league hurt counts, and the exposure book in the same pass ─────── */

  type BookEntry = {
    name: string
    imageUrl: string | null
    position: string | null
    team: string | null
    sport: string | null
    status: string
    description: string | null
    reportedAt: Date | null
    leagues: Set<string>
    /** The roster id that produced this entry — the join key for value. */
    sleeperId: string
    startingIn: number
    benchIn: number
    irIn: number
    taxiIn: number
    /** Rostered (not IR/taxi) in a best ball league, where the platform sets the lineup. */
    bestBallIn: number
    /** leagueId → the slot this player occupies there. */
    slotByLeague: Map<string, 'starter' | 'bench' | 'ir' | 'taxi'>
  }
  const book = new Map<string, BookEntry>()
  /**
   * ⚠ `startingUnavailable` IS A SEPARATE COUNT FROM `unavailable`, AND CONFLATING
   * THEM MADE EVERY ROW URGENT. The first cut tinted a row red when it had a
   * flagged starter AND anyone at all unavailable — including a benched player on
   * IR, which is the normal state of a dynasty roster. On the 61-league account
   * that lit all eight visible rows red at once, which is the same as lighting
   * none: the point of the tint is that it picks one league out of the list.
   */
  const hurtByLeague = new Map<
    string,
    {
      total: number
      starting: number
      unavailable: number
      startingUnavailable: number
      /**
       * The SOONEST kickoff among the starters counted in `startingUnavailable` — the instant
       * this league's flagged starter stops being fixable.
       *
       * ⚠ COUNTED HERE, IN THE SAME BRANCH AS THE COUNT IT BELONGS TO, AND NOT DERIVED LATER
       * FROM `book`. A book row carries the leagues that ROSTER the player and one kickoff for
       * all of them; which of those leagues START him lives in `slotByLeague`, which the
       * rendered row drops. Reading a kickoff off the book would therefore hand a league the
       * lock time of a player sitting on its BENCH — an earlier instant than the real one, on a
       * row whose whole claim is about a starter. Deriving it here means the count and the
       * instant can never describe different players.
       *
       * ⚠ NFL ONLY, because `kickoffFor` is (club codes collide across sports). Null everywhere
       * else, and null means "we hold no lock time", never "there is no deadline".
       */
      startingUnavailableKickoff: Date | null
    }
  >()

  /*
   * ⚠ BEST BALL IS DECIDED BEFORE THE BOOK, NOT AFTER IT. Sleeper fills `starters` in a best ball
   * league with the platform's auto lineup, and the book used to count those as "starting" — so a
   * best ball league put players in "Starters in doubt" that nobody can bench (founder-reported
   * 2026-10-08). The provider's live flag is one signal; `isBestBallLeagueRow` reads the column,
   * `leagueType` and the `settings.best_ball` flag imports actually carry.
   */
  /*
   * ⚠ WHICH LEAGUES YOU ARE OUT OF, DECIDED BEFORE THE BOOK (user report, 2026-11-08). The book below
   * is "Starters in doubt", and it counted every roster — so a team knocked out of a league still had
   * its injured starters listed there, and in Top decisions, as lineups to fix. A knocked-out team has
   * no lineup. The per-league signals that used to be read only further down are read here, once, and
   * used by both: the provider's flag, a recorded chop or elimination, a guillotine roster the chop has
   * emptied — and, for an IMPORTED guillotine league, which records none of those, the rail's own
   * score-based rule (importedChopInference.ts).
   */
  const choppedImported = await (async () => {
    const candidates: ChopCandidate[] = []
    for (const row of active) {
      const format = formatByLeague.get(row.id)
      const platform = platformByLeague.get(row.id)
      if (isNativePlatform(platform)) continue // native leagues record their chops; see choppedTeams
      const settings = format?.settings ?? row.settings
      /*
       * The imported-Guilly rule (importedGuillyHealth.ts): a commissioner's confirmation decides, ahead of
       * the `leagueType` column, which a later sync can guess back to "redraft". So a league someone marked
       * Guilly stays Guilly here even after its importer forgets.
       */
      if (importedGuillyFormat({ leagueType: row.leagueType ?? null, guillotineMode: format?.guillotineMode ?? null, settings }) == null) continue
      const team = teamByLeague.get(row.id)
      const seasonYear = Number(row.season)
      const currentWeek = leagueWeekFromSettings(settings)
      if (!row.platformLeagueId || !team?.externalId || !Number.isFinite(seasonYear) || currentWeek == null) continue
      candidates.push({ leagueId: row.id, platformLeagueId: row.platformLeagueId, seasonYear, currentWeek, rosterId: String(team.externalId) })
    }
    if (candidates.length === 0) return new Set<string>()
    const rows = await timing.read('elimination', () => prisma.weeklyMatchup.findMany({
      where: { OR: candidates.map((c) => ({ leagueId: c.platformLeagueId, seasonYear: c.seasonYear })) },
      select: { leagueId: true, seasonYear: true, week: true, rosterId: true, pointsFor: true },
    }).catch(() => []))
    return importedChoppedLeagues(candidates, rows)
  })()
  const eliminationByLeague = new Map<string, { eliminated: boolean; rosterEmpty: boolean }>()
  for (const row of active) {
    const team = teamByLeague.get(row.id) ?? null
    const roster = rosterByLeague.get(row.id)
    const format = formatByLeague.get(row.id)
    const storedRosterId = storedRosters.find(r => r.leagueId === row.id)?.id
    const eliminated = Boolean(roster?.eliminated) || [team?.externalId, team?.id, storedRosterId].some(id => id && choppedTeams.has(`${row.id}:${id}`))
      || eliminatedRows.some(r => r.leagueId === row.id && r.season.season === Number(row.season))
      || choppedImported.has(row.id)
    const rosterEmpty = !eliminated && (format?.guillotineMode === true || String(row.leagueType).toLowerCase() === 'guillotine' || format?.leagueVariant === 'guillotine') && roster != null && roster.all.length === 0
      && !isForeignIdSpace(platformByLeague.get(row.id), sportByLeague.get(row.id)) // a foreign roster reads empty because it was stripped, not chopped
    eliminationByLeague.set(row.id, { eliminated, rosterEmpty })
  }
  const outOfLeague = (leagueId: string) => {
    const e = eliminationByLeague.get(leagueId)
    return Boolean(e && (e.eliminated || e.rosterEmpty))
  }

  // Drafted for a season that has not begun: no lineup to fix yet, so none of its players are in doubt either.
  const upcoming = new Set(active.filter((l) => !lineupSeasonOpen(l, now)).map((l) => l.id))

  const leagueRowById = new Map(active.map((l) => [l.id, l]))
  const bestBallLeagues = new Set(
    [...rosterByLeague.keys()].filter((id) => {
      const f = formatByLeague.get(id)
      return rosterByLeague.get(id)?.bestBall === true || isBestBallLeagueRow({
        bestBallMode: f?.bestBallMode ?? null,
        leagueVariant: f?.leagueVariant ?? null,
        leagueType: leagueRowById.get(id)?.leagueType ?? null,
        settings: f?.settings,
      })
    }),
  )
  for (const id of bestBallLeagues) {
    const r = rosterByLeague.get(id)
    if (r) r.bestBall = true
  }

  for (const [leagueId, roster] of rosterByLeague) {
    // A league you are out of has no lineup, so none of its players are "in doubt" for you.
    if (outOfLeague(leagueId) || upcoming.has(leagueId)) continue
    const bestBallHere = bestBallLeagues.has(leagueId)
    let total = 0
    let starting = 0
    let unavailable = 0
    let startingUnavailable = 0
    let startingUnavailableKickoff: Date | null = null
    for (const pid of roster.all) {
      const d = designationOf(pid)
      if (!d) continue
      total++
      // In best ball the platform sets the lineup after the games; nobody there is "starting".
      const isStarter = !bestBallHere && roster.starters.has(pid)
      const thisWeek = isStarter ? starterWeek(d.sport, d.team, roster.verification?.week) : null
      // Once his game is over his spot is settled: it is not a starter to replace, and not one to check either.
      if (isStarter && thisWeek?.verdict !== 'done') starting++
      if (isUnavailable(d.status)) {
        unavailable++
        if (isStarter && thisWeek?.verdict !== 'done') {
          startingUnavailable++
          const kickoff = thisWeek?.verdict === 'plays' ? thisWeek.kickoff : kickoffFor(d.sport, d.team)
          if (kickoff && (!startingUnavailableKickoff || kickoff < startingUnavailableKickoff)) {
            startingUnavailableKickoff = kickoff
          }
        }
      }

      /*
       * One slot per player per league, decided once. Starter wins over
       * everything (a player listed both places is playing), then IR, then
       * taxi, then bench. A league whose roster we could not read contributes
       * no slot at all rather than a defaulted "bench".
       */
      const slot: 'starter' | 'bench' | 'ir' | 'taxi' = isStarter
        ? 'starter'
        : roster.reserve.has(pid)
          ? 'ir'
          : roster.taxi.has(pid)
            ? 'taxi'
            : 'bench'

      const key = d.name.trim().toLowerCase()
      /*
       * A best ball league's active players sit in no chosen slot, so the chip says nothing rather
       * than "bench": the count goes to `bestBallIn` instead. IR and taxi stay what they are.
       */
      const autoLineup = bestBallHere && slot === 'bench'
      const entry = book.get(key)
      if (entry) {
        entry.leagues.add(leagueId)
        if (!autoLineup) entry.slotByLeague.set(leagueId, slot)
        if (autoLineup) entry.bestBallIn++
        else if (slot === 'starter') entry.startingIn++
        else if (slot === 'ir') entry.irIn++
        else if (slot === 'taxi') entry.taxiIn++
        else entry.benchIn++
      } else {
        book.set(key, {
          name: d.name,
          imageUrl: d.imageUrl,
          position: d.position,
          team: d.team,
          sport: d.sport,
          status: d.status,
          description: d.description,
          reportedAt: d.reportedAt,
          leagues: new Set([leagueId]),
          sleeperId: pid,
          startingIn: slot === 'starter' ? 1 : 0,
          benchIn: slot === 'bench' && !autoLineup ? 1 : 0,
          irIn: slot === 'ir' ? 1 : 0,
          taxiIn: slot === 'taxi' ? 1 : 0,
          bestBallIn: autoLineup ? 1 : 0,
          slotByLeague: autoLineup ? new Map() : new Map([[leagueId, slot]]),
        })
      }
    }
    hurtByLeague.set(leagueId, {
      total,
      starting,
      unavailable,
      startingUnavailable,
      startingUnavailableKickoff,
    })
  }

  const NO_HURT = {
    total: 0,
    starting: 0,
    unavailable: 0,
    startingUnavailable: 0,
    startingUnavailableKickoff: null,
  }

  const currentWeek = [...rosterByLeague.values()].find(r => r.verification?.week != null)?.verification?.week
  const byeInfo = currentWeek ? await timing.read('bye', () => getByeWeeks({ sport: 'NFL', season: Number(active.find(l => String(l.sport ?? 'NFL').toUpperCase() === 'NFL')?.season ?? now.getUTCFullYear()),
    fromWeek: currentWeek, horizon: 0, playerTeams: new Map([...playerById].map(([id, p]) => [id, p.team])) }).catch(() => null)) : null
  const byePlayers = new Set(currentWeek ? byeInfo?.byWeek.get(currentWeek) ?? [] : [])

  /* ── The league list ───────────────────────────────────────────────────── */

  /** Best ball positions worth a glance, across every league — see bestBallDepth.ts. */
  const depthAlerts: Dash34DepthAlert[] = []

  const leagues: Dash34League[] = active.map((row) => {
    const team = teamByLeague.get(row.id) ?? null
    const hurt = hurtByLeague.get(row.id) ?? NO_HURT
    const roster = rosterByLeague.get(row.id)
    const told = roster?.leagueStatus ?? stageOf(row)
    // A draft still to come keeps its own word; anything else in a season that has not begun is waiting for it.
    const stage = upcoming.has(row.id) && !['pre_draft', 'setup', 'drafting'].includes(String(told ?? '')) ? 'upcoming' : told
    const format = formatByLeague.get(row.id)
    const bestBall = Boolean(roster?.bestBall) || isBestBallLeagueRow({
      bestBallMode: format?.bestBallMode ?? null,
      leagueVariant: format?.leagueVariant ?? null,
      leagueType: row.leagueType ?? null,
      settings: format?.settings,
    })
    if (roster) roster.bestBall = bestBall
    // Decided once, before the book (see `eliminationByLeague`).
    const eliminated = eliminationByLeague.get(row.id)?.eliminated === true
    const eliminationRosterEmpty = eliminationByLeague.get(row.id)?.rosterEmpty === true
    const eligibility = lineupActionability({
      stage: stage ?? 'unknown', eliminated: eliminated || eliminationRosterEmpty, bestBall,
      waiversEnabled: roster?.waiversEnabled, slots: roster?.verification?.slots,
      players: (roster?.all ?? []).map(id => ({ id, position: playerById.get(id)?.position ?? null,
        unavailable: Boolean(designationOf(id) && isUnavailable(designationOf(id)!.status)),
        inactive: roster!.reserve.has(id) || roster!.taxi.has(id), bye: byePlayers.has(id) })),
      emptyStarters: roster?.emptyStarters ?? 0, hurtStarters: hurt.startingUnavailable,
    })
    hurt.startingUnavailable = eligibility.hurtStarters
    if (bestBall && roster && !eliminated && !eliminationRosterEmpty
      && !['pre_draft', 'setup', 'drafting', 'upcoming', 'complete', 'completed', 'offseason'].includes(String(stage ?? ''))) {
      const slots = roster.verification?.slots ?? startingSeats(format?.settings, row.sport)
      for (const alert of bestBallDepthAlerts(slots, roster.all.map((id) => {
        const d = designationOf(id)
        return {
          name: d?.name ?? playerById.get(id)?.name ?? id,
          position: playerById.get(id)?.position ?? null,
          status: d?.status ?? null,
          unavailable: Boolean(d && isUnavailable(d.status)),
          inactive: roster.reserve.has(id) || roster.taxi.has(id),
        }
      }))) {
        depthAlerts.push({
          ...alert,
          leagueId: row.id,
          leagueName: leagueDisplayName(row.name),
          platform: String(row.platform ?? 'manual').toLowerCase(),
          href: `/core/my-team?league=${encodeURIComponent(row.id)}`,
          waiversHref: roster.waiversEnabled === false ? null : `/core/waivers?league=${encodeURIComponent(row.id)}`,
        })
      }
    }
    if (bestBall || eliminated || eliminationRosterEmpty || eligibility.emptyStarters === 0 && eligibility.hurtStarters === 0 && stage !== 'in_season') hurt.starting = 0
    const platform = String(row.platform ?? 'manual').toLowerCase()
    const commish = Boolean(row.isCommissioner || team?.isCommissioner || team?.isCoCommissioner)

    const chips: Dash34StateChip[] = []
    if (sleeperIds.has(row.id) && !rosterByLeague.has(row.id)) {
      chips.push({ label: 'LINEUP NOT VERIFIED', tone: 'warn' })
    }
    if (stage === 'drafting') chips.push({ label: 'DRAFTING', tone: 'live' })
    else if (stage === 'pre_draft' || stage === 'setup') chips.push({ label: 'PRE DRAFT', tone: 'warn' })
    else if (stage === 'complete' || stage === 'completed') chips.push({ label: 'SEASON OVER' })
    if (commish) chips.push({ label: 'YOU COMMISH', tone: 'good' })
    if (bestBall) chips.push({ label: eligibility.bestBallMissing.length ? 'BEST BALL · COVERAGE GAP' : 'BEST BALL · AUTO LINEUP', tone: eligibility.needsWaivers ? 'warn' : undefined })
    if (eliminated) chips.push({ label: 'ELIMINATED' })
    else if (eliminationRosterEmpty) chips.push({ label: 'NO ACTIVE ROSTER · CHECK ELIMINATION' })
    if (eligibility.hurtStarters > 0) {
      chips.push({
        label: `${eligibility.hurtStarters} STARTER${eligibility.hurtStarters === 1 ? '' : 'S'} OUT`,
        tone: 'bad',
      })
    } else if (hurt.starting > 0) {
      chips.push({
        label: `${hurt.starting} STARTER${hurt.starting === 1 ? '' : 'S'} FLAGGED`,
        tone: 'warn',
      })
    } else if (hurt.total > 0) {
      chips.push({ label: `${hurt.total} FLAGGED`, tone: 'warn' })
    }

    /*
     * The urgent tint is reserved for a STARTER WHO CANNOT PLAY. Questionable is a
     * risk to weigh, not an impossibility, and a hurt bench player changes nothing
     * about today — tinting either the same colour is how an urgency signal stops
     * meaning anything.
     */
    /*
     * ⚠ AN EMPTY SLOT OUTRANKS AN INJURED STARTER. A player ruled out MIGHT
     * still be active by Sunday; a slot with nobody in it is a guaranteed
     * zero, already decided. Both are 'urgent', and the brief names the empty
     * slots first for the same reason.
     */
    const emptyStarters = eligibility.emptyStarters
    const priority: Dash34League['priority'] =
      emptyStarters > 0 || eligibility.hurtStarters > 0 || eligibility.needsWaivers
        ? 'urgent'
        : stage === 'drafting'
          ? 'draft'
          : null

    const action =
      eligibility.needsWaivers ? { label: 'Review waivers', href: `/core/waivers?league=${encodeURIComponent(row.id)}` } : hurt.total > 0
        ? { label: 'See who is flagged', href: `/core/my-team?league=${encodeURIComponent(row.id)}` }
        : stage === 'drafting' || stage === 'pre_draft'
          ? { label: 'Draft HQ', href: `/core/draft-hq?league=${encodeURIComponent(row.id)}` }
          : { label: 'Open league', href: `/core?league=${encodeURIComponent(row.id)}` }

    return {
      id: row.id,
      name: leagueDisplayName(row.name),
      platform,
      imageUrl: imageOf(row),
      formatLabel: formatLabelOf(row),
      emptyStarters,
      hurtStarters: eligibility.hurtStarters,
      bestBallMissing: eligibility.bestBallMissing,
      needsWaivers: eligibility.needsWaivers,
      lineupVerification: rosterByLeague.get(row.id)?.verification ?? null,
      // A league you are out of has no lineup to flag (see `eliminationByLeague`).
      flaggedStarters: (eliminated || eliminationRosterEmpty || upcoming.has(row.id) ? [] : rosterByLeague.get(row.id)?.orderedStarters ?? []).flatMap((pid, index) => {
        const d = designationOf(pid)
        const settled = d && starterWeek(d.sport, d.team, rosterByLeague.get(row.id)?.verification?.week).verdict === 'done'
        return d && isUnavailable(d.status) && !settled ? [{ playerId: pid, name: d.name, status: d.status, slot: rosterByLeague.get(row.id)?.verification?.slots[index] ?? 'Starter', index }] : []
      }),
      /* The lock behind that count — see `startingUnavailableKickoff` above for why it is not
         read off `book`. Serialised because every other instant on this row is. */
      hurtStarterKickoffAt: hurt.startingUnavailableKickoff
        ? hurt.startingUnavailableKickoff.toISOString()
        : null,
      sport: row.sport ?? null,
      /*
       * ⚠ `ownerName` IS THE HANDLE; `teamName` IS THE TEAM. The handoff asks for
       * "your username in that league", and reading `teamName` first put "$20 SF",
       * "Free TEP" and "❌❌❌" on these rows — real team names, but not an
       * identity. Checked against production: the two differ on 51 of 68 claimed
       * teams, so this is not a distinction without a difference. "Unknown" is the
       * importer's placeholder for an unfilled seat and is treated as absent.
       */
      usernameInLeague: identityOf(team),
      chips,
      survival: {
        guillotine: isGuillotineLeague({
          guillotineMode: format?.guillotineMode ?? null,
          leagueVariant: format?.leagueVariant ?? null,
          leagueType: row.leagueType ?? null,
          settings: format?.settings ?? null,
        }),
        eliminated,
        inSeason: !['drafting', 'pre_draft', 'setup', 'upcoming', 'complete', 'completed'].includes(String(stage ?? '')),
      },
      stage: stage === 'drafting' ? 'drafting'
        : ['pre_draft', 'setup', 'upcoming'].includes(String(stage ?? '')) ? 'before'
        : ['complete', 'completed', 'offseason', 'renewal_pending'].includes(String(stage ?? '')) ? 'over' : 'season',
      isCommissioner: commish,
      // No `LeagueTeam` row on production carries a result, so there is no score
      // to show and no projection to show it against.
      score: null,
      matchupNote: rosterByLeague.has(row.id) ? 'No scores read yet'
        : sleeperIds.has(row.id) ? 'Current Sleeper lineup could not be verified' : 'No roster imported yet',
      projection: null,
      priority,
      href: action.href,
      actionLabel: action.label,
    }
  })

  /*
   * "Sorted by what needs you first" — and with no scores, records or deadlines
   * on file, the only real signals are an unavailable starter, a draft in
   * progress, and being the person accountable for the league.
   */
  function rank(l: Dash34League): number {
    const hurt = hurtByLeague.get(l.id) ?? NO_HURT
    if (l.priority === 'urgent') return 0
    if (l.priority === 'draft') return 1
    if (hurt.starting > 0) return 2
    if (hurt.total > 0) return 3
    if ((l.chips ?? []).some((c) => c.label === 'PRE DRAFT')) return 4
    if ((l.chips ?? []).some((c) => c.label === 'YOU COMMISH')) return 5
    return 6
  }

  const needs = leagues.filter((l) => rank(l) < 6).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  const quietLeagues = leagues.filter((l) => rank(l) >= 6).sort((a, b) => a.name.localeCompare(b.name))

  /*
   * The list is capped. This is the same lesson as the rail: at 60 leagues a
   * complete list is an inventory, and Portfolio is the screen for that. Anything
   * past the cap that still needs attention is counted into the tail row rather
   * than dropped.
   */
  const LIST_LIMIT = 8
  const shown = needs.slice(0, LIST_LIMIT)
  /*
   * ⚠ OVERFLOW IS NOT QUIET, AND FOLDING ONE INTO THE OTHER WAS A LIE. The first
   * cut added the two together and rendered "53 leagues are quiet — nothing needs
   * you." On that account nearly all 53 had a flagged player; they were pushed off
   * the list by the cap, not because nothing needed doing. Two counts, two
   * sentences.
   */
  const overflow = needs.length - shown.length

  const quiet =
    quietLeagues.length > 0
      ? {
          count: quietLeagues.length,
          sample:
            quietLeagues.length === 1
              ? `${quietLeagues[0].name} (${quietLeagues[0].platform.toUpperCase()}) is quiet`
              : null,
        }
      : null

  /* ── First kickoff ─────────────────────────────────────────────────────── */

  /*
   * The band's CTA. The handoff opens the source platform, which is the right
   * action when the band names one league — but this countdown is a league-wide
   * kickoff, so it points at the roster screen for the league at the top of the
   * list for that game's sport. Quiet leagues in the same sport remain valid
   * targets; without a matching league it falls back to Player Finder.
   */
  const nextGame = nextGames[0] ?? null
  const kickoffLeague = selectKickoffLeague(nextGame?.sport, [...needs, ...leagues])

  /*
   * Which slate the countdown's game belongs to. Production stores the same
   * game once per source (see the fixtures comment above), and the sources are
   * not equally informed: TheSportsDB rows carry `seasonType: null` while the
   * Rolling Insights / ESPN row for the SAME game states it — and which
   * duplicate sorts first is arbitrary. So slate and week are coalesced across
   * every fetched row describing the same game (same start instant, same two
   * clubs), taking a value only when the rows that state one agree. Silence or
   * disagreement yields null, and null renders NO slate label rather than a
   * guess — an unlabelled kickoff is ambiguous, but "Week 3" over the 27 Aug
   * preseason game reads as regular season and is wrong (founder-reported
   * 2026-08-24).
   */
  const clubPair = (g: { homeTeam: string | null; awayTeam: string | null }) =>
    [g.homeTeam ?? '', g.awayTeam ?? ''].map((c) => c.trim().toLowerCase()).sort().join('|')
  const nextStart = nextGame?.startTime ?? null
  const sameGameRows =
    nextGame && nextStart
      ? nextGames.filter(
          (g) => g.sport === nextGame.sport && g.startTime?.getTime() === nextStart.getTime() && clubPair(g) === clubPair(nextGame),
        )
      : []
  const statedSlates = [...new Set(sameGameRows.map((g) => g.seasonType).filter((s): s is string => Boolean(s)))]
  const nextGameSlate = statedSlates.length === 1 ? statedSlates[0] : null
  const statedWeeks = [...new Set(sameGameRows.map((g) => g.week).filter((w): w is number => w != null))]
  // The first row's own week wins when it has one; a sibling source's sole
  // stated week fills the gap; conflicting claims fill nothing.
  const nextGameWeek = nextGame ? (nextGame.week ?? (statedWeeks.length === 1 ? statedWeeks[0] : null)) : null
  const firstLock = nextGame?.startTime
    ? {
        countdown: formatCountdown(nextGame.startTime.getTime() - now.getTime()),
        countdownTo: nextGame.startTime.toISOString(),
        /*
         * ⚠ "FIRST KICKOFF", NOT "FIRST LOCK". The handoff labels this FIRST LOCK,
         * but a lineup lock is a per-league rule and we hold none — 0 of 98
         * leagues have ever been read. This is the first game we have a start time
         * for in a sport you play, which is a real deadline and a different claim.
         */
        countdownLabel: 'FIRST KICKOFF',
        kickoffLabel: [
          nextGame.sport,
          /*
           * The slate, when a source has stated it. "Week N" alone continues
           * to mean regular season; preseason and postseason are named
           * outright; an unknown slate adds nothing rather than guessing.
           */
          nextGameSlate === 'pre' ? 'Preseason' : nextGameSlate === 'post' ? 'Postseason' : null,
          nextGameWeek != null ? `Week ${nextGameWeek}` : null,
          /*
           * ⚠ THE INSTANT IS NOT IN THIS STRING ANY MORE. It was rendered as a
           * raw UTC stamp — on the one line a reader sets an alarm by, beside
           * bands that localise to the reader's own zone, so the same screen
           * printed a kickoff in three different zones. The instant already
           * travels as `countdownTo`; the card localises that after hydration,
           * because the server cannot know the reader's zone and a server
           * paint would be a hydration mismatch.
           */
        ]
          .filter(Boolean)
          .join(' · '),
        headline: `${nextGame.awayTeam} at ${nextGame.homeTeam}`,
        /*
         * Raw club names for the band's club marks, NFL only — names and codes
         * collide across sports and lib/team-abbrev.ts is an NFL table. A
         * non-NFL next game emits null and the headline text stands alone.
         */
        awayClub:
          String(nextGame.sport ?? '').toUpperCase() === 'NFL' ? (nextGame.awayTeam ?? null) : null,
        homeClub:
          String(nextGame.sport ?? '').toUpperCase() === 'NFL' ? (nextGame.homeTeam ?? null) : null,
        // No lineup reader exists, so there are no slot chips to show. An empty
        // array renders nothing rather than inventing "FLEX empty".
        slots: [],
        openHref: kickoffLeague
          ? `/core/my-team?league=${encodeURIComponent(kickoffLeague.id)}`
          : '/core/players',
        openLabel: kickoffLeague ? `Check ${kickoffLeague.name}` : 'Open Player Finder',
        /*
         * What the three English strings above were built from — the /core home says them in Spanish
         * at render (lib/core-app/homeBandsCopy.ts). The English is unchanged.
         */
        parts: {
          sport: nextGame.sport ?? null,
          slate: nextGameSlate === 'pre' ? ('pre' as const) : nextGameSlate === 'post' ? ('post' as const) : null,
          week: nextGameWeek,
          away: nextGame.awayTeam ?? null,
          home: nextGame.homeTeam ?? null,
          leagueName: kickoffLeague ? kickoffLeague.name : null,
        },
      }
    : null

  /* ── Next 24 hours ─────────────────────────────────────────────────────── */

  const horizon = now.getTime() + 24 * 3_600_000
  const next24 = nextGames
    .filter((g) => g.startTime && g.startTime.getTime() <= horizon)
    .slice(0, 5)
    .map((g) => ({
      text: `${g.awayTeam} at ${g.homeTeam}`,
      time: g.startTime!.toISOString(),
      tone: 'accent' as const,
    }))

  /* ── Moving your book ──────────────────────────────────────────────────── */

  /*
   * 34a shows six; the v2 exposure module lists them all, ordered by how many
   * leagues carry the player. One builder, one ordering — the cap is the only
   * difference, so it is a constant rather than two code paths.
   */
  /**
   * Who on YOUR OWN ROSTER could take the slot, in a given league — see `lineupCover.ts` for the
   * rules (the league's own slot template, flex and superflex chains, nobody whose game is over).
   *
   * ⚠ ZERO ADDITIONAL QUERIES, AND THAT IS WHY IT IS ROSTER-ONLY. Every roster is already in memory
   * from the single read above, every position is already resolved, the week's fixtures are already
   * indexed, and the market prices are fetched in the one values read below — so this is a filter,
   * not a fetch. Free agents are a different matter: answering "who is available in this league"
   * needs that league's full player pool plus a rostered-elsewhere exclusion, which is a per-league
   * scan. Doing that across 61 leagues on a page render is the exact fan-out that took production
   * Postgres down once already, so it stays behind a click — and a chain that only a free agent can
   * finish says so rather than naming one.
   *
   * 🛑 A PLAYER WHOSE WEEK IS OVER IS NOT COVER. Reported 2026-10-17: "swap in J.K. Dobbins" on a
   * Friday, with Dobbins's Thursday game already played — his slot was locked and the advice could
   * not be followed. `starterWeek(...) === 'done'` (already played, in progress, or on bye) removes
   * him; `unknown` keeps him, the same fail-open the injured-starter alerts use.
   */
  function coverFor(
    leagueId: string,
    injuredId: string,
    position: string | null,
    /** The lineup to fit into when it is not the roster's own (an empty spot gets a stand-in id), and who is already used. */
    { ordered, used }: { ordered?: string[]; used?: ReadonlySet<string> } = {},
  ): CoverOptions {
    const none: CoverOptions = { direct: [], chain: null }
    const roster = rosterByLeague.get(leagueId)
    if (!roster) return none
    const week = roster.verification?.week
    const injured = playerById.get(injuredId)
    // His own slot already settled: nothing to swap, whatever the bench holds.
    if (injured && starterWeek(injured.sport, injured.team, week).verdict === 'done') return none

    const candidate = (pid: string, canPlay: (p: { sport: string | null; team: string | null }) => boolean): CoverCandidate | null => {
      const p = playerById.get(pid)
      if (!p || !p.position) return null
      return {
        id: pid,
        name: p.name,
        position: p.position,
        rank: valueBySleeperId.get(pid)?.overallRank ?? null,
        points: pointsIn(leagueId, pid),
        canPlay: canPlay(p) && starterWeek(p.sport, p.team, week).verdict !== 'done',
      }
    }

    const bench: CoverCandidate[] = []
    const starters = new Map<string, CoverCandidate>()
    for (const pid of roster.all) {
      if (pid === injuredId || used?.has(pid) || roster.reserve.has(pid) || roster.taxi.has(pid)) continue
      if (roster.starters.has(pid)) {
        // A starter can slide over unless he is ruled out himself; a mild flag does not pin him.
        const c = candidate(pid, () => {
          const d = designationOf(pid)
          return !(d && isUnavailable(d.status))
        })
        if (c) starters.set(pid, c)
      } else {
        // A bench player who is himself flagged is not a replacement.
        const c = candidate(pid, () => !designationOf(pid))
        if (c) bench.push(c)
      }
    }

    return coverOptions({
      slots: roster.verification?.slots ?? null,
      orderedStarters: ordered ?? roster.orderedStarters,
      injuredId,
      injuredPosition: position,
      bench,
      starters,
    })
  }

  const BOOK_LIMIT = 40
  const totalActive = active.length

  /*
   * ONE price scale for a cross-league list. The book spans every league at
   * once, so it cannot use each league's own format — it picks the account's
   * dominant one and the card names it, rather than mixing dynasty and redraft
   * prices in a single ordering and calling the result a ranking.
   *
   * Superflex is not derivable here (it needs roster_positions, which this
   * loader does not read), so ONE_QB is assumed and said out loud.
   */
  const dynastyCount = active.filter((row) => Boolean(row.isDynasty)).length
  const valueFormat: 'DYNASTY' | 'REDRAFT' =
    dynastyCount * 2 >= totalActive ? 'DYNASTY' : 'REDRAFT'
  const bookEntries = [...book.values()]
  /*
   * The cover candidates are priced in the SAME read. They were not, and since a flagged player is
   * never cover, the healthy bench players being ordered were never in the book — so "best asset
   * first" silently fell back to alphabetical.
   */
  const coverIds = new Set<string>()
  const coverLeagues = new Set<string>()
  for (const b of bookEntries) {
    for (const [leagueId, slot] of b.slotByLeague) {
      if (slot !== 'starter') continue
      const r = rosterByLeague.get(leagueId)
      if (!r || r.bestBall) continue
      coverLeagues.add(leagueId)
      for (const pid of r.all) if (!r.starters.has(pid) && !r.reserve.has(pid) && !r.taxi.has(pid)) coverIds.add(pid)
    }
  }
  // An empty spot has nobody in the book, so its league's bench is priced here too.
  for (const l of leagues) {
    const r = (l.emptyStarters ?? 0) > 0 ? rosterByLeague.get(l.id) : undefined
    if (!r || r.bestBall) continue
    coverLeagues.add(l.id)
    for (const pid of r.all) if (!r.starters.has(pid) && !r.reserve.has(pid) && !r.taxi.has(pid)) coverIds.add(pid)
  }
  const weekLinesRead = timing.read('projections', () => readWeekLines(coverLeagues))
  const valueBySleeperId = await timing.read('values', () => readPlayerValues(
    [...new Set([...bookEntries.map((b) => b.sleeperId), ...coverIds])].filter(Boolean),
    valueFormat,
    'ONE_QB',
    options,
  ))
  /*
   * This week's projections, one shared read per NFL week. Ranking cover by a dynasty price answered
   * "who is worth more" when the card asks "who do I start Sunday".
   *
   * 🛑 THE SAME NUMBERS AS MY TEAM (2027-01-02). This read the provider's own line, and its generic points when the
   * league's rules could not score it, so the two pages named different players for one spot: +7.5 here for a linebacker
   * My Team had at 2.4. Now it is the line, the league's rules and the plan check My Team prices its lineup with
   * (`loadLeaguePlayerMetrics`). A player it has no number for has none here. A failed read leaves every candidate at
   * `points: null`, which falls back to the market order.
   */
  function weekKey(leagueId: string): string | null {
    const week = rosterByLeague.get(leagueId)?.verification?.week ?? scheduleWeek
    const season = Number(leagueRowById.get(leagueId)?.season)
    return week != null && Number.isInteger(season) ? `${season}:${week}` : null
  }
  async function readWeekLines(leagueIds: ReadonlySet<string>) {
    // The lines are NFL rows keyed by Sleeper id. A Sleeper NBA league's ids are another namespace and
    // match NFL strangers, so a non-NFL league's cover is never priced from them (market order instead).
    const keys = new Set([...leagueIds].flatMap((id) => (isKnownNonNflSport(sportByLeague.get(id)) ? [] : weekKey(id) ?? [])))
    const lines = new Map<string, Awaited<ReturnType<typeof loadAfNflWeek>>>()
    if (!keys.size) return { lines, afIntelligence: false }
    const [afIntelligence] = await Promise.all([
      viewerHasAfIntelligence(userId),
      ...[...keys].map(async (key) => {
        const [season, week] = key.split(':')
        const rows = await Promise.resolve().then(() => loadAfNflWeek({ season: season!, week: Number(week) })).catch(() => null)
        if (rows) lines.set(key, rows)
      }),
    ])
    return { lines, afIntelligence }
  }
  const { lines: weekLines, afIntelligence } = await weekLinesRead
  const scoringByLeague = new Map<string, Record<string, unknown> | null>()
  function weekPoints(leagueId: string, pid: string): number | null {
    if (isKnownNonNflSport(sportByLeague.get(leagueId))) return null
    const row = weekLines.get(weekKey(leagueId) ?? '')?.get(pid)
    if (!row) return null
    if (!scoringByLeague.has(leagueId)) scoringByLeague.set(leagueId, extractScoringSettings(formatByLeague.get(leagueId)?.settings))
    const scored = computeLeagueProjectedPoints(row.componentStats, scoringByLeague.get(leagueId) ?? null)?.points ?? null
    return nflWeeklyWithFactors(scored, row.afFactors, afIntelligence).weekly
  }
  function pointsIn(leagueId: string, pid: string): number | null {
    const points = weekPoints(leagueId, pid)
    return points == null ? null : Math.round(points * 10) / 10
  }

  /* ── What to change in each lineup ─────────────────────────────────────── */

  /**
   * My Team's best lineup for this league (`optimizeLineup`), read spot by spot, so the home sends you to change what
   * My Team says to change. Null when there is no such answer, and the bench is then read one spot at a time.
   */
  function bestLineupAnswer(leagueId: string): ((spot: OpenSpot) => SpotAnswer | null) | null {
    const roster = rosterByLeague.get(leagueId)
    if (!roster || isKnownNonNflSport(sportByLeague.get(leagueId))) return null
    const template = startingSlotTemplate(formatByLeague.get(leagueId)?.settings)
      ?? (roster.verification?.slots?.length ? startingSlotTemplate({ roster_positions: roster.verification.slots }) : null)
    const stored = template ? null : storedStarterSlotLabels(roster.starterSlotById, roster.orderedStarters)
    const asPlayer = (pid: string): OptimizerPlayer | null => {
      const p = playerById.get(pid)
      if (!p) return null
      const hurt = designationOf(pid)
      const game = starterWeek(p.sport, p.team, roster.verification?.week)
      const onBye = byePlayers.has(pid)
      return {
        sleeperId: pid, name: p.name, position: p.position, injuryStatus: hurt?.status ?? null,
        ruledOut: Boolean(hurt && isUnavailable(hurt.status)), onBye, noTeam: !p.team?.trim(),
        afProjectedPoints: weekPoints(leagueId, pid),
        // His club has no game left this week: he is locked where he is, in the lineup or out of it.
        kickoff: game.verdict === 'plays' ? game.kickoff : game.verdict === 'done' && !onBye ? new Date(0) : null,
      }
    }
    const starters = roster.orderedStarters.map((pid, i) => {
      const empty = !pid || pid === '0'
      const player = empty ? null : asPlayer(pid)
      return { slotLabel: template?.[i] ?? stored?.[i] ?? inferSlotLabel(player?.position ?? null, i), player, empty }
    })
    const bench = roster.all.flatMap((pid) => (roster.starters.has(pid) || roster.reserve.has(pid) || roster.taxi.has(pid) ? [] : asPlayer(pid) ?? []))
    const result = optimizeLineup({ starters, bench, sport: 'NFL', now })
    if (!result) return null
    const steps = result.state === 'improve' ? stepsFromChanges(result.changes, starters, bench, 'NFL') : []
    return (spot) => {
      const step = steps.find((s) => (spot.out ? s.sit?.id === spot.out.id : s.fills?.slotIndex === spot.index))
      if (step?.start.id) return { start: { id: step.start.id, points: step.start.projected == null ? null : Math.round(step.start.projected * 10) / 10 }, moves: step.moves }
      return { start: null, moves: [], could: bench.some((p) => canStillPlay(p, now.getTime()) && canStartIn(starters[spot.index]?.slotLabel, p, 'NFL')) }
    }
  }

  const rowById = new Map(active.map((row) => [row.id, row]))
  for (const l of leagues) {
    const roster = rosterByLeague.get(l.id)
    const row = rowById.get(l.id)
    if (!roster || !row || roster.bestBall || ((l.hurtStarters ?? 0) === 0 && (l.emptyStarters ?? 0) === 0)) continue
    const slots = roster.verification?.slots ?? null
    const empty = roster.orderedStarters.flatMap((pid, index) => (!pid || pid === '0' ? [index] : []))
    const spots: OpenSpot[] = [
      ...((l.hurtStarters ?? 0) > 0 ? l.flaggedStarters ?? [] : []).map((f) => ({
        index: f.index, slot: slots?.[f.index] ?? null, out: { id: f.playerId, status: f.status },
      })),
      ...empty.slice(0, l.emptyStarters ?? 0).map((index) => ({ index, slot: slots?.[index] ?? null, out: null })),
    ]
    const answerOf = bestLineupAnswer(l.id)
    l.fixes = buildLineupFixes({
      spots,
      canName: !isKnownNonNflSport(row.sport),
      ...(answerOf ? { answerOf } : {}),
      coverOf: (spot, used) => {
        const id = spot.out?.id ?? 'empty-spot'
        const ordered = roster.orderedStarters.map((pid, i) => (i === spot.index ? id : pid))
        return coverFor(l.id, id, spot.out ? playerById.get(spot.out.id)?.position ?? null : null, { ordered, used })
      },
      player: (id) => {
        const p = playerById.get(id)
        if (!p) return null
        const game = starterWeek(p.sport, p.team, roster.verification?.week)
        return {
          name: p.name, position: p.position, team: p.team, imageUrl: p.imageUrl,
          kickoff: game.verdict === 'plays' ? game.kickoff : game.verdict === 'done' ? null : kickoffFor(p.sport, p.team),
        }
      },
    })
    l.fixHref = lineupFixLink({
      id: row.id,
      platform: row.platform,
      sport: row.sport ? String(row.sport) : null,
      platformLeagueId: row.platformLeagueId ?? row.sleeperLeagueId ?? null,
      season: row.season ?? null,
      teamId: teamByLeague.get(row.id)?.externalId ?? null,
    })?.href ?? null
  }

  const clubCode = (name: string | null | undefined) => normalizeTeamAbbrev(name) ?? null
  const watch = pickWatchGame(
    leagues.filter((l) => l.stage === 'season' && !l.survival?.eliminated).flatMap((l) =>
      [...(rosterByLeague.get(l.id)?.starters ?? [])].flatMap((pid) => {
        const p = playerById.get(pid)
        const hurt = designationOf(pid)
        return p && String(p.sport ?? '').toUpperCase() === 'NFL' && !(hurt && isUnavailable(hurt.status))
          ? [{ leagueId: l.id, playerId: pid, club: clubCode(p.team) }]
          : []
      })),
    nflFixtures.map((g) => ({ away: clubCode(g.awayTeam), home: clubCode(g.homeTeam), startsAt: g.startTime })),
    now,
  )

  /*
   * The card's top "swap in X" for a RULED-OUT starter, written as a tip so the Receipts card can
   * later say how it turned out ("AF tip: start Allgeier over Love · 14.2 vs 0"). Sleeper only —
   * receipts resolve against Sleeper's weekly scores and lineups. Fire-and-forget and idempotent:
   * the store upserts one row per (user, league, week, pair), so a re-render refreshes the row
   * rather than adding one, and a failed write never touches the page. Never for a Questionable
   * starter — "keep the pivot ready" is not "start X", and a receipt grades only what was said.
   */
  function noteTip(row: Dash34LeagueRow, b: BookEntry, pick: { id?: string; name: string } | undefined): void {
    if (!pick?.id || !b.sleeperId || !isUnavailable(b.status)) return
    if (String(row.platform ?? '').toLowerCase() !== 'sleeper') return
    const week = rosterByLeague.get(row.id)?.verification?.week
    const season = Number(row.season)
    if (week == null || !Number.isFinite(season)) return
    void recordAdvice({
      userId,
      leagueId: row.id,
      sport: String(row.sport ?? 'NFL'),
      season,
      week,
      adviceType: 'start_sit',
      surface: AF_TIP_SURFACE,
      rec: { key: pick.id, name: pick.name },
      alt: { key: b.sleeperId, name: b.name },
      slot: null,
      confidencePct: null,
    }).catch(() => undefined)
  }

  const rankOf = (b: BookEntry): number | null =>
    valueBySleeperId.get(b.sleeperId)?.overallRank ?? null

  const bookRows = bookEntries
    .sort((a, b) => {
      const au = isUnavailable(a.status)
      const bu = isUnavailable(b.status)
      if (au !== bu) return au ? -1 : 1
      /*
       * ⚠ MARKET RANK IS THE PRIMARY ORDER, AND EXPOSURE IS A TIEBREAK. It was
       * the other way round, which is why a bench stash held everywhere led a
       * starting RB1. An unranked player sorts AFTER every ranked one — never
       * to a sentinel rank, because "we hold no price" must not read as "worth
       * nothing".
       */
      const ar = rankOf(a)
      const br = rankOf(b)
      if (ar !== br) {
        if (ar == null) return 1
        if (br == null) return -1
        return ar - br
      }
      if (b.startingIn !== a.startingIn) return b.startingIn - a.startingIn
      if (b.leagues.size !== a.leagues.size) return b.leagues.size - a.leagues.size
      return a.name.localeCompare(b.name)
    })
    .slice(0, BOOK_LIMIT)
    .map((b) => {
      const kickoff = kickoffFor(b.sport, b.team)
      return {
        initials: initialsOf(b.name),
        /* For the card's on-demand "top add" (TriageBestAdd), which prices this player at zero. */
        sleeperId: b.sleeperId,
        name: b.name,
        imageUrl: b.imageUrl,
        /*
         * The leagues carrying this player, resolved to something renderable. The
         * set of ids was already being collected to COUNT exposure; naming them is
         * what turns "7 of 61" from a number into something actionable — you can
         * see which seven without opening seven leagues.
         */
        leagues: [...b.leagues]
          .map((id) => {
            const row = active.find((l) => l.id === id)
            return row
              ? {
                  id,
                  name: leagueDisplayName(row.name),
                  platform: String(row.platform ?? ''),
                  imageUrl: imageOf(row),
                  /*
                   * Which slot he occupies in THIS league — the difference
                   * between "you must act here" and "no action needed". Null
                   * when the roster could not be read; the chip then shows no
                   * slot rather than defaulting to bench.
                   */
                  slot: b.slotByLeague.get(id) ?? null,
                  /*
                   * Only where he is actually STARTING — a benched player
                   * needs no replacement, and offering one there is noise on a
                   * card whose whole job is picking out the decisions.
                   */
                  /*
                   * Where to make the move: the platform's verified lineup screen (Sleeper, ESPN,
                   * Yahoo), or a native league's team tab. None of those platforms accept a lineup
                   * write from us, so "fix it" is a precise hand-off, never a pretend apply.
                   */
                  fixHref: b.slotByLeague.get(id) === 'starter'
                    ? lineupFixLink({
                        id,
                        platform: row.platform,
                        sport: row.sport ? String(row.sport) : null,
                        platformLeagueId: row.platformLeagueId ?? row.sleeperLeagueId ?? null,
                        season: row.season ?? null,
                        teamId: teamByLeague.get(id)?.externalId ?? null,
                      })?.href ?? null
                    : null,
                  ...(!rosterByLeague.get(id)?.bestBall && b.slotByLeague.get(id) === 'starter'
                    ? (({ direct, chain }) => {
                        noteTip(row, b, direct[0])
                        return { bench: direct, cover: chain }
                      })(coverFor(id, b.sleeperId, b.position))
                    : { bench: [], cover: null }),
                }
              : null
          })
          .filter(
            (
              x,
            ): x is {
              id: string
              name: string
              platform: string
              imageUrl: string | null
              slot: 'starter' | 'bench' | 'ir' | 'taxi' | null
              bench: CoverOptions['direct']
              cover: CoverOptions['chain']
              fixHref: string | null
            } => x !== null,
          )
          .sort((a, b2) => a.name.localeCompare(b2.name)),
        note: [b.position, b.status].filter(Boolean).join(' · '),
        /*
         * The two halves of `note` again, separately. The badge needs the slot on
         * its own and the status line needs the designation on its own; splitting
         * the joined string back apart in the component would put a parser
         * between the loader and the screen for a fact the loader already holds.
         */
        position: b.position,
        team: b.team,
        /* NFL gate for the club mark beside the code — codes collide across sports. */
        sport: b.sport,
        status: b.status,
        exposure: `${b.leagues.size} of ${totalActive}`,
        /*
         * The same fact as numbers. A share bar needs a ratio, and parsing it back
         * out of the display string would break the moment the wording changes.
         */
        exposureCount: b.leagues.size,
        exposureTotal: totalActive,
        /* How many of those leagues have them in the lineup, not just rostered. */
        startingIn: b.startingIn,
        /*
         * The rest of the split. "Starting in 4" alone cannot be acted on
         * across 61 leagues; "starter in 3, bench in 5, IR in 1" can. Reserve
         * and taxi were already parsed to build the roster — they were simply
         * discarded before reaching here.
         */
        benchIn: b.benchIn,
        irIn: b.irIn,
        taxiIn: b.taxiIn,
        bestBallIn: b.bestBallIn,
        /*
         * What the feed actually said, e.g. "Ruled out — ankle. Did not
         * practice Friday." It was selected, stored and carried this far, then
         * dropped at this map — the card had a status word and no update. Null
         * stays null: nothing is synthesised about a timeline, because no
         * injury table in this database holds an expected return.
         */
        description: b.description,
        /*
         * Market price and rank, or absent. See readPlayerValues for the
         * licence boundary, the format caveat, and why a miss renders nothing
         * at all rather than a last-place rank.
         */
        value: valueBySleeperId.get(b.sleeperId) ?? null,
        /*
         * ⚠ REAL OR ABSENT. `SportsInjury.date` is non-null on all 5,209 production
         * rows, so this is normally set — but it is emitted as null rather than
         * back-filled from `fetchedAt` or from `now` when it is missing, and the
         * card renders no freshness line at all in that case. An invented "just
         * now" on a three-week-old designation is worse than no timestamp.
         */
        reportedAt: b.reportedAt ? b.reportedAt.toISOString() : null,
        reportedAgo: b.reportedAt ? formatAgo(now.getTime() - b.reportedAt.getTime()) : null,
        /*
         * NFL only, and null for every other sport — see the note on the player
         * select. This is the club's next scheduled game, which is what makes one
         * flagged starter more urgent than another; it is NOT a lineup lock.
         */
        nextKickoffAt: kickoff ? kickoff.toISOString() : null,
        tone: isUnavailable(b.status) ? ('bad' as const) : ('warn' as const),
      }
    })

  /* ── Honest notices ────────────────────────────────────────────────────── */

  const everSynced = active.some((l) => Boolean(l.lastSyncedAt))

  /* ── Chimmy's brief ────────────────────────────────────────────────────── */

  /*
   * ⚠ NOT ONE TOKEN IS SPENT BUILDING THIS. Every line below is assembled from
   * values already computed above — the ranked list, the injury book, the fixture
   * read — and no model is called. That is not an optimisation, it is the
   * requirement: PR #433 removed three per-league Anthropic call sites from the
   * signed-in home precisely because they billed on every page view, and a brief
   * generated on load would put the same charge back on the same screen. Chimmy
   * spends when the user clicks "Ask Chimmy", and only then.
   *
   * ⚠ FOUR OF THE DESIGN'S FIVE CLAIMS ARE ABSENT ON PURPOSE, NOT PENDING.
   * Re-measured on production today (see the header):
   *
   *   "the FLEX is worth ~11 points"  — no projection exists for any roster slot.
   *   "you're 19 behind"              — 0 of 893 team rows carry a score.
   *   "78% to win"                    — no win model; /my-team's figure is a
   *                                     points ratio, which is a different number
   *                                     wearing the same %.
   *   "the Yahoo center can wait"     — needs the player's own game time…
   *
   * …and that last one is the exception. Per-club kickoffs ARE stored (4,268
   * future rows, all 32 NFL clubs present), so `nextKickoffAt` is real and the
   * brief can say which flagged player plays first. It is the only urgency claim
   * on the design that has an operand, and it carries the card.
   *
   * A line whose input is missing is dropped from the array. None is defaulted,
   * because a defaulted line is indistinguishable from a measured one — the same
   * failure as a "C" trade grade that actually means we hold no data.
   */
  /*
   * ⚠ `leagues`, NOT `shown`. These count across EVERY active league, uncapped,
   * while the priority cards below the brief render the top 8. That gap is the
   * point: on the 60-league account the cards can show three urgent leagues while
   * the brief correctly says eleven. Counting only the visible ones would make
   * the summary agree with the list by under-reporting the account, which is the
   * "53 leagues are quiet" failure in a different costume.
   */
  const urgentLeagues = leagues.filter((l) => l.priority === 'urgent')
  const draftingLeagues = leagues.filter((l) => l.priority === 'draft')
  const flaggedLeagues = leagues.filter((l) => (hurtByLeague.get(l.id) ?? NO_HURT).total > 0)

  const briefLines: Dash34Brief['lines'] = []

  /*
   * The concentration line. This is the one thing this product knows that no
   * single-league app can: the same designation hitting several of your teams at
   * once. It leads when it is true of more than one league — in one league it is
   * just an injury, and the league row already says so.
   */
  const topRow = bookRows[0] ?? null
  if (topRow && topRow.exposureCount != null && topRow.exposureCount > 1) {
    const startingClause =
      topRow.startingIn > 0
        ? ` — in your lineup in ${topRow.startingIn} of them`
        : ' — on the bench in all of them'
    briefLines.push({
      key: 'concentration',
      tone: topRow.tone,
      text:
        `${topRow.name}${topRow.position ? ` (${topRow.position})` : ''} is ` +
        `${topRow.status.toLowerCase()} in ${topRow.exposureCount} of your ` +
        `${totalActive} leagues${startingClause}.`,
      parts: {
        kind: 'concentration',
        name: topRow.name,
        position: topRow.position ?? null,
        status: topRow.status,
        exposureCount: topRow.exposureCount,
        totalActive,
        startingIn: topRow.startingIn,
      },
    })
  }

  /*
   * When that player next plays. Rendered as an instant rather than a phrase, so
   * the component can localise it — the server cannot know the reader's zone, and
   * a kickoff in the wrong one is the number someone sets an alarm by.
   */
  if (topRow?.nextKickoffAt) {
    briefLines.push({
      key: 'kickoff',
      tone: 'plain',
      text: `${topRow.name} plays next at`,
      atIso: topRow.nextKickoffAt,
      parts: { kind: 'kickoff', name: topRow.name },
    })
  }

  /*
   * What is actually waiting on a decision. Three separate counts rather than one
   * total: a starter who cannot play, a draft on the clock, and a flag that is
   * only worth a look are three different jobs, and summing them is how a queue
   * stops telling you what to do first.
   */
  /*
   * Empty starting slots, stated before anything else in the brief. Everything
   * else here is a risk to weigh; this is points already lost.
   */
  const leaguesWithEmptySlots = leagues.filter(
    (row) => (row.emptyStarters ?? 0) > 0,
  )
  if (leaguesWithEmptySlots.length > 0) {
    const totalEmpty = leaguesWithEmptySlots.reduce(
      (sum, row) => sum + (row.emptyStarters ?? 0),
      0,
    )
    briefLines.unshift({
      key: 'empty-slots',
      tone: 'bad',
      text:
        `${totalEmpty} starting ${totalEmpty === 1 ? 'slot is' : 'slots are'} empty in ` +
        `${leaguesWithEmptySlots.length} ${leaguesWithEmptySlots.length === 1 ? 'league' : 'leagues'}: ` +
        `${leaguesWithEmptySlots.slice(0, 3).map((l) => leagueDisplayName(l.name)).join(', ')}` +
        `${leaguesWithEmptySlots.length > 3 ? ` and ${leaguesWithEmptySlots.length - 3} more` : ''}.`,
      parts: {
        kind: 'empty-slots',
        totalEmpty,
        leagueCount: leaguesWithEmptySlots.length,
        names: leaguesWithEmptySlots.slice(0, 3).map((l) => leagueDisplayName(l.name)),
        more: Math.max(0, leaguesWithEmptySlots.length - 3),
      },
    })
  }

  /*
   * ⚠ THE `urgent` AND `drafting` LINES USED TO LIVE HERE AND NO LONGER DO,
   * BECAUSE THE PAGE NOW SAYS BOTH THINGS BETTER ELSEWHERE. A starter who
   * cannot play is the Starters-in-doubt band above this brief, naming the
   * player and the leagues and the cover on your own bench; a live draft is
   * the Drafts-on-the-clock band, with pick clocks. Both facts also became
   * rows in the outstanding-issues queue when that queue was unified.
   *
   * So a reader was being told "6 drafts are on the clock" three separate
   * times on one screen — a band, this sentence, and six queue rows — which
   * reads as three findings rather than one. What is left here is what nothing
   * else says: the concentration line, the kickoff, and the count of leagues
   * carrying a flag that is merely worth a look.
   */
  /*
   * Only stated when it is NOT already covered by the urgent line — otherwise the
   * same league is counted twice in consecutive sentences and the brief reads as
   * though there is more wrong than there is.
   */
  const onlyFlagged = flaggedLeagues.filter((l) => l.priority !== 'urgent').length
  if (onlyFlagged > 0) {
    briefLines.push({
      key: 'flagged',
      tone: 'warn',
      text: `${onlyFlagged} more ${onlyFlagged === 1 ? 'league carries' : 'leagues carry'} a flagged player who can still play.`,
      parts: { kind: 'flagged', count: onlyFlagged },
    })
  }

  /*
   * The headline restates the single biggest fact, and it is chosen by the same
   * ranking the list uses so the two can never disagree about what matters most.
   */
  const briefHeadline =
    urgentLeagues.length > 0
      ? `${urgentLeagues.length} ${urgentLeagues.length === 1 ? 'roster needs' : 'rosters need'} attention`
      : draftingLeagues.length > 0
        ? `${draftingLeagues.length} ${draftingLeagues.length === 1 ? 'draft is' : 'drafts are'} running`
        : flaggedLeagues.length > 0
          ? `${flaggedLeagues.length} ${flaggedLeagues.length === 1 ? 'league has' : 'leagues have'} a player worth a look`
          : 'Nothing is waiting on you'
  // What the headline was built from, for the /core home's Spanish (lib/core-app/homeBandsCopy.ts).
  const briefHeadlineParts: Dash34Brief['headlineParts'] =
    urgentLeagues.length > 0
      ? { kind: 'urgent', count: urgentLeagues.length }
      : draftingLeagues.length > 0
        ? { kind: 'drafting', count: draftingLeagues.length }
        : flaggedLeagues.length > 0
          ? { kind: 'flagged', count: flaggedLeagues.length }
          : { kind: 'quiet' }

  /*
   * ⚠ THE CARD SHOWS UP EVEN WHEN THERE IS NOTHING TO SAY, AND THAT IS THE POINT.
   * With no lines the headline is "Nothing is waiting on you" and the caveat
   * below states what was and was not checked. Hiding the card in the quiet case
   * would leave the reader unable to tell "checked, all clear" from "not looking".
   */
  const chimmyBrief: Dash34Brief = {
    /*
     * ⚠ NOT "SUNDAY BRIEF". The design names a weekday; the only weekday this
     * loader could defend is the one belonging to the next kickoff, and that is a
     * date in the SERVER's zone, not the reader's. Naming the wrong day at the top
     * of the home screen is a worse error than not naming one, so the eyebrow is
     * day-free and the real, localisable kickoff instant sits beside it.
     */
    label: "CHIMMY'S BRIEF",
    headline: briefHeadline,
    headlineParts: briefHeadlineParts,
    lines: briefLines,
    countdown:
      firstLock && firstLock.countdownTo
        ? {
            initial: firstLock.countdown,
            to: firstLock.countdownTo,
            label: firstLock.countdownLabel ?? 'FIRST KICKOFF',
          }
        : null,
    /*
     * What the brief did NOT read. Load-bearing: everything above is derived from
     * the injury feed and the fixture list, neither of which is your league. With
     * sync never having run there are no scores, no records and no lineups behind
     * any of it, and a brief that sounds this confident has to say so.
     */
    caveat: everSynced
      ? 'Built from the injury feed and the fixture list. Live scores, projections and standings are not part of it.'
      : `Built from the injury feed and the fixture list — not from your leagues. No sync has ever run against ${totalActive === 1 ? 'your league' : `any of your ${totalActive} leagues`}, so there are no scores, records or lineups behind this.`,
    caveatParts: { everSynced, totalActive },
    askLabel: 'Ask Chimmy',
    /*
     * The second action goes to the full ranked list, which is on this same page —
     * an anchor, not a route. There is no separate briefing surface to link to and
     * the repo is at Vercel's 2,048-route ceiling, so inventing one would cost a
     * route to duplicate a section the reader is already scrolling towards.
     */
    moreHref: '#af-d2-needs',
    moreLabel: 'See every call',
  }

  // Exile Island rows learn which Survivor league they belong to, so the home card can pair them.
  await attachSurvivorExileLinks([...needs, ...quietLeagues])

  return {
    injuryCheckedAt: injuryChecks.length && injuryChecks.every(check => check?.lastSuccessAt)
      ? new Date(Math.min(...injuryChecks.map(check => check!.lastSuccessAt!.getTime()))).toISOString() : null,
    firstLock,
    // 0 of 893 LeagueTeam rows carry a result. There is no record to report.
    today: null,
    next24: next24.length > 0 ? next24 : null,
    leagues: shown,
    /*
     * Every league that needs something, uncapped, plus the quiet ones — for the
     * Dashboard v2 left panel, which is a browsable list rather than a top-N
     * queue. `leagues` stays capped at LIST_LIMIT because the 34a main column
     * is a queue and a 60-row queue is an inventory. Two surfaces, two shapes,
     * one ranking.
     */
    allLeagues: [...needs, ...quietLeagues],
    quiet,
    overflow,
    totalLeagues: totalActive,
    // No *generated* brief on this path. Chimmy is the only thing that spends
    // tokens, and a home page that spends on every load would bill for a visit.
    // `chimmyBrief` below is the deterministic one and costs nothing.
    brief: null,
    chimmyBrief,
    book: bookRows.length > 0 ? bookRows : null,
    watch,
    depthAlerts: depthAlerts
      .sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'bad' ? -1 : 1))
      .slice(0, 8),
    /*
     * What the prices on those rows actually are, so the card can say it
     * instead of implying a number tuned to a league it never saw.
     */
    valueBasis: valueBySleeperId.size > 0 ? { format: valueFormat, qbFormat: 'ONE_QB' as const } : null,
    legacyCount,
    weekLabel: nextGame ? slateWeekLabel(nextGame.sport, nextGameSlate, nextGameWeek) : null,
    notice: everSynced
      ? null
      : {
          title: 'No league has been read yet',
          body:
            totalActive === 1
              ? 'Your league is imported, but a sync has never run against it — so there are no scores, records or lineups behind this screen yet.'
              : `All ${totalActive} of your leagues are imported, but a sync has never run against any of them — so there are no scores, records or lineups behind this screen yet.`,
          href: '/import',
          label: 'Check your connections',
          parts: { totalActive },
        },
    coverage: [
      { label: 'Live scores', reason: 'no weekly scoring is ingested for imported leagues' },
      { label: 'AF projections', reason: 'requires per-league scoring rules and a synced roster' },
      { label: 'Records and standings', reason: 'no league result has been read yet' },
      /*
       * ⚠ THIS USED TO SAY "no lineup reader for imported leagues yet", WHICH
       * WAS FALSE. Starters are read per league, and Sleeper marks an unfilled
       * slot with a sentinel this loader now counts — so empty slots ARE
       * detected and named. What genuinely is not known is which slot is which
       * (RB2 versus FLEX), because that needs the league's roster template.
       */
      { label: 'Which slot is which', reason: 'roster templates are not read, so a slot has no name' },
      /*
       * ⚠ NARROWED, BECAUSE THE OLD WORDING WAS FALSE. Completed trades ARE
       * ingested and graded every 30 minutes, and the home now renders them —
       * see lib/core-app/recentTrades. What genuinely is not read is the
       * PENDING side: an offer sitting in your inbox, and a waiver claim before
       * it processes.
       */
      { label: 'Pending trade offers and waiver claims', reason: 'only completed transactions are read' },
      { label: 'League chatter', reason: 'Discord and platform chat are not ingested' },
      /*
       * ⚠ THE MISS THAT USED TO BE INVISIBLE. When two athletes share a name
       * and neither position nor club can tell them apart, the matcher refuses
       * rather than binding one of them an injury that may be the other's. The
       * player then carries no designation here — and saying so is the whole
       * point: before this, a name that failed to match simply vanished from
       * the book, and a screen with a missing player looks exactly like a
       * screen with a healthy one.
       */
      ...(ambiguousInjuryNames.size > 0
        ? [
            {
              label: `Injury status for ${[...ambiguousInjuryNames].slice(0, 3).join(', ')}${
                ambiguousInjuryNames.size > 3 ? ` and ${ambiguousInjuryNames.size - 3} more` : ''
              }`,
              reason: 'more than one player shares that name and we will not guess which',
              parts: {
                kind: 'ambiguous-injury' as const,
                names: [...ambiguousInjuryNames].slice(0, 3),
                more: Math.max(0, ambiguousInjuryNames.size - 3),
              },
            },
          ]
        : []),
    ],
  }
}
