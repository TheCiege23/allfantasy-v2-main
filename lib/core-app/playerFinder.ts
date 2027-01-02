import 'server-only'

import { prisma } from '@/lib/prisma'
import { describeAge } from '@/lib/sports-data/freshnessPolicy'
import type { SectionState } from './leagueHome'
import { isBestBallLeagueRow } from './leagueBestBall'
import { latestProjectionWeek, lookupAfEngineProjections, lookupProjections, positionRanks } from './playerProjections'
import { normalizePosition } from './positionNormalization'
import { asHeadshotUrl } from './playerIdentityCompose'
import { withoutDetectablyWrongHeadshots } from '@/lib/player-assets/playerImageStore'
import { normalizeTeamAbbrev } from '@/lib/team-abbrev'
import {
  rowsDescribeSamePlayer,
  selectAuthoritativePlayerRow,
  selectRowForExternalRef,
} from '@/lib/player-match/authoritativePlayerRow'
import { loadSnapShare } from './snapShare'
import { isIdpPosition } from '@/lib/core-app/scoringNotes'
import { getCanonicalDefenderValue } from '@/lib/values/canonicalDefenderBoardCache'
import { resolveSportsWeek } from './sportsWeek'
import { playerGame, unresolvedClubNames, weekKickoffs, type PlayerGame } from './playerGame'
import { collegeFixturesByPlayerTeam } from './collegeNextGame'
import { gameFromNextGames, isDatedGamesSport, type FinderNextGames } from './finderNextGames'
import { clearFinderNextGamesCache, loadFinderNextGames } from './finderNextGamesLoad'
import { loadCollegeTeamIndex } from '@/lib/sport-teams/collegeTeamIndexStore'
import { designationOnset } from './designationOnset'
import { injuryTimelineFromRows, type InjuryTimeline } from './injuryTimeline'
import { createSwrCache } from './staleWhileRevalidate'
import { rosterIdCoverage, sampleRosterIds } from './rosterIdCoverage'
import { isForeignIdSpace, isKnownNonNflSport, translateRostersByLeague } from './rosterIdSpace'
import { applyBridge, bridgeIdsForSleeperId, loadBridgedLeagues } from './bridgedRosterIds'
import { identityForFinderPlayer, resolveNonNflLeagueSlots } from './playerFinderIdentityBridge'
import { getFinderDailyImpact } from './playerFinderDailyImpact'
import { getPlayerImpact, type LeagueImpact } from './playerImpact'
export type { LeagueImpact, ReplacementOption } from './playerImpact'
// Re-exported so server callers keep one import site; the definitions live in a
// server-only-free module because the client link builder needs them too.
import { parsePlayerRef } from './playerRef'
import { knownPlayersWhere, type KnownPlayer } from '@/lib/player-search/matchKnownPlayers'
import { teamCodesForQuery } from './finderGuide'
import { playerRef } from './playerRef'
export { playerRef, parsePlayerRef } from './playerRef'
// The Player Command Center's replacement engine — reused as-is for the
// "recommended moves" section rather than re-deriving free agents here.
import {
  resolveReplacementOptions,
  type ClaimTarget,
  type ReplacementCandidate,
} from '@/lib/shared-services/league-hub/replacementOptions'

/**
 * Player Finder — "one name in, every platform, league, slot, injury and the
 * move to make".
 *
 * The cross-league part reads `Roster.playerData` in the league's own id space.
 * NFL uses the Sleeper bridge below. Other sports use the sport/source-qualified
 * identity map in playerFinderIdentityBridge, with direct provider ids for
 * native rosters and verified provider ids for imports.
 *
 * Verified before building on it: Dalton Kincaid resolves to sleeperId 10236 and
 * appears on 42 rosters, 27 of them as a starter, with a positive control on a
 * second id. A JSON path filter that silently matched nothing would have made
 * this screen quietly claim the user owns no one.
 *
 * Identity coverage remains partial. A roster whose provider id cannot be
 * verified is named as unchecked, never silently counted as a free agent.
 */

export type PlayerMatch = {
  externalId: string
  sleeperId: string | null
  name: string
  position: string | null
  team: string | null
  imageUrl: string | null
  number: number | null
  /** How many of the user's leagues roster him, when identity resolved. */
  rosteredIn: number | null
  platforms: string[]
  /**
   * ⚠ REQUIRED, BECAUSE `externalId` IS ONLY UNIQUE WITHIN A SPORT. Measured on
   * production: externalId `340` is Nerlens Noel (NBA), Josh Allen (NCAAF), Leroy
   * Sané (SOCCER) and Paul Goldschmidt (MLB) simultaneously. Without the sport,
   * opening a search result returned an arbitrary one of them — a different
   * athlete each page load, with our projections attached to whoever came back.
   */
  sport: string
  /**
   * The feed that minted `externalId` — an id is only unique per (sport, source); see
   * lib/core-app/playerRef.ts. Optional so older builders keep compiling; a ref built
   * without it still opens, but only when the id is unambiguous.
   */
  source?: string | null
}

export type LeagueSlot = {
  leagueId: string
  leagueName: string
  platform: string
  /** League.sport: Yahoo runs each sport on its own site. */
  sport: string | null
  format: string | null
  /** The provider's league id and season, for "Open in <platform>" links. */
  platformLeagueId: string | null
  season: number | null
  /** Your team's id on the platform in this league (LeagueTeam.externalId), when you have one. */
  teamExternalId: string | null
  /** STARTER / BENCH / IR SLOT / TAXI / NOT YOURS */
  slot: string
  isYours: boolean
  /**
   * Who has him when it is not you — the manager's team, from `LeagueTeam`.
   * Null when he is yours, and null when he is on a roster we hold no team row
   * for (the row then reads "another manager" rather than inventing a name).
   */
  owner: { teamName: string; ownerName: string; avatarUrl: string | null; externalId: string } | null
  /** Best ball: the platform sets this lineup itself, so no "Open lineup" button is offered for it (leagueBestBall.ts). */
  bestBall?: boolean
}

/**
 * One league's pickup answer, produced by the Player Command Center's engine
 * (lib/shared-services/league-hub/replacementOptions). Bench swaps are NOT
 * repeated here — `impact` already prices those under each league's own
 * scoring; this carries the outside-the-roster half of the move.
 */
export type RecommendedMove = {
  leagueId: string
  leagueName: string
  platform: string
  /** The projection week the options were priced against. */
  projectionWeek: number | null
  /** The searched player's own standard-scoring projection, when the feed carries him. */
  affectedProjection: number | null
  /** Best unrostered players at his position, projection desc, capped by the engine at 3. */
  freeAgents: ReplacementCandidate[]
  /** Where a claim actually happens: our waiver wire, or the provider's own page. */
  claimTarget: ClaimTarget
  /** NBA/NHL/MLB outlooks are priced with this league's scoring. */
  scoringBasis?: 'league'
  /** Set outside the NFL, where Yahoo's site differs by sport. */
  sport?: string | null
  periodLabel?: string | null
}

export type PlayerDetail = {
  player: PlayerMatch
  identityResolved: boolean
  bio: { height: string | null; weight: string | null; age: number | null; college: string | null }
  injury: SectionState<{ status: string | null; description: string | null; reportedAt: Date | null }>
  /** What came before this designation and ESPN's estimated return (injuryTimeline.ts); null when neither is known. */
  injuryTimeline?: InjuryTimeline | null
  seasonStats: SectionState<Array<{ season: string; stats: Record<string, string> }>>
  leagues: SectionState<LeagueSlot[]>
  /**
   * Leagues whose rosters we could not read for this player at all — their
   * ids do not resolve to our player table (ESPN and Yahoo imports arrive
   * under the provider's own ids). Named so the screen can say "not checked"
   * rather than let their absence read as "not rostered". See
   * lib/core-app/rosterIdCoverage.ts.
   */
  rosterCoverage: { unmatched: Array<{ leagueId: string; leagueName: string; platform: string }> }
  /**
   * What this defender is worth, for the players the offensive market chart cannot price.
   *
   * 🛑 NULL FOR EVERY NON-DEFENDER, AND FOR DEFENDERS UNTIL THE CRON HAS RUN. FantasyCalc
   * publishes no defenders and no kickers, so 719 rostered players had no value anywhere; this
   * is the league-free IDP board filling that. It is null rather than 0 when absent — a
   * defender with no cached value is unmeasured, not worthless.
   *
   * ⚠ THE REFERENCE LEAGUE TRAVELS WITH THE NUMBER AND THE UI MUST RENDER IT. "Worth 3,284" is
   * a fact about a 12-team league starting three defenders under Balanced scoring, not about the
   * world. Same rule as the projection field above: a number whose basis is dropped becomes a
   * claim nobody can support.
   *
   * ⚠ AND IT IS NOT COMPARABLE TO THE OFFENSIVE VALUES IN `TradeVisual`. The IDP ceiling is a
   * product decision about what a top defender is worth against a top receiver, and it moves real
   * trade verdicts by up to five grades. This is shown as its own labelled fact and is
   * deliberately NOT fed into trade totals.
   */
  idpValue: {
    value: number
    positionRank: number | null
    reference: { numTeams: number; idpStarters: number; scoringFormat: string }
    computedAt: string
  } | null
  /**
   * This week's projected points.
   *
   * ⚠ NOT LEAGUE-SPECIFIC, AND THE UI MUST NOT IMPLY IT IS. The handoff asked for
   * a projection under "this league's own scoring settings"; what the feed carries
   * is one number per player per week. Labelling a generic projection as a
   * league-scored one would be a fabrication, so the season/week travel with it and
   * the copy says "standard scoring".
   */
  projection: SectionState<{ points: number; season: string; week: number }>
  /**
   * AllFantasy's OWN engine for the same week, generic PPR — the AF number beside `projection`.
   *
   * League-free here, like `projection`. The screen carries it into a league with
   * `afEngineForLeague` (afEngineCarry.ts) against that league's provider number, which it already
   * holds, so no per-league read is needed. Optional so a cached or older payload still parses.
   */
  afProjection?: SectionState<{ points: number; season: string; week: number }>
  /** AllFantasy season baseline in points per game, with no week or league scoring implied. */
  afBaseline?: SectionState<{ pointsPerGame: number; season: number }>
  /**
   * The game he plays this week — the instant every lineup lock on the card
   * counts down to (2026-09-06). From the ingested schedule for the resolved
   * week, matched to his club in memory; unavailable says why (no team on
   * file, no week on the schedule, no fixture for the club), never a guess.
   */
  game: SectionState<PlayerGame>
  /**
   * NBA, NHL, MLB and college basketball: the game his club is playing now and its next ones, by date
   * (finderNextGames.ts). Absent for the sports that play week by week, whose game is `game` above.
   */
  nextGames?: SectionState<FinderNextGames>
  /**
   * Every club's kickoff this week, abbreviation → ISO, from the same schedule
   * rows — what a bench swap's legality is read against (swapLegality.ts).
   * Empty when the week could not be resolved; a club absent from it is not
   * claimed locked.
   */
  kickoffs: Record<string, string>
  /** The week the schedule rows belong to; null when the week could not be resolved. Lets a bye be judged (byeStatus.ts). */
  scheduleWeek: { season: number; week: number } | null
  /** Club names in the week's rows the folder could not resolve; while non-zero no bye is claimed. */
  kickoffsUnresolved: number
  /**
   * Share of his team's snaps, offensive or defensive as the position requires.
   *
   * ⚠ THIS WAS AN `UnavailableSection` AND ITS REASON WAS FALSE. It read "snap share is not
   * ingested by any current provider" on a page rendering real projections, real injuries and
   * real season stats beside it. The columns were on disk the whole time: `off_snp` on 77% of
   * game rows and `tm_off_snp` on 89%, `def_snp` on 58% and `tm_def_snp` on 70%. Nobody had
   * looked — the same miss that had the IDP projector telling every reader defensive snap data
   * did not exist.
   */
  snapShare: SectionState<{ share: number; snaps: number; teamSnaps: number; games: number; basis: 'offense' | 'defense' }>
  /**
   * ⚠ `outOf` IS PART OF THE ANSWER. "WR12" sounds absolute and is not — it means
   * twelfth among the WRs this feed projected, not among every WR alive. Shipping
   * the rank without the denominator would claim a completeness the feed lacks.
   */
  positionRank: SectionState<{ rank: number; outOf: number; position: string }>
  /**
   * The game-day answer: every league where you have him, whether he is starting,
   * what he is worth under THAT league's scoring, and who on your bench to play
   * instead.
   *
   * ⚠ THIS IS THE SECTION THE SCREEN EXISTS FOR. Everything else here is
   * reference; this is the decision. It is ordered starters-first and by the size
   * of the drop-off, because on a Sunday the question is not "tell me about this
   * player" — it is "which of my leagues needs me in the next four minutes".
   */
  impact: SectionState<LeagueImpact[]>
  /**
   * ⚠ These deltas are STANDARD scoring — the engine prices the open pool
   * against the one projection feed — and the UI must say so, because the
   * impact section directly above shows league-scored numbers.
   */
  recommendedMoves: SectionState<RecommendedMove[]>
  freshness: { label: string; stale: boolean }
}

const SLOT_ORDER = ['starters', 'reserve', 'taxi', 'players'] as const

/** Team strings vary too ("BUF" vs "Buffalo Bills"); compare on the first token. */
/**
 * The club half of the collapse key.
 *
 * ⚠ THE LAST-WORD RULE DOES NOT FOLD AN ABBREVIATION AGAINST A FULL NAME, so
 * "PIT" keyed as PIT while "Pittsburgh Steelers" keyed as STEELERS — and the
 * same player was returned TWICE, which is precisely what the collapse comment
 * says this key exists to prevent. `normalizePosition` folds its half; this one
 * never did.
 *
 * Measured on production 2026-08-30: of 16,217 NFL name+position groups, 5,905
 * split across more than one club key and **2,170 of those splits are ONE club
 * under two spellings** — "behren morton|QB → NE / PATRIOTS",
 * "dj rogers|TE → DAL / COWBOYS". Two rows in a search list for one player.
 *
 * ⚠ THE FALLBACK IS NOT TIDINESS, IT PREVENTS A REGRESSION OFF NFL.
 * `normalizeTeamAbbrev` is an NFL table that passes anything else through
 * upper-cased, so an NBA roster would key "Hawks" as HAWKS and "Atlanta Hawks"
 * as ATLANTA HAWKS — SPLITTING a pair the last-word rule currently merges.
 * `searchPlayers` is not scoped to a sport, so both vocabularies reach here.
 * Taking the fold only when it actually resolves to a code keeps every
 * non-NFL group exactly as it is today.
 */
function teamKey(raw: string | null): string {
  if (!raw) return ''
  const t = raw.trim().toUpperCase()
  if (t.length <= 4) return t
  const folded = normalizeTeamAbbrev(t)
  if (folded && folded.length <= 4) return folded
  return t.split(/\s+/).slice(-1)[0] ?? t
}

function slotLabel(key: (typeof SLOT_ORDER)[number]): string {
  if (key === 'starters') return 'STARTER'
  if (key === 'reserve') return 'IR SLOT'
  if (key === 'taxi') return 'TAXI'
  return 'BENCH'
}

/**
 * 🛑 THE `name` PREDICATE BELOW IS AN INDEX CONTRACT. DO NOT WRAP THE COLUMN.
 *
 * `SportsPlayer_name_idx` is a plain `btree(name)` and can serve NONE of the searches in
 * this file — a btree on the raw column cannot answer `ILIKE`, anchored or not. Measured
 * 2026-09-19 against the test endpoint: 138,048 rows, and this query is a Seq Scan reading
 * 4,369 blocks in ~55 ms. `searchPlayersCatalog` below issues up to FOUR of them.
 *
 * `supabase_ensure_sportsplayer_name_trgm.sql` at the repo root proposes the gin/trgm index
 * that fixes it (measured 71 ms → 1 ms on the widest pass). It is NOT applied — applying a
 * schema change is the repo owner's decision.
 *
 * What matters for anyone editing these queries: a trigram index is usable only while the
 * pattern is matched against the BARE column. Wrapping it (`lower(name)`, an expression in
 * `$queryRaw`, a `::text` cast) silently returns the plan to a sequential scan, and nothing
 * fails — the search just quietly costs a table scan again.
 */
export async function searchPlayers(query: string, limit = 12, sport?: string | null): Promise<PlayerMatch[]> {
  const q = query.trim()
  if (q.length < 2) return []

  const rows = await prisma.sportsPlayer.findMany({
    where: { name: { contains: q, mode: 'insensitive' }, ...(sport ? { sport } : {}) },
    /*
     * A player can exist under several sources; prefer rows that carry the
     * sleeper id, because those are the ones that can be cross-referenced.
     *
     * ⚠ `nulls: 'last'` IS THE WHOLE FIX — WITHOUT IT THIS DID THE EXACT OPPOSITE
     * OF ITS OWN COMMENT. Postgres sorts NULLS FIRST on DESC, so plain
     * `sleeperId: 'desc'` floated every UNIDENTIFIED row to the top and the take
     * limit could cut off the identified one entirely. Searching "Josh Allen"
     * returned a projection on some runs and "we hold no Sleeper id for this
     * player" on others, from the same query against the same data.
     *
     * `externalId` is the final tiebreak so the order is total: name and sleeperId
     * both repeat across source rows, and any remaining tie was being broken by
     * whatever the planner returned.
     */
    orderBy: [
      { sleeperId: { sort: 'desc', nulls: 'last' } },
      { name: 'asc' },
      { externalId: 'asc' },
    ],
    take: limit * 3,
    select: {
      externalId: true, sleeperId: true, name: true, position: true,
      team: true, imageUrl: true, number: true, sport: true, source: true,
    },
  })

  /*
   * Collapse duplicates across sources, keeping the richest row per
   * name+position — and COMPOSING the headshot across the group rather than
   * inheriting whichever row won.
   *
   * ⚠ TWO SEPARATE BUGS LIVED IN THE OLD SCORE, `(sleeperId?2:0) + (imageUrl?1:0)`.
   *
   * First, `imageUrl ? 1 : 0` counts a BARE FILENAME as a headshot. 959 of
   * 24,135 NFL rows store one — `2c42f60e-…png` is Aaron Rodgers — and rendered
   * into a `src` those resolve against the current route and 404. The badge
   * component catches it with `onError` and falls back to an initial, so the
   * user sees no broken glyph; what they see is a player with no face and one
   * wasted request.
   *
   * Second, and worse, the winner takes its image with it. `sleeperId` is
   * weighted 2 because it is what makes a row cross-referenceable — correctly —
   * so a row with an id and NO usable image beats a sibling with a real CDN URL
   * and no id, and that URL is discarded. The two facts do not have to compete:
   * one row can supply the identity and another the face.
   *
   * Measured on production 2026-08-30, grouping with this module's own
   * `normalizePosition` and `teamKey`: of 22,239 NFL groups, 1,821 carry more
   * than one row and 417 winners had no usable image — of which **126 were
   * RECOVERABLE**, a sibling in the same group holding a real URL. Aaron
   * Rodgers, Andy Dalton, Tyrod Taylor, Chig Okonkwo, Gunner Olszewski and
   * D'Ernest Johnson are all in that set.
   *
   * ⚠ AND THE NORMALISERS ARE LOAD-BEARING IN THAT MEASUREMENT. Grouping by a
   * plain upper-cased position and team instead of these two reports 407
   * multi-row groups and ZERO recoverable — an answer that says "leave it
   * alone". The folding is what puts the duplicate rows in the same group at
   * all, so any census of this collapse has to use the real key.
   *
   * Scrubbed first: `SportsPlayer.imageUrl` holds the image cron's unvetted copies, and a
   * detectably wrong one would otherwise survive the collapse as the group's face.
   */
  return collapseCatalog(await withoutDetectablyWrongHeadshots(rows), limit)
}

/** A team's roster as the finder shows it — enough for a full NFL roster after duplicates collapse. */
export const FINDER_TEAM_LIMIT = 60
const POSITION_ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DST', 'DL', 'LB', 'DB']

/**
 * The Player Finder's search (2026-11-13 guide): by NAME, as `searchPlayers`, and by TEAM ("Bills",
 * "Buffalo", "BUF" — finderGuide.teamCodesForQuery), so after a game-day alert you can find a player
 * whose name you do not remember from the club he plays for. Name matches first, then that team's
 * players in position order.
 *
 * ⚠ FINDER ONLY. `searchPlayers` also grounds Chimmy and the AI context enricher, where "Bills"
 * expanding to sixty players would flood a prompt. Team matching is opt-in by calling this instead.
 */
export async function searchFinderPlayers(query: string, limit = 12, sport?: string | null): Promise<PlayerMatch[]> {
  const q = query.trim()
  if (q.length < 2) return []
  const codes = teamCodesForQuery(q, sport)
  const [byName, teamRows] = await Promise.all([
    searchPlayers(q, limit, sport),
    codes.length === 0
      ? Promise.resolve([] as CatalogRow[])
      : prisma.sportsPlayer.findMany({
          where: { team: { in: codes }, ...(sport ? { sport } : {}) },
          orderBy: [{ sleeperId: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }, { externalId: 'asc' }],
          take: FINDER_TEAM_LIMIT * 3,
          select: {
            externalId: true, sleeperId: true, name: true, position: true,
            team: true, imageUrl: true, number: true, sport: true, source: true,
          },
        }),
  ])
  if (teamRows.length === 0) return byName
  const rank = (p: string | null) => {
    const i = POSITION_ORDER.indexOf(normalizePosition(p))
    return i < 0 ? POSITION_ORDER.length : i
  }
  const byTeam = collapseCatalog(await withoutDetectablyWrongHeadshots(teamRows), FINDER_TEAM_LIMIT).sort(
    (a, b) => rank(a.position) - rank(b.position) || a.name.localeCompare(b.name),
  )
  const seen = new Set(byName.map((m) => `${m.sport}|${m.externalId}`))
  return [...byName, ...byTeam.filter((m) => !seen.has(`${m.sport}|${m.externalId}`))]
}

/** One catalog row as the two search paths read it. */
type CatalogRow = {
  externalId: string
  sleeperId: string | null
  name: string
  position: string | null
  team: string | null
  imageUrl: string | null
  number: number | null
  sport: string
  source?: string | null
}

const CATALOG_SELECT = {
  externalId: true, sleeperId: true, name: true, position: true,
  team: true, imageUrl: true, number: true, sport: true, source: true,
} as const

/**
 * Collapse duplicate source rows to one per athlete. Shared by the page search
 * above and the typeahead below; the rationale is in searchPlayers.
 */
function collapseCatalog(rows: CatalogRow[], limit: number): PlayerMatch[] {
  const seen = new Map<string, { row: CatalogRow; imageUrl: string | null }>()
  for (const r of rows) {
    // Normalised so "Dalton Kincaid / TE / BUF" and "Dalton Kincaid / Tight End
    // / BUF" collapse to one entry instead of looking like two players.
    const key = `${r.sport}|${r.name.trim().toLowerCase()}|${normalizePosition(r.position)}|${teamKey(r.team)}`
    const image = asHeadshotUrl(r.imageUrl)
    const existing = seen.get(key)
    if (!existing) {
      seen.set(key, { row: r, imageUrl: image })
      continue
    }
    // The face is kept from whichever row actually has one, independently of
    // which row wins the identity.
    existing.imageUrl ??= image
    const better =
      (r.sleeperId ? 2 : 0) + (image ? 1 : 0) >
      (existing.row.sleeperId ? 2 : 0) + (asHeadshotUrl(existing.row.imageUrl) ? 1 : 0)
    if (better) existing.row = r
  }

  return [...seen.values()].slice(0, limit).map(({ row: r, imageUrl }) => ({
    externalId: r.externalId,
    sport: r.sport,
    source: r.source ?? null,
    sleeperId: r.sleeperId,
    name: r.name,
    position: r.position,
    team: r.team,
    /*
     * ⚠ NEVER THE RAW COLUMN. Vetted by `asHeadshotUrl` and composed across the
     * group, so a bare filename becomes null (an honest initial) rather than a
     * request that 404s, and a sibling's real URL survives the collapse.
     */
    imageUrl,
    number: r.number,
    rosteredIn: null,
    platforms: [],
  }))
}

/**
 * The typeahead's catalog read: names that START with the letters first.
 *
 * ⚠ MEASURED ON PRODUCTION, 2026-09-05: "kin" through the contains-query above
 * returned Cameron Kinley, D'Eriq King, Alex AKINgbulu and Andrew HawKINs and
 * never Dalton Kincaid — the query stops at `take` rows of an alphabetical
 * contains-match, and a prefix rule applied afterwards can only reorder the
 * survivors. So the preference is in the WHERE: a name that starts with the
 * query, or has a word that does (`" kin"` is the space-prefixed contains),
 * is read first; the plain contains-match tops up only when those run short.
 */
export async function suggestCatalog(
  query: string,
  limit = 8,
  opts: {
    /**
     * Sleeper ids to read FIRST among the prefix matches — every id on any
     * roster AllFantasy holds, from the caller's cache. "kin" has dozens of
     * prefix names across every sport in the catalog, and the one being typed
     * for is almost always one somebody rosters; without this pass he sits
     * behind forty alphabetical Kings the window never reaches.
     */
    preferIds?: readonly string[]
    sport?: string | null
    /**
     * The sport's best players with a name like this (lib/player-search/knownPlayers.ts), read before all. Roster
     * counts know only Sleeper's sports, so without them "hughes" in hockey began at Bear Hughes.
     */
    known?: readonly KnownPlayer[]
  } = {},
): Promise<PlayerMatch[]> {
  const q = query.trim()
  if (q.length < 2) return []
  /*
   * ⚠ NAME ORDER, NOT ID ORDER. The page search sorts by sleeperId first so
   * its collapse sees identified rows early; applied here it made the prefix
   * window an arbitrary slice by id — "kin" has dozens of prefix names, and
   * Kincaid's low Sleeper id fell outside the first 48 rows. Sorting by name
   * keeps a player's source rows adjacent (so the collapse still folds them)
   * and makes the window the first names alphabetically, which is what a
   * suggestion list is.
   */
  const orderBy = [
    { name: 'asc' as const },
    { sleeperId: { sort: 'desc' as const, nulls: 'last' as const } },
    { externalId: 'asc' as const },
  ]
  const prefix = {
    OR: [
      { name: { startsWith: q, mode: 'insensitive' as const } },
      { name: { contains: ` ${q}`, mode: 'insensitive' as const } },
    ],
  }
  const out: PlayerMatch[] = []
  const seen = new Set<string>()
  const add = (rows: CatalogRow[]) => {
    for (const m of collapseCatalog(rows, limit)) {
      const key = `${m.sport}:${m.externalId}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(m)
    }
  }
  /*
   * Up to four reads, each only when the ones before ran short: prefix
   * matches somebody rosters (see `preferIds`), prefix matches with a team
   * (8,536 identified NFL rows carry no team — the retired and the free
   * agents), prefix matches without one, then the plain contains-match.
   *
   * The prefix windows are wide on purpose. A case-insensitive prefix scan
   * costs the same whatever `take` says, and the caller ranks the result by
   * who is rostered, so handing it 200 rows instead of 24 is free relevance.
   *
   * ⚠ "COSTS THE SAME WHATEVER `take` SAYS" IS TRUE FOR A REASON WORTH NAMING: every pass
   * here is a SEQUENTIAL SCAN of all 138,048 rows, because no index can serve a
   * case-insensitive match on this column (see the note on `searchPlayers` above). The
   * take is free precisely because the scan is not.
   *
   * ⚠ AND THE ORDER OF THESE PASSES IS A COST DECISION, NOT ONLY A RELEVANCE ONE. With the
   * proposed trigram index in place the three ANCHORED prefix passes are served at every
   * query length, including two characters; the last pass is UNANCHORED (`%q%`) and pg_trgm
   * needs three characters to extract a trigram from one, so at two characters that pass
   * alone still scans (measured: 55.6 ms with the index present). Keeping it last is what
   * makes it the rare case rather than the common one.
   */
  const preferIds = opts.preferIds ?? []
  const known = opts.known ?? []
  const passes: Array<{ where: Record<string, unknown>; take: number }> = [
    ...(known.length > 0 ? [{ where: knownPlayersWhere(known), take: 60 }] : []),
    ...(preferIds.length > 0 ? [{ where: { ...prefix, sleeperId: { in: [...preferIds] } }, take: 200 }] : []),
    { where: { ...prefix, team: { not: null } }, take: 200 },
    { where: { ...prefix, team: null }, take: 60 },
    { where: { name: { contains: q, mode: 'insensitive' as const } }, take: 60 },
  ]
  for (const { where, take } of passes) {
    if (out.length >= limit) break
    const rows = await prisma.sportsPlayer.findMany({
      where: { ...where, ...(opts.sport ? { sport: opts.sport } : {}) },
      orderBy, take, select: CATALOG_SELECT,
    })
    add(await withoutDetectablyWrongHeadshots(rows ?? []))
  }
  return out.slice(0, limit)
}

/**
 * Which of the user's leagues roster this player ON THE USER'S OWN TEAM, and in
 * which slot.
 *
 * ⚠ YOUR ROSTER, NOT ANY ROSTER. This used to fetch every roster in each league
 * and report the first one containing the player — so any league where ANY
 * manager had him was listed as yours, wearing that manager's slot (searching
 * Josh Allen showed "STARTER" in 47 leagues the viewer didn't roster him in).
 * Ownership resolves through the claimed-team predicate — the same one
 * getPlayerImpact uses: LeagueTeam.claimedByUserId → the roster matched on
 * platformUserId, externalId OR our own User uuid. The third candidate is not
 * optional: without it only 38 of 106 claimed teams found their roster.
 *
 * Slot precedence matters: a player listed in both `players` and `starters` is a
 * STARTER, not a bench player. `players` is the catch-all, so it is checked last.
 */
type UnmatchedLeague = { leagueId: string; leagueName: string; platform: string }

/** Exported for tests only (`__tests__/player-finder-foreign-roster-ids.test.ts`); the card calls it through getPlayerDetail. */
export async function resolveLeagueSlots(
  sleeperId: string,
  leagueIds: string[],
  userId: string | null | undefined
): Promise<{ slots: LeagueSlot[]; unmatched: UnmatchedLeague[] }> {
  if (leagueIds.length === 0 || !userId) return { slots: [], unmatched: [] }

  const teams = await prisma.leagueTeam.findMany({
    where: { claimedByUserId: userId, leagueId: { in: leagueIds } },
    select: { leagueId: true, platformUserId: true, externalId: true },
  })
  /*
   * ⚠ NO EARLY RETURN ON ZERO CLAIMED TEAMS. This used to `return []` here,
   * which was right when the only rows were YOURS. Now a league where you have
   * no claimed team can still tell you who DOES have him — the second pass
   * below — so an empty claim set just means the first pass finds nothing.
   */

  const candidatesByLeague = new Map<string, Set<string>>()
  for (const t of teams) {
    const set = candidatesByLeague.get(t.leagueId) ?? new Set<string>()
    for (const c of [t.platformUserId, t.externalId, userId]) if (c) set.add(c)
    candidatesByLeague.set(t.leagueId, set)
  }
  // Your team's platform id per league — the ESPN teamId / Yahoo team number a deep link needs.
  const teamExternalIdByLeague = new Map<string, string>()
  for (const t of teams) if (t.externalId && !teamExternalIdByLeague.has(t.leagueId)) teamExternalIdByLeague.set(t.leagueId, t.externalId)
  const claimedLeagueIds = [...candidatesByLeague.keys()]
  const allCandidates = [...new Set([...candidatesByLeague.values()].flatMap((s) => [...s]))]

  // Every league you play, not only the claimed ones: the second pass names
  // leagues where someone else has him, and those need a name and a platform too.
  const leagues = await prisma.league.findMany({
    where: { id: { in: leagueIds } },
    select: { id: true, name: true, platform: true, sport: true, leagueType: true, platformLeagueId: true, season: true, bestBallMode: true, leagueVariant: true, settings: true },
  })
  const byId = new Map(leagues.map((l) => [l.id, l]))
  const bestBallIds = new Set(leagues.filter((l) => isBestBallLeagueRow(l)).map((l) => l.id))
  // ESPN rosters -> Sleeper ids through the identity chain before any scan below (rosterIdSpace.ts);
  // the id-space map the translator reads is built below, once the bridge verdicts are known.
  /*
   * 🛑 A ROSTER IN ANOTHER PLATFORM'S ID SPACE IS NEVER SCANNED FOR A SLEEPER ID.
   *
   * Only ESPN has a bridge to Sleeper ids (rosterIdSpace.ts). Fleaflicker, MFL, Fantrax and
   * Yahoo rosters arrive under the provider's own ids and `translateRostersByLeague` passes them
   * through untouched — and those ids are NUMBERS in the same range as Sleeper's. Measured on
   * production 2026-09-27: 44 of the 248 ids on the one Fleaflicker league's rosters are also real
   * Sleeper ids, so a raw `includes(sleeperId)` told a manager he rosters a player he does not (or
   * that a rival does). The coverage guard below could not catch it: it only looks at leagues with
   * NO hit, and a collision IS a hit. So these leagues are named as unchecked instead of scanned —
   * the same stance the game-day triage and the shares board already take ("counted, not read").
   */
  /*
   * EXCEPT A LEAGUE THE IDENTITY BRIDGE CAN READ (Phase 4, 2026-09-27). Fleaflicker and MFL ids reach
   * Sleeper ids through `PlayerIdentityMap` (bridgedRosterIds.ts). Such a league is scanned only when
   * most of it translates, and only in translated form — unbridged ids are DROPPED, because a raw
   * one is exactly the collision above.
   */
  const bridgedLeagues = await loadBridgedLeagues(leagues)
  const hisBridgeIds = bridgedLeagues.size > 0 ? await bridgeIdsForSleeperId(sleeperId) : {}
  const foreignLeagueIds = new Set(
    leagues
      // A native league of another sport too: its Rolling Insights ids collide with Sleeper's (rosterIdSpace.ts).
      .filter((l) => isForeignIdSpace(l.platform, l.sport) && !bridgedLeagues.get(l.id)?.readable)
      .map((l) => l.id),
  )
  /*
   * ⚠ BRIDGED FROM THE RAW ROSTER, BEFORE THE SHARED TRANSLATOR — which strips every foreign-id
   * roster (rosterIdSpace.ts). A readable bridged league is bridged here and then handed to the
   * translator as the Sleeper-id roster it now is; bridging AFTER the translator would find an
   * already-emptied roster.
   */
  // Concrete, not generic: `.map(genericFn)` over these union-typed reads inferred the bare constraint
  // and dropped `platformUserId`, which both passes below need.
  type RosterRead = { leagueId: string; platformUserId: string; playerData: unknown }
  const throughBridge = (r: RosterRead): RosterRead => {
    const b = bridgedLeagues.get(r.leagueId)
    return b?.readable ? { ...r, playerData: applyBridge(r.playerData, b.map) } : r
  }
  const idSpaceByLeague = new Map(
    leagues.map((l) => [l.id, bridgedLeagues.get(l.id)?.readable ? 'sleeper' : l.platform]),
  )
  const sportByLeague = new Map(leagues.map((l) => [l.id, l.sport]))

  const rosters = await translateRostersByLeague(
    (claimedLeagueIds.length > 0 && allCandidates.length > 0
      ? await prisma.roster.findMany({
          where: { leagueId: { in: claimedLeagueIds }, platformUserId: { in: allCandidates } },
          select: { leagueId: true, platformUserId: true, playerData: true },
        })
      : []
    ).map(throughBridge),
    idSpaceByLeague,
    sportByLeague,
  )

  const out: LeagueSlot[] = []
  const unmatched: UnmatchedLeague[] = []
  const claimed = new Set<string>()

  for (const r of rosters) {
    if (claimed.has(r.leagueId) || foreignLeagueIds.has(r.leagueId)) continue
    // The candidate union spans every claimed team; accept only a roster whose
    // platformUserId belongs to THIS league's own candidate set.
    if (!r.platformUserId || !candidatesByLeague.get(r.leagueId)?.has(r.platformUserId)) continue
    const pd = (r.playerData ?? {}) as Record<string, unknown>

    for (const key of SLOT_ORDER) {
      const arr = pd[key]
      if (!Array.isArray(arr)) continue
      if (!arr.map(String).includes(sleeperId)) continue

      const league = byId.get(r.leagueId)
      out.push({
        leagueId: r.leagueId,
        leagueName: league?.name ?? 'League',
        platform: String(league?.platform ?? 'manual').toLowerCase(),
        format: league?.leagueType ?? null,
        sport: league?.sport ? String(league.sport) : null,
        platformLeagueId: league?.platformLeagueId ?? null,
        season: league?.season ?? null,
        teamExternalId: teamExternalIdByLeague.get(r.leagueId) ?? null,
        slot: slotLabel(key),
        isYours: true,
        owner: null,
        bestBall: bestBallIds.has(r.leagueId),
      })
      claimed.add(r.leagueId)
      break
    }
  }

  /*
   * ── Second pass: leagues where he is NOT on your roster ─────────────────
   *
   * "Every platform, every league" was only ever "every league where YOU have
   * him". The handoff's table carries a fourth kind of row — `NOT YOURS ·
   * rostered by @tashaR · Trade for him →` — and the trade half of the screen
   * cannot exist without it: you cannot pitch a trade for a player without
   * knowing who to pitch it to.
   *
   * ⚠ SCANNED IN MEMORY, NOT THROUGH A JSON PATH FILTER, ON PURPOSE. A
   * `playerData` path filter that matched the wrong id vocabulary (string
   * against number, or a different key) would return nothing and this pass
   * would quietly report him unrostered everywhere — indistinguishable from
   * the truth. Reading the arrays through the same `String()` fold the first
   * pass and `getPlayerImpact` use means all three agree on what "on a roster"
   * means, and a miss is a real miss.
   *
   * The cost is one roster read per league scanned. A typical account is a
   * dozen leagues of twelve rosters; the largest production account is ~65
   * played leagues, and `getPlayerImpact` already runs three queries per league
   * on this page, so this is not the expensive part.
   */
  const unclaimed = leagueIds.filter((id) => !claimed.has(id))
  if (unclaimed.length > 0) {
    const everyRoster = await translateRostersByLeague(
      (
        await prisma.roster
          .findMany({
            where: { leagueId: { in: unclaimed } },
            select: { leagueId: true, platformUserId: true, playerData: true },
          })
          .catch(() => [] as Array<{ leagueId: string; platformUserId: string; playerData: unknown }>)
      ).map(throughBridge),
      idSpaceByLeague,
      sportByLeague,
    )

    const held = new Map<string, { platformUserId: string; slot: string }>()
    for (const r of everyRoster) {
      if (held.has(r.leagueId) || foreignLeagueIds.has(r.leagueId)) continue
      const pd = (r.playerData ?? {}) as Record<string, unknown>
      for (const key of SLOT_ORDER) {
        const arr = pd[key]
        if (!Array.isArray(arr)) continue
        if (!arr.map(String).includes(sleeperId)) continue
        held.set(r.leagueId, { platformUserId: r.platformUserId, slot: slotLabel(key) })
        break
      }
    }

    /*
     * ⚠ A MISS IS ONLY A MISS ON ROSTERS THAT SPEAK SLEEPER IDS. ESPN and Yahoo
     * rosters arrive under the provider's own ids (the ESPN importer's header
     * says so), and a Sleeper-id scan of them finds nobody — which, left
     * alone, reads as "not rostered anywhere in that league". A direct hit
     * above is still a hit; it is the leagues with NO hit whose rosters are
     * sampled against our player table, in one query, and named as unchecked
     * when they do not resolve. See rosterIdCoverage.ts.
     */
    const missed = unclaimed.filter((id) => !held.has(id))
    if (missed.length > 0) {
      const byLeague = new Map<string, unknown[]>()
      for (const r of everyRoster) {
        if (held.has(r.leagueId) || foreignLeagueIds.has(r.leagueId)) continue
        const arr = byLeague.get(r.leagueId) ?? []
        arr.push(r.playerData)
        byLeague.set(r.leagueId, arr)
      }
      const samples = new Map<string, string[]>()
      for (const [id, pds] of byLeague) samples.set(id, sampleRosterIds(pds, 60))
      const all = [...new Set([...samples.values()].flat())]
      const knownRows =
        all.length > 0
          ? await prisma.sportsPlayer
              // Only NFL leagues reach the coverage check below (another sport's is skipped), so only NFL
              // players may vouch for a sample — Sleeper reuses ids across its sports.
              .findMany({ where: { sport: 'NFL', sleeperId: { in: all } }, select: { sleeperId: true }, distinct: ['sleeperId'] })
              .catch(() => [] as Array<{ sleeperId: string | null }>)
          : []
      const known = new Set(knownRows.map((r) => r.sleeperId).filter((x): x is string => Boolean(x)))
      for (const id of missed) {
        // He is a Sleeper id, so an NFL player: a league of another sport cannot hold him, and naming
        // it "unchecked" would invent a gap. It is never scanned either (foreignLeagueIds).
        if (isKnownNonNflSport(byId.get(id)?.sport)) continue
        // Another platform's ids: unchecked by definition, no sample needed — but only when
        // something was imported (no rosters at all is a different gap, as below).
        /*
         * A bridged league we CAN read still cannot see a player the bridge does not know — a kicker,
         * a defense, a deep bench body FantasyCalc does not value. Every roster slot he could fill was
         * dropped as unbridged, so "not here" would be a guess. Name it unchecked for him instead.
         */
        const bridged = bridgedLeagues.get(id)
        const blindToHim = Boolean(bridged?.readable && !hisBridgeIds[bridged.column])
        if (foreignLeagueIds.has(id) || blindToHim) {
          if (!everyRoster.some((r) => r.leagueId === id)) continue
          const league = byId.get(id)
          unmatched.push({
            leagueId: id,
            leagueName: league?.name ?? 'League',
            platform: String(league?.platform ?? 'manual').toLowerCase(),
          })
          continue
        }
        const sample = samples.get(id) ?? []
        // No rosters at all is a different gap (nothing imported); only a
        // vocabulary mismatch is reported here.
        if (sample.length === 0) continue
        if (rosterIdCoverage(sample, known).usable) continue
        const league = byId.get(id)
        unmatched.push({
          leagueId: id,
          leagueName: league?.name ?? 'League',
          platform: String(league?.platform ?? 'manual').toLowerCase(),
        })
      }
    }

    if (held.size > 0) {
      const owners = await prisma.leagueTeam
        .findMany({
          where: { leagueId: { in: [...held.keys()] } },
          select: {
            leagueId: true,
            externalId: true,
            platformUserId: true,
            ownerName: true,
            teamName: true,
            avatarUrl: true,
          },
        })
        .catch(
          () =>
            [] as Array<{
              leagueId: string
              externalId: string
              platformUserId: string | null
              ownerName: string
              teamName: string
              avatarUrl: string | null
            }>
        )

      for (const [leagueId, h] of held) {
        const league = byId.get(leagueId)
        const base = {
          leagueId,
          leagueName: league?.name ?? 'League',
          platform: String(league?.platform ?? 'manual').toLowerCase(),
          format: league?.leagueType ?? null,
          sport: league?.sport ? String(league.sport) : null,
          platformLeagueId: league?.platformLeagueId ?? null,
          season: league?.season ?? null,
          teamExternalId: teamExternalIdByLeague.get(leagueId) ?? null,
          bestBall: bestBallIds.has(leagueId),
        }
        /*
         * If the holder is one of YOUR candidate ids after all — the first pass
         * can miss a roster the claim predicate did not reach — it is yours,
         * with the real slot, not "NOT YOURS" wearing your own team name.
         */
        if (candidatesByLeague.get(leagueId)?.has(h.platformUserId)) {
          out.push({ ...base, slot: h.slot, isYours: true, owner: null })
          continue
        }
        // Joined on the owner id, then on the platform roster id — both are
        // how the importers key a team, depending on the platform.
        const team =
          owners.find((t) => t.leagueId === leagueId && t.platformUserId === h.platformUserId) ??
          owners.find((t) => t.leagueId === leagueId && t.externalId === h.platformUserId) ??
          null
        out.push({
          ...base,
          slot: 'NOT YOURS',
          isYours: false,
          owner: team
            ? { teamName: team.teamName, ownerName: team.ownerName, avatarUrl: team.avatarUrl, externalId: team.externalId }
            : null,
        })
      }
    }
  }

  return { slots: out, unmatched }
}

export async function getPlayerDetail(
  playerReference: string,
  userLeagueIds: string[],
  /**
   * ⚠ REQUIRED FOR THE GAME-DAY SECTION, AND OPTIONAL SO NOTHING ELSE BREAKS.
   * Without it we can still say which leagues roster this player; we cannot say
   * which of them is YOURS to act on, because roster ownership resolves through
   * the claimed-team predicate, not through the league list.
   */
  userId?: string | null,
  opts: {
    /**
     * False when the viewer's plan does not include player depth (lib/core-app/coreDepthAccess.ts):
     * the free-agent pickups are then neither computed nor sent. The bench swaps in `impact` are
     * unaffected — they are the free "in your leagues" answer.
     */
    includeMoves?: boolean
  } = {},
): Promise<PlayerDetail | null> {
  const includeMoves = opts.includeMoves !== false
  const { sport: refSport, externalId, source: refSource } = parsePlayerRef(playerReference)

  /*
   * ⚠ TWO CACHES, AND WHAT IS NOT IN THEM. On game day the same few injured
   * players are opened by many managers within minutes, and every open used to
   * run a dozen reads. Everything that depends only on the PLAYER — his row,
   * his injury, his stats, his projection, rank, snap share and defender value
   * — is read once per minute per player and served to everyone (loadPlayerFacts);
   * everything that depends on the WEEK — the schedule rows and the kickoff map —
   * once per minute per sport (loadWeekSchedule). Nothing keyed on the USER is
   * cached here: which of your leagues roster him, the impact per league and the
   * pickup engine run for every request, because a manager's own rosters are
   * theirs alone. Stale-while-revalidate: a stale entry is served at once and
   * refreshed behind the request, so no reader waits on the refresh, and a
   * failed refresh keeps the last good value (staleWhileRevalidate.ts).
   *
   * A minute is the ceiling on how old an injury designation can be here; the
   * feeds behind it move every five (alert-sweep fold) to fifteen (import-injuries).
   */
  const facts = await playerFacts.get(cardFactsKey(refSport, externalId, refSource), () =>
    loadPlayerFacts(refSport, externalId, refSource),
  )
  if (!facts) return null
  const { row, identityResolved, injury, injuryTimeline, seasonStats, projection, afProjection, afBaseline, snapShare, idpValue, positionRank: rank } = facts

  // Sleeper ids are reused between sports. Only leagues of this athlete's
  // sport may participate in roster, impact, and pickup reads.
  const scopedLeagueIds = userLeagueIds.length > 0
    ? (await prisma.league.findMany({
        where: { id: { in: userLeagueIds } },
        select: { id: true, sport: true },
      })).filter((league) => String(league.sport ?? 'NFL').toUpperCase() === row.sport).map((league) => league.id)
    : []

  const nonNflBridge = row.sport !== 'NFL'
    ? await resolveNonNflLeagueSlots(row, scopedLeagueIds, userId)
    : null
  const resolvedSlots = nonNflBridge ?? (identityResolved
    ? await resolveLeagueSlots(row.sleeperId!, scopedLeagueIds, userId)
    : null)
  const rosterIdentityResolved = nonNflBridge?.resolved ?? identityResolved
  const leagues: SectionState<LeagueSlot[]> = !resolvedSlots || !rosterIdentityResolved
    ? {
        available: false,
        reason:
          'we have no platform id for this player, so we cannot tell which of your leagues roster him',
      }
    : { available: true, data: resolvedSlots.slots }
  const rosterCoverage: PlayerDetail['rosterCoverage'] = { unmatched: resolvedSlots?.unmatched ?? [] }
  const age = describeAge('player_bio', row.fetchedAt)

  /*
   * ⚠ KEYED ON sleeperId, WHICH IS NULLABLE — the same bridge every other
   * cross-league feature here depends on. No Sleeper id means we cannot find him
   * on a roster at all, which is a different statement from "he is on none of
   * your teams" and must not be rendered as one.
   */
  const impactRows =
    userId && row.sport === 'NFL' && row.sleeperId
      ? await getPlayerImpact(row.sleeperId, userId, { leagueIds: scopedLeagueIds }).catch(() => null)
      : null

  const dailyImpact = userId && row.sport !== 'NFL' && leagues.available
    ? await getFinderDailyImpact({ ...row, status: injury.available ? injury.data.status : null },
      leagues.data, userId, includeMoves).catch(() => null)
    : null
  const allImpactRows = row.sport === 'NFL' ? impactRows : dailyImpact?.impact ?? null

  const impact: PlayerDetail['impact'] = allImpactRows
    ? { available: true, data: allImpactRows }
    : {
        available: false,
        reason: !userId
          ? 'sign in to see which of your leagues this affects'
          : row.sport !== 'NFL'
            ? 'no league-scored lineup outlook is available for this sport or roster identity'
          : !row.sleeperId
            ? 'we hold no Sleeper id for this player, so we cannot locate him on your rosters'
            : 'we could not read your rosters for this player',
      }

  /*
   * ⚠ THE OUTSIDE HALF OF "THE MOVE TO MAKE". `impact` prices the bench swap
   * under each league's own scoring; this adds who is UNROSTERED and better,
   * with a real claim link, via the same engine the Player Command Center uses.
   * Bounded on purpose: only leagues where he is on YOUR roster, starters
   * first, capped — the engine scans a whole league's rosters per call, and
   * this is a page view, not a cron. A league the engine cannot answer for is
   * dropped rather than guessed at; if none survive, the section says so.
   */
  const MOVE_LEAGUE_CAP = 4
  const moveLeagues =
    includeMoves && userId && row.sport === 'NFL' && row.sleeperId && leagues.available
      ? leagues.data
          // Only leagues where he is on YOUR roster have a hole for a pickup to fill.
          .filter((l) => l.isYours)
          .sort((a, b) => Number(b.slot === 'STARTER') - Number(a.slot === 'STARTER'))
          .slice(0, MOVE_LEAGUE_CAP)
      : []

  const moveRows = row.sport !== 'NFL' ? dailyImpact?.moves ?? [] : (
    await Promise.all(
      moveLeagues.map(async (l) => {
        const r = await resolveReplacementOptions({
          appUserId: userId!,
          leagueId: l.leagueId,
          affectedPlayerId: row.sleeperId!,
        }).catch(() => null)
        if (!r || r.freeAgentOptions.length === 0) return null
        return {
          leagueId: l.leagueId,
          leagueName: l.leagueName,
          platform: l.platform,
          projectionWeek: r.projectionWeek,
          affectedProjection: r.affectedProjection,
          freeAgents: r.freeAgentOptions,
          claimTarget: r.claimTarget,
        }
      })
    )
  ).filter((m): m is RecommendedMove => m !== null)

  const recommendedMoves: PlayerDetail['recommendedMoves'] =
    moveRows.length > 0
      ? { available: true, data: moveRows }
      : {
          available: false,
          reason: !includeMoves
            ? 'pickup options are part of AF Pro'
            : !userId
            ? 'sign in to see pickup options for your own leagues'
            : row.sport !== 'NFL'
              ? 'no period-priced unrostered players are available for this sport and league'
            : !row.sleeperId
              ? 'we hold no Sleeper id for this player, so we cannot weigh him against your rosters'
              : !leagues.available || leagues.data.every((l) => !l.isYours)
                ? 'he is not on any of your rosters, so there is no lineup hole to fill'
                : 'no unrostered player we can price would fill his slot in the leagues we checked',
        }

  /*
   * His game this week, for the lineup lock, from the week's rows (cached per
   * sport for a minute); the club is matched in memory, because SportsGame holds
   * provider display names and `row.team` holds an abbreviation (nextGameMap.ts).
   */
  const sched = await weekSchedule.get(row.sport, () => loadWeekSchedule(row.sport))
  // Basketball, hockey and baseball are looked up by date: their rows carry no week (finderNextGames.ts).
  const nextGames = isDatedGamesSport(row.sport) ? await loadFinderNextGames(row.sport, row.team) : undefined
  const game: PlayerDetail['game'] = nextGames
    ? gameFromNextGames(nextGames, sched.week)
    : row.sport === 'NCAAF'
    ? await collegePlayerGame(sched.games, row.team, sched.week)
    : playerGame(sched.games, normalizeTeamAbbrev(row.team), sched.week)
  // Every club's kickoff, for the bench candidates' locks — the same rows, no second read.
  const kickoffs = sched.kickoffs
  const scheduleWeek = sched.week ? { season: sched.week.season, week: sched.week.week } : null
  const kickoffsUnresolved = sched.unresolved

  return {
    player: {
      externalId: row.externalId,
      sport: row.sport,
      source: row.source,
      sleeperId: row.sleeperId,
      name: row.name,
      position: row.position,
      team: row.team,
      imageUrl: asHeadshotUrl(row.imageUrl),
      number: row.number,
      // YOUR rosters only — a league where another manager has him is not one
      // you roster him in, and the header line says "on N of your leagues".
      rosteredIn: leagues.available ? leagues.data.filter((l) => l.isYours).length : null,
      platforms: leagues.available
        ? [...new Set(leagues.data.filter((l) => l.isYours).map((l) => l.platform))]
        : [],
    },
    identityResolved: rosterIdentityResolved,
    idpValue,
    bio: { height: row.height, weight: row.weight, age: row.age, college: row.college },
    injury,
    injuryTimeline,
    seasonStats,
    leagues,
    rosterCoverage,
    impact,
    projection,
    afProjection,
    afBaseline,
    game,
    ...(nextGames ? { nextGames } : {}),
    kickoffs,
    scheduleWeek,
    kickoffsUnresolved,
    snapShare,
    positionRank: rank,
    recommendedMoves,
    freshness: { label: age.label, stale: age.stale },
  }
}

const CARD_FACTS_TTL_MS = 60_000
const CARD_FACTS_CAP = 500
const WEEK_SCHEDULE_TTL_MS = 60_000

function cardFactsKey(sport: string | null | undefined, externalId: string, source: string | null | undefined): string {
  return `${sport ?? '*'}~${source ?? '*'}:${externalId}`
}

const playerFacts = createSwrCache<Awaited<ReturnType<typeof loadPlayerFacts>>>({ ttlMs: CARD_FACTS_TTL_MS, cap: CARD_FACTS_CAP })
const weekSchedule = createSwrCache<Awaited<ReturnType<typeof loadWeekSchedule>>>({ ttlMs: WEEK_SCHEDULE_TTL_MS, cap: 8 })

/** Tests and ops: drop every cached card fact and schedule. */
export function clearPlayerCardCache(): void {
  playerFacts.clear()
  weekSchedule.clear()
  clearFinderNextGamesCache()
}

/** Hit/miss/refresh counters and the number of players held, for a health read. */
export function playerCardCacheStats() {
  return { facts: playerFacts.stats(), schedule: weekSchedule.stats(), players: playerFacts.size() }
}

/**
 * Everything about the player that is the same for every reader: his row,
 * identity set, injury claim, season stats, projection, rank, snap share and
 * defender value. Null when the reference resolves to nobody.
 */
async function loadPlayerFacts(
  refSport: string | null | undefined,
  externalId: string,
  refSource: string | null | undefined = null,
) {

  /*
   * ⚠ SPORT-SCOPED AND EXPLICITLY ORDERED, BOTH FOR THE SAME REASON. `externalId`
   * is a provider id that only means anything inside one sport, so an unscoped
   * lookup can match several unrelated athletes; and an unordered findFirst then
   * picks between them on whatever order the planner happened to return, which is
   * why this page showed a different person run to run. Scoping fixes the ambiguity
   * and the ordering makes the remaining case (same sport, duplicated row) stable
   * rather than a coin flip.
   */
  /*
   * 🛑 `nulls: 'last'` IS LOAD-BEARING. Postgres sorts NULLS FIRST on a DESC order, so
   * `{ sleeperId: 'desc' }` alone returns the row WITHOUT a platform id in preference to
   * the one with it — the exact opposite of what the ordering is here to do.
   *
   * Measured on DeVonta Smith (WR, PHI): externalId `6503` exists twice, as a
   * rolling_insights row carrying sleeperId 7525 and as a `backfill` row carrying none.
   * The bare DESC picked the backfill row, so `identityResolved` was false, no sibling
   * externalIds were gathered, and the season-stats join collapsed to
   * `source: 'backfill'` — which owns no stat rows. His page reported "no season
   * statistics ingested for this player" while nine rows across five seasons sat in the
   * table. The name join used to paper over this by matching regardless of which row won.
   */
  /*
   * 🛑 AND SCOPED TO THE SOURCE, OR REFUSED. Sport alone did not make the id unique:
   * SOCCER `1100` is Haaland (api_football) and James Daly (rolling_insights), and the
   * newest row won. `selectRowForExternalRef` keeps the ordering above (Sleeper id first,
   * then freshest) but takes the ref's own source when it names one, and refuses a
   * source-less ref whose rows describe different men rather than picking one.
   */
  const candidates = await prisma.sportsPlayer.findMany({
    where: refSport ? { externalId, sport: refSport } : { externalId },
    orderBy: [{ sleeperId: { sort: 'desc', nulls: 'last' } }, { fetchedAt: 'desc' }],
    take: 20,
    select: {
      externalId: true, sleeperId: true, name: true, position: true, team: true,
      imageUrl: true, number: true, height: true, weight: true, age: true,
      // `source` is required, not decorative: an externalId means nothing without
      // the provider that minted it. See the identity-pair note below.
      college: true, sport: true, fetchedAt: true, source: true,
    },
  })
  const picked = selectRowForExternalRef(candidates ?? [], refSource)
  if (!picked) return null

  /*
   * 🛑 A VENDOR ROW'S SLEEPER ID IS A NAME MATCH, AND IT CAN NAME SOMEBODY ELSE. Measured
   * 2026-10-12: TheSportsDB's `tsdb_34249738` "Byron Murphy DT Seattle Seahawks" carries
   * 5864 — the Vikings CB. Opening it showed a DT/Seattle header over the CB's leagues,
   * projection and rank. When the Sleeper row for that id contradicts the clicked row
   * (name or position group), the id is not this man's: drop it, so nothing Sleeper-keyed
   * is attached. "Unresolved" is true; "the CB's fantasy life" was not.
   */
  /*
   * The card's face. NFL DL Cam Jackson (Rolling Insights 8966) carried NCAAB forward Cameron
   * Jackson's cutout here, mirrored by the image cron; `asHeadshotUrl` only checks the shape.
   */
  let row = (await withoutDetectablyWrongHeadshots([picked]))[0] ?? picked
  if (row.sleeperId && row.source !== 'sleeper') {
    const owner = await prisma.sportsPlayer
      .findFirst({
        where: { sport: row.sport, source: 'sleeper', sleeperId: row.sleeperId },
        select: { name: true, position: true },
      })
      .catch(() => null)
    if (owner && !rowsDescribeSamePlayer(owner, row)) row = { ...row, sleeperId: null }
  }

  const identityResolved = Boolean(row.sleeperId)

  /*
   * 🛑 EVERY LOOKUP BELOW USED TO MATCH ON NAME, AND NAMES ARE NOT IDENTITIES.
   *
   * `playerName equals row.name` (case-insensitive) attached ANOTHER PLAYER'S career to
   * this page whenever two people share a name. Measured in production 2026-08-29: 218
   * NFL names are held by two or more distinct players (548 players), and 61 of those
   * names carry season stats. Worked example — "DeVonta Smith" is both the Eagles WR
   * (sleeperId 7525) and a Panthers CB (13977); all nine stat rows belong to the WR, so
   * the CB's page rendered the receiver's 2021-2025 seasons as his own.
   *
   * The identity set: this player's own externalId, plus every externalId belonging to a
   * SportsPlayer row that shares his sleeperId. One player has up to three rows here —
   * rolling_insights, sleeper and thesportsdb each mint their own externalId — and the
   * stats table is keyed on whichever the writer used, so gathering the set is what keeps
   * the cross-provider merge below working while binding it to one person.
   */
  /*
   * 🛑 THE PAIR IS (SOURCE, EXTERNALID). MATCHING ON THE ID ALONE IS A BUG I SHIPPED.
   *
   * Provider ids are bare integers with no namespace, so the SAME STRING NAMES
   * DIFFERENT PEOPLE in different feeds. Measured in production: `3167` is Kendrick
   * Bourne (WR) to rolling_insights and Adam Butler (DL) to api_sports. An id-only set
   * put Butler's 2025 defensive line — `defense.sacks 1` — on Bourne's page, which is
   * the same wrong-player defect this join was written to fix, arriving through a
   * different key.
   *
   * So the identity of a stat row is (source, playerId), and it only matches a
   * SportsPlayer row of the SAME source. api_sports has 168 stat rows and NO player
   * rows at all, so nothing there can be attributed this way — correctly, since the
   * only thing that ever "matched" it was a collision.
   */
  const identityPairs: Array<{ source: string; playerId: string }> = [
    { source: row.source, playerId: row.externalId },
  ]
  if (row.sleeperId) {
    const siblings = await prisma.sportsPlayer
      .findMany({
        where: { sport: row.sport, sleeperId: row.sleeperId },
        select: { externalId: true, source: true },
      })
      .catch(() => [] as Array<{ externalId: string; source: string }>)
    for (const s of siblings) {
      if (s.externalId && s.source) identityPairs.push({ source: s.source, playerId: s.externalId })
    }
  }

  /*
   * ⚠ INJURIES STAY ON THE NAME, BECAUSE THE ID DOES NOT EXIST TO JOIN ON.
   *
   * `SportsInjury.playerId` is populated by rolling_insights, api_sports and sleeper —
   * and by ESPN on ZERO of its 2,747 NFL rows, which is the writer this page depends on
   * ("Injuries come from the ESPN writer — TheSportsDB serves none at all"). An id join
   * here would drop the entire injury feed rather than bind it correctly.
   *
   * So guard the ambiguity instead of pretending it away: when the name belongs to more
   * than one player in this sport, REFUSE rather than guess. On this data that suppresses
   * 25 of 1,250 live NFL designations — a 2% cost to never tell a manager the wrong man
   * is out. An unresolved identity is also refused: without a sleeperId we cannot even
   * ask whether the name is shared.
   */
  const nameSharers = await prisma.sportsPlayer
    .findMany({
      where: { sport: row.sport, name: { equals: row.name, mode: 'insensitive' },
        ...(row.sport === 'NFL' ? { sleeperId: { not: null } } : { source: 'rolling_insights' }) },
      select: { sleeperId: true, externalId: true, name: true, position: true, team: true },
      distinct: row.sport === 'NFL' ? ['sleeperId'] : ['externalId'],
      take: 5,
    })
    .catch(() => [] as Array<{ sleeperId: string | null; externalId: string; name: string; position: string | null; team: string | null }>)
  const nameIsAmbiguous = row.sport === 'NFL' ? nameSharers.length > 1
    : nameSharers.length !== 1 || !rowsDescribeSamePlayer(nameSharers[0]!, row)

  // One row per source. The freshest says the word; the earliest row of that
  // word says WHEN — the live game-window fold is always freshest and used to
  // hide ESPN's report time behind it (designationOnset.ts).
  const injuryRows = nameIsAmbiguous
    ? []
    : await prisma.sportsInjury
        .findMany({
          where: { sport: row.sport, playerName: { equals: row.name, mode: 'insensitive' } },
          orderBy: { fetchedAt: 'desc' },
          take: 8,
          select: { status: true, description: true, date: true, fetchedAt: true, expiresAt: true },
        })
        .catch(() => [] as Array<{ status: string | null; description: string | null; date: Date | null; fetchedAt: Date; expiresAt: Date | null }>)
  const injuryRow = designationOnset(injuryRows)

  /*
   * The timeline beside the status (injuryTimeline.ts): the designation before this one and ESPN's
   * estimated return. A deeper read than the eight rows above — ESPN keeps one row per update, ~4.5 a
   * player — behind the SAME name-ambiguity guard, so it annotates exactly the rows the card trusts.
   */
  const timelineRows =
    nameIsAmbiguous || !injuryRow
      ? []
      : await prisma.sportsInjury
          .findMany({
            where: { sport: row.sport, playerName: { equals: row.name, mode: 'insensitive' } },
            orderBy: { fetchedAt: 'desc' },
            take: 40,
            select: { status: true, date: true, fetchedAt: true, source: true, raw: true },
          })
          .catch(() => [] as Array<{ status: string | null; date: Date | null; fetchedAt: Date; source: string; raw: unknown }>)
  const injuryTimeline: InjuryTimeline | null = injuryRow
    ? injuryTimelineFromRows({ rows: timelineRows, current: { status: injuryRow.status, reportedAt: injuryRow.reportedAt }, now: new Date() })
    : null

  const injury: SectionState<{ status: string | null; description: string | null; reportedAt: Date | null }> =
    injuryRow
      ? {
          available: true,
          data: { status: injuryRow.status, description: injuryRow.description, reportedAt: injuryRow.reportedAt },
        }
      : {
          available: false,
          reason: nameIsAmbiguous
            ? `more than one ${row.sport} player is named ${row.name}, and the injury feed carries no id to tell them apart — so we will not guess`
            : 'no injury designation on file — which is not the same as healthy',
        }

  /*
   * A NAME IS ONLY DANGEROUS WHEN IT IS SHARED — so drop it exactly then, and not before.
   *
   * ⚠ AN ID-ONLY JOIN WAS TRIED FIRST AND IS THE WRONG FIX. Measured against production:
   * matching solely on the identity set reaches 1,195 players where the name reached
   * 1,961 — it would have silently emptied the stats panel for 766 people. The cause is
   * that 4,026 of 9,875 resolvable stat rows are keyed on an externalId that exists only
   * on a SportsPlayer row with a NULL sleeperId, so nothing links them to the page. That
   * trades a wrong-data bug for a missing-data bug on six times as many pages.
   *
   * What actually distinguishes the two cases is ambiguity, which is already computed
   * above for injuries. When 218 NFL names are shared by two or more players, only those
   * names can contaminate; for the rest the name IS the player. So:
   *
   *   shared name  -> identity set ONLY. Narrow, occasionally empty, never someone else's.
   *   unique name  -> identity set OR name. Full coverage, and there is no one to confuse
   *                   him with.
   *
   * On the worked example that means the Panthers CB gets nothing (correct — he has no
   * ingested stats) instead of the Eagles receiver's five seasons, while the receiver
   * keeps all nine of his rows.
   */
  const stats = await prisma.playerSeasonStats
    .findMany({
      where: {
        sport: row.sport,
        OR: [
          ...identityPairs,
          ...(nameIsAmbiguous ? [] : [{ playerName: { equals: row.name, mode: 'insensitive' as const } }]),
        ],
      },
      orderBy: { season: 'desc' },
      take: 10,
      select: { season: true, stats: true },
    })
    .catch(() => [])

  /*
   * ONE ROW PER SEASON, MERGED ACROSS PROVIDERS.
   *
   * `playerSeasonStats` holds a row per (player, season, provider), and the
   * providers carry different stat vocabularies for the same year - measured on
   * Brock Purdy, 2024 arrives twice: `sacks / fumbles / completions /
   * games_played` from one and `Passing Yards / Rushing Yards / Passing
   * Touchdowns` from another. Rendered raw that printed "2024" twice with
   * different numbers under each, which reads as a bug, and it also threw
   * React's duplicate-key warning because the season was the list key.
   *
   * Merged rather than de-duplicated by picking a winner: both rows are real
   * statistics for that season, and choosing one would silently drop whichever
   * vocabulary the reader came for. Earlier rows win a key collision because the
   * query is `season desc` and provider rows are otherwise unordered - a stable
   * rule, so the same page renders the same way twice.
   *
   * `take` is 10 rather than 5 because the cap now counts provider rows, not
   * seasons; five seasons of a two-provider player needed ten.
   */
  /*
   * ⚠ ONE PROVIDER STORES AN ENVELOPE WHERE THE OTHERS STORE A STAT MAP.
   *
   * 168 NFL rows — every api_sports row, all season 2025 — hold the raw provider
   * payload rather than the stats: `{ sport, teams, season, provider, fetchedAt,
   * flattened }`. Rendered by the page's `Object.entries(stats).slice(0, 6)` that
   * printed the WRAPPER as though it were statistics, and because `teams` is an array
   * it came out as "teams [object Object] · provider api_sports · fetchedAt …" on a
   * public page.
   *
   * `flattened` is the real stat map, keyed `defense.sacks`, `rushing.yards`. The group
   * prefix is deliberately KEPT: rolling_insights writes bare `sacks` / `tackles`, and
   * stripping the prefix to match would merge `rushing.yards` and `receiving.yards` into
   * one `yards` and silently pick whichever landed first. A qualified key is uglier than
   * a bare one and is the only version that is true.
   */
  const unwrapStats = (raw: unknown): Record<string, string> => {
    if (!raw || typeof raw !== 'object') return {}
    const obj = raw as Record<string, unknown>
    const inner = obj.flattened
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      return inner as Record<string, string>
    }
    return obj as Record<string, string>
  }

  const bySeason = new Map<string, Record<string, string>>()
  for (const s of stats) {
    const merged = bySeason.get(s.season) ?? {}
    for (const [k, v] of Object.entries(unwrapStats(s.stats))) {
      /*
       * Skip nested values outright. Only scalars belong in a stat line, and anything
       * else reaching the renderer becomes "[object Object]" — which is how this defect
       * presented in the first place.
       */
      if (v !== null && typeof v === 'object') continue
      if (!(k in merged)) merged[k] = v as string
    }
    bySeason.set(s.season, merged)
  }

  const seasonStats: SectionState<Array<{ season: string; stats: Record<string, string> }>> =
    bySeason.size > 0
      ? {
          available: true,
          data: [...bySeason.entries()].map(([season, stats]) => ({ season, stats })),
        }
      : { available: false, reason: 'no season statistics ingested for this player' }

  /*
   * ⚠ EVERYTHING BELOW HANGS ON `sleeperId`, AND IT IS NULLABLE. The projection
   * feed is keyed by Sleeper id; a player we hold only under a TheSportsDB
   * external id cannot be joined to it at all. That is a real and common gap —
   * `sleeperId` is NFL-only and covers 87.2% of the table — so it produces an
   * explicit "we can't price this one", never a zero.
   */
  const projectionWeek = row.sport === 'NFL' && row.sleeperId ? await latestProjectionWeek() : null
  const projKey = row.sport === 'NFL' ? row.sleeperId ?? '' : ''

  const projRow = projectionWeek
    ? (await lookupProjections([projKey], projectionWeek)).get(projKey)
    : undefined

  const projection: PlayerDetail['projection'] = projRow
    ? {
        available: true,
        data: {
          points: Math.round(projRow.projectedPoints * 100) / 100,
          season: projectionWeek!.season,
          week: projectionWeek!.week,
        },
      }
    : {
        available: false,
        reason: row.sport !== 'NFL'
          ? 'weekly provider projections are not available for this sport'
          : row.sleeperId
          ? 'this week’s projection feed does not carry this player'
          : 'we hold no Sleeper id for this player, and the projection feed is keyed by one',
      }

  /*
   * ⚠ RANK IS COMPUTED ONLY WHEN THE PLAYER HIMSELF IS PROJECTED. Ranking a player
   * the feed never priced would place him last among everyone it did — a confident
   * "WR143 of 143" built entirely from his absence.
   */
  /*
   * Snap share, from the game logs rather than from a provider feed.
   *
   * The computation lives in `snapShare.ts` because the defence hub needs the same answer for a
   * whole roster at once. Inlined here it would have to be copied there, and two copies of a
   * derived number disagree eventually — on the same player, on the same afternoon.
   */
  const snapShare: PlayerDetail['snapShare'] = await loadSnapShare(prisma, {
    sleeperId: row.sleeperId,
    position: row.position,
    sport: row.sport,
  })

  /*
   * ⚠ GATED ON POSITION SO A QUARTERBACK DOES NOT PAY FOR A QUERY THAT CANNOT MATCH HIM. The
   * board holds defenders only, so a non-defender lookup is a guaranteed miss.
   *
   * ⚠ AND THIS READS A PRECOMPUTED CACHE — it never builds the board. Building costs ~27s
   * because replacement level can only be found by pricing the whole pool, so a lazy read would
   * hand the first visitor after each expiry a 27-second page. The writer is
   * `/api/cron/adp-refresh`; a miss here means "not computed yet", which renders as nothing.
   */
  const idpValue: PlayerDetail['idpValue'] =
    row.sport === 'NFL' && isIdpPosition(row.position)
      ? await getCanonicalDefenderValue({ prisma, sleeperId: row.sleeperId })
      : null

  const rankRow = projRow ? (await positionRanks([projKey], projectionWeek)).get(projKey) : undefined
  const rank: PlayerDetail['positionRank'] = rankRow
    ? {
        available: true,
        data: { rank: rankRow.rank, outOf: rankRow.outOf, position: rankRow.position },
      }
    : {
        available: false,
        reason: 'a rank needs this player to appear in the projection set, and he does not',
      }

  /*
   * AllFantasy's own engine, same week and same Sleeper-id key as the provider row above. Read once
   * per player per minute with the rest of these facts; a failed read costs the AF figure only.
   */
  const afRow = projectionWeek && row.sleeperId
    ? (await lookupAfEngineProjections([projKey], projectionWeek).catch(
        (): Awaited<ReturnType<typeof lookupAfEngineProjections>> => new Map(),
      )).get(projKey)
    : undefined
  const afProjection: PlayerDetail['afProjection'] = afRow
    ? {
        available: true,
        data: {
          points: Math.round(afRow.projectedPoints * 100) / 100,
          season: projectionWeek!.season,
          week: projectionWeek!.week,
        },
      }
    : {
        available: false,
        reason: row.sport !== 'NFL'
          ? 'weekly AF projections are not available for this sport'
          : row.sleeperId
          ? 'AllFantasy’s engine has no projection for this player this week'
          : 'we hold no Sleeper id for this player, and AllFantasy’s projections are keyed by one',
      }

  const afBaseline: PlayerDetail['afBaseline'] = row.sport === 'NFL'
    ? undefined
    : await loadFinderAfBaseline(row)

  return { row, identityResolved, injury, injuryTimeline, seasonStats, projection, afProjection, afBaseline, snapShare, idpValue, positionRank: rank }
}

async function loadFinderAfBaseline(row: { sport: string; source: string; externalId: string; name: string; position: string | null }): Promise<NonNullable<PlayerDetail['afBaseline']>> {
  const identity = await identityForFinderPlayer(row).catch(() => null)
  const playerId = row.sport === 'NCAAF' ? identity?.cfbdId : identity?.id
  if (!playerId) return { available: false, reason: 'no verified projection identity for this player' }
  /*
   * ⚠ THE LATEST CALCULATED, NEVER THE HIGHEST SEASON. A run that named the season a year ahead left "2027" rows
   * nothing refreshes: by season number, 7,983 college basketball players and 1,050 hockey players showed a
   * projection from weeks or months earlier (McDavid 19.1 from October against 17.6 that morning, 2026-12-30).
   */
  const snapshot = await prisma.aFProjectionSnapshot.findFirst({
    where: { sport: row.sport, playerId, week: null },
    orderBy: [{ computedAt: 'desc' }, { season: 'desc' }],
    select: { afProjection: true, season: true },
  }).catch(() => null)
  return snapshot && Number.isFinite(snapshot.afProjection)
    ? { available: true, data: { pointsPerGame: snapshot.afProjection, season: snapshot.season } }
    : { available: false, reason: 'no season baseline is stored for this player' }
}

/**
 * The week's schedule for a sport: the resolved week, its fixture rows, the
 * club → kickoff map and how many club spellings the folder could not resolve
 * (byeStatus.ts refuses a bye while that is non-zero).
 */
async function loadWeekSchedule(sport: string) {
  /*
   * His game this week, for the lineup lock. The week comes from the schedule
   * (resolveSportsWeek), the rows are filtered on season + week + seasonType
   * in SQL — preseason week 1 and regular week 1 share a key — and the club is
   * matched in memory, because SportsGame holds provider display names and
   * `row.team` holds an abbreviation (see nextGameMap.ts).
   */
  const sportsWeek = await resolveSportsWeek(sport).catch(() => null)
  // No rows for a sport read by date: "week 0" there is the whole season, and nothing would use them.
  const weekGames = sportsWeek && !isDatedGamesSport(sport)
    ? await prisma.sportsGame
        .findMany({
          where: { sport, season: sportsWeek.season, week: sportsWeek.week, seasonType: sportsWeek.seasonType },
          orderBy: { startTime: 'asc' },
          take: 400,
          select: { homeTeam: true, awayTeam: true, startTime: true, seasonType: true, venue: true },
        })
        .catch(() => [])
    : []

  return {
    week: sportsWeek,
    games: weekGames,
    // These helpers know the 32 NFL clubs. An empty map keeps the NFL bye
    // inference from claiming a college player has a bye.
    kickoffs: sport === 'NFL' ? weekKickoffs(weekGames) : {},
    unresolved: sport === 'NFL' ? unresolvedClubNames(weekGames).length : 0,
  }
}

async function collegePlayerGame(
  games: readonly import('./nextGameMap').FixtureRow[],
  team: string | null,
  week: Awaited<ReturnType<typeof resolveSportsWeek>> | null,
): Promise<PlayerDetail['game']> {
  if (!team) return { available: false, reason: 'no team on file for him, so there is no game to find' }
  if (!week) return { available: false, reason: 'no upcoming week on the schedule for this sport' }
  const index = await loadCollegeTeamIndex().catch(() => null)
  if (!index) return { available: false, reason: 'college team directory is unavailable' }
  const found = collegeFixturesByPlayerTeam(games, [team], index).get(team)
  if (!found) return { available: false, reason: `no verified game on the schedule for ${team} in week ${week.week}` }
  return { available: true, data: {
    kickoff: found.at.toISOString(), opponent: found.opponent, home: found.home,
    week: week.week, season: week.season, preseason: found.preseason,
  } }
}

/**
 * Resolve a public `/players/{slug}` URL to a player we can render.
 *
 * The slug carries sport + sleeperId (see lib/core-app/playerSlug.ts for why
 * neither the name nor externalId can be the key). One athlete has one row per
 * ingest source, so this picks between them deterministically instead of letting
 * the planner decide. Without an explicit choice the same URL rendered "Justin
 * Jefferson, WR, MIN" and "Justin Jefferson, no team" on alternating requests.
 *
 * 🛑 THE SLEEPER ROW SPEAKS FOR A SLEEPER ID — NOT THE FRESHEST, NOT THE FULLEST.
 * This used to prefer "has team and position, then freshest", which on production
 * (2026-10-11) resolved 391 Sleeper ids to their TheSportsDB row — and TheSportsDB
 * stamps Sleeper ids by name, so three of those rows are a different athlete:
 * `/players/byron-murphy-nfl-5864` rendered "Byron Murphy (DT · Seattle Seahawks)"
 * for the Vikings corner, 11304 rendered Elgton Jenkins (G, CLE) for TE E.J. Jenkins,
 * 6273 rendered Jackson Powers-Johnson for DT P.J. Johnson. The rule and the
 * measurement live in lib/player-match/authoritativePlayerRow.ts.
 *
 * ⚠ It also means ~121 free agents lose the stale "last team" another feed carried,
 * because a null team on the Sleeper row is Sleeper saying he has none.
 *
 * `canonicalSlug` is returned so the page can redirect a URL whose name head has
 * gone stale — a player changing their listed name must not orphan an already
 * indexed link.
 */
export async function resolvePublicPlayer(
  sport: string,
  sleeperIdOrExternalId: string,
  source?: string,
): Promise<{ playerReference: string; name: string; sport: string; sleeperId: string | null; source: string; externalId: string } | null> {
  if (sport !== 'NFL') {
    if (!source) return null
    const row = await prisma.sportsPlayer.findUnique({
      where: { sport_externalId_source: { sport, externalId: sleeperIdOrExternalId, source } },
      select: { name: true, sport: true, sleeperId: true, source: true, externalId: true },
    }).catch(() => null)
    if (!row) return null
    return { ...row, playerReference: playerRef(row.sport, row.externalId, row.source) }
  }
  const rows = await prisma.sportsPlayer
    .findMany({
      where: {
        sport,
        // The column stores `TB` for team defences while the slug is lowercased.
        sleeperId: { equals: sleeperIdOrExternalId, mode: 'insensitive' },
      },
      orderBy: [{ fetchedAt: 'desc' }],
      select: {
        externalId: true,
        name: true,
        sport: true,
        sleeperId: true,
        team: true,
        position: true,
        source: true,
        fetchedAt: true,
      },
    })
    .catch(() => [])

  // `base`, not the merged row: the reference must name the authoritative row itself.
  const best = selectAuthoritativePlayerRow(rows)?.base
  if (!best || !best.sleeperId) return null

  return {
    playerReference: playerRef(best.sport, best.externalId, best.source),
    name: best.name,
    sport: best.sport,
    sleeperId: best.sleeperId,
    source: best.source,
    externalId: best.externalId,
  }
}

/**
 * Teammates at the same position, for the public player page.
 *
 * ⚠ THIS IS AN SEO STRUCTURE PROBLEM BEFORE IT IS A UX ONE. Every
 * `/players/{slug}` page is otherwise a leaf: the sitemap points at it and
 * nothing else does, so the crawler reaches thousands of pages that link to no
 * other page. Same-team, same-position players are the genuinely related set —
 * they are the ones a reader comparing a start/sit decision actually wants — so
 * the internal link graph and the useful link are the same link.
 *
 * DISTINCT on sleeperId because one athlete has one row per ingest source; six
 * "Justin Jefferson" rows would render as six identical suggestions.
 *
 * 🛑 SLEEPER ROWS ONLY. A TheSportsDB row carries a Sleeper id it matched BY NAME,
 * so it can sit on another club under another man's id: the Seahawks DT Byron Murphy
 * row carries the Vikings CB's id 5864, and Elgton Jenkins (G, CLE) carries TE E.J.
 * Jenkins's 11304. Reading every source listed "Elgton Jenkins" among the Browns
 * guards and linked him to the Eagles tight end's page. The Sleeper row is the one
 * that speaks for the id (lib/player-match/authoritativePlayerRow.ts), and the
 * page's own team and position now come from it too, so the vocabularies match.
 */
export async function getRelatedPlayers(
  sport: string,
  team: string | null,
  position: string | null,
  excludeId: string,
  limit = 6
): Promise<Array<{ name: string; sport: string; sleeperId: string | null; source: string; externalId: string; position: string | null }>> {
  if (!team || !position) return []

  const rows = await prisma.sportsPlayer
    .findMany({
      where: {
        sport,
        source: sport === 'NFL' ? 'sleeper' : 'rolling_insights',
        team,
        position,
        ...(sport === 'NFL'
          ? { sleeperId: { not: null }, NOT: { sleeperId: { equals: excludeId, mode: 'insensitive' as const } } }
          : { NOT: { externalId: excludeId } }),
      },
      distinct: sport === 'NFL' ? ['sleeperId'] : ['externalId'],
      orderBy: sport === 'NFL' ? [{ sleeperId: 'asc' }, { fetchedAt: 'desc' }] : [{ externalId: 'asc' }],
      take: limit,
      select: { name: true, sport: true, sleeperId: true, source: true, externalId: true, position: true },
    })
    .catch(() => [])

  return rows.filter((r) => sport !== 'NFL' || r.sleeperId !== null)
}
