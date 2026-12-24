import { loadPlayerCardContract, type PlayerCardContract } from '@/lib/salary-cap/playerCardContract'
import 'server-only'

import { prisma } from '@/lib/prisma'
import { memberLeaguePlatformIdsFor } from '@/lib/league-access'
import { normalizeTeamAbbrev } from '@/lib/team-abbrev'
import { resolveInjuryFacts } from '@/lib/injuries/injuryReadPort'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { newsRowMatchesPlayer } from '@/lib/legacy/playerNewsMatch'
import { selectAuthoritativePlayerRow } from '@/lib/player-match/authoritativePlayerRow'
import { isEspnProHeadshot } from '@/lib/espn/espnProHeadshots'
import { isWatched } from '@/lib/waiver-wire/watchlist-service'
import { followKeyFor, isFollowingPlayer } from '@/lib/follows/playerFollows'
import { currentListings, teamForRoster, TRADE_BLOCK_ENTRY_SELECT, tradeBlockSupport } from '@/lib/trade-block/importedTradeBlock'
import { readInjurySyncFreshness } from '@/lib/injuries/injurySyncState'
import { buildNextGameMap, type FixtureRow } from './nextGameMap'
import { collegeFixturesByPlayerTeam } from './collegeNextGame'
import { loadCollegeTeamIndex } from '@/lib/sport-teams/collegeTeamIndexStore'
import { resolveFantraxCollegeTeam } from '@/lib/sport-teams/fantraxCollegeTeam'
import { getRosteredMarket } from './rosteredMarket'
import { boardPlayerValue, isBoardValueSport, loadLeagueValueBoard, type BoardPlayerValue } from '@/lib/sport-values/leagueValueBoard'
import { loadLeaguePlayerMetrics, type LeaguePlayerMetric, type LeaguePlayerMetrics } from '@/lib/af-projections/leaguePlayerMetrics'
import { collectRosterIds, isForeignIdSpace, isKnownNonNflSport, sleeperReadableRosters } from './rosterIdSpace'
import { declaredRollingInsightsId, declaredRollingInsightsIds } from '@/lib/player-identity/declaredRollingInsightsId'
import { yahooRosterPlayerId } from '@/lib/league-import/yahoo/yahooRosterPlayerId'
import { leagueIdColumn, rosteredUnderUnknownId } from '@/lib/waivers/seasonRatePool'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { bridgeCoverageReadable, isDeclaredReadableLeague } from './bridgedRosterIds'
import { latestProjectionWeek, lookupAfEngineProjections, lookupProjections } from './playerProjections'
import { playoffStartWeek } from './seasonTimeline'
import { MIN_PLAUSIBLE_SLATE } from './byeWeeks'
import {
  DAILY_LOOKAHEAD_DAYS,
  DAILY_LOOKBACK_DAYS,
  dailyTeamCode,
  isDailyGamesCardSport,
  selectDailyNextGames,
  type DailyGameRow,
} from './dailyNextGames'
import { LIVE_SCORE_SOURCES } from '@/lib/scores/liveSourceSelection'
import { CROSS_LEAGUE_BOOK, valueBookFor, type ValueBook } from './valueBook'
import type { SectionState } from './leagueHome'
import { isUnpriced, loadPlayerMarketValue, type PlayerMarketValue } from './playerMarketValue'
import type { CoreDepthAccess } from './coreDepthAccess'
import { gradeArchivedTradeRows, type ArchivedTradeGrade } from './archivedTradeGrade'
import { mirrorTradeGrade, type TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import {
  readFutureWeekProjections,
  type FutureWeekLine,
  type FutureWeekStatus,
} from '@/lib/projections/futureWeekProjections'
import { isDynastyLeague } from '@/lib/league/isDynastyLeague'
import type { PlayerKeeperCost } from '@/lib/keeper/keeperCardCostLine'
import {
  normalizeIdentitySport,
  resolveFantraxIdentities,
  type RosterPlayerIdentity,
} from '@/lib/player-identity/resolveRosterPlayerIdentities'
import {
  buildDynastyRosterMarkers,
  isCollegeProspect,
  isDevyFormatLeague,
  markerKeyFor,
  prospectIdsOf,
  type DynastyRosterMarker,
} from './dynastyRosterMarkers'

/**
 * The player card pop-up — STATE 6 / STATE 7 of the 2026-09-07 design handoff
 * (`AF Trade Price Transparency.dc.html`). One payload, two flavours: universal
 * (opened from anywhere outside a league) and league (opened from inside one).
 *
 * ⚠ EVERY SECTION IS A `SectionState`, AND THAT IS THE POINT OF THIS FILE. The
 * design draws a confident four-tile stat row with a trade price, two ranks and
 * an ownership percentage. Three of those four do not exist for a defender or a
 * kicker, and the fourth is computed over a sample small enough to be noise
 * early on. A card that renders `0` or `—` where it means "we never priced this
 * class of player" is the failure this codebase keeps having to undo, so each
 * section carries its own reason instead.
 *
 * ── What was measured before any of this was written (production, 2026-09-07) ─
 *
 *   PlayerValueSnapshot   18,955 rows · 16 distinct days · newest 2026-09-06
 *                         but only ~475 dynasty / ~214 redraft PLAYERS.
 *   fantasy_projections    2,558 rows — season 2026, **week 1 only**
 *   AFProjectionSnapshot  21,136 rows — likewise **one** distinct week
 *   SportsGame  sport='NFL'  857 rows, weeks 0–18, season 2026
 *   SportsNews            11,932 rows · 6,657 carrying a player name
 *   LeagueTrade           18,290 rows
 *
 * 🛑 THE PROJECTION FINDING IS WHY "NEXT 5 · PROJECTED" IS NOT BUILT AS DRAWN.
 * Both projection tables hold exactly the current week. A five-row projected
 * column would render one number and four blanks every week of the season, for
 * every player, forever. What IS on disk is the full 2026 schedule, so the
 * section ships as the next five OPPONENTS — real, and useful for exactly the
 * bye/road-trip read the design wanted — with a projection attached only to the
 * week a projection actually exists for. See `schedule` below.
 */

/* ── the payload ─────────────────────────────────────────────────────────── */

export type PlayerCardIdentity = {
  externalId: string
  /**
   * The feed that minted `externalId`. An id names a player only together with its source
   * (SOCCER `1100` is api_football's Haaland AND rolling_insights' James Daly), so anything
   * that looks the player up again by `externalId` — the highlights button — must send it.
   */
  source?: string | null
  sleeperId: string | null
  sport: string
  name: string
  position: string | null
  team: string | null
  number: number | null
  imageUrl: string | null
}

export type PlayerCardBio = {
  age: number | null
  height: string | null
  weight: string | null
  /** Seasons of experience. 0 is a rookie; null is "we do not know". Never conflate. */
  yearsExp: number | null
  college: string | null
}

/**
 * ⚠ THE FORMAT TRAVELS WITH THE PRICE AND THE UI MUST RENDER IT. "Worth 6,840"
 * is a fact about the superflex dynasty book, not about the world — the same
 * player is a different number in one-QB, and a materially different one in
 * redraft. A card that drops the basis turns a conditional reading into a claim
 * nobody can support. `valueBook.ts` says which book and why.
 */
export type PlayerCardMarket = PlayerMarketValue

export type PlayerCardOwnership = {
  ownPct: number
  startPct: number | null
  rosteredIn: number
  startedIn: number
  /** The denominator, and the honesty gate — see rosteredMarket.ts. */
  leaguesCounted: number
}

export type PlayerCardWeek = {
  week: number
  /** Folded club abbreviation, or null on a bye. */
  opponent: string | null
  home: boolean
  bye: boolean
  /** Only ever set for a week a projection actually exists for — see the header note. */
  projection: number | null
  /*
   * ── Later weeks (2026-09-29) ───────────────────────────────────────────────
   * Set only when the schedule was built WITH future-week data (`loadSchedule`'s `future`
   * argument), so every row built without it keeps its exact earlier shape.
   */
  /** Where `projection` came from: this week's published line, or Sleeper's early line for a later week. */
  projectionKind?: 'current' | 'future'
  /**
   * For a later week, what is known about Sleeper's board for it:
   *   published      a line exists for him (in `projection`)
   *   no_line        the week is published but carries no line for him
   *   not_published  Sleeper had not posted that week when we last asked (`projectionAsOf`)
   *   unchecked      we have not successfully asked — no claim about Sleeper either way
   */
  futureStatus?: 'published' | 'no_line' | 'not_published' | 'unchecked'
  /** ISO — when the later-week number, or the "not published" answer, was last confirmed. */
  projectionAsOf?: string | null
  /**
   * AllFantasy's own engine projection for the same week, beside the provider's `projection`.
   * Same rule: only set for a week the engine actually wrote. Generic PPR, like `projection`.
   */
  afProjection?: number | null
}

/** The schedule section's payload — the WEEKLY strip (NFL, NCAAF). */
export type PlayerCardSchedule = {
  /** Absent on every weekly payload, so the NFL strip's shape is unchanged; see PlayerCardDailySchedule. */
  kind?: 'weekly'
  weeks: PlayerCardWeek[]
  season: number
  projectedWeek: number | null
  /** Present only when later-week projections were consulted (the future-week tables exist). */
  futureWeeks?: { enabled: true }
}

/** One upcoming game on a daily-sport card (NBA, NHL, MLB). */
export type PlayerCardGame = {
  /** ISO instant; the sheet prints it on the US Eastern clock like the rest of /core. */
  startTime: string
  /** His club's opponent — the team code where we recognise the club, else the feed's own name. */
  opponent: string
  home: boolean
}

/**
 * The schedule section for NBA, NHL and MLB: his next games by DATE (`loadDailySchedule`). These
 * clubs play several times a week and have no byes, so there is no week strip and no bye here.
 */
export type PlayerCardDailySchedule = {
  kind: 'daily'
  /** Up to `DAILY_NEXT_GAMES`, soonest first, all from one feed. */
  games: PlayerCardGame[]
  /**
   * His club's games in the current fantasy week (the sport's Eastern-day week window). Null when the
   * week cannot be told — no recorded opener, between weeks, the week's slate is not on file, or MLB,
   * whose `SportsGame` slate is incomplete (weekGames.ts `RI_SCHEDULE_SLATE_SPORTS`). Never a guessed 0.
   */
  gamesThisWeek: number | null
}

/** This player's later-week projections, as `loadSchedule` consumes them. */
export type ScheduleFutureWeeks = {
  weeks: ReadonlyMap<number, FutureWeekStatus>
  /** week → line, for this one player. */
  lines: ReadonlyMap<number, FutureWeekLine>
}

export type PlayerCardTrade = {
  transactionId: string
  platform: string
  leagueName: string | null
  tradeDate: string | null
  /** Named from our own player table; an id we cannot resolve is dropped, never printed raw. */
  acquired: string[]
  sent: string[]
  picks: string[]
  /**
   * THE grade (2026-09-27), from the side that ACQUIRED this player — the same letter the /core
   * Trades list shows for this trade (both read `archivedTradeGrade.ts`). `acquirerLetter` is theirs,
   * `senderLetter` the other side's (the exact mirror). Absent when no AF league row was in hand to
   * grade on; `withheld` carries the reason instead of a letter.
   */
  grade?:
    | {
        graded: true; acquirerLetter: 'A' | 'B' | 'C' | 'D' | 'F'; senderLetter: 'A' | 'B' | 'C' | 'D' | 'F'; got: number; gave: number
        /** When these letters were frozen as the trade's original grade (`frozenCompletedGrade.ts`). */
        frozenAt?: string | null
        /** How they were priced — at the time of the trade, or first-graded (`gradeMoment`). */
        frozenBasis?: 'trade_date' | 'first_graded' | null
        pricedAsOf?: string | null
        tradeAt?: string | null
      }
    | { graded: false; withheld: string }
    | null
}

export type PlayerCardComp = {
  sleeperId: string
  name: string
  position: string | null
  value: number
}

export type PlayerCardNews = {
  title: string
  source: string
  url: string | null
  publishedAt: string | null
}

/**
 * The tappable line at the top of the card.
 *
 * 🛑 DERIVED, NEVER GENERATED. The design shows a Decision-OS style sentence
 * ("snap share up 9% — trade price hasn't caught up"). AI spend on this repo is
 * ratcheted to zero, so every headline here is arithmetic over numbers already
 * on the card, and `basis` names the numbers it used. A sentence whose inputs a
 * reader cannot check is indistinguishable from one we invented.
 */
export type PlayerCardInsight = {
  headline: string
  detail: string
  basis: string
  /**
   * The numbers the three sentences were written from, so the sheet can say them in the reader's
   * language (lib/core-app/playerCardCopy.ts `insightText`). The English above is unchanged; a payload
   * without `parts` renders it whole.
   */
  parts?: PlayerCardInsightParts
}

export type PlayerCardInsightParts =
  | {
      kind: 'price'
      last: string
      up: boolean
      /** Absolute change. */
      change: number
      days: number
      value: number
      /** Percent, unrounded — the English prints it to one decimal. */
      pct: number
      format: string
      qbFormat: string
      source: string
    }
  | { kind: 'hedge'; own: number; start: number; rosteredIn: number; startedIn: number; leaguesCounted: number }
  | { kind: 'bye'; week: number; season: number }
  | { kind: 'comps'; names: string[] }

/**
 * His latest injury designation, when there is a RECENT one.
 *
 * ⚠ `reportedAt` IS PART OF THE FACT, NOT DECORATION. A designation is a
 * point-in-time claim that goes stale in days, and this table holds rows from
 * months ago. The card renders the age beside the status so the reader judges
 * currency instead of the card asserting it.
 */
export type PlayerCardInjury = {
  /** QUESTIONABLE / OUT / IR / DOUBTFUL / PUP / SUSPENSION … never ACTIVE. */
  status: string
  /** The provider's sentence, e.g. "Hamstring - Questionable for Week 1 vs. Denver". */
  note: string | null
  /** Body part, when the provider separates it out. */
  bodyPart: string | null
  reportedAt: string | null
  source: string
}

/**
 * When the injuries feed last ran for this sport — the stamp that makes the
 * injury slot's SILENCE checkable.
 *
 * 🛑 THIS EXISTS BECAUSE "NO INJURY" AND "NOBODY LOOKED" LOOK IDENTICAL. The
 * section renders "No current injury designation on any injury report" for the
 * overwhelming majority of players, and nothing on the card distinguishes a
 * healthy player from a dead feed. Both are silence. Measured 2026-09-08:
 * `api_sports` held 1,444 rows for rostered players and NOT ONE was fresher than
 * seven days, so the dead-feed reading was the true one for that source.
 *
 * ⚠ ISO STRINGS, AND THE CLIENT FORMATS THEM. A relative time computed on the
 * server ("12 minutes ago") freezes at render and is wrong for as long as the
 * page is open. The sheet already has an `ago()` helper for `reportedAt`; this
 * uses the same one.
 *
 * ⚠ AND THE SECTION IS UNAVAILABLE WHEN THERE IS NO ROW, rather than saying
 * "never". Telemetry started today, so "never" would be a claim about the FEED
 * made from the absence of a RECORD — two different things.
 */
export type PlayerCardInjuryFeed = {
  /** Last run for this sport that completed without provider errors. */
  checkedAt: string | null
  /** Last run that failed. Never set in the same run as a success. */
  erroredAt: string | null
  /**
   * CONSECUTIVE runs the budget never reached this sport, since the last one
   * that did.
   *
   * 🛑 A STREAK, NOT A LIFETIME TOTAL, AND IT SHIPPED AS A TOTAL FIRST. The
   * counter was only ever incremented, never reset, so one starved afternoon
   * would have put "487 runs skipped for budget" on every card in that sport
   * permanently — a number that climbs and never falls cannot answer "is it
   * starving now", which is the only thing this card asks it. `recordInjurySyncRun`
   * now zeroes it on any run that reaches the sport.
   *
   * `resolveSports` rotates seven sports on a 24-hour period against a 200s
   * budget, so a sport can go a full day between leads and refresh in between
   * only if the budget reaches it. A non-zero streak here is that happening.
   */
  skipped: number
}

/** One player on a league's own value board — `priceBoardPlayer`, the trade grade's own price. */
export type PlayerCardBoardValue = BoardPlayerValue

/** Everything only a league can answer. Null on the universal card. */
export type PlayerCardLeague = {
  leagueId: string
  leagueName: string
  platform: string
  /**
   * STARTER / BENCH / IR SLOT / TAXI / NOT ROSTERED / UNREADABLE. UNREADABLE is a
   * Fleaflicker/MFL/Fantrax/Yahoo league (`isForeignIdSpace`): its rosters hold the
   * provider's ids, so whether he is rostered is unknown — never "NOT ROSTERED".
   */
  slot: string
  isYours: boolean
  /** The id his roster row carries in this league, when he is on one. What a drop must name. */
  rosterPlayerId?: string
  contract?: PlayerCardContract
  owner: { teamName: string | null; ownerName: string | null } | null
  /** Priced under THIS league's variant/scoring/teams, via the DB-first market value service. NFL only. */
  price: SectionState<{ value: number; mode: string; numQbs: 1 | 2; teams: number }>
  /**
   * A league-value-board sport (NBA first, 2026-11-16): his value on THIS league's own board — the one
   * its trade grades price, under its points or categories (lib/sport-values/leagueValueBoard.ts).
   * Absent for the NFL and for a sport not on a board.
   */
  boardValue?: SectionState<PlayerCardBoardValue>
  /**
   * Your own players at his position in this league, richest first.
   *
   * This is the honest half of the design's "YOUR NEED FIT" tile: rather than
   * grading the fit on a scale nobody can audit, the card shows what you already
   * have and lets the reader do the comparison the grade would have hidden.
   */
  yourRoster: Array<{ name: string; value: number | null }>
  trades: PlayerCardTrade[]
  /**
   * His fixtures in THIS league's playoff weeks.
   *
   * ⚠ FIXTURES, NOT PROJECTIONS, for the same reason the next-5 section is:
   * both projection tables hold exactly the current week, so a projected
   * playoff column would be three permanent blanks. The opponents are real —
   * the 2026 schedule is complete — and a bye inside the window is the fact
   * this section exists to surface.
   *
   * Unavailable when the league has no derivable playoff start, which is 19 of
   * 257 claimed leagues.
   */
  playoffSchedule: SectionState<{ weeks: PlayerCardWeek[]; startWeek: number }>
  /**
   * Whether the signed-in reader is already watching him IN THIS LEAGUE.
   *
   * ⚠ A PLAIN BOOLEAN, NOT A `SectionState`, AND DELIBERATELY SO. Every other
   * section reports a reason when it cannot answer, because "—" and "we never
   * priced kickers" look identical. A watchlist has no such failure: signed
   * out, or in a league you are not a member of, there is no star to render at
   * all — so `false` here always means "not watched", never "unknown".
   *
   * ⚠ AND IT IS LEAGUE-SCOPED BECAUSE THE TABLE IS. `WaiverWatchlist` keys on
   * [leagueId, userId, playerId] with a NOT NULL leagueId, which is why this
   * lives on the league section rather than beside `bio`.
   */
  watched: boolean
  /** He sits in his team's devy section here (devy / C2C leagues) — a college prospect. Absent otherwise. */
  devy?: true
  /**
   * This player on this league's trade block.
   *
   * ⚠ ONLY WHAT MANAGERS MARKED IN ALLFANTASY. Sleeper does not share its own trade block with
   * outside apps (measured 2026-09-17), so `note` says that on every card, and on other platforms
   * says the block is not available here at all. `byYou` means the reader's own team listed him,
   * which is what lets the card offer "take him off".
   */
  tradeBlock: {
    supported: boolean
    note: string
    listed: boolean
    byYou: boolean
    teamName: string | null
    since: string | null
  }
}

export type PlayerCardData = {
  context: 'universal' | 'league'
  player: PlayerCardIdentity
  bio: PlayerCardBio
  market: SectionState<PlayerCardMarket>
  ownership: SectionState<PlayerCardOwnership>
  /** The weekly strip for football; `kind: 'daily'` (next games by date) for NBA / NHL / MLB. */
  schedule: SectionState<PlayerCardSchedule | PlayerCardDailySchedule>
  byeWeek: number | null
  trades: SectionState<PlayerCardTrade[]>
  comps: SectionState<PlayerCardComp[]>
  news: SectionState<PlayerCardNews[]>
  /** His latest availability designation, when one was reported recently. */
  injury: SectionState<PlayerCardInjury>
  /**
   * When we last looked, for the sport this player is in.
   *
   * ⚠ IT ANNOTATES BOTH BRANCHES OF `injury`, not just the empty one. A stated
   * designation is also a point-in-time claim, and "QUESTIONABLE, reported 2d
   * ago, feed checked 12m ago" tells the reader the status is current rather
   * than merely stored.
   */
  injuryFeed: SectionState<PlayerCardInjuryFeed>
  insight: PlayerCardInsight | null
  league: PlayerCardLeague | null
  afLeagueProjection?: Pick<LeaguePlayerMetric, 'rank' | 'positionRank' | 'perGame' | 'weekly' | 'fullSeason' | 'fullSeasonBasis' | 'restOfSeason' | 'tradeValue' | 'tradeValueUnit' | 'dynastyTradeValue' | 'afFactors'>
    & Pick<LeaguePlayerMetrics, 'week' | 'unit'>
  /**
   * Whether the signed-in reader follows him across every league (2026-09-14).
   *
   * Absent (or null) when there is no follow to show: signed out, a player with no stable
   * key, or follows unavailable because the `player_follows` migration is not applied. The
   * card then falls back to the league watchlist star — never an unlit follow star that
   * cannot save.
   */
  follow?: { following: boolean } | null
  /**
   * The viewer's player-depth access, set by the route (./playerCardDepth.ts). When it is locked
   * the market move, trades, comps and insight were withheld, and the sheet says so rather than
   * reading the emptied sections as "none".
   */
  depth?: CoreDepthAccess | null
  /**
   * Dynasty leagues only (opened with a dynasty league in context): his age chip, ROOKIE and — devy /
   * C2C — PROSPECT, built by lib/core-app/dynastyRosterMarkers.ts from the rows the card already read.
   * Absent for every other card, and when nothing agreed is on file.
   */
  dynastyMarker?: DynastyRosterMarker | null
  /**
   * Keeper leagues only, when the league's commissioner holds AF Commissioner / AF Supreme: what keeping
   * him costs under the league's rule and what that is worth (lib/keeper/keeperCardCost.ts). Set by the
   * route for a player rostered in the league; absent everywhere else.
   */
  keeperCost?: PlayerKeeperCost | null
}

/* ── tuning ──────────────────────────────────────────────────────────────── */

const SCHEDULE_WEEKS = 5

/**
 * How many playoff weeks the league card shows.
 *
 * ⚠ THE DESIGN HARDCODES "WK 15-17" AND THAT IS WRONG FOR ~23% OF LEAGUES.
 * Measured across 257 claimed leagues on production, `playoff_week_start` is:
 *
 *     15   197 leagues      <- what the design assumed
 *      0    33              <- a SENTINEL, not week zero
 *  absent   19
 *     16     4
 *     14     3
 *     11     1
 *
 * So the window is derived per league with `playoffStartWeek`, which already
 * handles the `0` sentinel (it requires `> 1` and otherwise falls back to
 * `regularSeasonWeeks + 1`) — the same shape as the `trade_deadline_week` 99
 * sentinel this repo already documents. Only the LENGTH is fixed, at the three
 * weeks the design draws.
 */
const PLAYOFF_WEEKS = 3
const COMP_COUNT = 3
const NEWS_COUNT = 3

/**
 * How many items the merged list shows.
 *
 * Larger than `NEWS_COUNT` because the list now draws on two feeds; three rows
 * split across them would routinely hide one source entirely.
 */
const MERGED_NEWS_COUNT = 5

/**
 * Shortest `SportsInjury.description` that can be a news sentence.
 *
 * Real values below this are stubs — "IR.", "Questionable" — that repeat the
 * designation already rendered above the list.
 */
const MIN_BLURB_CHARS = 25
const TRADE_COUNT = 3

/**
 * Below this many leagues an ownership percentage is noise, not a market
 * signal — one manager's decision swings it by double digits. rosteredMarket.ts
 * ships `leaguesCounted` for exactly this gate; this is a surface choosing to
 * decline rather than publish a number it cannot stand behind.
 */
const MIN_LEAGUES_FOR_OWNERSHIP = 8

/**
 * The book used when NO league is in context.
 *
 * 🛑 THIS FILE USED TO PIN `DYNASTY / SUPERFLEX` FOR EVERY READ, INCLUDING THE
 * LEAGUE FLAVOUR, AND THAT WAS WRONG FOR A REDRAFT LEAGUE. The pin existed for a
 * real reason — so this card could not quote a different number than the Trades
 * screen for the same player — and it achieved that by making all three surfaces
 * wrong together. The shared derivation in `valueBook.ts` keeps them consistent
 * AND correct: a league gets its own book, and only the league-less universal
 * card falls back to the stated default below, which it renders on screen.
 */
const UNIVERSAL_BOOK = CROSS_LEAGUE_BOOK

/* ── helpers ─────────────────────────────────────────────────────────────── */

function unavailable(reason: string): { available: false; reason: string } {
  return { available: false, reason }
}


/* ── market: price, ranks, and a real delta ──────────────────────────────── */

// The read lives in ./playerMarketValue so Chimmy's value tool quotes the SAME number this card shows.
const loadMarket = loadPlayerMarketValue

/* ── comps: who else costs about this much ───────────────────────────────── */

async function loadComps(
  sleeperId: string,
  value: number,
  format: string,
  qbFormat: string,
  capturedAt: string
): Promise<SectionState<PlayerCardComp[]>> {
  // Same capture instant on both sides, or the comparison drifts across days.
  const rows = await prisma.playerValueSnapshot
    .findMany({
      where: {
        source: 'FANTASYCALC',
        format,
        qbFormat,
        capturedAt: new Date(capturedAt),
        NOT: { sleeperId },
      },
      select: { sleeperId: true, name: true, position: true, value: true },
    })
    .catch(() => [])

  if (rows.length === 0) return unavailable('No other players priced in this capture.')

  const near = rows
    .map((r) => ({ ...r, gap: Math.abs(r.value - value) }))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, COMP_COUNT)
    .map((r) => ({ sleeperId: r.sleeperId, name: r.name, position: r.position, value: r.value }))

  return near.length > 0 ? { available: true, data: near } : unavailable('No comparable prices found.')
}

/* ── schedule: real opponents, honest projections ────────────────────────── */

/**
 * The next `SCHEDULE_WEEKS` fixtures for this player's club.
 *
 * ⚠ A CLUB ABSENT FROM A WEEK IS ON BYE — but only when the week has fixtures at
 * all. An un-ingested week and a bye look identical from one club's row, so a
 * week with no fixtures for ANYBODY is skipped rather than reported as a bye.
 * `buildNextGameMap` does the four-rows-per-fixture reconciliation.
 */
/**
 * What one later week's row says, from the future-week read. Only called for weeks AFTER the
 * current projected week — the current week's number always comes from `fantasy_projections`.
 */
function futureCell(
  week: number,
  future: ScheduleFutureWeeks
): Pick<PlayerCardWeek, 'projection' | 'projectionKind' | 'futureStatus' | 'projectionAsOf'> {
  const status = future.weeks.get(week)
  if (!status || status.state === 'unchecked') {
    return { projection: null, futureStatus: 'unchecked', projectionAsOf: null }
  }
  if (status.state === 'not_published') {
    return { projection: null, futureStatus: 'not_published', projectionAsOf: status.confirmedAt }
  }
  const line = future.lines.get(week)
  if (!line) return { projection: null, futureStatus: 'no_line', projectionAsOf: status.confirmedAt }
  return { projection: line.projectedPoints, projectionKind: 'future', futureStatus: 'published', projectionAsOf: line.asOf }
}

/** Weekly-fixture sports: the only ones a week strip and a bye mean anything in. */
export function isWeeklyScheduleSport(sport: string | null | undefined): boolean {
  const s = String(sport ?? 'NFL').trim().toUpperCase()
  return s === 'NFL' || s === 'NCAAF'
}

export const NON_WEEKLY_SCHEDULE = "Weekly schedules and byes are football's. This card does not list his games yet."

export async function loadSchedule(
  team: string | null,
  season: number,
  fromWeek: number,
  projectedWeek: number | null,
  projection: number | null,
  weekCount: number = SCHEDULE_WEEKS,
  /**
   * Later-week projections for this player (2026-09-29). Optional, and `null` reproduces the earlier
   * behaviour exactly: only `projectedWeek` carries a number and no row gains a field.
   */
  future: ScheduleFutureWeeks | null = null,
  /** AllFantasy's own engine for `projectedWeek` only, beside the provider's `projection`. */
  afProjection: number | null = null,
  sport: string = 'NFL',
): Promise<{ schedule: SectionState<PlayerCardSchedule>; byeWeek: number | null }> {
  /*
   * 🛑 A BYE IS A FOOTBALL FACT (2026-11-06). This strip reads fixtures by WEEK and calls a club absent
   * from a full week's slate a bye. NBA, NHL and MLB clubs play several games a week and have no byes,
   * and the card's caller passed no sport at all — so a hockey player was looked up among NFL clubs,
   * found in none, and the card said "Bye in week 9 — check it against your own before you trade for
   * him" for every week on a live Fantrax NHL league. Only the weekly sports get the strip; the rest
   * say so rather than invent a schedule.
   */
  if (!isWeeklyScheduleSport(sport)) {
    return { schedule: unavailable(NON_WEEKLY_SCHEDULE), byeWeek: null }
  }
  const collegeIndex = sport === 'NCAAF' ? await loadCollegeTeamIndex().catch(() => null) : null
  const club = sport === 'NCAAF'
    ? (team && collegeIndex ? resolveFantraxCollegeTeam(team, collegeIndex)?.school ?? null : null)
    : normalizeTeamAbbrev(team)
  if (!club) {
    return {
      schedule: unavailable('No club on file for this player, so his fixtures cannot be looked up.'),
      byeWeek: null,
    }
  }

  const lastWeek = fromWeek + weekCount - 1
  const games = await prisma.sportsGame
    .findMany({
      where: {
        sport,
        season,
        week: { gte: fromWeek, lte: lastWeek },
        // An untyped preseason game can share the regular-season week number.
        // Only confirmed regular fixtures can establish an opponent or a bye.
        seasonType: { in: ['regular', 'REG', 'reg', 'Regular', 'regular_season', 'regularseason'] },
      },
      select: { homeTeam: true, awayTeam: true, startTime: true, seasonType: true, venue: true, week: true },
    })
    .catch(() => [] as Array<FixtureRow & { week: number | null }>)

  if (games.length === 0) {
    return { schedule: unavailable('No fixtures on file for these weeks.'), byeWeek: null }
  }

  const only = new Set([club])
  const weeks: PlayerCardWeek[] = []
  let bye: number | null = null

  for (let w = fromWeek; w <= lastWeek; w += 1) {
    const inWeek = games.filter((g) => g.week === w)
    if (inWeek.length === 0) continue // week not ingested — not a bye claim

    const found = sport === 'NCAAF' && team && collegeIndex
      ? collegeFixturesByPlayerTeam(inWeek, [team], collegeIndex).get(team)
      : buildNextGameMap(inWeek, only).get(club)
    if (found) {
      const row: PlayerCardWeek = {
        week: w,
        opponent: found.opponent,
        home: found.home,
        bye: false,
        projection: projectedWeek === w ? projection : null,
        // Only when the engine wrote one, so a row built without it keeps its earlier shape.
        ...(projectedWeek === w && afProjection != null ? { afProjection } : {}),
      }
      if (future && projectedWeek != null) {
        if (w === projectedWeek) {
          if (projection != null) row.projectionKind = 'current'
        } else if (w > projectedWeek) {
          Object.assign(row, futureCell(w, future))
        }
      }
      weeks.push(row)
    } else {
      // College slates span several divisions and providers. A missing fixture
      // is insufficient evidence for a bye on this individual card.
      if (sport === 'NCAAF') continue
      // Match the roster's coverage gate; a partial week is not proof of a bye.
      const playing = new Set<string>()
      const fixtures = new Set<string>()
      for (const row of inWeek) {
        const home = normalizeTeamAbbrev(row.homeTeam)
        const away = normalizeTeamAbbrev(row.awayTeam)
        if (!home || !away) continue
        playing.add(home)
        playing.add(away)
        fixtures.add([home, away].sort().join('@'))
      }
      if (playing.has(club) || fixtures.size < MIN_PLAUSIBLE_SLATE) continue
      if (bye == null) bye = w
      weeks.push({ week: w, opponent: null, home: false, bye: true, projection: null })
    }
  }

  if (weeks.length === 0) return { schedule: unavailable('No fixtures on file for these weeks.'), byeWeek: null }
  const data: PlayerCardSchedule = { weeks, season, projectedWeek }
  if (future && projectedWeek != null) data.futureWeeks = { enabled: true }
  return { schedule: { available: true, data }, byeWeek: bye }
}

/** A preseason game counts for nothing in a fantasy league, so it is not one of "his next games". */
const PRESEASON_TYPES = ['pre', 'PRE', 'preseason', 'Preseason', 'PRESEASON']

/**
 * NBA, NHL and MLB: his club's next `DAILY_NEXT_GAMES` games by date, and how many he plays in the
 * current fantasy week — see dailyNextGames.ts for the team key and the one-feed rule. One indexed read
 * (`SportsGame [sport, startTime]`) of the sport's slate around now; no provider call.
 *
 * No games on file for his club keeps the honest note (`NON_WEEKLY_SCHEDULE`) — never another club's.
 */
export async function loadDailySchedule(
  team: string | null,
  sport: string,
  now: Date = new Date(),
): Promise<SectionState<PlayerCardDailySchedule>> {
  const key = String(sport ?? '').trim().toUpperCase()
  if (!dailyTeamCode(key, team)) {
    return unavailable('No club on file for this player, so his fixtures cannot be looked up.')
  }
  const DAY = 86_400_000
  const rows = await prisma.sportsGame
    .findMany({
      where: {
        sport: key,
        startTime: {
          gte: new Date(now.getTime() - DAILY_LOOKBACK_DAYS * DAY),
          lt: new Date(now.getTime() + DAILY_LOOKAHEAD_DAYS * DAY),
        },
        // Only ranked feeds, as every live-score and week read does (liveSourceSelection.ts).
        source: { in: [...LIVE_SCORE_SOURCES] },
        OR: [{ seasonType: null }, { seasonType: { notIn: PRESEASON_TYPES } }],
      },
      select: { homeTeam: true, awayTeam: true, startTime: true, status: true, source: true, fetchedAt: true, season: true },
      orderBy: { startTime: 'asc' },
    })
    .catch(() => [] as DailyGameRow[])
  const { games, gamesThisWeek } = selectDailyNextGames(rows, { sport: key, team, now })
  if (games.length === 0) return unavailable(NON_WEEKLY_SCHEDULE)
  return { available: true, data: { kind: 'daily', games, gamesThisWeek } }
}

/* ── trades ──────────────────────────────────────────────────────────────── */

/**
 * Trades that moved this player, in leagues the viewer belongs to (or in one league the route has
 * already checked).
 *
 * ⚠ NOT A GLOBAL MARKET FEED, AND THE CARD SAYS SO. These are our own imported
 * leagues' transactions. That is a real and useful signal — it is what people
 * actually paid — but "leaguewide" in the design means the whole sport, and this
 * is not that.
 *
 * ⚠ EVERY TRADE IS STORED TWICE, ONCE PER SIDE. Both rows carry the same
 * `transactionId` with `playersGiven`/`playersReceived` mirrored, so an
 * un-deduped list shows each trade as two contradictory events. Measured on
 * production: the newest pair is literally `["12484"]→["2133"]` and
 * `["2133"]→["12484"]`.
 *
 * 🛑 EVERY CALL IS SCOPED, AND THERE IS NO UNSCOPED BRANCH. The universal card used to call this
 * with no league, which queried every trade involving the player across every league we hold and
 * then looked up those leagues' names. `/api/core/player-card` does not require a session, so a
 * signed-out request received trades and names from private leagues. Now the scope is exactly one
 * of:
 *
 *   { leagueId }         a league the route has already membership-checked
 *   { viewerLeagueIds }  the viewer's own leagues (`memberLeaguePlatformIdsFor`); `null` = signed out
 *
 * ⚠ AN EMPTY OR ABSENT VIEWER SET RETURNS BEFORE QUERYING. `{ in: [] }` would also match nothing,
 * but a guard that holds only by that semantic is one refactor away from an unscoped read.
 */
export type TradeScope =
  /** `afLeagueId`: the AllFantasy row to GRADE on (its chart and scoring). Absent: listed, not graded. */
  | { leagueId: string; afLeagueId?: string | null }
  /** `viewerUserId`: whose own AF copy of each league the trades are graded on. */
  | { viewerLeagueIds: string[] | null; viewerUserId?: string | null }

/** A trade row's sport, upper-cased as `SportsPlayer.sport` stores it; `LeagueTrade.sport` defaults to NFL. */
const tradeSportOf = (r: { sport?: string | null }) => String(r.sport ?? 'nfl').toUpperCase()

export async function loadTrades(sleeperId: string | null, scope: TradeScope): Promise<SectionState<PlayerCardTrade[]>> {
  if (!sleeperId) return unavailable('No Sleeper id on file, so trades cannot be matched to this player.')

  let leagueFilter: { sleeperLeagueId: string | { in: string[] } }
  if ('leagueId' in scope) {
    leagueFilter = { sleeperLeagueId: scope.leagueId }
  } else if (!scope.viewerLeagueIds) {
    return unavailable('Sign in to see trades involving this player from your own leagues.')
  } else if (scope.viewerLeagueIds.length === 0) {
    return unavailable('No trade involving this player in your leagues.')
  } else {
    leagueFilter = { sleeperLeagueId: { in: scope.viewerLeagueIds } }
  }

  const rows = await prisma.leagueTrade
    .findMany({
      where: {
        OR: [
          { playersGiven: { array_contains: sleeperId } },
          { playersReceived: { array_contains: sleeperId } },
        ],
        history: leagueFilter,
      },
      orderBy: { tradeDate: 'desc' },
      take: TRADE_COUNT * 4, // headroom for the two-rows-per-trade fold
      select: {
        transactionId: true,
        platform: true,
        tradeDate: true,
        playersGiven: true,
        playersReceived: true,
        picksGiven: true,
        picksReceived: true,
        // For the drafted-pick match the grade makes — see `archivedTradeGrade.ts`.
        partnerRosterId: true,
        // Waiver budget each way, priced by the grade — see `archivedRowFaab`.
        budgetGiven: true,
        budgetReceived: true,
        history: { select: { sleeperLeagueId: true } },
        // Each trade's ids are named from its own sport's pool — Sleeper reuses ids across sports.
        sport: true,
      },
    })
    .catch(() => [])
    // A foreign league's trade ids collide with real Sleeper ids — its "6038" is a different man.
    .then((rs) => rs.filter((r) => !isForeignIdSpace(r.platform)))

  if (rows.length === 0) {
    return unavailable(
      'leagueId' in scope
        ? 'No trade involving this player in the leagues we hold.'
        : 'No trade involving this player in your leagues.',
    )
  }

  const seen = new Set<string>()
  const folded = rows.filter((r) => {
    if (seen.has(r.transactionId)) return false
    seen.add(r.transactionId)
    return true
  })

  const ids = (v: unknown): string[] =>
    Array.isArray(v) ? v.map((x) => (x == null ? '' : String(x))).filter(Boolean) : []

  // Resolve every referenced id to a name in ONE query — an id printed raw
  // ("Traded for 2133") is worse than saying nothing.
  const referencedBySport = new Map<string, Set<string>>()
  for (const r of folded) {
    const bucket = referencedBySport.get(tradeSportOf(r)) ?? new Set<string>()
    for (const id of [...ids(r.playersGiven), ...ids(r.playersReceived)]) bucket.add(id)
    referencedBySport.set(tradeSportOf(r), bucket)
  }
  const referenced = [...referencedBySport].filter(([, set]) => set.size > 0)
  const named = await prisma.sportsPlayer
    .findMany({
      where: { OR: referenced.map(([sport, set]) => ({ sport, sleeperId: { in: [...set] } })) },
      distinct: ['sport', 'sleeperId'],
      orderBy: [{ sport: 'asc' }, { sleeperId: 'asc' }, { fetchedAt: 'desc' }],
      select: { sleeperId: true, sport: true, name: true },
    })
    .catch(() => [])
  const nameBySportId = new Map(named.flatMap((p) => (p.sleeperId ? [[`${String(p.sport).toUpperCase()}:${p.sleeperId}`, p.name] as const] : [])))
  const nameOf = (sport: string, id: string): string | undefined => nameBySportId.get(`${sport}:${id}`)

  // ⚠ `League` keys the provider's id as `platformLeagueId`; only
  // `LeagueTradeHistory` calls it `sleeperLeagueId`. Joining on the name the
  // trade table uses would not compile, and joining on the wrong one silently
  // returns no league names at all.
  const leagueIds = [...new Set(folded.map((r) => r.history?.sleeperLeagueId).filter((x): x is string => !!x))]
  const leagues = leagueIds.length
    ? await prisma.league
        .findMany({ where: { platformLeagueId: { in: leagueIds } }, select: { platformLeagueId: true, name: true } })
        .catch(() => [])
    : []
  const leagueName = new Map(leagues.map((l) => [l.platformLeagueId, l.name] as const))

  const pickLabels = (v: unknown): string[] =>
    Array.isArray(v)
      ? v.flatMap((p) => {
          if (!p || typeof p !== 'object') return []
          const o = p as Record<string, unknown>
          const season = o.season == null ? null : String(o.season)
          const round = o.round == null ? null : Number(o.round)
          if (!season || !round) return []
          const suffix = round === 1 ? 'st' : round === 2 ? 'nd' : round === 3 ? 'rd' : 'th'
          return [`${season} ${round}${suffix}`]
        })
      : []

  /*
   * 🛑 THE GRADE (2026-09-27). The card listed who got whom and never said whether it was a good
   * deal. Each visible trade is graded by `archivedTradeGrade.ts` — the SAME function as the /core
   * Trades list, so a trade reads one letter on both — on the AF row we are entitled to use:
   *   { leagueId }        the row the route already membership-checked (`afLeagueId`)
   *   { viewerLeagueIds } the VIEWER's own copy of each league — one Sleeper league is one AF row per
   *                       importer, each with its own settings, and grading another importer's row can
   *                       read another letter. No viewer, no row, no grade: listed, never guessed.
   * A grading failure costs the letter, never the list.
   */
  const visible = folded.slice(0, TRADE_COUNT)
  const afRowFor = new Map<string, string>()
  if ('leagueId' in scope) {
    if (scope.afLeagueId) afRowFor.set(scope.leagueId, scope.afLeagueId)
  } else if (scope.viewerUserId && leagueIds.length > 0) {
    const own = await prisma.league
      .findMany({
        where: {
          platformLeagueId: { in: leagueIds },
          // The SAME four paths `memberLeaguePlatformIdsFor` lists the viewer's leagues by — a league
          // the card lists must be one it can grade.
          OR: [
            { userId: scope.viewerUserId },
            { redraftMembers: { some: { userId: scope.viewerUserId } } },
            { rosters: { some: { platformUserId: scope.viewerUserId } } },
            { teams: { some: { claimedByUserId: scope.viewerUserId } } },
          ],
        },
        select: { id: true, platformLeagueId: true },
      })
      .catch(() => [] as Array<{ id: string; platformLeagueId: string | null }>)
    for (const l of own) if (l.platformLeagueId && !afRowFor.has(l.platformLeagueId)) afRowFor.set(l.platformLeagueId, l.id)
  }
  const gradeByTx = new Map<string, TradeGradeView>()
  await Promise.all(
    [...afRowFor].map(async ([platformLeagueId, afLeagueId]) => {
      const rowsHere = visible.filter((r) => r.history?.sleeperLeagueId === platformLeagueId)
      if (rowsHere.length === 0) return
      const graded = await gradeArchivedTradeRows({
        afLeagueId,
        platformLeagueId,
        rows: rowsHere,
        nameOf: (id) => nameOf(tradeSportOf(rowsHere[0]), id)?.trim() || null,
      }).catch(() => new Map<string, ArchivedTradeGrade>())
      for (const [tx, g] of graded) gradeByTx.set(tx, g.grade)
    }),
  )

  const out: PlayerCardTrade[] = visible.map((r) => {
    /*
     * Orient the row so it reads from the perspective of the side that GOT him.
     *
     * ⚠ THIS IS ALSO WHAT MAKES THE DEDUPE ABOVE SAFE, and it is worth stating
     * because the mirrors tie on `tradeDate`, so WHICH of the two rows survives
     * `folded` is not deterministic. It does not matter here: orientation is
     * decided by which side the SUBJECT is on, not by which row won. Mirror A
     * (given [X], received [him]) and mirror B (given [him], received [X]) both
     * yield acquired=[him], sent=[X].
     *
     * A surface that instead rendered "side 1 vs side 2" WOULD be affected —
     * see `lib/core-app/trades.ts`, which orders by `historyId` before grouping
     * for exactly that reason.
     */
    const gave = ids(r.playersGiven)
    const gotHim = ids(r.playersReceived).includes(sleeperId)
    const acquiredIds = gotHim ? ids(r.playersReceived) : gave
    const sentIds = gotHim ? gave : ids(r.playersReceived)
    /*
     * The grade is taken from the ROW's point of view; the card reads from the side that got him.
     * Same orientation rule as above — when the surviving row is the other mirror, mirror the grade
     * (exact: `mirrorTradeGrade`), so the dedupe's non-determinism cannot flip a letter.
     */
    const rowGrade = gradeByTx.get(r.transactionId)
    const view = rowGrade ? (gotHim ? rowGrade : mirrorTradeGrade(rowGrade)) : null

    return {
      transactionId: r.transactionId,
      platform: r.platform,
      leagueName: r.history?.sleeperLeagueId ? (leagueName.get(r.history.sleeperLeagueId) ?? null) : null,
      tradeDate: r.tradeDate ? r.tradeDate.toISOString() : null,
      acquired: acquiredIds.flatMap((id) => nameOf(tradeSportOf(r), id) ?? []),
      sent: sentIds.flatMap((id) => nameOf(tradeSportOf(r), id) ?? []),
      picks: [...pickLabels(r.picksGiven), ...pickLabels(r.picksReceived)],
      grade: !view
        ? null
        : view.graded
          ? {
              graded: true, acquirerLetter: view.letter, senderLetter: view.partnerLetter, got: view.getValue, gave: view.giveValue,
              frozenAt: view.frozenAt ?? null, frozenBasis: view.frozenBasis ?? null, pricedAsOf: view.pricedAsOf ?? null, tradeAt: view.tradeAt ?? null,
            }
          : { graded: false, withheld: view.reason },
    }
  })

  return { available: true, data: out }
}

/* ── injury ──────────────────────────────────────────────────────────────── */

/**
 * How far back a designation is still worth showing.
 *
 * 🛑 THIS WINDOW IS THE WHOLE CORRECTNESS OF THE SECTION, AND IT IS MEASURED.
 * `SportsInjury` holds 4,039 rows for rostered players and most are OLD: only
 * 2.2% are within 2 days, 15.0% within 7, 31.6% within 14, 42.1% within 30.
 * Worse, one source is frozen — `api_sports` contributes 1,444 rows for rostered
 * players and **zero** of them are fresher than 7 days; they are pre-season
 * snapshots stamped 2026-06-03 that still read "Questionable for Week 1 vs.
 * Denver". Rendering one of those as a current designation would be a confident
 * lie about a player's availability, which is the single most damaging thing
 * this card could say.
 *
 * 14 days is the compromise: it admits the live feeds (espn, rolling_insights,
 * sleeper_live all have rows inside it) and excludes the frozen one BY AGE
 * rather than by naming it, so a source that comes back to life is included
 * automatically and one that dies drops out without a code change.
 */
const INJURY_WINDOW_DAYS = 14

/** The injury slot's empty state: no feed carries a designation for this player right now. */
export const NO_CURRENT_DESIGNATION = 'No current injury designation on any injury report.'

/**
 * Statuses that are NOT a designation.
 *
 * ⚠ "Active" IS THE COMMON ONE AND IT IS NOT AN INJURY. The ESPN half of this
 * table doubles as a per-player transaction/news feed — 539 "Active" rows inside
 * the window, carrying sentences like "The Giants signed Deguara to a contract
 * Wednesday". Useful, but it is not an availability designation and must never
 * render in a slot the reader scans for "can I start him".
 */
const NON_DESIGNATIONS = new Set(['active', 'na', 'healthy', ''])

export async function loadInjury(
  name: string,
  sport: string,
  team?: string | null,
  position?: string | null,
): Promise<SectionState<PlayerCardInjury>> {
  /*
   * 🛑 THE CANONICAL READ PORT, NOT A QUERY OF OUR OWN (2026-10-11). This read 14 days of rows
   * with no `expiresAt`, newest REPORT first, and took the first one that was not "Active". So:
   *   - a cleared player kept his old designation: ESPN marks him "Active" when he is cleared, that
   *     row was skipped, and Rolling Insights' older "Questionable"/"Out" beneath it was shown;
   *   - a healed player who simply dropped off the reports kept his last "Out" for two weeks;
   *   - its `playerId = sleeperId` arm matched Rolling Insights' OWN numbers (RI 8394 is Rome
   *     Odunze, Sleeper 8394 is Percy Butler) with no name check.
   * The port reads only rows a feed still carries, binds the athlete by name verified with team and
   * position, and takes his newest claim — and when that claim is "Active", there is no designation.
   */
  const res = await resolveInjuryFacts({ sport, players: [{ name, team: team ?? null, position: position ?? null }] }).catch(
    () => null,
  )
  if (res && !res.coverage.sourceAvailable && res.coverage.reason) return unavailable(res.coverage.reason)
  const hit = res?.byPlayer.get(normalizeMatchName(name)) ?? null
  if (!hit || !hit.status || NON_DESIGNATIONS.has(hit.status.trim().toLowerCase())) {
    return unavailable(NO_CURRENT_DESIGNATION)
  }

  const reported = hit.reportedAt ?? null
  const status = hit.status.trim().toUpperCase()

  /*
   * ⚠ DROP A NOTE THAT ONLY REPEATS THE STATUS. Found by running this loader
   * against production rather than against a fixture: ESPN's `description` is
   * usually a real sentence ("Henderson (ankle) remained sidelined at Monday's
   * practice") but is sometimes just the word "questionable", which rendered as
   * "QUESTIONABLE questionable" on the card. The fixtures could not show this
   * because I wrote them, and I wrote sentences.
   */
  const rawNote = hit.description?.trim() || null
  const note = rawNote && rawNote.toUpperCase() !== status ? rawNote : null

  return {
    available: true,
    data: {
      status,
      note,
      bodyPart: hit.type?.trim() || null,
      reportedAt: reported ? reported.toISOString() : null,
      source: hit.source,
    },
  }
}

/* ── news ────────────────────────────────────────────────────────────────── */

export async function loadNews(
  name: string,
  sport: string,
  team?: string | null,
): Promise<SectionState<PlayerCardNews[]>> {
  /*
   * 🛑 A SHARED NAME NEEDS THE ROW TO NAME HIS CLUB (2026-10-12). This matched on the name alone, so
   * the card for Panthers CB DeVonta Smith (Sleeper 13977) listed "Saquon Barkley, DeVonta Smith
   * among 5 Eagles ruled out vs. Jags" — the Eagles receiver's news. Measured that day: 216 NFL names
   * are held by 2+ Sleeper ids, and 503 news rows in 60 days sit on 146 of them. So the same split
   * `playerFinder` draws for injuries and stats: a unique name IS the player and keeps every row; a
   * shared name keeps only rows whose `team` ∪ `teams` includes his club (the scalar `team` can be the
   * OPPONENT — see `newsRowMatchesPlayer`), and with no club to check against, nothing.
   */
  const nameSharers = await prisma.sportsPlayer
    .findMany({
      where: {
        sport: { equals: sport, mode: 'insensitive' },
        name: { equals: name, mode: 'insensitive' },
        sleeperId: { not: null },
      },
      select: { sleeperId: true },
      distinct: ['sleeperId'],
      take: 2,
    })
    .catch(() => [] as Array<{ sleeperId: string | null }>)
  const nameIsAmbiguous = nameSharers.length > 1
  const club = normalizeTeamAbbrev(team)
  if (nameIsAmbiguous && !club) {
    return unavailable(`More than one player is named ${name}, and without his team we cannot tell whose news it is.`)
  }

  const rows = await prisma.sportsNews
    .findMany({
      where: {
        sport: { equals: sport, mode: 'insensitive' },
        OR: [{ playerName: { equals: name, mode: 'insensitive' } }, { playerNames: { has: name } }],
      },
      orderBy: { publishedAt: 'desc' },
      // Enough candidates for the merge below to have something to choose from — and, for a shared
      // name, for the club filter to still leave some once the namesake's rows are dropped.
      take: nameIsAmbiguous ? MERGED_NEWS_COUNT * 6 : MERGED_NEWS_COUNT,
      select: {
        title: true,
        source: true,
        sourceUrl: true,
        publishedAt: true,
        playerName: true,
        playerNames: true,
        team: true,
        teams: true,
      },
    })
    .catch(() => [])

  const kept = nameIsAmbiguous
    ? rows
        .filter((r) => {
          // A row that names no club makes no claim — which, for a shared name, proves nothing.
          const rowTeams = [r.team, ...(r.teams ?? [])].filter((t) => Boolean(t?.trim()))
          return rowTeams.length > 0 && newsRowMatchesPlayer(r, { name, team: club })
        })
        .slice(0, MERGED_NEWS_COUNT)
    : rows

  if (kept.length === 0) return unavailable('No recent item mentions this player.')

  return {
    available: true,
    data: kept.map((r) => ({
      title: r.title,
      source: r.source,
      url: r.sourceUrl,
      publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
    })),
  }
}

/**
 * Per-player news, from the feed whose attribution can be trusted.
 *
 * `SportsNews` is a general NFL feed and its per-player names are n-grams lifted
 * out of headlines — 31.4% of them are real players. `SportsInjury` carries a
 * real sentence about a named man and 97.8% of its names are real players.
 * Measured over the 1,663 rostered players, blurbs reach 31.5% of them where
 * news reaches 26.2%, and the UNION reaches 42.4% — +270 players who see nothing
 * today, from a table already ingested every 30 minutes.
 *
 * ⚠ A BLURB HAS NO LINK. `SportsInjury` has no `sourceUrl`, which is exactly why
 * this supplements `loadNews` rather than replacing it.
 */
export async function loadPlayerBlurbs(
  name: string,
  sport: string,
  team?: string | null,
): Promise<PlayerCardNews[]> {
  const cutoff = new Date(Date.now() - INJURY_WINDOW_DAYS * 86_400_000)

  /*
   * 🛑 BY NAME, AND NEVER ANOTHER CLUB'S NAMESAKE (2026-10-11). This also matched `playerId =
   * sleeperId`, and `SportsInjury.playerId` is each provider's OWN number — Rolling Insights 8394 is
   * Rome Odunze, Sleeper 8394 is Percy Butler — so one player's injury notes could land on another's
   * card. A row naming a different club is a namesake (WR vs LB Justin Jefferson) and is skipped.
   */
  const club = normalizeTeamAbbrev(team)
  const rows = await prisma.sportsInjury
    .findMany({
      where: {
        sport: { equals: sport, mode: 'insensitive' },
        playerName: { equals: name, mode: 'insensitive' },
        OR: [{ date: { gte: cutoff } }, { AND: [{ date: null }, { updatedAt: { gte: cutoff } }] }],
      },
      orderBy: [{ date: 'desc' }, { updatedAt: 'desc' }],
      take: NEWS_COUNT * 4,
      select: { description: true, status: true, date: true, updatedAt: true, source: true, team: true },
    })
    .catch(() => [])

  const seen = new Set<string>()
  const out: PlayerCardNews[] = []
  for (const r of rows) {
    if (club && r.team && normalizeTeamAbbrev(r.team) !== club) continue
    const text = r.description?.trim()
    /*
     * ⚠ TWO THINGS THAT LOOK LIKE NEWS AND ARE NOT: a description that only
     * echoes the status ("questionable"), and a stub too short to be a sentence
     * ("IR."). Both are real values in this column, and both would occupy a row
     * on the card saying nothing the status line has not already said.
     */
    if (!text || text.length <= MIN_BLURB_CHARS) continue
    if (text.toLowerCase() === (r.status ?? '').trim().toLowerCase()) continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const when = r.date ?? r.updatedAt ?? null
    out.push({
      title: text,
      source: r.source,
      url: null,
      publishedAt: when ? when.toISOString() : null,
    })
  }
  return out
}

/**
 * One news list out of two feeds.
 *
 * ⚠ A LINKED ITEM WINS A TIE. The same sentence can arrive as a `SportsNews`
 * headline (with a URL) and as a blurb (without one). Keeping the blurb would
 * silently cost the reader the link, so the linked copy is preferred whenever
 * the text matches.
 *
 * ⚠ AND THE DESIGNATION NOTE IS EXCLUDED, because it is already rendered one
 * block above. Repeating it as the top news item spends the most valuable row
 * on the card on something the reader has just read.
 */
export function mergeNewsItems(
  news: PlayerCardNews[],
  blurbs: PlayerCardNews[],
  injuryNote: string | null
): PlayerCardNews[] {
  const note = injuryNote?.trim().toLowerCase() ?? null
  const byText = new Map<string, PlayerCardNews>()

  // News first so a linked item claims the key; a blurb cannot displace it.
  for (const item of [...news, ...blurbs]) {
    const key = item.title.trim().toLowerCase()
    if (!key || key === note) continue
    const existing = byText.get(key)
    if (!existing) byText.set(key, item)
    else if (!existing.url && item.url) byText.set(key, item)
  }

  return [...byText.values()]
    .sort((a, b) => {
      const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0
      const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0
      return tb - ta
    })
    .slice(0, MERGED_NEWS_COUNT)
}

/* ── the insight line ────────────────────────────────────────────────────── */

/**
 * The card's one sentence, derived from the card's own numbers.
 *
 * Ordered by how much the reader can act on it, and it returns null rather than
 * reaching for a weaker fact — a card with no line is better than a line that
 * says nothing. `basis` names the inputs so the claim is checkable.
 */
export function deriveInsight(args: {
  name: string
  market: SectionState<PlayerCardMarket>
  ownership: SectionState<PlayerCardOwnership>
  byeWeek: number | null
  comps: SectionState<PlayerCardComp[]>
}): PlayerCardInsight | null {
  const { market, ownership, byeWeek, comps } = args
  const last = args.name.trim().split(/\s+/).slice(-1)[0] ?? args.name

  if (market.available && market.data.delta && market.data.delta.change !== 0) {
    const d = market.data.delta
    const up = d.change > 0
    const pct = market.data.value - d.change !== 0 ? Math.abs(d.change / (market.data.value - d.change)) * 100 : 0
    if (pct >= 3) {
      return {
        headline: `${last}'s price is ${up ? 'up' : 'down'} ${Math.abs(d.change).toLocaleString()} over ${d.days} days.`,
        detail: up
          ? `He now prices at ${market.data.value.toLocaleString()}, a ${pct.toFixed(1)}% rise. If you are buying, the window that existed ${d.days} days ago has already closed.`
          : `He now prices at ${market.data.value.toLocaleString()}, a ${pct.toFixed(1)}% fall. A dip this size is a buy window if you believe the role is intact.`,
        basis: `${market.data.format.toLowerCase()} · ${market.data.qbFormat === 'SUPERFLEX' ? 'superflex' : '1QB'} · ${market.data.source.toLowerCase()} snapshots ${d.days} days apart`,
        parts: {
          kind: 'price',
          last,
          up,
          change: Math.abs(d.change),
          days: d.days,
          value: market.data.value,
          pct,
          format: market.data.format,
          qbFormat: market.data.qbFormat,
          source: market.data.source,
        },
      }
    }
  }

  if (
    ownership.available &&
    ownership.data.leaguesCounted >= MIN_LEAGUES_FOR_OWNERSHIP &&
    ownership.data.startPct != null
  ) {
    const own = Math.round(ownership.data.ownPct * 100)
    const start = Math.round(ownership.data.startPct * 100)
    if (own >= 50 && start <= 60) {
      return {
        headline: `Rostered in ${own}% of our leagues but started in only ${start}% of them.`,
        detail: `${ownership.data.rosteredIn} of ${ownership.data.leaguesCounted} leagues hold him and ${ownership.data.startedIn} start him. Managers are hedging — which is what a buy-low looks like before the price moves.`,
        basis: `own% and start% across ${ownership.data.leaguesCounted} AllFantasy leagues`,
        parts: {
          kind: 'hedge',
          own,
          start,
          rosteredIn: ownership.data.rosteredIn,
          startedIn: ownership.data.startedIn,
          leaguesCounted: ownership.data.leaguesCounted,
        },
      }
    }
  }

  if (byeWeek != null) {
    return {
      headline: `Bye in week ${byeWeek} — check it against your own before you trade for him.`,
      detail: `He does not play in week ${byeWeek}. A bye that collides with the rest of your starters at this position is the cost that never shows up in a trade grade.`,
      basis: `2026 schedule, club absent from week ${byeWeek} fixtures`,
      parts: { kind: 'bye', week: byeWeek, season: 2026 },
    }
  }

  if (comps.available && comps.data.length > 0) {
    const names = comps.data.map((c) => c.name).join(', ')
    return {
      headline: `Priced alongside ${names}.`,
      detail: `Those are the closest prices in the same capture. If you would not make the swap straight across, the market disagrees with you about one of them.`,
      basis: 'nearest values in the same market snapshot',
      parts: { kind: 'comps', names: comps.data.map((c) => c.name) },
    }
  }

  return null
}

/* ── league context ──────────────────────────────────────────────────────── */

const SLOT_KEYS = ['starters', 'reserve', 'taxi', 'players'] as const

function slotOf(pd: Record<string, unknown>, id: string): string | null {
  const ids = (v: unknown): string[] =>
    Array.isArray(v) ? v.map((x) => (x == null ? '' : String(x))).filter(Boolean) : []
  if (ids(pd.starters).includes(id)) return 'STARTER'
  if (ids(pd.reserve).includes(id)) return 'IR SLOT'
  if (ids(pd.taxi).includes(id)) return 'TAXI'
  if (ids(pd.players).includes(id)) return 'BENCH'
  return null
}

/**
 * `slotOf` for a foreign roster, whose entries may be bare ids or objects carrying the platform id
 * (`{ id }`, `{ fantraxId }`, `{ playerId }`). Matches only the exact id it is given.
 */
export function slotOfRosterId(pd: Record<string, unknown>, id: string): string | null {
  const ids = (v: unknown): string[] =>
    Array.isArray(v)
      ? v
          .map((x) => {
            if (x == null) return ''
            if (typeof x === 'object') {
              const o = x as Record<string, unknown>
              return String(o.fantraxId ?? o.id ?? o.playerId ?? '')
            }
            return String(x)
          })
          .filter(Boolean)
      : []
  if (ids(pd.starters).includes(id)) return 'STARTER'
  if (ids(pd.reserve).includes(id) || ids(pd.ir).includes(id)) return 'IR SLOT'
  if (ids(pd.taxi).includes(id)) return 'TAXI'
  if (ids(pd.players).includes(id) || ids(pd.bench).includes(id)) return 'BENCH'
  return null
}

export { SLOT_KEYS }

/** One player's trade-block row in one Sleeper league — the table's own unique key. */
function readListingRow(sleeperLeagueId: string, playerId: string) {
  return prisma.tradeBlockEntry.findUnique({
    where: { sleeperLeagueId_playerId: { sleeperLeagueId, playerId } },
    select: { ...TRADE_BLOCK_ENTRY_SELECT, isActive: true },
  })
}

/**
 * The league half of the card: who holds him here, what he costs under THIS
 * league's settings, what you already have at the position, and this league's
 * own trade history for him.
 *
 * ⚠ THE PRICE IS RE-DERIVED, NOT REUSED. The universal tile is a FantasyCalc
 * dynasty/1QB snapshot; this one asks `getMarketValues` for the league's actual
 * variant, scoring and size. In a superflex league those two numbers are not
 * close, and showing the universal one under a "LEAGUE PRICE" label would be a
 * plain falsehood rather than a rounding error.
 */
async function loadLeague(
  leagueId: string,
  sleeperId: string | null,
  position: string | null,
  userId: string | null,
  book: ValueBook,
  club: string | null,
  season: number,
  /** The id the card was opened with, in this league's own id space (a Fantrax `04yla`). */
  rosterPlayerId: string | null = null,
  contractPlayerIds: string[] = [],
  playerName: string | null = null,
): Promise<PlayerCardLeague | null> {
  const league = await prisma.league
    .findUnique({
      where: { id: leagueId },
      select: { id: true, name: true, platform: true, sport: true, season: true, settings: true, leagueType: true, platformLeagueId: true,
        salaryCapConfig: { select: { id: true } } },
    })
    .catch(() => null)
  if (!league) return null

  const [rosters, teams] = await Promise.all([
    prisma.roster
      .findMany({ where: { leagueId }, select: { id: true, playerData: true, platformUserId: true } })
      // A foreign league's ids collide with real Sleeper ids: read raw, a stranger's holder, slot and
      // position-mates would be named as his. ESPN is translated (ESPN 12483 is Stafford; read raw
      // as Sleeper 12483 the card showed Jack Bech rostered and Stafford "NOT ROSTERED").
      .then((rs) => sleeperReadableRosters(rs, league.platform, league.sport))
      .catch(() => []),
    prisma.leagueTeam
      .findMany({
        where: { leagueId },
        select: { id: true, externalId: true, platformUserId: true, claimedByUserId: true, ownerName: true, teamName: true },
      })
      .catch(() => []),
  ])

  /*
   * ⚠ OWNERSHIP RESOLVES FROM THE ROSTER, NOT FROM THE TEAM ROW, and the team
   * row is joined afterwards only for a name — the same rule playerLeagueView
   * states. `LeagueTeam` is the import's list of managers; `Roster.playerData`
   * is who actually holds whom.
   */
  /*
   * A foreign league's rosters were stripped above, so "not found" there is "not read" — EXCEPT a
   * pasted Yahoo league whose players were resolved at import (declared `sleeper:<id>`, kept by the
   * strip): once most of its ids are declared, the identity-bridge coverage rule (bridgedRosterIds.ts)
   * says a miss can be trusted, exactly as for a bridged Fleaflicker league.
   */
  const foreign = isForeignIdSpace(league.platform, league.sport)
  const declaredReadable = foreign && (await isDeclaredReadableLeague(league))
  let slot = foreign && !declaredReadable ? 'UNREADABLE' : 'NOT ROSTERED'
  let holder: (typeof rosters)[number] | null = null
  /* The id his roster row actually carries — what a roster move (the drop hand-off) has to name. */
  let heldAs: string | null = null
  /*
   * ⚠ A FOREIGN LEAGUE IS READ IN ITS OWN ID SPACE (2026-11-06). The stripped rosters above can never
   * hold his Sleeper id, so every Fantrax card said UNREADABLE. `rosterPlayerId` is set only when the
   * card translated the league's OWN id for him (anchorLookupFor's Fantrax path), so matching it
   * against the same league's raw rosters compares one namespace with itself — none of the collision
   * the strip exists to stop. Any other caller passes null and reads exactly as before.
   */
  if (rosterPlayerId && isForeignIdSpace(league.platform, league.sport)) {
    const raw = await prisma.roster
      .findMany({ where: { leagueId }, select: { id: true, playerData: true, platformUserId: true } })
      .catch(() => [])
    for (const r of raw) {
      const found = slotOfRosterId((r.playerData ?? {}) as Record<string, unknown>, rosterPlayerId)
      if (found) {
        slot = found
        holder = r as (typeof rosters)[number]
        heldAs = rosterPlayerId
        break
      }
    }
    /*
     * A native NBA/MLB/NHL league's rosters hold this exact id space, read whole here — so a miss on
     * a successful read is a free agent, not "unknown". A Fantrax league keeps UNREADABLE on a miss.
     */
    if (holder == null && raw.length > 0 && isNativePlatform(league.platform) && isKnownNonNflSport(league.sport)) {
      slot = 'NOT ROSTERED'
    }
    /*
     * A Yahoo basketball, baseball or hockey league writes our own ids for the players it matched. Once that is most
     * of them a miss can be trusted too, unless somebody it rosters under an id we do not know has his name.
     */
    if (holder == null && declaredRollingInsightsId(rosterPlayerId)) {
      const playerDatas = raw.map((r) => r.playerData)
      const ids = collectRosterIds(playerDatas)
      if (
        bridgeCoverageReadable(declaredRollingInsightsIds(ids).size, ids.length) &&
        !rosteredUnderUnknownId(leagueIdColumn(league.platform, league.sport), playerDatas)(playerName)
      ) slot = 'NOT ROSTERED'
    }
  }
  if (sleeperId && holder == null) {
    for (const r of rosters) {
      const found = slotOf((r.playerData ?? {}) as Record<string, unknown>, sleeperId)
      if (found) {
        slot = found
        holder = r
        heldAs = sleeperId
        break
      }
    }
  }
  const holderKey = holder?.platformUserId ?? null
  /* A devy / C2C roster's devy section holds its college prospects (also in `players`, so `slot` reads BENCH). */
  const inDevy = holder != null && sleeperId != null && prospectIdsOf(holder.playerData).has(sleeperId)

  /*
   * ⚠ THE SAME THREE-CANDIDATE PREDICATE EVERY OTHER OWNERSHIP READ HERE USES.
   * `LeagueTeam` carries no `userId` column — the claim lives on
   * `claimedByUserId`, and a roster is matched to a team through EITHER
   * `platformUserId` or `externalId` because imports populate them
   * inconsistently. Inventing a `userId` join here would have compiled against
   * nothing and silently called every card "not yours".
   */
  const yours = userId ? (teams.find((t) => t.claimedByUserId === userId) ?? null) : null
  const yourIds = new Set(
    [yours?.platformUserId, yours?.externalId, userId].filter((x): x is string => Boolean(x))
  )
  /*
   * The holder's team, by the shared roster→team rule. Matching on the owner id alone named no team
   * for a CLAIMED team's roster, which is keyed by the claimant's AllFantasy id (5 of 12 rosters in one
   * production league, 2026-09-17).
   */
  const team = holder ? teamForRoster(holder, teams) : null
  const isYours = holderKey != null && yourIds.has(holderKey)
  const contractRead = userId && league.salaryCapConfig?.id && contractPlayerIds.length > 0
    ? loadPlayerCardContract({
        leagueId, configId: league.salaryCapConfig.id, season: league.season ?? new Date().getFullYear(),
        playerIds: [heldAs, rosterPlayerId, ...contractPlayerIds,
          !foreign ? sleeperId : null, !foreign && sleeperId ? `sleeper:${sleeperId}` : null],
        rosterIds: [holder?.id, holderKey, team?.id, team?.externalId, team?.platformUserId],
      }).catch(() => null)
    : null

  // League-context price. `marketContextFor` lives in playerTradeVisual, which
  // also pulls the trade ENGINE — imported lazily so opening a card never drags
  // the grading path in behind it.
  /*
   * 🛑 THE MARKET CHART IS NFL, KEYED BY SLEEPER ID — AND SLEEPER REUSES ITS NUMBERS ACROSS SPORTS.
   * Read for an NBA league, an NBA id equal to some NFL id priced him as that football player
   * (2026-11-16). Outside the NFL nothing here reads the chart; a league-value-board sport is valued on
   * the league's own board instead (`boardValue`, attached by `getPlayerCard`).
   */
  const leagueSport = String(league.sport ?? 'NFL').trim().toUpperCase() || 'NFL'
  const nflValues = leagueSport === 'NFL'
  let price: PlayerCardLeague['price'] = nflValues
    ? unavailable('No market values for this league configuration.')
    : unavailable(
        isBoardValueSport(leagueSport)
          ? 'This league values its players on its own value board, not on the NFL market chart.'
          : 'Market prices are published for NFL players only.',
      )
  if (sleeperId && nflValues) {
    try {
      const [{ marketContextFor }, { getMarketValues, playerValue }] = await Promise.all([
        import('./playerTradeVisual'),
        import('@/lib/trade-intel/marketValueService'),
      ])
      const ctx = marketContextFor(league.settings, league.leagueType, rosters.length || 12)
      const values = await getMarketValues(ctx)
      const v = values ? playerValue(values, sleeperId) : null
      if (values && v != null) {
        price = {
          available: true,
          data: {
            value: v,
            mode: values.mode,
            numQbs: values.numQbs,
            teams: ctx.teams,
          },
        }
      } else if (values) {
        price = unavailable(
          isUnpriced(position)
            ? 'No published value for kickers or defenders in this format.'
            : 'This player is not in the value set for this league format.'
        )
      }
    } catch {
      price = unavailable('League values could not be read.')
    }
  }

  // Your own players at his position — the auditable half of "need fit".
  let yourRoster: PlayerCardLeague['yourRoster'] = []
  if (yourIds.size > 0 && position) {
    const mine = rosters.find((r) => yourIds.has(r.platformUserId))
    if (mine) {
      const pd = (mine.playerData ?? {}) as Record<string, unknown>
      const all = [...new Set(SLOT_KEYS.flatMap((k) => {
        const v = pd[k]
        return Array.isArray(v) ? v.map((x) => (x == null ? '' : String(x))).filter(Boolean) : []
      }))].filter((id) => id !== sleeperId)

      if (all.length > 0) {
        const samePos = await prisma.sportsPlayer
          .findMany({
            where: {
              ...(league.sport ? { sport: league.sport.toUpperCase() } : {}),
              sleeperId: { in: all },
              position: { equals: position, mode: 'insensitive' },
            },
            distinct: ['sleeperId'],
            orderBy: [{ sleeperId: 'asc' }, { fetchedAt: 'desc' }],
            select: { sleeperId: true, name: true },
          })
          .catch(() => [])

        // NFL only — see `nflValues` above. Another sport's rows keep no price rather than a stranger's.
        const prices = samePos.length && nflValues
          ? await prisma.playerValueSnapshot
              .findMany({
                where: {
                  sleeperId: { in: samePos.flatMap((p) => (p.sleeperId ? [p.sleeperId] : [])) },
                  source: book.source,
                  format: book.format,
                  qbFormat: book.qbFormat,
                },
                orderBy: { capturedAt: 'desc' },
                distinct: ['sleeperId'],
                select: { sleeperId: true, value: true },
              })
              .catch(() => [])
          : []
        const priceOf = new Map(prices.map((p) => [p.sleeperId, p.value] as const))

        yourRoster = samePos
          .map((p) => ({ name: p.name, value: p.sleeperId ? (priceOf.get(p.sleeperId) ?? null) : null }))
          .sort((a, b) => (b.value ?? -1) - (a.value ?? -1))
          .slice(0, 5)
      }
    }
  }

  const leagueTrades = league.platformLeagueId ? await loadTrades(sleeperId, { leagueId: league.platformLeagueId, afLeagueId: league.id }) : null

  /*
   * The playoff window, from THIS league's settings rather than the design's
   * literal 15-17 — see `PLAYOFF_WEEKS` for the distribution that makes the
   * literal wrong for roughly a quarter of leagues. `playoffStartWeek` already
   * rejects the `0` sentinel and falls back to `regularSeasonWeeks + 1`.
   */
  const startWeek = playoffStartWeek(league.settings)
  let playoffSchedule: PlayerCardLeague['playoffSchedule']
  if (startWeek == null) {
    playoffSchedule = unavailable(
      'This league has not published a playoff start week, so its playoff schedule cannot be named.'
    )
  } else {
    // No projection is passed: nothing is published beyond the current week, and
    // the playoff window is always later than that.
    // The league's sport: without it a hockey league's playoff weeks were read from NFL clubs (all byes).
    const { schedule } = await loadSchedule(
      club,
      season,
      startWeek,
      null,
      null,
      PLAYOFF_WEEKS,
      null,
      null,
      String(league.sport ?? 'NFL').trim().toUpperCase(),
    )
    playoffSchedule = schedule.available
      ? { available: true, data: { weeks: schedule.data.weeks, startWeek } }
      : schedule
  }

  /*
   * The ☆.
   *
   * ⚠ KEYED ON THE SLEEPER ID, WHICH IS **NOT** THE VOCABULARY THE WAIVER PAGE
   * MATCHES ON. Measured 2026-09-07 against production: `SportsPlayer.sleeperId`
   * ("5129"), `SportsPlayer.id` (a uuid) and `SportsPlayerRecord.id` ("NFL:1000",
   * what the waiver pool joins through) are three disjoint spaces — 0 of 200
   * sampled ids matched across them in either direction. Reconciling would need
   * a name join over the 178 NFL duplicate groups the repo forbids merging, so
   * the card writes its own key and the two surfaces do not reflect each other.
   * `waiver_watchlists` held 0 rows in production when this shipped, so there
   * was no established convention to break.
   *
   * A player we could not identify has no stable key to store, so he is simply
   * never watched rather than being stored under something ambiguous.
   */
  const watched =
    userId && sleeperId ? await isWatched(leagueId, userId, sleeperId).catch(() => false) : false

  /*
   * The trade block, from the rosters already loaded above — `currentListings` keeps a listing only
   * while the team that listed him still has him. One indexed read, and only on a Sleeper card for a
   * rostered player.
   */
  const support = tradeBlockSupport(league.platform)
  let tradeBlock: PlayerCardLeague['tradeBlock'] = {
    supported: support.supported,
    note: support.note,
    listed: false,
    byYou: false,
    teamName: null,
    since: null,
  }
  if (support.supported && sleeperId && league.platformLeagueId && holderKey) {
    let entry: Awaited<ReturnType<typeof readListingRow>> = null
    try {
      entry = await readListingRow(league.platformLeagueId, sleeperId)
    } catch {
      entry = null
    }
    const listing = entry?.isActive ? currentListings([entry], rosters, teams)[0] : undefined
    if (listing) {
      tradeBlock = { ...tradeBlock, listed: true, byYou: isYours, teamName: listing.teamName, since: listing.since }
    }
  }

  const contract = await contractRead
  return {
    leagueId: league.id,
    ...(contract ? { contract } : {}),
    leagueName: league.name ?? 'This league',
    platform: league.platform,
    slot,
    isYours,
    ...(heldAs ? { rosterPlayerId: heldAs } : {}),
    owner: team ? { teamName: team.teamName, ownerName: team.ownerName } : null,
    price,
    yourRoster,
    trades: leagueTrades?.available ? leagueTrades.data : [],
    playoffSchedule,
    watched,
    tradeBlock,
    ...(inDevy ? { devy: true as const } : {}),
  }
}

/* ── entry point ─────────────────────────────────────────────────────────── */

export type PlayerCardRequest = {
  sport: string
  /** `SportsPlayer.externalId`. Unique only WITHIN a sport, which is why sport is required. */
  externalId?: string | null
  sleeperId?: string | null
  /** Present → the league flavour of the card. */
  leagueId?: string | null
  userId?: string | null
}

/**
 * Assemble the card.
 *
 * Every section is loaded concurrently and every loader swallows its own
 * failure into an unavailable reason, so one cold table cannot blank the card —
 * the modal has to render something the moment it opens.
 */
/** How the card's first `SportsPlayer` read is keyed. */
export type PlayerCardAnchorLookup =
  | { sleeperId: string; rosterId?: string }
  | { externalId: string; source?: string; rosterId?: string }

/**
 * 🛑 A FANTRAX ROSTER ID IS NOT A SLEEPER ID (2026-11-06). My team in a Fantrax league sends the
 * roster's own id (`04yla`) in the `sleeperId` slot, because that is the only id the row holds. No
 * `SportsPlayer` row carries it, so every card in the league answered 404 and opened as "This
 * player's card could not be loaded" — measured on a Fantrax NHL league, five of five players.
 *
 * The bridge already exists: `PlayerIdentityMap.fantraxId`, written weekly and read by the roster
 * list for names and headshots (`resolveFantraxIdentities`). The card takes the same crosswalk to
 * the id the linked row speaks — Sleeper for NFL, Rolling Insights for the pro sports, CFBD for
 * college — and reads `SportsPlayer` by THAT. An id the registry cannot link stays a miss: it is
 * never retried as a Sleeper id, where a short Fantrax-shaped string could name a stranger.
 *
 * Only a league the viewer belongs to is consulted (the route passes `leagueId` after its
 * membership check), and only a Fantrax league is translated; every other caller reads exactly as
 * before.
 */
export async function anchorLookupFor(
  req: Pick<PlayerCardRequest, 'sport' | 'externalId' | 'sleeperId' | 'leagueId'>,
): Promise<PlayerCardAnchorLookup | null> {
  if (req.externalId) {
    /*
     * 🛑 A NATIVE LEAGUE OUTSIDE THE NFL HOLDS THE PROVIDER'S OWN IDS (2026-11-27). Its rosters are
     * seeded from `SportsPlayer` — Rolling Insights' bare ids, TheSportsDB's `tsdb_…` — and its lineup
     * opens the card with exactly that id as `externalId` (useNativePlayerCard). `rosterIdSpaceOf`
     * calls such a league foreign (its ids are not Sleeper ids), so without `rosterId` the loader never
     * read its rosters and every NBA/MLB/NHL card in a native league said UNREADABLE: no owner, no Drop,
     * no Add, no Trade — measured on the owner's native NBA league after #4330. The id matched against
     * the league's raw rosters is the league's own namespace, so no Sleeper-id collision can occur.
     */
    if (req.leagueId) {
      const league = await prisma.league
        .findUnique({ where: { id: req.leagueId }, select: { platform: true, sport: true } })
        .catch(() => null)
      if (league && isNativePlatform(league.platform) && isKnownNonNflSport(league.sport)) {
        return { externalId: req.externalId, rosterId: req.externalId }
      }
    }
    return { externalId: req.externalId }
  }
  const id = String(req.sleeperId ?? '').trim()
  if (!id) return null
  /* A connected Yahoo basketball, baseball or hockey roster writes our own id for him, and says so. */
  const declared = declaredRollingInsightsId(id)
  if (declared) return { source: 'rolling_insights', externalId: declared, rosterId: id }
  if (!req.leagueId) return { sleeperId: id }
  const league = await prisma.league
    .findUnique({ where: { id: req.leagueId }, select: { platform: true, sport: true } })
    .catch(() => null)
  if (String(league?.platform ?? '').trim().toLowerCase() !== 'fantrax') return { sleeperId: id }
  const identities = await resolveFantraxIdentities(normalizeIdentitySport(league?.sport ?? req.sport), [id]).catch(
    () => new Map<string, RosterPlayerIdentity>(),
  )
  const identity = identities.get(id)
  // `rosterId`: the id this Fantrax league's rosters hold for him — set ONLY on this translated path.
  if (identity?.sleeperId) return { sleeperId: identity.sleeperId, rosterId: id }
  if (identity?.rollingInsightsId) return { source: 'rolling_insights', externalId: identity.rollingInsightsId, rosterId: id }
  if (identity?.cfbdId) return { source: 'cfbd', externalId: identity.cfbdId, rosterId: id }
  return null
}

export async function getPlayerCard(req: PlayerCardRequest): Promise<PlayerCardData | null> {
  const sport = req.sport.trim()
  if (!sport) return null
  if (!req.externalId && !req.sleeperId) return null

  const select = {
    id: true,
    source: true,
    fetchedAt: true,
    externalId: true,
    sleeperId: true,
    sport: true,
    name: true,
    position: true,
    team: true,
    number: true,
    imageUrl: true,
    age: true,
    height: true,
    weight: true,
    yearsExp: true,
    college: true,
  } as const
  const lookup = await anchorLookupFor(req)
  if (!lookup) return null
  const byGivenId = await prisma.sportsPlayer
    .findFirst({
      where: {
        sport: { equals: sport, mode: 'insensitive' },
        ...('sleeperId' in lookup
          ? { sleeperId: { equals: lookup.sleeperId, mode: 'insensitive' } }
          : { externalId: lookup.externalId, ...(lookup.source ? { source: lookup.source } : {}) }),
      },
      orderBy: [{ fetchedAt: 'desc' }],
      select,
    })
    .catch(() => null)

  /*
   * 🛑 A LEAGUE'S FREE-AGENT LIST IDENTIFIES A PLAYER BY HIS `SportsPlayer` ROW ID, NOT A SLEEPER ID
   * (app/api/waiver-wire/leagues/[leagueId]/players/route.ts: "a pool row's `player_id` is a
   * SportsPlayer UUID"). The card was opened from that list with the row id in the Sleeper-id slot,
   * matched nobody, and answered 404: "This player's card could not be loaded" on every free agent
   * (production, 2026-11-22). A row id is not numeric, so it can never be mistaken for a Sleeper id;
   * when the id given finds no one it is tried as the row it names, in the same sport.
   */
  const givenId = 'sleeperId' in lookup ? lookup.sleeperId : lookup.externalId
  const anchor =
    byGivenId ??
    (/^\d+$/.test(givenId)
      ? null
      : await prisma.sportsPlayer
          .findFirst({ where: { id: givenId, sport: { equals: sport, mode: 'insensitive' } }, select })
          .catch(() => null))

  if (!anchor) return null

  /*
   * 🛑 THE SLEEPER ROW SPEAKS FOR A SLEEPER ID, NOT THE NEWEST ROW (2026-10-12). One athlete has a
   * row per ingest source, and the non-Sleeper rows took the id by a NAME match — so "newest row
   * wins" meant whichever feed ran last. On production that day Sleeper 5864 is CB Byron Murphy (MIN)
   * on the Sleeper row and DT Byron Murphy (SEA) on a fresher TheSportsDB row, and the card printed
   * the Seahawks tackle. `selectAuthoritativePlayerRow` takes the Sleeper row and fills only its gaps
   * from rows that agree with it. A row asked for by its OWN externalId that contradicts the Sleeper
   * row is a different man and is shown as asked, never swapped for a namesake.
   */
  const siblings = anchor.sleeperId
    ? await prisma.sportsPlayer
        .findMany({
          where: { sport: { equals: sport, mode: 'insensitive' }, sleeperId: { equals: anchor.sleeperId, mode: 'insensitive' } },
          select,
        })
        .catch(() => [] as Array<typeof anchor>)
    : []
  const picked = selectAuthoritativePlayerRow([
    anchor,
    ...siblings.filter((s) => !(s.source === anchor.source && s.externalId === anchor.externalId)),
  ])
  const player = !picked || ('externalId' in lookup && picked.ignored.includes(anchor)) ? anchor : picked.row

  const identity: PlayerCardIdentity = {
    externalId: player.externalId,
    source: player.source,
    sleeperId: player.sleeperId,
    sport: player.sport,
    name: player.name,
    position: player.position,
    team: player.team,
    number: player.number,
    // A current-team ESPN headshot on any of this player's rows beats an older photo (GAPS E-08, 2026-11-27):
    // TheSportsDB's cutout of a traded player still shows his old jersey.
    imageUrl: [player, anchor, ...siblings].map((r) => r.imageUrl).find((u) => isEspnProHeadshot(u, sport)) ?? player.imageUrl,
  }

  const projWeek = await latestProjectionWeek().catch(() => null)

  /*
   * ⚠ THE BOOK IS RESOLVED BEFORE ANYTHING IS PRICED, and that ordering is the
   * point rather than an optimisation. `market` supplies OVERALL RK and POS RK,
   * which are properties of a BOOK — a player is not "#31 overall" full stop, he
   * is #31 in dynasty superflex and a different number in redraft. Loading the
   * ranks in parallel with the league (as this first did) meant the league card
   * showed a league-correct price beside two ranks from the wrong book, which is
   * a subtler version of the bug being fixed.
   *
   * One extra small query when a league is in context; nothing when it is not.
   */
  /*
   * 🛑 NFL-ONLY READS BY SLEEPER ID (2026-11-16): the market chart and the ownership board count NFL
   * players, and Sleeper's NBA numbers overlap its NFL ones. Another sport's card reads neither.
   */
  const sportKey = String(player.sport ?? 'NFL').trim().toUpperCase() || 'NFL'
  const nflCard = sportKey === 'NFL'

  const leagueBookRow = req.leagueId
    ? await prisma.league
        .findUnique({
          where: { id: req.leagueId },
          // The format columns too: the dynasty marker (below) is gated on them — no extra query.
          select: { settings: true, leagueType: true, isDynasty: true, leagueVariant: true, sport: true, platform: true },
        })
        .catch(() => null)
    : null
  const book = leagueBookRow
    ? valueBookFor(leagueBookRow.settings, leagueBookRow.leagueType)
    : UNIVERSAL_BOOK

  /*
   * A league-value-board sport in a league of that sport: his value on the league's own board, read
   * beside everything else. The id tried first is the one the league's rosters speak (Sleeper's NBA id,
   * or a native league's Rolling Insights id); the board falls back to his name only when no id matches.
   */
  const leagueMatches = String(leagueBookRow?.sport ?? '').trim().toUpperCase() === sportKey
  /*
   * The id the league's rosters hold for him. A Yahoo basketball, baseball or hockey card opened from our own record
   * (search, the free-agent list) has to spell it the way that league does. Decided by the row we found, because the
   * same bare number in another feed is somebody else.
   */
  const leagueRosterId = lookup.rosterId ??
    (leagueMatches && leagueBookRow?.platform?.trim().toLowerCase() === 'yahoo' && anchor.source === 'rolling_insights'
      ? yahooRosterPlayerId(sportKey, { rollingInsightsId: anchor.externalId })
      : null)
  const leagueValueBoard = req.leagueId && leagueMatches && isBoardValueSport(sportKey)
    ? loadLeagueValueBoard(req.leagueId)
    : undefined
  const boardValuePromise: Promise<SectionState<PlayerCardBoardValue> | null> =
    leagueValueBoard
      ? leagueValueBoard
          .then((b) =>
            boardPlayerValue(b, {
              playerId: player.sleeperId ?? (player.source === 'rolling_insights' ? player.externalId : null),
              rosterPlayerId: leagueRosterId,
              name: player.name,
            }),
          )
          .catch(() => unavailable('This league’s value board could not be read just now.'))
      : Promise.resolve(null)
  const afLeagueMetricsPromise = req.leagueId && req.userId && leagueMatches
    ? loadLeaguePlayerMetrics({
      leagueId: req.leagueId, playerName: player.name, limit: 2,
      valueBoard: leagueValueBoard,
    }).catch(() => null)
    : Promise.resolve(null)

  // prettier-ignore
  const [market, ownershipBoard, projections, news, blurbs, injury, injuryFeedRow, trades, league, future, afEngine] = await Promise.all([
    nflCard
      ? loadMarket(player.sleeperId, player.position, book)
      : Promise.resolve(unavailable('Market prices are published for NFL players only.') as SectionState<PlayerCardMarket>),
    nflCard ? getRosteredMarket({ sport: 'NFL', dynastyOnly: null }).catch(() => null) : Promise.resolve(null),
    player.sleeperId && projWeek
      ? lookupProjections([player.sleeperId], projWeek, null, player.sport).catch(() => new Map())
      : Promise.resolve(new Map()),
    loadNews(player.name, player.sport, player.team),
    loadPlayerBlurbs(player.name, player.sport, player.team),
    loadInjury(player.name, player.sport, player.team, player.position),
    /*
     * ⚠ NOT INSIDE `loadInjury`. The stamp annotates the injury slot in BOTH
     * states, including the unavailable one — and `SectionState`'s unavailable
     * arm carries only a `reason` string, so a freshness value returned from
     * there would be dropped exactly when it matters most.
     */
    readInjurySyncFreshness(player.sport),
    // The viewer's own leagues only — the route does not require a session.
    memberLeaguePlatformIdsFor(req.userId ?? null)
      .catch(() => [] as string[])
      .then((viewerLeagueIds) => loadTrades(player.sleeperId, { viewerLeagueIds, viewerUserId: req.userId ?? null })),
    req.leagueId
      ? loadLeague(
          req.leagueId,
          player.sleeperId,
          player.position,
          req.userId ?? null,
          book,
          player.team,
          projWeek ? Number(projWeek.season) : new Date().getFullYear(),
          /* The roster's own id for him — only when it arrived through the Fantrax crosswalk, or a Yahoo league
             writes ours. A Fleaflicker card is opened with a real Sleeper id, and matching THAT against raw
             foreign rosters is the collision player-card-league-foreign-ids pins. */
          leagueRosterId,
          leagueMatches ? [anchor.id, player.id, givenId].filter(Boolean) : [],
          player.name,
        ).catch(() => null)
      : Promise.resolve(null),
    /*
     * Later weeks of the schedule strip (2026-09-29): Sleeper's early lines from
     * `future_week_projections`, anchored on the SAME current week the strip already uses, so the
     * current week's number can never come from this read. Unavailable (table not migrated, not
     * NFL) or failing reads leave the strip exactly as it was.
     */
    player.sleeperId && projWeek
      ? readFutureWeekProjections({
          season: projWeek.season,
          afterWeek: projWeek.week,
          throughWeek: projWeek.week + SCHEDULE_WEEKS - 1,
          playerIds: [player.sleeperId],
          sport: player.sport,
        }).catch(() => null)
      : Promise.resolve(null),
    /* AllFantasy's own engine, same week as the provider row above. College is left out: its
       `projections` entry already IS the AF engine's season figure (ncaafProjections.ts). */
    player.sleeperId && projWeek && String(player.sport ?? '').toUpperCase() !== 'NCAAF'
      ? lookupAfEngineProjections([player.sleeperId], projWeek, player.sport).catch(() => new Map())
      : Promise.resolve(new Map()),
  ])

  const boardValue = await boardValuePromise
  const afMetrics = await afLeagueMetricsPromise
  const afRow = afMetrics?.rows.length === 1 ? afMetrics.rows[0] : null

  const own = ownershipBoard && player.sleeperId ? ownershipBoard.byPlayerId.get(player.sleeperId) : undefined
  const ownership: SectionState<PlayerCardOwnership> = !nflCard
    ? unavailable('Ownership rates are counted across NFL leagues only.')
    : !ownershipBoard
    ? unavailable('Ownership could not be read.')
    : ownershipBoard.leaguesCounted < MIN_LEAGUES_FOR_OWNERSHIP
      ? unavailable(
          `Only ${ownershipBoard.leaguesCounted} leagues imported — too few for an ownership rate to mean anything yet.`
        )
      : own
        ? { available: true, data: { ...own, leaguesCounted: ownershipBoard.leaguesCounted } }
        : {
            available: true,
            data: {
              ownPct: 0,
              startPct: null,
              rosteredIn: 0,
              startedIn: 0,
              leaguesCounted: ownershipBoard.leaguesCounted,
            },
          }

  /*
   * One news list out of two feeds — see `loadPlayerBlurbs`. The designation's
   * own sentence is excluded because it is already rendered above the list.
   */
  const mergedItems = mergeNewsItems(
    news.available ? news.data : [],
    blurbs,
    injury.available ? injury.data.note : null
  )
  const mergedNews: SectionState<PlayerCardNews[]> =
    mergedItems.length > 0
      ? { available: true, data: mergedItems }
      : unavailable('No recent item mentions this player.')

  const projected = player.sleeperId ? (projections.get(player.sleeperId)?.projectedPoints ?? null) : null
  const afProjected = player.sleeperId ? (afEngine.get(player.sleeperId)?.projectedPoints ?? null) : null

  const futureForCard: ScheduleFutureWeeks | null =
    future && future.available && player.sleeperId
      ? { weeks: future.weeks, lines: future.lines.get(player.sleeperId) ?? new Map() }
      : null

  const cardSport = String(player.sport ?? 'NFL').trim().toUpperCase()
  // NBA / NHL / MLB list his next games by date; every other sport keeps the week strip (or its note).
  const { schedule, byeWeek }: { schedule: PlayerCardData['schedule']; byeWeek: number | null } =
    isDailyGamesCardSport(cardSport)
      ? { schedule: await loadDailySchedule(player.team, cardSport), byeWeek: null }
      : await loadSchedule(
          player.team,
          projWeek ? Number(projWeek.season) : new Date().getFullYear(),
          projWeek ? projWeek.week : 1,
          projWeek ? projWeek.week : null,
          projected,
          SCHEDULE_WEEKS,
          futureForCard,
          afProjected,
          // Without it every player was looked up among NFL clubs (see isWeeklyScheduleSport).
          cardSport,
        )

  const comps =
    market.available && player.sleeperId
      ? await loadComps(
          player.sleeperId,
          market.data.value,
          market.data.format,
          market.data.qbFormat,
          market.data.capturedAt
        )
      : unavailable('No price for this player, so there is nothing to compare against.')

  /*
   * The cross-league follow (2026-09-14). Omitted — not false — whenever there is nothing
   * the star could honestly show: signed out, no stable key, or follows unavailable (the
   * store returns null for a missing table, and any other failure is swallowed the same way
   * every section here swallows its own). The sheet then falls back to the league watchlist.
   */
  const followKey = followKeyFor(identity)
  const following =
    req.userId && followKey
      ? await isFollowingPlayer(req.userId, player.sport, followKey).catch(() => null)
      : null
  const follow = following === null ? null : { following }

  /*
   * Dynasty leagues only: the age chip, ROOKIE and (devy / C2C) PROSPECT for the card's header. NO NEW
   * READ — the rows are the anchor and its same-Sleeper-id siblings already read above, put through the
   * same builder (id AND normalised name must match, rows must agree) the roster screens use. He is a
   * prospect when a team here holds him in its devy section, or when he is a college player shown in a
   * pro devy league.
   */
  const dynastyMarker =
    leagueBookRow && isDynastyLeague(leagueBookRow)
      ? (() => {
          const key = markerKeyFor(player)
          const rows = [anchor, ...siblings].map((r) => ({ ...r, sleeperId: markerKeyFor(r) }))
          const prospect =
            league?.devy === true || (isDevyFormatLeague(leagueBookRow) && isCollegeProspect(player.sport, leagueBookRow.sport))
          return (
            buildDynastyRosterMarkers([{ sleeperId: key, name: player.name, position: player.position }], rows, leagueBookRow.sport ?? player.sport, {
              prospectIds: prospect ? new Set([key]) : null,
            })[key] ?? null
          )
        })()
      : null

  return {
    context: league ? 'league' : 'universal',
    player: identity,
    bio: {
      age: player.age,
      height: player.height,
      weight: player.weight,
      yearsExp: player.yearsExp,
      college: player.college,
    },
    market,
    ownership,
    schedule,
    byeWeek,
    trades,
    comps,
    news: mergedNews,
    injury,
    injuryFeed: injuryFeedRow
      ? {
          available: true as const,
          data: {
            checkedAt: injuryFeedRow.lastSuccessAt ? injuryFeedRow.lastSuccessAt.toISOString() : null,
            erroredAt: injuryFeedRow.lastErrorAt ? injuryFeedRow.lastErrorAt.toISOString() : null,
            skipped: injuryFeedRow.skipped,
          },
        }
      : /*
         * No row yet — the telemetry landed 2026-09-08 and the worker took it at
         * 18:25Z, so every sport reads null until that sport's first tick. Say
         * that, rather than "never checked", which would assert something about
         * the FEED from the absence of a RECORD.
         */
        unavailable('No record of when this sport was last checked.'),
    insight: deriveInsight({ name: player.name, market, ownership, byeWeek, comps }),
    league: league && boardValue ? { ...league, boardValue } : league,
    ...(afRow && afMetrics ? {
      afLeagueProjection: {
        rank: afRow.rank, positionRank: afRow.positionRank, perGame: afRow.perGame,
        weekly: afRow.weekly, fullSeason: afRow.fullSeason, fullSeasonBasis: afRow.fullSeasonBasis, restOfSeason: afRow.restOfSeason,
        week: afMetrics.week, unit: afMetrics.unit,
        tradeValue: afRow.tradeValue, tradeValueUnit: afRow.tradeValueUnit, dynastyTradeValue: afRow.dynastyTradeValue,
        // Why `weekly` moved (its `unadjusted.weekly` lets the response gate revert it for a viewer without the plan).
        ...(afRow.afFactors ? { afFactors: afRow.afFactors } : {}),
      },
    } : {}),
    ...(follow ? { follow } : {}),
    ...(dynastyMarker ? { dynastyMarker } : {}),
  }
}
