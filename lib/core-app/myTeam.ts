import 'server-only'
import { isRosterManagedBy, managedRosterWhere } from '@/lib/league/rosterManager'
import { rememberedActiveTeamIds } from '@/lib/league/viewerTeams'
import {teamLoadTiming} from '@/lib/observability/teamLoadTiming'
import { automaticLineup, autoSubsSetting } from './teamWorkspace'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { weekFromLeagueSettingsForLineup } from '@/lib/roster/buildPersistedRosterDataFromRosterState'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import type { LineupVerification } from './lineupVerification'
import { connectedRosterPlayers } from './connectedRoster'
import { currentSleeperRoster } from './currentSleeperRoster'

import { prisma } from '@/lib/prisma'
import { leagueDisplayName, type SectionState, type UnavailableSection } from './leagueHome'
import { isRuledOut } from './injuryStatus'
import { readRegistryInjuryStatus } from './registryInjuryStatus'
import { canStartIn } from './seatEligibility'
import { isFootball, startingSeats } from './slotEligibility'
import { declaredRollingInsightsId } from '@/lib/player-identity/declaredRollingInsightsId'
import { importedSeats, readImportedRosterMetadata } from '@/lib/league-import/importedPlayerMetadata'
import { isTeamlessNflPlayer } from './teamlessPlayer'
import { loadPlayoffStakes } from '@/lib/chimmy-alerts/loadPlayoffStakes'
import { namesBySleeperId, readInjuryStatusById } from './injuryStatusById'
import { isBestBallSettings } from './lineupMode'
import { afEngineForLeague, latestProjectionWeek, lookupAfEngineProjections, lookupProjections, sumLeagueScoredStarters, summariseLineup } from './playerProjections'
import { normalizeTeamAbbrev } from '@/lib/team-abbrev'
import { computeLeagueProjectedPoints, extractScoringSettings, hasScoringRules } from '@/lib/projections/leagueScoring'
import { resolveVenueForTeam } from '@/lib/weather/venueResolver'
import { resolveSportsWeek, type SportsWeek } from './sportsWeek'
import { leagueScoringNotes } from './leagueScoringNotes'
import { hasIdpScoring, isIdpPosition } from './scoringNotes'
import type { TaxiTenure } from './taxiTenure'
import { loadTaxiTenureView } from '@/lib/taxi/taxiMaxYears'
import { loadKnownYearsExp } from '@/lib/roster-lineup-engine/playerYearsExp'
import { getNextMatchup, type MatchupLineupPricer, type NextMatchup } from './nextMatchup'
import { getRosterGrade, type RosterGrade } from './rosterGrade'
import { getByeWeeks } from './byeWeeks'
import { getGameWeather, type GameWeather } from './gameWeather'
import { getRosteredMarket, MIN_LEAGUES_FOR_MARKET } from './rosteredMarket'
import { resolveCurrentWeekForLeague } from './currentWeek'
import { storedFantraxPeriod } from '@/lib/league-import/fantrax/fantraxSeasonCalendar'
import { scheduleBenchCheckLedger, type BenchLedgerCall } from './benchCheckLedger'
import { loadBenchCalibration } from '@/lib/decision-os/lineup/benchCalibrationStore'
import { benchCallRecord, benchEdgeScaleFor, type BenchCallRecord } from '@/lib/decision-os/lineup/benchCalibration'
import { myRosterCandidates } from './myRoster'
import { parseDescriptiveId } from './descriptiveId'
import { sleeperLookupId, withTeamDefenseIds } from './rosterIdCrosswalk'
import { lineupCrosswalkToSleeperIds } from './lineupCrosswalk'
import { composePlayerIdentities } from './playerIdentityCompose'
import { buildNextGameMap, withNewestKickoffs } from './nextGameMap'
import { collegeFixturesByPlayerTeam } from './collegeNextGame'
import { loadCollegeTeamIndex } from '@/lib/sport-teams/collegeTeamIndexStore'
import { displayPosition, inferSlotLabel } from './positionLabels'
import { lookupProviderIdentityNames } from './providerIdentityNames'
import { resolveSourceLink, resolveSourceScreenLink, type SourceLink } from '@/lib/league-links/sourceLinkResolver'
import { fantraxSourceLeagueIds, linkableSourceLeagueId } from '@/lib/league-links/resolveSourceLinkForLeague'
import { identityGapNote } from './identityGap'
import { loadLeaguePlayerMetrics } from '@/lib/af-projections/leaguePlayerMetrics'
import { lookupNcaafProjections } from './ncaafProjections'
import { applyDailySportToLineup, type DailyLineupPeriod } from './myTeamDailySport'
import { kickoffClock, LOCK_ZONE } from './lineupLock'
import { readLineupGameDay, summariseStarterGameDay, type PlayerGameDay, type StarterGameDaySummary } from './myTeamGameDay'
import { CLAIMED_TEAM_SELECT, leagueContextFor, type ClaimedTeamRow, type LeagueContext } from './leagueContext'
import { isCollegeProLeague, normalizeCollegeSport } from '@/lib/league/collegePro/format'
import { resolveCollegeProPair } from '@/lib/league/collegePro/leaguePair'
import { readFootballDraftDeclarations } from '@/lib/league/collegePro/footballDraftDeclarations'
import { resolveNativeRosterPlayers } from '@/lib/player-identity/resolveNativeRosterPlayers'
import type { FranchiseSide, PairedHalf } from './leaguePairing'
import { isGuillotineLeague, isTeamEliminated } from './teamElimination'
import { loadDynastyOutlook, type DynastyOutlook } from './dynastyOutlook'
import { prospectIdsOf, type DynastyRosterMarker } from './dynastyRosterMarkers'
import { readDynastyMarkers } from './dynastyMarkerRead'
import { isDynastyLeague as isDynastyFormatLeague } from '@/lib/league/isDynastyLeague'
import { getTeamActivity, type TeamActivity } from './teamActivity'
import { hasStarted } from './lineupDecision'
import { optimizeLineup, type LineupOptimization } from '@/lib/decision-os/lineup/bestLineup'
import { createRenderTimer, type RenderTimer } from './renderTiming'
import {
  BENCH_SWAP_POINTS,
  orderStartingSlots,
  startingSlotTemplate,
  storedStarterSlotLabels,
} from './rosterSlots'
import { resolveCoreDepth } from '@/lib/core-app/corePaywall'

/**
 * My team · roster — "read-only view of your real lineup, with the fix and where
 * to make it".
 *
 * Identifying WHICH roster is yours goes LeagueTeam.claimedByUserId → its
 * platformUserId/externalId → Roster.platformUserId. Roster.platformUserId is
 * the always-set column; LeagueTeam.platformUserId is nullable and gating on it
 * has previously locked real members out of their own league, so it is used as a
 * hint here and never as the sole key.
 *
 * The lineup itself is real: Roster.playerData carries `starters` in slot order
 * plus `players`, `reserve` and `taxi`. Each id resolves through
 * SportsPlayer.sleeperId to a name, position, team and headshot.
 *
 * Game context and the lineup lock are derived from the INGESTED SCHEDULE — the
 * kickoff of each starter's real-world game — rather than from a projection feed
 * we do not have. That makes the countdown in the handoff's lock banner a real
 * number instead of a decorative one.
 */

export type LineupPlayer = {
  nflDraftDeclarationYear?: number
  /** The learned factors that moved `afProjectedPoints` (weekly), with the numbers before them for a viewer without
   * AF Intelligence (`afIntelligenceWithhold.ts` restores them). Absent when none applied. */
  afFactors?: { multiplier: number; reasons: string[]; unadjusted?: Record<string, number | null> }
  sleeperId: string
  name: string
  position: string | null
  /** The seats his own platform says he may fill ("PG", "SG", "UTIL"). Basketball, hockey and baseball imports only. */
  eligibleSlots?: string[]
  team: string | null
  /**
   * The league's sport, carried per player so the crest resolves off the right
   * CDN. Hardcoding NFL would silently show a wrong or missing logo the day a
   * roster is anything else.
   */
  sport: string | null
  logoUrl?: string | null
  imageUrl: string | null
  /** "DEN vs LV · Sun 4:05p" — from the ingested schedule, null when unknown. */
  gameContext: string | null
  kickoff: Date | null
  /**
   * Exhibition or the real thing.
   *
   * ⚠ A PRESEASON PROJECTION IS NOT A FANTASY PROJECTION. Starters play a
   * series and sit. Showing an August game beside a number, with nothing
   * saying which kind of game it is, invites someone to read a meaningless
   * total as their week.
   */
  preseason: boolean
  /** Stadium, when the schedule carries one — the basis for the dome symbol. */
  venue: string | null
  injuryStatus: string | null
  /**
   * He is ruled out, so the projection is 0.0 rather than absent.
   *
   * ⚠ THIS IS THE ONE CASE WHERE ZERO IS HONEST. Everywhere else a zero would
   * be a claim we cannot support, which is why `projectedPoints` stays null.
   * A player the league has declared OUT will score nothing, and saying 0.0
   * next to the reason is more useful than an em dash that makes the reader
   * go and look it up.
   */
  ruledOut: boolean
  /**
   * The same projection re-scored under THIS LEAGUE'S rules.
   *
   * ⚠ THIS IS THE NUMBER THAT ACTUALLY APPLIES TO YOU. `projectedPoints` is the
   * vendor's line collapsed under a generic PPR preset — a league nobody is in.
   * This one is the vendor's per-stat components multiplied by the league's own
   * `scoring_settings`. In a TE-premium, six-point-passing-TD or IDP league the
   * two are not close, and the generic one is the one that is wrong.
   *
   * Null when the league's scoring cannot be read, or when not one of its
   * scoring keys matched the projected stat line — which is NOT a zero-point
   * projection and must never render as 0.0.
   */
  afProjectedPoints: number | null
  /**
   * AllFantasy's OWN engine projection (`lib/af-projections`), carried into this league's rules.
   *
   * ⚠ NOT `afProjectedPoints`. That older field is the PROVIDER line re-scored — its name predates
   * the engine's weekly output reaching /core. This one is the AF engine, shown beside the provider
   * number as the second opinion. Display only: start/sit still reads `afProjectedPoints`.
   * Optional so every other constructor of a LineupPlayer keeps compiling unchanged.
   */
  afEngineProjectedPoints?: number | null
  /**
   * Who made `afProjectedPoints`: the `fantasy_projections.source` of the feed row (`sleeper`, or a
   * provider-chain name), or `allfantasy` when AllFantasy's own model priced him (the NBA/NHL/MLB
   * daily-form outlook, college snapshots). The screen names its column from the sources present
   * instead of assuming Sleeper — Sleeper projects no NHL, yet NHL rows carried that label.
   */
  projectionSource?: string | null
  /**
   * He plays indoors this week, so weather is not a factor.
   *
   * Resolved from the HOME TEAM, not from `SportsGame.venue` — the rows that
   * carry a season type do not carry a venue, so reading the venue column would
   * return nothing for most games.
   *
   * ⚠ Retractable roofs are recorded as domes. Six stadiums can play open, and
   * nothing in this repo tracks whether the roof was shut, so a "dome" here
   * means "roofed", not "definitely closed".
   */
  indoors: boolean | null
  /**
   * How the whole app is treating this player, not how one roster is.
   *
   * SHARE USED TO BE THIS PLAYER'S FRACTION OF ONE TEAM'S PROJECTED TOTAL,
   * which answered a much smaller question than anybody was asking. What a
   * manager wants is what the field is doing: universally started, or a bench
   * stash everywhere? Computed from AllFantasy's own rosters, so it sharpens
   * every time somebody imports a league.
   *
   * Null when the sample is too small to mean anything — see
   * MIN_LEAGUES_FOR_MARKET.
   */
  market: { ownPct: number; startPct: number | null } | null
  /**
   * The cached forecast for this player's game, when one exists.
   *
   * Null for a game further out than the weather cron reaches, which is the
   * common case before the week starts. The venue mark still renders from the
   * stadium alone — "outdoors, forecast not in yet" is a different statement
   * from "outdoors, and here is the forecast".
   */
  weather: GameWeather | null
  /**
   * Where his game stands this week and what he has scored — see `myTeamGameDay.ts`.
   * Optional so every other constructor of a LineupPlayer keeps compiling unchanged; absent
   * reads as "no state known", which renders exactly as the screen did before.
   */
  gameDay?: PlayerGameDay
  /**
   * His team is not playing this week.
   *
   * ⚠ THE MOST PREVENTABLE LOSS IN FANTASY. Starting a player on bye is a
   * guaranteed zero and nothing on this screen warned about it. Only ever set
   * when the week's schedule is complete enough to tell a bye from a gap in
   * our own data — see byeWeeks.ts.
   */
  onBye: boolean
  /**
   * NFL: Sleeper — the authority `composePlayerIdentities` already trusts for the club — lists him on
   * NO team (a free agent, or retired). He has no game, so he scores a guaranteed 0, exactly like a
   * bye; set by `zeroTeamlessPlayers`.
   *
   * 🛑 2026-12-19: Aaron Rodgers (Sleeper `team: null`; Rolling Insights and TheSportsDB still said
   * "Pittsburgh Steelers") was recommended as "Start Aaron Rodgers at QB 17.7" over an OUT starter.
   * AF's weekly engine prices a player from his stat line and never asks whether he still has a club,
   * and the bye pass keys on the club, so a player with none slipped past both. The alerts already
   * refused him (`confirmedNflTeamless`); the screen they open did not.
   *
   * Optional: absent reads as "has a club, or we cannot say", which is how every other constructor
   * of a LineupPlayer already behaves.
   */
  noTeam?: boolean
  /**
   * NBA / NHL / MLB: the period's slate was read for his team and holds NO game — `day` in a
   * daily-lineup league (an off day), `week` in a weekly one (an idle week). Absent when the slate is
   * unknown or the sport is football, which is not the same as "he plays" (myTeamDailySport.ts).
   */
  periodGames?: number | null
  noGamePeriod?: 'day' | 'week'
  latestCollegeBoxScore?: { date: string; stats: Array<{ key: string; value: number }> }
  /**
   * Weekly projection for this player, or null when the feed does not carry him.
   *
   * ⚠ NULL IS NOT ZERO. A slot showing "—" is a player we cannot price; a slot
   * showing 0.0 would claim we expect him to score nothing. Those are different
   * statements and only one of them is true.
   */
  projectedPoints: number | null
}

/**
 * A benched player who is eligible for this slot and projects higher.
 *
 * ⚠ THE CHECK ALWAYS RUNS; ONLY THE VERDICT VARIES. `swap` means the gap clears
 * BENCH_SWAP_POINTS and the number can carry the recommendation. `close` means a
 * bench player is nominally ahead but inside the model's own error, so the
 * honest reading is that the starter is fine — saying "start him instead" on a
 * 0.4-point edge is a coin flip wearing a decision's clothes.
 *
 * Null when nothing eligible outprojects the starter, or when either side is
 * unpriced. An unpriced player is not a zero and must never lose a comparison
 * he was never entered into.
 */
export type BenchCheck = {
  verdict: 'swap' | 'close'
  benchId?: string
  benchName: string
  benchProjected: number
  starterName: string
  starterProjected: number
  /**
   * How swaps with an edge this size have held up, graded against what was scored (2026-11-21,
   * `decision-os/lineup/benchCalibration.ts`). A swap only, Sleeper and native NFL / NBA / NHL / MLB leagues only, and only once its edge
   * band has enough decided calls. It never changes the verdict — only what is said about how sure it is.
   */
  record?: BenchCallRecord | null
}

export type LineupSlot = {
  slotLabel: string
  /** The stronger same-slot bench option, or null. See BenchCheck. */
  benchCheck: BenchCheck | null
  player: LineupPlayer | null
  /**
   * The slot genuinely holds nobody — the platform recorded an unfilled starter.
   * This drives the handoff's --bad-soft empty state and the lock-time urgency.
   */
  empty: boolean
  /**
   * A player IS in this slot, but we could not resolve his id to a player row.
   *
   * ⚠ Kept strictly separate from `empty`. An unresolved id means our identity
   * bridge failed; an empty slot means the user has a hole in their lineup.
   * Rendering the first as the second tells someone their FLEX is empty when a
   * player is sitting in it — and sends them to the platform to fix nothing.
   */
  unresolvedId: string | null
}

export type MyTeamData = {
  bestBall?: boolean
  preDraft?: boolean
  eliminated?: boolean
  completed?: boolean
  /**
   * This team is on a playoff bye THIS week: its next title-path game is a later round, so the lineup does not
   * score (`lib/chimmy-alerts/playoffStake.ts`). The screen then names the bye instead of asking for changes.
   */
  playoffBye?: boolean
  rosterRules?: { irStatuses: string[]; taxiSlots: number | null }
  /** The league's taxi spots (native leagues; 0 otherwise). Shown even while nobody is on the taxi squad. */
  taxiSlots?: number
  workspaceScope?: { rosterKey: string; season: number } | null
  nativeLineup?: { rosterId: string; week: number | null; starterIds: string[]; benchIds: Record<string,string> } | null
  autoSubs?: { enabled: boolean | null }
  /**
   * The period the daily-sport outlook priced this lineup for (NBA / NHL / MLB only): one day in a
   * daily-lineup league, else the sport's week. Null or absent for football and when the outlook did
   * not run — the screen then names no period rather than guessing one from the clock.
   */
  lineupPeriod?: DailyLineupPeriod | null
  league: {
    id: string
    name: string
    platform: string
    sport?: string
    format: string | null
    bestBall?: boolean
    lineupMode?: 'manual' | 'automatic'
    /**
     * Where to go to actually CHANGE the lineup.
     *
     * ⚠ AllFantasy NEVER WRITES A LINEUP for an imported league — the bench
     * check tells you what to do and this is where you do it. Resolved
     * server-side through the one hardened resolver (exact-host HTTPS
     * allowlist); null for a native league, where there is no source to open.
     */
    sourceLink: SourceLink | null
  }
  team: SectionState<{
    teamName: string
    /** The manager's display name. Imported since day one, never rendered. */
    ownerName: string
    /** Their own avatar, not the league crest. Already a full URL when present. */
    managerAvatarUrl: string | null
    /**
     * "8-4", "8-4-1", or the sentence that says why there is no record yet.
     *
     * ⚠ RENDER IT AGAINST `recordKnown`, NOT AGAINST ITS LENGTH. The absent
     * case is prose, and the tile that shows it styles its value as a 24px
     * tabular figure — so "no results read yet" rendered as the largest thing
     * on the screen, wrapping across three lines of a numeric slab. Same shape
     * as `rosterGrade`'s unavailable state: an em dash in the value, the reason
     * underneath it.
     */
    record: string
    /** False before the league has scored a single game. */
    recordKnown: boolean
    rank: number | null
    pointsFor: number
    pointsAgainst: number
    teamCount: number
  }>
  lineupVerification?: LineupVerification | null
  /**
   * The starters' game day so far: how many have played, and the points they put up. Null
   * before anyone has kicked off, and on the early-return paths.
   */
  starterGameDay?: StarterGameDaySummary | null
  /** Roster ids in each non-starting section that resolve to no player we hold. Absent on early returns. */
  unidentified?: { bench: number; ir: number; taxi: number }
  /** Draft capital and lineup age — dynasty leagues only (`dynastyOutlook.ts`). Absent otherwise. */
  dynasty?: DynastyOutlook | null
  /**
   * Per-row age and rookie markers, keyed by `LineupPlayer.sleeperId` — dynasty leagues only
   * (lib/core-app/dynastyRosterMarkers.ts). Absent otherwise; a player with nothing agreed on file
   * has no entry and his row shows no marker.
   */
  dynastyMarkers?: Record<string, DynastyRosterMarker> | null
  /** Your own recent trades, claims and adds/drops in this league. Null when the feed could not be read. */
  teamActivity?: TeamActivity | null
  starters: SectionState<LineupSlot[]>
  /**
   * Why the roster carries unnamed rows, said ONCE.
   *
   * ⚠ IT ALSO EXPLAINS A SILENCE. The bench check skips any player it cannot
   * price, so on an ESPN league — where 0 of 145 starter ids resolve across
   * production — it runs and finds nothing, and the screen shows no bench
   * advice at all. Without this note that silence reads as "your lineup is
   * fine". Null when every id resolved.
   */
  identityNote: string | null
  /**
   * The whole-lineup best answer this week (lib/core-app/lineupOptimizer.ts). Null when it cannot be
   * answered honestly — best ball, every seat locked, or an open starter we cannot price. Optional so
   * every other constructor of MyTeamData keeps compiling unchanged.
   */
  /** Time this roster snapshot was evaluated, distinct from projection feed freshness. */
  lineupReadAt?: number
  lineupOptimizer?: LineupOptimization | null
  bench: SectionState<LineupPlayer[]>
  /**
   * Injured reserve and taxi squad, kept apart.
   *
   * ⚠ THEY WERE ONE LIST AND EVERY ROW IN IT WAS LABELLED "IR". A taxi-squad
   * rookie is not injured, and a screen that says he is tells a manager to go
   * and fix something that is not broken. They are different rules, different
   * eligibility and different deadlines, so they are different sections.
   */
  ir: SectionState<LineupPlayer[]>
  taxi: SectionState<Array<LineupPlayer & { tenure: TaxiTenure | null; eligibilityYearsLeft?: number | null }>>
  /** Next starter kickoff, or the first kickoff when all known games have started. */
  lock: SectionState<{
    at: Date
    next?: boolean
    asOf?: number
    anyEmptySlot: boolean
    /** The week this lock belongs to, so the banner can name it. */
    week: number | null
    season: number | null
    /**
     * A lock further out than a week is not a deadline, it is a coverage gap.
     *
     * ⚠ THIS IS THE 2,321-HOUR COUNTDOWN, MADE VISIBLE. Rather than silently
     * counting down to a game months away, the banner can say the schedule for
     * the coming week has not been ingested yet — which is the actual problem.
     */
    daysAway: number
  }>
  /**
   * The lineup's projected total.
   *
   * ⚠ CARRIES `unprojected` SO A FRAGMENT CANNOT POSE AS A TOTAL. Two of six
   * sampled production lineups are only partly priced, so this is the common case.
   * A total built from 5 of 8 starters always reads LOW — the direction that makes
   * a manager bench someone they should start.
   */
  projections: SectionState<{
    total: number
    projected: number
    unprojected: number
    season: string
    week: number
    /**
     * The same lineup totalled under THIS LEAGUE'S scoring.
     *
     * Null when the league's scoring settings are unreadable, so the screen can
     * show one number honestly rather than two numbers that are secretly the
     * same one.
     */
    afTotal: number | null
    /** How many starters the league-scored total was built from. */
    afProjected: number
    /**
     * The same starters totalled from AllFantasy's OWN engine (`afEngineProjectedPoints`), beside
     * the provider total above. Null when the engine priced none of them. Optional so a producer
     * that predates the engine column still type-checks.
     */
    afEngineTotal?: number | null
    /** How many starters the AF-engine total was built from. */
    afEngineProjected?: number
    /**
     * Whether the standard total is worth showing at all.
     *
     * ⚠ IN AN IDP LEAGUE IT IS NOT. The generic line does not score defenders,
     * so their contribution is null and the standard total is summed over only
     * the offensive half of the lineup. On a real 16-slot IDP roster that
     * printed 53.0 beside a league total of 166.7 — two numbers that look
     * comparable, measured over different players. The tile shows an em dash
     * and says why instead.
     */
    standardComparable: boolean
    /**
     * The league scores IDP, so `afTotal` is Sleeper's projection for the offence PLUS
     * AllFantasy's IDP model for the defenders — Sleeper publishes no defensive line. The label
     * names both rather than calling the whole total Sleeper's (see `projectionProvider.ts`).
     * Optional so a producer that predates it still type-checks; absent reads as false.
     */
    defendersModelled?: boolean
  }>
  /**
   * Why the two totals differ, in the league's own terms — the answer to the
   * button that offers to explain it.
   */
  projectionBasis: {
    /** e.g. "TE gets 1.5 per reception here, not 1." Empty when nothing stands out. */
    notes: string[]
    scoringKnown: boolean
  }
  /**
   * The upcoming matchup, projected.
   *
   * ⚠ THIS IS WHAT "POINTS FOR / AGAINST" SHOULD SAY BEFORE WEEK 1. Those tiles
   * showed the season's running totals, which are 0-0 for everyone until a game
   * is scored — two em dashes in the most prominent position on the screen, at
   * exactly the moment people look at their roster most.
   */
  nextMatchup: SectionState<NextMatchup>
  rosterGrade: SectionState<RosterGrade>
  /**
   * Byes coming up, so a stack is visible before the waiver wire is picked
   * over rather than on the morning it bites.
   */
  upcomingByes: Array<{ week: number; names: string[] }>
  liveScore: UnavailableSection
}

/** Slot labels in the order fantasy lineups conventionally read. */

/**
 * A Sleeper player id (numeric) or a Sleeper team-defense id ("KC") — the only ids
 * the rostered-market board can hold. Anything else (`name:…`, an untranslated
 * provider id) is absent from it by construction, not because nobody owns him.
 */
function inSleeperIdSpace(id: string): boolean {
  return /^\d+$/.test(id) || /^[A-Z]{2,4}$/.test(id)
}

/**
 * "Sun 4:05p ET".
 *
 * ⚠ THE DAY IS NOT DECORATION. Without it every row on the screen read as a
 * time of day with no date attached, so a game three months away looked
 * exactly like a game this weekend — which is precisely how a November
 * kickoff sat on the roster for weeks without anyone being able to see it.
 *
 * ⚠ AND THE DAY HAS TO BE THE SCHEDULE'S DAY. This printed UTC, so every
 * night game moved to the next day: Sunday night read "Mon 12:20a UTC" and
 * Monday night "Tue 12:15a UTC", on the same screen where the lock banner and
 * Chimmy's card said ET. Eastern, through the same `kickoffClock` the lock
 * labels use, because NFL schedule days are published in Eastern time and a
 * server-rendered string must not depend on the reader's machine.
 */
export function formatKickoff(d: Date | null): string | null {
  if (!d || Number.isNaN(d.getTime())) return null
  const clock = kickoffClock(d.toISOString())
  if (!clock) return null
  /*
   * ⚠ AND THE DAY ALONE IS NOT A DATE. "Thu 8:15p ET" on a Friday is either last night's game
   * or next week's, and the row gave no way to tell — which is how three starters who had
   * already played (2026-10-01) read as still to come. The month/day goes beside the weekday,
   * in the same Eastern zone: "Thu 10/1 8:15p ET".
   */
  const monthDay = new Intl.DateTimeFormat('en-US', { timeZone: LOCK_ZONE, month: 'numeric', day: 'numeric' }).format(d)
  const space = clock.indexOf(' ')
  return space > 0 ? `${clock.slice(0, space)} ${monthDay}${clock.slice(space)}` : clock
}


async function resolvePlayers(
  ids: string[],
  sport: string,
  projectionWeek: { season: string; week: number } | null,
  /** The real-world week to pull games for. Null means we could not resolve one. */
  week: SportsWeek | null,
  /**
   * This league's `scoring_settings`, for re-scoring the vendor's component
   * line. Null when the league never recorded any — in which case there is no
   * league-specific number to compute and the screen shows only the generic one.
   */
  scoringSettings: Record<string, unknown> | null,
  /**
   * `League.platform`, for the last-resort name lookup.
   *
   * ⚠ IT IS THE PROVIDER KEY, not decoration. Ids that fail the `sleeperId`
   * join are looked up against THAT provider's own athlete records, and asking
   * the wrong provider for an id is how a numeric collision puts a stranger in
   * someone's lineup — see `providerIdentityNames.ts`.
   */
  platform: string,
  fantraxSnapshotId?: string | null,
  /**
   * The render's timer, so these reads name themselves in a slow render's log. Absent for the
   * opponent pricing call; a private timer then holds the rejection handlers and never logs.
   */
  renderTimer?: RenderTimer,
  /** Who the import said each player is, by roster id. The last word on a name, never on a price. */
  importedLabels: ReturnType<typeof readImportedRosterMetadata> = {},
): Promise<Map<string, LineupPlayer>> {
  /*
   * ⚠ IN AN IDP LEAGUE THE GENERIC NUMBER IS NOT A PROJECTION OF ANYTHING for a
   * defender. Standard PPR contains no defensive scoring, so the vendor's line
   * returns whatever incidental offensive stat a defender is projected for.
   * Measured on a real roster: 0.3 for a linebacker the league projects at 18,
   * 0.6 for an edge rusher projected at 9. Those are not low estimates, they
   * are the absence of an estimate wearing a number.
   */
  const leagueScoresIdp = hasIdpScoring(scoringSettings)
  const out = new Map<string, LineupPlayer>()
  if (ids.length === 0) return out

  /*
   * ⚠ READS THAT NEED ONLY THE ROSTER'S IDS START HERE, TOGETHER (2026-11-14). The Fantrax
   * player read and the college projection read waited for the whole Sleeper-id path below;
   * the AF engine read waited for the vendor projections; the injury read waited for the week's
   * fixtures. None of them reads another's result. Each is still APPLIED where it always was —
   * the Fantrax merge before the college prices, the college prices before the fixtures — so
   * what lands in `out` is unchanged; only the waiting overlaps.
   *
   * ⚠ Every read started early goes through `timer.time`, which attaches a rejection handler: a
   * promise that rejects while nothing awaits it yet is an unhandled rejection.
   */
  const timer = renderTimer ?? createRenderTimer('my-team-players')
  const isFantrax = platform.toLowerCase() === 'fantrax'
  const nativeCollege = isNativePlatform(platform) && String(sport).toUpperCase() === 'NCAAF'
  /*
   * A connected Yahoo basketball, baseball or hockey roster names our own player records
   * (`rolling_insights:<id>`), so it is read from the registry exactly as a Fantrax roster is.
   */
  const registryRoster = isFantrax || ids.some((id) => declaredRollingInsightsId(id))
  const registryPlayersRead = registryRoster
    ? timer.time('fantraxPlayers', connectedRosterPlayers(platform.toLowerCase(), sport, ids).catch(() => []))
    : Promise.resolve([])
  const collegeProjectionsRead = (isFantrax || nativeCollege) && String(sport).toUpperCase() === 'NCAAF' && scoringSettings
    ? timer.time('collegeProjections', lookupNcaafProjections(ids, null, isFantrax ? 'fantrax' : 'pool').catch(() => new Map()))
    : Promise.resolve(new Map())

  /*
   * ── Foreign roster ids, translated before every lookup ──────────────────
   *
   * ⚠ THE JOINS BELOW ARE ALL KEYED ON SLEEPER IDS — `SportsPlayer.sleeperId`
   * and the projection feed both — so an ESPN roster resolved nothing through
   * them. `providerIdentityNames` further down rescued the NAME, but only the
   * name: the provider's athlete record carries no position and no team, so
   * those lineups came out named and wholly unpriceable.
   *
   * `PlayerIdentityMap.espnId` is now filled, and it sits on rows that already
   * hold a `sleeperId`, so the id composes across with no matching anywhere.
   * Translating here means an ESPN starter resolves through the ORDINARY path
   * instead — position, club, headshot, game context, bye, weather and a
   * projection priced under the league's own rules.
   *
   * Measured 2026-08-30: 127 of 176 distinct ESPN roster ids translate, and all
   * 127 exist in `SportsPlayer`. Whatever does not still falls through to the
   * name-only bridge, then to the descriptive-id parse, then to an honest
   * "could not identify" — none of which this removes.
   */
  /*
   * 🛑 FANTRAX NFL GOES THROUGH THE SAME BRIDGE AS THE MATCHUP BOARD. Production 2026-11-21: every
   * starter of a Fantrax NFL team read "no game found for this week" and the lock read "no week 11
   * game found for any of your starters yet", while /core/matchup showed the same players' kickoffs.
   * The shared crosswalk has no Fantrax entry, so nothing here reached the Sleeper-keyed joins below
   * (fixture, injury, weather). `lineupCrosswalkToSleeperIds` reads the registry's `fantraxId` for
   * NFL and is the shared crosswalk for everything else.
   */
  const playerCrosswalk = await lineupCrosswalkToSleeperIds(platform, sport, ids).catch(
    () => new Map<string, string>(),
  )
  /*
   * ⚠ AND A TEAM DEFENCE IS NOT AN ATHLETE, SO THE PLAYER CROSSWALK NEVER HOLDS ONE. An ESPN
   * D/ST id (`-16002`, the Bills) reached only the name-only bridge below: "BUF D/ST" with no
   * position, so it rendered under a neutral "SLOT 9" with "no game found", while the score sync
   * and live runtime already translated the same id through `withTeamDefenseIds`. Ids only — the
   * ESPN id encodes the club, and a row with no position is accepted only on that id's say-so.
   */
  const sleeperIdByRosterId = String(sport).toUpperCase() === 'NFL'
    ? withTeamDefenseIds(platform, playerCrosswalk, ids.map((playerId) => ({ playerId })))
    : playerCrosswalk
  const lookupIds = [
    ...new Set(ids.map((id) => sleeperLookupId(platform, id, sleeperIdByRosterId, sport)).filter((x): x is string => x != null)),
  ]
  /* AllFantasy's own engine, same week — needs only the ids, so it runs beside everything below. */
  const afEngineRead = String(sport).toUpperCase() === 'NCAAF'
    ? Promise.resolve(new Map<string, { projectedPoints: number }>())
    : timer.time('afEngine', lookupAfEngineProjections(lookupIds, projectionWeek, sport).catch(() => new Map<string, { projectedPoints: number }>()))

  const rows = await prisma.sportsPlayer.findMany({
    // ⚠ SCOPED TO THE LEAGUE'S SPORT. Sleeper numbers each sport's pool independently, so an NBA
    // roster id can equal an NFL player's; the unscoped join put that NFL player in the lineup.
    where: { sport: sport.toUpperCase(), sleeperId: { in: lookupIds } },
    // `sport` is required by `composePlayerIdentities` — it gates the NFL-only
    // club fold, and omitting it would silently leave every club unfolded.
    select: { sleeperId: true, name: true, position: true, team: true, sport: true, imageUrl: true, source: true, fetchedAt: true },
  })

  /*
   * ⚠ ONE ATHLETE PER SLEEPER ID, COMPOSED — NOT WHICHEVER VENDOR ROW LANDED
   * LAST. `sleeperId` is not unique in `SportsPlayer` and the duplicates are one
   * player as several vendors describe him; `composePlayerIdentities` holds the
   * measurement and the reasoning. This loop used to write `out.set(r.sleeperId,
   * …)` once per row, so the LAST row seen won every field — the mirror of the
   * first-row-wins pick that rendered three starters as grey letters on
   * `/core/matchup`. Both screens render the SAME lineup and the comments in
   * both files say they must never disagree about it; sharing this composer is
   * what makes that true rather than asserted.
   *
   * ⚠ AND IT IS NOT ONLY THE PORTRAIT. The composed `team` is folded to an
   * abbreviation, which is what the fixture join below is keyed on. Measured on
   * production 2026-08-30: 1,172 of 11,960 NFL sleeperIds carry more than one
   * spelling of their club, and the schedule lookup could only ever match one of
   * them — see the note on `rosterTeams`.
   */
  const identityBy = composePlayerIdentities(rows)

  // Every vendor spelling of each player, for the injury read — see `namesBySleeperId`.
  const namesById = namesBySleeperId(rows)

  /*
   * ⚠ SCOPED TO A SEASON AND A WEEK, NOT TO "THE FUTURE".
   *
   * This asked for every game after now, ordered by kickoff, and took the first
   * per team. That is only correct when the schedule table is complete, and it
   * is not. On production the first matching row was in late NOVEMBER, so every
   * starter showed a November opponent and the lock counted down 97 days to it.
   * Nothing looked wrong — real teams, a real kickoff — and with no date on the
   * row there was nothing to give it away.
   *
   * ⚠ AND THE TEAM FILTER WAS RUN IN SQL AGAINST THE WRONG VOCABULARY.
   * `SportsPlayer.team` is an abbreviation ("KC"); `SportsGame.homeTeam` holds
   * whatever the provider called it — ESPN writes "Kansas City Chiefs", Rolling
   * Insights writes the mascot. `homeTeam: { in: ["KC", ...] }` therefore matched
   * only the minority of rows that happen to store an abbreviation, which is a
   * silent partial join: some players get a game, some do not, and which is
   * which depends on who ingested the row.
   *
   * So the week is filtered in SQL and the TEAMS are matched in memory through
   * the normaliser that understands all three spellings. One NFL week is about
   * sixteen fixtures — and up to four rows each, because the unique key includes
   * `source` — so this is a small set by construction.
   */
  /*
   * ⚠ KEYED ON THE FOLDED ABBREVIATION, WHICH IS WHAT `SportsGame` IS ALSO
   * FOLDED TO BELOW. This was a `Map<normalised, raw>` built from every raw
   * spelling on every vendor row, and `Map.set` resolves a duplicate key to the
   * LAST pair — so when one player carried both "SF" and "San Francisco 49ers",
   * the fixture map ended up keyed on exactly one of them and a lookup with the
   * other returned nothing. That is no opponent, no kickoff, no venue and no
   * lineup lock for that starter, with nothing on screen to say why.
   *
   * 1,172 of 11,960 NFL sleeperIds carry more than one spelling of their club
   * (production, 2026-08-30), so this was not an edge case. Composing folds the
   * club once per player, which lets both sides of this join speak one
   * vocabulary and removes the raw-spelling indirection entirely.
   */
  const rosterTeams = new Set(
    [...identityBy.values()].map((p) => p.team).filter((t): t is string => Boolean(t)),
  )

  // The newest status per player across every spelling; shared with the /core/matchup scoreboard.
  // Started beside the fixture read below — it needs only the composed identities, not the games.
  const injuryRead = timer.time('injuries', readInjuryStatusById(
    sport,
    namesById,
    new Map([...identityBy].map(([id, player]) => [id, player.team])),
    new Map([...identityBy].map(([id, player]) => [id, player.position ?? null])),
  ))

  const weekGames =
    rosterTeams.size > 0 && week
      ? await prisma.sportsGame
          .findMany({
            where: {
              sport,
              season: week.season,
              week: week.week,
              /*
               * ⚠ WITHOUT THIS, PRESEASON WEEK 1 AND REGULAR WEEK 1 ARE THE
               * SAME QUERY. They share a season and a week number, so the
               * lookup returned both and the `startTime asc` ordering picked
               * the exhibition game every time. Every starter was badged
               * PRESEASON and the lineup lock read "Locked" against a date in
               * mid-August, for a week that had not been played.
               *
               * Untyped rows are read too, but only to CORRECT a typed fixture's
               * kickoff (see `withNewestKickoffs`); they are dropped before the map.
               */
              OR: [{ seasonType: week.seasonType }, { seasonType: null }],
            },
            orderBy: { startTime: 'asc' },
            take: 400,
            select: {
              homeTeam: true,
              awayTeam: true,
              startTime: true,
              seasonType: true,
              venue: true,
              fetchedAt: true,
            },
          })
          .catch(() => [])
      : []

  /*
   * Keyed on the FOLDED club token, the same vocabulary `rosterTeams` and every
   * composed player carry — see `buildNextGameMap` for what the translation
   * layer this replaced was costing.
   */
  const nextGameFor = buildNextGameMap(
    withNewestKickoffs(
      weekGames.filter((g) => g.seasonType === week?.seasonType),
      weekGames,
    ),
    rosterTeams,
  )

  const injuryById = await injuryRead

  /*
   * ⚠ PROJECTIONS ARE JOINED HERE BECAUSE THIS IS WHERE THE IDS ALREADY ARE, and
   * because the ids are the same shape the feed is keyed by — Sleeper ids. That
   * coincidence is the whole reason both screens can be priced at all; it is not a
   * given for every platform and the join will silently return nothing the day an
   * importer writes a different id space.
   */
  /*
   * The defensive half of the component line, for IDP leagues only.
   *
   * ⚠ THIS IS WHAT TURNS THE EM DASH BACK INTO A NUMBER. The suppression below is correct
   * and stays — the GENERIC feed number remains meaningless for a defender — but with a
   * projected defensive line present, `computeLeagueProjectedPoints` can finally price him
   * under his own league's rules, and `afProjectedPoints` stops being null.
   *
   * The opponent comes from the schedule join this function already did, rather than from a
   * second `SportsGame` query with its own chances of picking the wrong fixture.
   */
  /*
   * ⚠ BUILT FROM THE COMPOSED PLAYER, NOT FROM RAW ROWS. `new Map(pairs)`
   * resolves a duplicate key to the LAST pair, so each of these three maps was
   * taking its value from whichever vendor row Postgres happened to return last
   * — a different arbitrary pick from the one the render loop below made, which
   * meant the position a player was PRICED as could differ from the position he
   * was SHOWN as.
   */
  const composed = [...identityBy.entries()]
  const projections = await lookupProjections(lookupIds, projectionWeek, {
    scoringSettings,
    positionBySleeperId: new Map(composed.map(([id, p]) => [id, p.position])),
    opponentBySleeperId: new Map(
      composed.map(([id, p]) => [id, (p.team ? nextGameFor.get(p.team)?.opponent : null) ?? null])
    ),
    injuryBySleeperId: new Map(composed.map(([id]) => [id, injuryById.get(id) ?? null])),
  }, sport)
  /* AllFantasy's own engine, same week. College is left out: there the provider map above already
     IS the AF engine's season figure (ncaafProjections.ts). A failed read costs the AF column only.
     Started with the ids above (`afEngineRead`). */
  const afEngine = await afEngineRead

  /*
   * ⚠ ONE PASS PER PLAYER, NOT ONE PER ROW. This iterated `rows` and wrote
   * `out.set(r.sleeperId, …)` each time, so a player with three vendor rows was
   * built three times and the last one won every field — headshot, position and
   * club together. Iterating the composed map makes each player's fields come
   * from whichever vendor actually holds them.
   */
  // Ids Sleeper itself describes. Only for these is a null club a FACT (free agent / retired) rather
  // than a gap in our own data — the name-only bridge rows below carry no club by construction.
  const sleeperDescribed = new Set(rows.flatMap((r) => (r.source === 'sleeper' && r.sleeperId ? [r.sleeperId] : [])))
  for (const [sleeperId, p] of identityBy) {
    const g = p.team ? nextGameFor.get(p.team) : undefined
    const time = formatKickoff(g?.at ?? null)
    const injuryStatus = injuryById.get(sleeperId) ?? null
    const ruledOut = isRuledOut(injuryStatus)
    const projection = projections.get(sleeperId) ?? null
    const feedProjection = projection?.projectedPoints ?? null

    /*
     * The league-specific number. `computeLeagueProjectedPoints` returns null
     * rather than 0 when none of the league's scoring keys matched the stat
     * line, which is the difference between "this league scores him at nothing"
     * and "we cannot score this league" — only the second is ever true here.
     */
    const leagueScored =
      scoringSettings && projection?.componentStats
        ? computeLeagueProjectedPoints(projection.componentStats, scoringSettings)
        : null

    // Indoors is a fact about the home stadium, so it is resolved from whoever
    // is hosting — the player's own team when at home, his opponent when away.
    const hostTeam = g ? (g.home ? p.team : g.opponent) : null
    const venueInfo = hostTeam
      ? resolveVenueForTeam({ sport: sport as 'NFL', teamAbbrev: normalizeTeamAbbrev(hostTeam) })
      : { kind: 'none' as const }

    out.set(sleeperId, {
      sleeperId,
      /*
       * ⚠ NEVER EMPTY. `SportsPlayer.name` is non-nullable, so a composed name is
       * null only if every row for this id held whitespace — but `LineupPlayer.name`
       * is a `string` a slot renders directly, and a blank one reads as a rendering
       * bug rather than as a missing row.
       */
      name: p.name ?? `Unnamed player ${sleeperId}`,
      position: displayPosition(p.position),
      team: p.team,
      sport,
      imageUrl: p.imageUrl,
      gameContext: g ? `${p.team} ${g.home ? 'vs' : '@'} ${g.opponent}${time ? ` · ${time}` : ''}` : null,
      kickoff: g?.at ?? null,
      preseason: g?.preseason ?? false,
      venue: g?.venue ?? null,
      injuryStatus,
      ruledOut,
      /*
       * A player the league has ruled out scores nothing, and that is a fact we
       * can stand behind — so it is the one case where a zero replaces the em
       * dash. Everywhere else null survives, because "we have no projection"
       * and "we project nothing" are different claims.
       */
      projectedPoints: ruledOut
        ? 0
        : leagueScoresIdp && isIdpPosition(p.position)
          ? null
          : feedProjection,
      afProjectedPoints: ruledOut ? 0 : leagueScored?.points ?? null,
      projectionSource: leagueScored ? projection?.source ?? null : null,
      afEngineProjectedPoints: ruledOut
        ? 0
        : afEngineForLeague(afEngine.get(sleeperId), feedProjection, leagueScored?.points ?? null, scoringSettings),
      indoors: venueInfo.kind === 'coords' ? venueInfo.dome : null,
      // All filled in by the caller: byes need the week's full slate, the
      // forecast is one batched cache read, and the market is app-wide.
      weather: null,
      market: null,
      onBye: false,
      ...(isTeamlessNflPlayer(sport, p.team, sleeperDescribed.has(sleeperId)) ? { noTeam: true } : {}),
    })
  }

  /*
   * ── Ids that carry their own answer ────────────────────────────────────
   *
   * ⚠ SOME IMPORTERS MINT A DESCRIPTIVE ID WHEN THE PLATFORM GAVE THEM NONE,
   * and we were throwing the description away. The shape is
   * `name:Christian McCaffrey:RB:SF` — the name, the position and the club, in
   * the id itself. It fails the `sleeperId` join like any foreign id, so the
   * slot rendered "Player we could not identify" over a string that says
   * exactly who the player is.
   *
   * Measured on production 2026-08-29: 12 of 49 starting slots in `manual`
   * leagues (24%) are this shape.
   *
   * ⚠ WHAT THIS DELIBERATELY DOES NOT DO IS INVENT THE REST. There is no
   * `SportsPlayer` row behind it, so there is no headshot, no projection and no
   * game context — those stay null rather than being guessed from the name.
   * Naming him is a fact the id supports; pricing him is not, and a name beside
   * a fabricated projection would be worse than the em dash it replaced.
   */
  /*
   * ── The provider's own name, for ids we hold no player row for ──────────
   *
   * ⚠ RUNS BEFORE THE DESCRIPTIVE PARSE ONLY IN THE SENSE THAT BOTH ARE
   * FALLBACKS; they cannot collide, because a `name:` id is never a provider
   * athlete id. Both fill the same gap from different sources, and both stop at
   * the name.
   *
   * This is the ESPN case: 98 of 98 starting-slot ids on production ESPN
   * rosters have a `display_name` here, and none of them resolved before.
   */
  /*
   * ── Re-key onto the roster's own ids ────────────────────────────────────
   *
   * ⚠ WITHOUT THIS THE TRANSLATION IS INVISIBLE. Everything above resolved
   * against SLEEPER ids, so `out` is keyed by them — but every caller indexes
   * this map by the id the ROSTER holds (`starterIds[i]`, the bench and taxi
   * lists), so an ESPN lineup would look exactly as unresolved as before while
   * the resolved players sat in the map under keys nobody asks for.
   *
   * The entry itself is left alone: its `sleeperId` stays the CANONICAL id,
   * because that is what a player link should carry — the roster's own id
   * resolves to nothing outside its platform.
   *
   * A Sleeper league has an empty crosswalk, so this loop does nothing there.
   */
  for (const [rosterId, sleeperId] of sleeperIdByRosterId) {
    const resolved = out.get(sleeperId)
    if (resolved && !out.has(rosterId)) out.set(rosterId, resolved)
  }

  if (registryRoster) {
    const players = (await registryPlayersRead).filter((player) => player.name !== `Player ${player.id}`)
    const injuries = await timer.time('registryInjuries', readRegistryInjuryStatus(sport, players).catch(() => new Map<string, string>()))
    for (const player of players) {
      /*
       * A translated player keeps ONE entry, edited in place. The bye and scoring passes below find
       * him by his Sleeper id and the lineup finds him by his Fantrax id; a copy here would leave
       * the bye flag on an entry the lineup never reads. Only an id the bridge translated counts.
       */
      const existing = sleeperIdByRosterId.has(player.id) ? out.get(player.id) : undefined
      if (existing) {
        existing.imageUrl = player.imageUrl ?? existing.imageUrl
        existing.logoUrl = player.logoUrl
        continue
      }
      const injuryStatus = injuries.get(player.id) ?? null
      out.set(player.id, {
        sleeperId: player.id, name: player.name, position: player.position, team: player.team,
        sport, imageUrl: player.imageUrl, logoUrl: player.logoUrl, gameContext: null, kickoff: null,
        preseason: false, venue: null, injuryStatus, ruledOut: isRuledOut(injuryStatus), projectedPoints: null,
        afProjectedPoints: null, indoors: null, weather: null, market: null, onBye: false,
      })
    }
  }

  const nativeIds = isNativePlatform(platform)
    ? ids.filter((id) => !out.has(id) && (nativeCollege || id.startsWith('cfbd-udfa:'))) : []
  if (nativeIds.length) {
    const players = await resolveNativeRosterPlayers(nativeIds, sport)
    for (const [id, player] of players) {
      out.set(id, {
        sleeperId: id, name: player.name, position: player.position, team: player.team,
        sport, imageUrl: player.imageUrl, gameContext: null, kickoff: null, preseason: false, venue: null,
        injuryStatus: null, ruledOut: false, projectedPoints: null, afProjectedPoints: null,
        indoors: null, weather: null, market: null, onBye: false,
      })
    }
  }

  if ((isFantrax || nativeCollege) && String(sport).toUpperCase() === 'NCAAF') {
    /*
     * 🛑 A COLLEGE STARTER'S GAME, WHICH THIS BRANCH NEVER LOOKED UP. The entries above are
     * built with `gameContext: null, kickoff: null`, and the Sleeper-id join that fills those
     * for every other league cannot reach a Fantrax id. So the one production college league
     * (Fantrax, 12 rosters, measured 2026-09-30) had no opponent, no kickoff and therefore no
     * lineup lock on any starter. The join goes through the CFBD directory on both sides —
     * see collegeNextGame.ts for why the NFL fold cannot be used here.
     *
     * Same week window as the Sleeper path: `week` comes from `resolveSportsWeek(sport)`. A
     * missing directory or week leaves every fixture null, exactly as before.
     */
    if (scoringSettings) {
      const collegeProjections = await collegeProjectionsRead
      for (const [id, projection] of collegeProjections) {
        const player = out.get(id)
        if (!player || !projection.componentStats) continue
        const scored = computeLeagueProjectedPoints(projection.componentStats, scoringSettings)
        if (scored) out.set(id, { ...player, afProjectedPoints: player.ruledOut ? 0 : scored.points, projectionSource: 'allfantasy' })
      }
    }

    if (week) {
      const pending = [...out.entries()].filter(([, p]) => p.team && p.kickoff == null)
      const index = pending.length > 0 ? await loadCollegeTeamIndex().catch(() => null) : null
      if (index) {
        const collegeGames = await prisma.sportsGame
          .findMany({
            where: { sport, season: week.season, week: week.week, seasonType: week.seasonType },
            orderBy: { startTime: 'asc' },
            // A college week is hundreds of fixtures (549 rows across four sources for the week
            // measured), not the NFL's sixteen, so the NFL path's 400 would cut it short.
            take: 2000,
            select: { homeTeam: true, awayTeam: true, startTime: true, seasonType: true, venue: true },
          })
          .catch(() => [])
        const fixtures = collegeFixturesByPlayerTeam(
          collegeGames,
          pending.map(([, p]) => p.team as string),
          index,
        )
        for (const [id, p] of pending) {
          const g = fixtures.get(p.team as string)
          if (!g) continue
          const time = formatKickoff(g.at)
          out.set(id, {
            ...p,
            gameContext: `${g.team} ${g.home ? 'vs' : '@'} ${g.opponent}${time ? ` · ${time}` : ''}`,
            kickoff: g.at,
            preseason: g.preseason,
            venue: g.venue,
          })
        }
      }
    }
  }

  const unresolvedIds = ids.filter((id) => !out.has(id))
  const providerNames = unresolvedIds.length
    ? await lookupProviderIdentityNames(platform, sport, unresolvedIds, fantraxSnapshotId).catch(
        () => new Map<string, { name: string }>(),
      )
    : new Map<string, { name: string }>()

  for (const [id, named] of providerNames) {
    if (out.has(id)) continue
    out.set(id, {
      sleeperId: id,
      name: named.name,
      /*
       * ⚠ NULL, NOT INFERRED. These rows carry no position and no team — 0 of
       * 1,257 — so everything below the name stays absent. A position guessed
       * from a name is exactly the kind of confident wrong answer that puts a
       * running back in a TE slot and silently breaks the bench check.
       */
      position: null,
      team: null,
      sport,
      imageUrl: null,
      gameContext: null,
      kickoff: null,
      preseason: false,
      venue: null,
      injuryStatus: null,
      ruledOut: false,
      projectedPoints: null,
      afProjectedPoints: null,
      indoors: null,
      weather: null,
      market: null,
      onBye: false,
    })
  }

  /* Or the import described him: Yahoo names every player it lists, matched to our records or not. */
  for (const id of ids) {
    if (out.has(id)) continue
    const described = parseDescriptiveId(id) ?? importedLabels[id]
    if (!described) continue
    out.set(id, {
      sleeperId: id,
      name: described.name,
      position: described.position,
      team: described.team,
      sport,
      imageUrl: null,
      gameContext: null,
      kickoff: null,
      preseason: false,
      venue: null,
      injuryStatus: null,
      ruledOut: false,
      projectedPoints: null,
      afProjectedPoints: null,
      indoors: null,
      weather: null,
      market: null,
      onBye: false,
    })
  }

  /* Where else his platform lets him play, for every start/sit rule below. Football has its own table (`canStartIn`). */
  if (!isFootball(sport)) {
    for (const [id, player] of out) {
      const seats = importedSeats(importedLabels[id])
      if (seats.length > 0) player.eligibleSlots = seats
    }
  }

  return out
}

/**
 * Mark every player whose club is off this week as on bye, at 0 — and hand back the bye table so
 * the caller can show the weeks ahead.
 *
 * Shared by your roster and by the opponent's starters priced for the matchup card, so a bye
 * starter is the same 0 on both sides of it and in the header above it.
 */
async function zeroByeWeekPlayers(
  players: Map<string, LineupPlayer>,
  sport: string,
  sportsWeek: SportsWeek | null,
): Promise<Awaited<ReturnType<typeof getByeWeeks>> | null> {
  /*
   * A player with no club has no game, so he is zeroed like a bye — and BEFORE the week check, because
   * "Sleeper lists him on no team" does not depend on the schedule. Runs here, after the pricing pass,
   * since that pass writes `afProjectedPoints` from AF's weekly engine, which prices him anyway.
   */
  for (const p of players.values()) {
    if (!p.noTeam) continue
    p.projectedPoints = 0
    p.afProjectedPoints = 0
    p.afEngineProjectedPoints = 0
    p.afFactors = undefined
  }
  if (!sportsWeek) return null
  const byes = await getByeWeeks({
    sport,
    season: sportsWeek.season,
    playerTeams: new Map([...players.values()].map((p) => [p.sleeperId, p.team])),
    fromWeek: sportsWeek.week,
  }).catch(() => null)

  if (byes) {
    for (const id of byes.byWeek.get(sportsWeek.week) ?? []) {
      const p = players.get(id)
      if (!p) continue
      /*
       * 🛑 A PLAYER WITH THIS WEEK'S KICKOFF ON FILE HAS A GAME. `kickoff` comes from this week's
       * fixture join, so when the bye read and the fixture read disagree, the fixture is the
       * evidence and the bye is an inference from absence. Seen 2026-10-30 as "Bench Keshaun
       * Singleton — On bye" for a USF receiver whose team played the next day.
       */
      if (p.kickoff) continue
      p.onBye = true
      /*
       * A player on bye scores nothing, and unlike "no projection on file" that
       * is a fact — the same rule as a ruled-out player. Leaving a stale number
       * beside a bye badge would be the screen arguing with itself.
       */
      p.projectedPoints = 0
      p.afProjectedPoints = 0
      p.afEngineProjectedPoints = 0
    }
  }
  return byes
}

/**
 * A further team of a manager who runs several in one native league: its roster, read by id.
 *
 * Such a team's roster is keyed by a key of its own (lib/league/rosterManager.ts), so the candidate
 * join below would land on the manager's FIRST team. A native team's `externalId` is its roster id.
 * Only asked when the viewer has switched teams, so nobody else pays for the read.
 */
async function ownNativeTeamRoster(leagueId: string, userId: string, platform: string | null | undefined, teamExternalId: string | null | undefined) {
  if (!teamExternalId || !isNativePlatform(platform)) return null
  if (!(await rememberedActiveTeamIds()).includes(teamExternalId)) return null
  return prisma.roster.findFirst({
    where: { ...managedRosterWhere(leagueId, userId), id: teamExternalId },
    select: { id: true, platformUserId: true, managerUserId: true, playerData: true },
  })
}

type MyTeamLoadOptions = {
  savedRosterOnly?: boolean
  alertPreviewOnly?: boolean
  /** Resolved server-side by getMyTeamWorkspace from the viewer's franchise pairing. */
  pairedTeam?: ClaimedTeamRow & { claimedByUserId: string | null }
}

async function teamForPairedSide(side: FranchiseSide, leagueId: string) {
  const select = { ...CLAIMED_TEAM_SELECT, claimedByUserId: true } as const
  if (side.selectedTeamId) {
    const found = await prisma.leagueTeam.findFirst({
      where: { leagueId, externalId: { in: [side.selectedTeamId, `fantrax-team:${side.selectedTeamId}`] } },
      select,
    })
    if (found || side.platform !== 'fantrax') return found
  }
  if (side.platform !== 'fantrax' || !side.teamLabel) return null
  const teams = await prisma.leagueTeam.findMany({
    where: { leagueId, teamName: { equals: side.teamLabel, mode: 'insensitive' } },
    select,
    take: 2,
  })
  return teams.length === 1 ? teams[0] : null
}

/** The same two league-scoped roster views from either half of a paired C2C or Devy franchise. */
export async function getMyTeamWorkspace(
  leagueId: string,
  userId: string,
  ctx?: LeagueContext | null,
  personalPair?: Promise<PairedHalf | null>,
) {
  const context = leagueContextFor(leagueId, userId, ctx)
  const league = await context.league()
  const pairing = league && isCollegeProLeague(league)
    ? await resolveCollegeProPair(leagueId, userId, { includeOperationalSummary: false }).catch(() => null)
    : await personalPair
  const pro = pairing?.sides.find((side) => side.role === 'pro')
  const college = pairing?.sides.find((side) => side.role === 'college')
  if (!pro?.leagueId || !college?.leagueId || pro.leagueId === college.leagueId) {
    return { pro: await getMyTeamData(leagueId, userId, context), college: null }
  }

  const read = async (side: FranchiseSide, id: string) => {
    const pairedTeam = await teamForPairedSide(side, id)
    return getMyTeamData(id, userId, context, pairedTeam ? { pairedTeam } : undefined)
  }
  const [proRoster, collegeRoster] = await Promise.allSettled([read(pro, pro.leagueId), read(college, college.leagueId)])
  if (proRoster.status === 'fulfilled' && proRoster.value && collegeRoster.status === 'fulfilled' && collegeRoster.value) {
    return { pro: proRoster.value, college: collegeRoster.value }
  }
  return { pro: await getMyTeamData(leagueId, userId, context), college: null }
}

export async function getMyTeamData(
  leagueId: string,
  userId: string,
  /** The render's shared league context — see `leagueContext.ts`. */
  ctx?: LeagueContext | null,
  options?: MyTeamLoadOptions,
): Promise<MyTeamData | null> {
  const timing=teamLoadTiming(options?.alertPreviewOnly?'alerts':options?.savedRosterOnly?'saved':'full')
  try{return await loadMyTeamData(leagueId,userId,ctx,options,timing)}finally{timing.finish()}
}

async function loadMyTeamData(
  leagueId:string,userId:string,ctx:LeagueContext|null|undefined,
  options:MyTeamLoadOptions|undefined,
  timing:ReturnType<typeof teamLoadTiming>,
):Promise<MyTeamData|null>{
  const savedRosterOnly = options?.savedRosterOnly || options?.alertPreviewOnly
  const lc = leagueContextFor(leagueId, userId, ctx)
  /*
   * ⚠ READS THAT NEED ONLY WHAT IS ALREADY KNOWN START TOGETHER, AS SOON AS THEIR INPUTS EXIST
   * (2026-11-14). This loader ran ~20 reads one after another — the Fantrax link ids, then the
   * claimed team; the elimination record, then the feed weeks; then players, byes and game days;
   * and only after all of that the league week, market, grade, tenure, team activity and dynasty
   * reads, with the matchup waiting for the whole enrichment wave although it needs only the league
   * week. A league switch measured ~7s in prod (first byte 0.39s) for reads that do not depend on
   * each other. Each is still awaited where its value was used, under the same condition and with
   * the same fallback, so what the screen shows is unchanged; only the waiting overlaps.
   * `renderTiming` logs per-read durations for any render over 1.5s, so the next slow read names
   * itself.
   *
   * ⚠ Left in order on purpose: players → daily-sport projections → bye pass. Each WRITES fields
   * of the same player objects the next one reads (the bye pass must zero what the daily-sport pass
   * set, never the other way round). The game-day read only reads `team` and `kickoff`, which
   * neither writes, so it runs beside them.
   *
   * ⚠ A read started here and awaited later must never reject unobserved: `timer.time` attaches a
   * handler, which is why every early read goes through it — including the ones with no `.catch`,
   * whose failure still fails the loader at the await, exactly as before.
   */
  const timer = createRenderTimer('my-team')
  /*
   * The shared row. `settings` carries `scoring_settings`, the basis for the league-specific
   * number; `season` is only for the ESPN source link; `isDynasty` and `starters` (superflex)
   * change which value market applies.
   *
   * ⚠ A SECOND, DIFFERENT LEAGUE ID. `WeeklyMatchup.leagueId` holds `platformLeagueId`, not
   * `League.id`. Both are strings, so using the wrong one returns an empty result, not an error.
   */
  const league = await timer.time('league', timing.read('league',()=>lc.league()))
  if (!league) return null
  const fantraxIdsRead = timer.time('fantraxIds', fantraxSourceLeagueIds([league]))
  // The shared claimed-team read; `avatarUrl` is the manager's own, imported and now rendered.
  const claimedTeamRead = timer.time('claimedTeam', Promise.all([
    options?.pairedTeam ?? lc.claimedTeam(),
    prisma.leagueTeam.count({ where: { leagueId } }),
  ]))
  /* Fantrax's real league id, for the "Open in Fantrax" link — `platformLeagueId` is our own snapshot uuid there. */
  const linkLeagueId = linkableSourceLeagueId(league, await fantraxIdsRead)

  const sport = normalizeCollegeSport(league.sport) ?? 'NFL'
  const collegeRoster = sport === 'NCAAF' || sport === 'NCAAB'
  const base = {
    preDraft: ['pre_draft', 'setup', 'drafting'].includes(String(league.status ?? league.lifecycleState ?? '').toLowerCase()),
    completed: ['complete', 'completed'].includes(String(league.status ?? league.lifecycleState ?? '').toLowerCase()),
    eliminated: false,
    /*
     * The league's taxi spots, on every path (the early pre-draft return included): an empty taxi squad still has
     * spots, and the screen showed none, so a dynasty league's taxi squad looked like it did not exist until someone
     * was on it (owner's test, 2026-12-01). Native leagues only; an imported league's spots are the provider's.
     */
    taxiSlots: !collegeRoster && isNativePlatform(league.platform) ? Math.max(0, Number(league.taxiSlots ?? 0) || 0) : 0,
    league: {
      id: league.id,
      name: leagueDisplayName(league.name),
      sport,
      platform: String(league.platform ?? 'manual').toLowerCase(),
      format: league.leagueType ?? null,
      bestBall: Boolean(league.bestBallMode || automaticLineup(league.leagueType, league.settings) || isBestBallSettings(league.settings)),
      lineupMode: league.bestBallMode || automaticLineup(league.leagueType, league.settings) ? 'automatic' as const : 'manual' as const,
      sourceLink: resolveSourceLink({
        platform: league.platform,
        sourceLeagueId: linkLeagueId,
        leagueName: leagueDisplayName(league.name),
        season: league.season,
        sport,
        /* "Fix Lineup in <league>" — the action this screen is actually about. */
        action: 'lineup',
      }),
    },
    /*
     * The default for the early-return paths only — a roster we never found cannot
     * be projected. The full path overrides this with a real summary. It is
     * deliberately NOT phrased as "no feed exists", which is what it used to say
     * and was false: the feed carries 994 rows.
     */
    projections: {
      available: false as const,
      reason: 'no lineup found to project',
    },
    projectionBasis: { notes: [], scoringKnown: false },
    nextMatchup: {
      available: false as const,
      reason: 'no schedule on file for this league yet',
    },
    upcomingByes: [],
    rosterGrade: {
      available: false as const,
      reason: 'no roster found to grade',
    },
    liveScore: { available: false as const, reason: 'no live scoring ingested for imported leagues' },
  }

  const [myTeamRow, teamCount] = await claimedTeamRead

  if (!myTeamRow) {
    const unknown = {
      available: false as const,
      reason: 'we cannot tell which team in this league is yours — claim it and the lineup appears here',
    }
    return {
      ...base,
      /* No claimed team, so no lineup was read and no id was attempted. */
      identityNote: null,
      team: unknown,
      starters: unknown,
      bench: unknown,
      ir: unknown,
      taxi: unknown,
      lock: unknown,
    }
  }

  const anyResults =
    myTeamRow.wins > 0 || myTeamRow.losses > 0 || myTeamRow.ties > 0 || myTeamRow.pointsFor > 0

  const team: MyTeamData['team'] = {
    available: true,
    data: {
      teamName: myTeamRow.teamName,
      ownerName: myTeamRow.ownerName,
      managerAvatarUrl: myTeamRow.avatarUrl ?? null,
      // Same rule as screen 2: an all-zero record is an absence, not a result.
      record: anyResults
        ? myTeamRow.ties > 0
          ? `${myTeamRow.wins}-${myTeamRow.losses}-${myTeamRow.ties}`
          : `${myTeamRow.wins}-${myTeamRow.losses}`
        : 'No game in this league has been scored yet, so there is no record to read.',
      recordKnown: anyResults,
      rank: myTeamRow.currentRank,
      pointsFor: myTeamRow.pointsFor,
      pointsAgainst: myTeamRow.pointsAgainst,
      teamCount,
    },
  }

  /*
   * The candidate rule lives in `myRoster.ts` — the Defense Hub needs the same join, and this
   * one is delicate enough that a second copy would drift into rendering "no roster imported"
   * over rosters that are sitting right there. See that file for what each candidate buys.
   */
  const candidates = myRosterCandidates(myTeamRow, options?.pairedTeam ? options.pairedTeam.claimedByUserId ?? '' : userId)
  const isSleeper = String(league.platform).toLowerCase() === 'sleeper'
  const liveRoster = isSleeper && !savedRosterOnly && league.platformLeagueId
    ? await timing.read('roster',()=>currentSleeperRoster(league.platformLeagueId!, myTeamRow))
    : null
  if (liveRoster && typeof liveRoster.bestBall === 'boolean') base.league.bestBall = liveRoster.bestBall
  /*
   * ⚠ ONE BEST-BALL ANSWER, DECIDED HERE, READ EVERYWHERE. Four places used to ask
   * three sources: the page's Chimmy card and the bench-check skip read
   * `league.bestBall`, while the screen and the bench-check null-out read
   * `liveRoster.bestBall || league.bestBallMode`. A league with `bestBallMode` set
   * and no `best_ball` setting got "Bench X" start/sit moves above a "Best Ball ·
   * automatic lineup" banner. Any source saying Best Ball means Best Ball.
   */
  if (league.bestBallMode === true) base.league.bestBall = true
  if (typeof liveRoster?.leagueStatus === 'string') {
    base.preDraft = ['pre_draft', 'setup', 'drafting'].includes(liveRoster.leagueStatus.toLowerCase())
    base.completed = ['complete', 'completed'].includes(liveRoster.leagueStatus.toLowerCase())
  }
  const sourceScreen = resolveSourceScreenLink({
    platform: league.platform, sourceLeagueId: linkLeagueId,
    leagueName: leagueDisplayName(league.name), season: league.season, sport,
    teamId: myTeamRow.externalId, screen: base.league.bestBall ? 'league' : 'lineup',
  })
  base.league.sourceLink = sourceScreen?.verified ? sourceScreen : resolveSourceLink({
    platform: league.platform, sourceLeagueId: linkLeagueId,
    leagueName: leagueDisplayName(league.name), season: league.season, sport, action: 'league',
  })
  const roster = isSleeper && !savedRosterOnly
    ? (liveRoster ? { playerData: liveRoster } : null)
    : candidates.length > 0
      ? await timing.read('roster',async()=>(options?.pairedTeam && isNativePlatform(league.platform)
          ? await prisma.roster.findFirst({
              where: { id: myTeamRow.externalId, leagueId },
              select: { id: true, platformUserId: true, managerUserId: true, playerData: true },
            })
          : await ownNativeTeamRoster(leagueId,userId,league.platform,myTeamRow.externalId)) ?? prisma.roster.findFirst({
          where: { leagueId, platformUserId: { in: candidates } },
          /*
           * ⚠ THE NEWEST ROW, NOT WHICHEVER POSTGRES RETURNS. A re-import can leave a second roster for
           * the same team under another owner id — ESPN `565010384` holds one keyed by the manager's
           * ESPN id and frozen since 2026-09-17 beside the one each sync rewrites. Unordered, which one
           * this screen showed was luck.
           */
          orderBy: { updatedAt: 'desc' },
          select: { id: true, platformUserId: true, managerUserId: true, playerData: true },
        }))
      : null

  if (!roster) {
    const noRoster = {
      available: false as const,
      reason: isSleeper
        ? 'Your current Sleeper lineup could not be verified. Open Sleeper to check your starters, then refresh.'
        : 'no roster rows imported for your team in this league',
    }
    return {
      ...base,
      /* No roster rows, so nothing was resolved and nothing failed to resolve. */
      identityNote: null,
      team,
      starters: noRoster,
      bench: noRoster,
      ir: noRoster,
      taxi: noRoster,
      lock: noRoster,
    }
  }

  const pd = (roster.playerData ?? {}) as Record<string, unknown>
  const asIds = (v: unknown): string[] =>
    Array.isArray(v) ? v.map((x) => (x == null ? '' : String(x))).filter(Boolean) : []

  const starterIds = asIds(pd.starters)
  const allIds = collegeRoster ? [...new Set([...asIds(pd.players), ...asIds(pd.taxi), ...prospectIdsOf(pd)])] : asIds(pd.players)
  const reserveIds = asIds(pd.reserve)
  const taxiIds = collegeRoster ? [] : asIds(pd.taxi)

  /*
   * Null here is a real state, not a failure: plenty of imported leagues never
   * recorded their scoring. The screen then shows the generic projection alone
   * and says why there is no league-specific one, rather than printing the
   * generic number twice under two different labels.
   */
  const scoringSettings = extractScoringSettings(league.settings)

  /*
   * With the roster known, every read below needs only the league, the claimed team, the roster's
   * ids or the feed week — so all of them start now. The enrichment reads (league week, market,
   * grade, taxi tenure, your own moves) only ever ran on the full view — an alert preview returns
   * before them — so they start only under that same condition.
   */
  const fullView = !options?.alertPreviewOnly
  /*
   * ⚠ ONE RULE WITH THE CROSS-LEAGUE BOARD (teamElimination.ts). This view used to skip the
   * `GuillotineElimination` table the board reads, so a team the board had already dropped as
   * eliminated still got a lineup and swap advice here. The empty-roster signal keeps its
   * in-season gate: an emptied roster before or after the season is not a chop.
   */
  const eliminationRead: Promise<boolean> = isGuillotineLeague(league)
    ? timer.time('elimination', prisma.guillotineElimination
        .findMany({
          where: { leagueId, eliminatedOwnerId: { in: [userId, myTeamRow.platformUserId].filter((id): id is string => Boolean(id)) } },
          select: { season: { select: { season: true } } },
        })
        .then((rows) => rows.some((r) => String(r.season.season) === String(league.season)))
        .catch(() => false))
    : Promise.resolve(false)
  /*
   * ⚠ THE WEEK COMES FROM THE FEED, NOT FROM THE LEAGUE'S CLOCK. `currentWeek` and
   * the week the projection cron last wrote drift apart constantly, and asking for
   * a week nobody has written yet returns nothing — which would render "no
   * projections" on a screen whose actual problem was asking the wrong question.
   *
   * The second is the REAL-WORLD week, which is a different question from the week the
   * projection feed last wrote. They drift, and conflating them is how a
   * roster ends up showing week-1 projections beside November opponents.
   */
  const weeksRead = timer.time('weeks', Promise.all([latestProjectionWeek(), resolveSportsWeek(sport)]))

  // AF can count completed native seasons. A provider experience cap is a separate rule.
  const tenureRead = fullView && taxiIds.length && isNativePlatform(league.platform)
    ? timer.time('tenure', loadTaxiTenureView(prisma, leagueId, league.settings, taxiIds).then((view) => {
        if (view?.maxYears == null) return null
        const yearsAllowed = view.maxYears
        return new Map(taxiIds.map((id) => {
          const yearsUsed = view.seasonsUsed[id] ?? 0
          return [id, { yearsAllowed, yearsUsed, yearsRemaining: Math.max(0, yearsAllowed - yearsUsed) }]
        }))
      }).catch(() => null))
    : Promise.resolve(null)
  const nativeExperienceLimit = league.taxiAllowNonRookies === false ? 0 :
    (league.taxiYearsLimit ?? 0) > 0 ? league.taxiYearsLimit : null
  const experienceLimit = isSleeper ? liveRoster?.taxiExperienceLimit ?? null :
    isNativePlatform(league.platform) ? nativeExperienceLimit : null
  const taxiExperienceRead = fullView && experienceLimit != null && taxiIds.length
    ? timer.time('taxiExperience', loadKnownYearsExp([sport], taxiIds))
    : Promise.resolve(new Map<string, number>())

  /*
   * The league's own week, which is a third clock again — distinct from both
   * the projection feed's week and the real-world NFL week. Matchups are keyed
   * by it, and it is resolved from the matchup rows themselves rather than a
   * calendar because sync bootstraps every week as an unscored 0-0 row.
   *
   * ⚠ A FANTRAX LEAGUE'S SAVED WEEK STOPS WHEN ITS SYNC DOES, so its stored period dates come first. Only this
   * clock: the player projections above stay on the sport's own week, which is how they are stored.
   */
  const fantraxPeriod = league.season != null ? storedFantraxPeriod(league, league.season) : null
  const leagueWeekRead = fullView && league.platformLeagueId
    ? timer.time('leagueWeek', resolveCurrentWeekForLeague(league.platformLeagueId).then((stored) =>
        stored && fantraxPeriod != null ? { seasonYear: league.season as number, week: fantraxPeriod } : stored))
    : Promise.resolve(null)

  // Needs only the feed week, so it starts the moment that arrives rather than after the players.
  const gradeRead = fullView
    ? timer.time('grade', weeksRead.then(([projectionWeek]) => getRosterGrade({
        leagueId,
        myPlatformUserIds: candidates,
        isDynasty: Boolean(league.isDynasty),
        starters: league.starters,
        /*
         * The same scoring map that produces the AF column on every roster row, so
         * the grade is a ranking IN THIS LEAGUE rather than against a 12-team
         * full-PPR market this league may look nothing like. Without these two the
         * ledger layer cannot run and the grade silently falls back to raw market
         * prices — honest, but a weaker claim, and `basis.leagueScored` says which.
         */
        scoringSettings,
        projectionWeek,
      }).catch(() => null)))
    : Promise.resolve(null)

  /*
   * One read for the whole app, cached and user-independent — own and start
   * rates are a property of the league corpus, not of who is looking.
   *
   * Scoped to this league's format: a player started in every dynasty league
   * can be a waiver add in redraft, and blending those describes neither.
   */
  const marketRead = fullView
    ? timer.time('market', getRosteredMarket({
        sport,
        dynastyOnly: league.isDynasty ?? null,
      }).catch(() => null))
    : Promise.resolve(null)

  // Your own moves, read beside the matchup like the dynasty card. The claimed team is yours by definition.
  const teamActivityRead = fullView
    ? timer.time('teamActivity', getTeamActivity({
        league: { id: leagueId, platform: league.platform ?? null, platformLeagueId: league.platformLeagueId ?? null, sport },
        team: { externalId: String(myTeamRow.externalId ?? ''), platformUserId: myTeamRow.platformUserId ?? null, claimedByUserId: userId },
      }).catch(() => null))
    : Promise.resolve(null)

  const eliminationRecorded = await eliminationRead
  const inSeason = !base.preDraft && !base.completed &&
    ['in_season', 'active'].includes(String(liveRoster?.leagueStatus ?? league.status ?? league.lifecycleState).toLowerCase())
  base.eliminated = isTeamEliminated({
    playerData: inSeason ? pd : { eliminated: pd.eliminated },
    league,
    eliminationRecorded,
  })

  const [projectionWeek, sportsWeek] = await weeksRead

  /*
   * A FIRST-ROUND PLAYOFF BYE (owner, 2026-12-19): the lineup does not score this week, so the screen says so
   * instead of "Make 2 lineup changes before kickoff". The same reading, and the same week, as the lineup
   * alerts that already stay quiet for a bye (`lib/chimmy-alerts/playoffStake.ts`). Sleeper NFL only; anything
   * it cannot read is simply not a bye.
   */
  const playoffByeRead = sport === 'NFL' && String(league.platform ?? '').toLowerCase() === 'sleeper' && projectionWeek
    ? loadPlayoffStakes(userId, [leagueId], projectionWeek.week).then((stakes) => stakes.get(leagueId) === 'bye').catch(() => false)
    : Promise.resolve(false)

  const resolved = await timing.read('players',()=>resolvePlayers(
    [...new Set([...starterIds, ...allIds, ...reserveIds, ...taxiIds])],
    sport,
    projectionWeek,
    sportsWeek,
    scoringSettings,
    String(league.platform ?? ''),
    league.platformLeagueId,
    timer,
    readImportedRosterMetadata(pd, String(league.platform ?? '')),
  ))

  /*
   * ⚠ WHO HAS ALREADY PLAYED, before any row is built. Every row read as a game still to come,
   * so a starter whose Thursday game was final showed a projection and a forecast beside it.
   * Attached in place (below, after the bye pass) so the starter slots, bench, IR and taxi built
   * below all carry it. Started here: it reads only each player's `team` and `kickoff`, which the
   * daily-sport and bye passes never write.
   */
  const gameDaysRead = timer.time('gameDay', readLineupGameDay({
    sport,
    week: sportsWeek,
    platformLeagueId: league.platformLeagueId ? String(league.platformLeagueId) : null,
    players: resolved,
  }).catch(() => new Map<string, PlayerGameDay>()))

  // NBA / NHL / MLB: projection and game from the daily-sport outlook — see lib/core-app/myTeamDailySport.ts.
  // Before the bye pass and everything else that reads a projection; a no-op for every other sport.
  /*
   * AF Intelligence (AF Pro, AF Commissioner, AF Supreme), read once: a locked viewer's lineup, bench check and every
   * total are priced without AF's learned factors. A failed read is locked, like every /core depth after launch.
   */
  const afIntelligenceRead = resolveCoreDepth(userId, 'af_intelligence').then((a) => a.unlocked === true).catch(() => false)
  const lineupPeriod = await timing.read('projections', () =>
    (async () => applyDailySportToLineup(resolved, {
      sport,
      season: league.season ?? null,
      settings: league.settings,
      platform: league.platform ?? null,
      // AF Intelligence (AF Pro, AF Commissioner, AF Supreme): a locked viewer's lineup — and its totals — carry no
      // learned factor. A failed plan read is treated as locked, like every /core depth after launch.
      afIntelligence: await afIntelligenceRead,
    }))().catch(() => null),
  )

  /*
   * ⚠ THE BYE PASS RUNS HERE, BEFORE ANYTHING READS A PROJECTION. It ran after the bench check,
   * which then never saw a player on bye: every `onBye` was still false, so a bye starter kept
   * his feed projection (or, with none on file, got no advice at all) and a bench player on bye
   * could be recommended to replace him. The totals below were already moved after it for the
   * same reason; the bench check was left behind.
   */
  const rosterIdsForMetrics = [...new Set([...starterIds, ...allIds, ...reserveIds, ...taxiIds])]
  async function priceLeaguePlayers(ids: string[], players: Map<string, LineupPlayer>) {
    // `rosterOnly`: no rank is read here, and it is the one that brings the roster's team defenses with it.
    const board = await loadLeaguePlayerMetrics({ leagueId, rosterIds: ids, rosterOnly: true,
      week: sport === 'NFL' ? projectionWeek?.week : lineupPeriod?.week, includeTradeValues: false, limit: ids.length,
      afIntelligence: await afIntelligenceRead })
    const metricById = new Map(board?.rows.map((r) => [r.rosterPlayerId, r]))
    for (const id of ids) {
      const p = players.get(id)
      if (!p) continue
      const row = metricById.get(id)
      const noNbaRoster = row?.weeklyUnavailableReason === 'no_nba_roster'
      const total = lineupPeriod?.kind === 'day'
        ? (p.periodGames != null && row ? Math.round(p.periodGames * row.perGame * 100) / 100 : null)
        : row?.weekly ?? null
      const points = board?.unit === 'fantasy points' && !noNbaRoster ? total : null
      p.afProjectedPoints = p.ruledOut && !noNbaRoster ? 0 : points
      p.afEngineProjectedPoints = p.afProjectedPoints
      p.projectionSource = points == null ? null : 'allfantasy'
      // The weekly number is the one the factors moved; a day's number is the plain per-game rate.
      const before = row?.afFactors?.unadjusted?.weekly
      p.afFactors = points != null && !p.ruledOut && lineupPeriod?.kind !== 'day' && row?.afFactors && before != null
        ? { multiplier: row.afFactors.multiplier, reasons: row.afFactors.reasons, unadjusted: { afProjectedPoints: before } }
        : undefined
    }
  }
  await priceLeaguePlayers(rosterIdsForMetrics, resolved)
  const byes = await zeroByeWeekPlayers(resolved, sport, sportsWeek)

  // Who has already played — started beside the two passes above (`gameDaysRead`).
  const gameDays = await gameDaysRead
  for (const [id, p] of resolved) {
    const day = gameDays.get(id)
    if (day) p.gameDay = day
  }

  // Sleeper encodes an unfilled starting slot as "0" — that is the handoff's
  // "FLEX is empty" state, and it must survive as an empty slot rather than
  // being filtered out into a shorter lineup that looks complete.
  /*
   * ⚠ THE SLOT NAME COMES FROM THE LEAGUE, NOT FROM WHOEVER IS STANDING IN IT.
   * `inferSlotLabel` reads the player's position, so a FLEX holding a tight end
   * rendered as "TE" — and the bench check below would then have refused every
   * running back who is in fact eligible for that slot. The label and the
   * eligibility rule have to come from one place. `roster_positions` is present
   * on 70 of 70 Sleeper leagues in production; inference stays as the fallback
   * for a league that carries no template.
   */
  const slotTemplate = startingSlotTemplate(league.settings)
  // No league template (ESPN): the slot each starter is in, as the provider recorded it at import.
  const providerSlots = slotTemplate ? null : storedStarterSlotLabels(pd.starter_slot_by_id, starterIds)

  const builtSlots = starterIds.map((id, i) => {
    const isEmptySlot = id === '0'
    const player = isEmptySlot ? null : resolved.get(id) ?? null
    return {
      slotLabel: slotTemplate?.[i] ?? providerSlots?.[i] ?? inferSlotLabel(player?.position ?? null, i),
      player,
      empty: isEmptySlot,
      // Present id, no player row — a lookup failure, NOT an empty slot.
      unresolvedId: !isEmptySlot && player == null ? id : null,
    }
  })
  /*
   * ⚠ A TEMPLATE IS THE LEAGUE'S OWN ORDER; WITHOUT ONE, THE STORED ORDER IS NOBODY'S. An ESPN
   * roster lists starters in the provider's roster-array order, so the screen opened on a WR and
   * put the QB fifth. Re-ordering the DISPLAY slots only — `starterIds` keeps its stored order,
   * which the native-lineup alignment check below compares against.
   */
  const starterSlots = slotTemplate || isNativePlatform(league.platform)
    ? builtSlots
    : orderStartingSlots(builtSlots, isFootball(sport) ? undefined : startingSeats(league.settings, sport) ?? [])

  /*
   * ⚠ TAXI WAS MISSING FROM THIS FILTER AND EVERY TAXI PLAYER RENDERED TWICE.
   * `players` is the whole roster, so the bench is what is left after removing
   * every other section. Excluding IR but not taxi put taxi players on the
   * bench AND in the reserve list below it — the same player, twice, in two
   * places that imply different things about whether he can be started.
   */
  const starterSet = new Set(starterIds)
  const reserveSet = new Set(reserveIds)
  const taxiSet = new Set(taxiIds)
  const benchIds = allIds.filter(
    (id) => !starterSet.has(id) && !reserveSet.has(id) && !taxiSet.has(id),
  )

  /* ── The bench check ─────────────────────────────────────────────────────
   *
   * For each starting slot, the strongest BENCH player who is actually eligible
   * to fill it and projects higher under this league's own scoring.
   *
   * ⚠ EVERY GUARD BELOW IS THE DIFFERENCE BETWEEN ADVICE AND NOISE:
   *
   *   · Eligibility, from the league's own slot template. Without it the screen
   *     cheerfully reports that your kicker outprojects your quarterback.
   *   · `afProjectedPoints`, never the generic PPR figure. A recommendation
   *     scored for a league nobody is in is worse than none.
   *   · An UNPRICED player on either side ends the comparison. Null is not zero,
   *     and a player must never lose a contest he was never entered into.
   *   · A bench player on bye or ruled OUT is skipped — he is a guaranteed zero,
   *     and pointing at one is the exact mistake this feature exists to catch.
   *
   * A starter who is himself on bye or OUT is scored at 0 rather than skipped:
   * that is the single case where zero is the honest number, and it is precisely
   * when a manager most needs to be told there is a body on the bench.
   */
  const benchPlayers = benchIds
    .map((id) => resolved.get(id))
    .filter((p): p is LineupPlayer => p != null)

  // Alerts need the verified roster, eligibility, injury and kickoff evidence above;
  // grades, market, weather, dynasty, transactions and matchup pricing add no alert evidence.
  if (options?.alertPreviewOnly) {
    const unrequested = { available: false as const, reason: 'not requested for alert evaluation' }
    return {
      ...base, team, bestBall: base.league.bestBall === true, identityNote: null,
      starters: { available: true, data: starterSlots.map(slot=>({...slot,benchCheck:null})) },
      bench: benchIds.length ? { available: true, data: benchPlayers } : { available: false, reason: 'no bench players recorded on this roster' },
      ir: unrequested, taxi: unrequested, lock: unrequested,
      projections: unrequested, rosterGrade: unrequested, nextMatchup: unrequested,
    }
  }

  /*
   * ⚠ ONE BENCH PLAYER IS OFFERED AT ONE SLOT, NOT AT EVERY SLOT HE BEATS.
   * Scoring each slot independently put Garrett Wilson on a real roster's WR
   * row AND both FLEX rows — three amber strips describing ONE substitution.
   * That reads as three problems and overstates what is actually on the bench.
   *
   * So candidate pairs are ranked by gap and assigned greedily, each bench
   * player and each slot used at most once: the biggest single improvement is
   * claimed first, and a slot whose best option has already gone elsewhere then
   * surfaces its NEXT-best eligible player rather than falling silent.
   */
  type BenchCandidate = {
    slotIndex: number
    bench: LineupPlayer
    benchProj: number
    starter: LineupPlayer
    starterProj: number
    gap: number
  }

  const benchCandidates: BenchCandidate[] = []
  const adviceAt = Date.now()
  starterSlots.forEach((slot, slotIndex) => {
    if (base.league.bestBall) return
    const starter = slot.player
    if (!starter || slot.empty) return
    // Kickoff applies to the individual player, not the whole lineup.
    if (hasStarted(starter, adviceAt)) return

    /*
     * A starter on bye or ruled OUT is scored at 0 rather than skipped. That is
     * the single case where zero is the honest number, and it is exactly when a
     * manager most needs to be told there is a body on the bench.
     */
    const starterProj = starter.onBye || starter.ruledOut || starter.noTeam ? 0 : starter.afProjectedPoints
    if (starterProj == null) return

    for (const bench of benchPlayers) {
      const benchProj = bench.afProjectedPoints
      /*
       * ⚠ EVERY GUARD HERE IS THE DIFFERENCE BETWEEN ADVICE AND NOISE:
       *   · unpriced on either side ends it — null is not zero, and a player
       *     must never lose a contest he was never entered into;
       *   · a bench player on bye or OUT is a guaranteed zero, and pointing at
       *     one is the exact mistake this feature exists to catch;
       *   · eligibility comes from the league's own slot template, without which
       *     the screen reports that your kicker outprojects your quarterback.
       */
      // A player on no NFL club has no game: the same guaranteed zero (`noTeam`).
      if (benchProj == null || bench.onBye || bench.ruledOut || bench.noTeam) continue
      if (hasStarted(bench, adviceAt)) continue
      if (!canStartIn(slot.slotLabel, bench, sport)) continue
      if (benchProj <= starterProj) continue
      benchCandidates.push({
        slotIndex,
        bench,
        benchProj,
        starter,
        starterProj,
        gap: benchProj - starterProj,
      })
    }
  })

  benchCandidates.sort((a, b) => b.gap - a.gap)

  const checkBySlot = new Map<number, BenchCheck>()
  const claimedBench = new Set<string>()
  const ledgerCalls: BenchLedgerCall[] = []
  // The bench check's own graded record, by the size of a swap's edge. Null outside Sleeper and native NFL / NBA / NHL / MLB leagues.
  const benchCalibration = base.league.bestBall
    ? null
    : await loadBenchCalibration({ sport, platform: league.platform ?? null }).catch(() => null)
  for (const c of benchCandidates) {
    if (checkBySlot.has(c.slotIndex) || claimedBench.has(c.bench.sleeperId)) continue
    claimedBench.add(c.bench.sleeperId)
    const swap = c.gap >= BENCH_SWAP_POINTS
    const record = swap ? benchCallRecord(c.gap, benchCalibration, { scale: benchEdgeScaleFor(sport), starterProjected: c.starterProj }) : null
    checkBySlot.set(c.slotIndex, {
      verdict: swap ? 'swap' : 'close',
      benchId: c.bench.sleeperId,
      benchName: c.bench.name,
      benchProjected: c.benchProj,
      starterName: c.starter.name,
      starterProjected: c.starterProj,
      ...(record ? { record } : {}),
    })
    if (c.gap >= BENCH_SWAP_POINTS) {
      ledgerCalls.push({
        slot: starterSlots[c.slotIndex]?.slotLabel ?? null,
        rec: { key: c.bench.sleeperId, name: c.bench.name, projected: c.benchProj },
        alt: { key: c.starter.sleeperId, name: c.starter.name, projected: c.starterProj },
      })
    }
  }

  // The advice ledger (benchCheckLedger.ts): the swaps this render shows, recorded so they can be
  // graded once the games are played. Background only — never awaited, never thrown into the page.
  if (!base.league.bestBall) {
    const rosterNow = [...starterSlots.map((sl) => sl.player).filter((pl): pl is LineupPlayer => Boolean(pl)), ...benchPlayers]
    scheduleBenchCheckLedger(
      {
        userId,
        leagueId,
        platform: league.platform ?? null,
        sport,
        projectionWeek,
        sportsWeek,
        lineupPeriod: lineupPeriod ?? null,
        fullRender: !savedRosterOnly,
      },
      ledgerCalls,
      rosterNow
        .filter((pl) => pl.onBye || pl.noTeam === true || (pl.kickoff != null && pl.kickoff.getTime() > adviceAt))
        .map((pl) => pl.sleeperId),
    )
  }

  const starters: LineupSlot[] = starterSlots.map((slot, i) => ({
    ...slot,
    benchCheck: base.league.bestBall ? null : checkBySlot.get(i) ?? null,
  }))

  const kickoffs = starters
    .map((s) => s.player?.kickoff)
    .filter((d): d is Date => d instanceof Date)
    .sort((a, b) => a.getTime() - b.getTime())
  const nextKickoff = kickoffs.find((at) => at.getTime() > adviceAt)
  const bannerKickoff = nextKickoff ?? kickoffs[0]

  /*
   * ⚠ SUMMARISED OVER THE STARTERS AS STORED — INCLUDING THE "0" HOLES. An empty
   * slot is genuinely worth nothing to the lineup, but it is also not a player we
   * failed to price, so it must not inflate `unprojected` into a coverage problem.
   * Filtering it out here keeps the two failure modes — "you have a hole" and "we
   * can't price this guy" — separate, because the fixes are different.
   */
  const projectedIds = starterIds.filter((id) => id !== '0')

  const scoringNotes = leagueScoringNotes({ sport, settings: league.settings, platform: league.platform }, scoringSettings)
  const nativeSections=getNormalizedLineupSections(pd)
  const nativeIdsAligned=JSON.stringify(nativeSections.starters.map(p=>String(p.id)))===JSON.stringify(starterIds)
  if (String(sport).toUpperCase() === 'NCAAF') {
    const declarations = readFootballDraftDeclarations(league.settings)
    for (const [id, player] of resolved) {
      const entry = declarations[id]
      if (entry?.status === 'declared' || entry?.status === 'undrafted') player.nflDraftDeclarationYear = entry.year
    }
  }

  /*
   * Byes for THIS week (to flag a starter who is not playing) and the next few
   * (to show a stack forming). Null whenever the schedule is too thin to tell a
   * bye from a gap in ingestion — see byeWeeks.ts.
   */
  /*
   * One cache read for the whole roster. Keyed by the HOST team, because the
   * forecast belongs to the stadium the game is played in, not to the player.
   */


  const weatherRead = timer.time('weather', getGameWeather({
    sport,
    games: new Map(
      [...resolved.values()].map((p) => [
        p.sleeperId,
        {
          /*
           * Home game: the LEFT side of `gameContext`, not `p.team`. For the NFL the two are
           * the same string by construction. For college they are not — the left side is the
           * canonical CFBD school collegeNextGame.ts resolved, while `p.team` can be a raw
           * Fantrax code (`wisc`) that only the Fantrax-scoped resolver understands.
           */
          hostTeam: p.gameContext?.includes(' @ ')
            ? (p.gameContext.split(' @ ')[1] ?? '').split(' · ')[0]
            : p.gameContext?.includes(' vs ')
              ? (p.gameContext.split(' vs ')[0] ?? p.team)
              : p.team,
          kickoff: p.kickoff,
        },
      ]),
    ),
  }).catch(() => new Map()))

  /*
   * 🛑 THE MATCHUP CARD PRICES LINEUPS THE WAY THIS SCREEN DOES, OR IT DISAGREES WITH THE HEADER.
   *
   * It used to re-read the STORED roster and re-price it through a path that knows nothing of OUT
   * or bye, so on the KBFL league (2026-09-25, week 3) "Projected · your league" read 148.3 and
   * the card read 175.7 for the same team. Reproduced read-only on the test database against that
   * league's own roster: the header summed Sleeper's live lineup with two ruled-out starters at
   * 0 (138.74); the card summed a lineup synced on 09-02 — two different receivers — with both
   * OUT players at full value (164.48).
   *
   * So your side is the header's lineup and the header's per-player numbers, and the opponent's
   * starters go through the same resolver, OUT rule and bye pass before the same sum. One
   * computation, so the two numbers cannot drift apart again.
   */
  const priceLineups: MatchupLineupPricer = async (lineups) => {
    const missing = [...new Set([...lineups.values()].flat())].filter((id) => !resolved.has(id))
    const extra =
      missing.length > 0
        ? await resolvePlayers(missing, sport, projectionWeek, sportsWeek, scoringSettings, String(league.platform ?? ''), league.platformLeagueId)
        : new Map<string, LineupPlayer>()
    if (extra.size > 0) {
      await priceLeaguePlayers(missing, extra)
      await zeroByeWeekPlayers(extra, sport, sportsWeek)
    }
    // The opponent's starters get the same game-day read yours did, so the forecast knows who has played.
    if (extra.size > 0) {
      const days = await readLineupGameDay({
        sport,
        week: sportsWeek,
        platformLeagueId: league.platformLeagueId ? String(league.platformLeagueId) : null,
        players: extra,
      }).catch(() => new Map<string, PlayerGameDay>())
      for (const [id, p] of extra) {
        const day = days.get(id)
        if (day) p.gameDay = day
      }
    }
    const playerOf = (id: string) => resolved.get(id) ?? extra.get(id)
    const pointsOf = (id: string) => playerOf(id)?.afProjectedPoints
    // AllFantasy's own engine over the same lineups, through the same per-player numbers.
    const enginePointsOf = (id: string) => playerOf(id)?.afEngineProjectedPoints
    /*
     * The shared forecast's inputs, from the SAME per-player numbers the totals sum. "Kicked off, no
     * fresh status" is `unknown` to the forecast (it refuses rather than guess what is banked); no
     * game-day read at all means nothing is known to have started, so it is `upcoming`.
     */
    const forecastRow = (id: string) => {
      const p = playerOf(id)
      const day = p?.gameDay
      const state = !day || day.state === 'upcoming' ? 'upcoming' : day.state === 'started' ? 'unknown' : day.state
      return {
        playerId: id,
        projected: p?.afProjectedPoints ?? null,
        unavailable: p ? p.ruledOut || p.onBye === true || p.noTeam === true : false,
        actual: day && day.state !== 'upcoming' ? day.points : 0,
        state,
      } as const
    }
    return new Map([...lineups].map(([rosterId, ids]) => [
      rosterId,
      {
        ...sumLeagueScoredStarters(ids, pointsOf),
        afProjected: sumLeagueScoredStarters(ids, enginePointsOf).projected,
        forecast: ids.map(forecastRow),
      },
    ]))
  }

  /*
   * Started before the matchup read and awaited after it, so a dynasty league pays for the
   * pick and age reads in parallel rather than in series. Dynasty only: a redraft roster has no
   * future picks and no reason to be judged on age.
   */
  const isDynastyLeague = league.isDynasty === true || String(league.leagueType ?? '').toLowerCase() === 'dynasty'
  const asPlayer = (p: LineupPlayer) => ({ sleeperId: p.sleeperId, name: p.name, position: p.position })
  // Your own moves (`teamActivityRead`) were started with the roster, beside everything else.
  /*
   * Row markers use the shared dynasty predicate (lib/league/isDynastyLeague.ts) — the same one the
   * /core shell's gold identity uses — so every league dressed as dynasty also gets its markers.
   */
  const markerPlayers = isDynastyFormatLeague({ isDynasty: league.isDynasty, leagueType: league.leagueType, leagueVariant: league.leagueVariant })
    ? [...new Map([...resolved.values()].map((p) => [p.sleeperId, p])).values()]
    : []
  /*
   * Devy / C2C: the roster's devy section (`prospectIdsOf`) holds its college prospects. They are also in
   * `players`, so they draw as bench rows — the PROSPECT tag is what tells them apart. Keyed by the
   * roster's id OR the resolved Sleeper id, since a translated roster holds the provider's.
   */
  const rosterProspects = markerPlayers.length ? prospectIdsOf(pd) : new Set<string>()
  const prospectIds = new Set(
    [...resolved.entries()].filter(([rid, p]) => rosterProspects.has(rid) || rosterProspects.has(p.sleeperId)).map(([, p]) => p.sleeperId),
  )
  const dynastyMarkersRead = markerPlayers.length
    ? timer.time('dynastyMarkers', readDynastyMarkers(prisma, { sport, players: markerPlayers.map(asPlayer), prospectIds }).catch(() => null))
    : Promise.resolve(null)
  const dynastyRead = isDynastyLeague
    ? timer.time('dynasty', loadDynastyOutlook({
        league: {
          id: leagueId,
          platform: league.platform ?? null,
          leagueType: league.leagueType ?? null,
          isDynasty: league.isDynasty ?? null,
          season: league.season ?? null,
          status: league.status ?? null,
          sport,
        },
        teamExternalId: myTeamRow.externalId ?? null,
        rosterCandidates: candidates,
        starters: starterSlots.flatMap((sl) => (sl.player ? [asPlayer(sl.player)] : [])),
        roster: [...resolved.values()].map(asPlayer),
      }).catch(() => null))
    : Promise.resolve(null)

  /*
   * The matchup needs the league week and nothing else from the enrichment wave, so it starts the
   * moment that arrives instead of after weather, market, grade and tenure. Its pricer reads only
   * the per-player numbers and game days settled above — never the weather or market the wave
   * writes onto the same rows below.
   */
  const lineupBestBall = base.league.bestBall === true
  const matchupRead = timer.time('matchup', leagueWeekRead.then((leagueWeek) => leagueWeek
    ? timing.read('matchup',()=>getNextMatchup({
        leagueId,
        platformLeagueId: league.platformLeagueId,
        myExternalId: myTeamRow.externalId,
        // The third candidate key for OUR roster; see the join note in nextMatchup.ts.
        userId,
        seasonYear: leagueWeek.seasonYear,
        week: leagueWeek.week,
        scoringSettings,
        projectionWeek,
        // The lineup the header and the roster rows show — Sleeper's live one where we have it.
        myStarters: projectedIds,
        // And the opponent's, from the same Sleeper read; ignored unless it is for this week.
        liveStarters:
          liveRoster?.weekStarters && liveRoster.verification.week != null
            ? { week: liveRoster.verification.week, byRosterId: liveRoster.weekStarters }
            : null,
        priceLineups,
        bestBall: lineupBestBall,
        sport,
      }).catch(() => null))
    : null))

  // These enrichments share the verified roster, but none depends on another's result.
  // Await the whole wave so a rejected required read cannot leave sibling promises unhandled.
  const [tenure, taxiExperience, leagueWeek, weather, market, grade] = await timing.read('enrichment',()=>Promise.all([
    tenureRead, taxiExperienceRead, leagueWeekRead, weatherRead, marketRead, gradeRead,
  ]))

  for (const [id, w] of weather) {
    const p = resolved.get(id)
    if (p) p.weather = w
  }

  // The market board (`marketRead`, started with the roster) — see the note there.
  if (market && market.leaguesCounted >= MIN_LEAGUES_FOR_MARKET) {
    for (const p of resolved.values()) {
      const row = market.byPlayerId.get(p.sleeperId)
      /*
       * Absent from the board means nobody rosters him — genuinely 0% owned,
       * and an undefined start rate. That is a real reading, not a gap.
       *
       * ⚠ BUT ONLY FOR AN ID THE BOARD COULD HAVE HELD. The board counts only
       * leagues in Sleeper's id space (`isForeignIdSpace` filters the rest), so a
       * `name:` id or a provider id the crosswalk did not translate is absent by
       * construction — and printed "0%" OWN, a confident claim about a player we
       * never looked up. Those stay null and render as a dash.
       */
      p.market = row
        ? { ownPct: row.ownPct, startPct: row.startPct }
        : inSleeperIdSpace(p.sleeperId) ? { ownPct: 0, startPct: null } : null
    }
  }

  const upcomingByes = byes
    ? [...byes.byWeek.entries()]
        .filter(([w]) => w !== sportsWeek?.week)
        .sort((a, b) => a[0] - b[0])
        .slice(0, 4)
        .map(([week, ids]) => ({
          week,
          names: ids.map((id) => resolved.get(id)?.name).filter(Boolean) as string[],
        }))
        .filter((b) => b.names.length > 0)
    : []

  /*
   * ⚠ BOTH TOTALS ARE SUMMED AFTER THE BYE PASS ABOVE, NOT BEFORE IT. They were summed first, so
   * in a bye week the rows read 0.0 beside a bye badge while the header total still carried the
   * player's full projection — the screen arguing with itself in exactly the way the bye pass
   * exists to prevent.
   */
  const lineup = summariseLineup(
    projectedIds,
    new Map(
      projectedIds
        .map((id) => [id, resolved.get(id)] as const)
        .filter(([, p]) => p != null && p.projectedPoints != null)
        .map(([id, p]) => [
          id,
          {
            playerId: id,
            projectedPoints: p!.projectedPoints as number,
            name: p!.name,
            position: p!.position,
            team: p!.team,
            // summariseLineup only totals points; the component line is not its
            // business, and passing the roster's copy would imply it was.
            componentStats: null,
          },
        ])
    )
  )

  /*
   * The league-scored total, summed over the same starters.
   *
   * ⚠ COUNTED SEPARATELY FROM THE GENERIC TOTAL, NOT ASSUMED TO MATCH IT. A
   * player can carry a vendor projection and still fail to produce a
   * league-scored one — that is exactly what happens when a league's scoring
   * keys do not match the projected stat line. Reusing the generic coverage
   * count would report a total built from six starters as though it came from
   * eight.
   */
  const { projected: afTotal, projectedFrom: afProjected } = sumLeagueScoredStarters(
    projectedIds,
    (id) => resolved.get(id)?.afProjectedPoints,
  )
  /* AllFantasy's own engine over the same starters, after the same bye pass — the second total.
     Counted on its own, like the provider total: the engine covers different players. */
  const { projected: afEngineTotal, projectedFrom: afEngineProjected } = sumLeagueScoredStarters(
    projectedIds,
    (id) => resolved.get(id)?.afEngineProjectedPoints,
  )



  // Started as soon as the league week arrived (`matchupRead`), beside the enrichment wave.
  const matchup = await matchupRead

  const starterDays = starterSlots
    .map((s) => s.player?.gameDay)
    .filter((d): d is PlayerGameDay => d != null)
  const starterGameDay = starterDays.some((d) => d.state !== 'upcoming')
    ? summariseStarterGameDay(starterDays)
    : null

  // Awaited in the same order as before, ahead of the object so the render timer sees them finish.
  const dynasty = await dynastyRead
  const dynastyMarkers = await dynastyMarkersRead
  const teamActivity = await teamActivityRead
  const playoffBye = await playoffByeRead
  timer.done({ platform: String(league.platform ?? ''), sport, mode: savedRosterOnly ? 'saved' : 'full' })

  return {
    ...base,
    team,
    starterGameDay,
    dynasty,
    dynastyMarkers,
    teamActivity,
    playoffBye,
    bestBall: base.league.bestBall === true,
    lineupVerification: liveRoster?.verification ?? null,
    nativeLineup: isNativePlatform(league.platform) && nativeIdsAligned && 'id' in roster && typeof roster.id === 'string' && 'platformUserId' in roster && isRosterManagedBy(roster,userId) ? { rosterId: roster.id, week: weekFromLeagueSettingsForLineup(league.settings), starterIds, benchIds: Object.fromEntries(benchIds.flatMap(id=>{const p=resolved.get(id);return p && nativeSections.bench.some(b=>b.id===id) ? [[p.sleeperId,id]] : []})) } : null,
    workspaceScope: Number.isInteger(league.season) && league.season ? { rosterKey: `team:${myTeamRow.id}`, season: league.season } : null,
    autoSubs: { enabled: autoSubsSetting(league.settings) },
    lineupPeriod: lineupPeriod ?? null,
    rosterRules: isNativePlatform(league.platform) || league.platform?.toLowerCase() === 'sleeper' ? { irStatuses: ['IR','PUP','OUT_IR','RESERVE','INJURED RESERVE','PHYSICALLY UNABLE TO PERFORM', ...(league.irAllowOut ? ['OUT','O'] : []), ...(league.irAllowCovid ? ['COVID','COVID-19'] : []), ...(league.irAllowSuspended ? ['SUSP','SUSPENDED'] : []), ...(league.irAllowNA ? ['N/A'] : []), ...(league.irAllowDNR ? ['DNR','DID_NOT_REPORT'] : []), ...(league.irAllowDoubtful ? ['Q','QUESTIONABLE','DOUBTFUL','D'] : [])], taxiSlots: league.taxiSlots } : undefined,
    projectionBasis: { notes: scoringNotes, scoringKnown: scoringSettings != null },
    upcomingByes,
    rosterGrade: grade
      ? { available: true, data: grade }
      : {
          available: false,
          /*
           * One reason, and it names the input that is missing. The old copy
           * said we "do not compute positional replacement levels", which
           * stopped being true and would have gone on claiming a limitation
           * that no longer existed.
           */
          reason:
            'Ranked once most rosters in this league have prices.',
        },
    nextMatchup: matchup
      ? { available: true, data: matchup }
      : {
          available: false,
          reason: leagueWeek
            ? `no week ${leagueWeek.week} matchup recorded for your team yet`
            : 'no schedule on file for this league yet',
        },
    projections:
      projectionWeek && projectedIds.length > 0
        ? {
            available: true,
            data: {
              ...lineup,
              season: projectionWeek.season,
              week: projectionWeek.week,
              // Already rounded, and null when no starter could be priced.
              afTotal,
              afProjected,
              afEngineTotal,
              afEngineProjected,
              // Comparable only when both totals were built from the same
              // players. IDP suppression is what breaks that.
              standardComparable: !hasIdpScoring(scoringSettings),
              // Sleeper's line has no defensive stats; in an IDP league defenders are priced by
              // AllFantasy's IDP model (`enrichWithIdpProjections`), so the label must say so.
              defendersModelled: hasIdpScoring(scoringSettings),
            },
          }
        : {
            available: false,
            reason: projectionWeek
              ? 'no starters to project on this roster'
              : 'no weekly projection feed has been ingested yet',
          },
    starters:
      starters.length > 0
        ? { available: true, data: starters }
        : { available: false, reason: 'no starting lineup recorded on this roster' },
    lineupReadAt: adviceAt,
    lineupOptimizer: optimizeLineup({ starters, bench: benchPlayers, sport, bestBall: Boolean(base.league.bestBall), now: new Date(adviceAt) }),
    /*
     * Counted over filled starting slots only. An EMPTY slot is a hole in the
     * lineup, not an id we failed to resolve, and folding the two together
     * would report a manager's own unfilled FLEX as our identity failure.
     */
    identityNote: identityGapNote({
      projectionGap: sport === 'NCAAB' && league.platform === 'fantrax' && hasScoringRules(scoringSettings)
        ? 'Your Fantrax scoring rules are saved. No college basketball projections are available for this lineup, so the bench check is unavailable.'
        : undefined,
      platform: String(league.platform ?? 'manual').toLowerCase(),
      total: starters.filter((sl) => !sl.empty).length,
      named: starters.filter((sl) => !sl.empty && sl.player != null).length,
      /*
       * ⚠ PRICED, NOT MERELY NAMED — and this distinction is the whole reason
       * the note survives the provider-name bridge. An id named from
       * `providerIdentityNames` carries no position and no club, so it yields no
       * projection and the bench check skips it entirely. Counting those as
       * resolved would silence this note at the exact moment a manager is
       * looking at eleven named players, no numbers, and no bench advice, with
       * nothing on screen saying why.
       */
      priced: starters.filter((sl) => !sl.empty && sl.player?.afProjectedPoints != null).length,
    }),
    /*
     * ⚠ AN ID WE CANNOT NAME IS STILL A PLAYER ON THE ROSTER. The three lists below drop
     * unresolved ids, which on an ESPN or manual league could render a bench as an empty,
     * "available" list with nothing saying why — read as "nobody on your bench". The identity
     * note above counts starters only. These counts say it for the other three sections.
     */
    unidentified: {
      bench: benchIds.filter((id) => !resolved.get(id)).length,
      ir: reserveIds.filter((id) => !resolved.get(id)).length,
      taxi: taxiIds.filter((id) => !resolved.get(id)).length,
    },
    bench:
      benchIds.length > 0
        ? { available: true, data: benchIds.map((id) => resolved.get(id)).filter(Boolean) as LineupPlayer[] }
        : { available: false, reason: 'no bench players recorded on this roster' },
    ir:
      reserveIds.length > 0
        ? {
            available: true,
            data: reserveIds.map((id) => resolved.get(id)).filter(Boolean) as LineupPlayer[],
          }
        : { available: false, reason: 'nobody on injured reserve' },
    taxi:
      taxiIds.length > 0
        ? {
            available: true,
            data: taxiIds
              .map((id) => {
                const p = resolved.get(id)
                const yearsExp = taxiExperience.get(id)
                const eligibilityYearsLeft = yearsExp == null || experienceLimit == null
                  ? null : Math.max(0, experienceLimit + 1 - yearsExp)
                return p ? { ...p, tenure: tenure?.get(id) ?? null, eligibilityYearsLeft } : null
              })
              .filter(Boolean) as Array<LineupPlayer & { tenure: TaxiTenure | null }>,
          }
        : { available: false, reason: 'nobody on the taxi squad' },
    lock:
      kickoffs.length > 0
        ? {
            available: true,
            data: {
              at: bannerKickoff,
              next: nextKickoff != null,
              asOf: adviceAt,
              anyEmptySlot: starters.some((s) => s.empty),
              week: sportsWeek?.week ?? null,
              season: sportsWeek?.season ?? null,
              daysAway: Math.round((bannerKickoff.getTime() - adviceAt) / 86_400_000),
            },
          }
        : {
            available: false,
            reason: sportsWeek
              ? `no week ${sportsWeek.week} game found for any of your starters yet`
              : 'no upcoming game found for your starters, so there is no lock time to count down to',
          },
  }
}
