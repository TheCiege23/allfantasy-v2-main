import { attachLeagueHealth, type LeagueHealthChip } from '@/lib/core-app/attachLeagueHealth'
import 'server-only'
import { leagueStanding, type LeagueStanding } from '@/lib/core-app/leagueStanding'
import { leagueTier, type GuideMatchup, type GuideTier } from '@/lib/core-app/myLeaguesGuide'
import { attachLeagueHubs } from './attachLeagueHubs'
import { attachSurvivorExileLinks } from '@/lib/core-app/attachSurvivorExileLinks'
import { attachLeagueAudience } from './attachLeagueAudience'
import type { LeagueAudience } from '@/lib/league-privacy/leagueAudience'
import type { LeagueHub } from './leagueHubGroups'

import { getDashboardLeagueListForUser } from '@/lib/dashboard/get-dashboard-league-list'
import { prisma } from '@/lib/prisma'
import { getDash34Data, type Dash34LeagueRow } from './dash34'
import { getRailMatchups } from './railMatchups'
import type { Dash34League } from '@/components/core-app/screens/Dashboard34'

/**
 * The loader behind 21a — "My Leagues, at 61 live".
 *
 * ⚠ THIS DELIBERATELY RE-USES THE 34a CHAIN RATHER THAN RE-DERIVING URGENCY.
 * `getDash34Data` already answers "what needs you", it was built against a
 * production census, and its `allLeagues` is the uncapped, urgency-ranked list
 * this screen wants. A second ranking written here would be a second opinion
 * about the same rows, and the two would drift the first time either changed.
 * One ranking, two surfaces — the same argument the loader itself makes for
 * `leagues` (capped queue) versus `allLeagues` (browsable list).
 *
 * ⚠ WHAT THE HANDOFF DRAWS THAT THIS CANNOT SHOW, AND WHY. 21a's cards carry a
 * live score vs opponent, a win probability, and a record + rank on every quiet
 * tile. None of those has an operand on this database:
 *
 *   - `LeagueTeam` rows with ANY result (W/L/T/PF/PA): **0 of 893**, re-counted
 *     after 54 Sleeper syncs landed. So there is no record, no rank worth
 *     printing and no score.
 *   - `WeeklyMatchup`: 262 rows, all season 2025, and **0 of their league ids
 *     join `leagues.id`** — they are platform ids, the other id space. There is
 *     no current-season scored matchup for anybody.
 *   - There is no win-probability model behind a league list; `/my-team`'s
 *     figure is a points ratio, and it is labelled as one there.
 *
 * `LeagueTeam.currentRank` IS non-null on ~798 rows and is deliberately NOT read
 * here: it is an ordering written over rows whose wins, losses and points are
 * all zero, so it ranks nothing. Printing it would be the "a C grade means zero
 * data" failure with a number instead of a letter.
 *
 * The three tiers are therefore keyed on the signals that ARE real — an
 * unavailable starter, a draft in progress, a flagged player, being the person
 * accountable for the league — and `coverage` carries the withheld list through
 * to the screen so the page says what it is not showing instead of implying it
 * has nothing to say.
 *
 * ⚠ "LIVE" vs "HISTORY" IS `isLegacyBoardItem`, AND IT HAD TO BECOME A REAL FLAG.
 * This previously read `hasUnifiedRecord`, which two producers emit `false` for —
 * the AF Legacy board (history) and any Sleeper league not yet linked to a unified
 * record (frequently in season). Active leagues were being greyed out as history.
 * The distinction the handoff wanted is real; the field it was read from was not
 * specific enough to carry it. Original note follows.
 *
 * (was) "LIVE" vs "HISTORY" IS `hasUnifiedRecord`, NOT A NEW FLAG. The handoff's
 * Live / "+ history" toggle and its "543 past seasons" footer are the same split
 * the 34a rail already makes: `hasUnifiedRecord === false` marks an AF Legacy
 * board row — a career-import season snapshot, not a league you play. That is
 * where the design's 604-vs-61 gap comes from, and reading it any other way is
 * what produced the original 604-row flood.
 *
 * Nothing here calls a provider. Every read is Postgres.
 */

/** One finished season from the AF Legacy career import — searchable, never a "league you play". */
export type MyLeaguesHistoryRow = {
  id: string
  name: string
  platform: string
  season: string | null
}

export type MyLeaguesTier = GuideTier

export type MyLeaguesLeague = Dash34League & {
  hub?: LeagueHub
  tier: MyLeaguesTier
  /** Real `League.isDynasty` — drives the Dynasty chip, which the handoff counts. */
  isDynasty: boolean
  isCommissioner: boolean
  leagueType?: string | null
  viewerWins?: number | null
  viewerLosses?: number | null
  viewerTies?: number | null
  viewerPlayoffOdds?: number | null
  /** Where you stand: alive/chopped, or your playoff race in one word. Null when nothing honest can be said. */
  standing?: LeagueStanding | null
  /** The single most specific blocking cause, already phrased by the 34a chip builder. */
  reason: string | null
  /** Public or private for a league made here; null for a league on another platform. */
  audience?: LeagueAudience | null
  /** This week's game as parts, so the screen phrases it; null when nothing is on file. */
  matchup?: GuideMatchup | null
  /** Leagues you commission: the health meter's latest weekly score (lib/core-app/attachLeagueHealth). */
  health?: LeagueHealthChip | null
}

export type MyLeaguesData = {
  leagues: MyLeaguesLeague[]
  history: MyLeaguesHistoryRow[]
  counts: {
    live: number
    history: number
    /** live + history — the "search across 604 leagues" number. */
    all: number
    needs: number
    playing: number
    quiet: number
    /** Waiting on a draft that has not started (2026-11-14). Optional: older callers predate it. */
    predraft?: number
    commissioner: number
    drafting: number
    dynasty: number
  }
  /** Distinct platforms present, for the platform filter. Never a hardcoded list. */
  platforms: string[]
  /** What this screen is NOT showing, and why — passed straight through from 34a. */
  coverage: Array<{ label: string; reason: string }>
  /** Set when no league has ever been synced; the same notice 34a raises. */
  notice: { title: string; body: string; href?: string | null; label?: string | null } | null
}

type RawRow = Dash34LeagueRow & {
  season?: number | string | null
  viewerTeamExternalId?: string | null
  viewerWins?: number | null
  viewerLosses?: number | null
  viewerTies?: number | null
  /** Set by exactly one producer — the AF Legacy board. The live/history discriminator. */
  isLegacyBoardItem?: boolean | null
}

function seasonOf(row: RawRow): string | null {
  const s = row.season
  if (s == null || s === '') return null
  return String(s)
}

/**
 * The tier a league belongs to — `leagueTier` in myLeaguesGuide.ts (2026-11-14).
 *
 * ⚠ THE HANDOFF'S MIDDLE TIER IS "PLAYING NOW" AND IT IS NOT A LIVE-SCORE TIER
 * HERE, BECAUSE THERE ARE NO LIVE SCORES. What survives of that idea is
 * "in season, roster on file, nothing blocking" — a real state, distinct from
 * both "needs you" and "quiet".
 *
 * ⚠ AND "NEEDS YOU" USED TO MEAN "ANY WARN CHIP", WHICH PUT 70 OF 82 LEAGUES IN IT.
 * A hurt bench player and a draft that has not started are not things to do today;
 * the guide module keeps them out and gives pre-draft leagues their own group.
 */
const tierOf = (l: Dash34League): MyLeaguesTier => leagueTier(l)

/**
 * The specific cause, never a generic "action needed" — the handoff's copy
 * contract. This is the first chip the 34a builder pushed that carries a bad or
 * warn tone, which is by construction the most specific thing known about the
 * league ("2 STARTERS OUT", "PRE DRAFT"), not a category name.
 */
function reasonOf(l: Dash34League): string | null {
  const chips = l.chips ?? []
  const flagged = chips.find((c) => c.tone === 'bad') ?? chips.find((c) => c.tone === 'warn')
  if (flagged) return flagged.label
  if (chips.some((c) => c.label === 'DRAFTING')) return 'DRAFTING'
  return null
}

export async function getMyLeaguesData(userId: string, now: Date = new Date()): Promise<MyLeaguesData> {
  const payload = await getDashboardLeagueListForUser(userId)
  const rows = (payload?.leagues ?? []) as unknown as RawRow[]

  /*
   * ⚠ THIS USED TO SPLIT ON `hasUnifiedRecord`, AND THAT FIELD IS AMBIGUOUS.
   *
   * Two producers in get-dashboard-league-list.ts emit `hasUnifiedRecord: false`:
   * the AF Legacy board, which really is history, and the live Sleeper mapper,
   * where it is `Boolean(unifiedLeagueId)` and means only "not linked to a unified
   * record yet". An in-season league that simply has not been linked is not
   * history, but it was landing here and rendering greyed-out at the bottom of the
   * screen. Reported with names: Peach Bowl, KBFL, Yellow Buffalo Dynasty, World
   * Football League — all active.
   *
   * `isLegacyBoardItem` is set by exactly one producer, so it cannot be ambiguous
   * the way a derived join-presence flag is.
   *
   * ⚠ Still `!== true`, NOT `=== false`: the field is absent on native and
   * tournament rows, and `=== false` would drop every one of them from the screen —
   * the same inverse-bug the previous comment here was guarding against.
   */
  const played = rows.filter((r) => r.isLegacyBoardItem !== true)
  const legacy = rows.filter((r) => r.isLegacyBoardItem === true)

  const forecastIds = [...new Set(played
    .filter((row) => row.viewerTeamExternalId)
    .map((row) => String(row.platformLeagueId || row.id)))]

  const [dash, matchups, forecastRows] = await Promise.all([
    getDash34Data(userId, played as Dash34LeagueRow[], now).catch(() => null),
    getRailMatchups(userId, played).catch(() => null),
    forecastIds.length
      ? prisma.seasonForecastSnapshot.findMany({
          where: { leagueId: { in: forecastIds } },
          distinct: ['leagueId'],
          orderBy: [{ leagueId: 'asc' }, { season: 'desc' }, { week: 'desc' }],
          select: { leagueId: true, season: true, teamForecasts: true },
        }).catch(() => [])
      : Promise.resolve([]),
  ])

  const forecastByLeagueId = new Map(forecastRows.map((row) => [row.leagueId, row]))

  const rowById = new Map<string, RawRow>()
  for (const r of played) rowById.set(r.id, r)

  /*
   * `allLeagues` is the uncapped ranked list; `leagues` is the 8-row queue. Using
   * the queue here would silently show 8 of 61.
   */
  const ranked: Dash34League[] = dash?.allLeagues ?? []

  const leagues: MyLeaguesLeague[] = ranked.map((l) => {
    const row = rowById.get(l.id)
    const matchup = matchups?.byLeague[l.id]
    const forecast = row ? forecastByLeagueId.get(String(row.platformLeagueId || row.id)) : null
    const teamForecast = forecast && Number(row?.season) === forecast.season && Array.isArray(forecast.teamForecasts)
      ? forecast.teamForecasts.find((item) => item && typeof item === 'object' &&
          String((item as { teamId?: unknown }).teamId) === row?.viewerTeamExternalId)
      : null
    const rawOdds = teamForecast && typeof teamForecast === 'object'
      ? (teamForecast as { playoffProbability?: unknown }).playoffProbability : null
    return {
      ...l,
      matchupNote: matchup
        ? `Week ${matchup.week} · ${matchup.yourTeam ?? 'Your team'} ${matchup.scored ? matchup.yourScore.toFixed(1) : ''}${matchup.unpaired ? ' · league scoreboard' : ` vs ${matchup.opponentTeam ?? 'Opponent'} ${matchup.scored ? matchup.opponentScore.toFixed(1) : ''}`}`
        : l.matchupNote,
      matchup: matchup
        ? {
            week: matchup.week,
            scored: Boolean(matchup.scored),
            yourScore: Number(matchup.yourScore ?? 0),
            opponentScore: Number(matchup.opponentScore ?? 0),
            opponent: matchup.opponentTeam ?? null,
            unpaired: Boolean(matchup.unpaired),
          }
        : null,
      tier: tierOf(l),
      isDynasty: Boolean(row?.isDynasty),
      isCommissioner: Boolean(row?.isCommissioner),
      leagueType: row?.leagueType ?? null,
      viewerWins: row?.viewerWins ?? null,
      viewerLosses: row?.viewerLosses ?? null,
      viewerTies: row?.viewerTies ?? null,
      viewerPlayoffOdds: typeof rawOdds === 'number' && Number.isFinite(rawOdds) && rawOdds >= 0 && rawOdds <= 100
        ? rawOdds : null,
      standing: l.survival
        ? leagueStanding({
            guillotine: l.survival.guillotine,
            eliminated: l.survival.eliminated,
            inSeason: l.survival.inSeason,
            playoffOdds: typeof rawOdds === 'number' ? rawOdds : null,
          })
        : null,
      reason: reasonOf(l),
    }
  })

  const history: MyLeaguesHistoryRow[] = legacy.map((r) => ({
    id: r.id,
    name: String(r.name ?? 'Untitled league'),
    platform: String(r.platform ?? 'allfantasy').toLowerCase(),
    season: seasonOf(r),
  }))

  // Exile Island rows learn their Survivor league, so /leagues can draw each island under it.
  await Promise.all([attachLeagueHubs(userId, leagues), attachSurvivorExileLinks(leagues), attachLeagueAudience(leagues), attachLeagueHealth(leagues, now)])

  const platforms = Array.from(new Set(leagues.map((l) => String(l.platform).toLowerCase()))).sort()

  const counts = {
    live: leagues.length,
    history: history.length,
    all: leagues.length + history.length,
    needs: leagues.filter((l) => l.tier === 'needs').length,
    playing: leagues.filter((l) => l.tier === 'playing').length,
    quiet: leagues.filter((l) => l.tier === 'quiet').length,
    predraft: leagues.filter((l) => l.tier === 'predraft').length,
    commissioner: leagues.filter((l) => l.isCommissioner).length,
    drafting: leagues.filter((l) => l.priority === 'draft' || (l.chips ?? []).some((c) => c.label === 'PRE DRAFT')).length,
    dynasty: leagues.filter((l) => l.isDynasty).length,
  }

  return {
    leagues,
    history,
    counts,
    platforms,
    coverage: (dash?.coverage ?? []).filter((item) => item.label !== 'Live scores' || !Object.keys(matchups?.byLeague ?? {}).length),
    notice: dash?.notice ?? null,
  }
}
