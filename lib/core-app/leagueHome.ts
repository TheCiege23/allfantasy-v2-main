import 'server-only'
import { leagueFormatFaqHref } from '@/lib/league/leagueFormatFaq'
import { leagueCalendar, type LeagueCalendarEvent } from './leagueCalendar'

import { prisma } from '@/lib/prisma'
import { isImportedPlatform } from '@/lib/league/isNativeLeague'
import {
  resolveImportCoverageSummary,
  type ImportCoverageSummary,
} from '@/lib/league-import/importCoverageSummary'
import {
  buildSeasonTimeline,
  leagueWeekFromSettings,
  regularSeasonWeeks,
  type TimelinePhase,
} from './seasonTimeline'
import { resolveCurrentWeekForLeague } from './currentWeek'
import { storedFantraxPeriod, storedFantraxSportWeek } from '@/lib/league-import/fantrax/fantraxSeasonCalendar'
import { leagueContextFor, type LeagueContext } from './leagueContext'
import { resolvePairedHalf, type PairedHalf } from './leaguePairing'
import { getLeagueActivity } from './leagueActivity'
import { getAllPlayBoard, type AllPlayBoard } from './allPlay'
import type { ActivityPlayer } from './leagueActivity'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { MANAGER_INACTIVE_AFTER_DAYS } from '@/lib/decision-os/behavioral/manager-intelligence'
import { memberActivityFromReads, staleActivityReason } from './commissioner/activity'
import { readMemberActivityInputs } from './commissioner/memberActivityReads'
import { getLeagueScoreboard, type LeagueScoreboard } from './leagueScoreboard'
import { resolveRedraftIdentity } from '@/lib/league-media/redraftIdentity'
import { buildRedraftHomeDeck, type RedraftHomeDeck } from './redraftLeagueHome'
import { extractScoringSettings } from '@/lib/projections/leagueScoring'
import { latestProjectionWeek } from './playerProjections'
import { createRenderTimer } from './renderTiming'
import { getRecentTrades, gradeProviderRecentTrade, liveCompletedTrade, type RecentTrade } from './recentTrades'
import { recordPendingOffers } from './urgencyBadges'
import { scanPendingSleeperTrades, startOfferScanReads } from '@/lib/provider-trades/scanPendingSleeperTrades'
import { getMatchupData } from '@/lib/core-app/matchup'
import { getRivalRecords, type RivalRow } from '@/lib/core-app/dash3aPanels'
import { getDraftHqAll } from './draftHqAll'
import { describeAge } from '@/lib/sports-data/freshnessPolicy'
import { resolveLeagueStage, isPreDraftOrDrafting } from '@/lib/league-stage/leagueStage'
import { rosterIdsMatch } from './rosterIdMatch'
import { CURRENT_TEAMS } from '@/lib/leagues/leagueTeamLifecycle'
import { hasPirateSurface } from '@/lib/pirate/surface'
import { buildPirateMirror, type PirateMirror } from '@/lib/pirate/sleeperMirror'
import { readPirateStarters } from '@/lib/pirate/readPirateStarters'
import { gradeMoment } from '@/lib/decision-os/trade/gradeMoment'
import { draftRoomHref } from '@/lib/league-chat/draftChatLink'
import { myRosterCandidates, rosterPlayerIds } from './myRoster'
import { usesDynastyBackground } from '@/lib/league-media/dynastyBackground'
import {
  buildDynastyHomeDeck,
  isSeasonOverStage,
  starterIdsOf,
  taxiIdsOf,
  type DynastyHomeDeck,
  type DynastyOffseasonInput,
} from './dynastyLeagueHome'
import { loadDynastyOutlook } from './dynastyOutlook'
import { loadChampionHistory } from '@/lib/league/dynastyChampionRafters'
import { isDynastyLeague } from '@/lib/league/isDynastyLeague'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { viewerHasAfIntelligence } from '@/lib/core-app/afIntelligenceViewer'

/**
 * Everything the league-selected dashboard (screen 2) renders, read from the
 * database.
 *
 * The handoff's screen shows a season timeline, a live matchup with a win
 * probability, a Draft HQ card, a Commissioner Hub card, standings, Chimmy
 * intelligence and a league buzz feed. Only some of that is computable from what
 * we actually store for an imported league, so each section returns either real
 * values or an explicit unavailable reason — never a placeholder that looks like
 * a reading.
 *
 * This matters more here than on the all-leagues home. A win probability is the
 * single most authoritative-looking number in the product; rendering one from
 * absent data would be the exact failure this codebase keeps having to undo.
 */

export type SectionState<T> =
  | { available: true; data: T }
  | { available: false; reason: string }

/**
 * A section with NO DATA PATH AT ALL — nothing computes it yet, so it is
 * unavailable on every code path, for every league, always.
 *
 * ⚠ THIS IS A DIFFERENT CLAIM FROM `SectionState<T>`, WHICH MEANS "sometimes
 * available". These were written as `SectionState<never>`, which is technically
 * that same union with an uninhabitable success branch — so every screen that read
 * `.reason` off one failed to compile (21 errors), because TypeScript still had to
 * consider an `available: true` case that can never occur. Narrowing each site
 * would have silenced it while leaving the type lying about what exists.
 *
 * Naming it is the point: `UnavailableSection` is a standing inventory of what
 * still needs an engine. When one gets built, its field changes to
 * `SectionState<T>` and the compiler finds every screen that has to handle real
 * data — which is exactly the reminder you want at that moment.
 */
export type UnavailableSection = { available: false; reason: string }

/**
 * A league's display name, with a stated fallback.
 *
 * ⚠ THIS EXISTS BECAUSE `League.name` IS `String?` IN THE SCHEMA WHILE EVERY
 * core-app surface declares `name: string`. That single mismatch produced 38 type
 * errors across seven resolvers and six screens: each resolver's return object
 * failed to satisfy its own *Data type, TypeScript widened the whole object, and
 * the screens then saw `SectionState<never>` and could not narrow `.reason`. One
 * nullable column, thirty-eight errors, none of them where the problem was.
 *
 * Coalescing here rather than loosening the types to `string | null` is
 * deliberate: every consumer needs something renderable, and six screens each
 * inventing their own fallback is how you end up with a league called "undefined"
 * on one tab and blank on another.
 *
 * Measured before choosing the fallback: 0 of 120 production leagues have a null
 * or empty name, so this is a type-safety guard for a case the data does not
 * currently produce — not a label anyone should expect to see.
 */
export function leagueDisplayName(name: string | null | undefined): string {
  const trimmed = name?.trim()
  return trimmed ? trimmed : 'Untitled league'
}

export type LeagueStanding = {
  teamId: string
  teamName: string
  ownerName: string
  wins: number
  losses: number
  ties: number
  pointsFor: number
  rank: number | null
  isYou: boolean
  /**
   * FAAB left, from `Roster.faabRemaining` — written at import as
   * `league.settings.waiver_budget − roster.settings.waiver_budget_used`.
   *
   * ⚠ NULL MEANS UNKNOWN AND MUST RENDER AS A DASH. The importer stores null
   * whenever either half of that subtraction was missing, and a league that
   * does not use FAAB at all stores null for everyone. Printing "$0" would tell
   * a manager with a full budget that they are broke, which is the worst
   * direction for this particular error to point.
   */
  faabRemaining: number | null
}

/**
 * One phase of the season timeline.
 *
 * Now an alias of the timeline builder's own type rather than a second
 * declaration of the same shape — two structurally identical types drift, and
 * the drift shows up as a panel that silently renders nothing.
 */
export type SeasonStage = TimelinePhase

export type LeagueHomeData = {
  pirateMirror?: PirateMirror | null
  /**
   * The redraft season-race deck for an imported league whose stored data positively says redraft
   * (lib/core-app/redraftLeagueHome.ts). Absent or null: every other league — Home renders as before.
   */
  redraft?: RedraftHomeDeck | null
  /**
   * The Dynasty Era deck for a dynasty league (lib/core-app/dynastyLeagueHome.ts): the season clock,
   * the rafters, your draft capital, your starters' ages and your taxi squad. Absent or null: every
   * other league — Home renders as before.
   */
  dynasty?: DynastyHomeDeck | null
  /** Only a confirmed FAAB rule makes stored roster budgets meaningful. */
  faabEnabled?: boolean
  calendar?: LeagueCalendarEvent[]
  /**
   * The other league in this one's franchise — the C2C half of an NFL league, or
   * the NFL half of a C2C one.
   *
   * ⚠ NULL MEANS "NOT PAIRED", WHICH IS NOT THE SAME AS "CANNOT BE PAIRED", and
   * the screen renders the two differently: an unpaired league gets an offer to
   * pair, a paired one gets its other half. Collapsing them would either hide
   * the feature from everyone or nag the people already using it.
   */
  pairing: PairedHalf | null
  league: {
    id: string
    variant: string | null
    name: string
    platform: string
    canRemoveImported?: boolean
    isDynasty?: boolean
    format: string | null
    formatFaqHref?: string
    sport: string
    season: number | null
    currentWeek: number | null
  }
  /**
   * What this league's import actually brought across, and the one sentence to say
   * about it. `sentence: null` means there is nothing worth interrupting the user
   * about — either everything arrived, or the league predates coverage being persisted
   * and we genuinely do not know. See `importCoverageSummary.ts`.
   */
  importCoverage: ImportCoverageSummary
  /** The signed-in user's own team in this league, when we can identify it. */
  yourTeam: SectionState<{
    teamName: string
    record: string
    rank: number | null
    pointsFor: number
  }>
  /**
   * Where this league is in its year, and whether the season has started.
   *
   * The screen renders the same six sections for every league, so a league three weeks
   * from its draft got the in-season layout and five panels correctly reporting they had
   * nothing. A drafting league has no standings because no game has been played -- that
   * is not a gap in ingestion, and saying so matters: one reads as "we are broken", the
   * other as "come back after the draft".
   */
  stage: string | null
  preSeason: boolean
  /** Provider teams remain visible before standings have any scored games. */
  teamDirectory: Array<{ id: string; name: string; ownerName: string; isYou: boolean }>
  rosteredPlayerCount: number
  /**
   * The week the scoreboard is showing, and the weeks it could show.
   *
   * `selected` is what is on screen; `current` is where the league actually is.
   * They differ whenever someone has picked a week, and the screen says so —
   * a future week rendered exactly like the live one is the same failure as a
   * projected scoreboard that looks played.
   */
  weekPicker: {
    weeks: number[]
    selected: number
    current: number | null
    /** Ahead of where the league is, so nothing here has happened yet. */
    isFuture: boolean
  } | null
  standings: SectionState<LeagueStanding[]>
  timeline: SectionState<SeasonStage[]>
  /*
   * ⚠ THIS WAS `UnavailableSection` AND ITS REASON WAS FALSE. It read "no weekly
   * matchup or scoring data ingested for imported leagues" while
   * `lib/core-app/matchup.ts` was already resolving exactly that for the Matchup
   * screen: WeeklyMatchup rows for the week, both lineups priced against
   * fantasy_projections, and a real win probability. Promoting it is the move
   * this file's own UnavailableSection comment prescribes — the compiler then
   * finds every screen that has to handle real data.
   */
  matchup: SectionState<{
    week: number
    season: number
    you: { name: string; points: number }
    opponent: { name: string; points: number }
    /** Absent when both lineups could not be priced. Never a hedged number. */
    winProbability: { pWin: number; detail: string; confidence: string } | null
  }>
  draftHq: SectionState<{
    headline: string
    detail: string
    /** Where the board or results live, when there is something to open. */
    href: string | null
    linkLabel: string | null
  }>
  /**
   * A preview of what the commissioner can do here, for commissioners only.
   *
   * THE PANEL WAS PERMANENTLY BLANK, with a reason claiming commissioner tasks
   * are not ingested. League health and manager activity are both real and both
   * work on imported leagues; nothing was reading them.
   */
  commissioner:
    | SectionState<{
        /** Managers the Commissioner Hub calls inactive — the same judgement, see `memberActivityFromReads`. */
        inactiveCount: number
        /**
         * Null where "at risk" is not a measured state: an imported league is judged by moves, which
         * have no at-risk band. A zero there would be a number nobody took.
         */
        atRiskCount: number | null
        totalManagers: number
        /** Named, because "3 inactive" is a statistic and a name is an action. */
        inactiveNames: string[]
        /** What "inactive" was judged from, said on the card. */
        basis: string
        /** Deep link into the full commissioner surface. */
        href: string
      }>
    /** Activity can't be judged right now, but a commissioner still gets the way into the hub. */
    | { available: false; reason: string; href: string }
  buzz: SectionState<
    Array<{
      id: string
      actor: string
      text: string
      at: Date | null
      /** The manager's own avatar, so the feed reads as people not rows. */
      avatarUrl?: string | null
      /**
       * Who moved, with headshots. The sentence in `text` already names them;
       * these are for the faces beside it, so a claim is recognisable before
       * it is read.
       */
      players?: ActivityPlayer[]
      /** What the claim cost. Null is UNKNOWN — render nothing, never $0. */
      bid?: number | null
      /**
       * A TRADE's letters, one per team, from THE grade (the same letter the Trade Center shows).
       * Absent on non-trade rows and on a trade whose grade is withheld — never a stand-in letter.
       */
      grades?: Array<{ team: string; letter: 'A' | 'B' | 'C' | 'D' | 'F' }>
      /** One line: who the grade favours, or why there is no grade. */
      gradeLine?: string | null
    }>
    /** The trade check broke, so this list may be missing one. Say so wherever the list is shown. */
  > & { tradesUnknown?: boolean }
  /**
   * `buzz` with the trades in it, once they have been checked (2026-12-31).
   *
   * ⚠ `buzz` ABOVE HOLDS WAIVERS AND ROSTER MOVES ONLY WHEN THIS IS SET, and says nothing about trades.
   * Checking them asks the platform and took 3 to 12 seconds, and the whole page used to wait for it. It
   * never rejects. Absent means there is nothing to wait for (the demo, a fixture): show `buzz` as it is.
   */
  buzzWithTrades?: Promise<LeagueHomeData['buzz']>
  /**
   * Every game in the league this week.
   *
   * ⚠ THE PAGE SHOWED ONE MATCHUP — THE VIEWER'S — on a screen whose whole
   * subject is the league. The other games were invisible.
   */
  scoreboard: SectionState<LeagueScoreboard>
  /**
   * All-play records and power rankings.
   *
   * ⚠ THE STANDINGS PANEL ALONE CANNOT TELL A GOOD TEAM FROM A LUCKY ONE. A
   * 12-team league plays one opponent a week, so a team can post the
   * second-highest score in the league and lose. All-play removes the schedule
   * and the gap between the two is luck — measured, not felt.
   */
  powerBoard: SectionState<AllPlayBoard>
  /*
   * 3b draws a "Rivalry radar · this league" panel: head-to-head record against
   * each opponent, plus when that manager is usually active. Neither is stored.
   * `LeagueMatchup` carries no per-opponent history for imported leagues, and
   * nothing records manager session times at all — the handoff's "he's usually
   * on Sun 10a–12p" has no source anywhere in the schema.
   *
   * Declared here rather than omitted from the screen so it stays on the
   * standing inventory of what needs an engine, and so the panel says what is
   * missing instead of the section quietly not existing.
   */
  /*
   * ⚠ ALSO PROMOTED. Head-to-head IS stored: `WeeklyMatchup.matchupId` pairs the
   * two rosters inside a week, so every past meeting is recoverable. What is
   * genuinely missing is only WHEN a manager is usually online — so that single
   * line is dropped rather than guessed.
   */
  rivalry: SectionState<
    Array<{
      key: string
      name: string
      wins: number
      losses: number
      /** Meetings that finished level — never folded into `losses`. */
      ties: number
      meetings: number
      lastResult: string | null
      /** The last meeting as parts, so the screen can say it in the reader's language (dashboard3aCopy `rivalLastText`). */
      lastParts?: RivalRow['lastParts']
    }>
  >
  syncAge: { label: string; stale: boolean }
}

/**
 * A trade's grade, for its League buzz row (2026-09-27).
 *
 * Letters appear only when EVERY side carries THE grade (`gradeBasis: 'League'`), so a row never
 * mixes it with a Realized or Market letter. The line names who it favours — the same sentence
 * the dashboard band uses — or says why there is no grade.
 */
function tradeBuzzGrade(t: RecentTrade): { grades?: Array<{ team: string; letter: 'A' | 'B' | 'C' | 'D' | 'F' }>; gradeLine: string | null } {
  const name = (sd: RecentTrade['sides'][number]) => sd.teamName || sd.managerName
  const allLeague = t.sides.length === 2 && t.sides.every((sd) => sd.gradeBasis === 'League' && sd.grade)
  if (allLeague) {
    const favoured = t.verdict?.favoursRosterId == null
      ? null
      : t.sides.find((sd) => String(sd.rosterId) === String(t.verdict!.favoursRosterId))
    const strength = t.verdict?.verdict.toLowerCase().includes('strongly') ? 'Clearly favours' : 'Slightly favours'
    // The letters are the trade's frozen original when one exists — say when (`frozenCompletedGrade.ts`).
    const when = gradeMoment(t.gradedMoment ?? { frozenAt: t.gradedAt })
    return {
      grades: t.sides.map((sd) => ({ team: name(sd), letter: sd.grade! })),
      gradeLine: favoured
        ? `${strength} ${name(favoured)} on this league’s values ${when}`
        : t.verdict?.favoursRosterId == null
          ? `An even deal on this league’s values ${when}`
          : `One side comes out ahead on this league’s values ${when}`,
    }
  }
  const withheld = t.sides.find((sd) => sd.gradeReason.startsWith('League grade withheld'))
  return { gradeLine: withheld ? withheld.gradeReason : null }
}

function recordOf(t: { wins: number; losses: number; ties: number }): string {
  return t.ties > 0 ? `${t.wins}-${t.losses}-${t.ties}` : `${t.wins}-${t.losses}`
}

/*
 * ⚠ `buildTimeline` LIVED HERE AND HAS BEEN DELETED, not merely bypassed.
 *
 * It fell back to a hardcoded playoff week 15 and a championship at +2
 * whenever a league had no playoff start on file, so a league that trades all
 * season — or has no bracket at all — was shown a typical 12-team redraft
 * calendar as if it were its own. Leaving it in place unused would let the
 * next person wire it back up.
 *
 * Replaced by `buildSeasonTimeline` in ./seasonTimeline, which reads the
 * league's own settings and omits any phase whose setting is absent.
 */

/**
 * The rival rows League Home ships to the screen, built field by field from `getRivalRecords`. A field
 * left out here never reaches the screen and nothing complains — `lastParts` was, so the last meeting's
 * margin stayed English in Spanish ("beat you by 10.0"). Exported so a test pins every field through.
 */
export function leagueRivalRows(rows: RivalRow[]): Extract<LeagueHomeData['rivalry'], { available: true }>['data'] {
  return rows.map((r) => ({
    key: r.key,
    name: r.name,
    wins: r.wins,
    losses: r.losses,
    ties: r.ties,
    meetings: r.meetings,
    lastResult: r.lastResult,
    lastParts: r.lastParts ?? null,
  }))
}

export async function getLeagueHomeData(
  leagueId: string,
  userId: string,
  /**
   * A week the viewer picked, from `?week=`. Ignored unless it is a real week
   * of this league's schedule — a hand-edited URL must not be able to
   * ask for week 40 and get an empty scoreboard that looks like missing data.
   */
  requestedWeek?: number | null,
  /** The render's shared league context — see `leagueContext.ts`. */
  ctx?: LeagueContext | null,
): Promise<LeagueHomeData | null> {
  const lc = leagueContextFor(leagueId, userId, ctx)
  /*
   * The shared row. What this screen reads off it, and why:
   * - `platformLeagueId` keys the trade-grade cache.
   * - `status` / `lifecycleState` place the league in its year. `status` is written by the
   *   platform import; `lifecycleState` is our own state machine, which has never run for
   *   imported leagues and sits at its in_season default. resolveLeagueStage prefers the
   *   former -- see lib/league-stage/leagueStage.ts.
   * - `settings`: the timeline used to be built from the week number alone. The deadline and
   *   playoff keys are present in League.settings on production Sleeper leagues, so those
   *   stages are placed from the league's OWN configuration, not a generic NFL calendar.
   * - `guillotineMode`: the one affirmative signal for an elimination format. A Sleeper import
   *   can only ever write 'IDP', 'DYNASTY_IDP', 'legacy_summary' or null into leagueVariant,
   *   so the format cannot be read from there.
   */
  const league = await lc.league()
  if (!league) return null

  // Start independent draft reads while the lineup and trade sections load.
  // Imported boards live in DraftFact; native rooms use DraftSession/DraftPick.
  // Count in the database rather than loading every pick or grading the board.
  const draftSummaryRead = Promise.all([
    getDraftHqAll(userId, [{ id: league.id, name: league.name, platform: league.platform }]).catch(() => null),
    prisma.draftFact.groupBy({
      by: ['season'],
      where: { leagueId: league.id, season: { not: null } },
      orderBy: { season: 'desc' },
      take: 1,
      _count: { _all: true },
      _max: { round: true },
    }).catch(() => null),
  ])

  /*
   * A PRE-SEASON LEAGUE IS NOT A LEAGUE WITH MISSING DATA.
   *
   * Measured on a real drafting league: 12 teams, all with avatars, 13 rosters, synced
   * hours earlier -- and every in-season panel reporting "not ingested". Each message was
   * true and all of them were misleading, because the league has not played a game yet.
   * "Not ingested" reads as a broken pipeline; "the season has not started" reads as a
   * calendar, and only one of those is what is actually happening.
   *
   * Computed here rather than at the return so every section below can use it.
   */
  const stage = resolveLeagueStage(league)
  const preSeason = isPreDraftOrDrafting(league)

  /*
   * League buzz, from the trades the grade sweep has already resolved. One
   * cache read; nothing is recomputed here. A pick is named as a pick — the
   * two managers traded the pick, and resolving it to whoever it later became
   * would rewrite the deal they made.
   */
  /*
   * ⚠ EVERY READ HERE THAT NEEDS ONLY THE LEAGUE ROW STARTS NOW, TOGETHER (2026-11-14).
   * They used to run one after another — recent trades (plus a LIVE Sleeper scan and grading),
   * activity, current week, power board, rosters, teams, then matchup, rivals and pairing — and a
   * league switch measured ~7s in prod (first byte 0.39s, last byte 7.1s) for reads that do not
   * depend on each other. Each is still awaited where it was used, so what the screen shows is
   * unchanged; only the waiting overlaps. `renderTiming` logs per-read durations for any render
   * over 1.5s, so the next slow read names itself.
   *
   * ⚠ A read started here and awaited later must never reject unobserved: `timer.time` attaches
   * a handler, which is why every early read goes through it.
   */
  const timer = createRenderTimer('league-home')
  /*
   * ⚠ THE TRADES ARE STARTED HERE AND NEVER AWAITED (2026-12-31). They asked the platform for all 18 weeks
   * twice, and most leagues first rebuilt their whole trade history, so they were the longest wait on all 13 slow
   * opens logged on 2026-12-30 and 31. The page is sent without them and `buzzWithTrades` follows. Their time is
   * on its own line: `league-home` is what a person waits for, `league-home-trades` is what this list waits for.
   */
  const tradesTimer = createRenderTimer('league-home-trades')
  const recentTradesRead: Promise<RecentTrade[]> = tradesTimer.time('trades', (async () => {
    /*
     * The offer scan below waits for the trade check, because it uses that check's weekly lists again. Whose Sleeper
     * account this is, and the teams, managers and week the scan reads, do not depend on it, so they start beside it.
     * Only for a linked account: without one there is no scan, and nothing is asked. Each `lap` is one step of the
     * list's wait, so a slow `league-home-trades` line says which step it was.
     */
    const ownerRead = String(league.platform).toLowerCase() === 'sleeper'
      ? prisma.userProfile.findUnique({
          where: { userId },
          select: { sleeperUserId: true },
        }).catch(() => null)
      : Promise.resolve(null)
    void ownerRead.then((owner) => {
      if (owner?.sleeperUserId) startOfferScanReads({ platformLeagueId: league.platformLeagueId, sport: String(league.sport) })
    }).catch(() => undefined)
    let recentTrades = await getRecentTrades(
      [{
        id: league.id,
        name: league.name ?? 'League',
        platformLeagueId: league.platformLeagueId,
        avatarUrl: (league as { avatarUrl?: string | null }).avatarUrl ?? null,
        sport: String(league.sport ?? 'NFL'),
      }],
      new Date(),
      6,
      { viewerUserId: userId, reconcileLive: true, enrichLeagueContext: true },
    ).catch(() => [])
    tradesTimer.lap('tradeCheck')
    if (String(league.platform).toLowerCase() === 'sleeper') {
      const owner = await ownerRead
      tradesTimer.lap('account')
      if (owner?.sleeperUserId) {
        // Its 18 weekly lists are the ones the read above just brought back (`keepLists`). It asks only for a week
        // that read could not get, and again for the current weeks when that read took longer than 45 seconds.
        const live = await scanPendingSleeperTrades({
          platformLeagueId: league.platformLeagueId,
          ownerSleeperId: owner.sleeperUserId,
          sport: String(league.sport),
          alertOnNewOffers: true,
          lap: tradesTimer.lap,
        }).catch(() => null)
        tradesTimer.lap('offerRest')
        /*
         * This scan already knows the offers waiting on you in this league; the Trades
         * urgency badge reads that instead of scanning again. Only an answered scan is
         * recorded — a failed one says nothing about what is waiting.
         */
        if (live?.scanned) {
          await recordPendingOffers(
            userId,
            [{
              leagueId: league.id,
              waiting: live.trades.filter((t) => !t.proposedByViewer && t.lifecycleStatus !== 'complete').length,
            }],
            new Date(),
          ).catch(() => undefined)
          tradesTimer.lap('offersSaved')
        }
        /*
         * 🛑 THE GRADED COPY WINS (2026-09-27). This used to keep the LIVE copy and drop the loader's —
         * so every trade the scan could see replaced its graded twin with "League-specific grade is
         * still being prepared", on the one page whose subject is this league. A live copy is now
         * added only for a trade the loader does not have, built by the loader's own
         * `liveCompletedTrade` (it was a hand-kept copy here) and graded the same way.
         */
        const recentLeague = {
          id: league.id,
          name: league.name ?? 'League',
          platformLeagueId: league.platformLeagueId,
          avatarUrl: (league as { avatarUrl?: string | null }).avatarUrl ?? null,
          sport: String(league.sport ?? 'NFL'),
        }
        const known = new Set(recentTrades.map((trade) => trade.id.slice(trade.id.lastIndexOf(':') + 1)))
        const fresh = (live?.completedTrades ?? [])
          .filter((trade) => !known.has(trade.transactionId))
          // A trade with no date keeps the old behaviour — dated now — rather than disappearing.
          .map((trade) => liveCompletedTrade(recentLeague, { ...trade, proposedAt: trade.proposedAt ?? new Date().toISOString() }))
          .filter((trade): trade is NonNullable<typeof trade> => trade != null)
        recentTrades = [...recentTrades, ...fresh]
          .sort((a, b) => Date.parse(b.acceptedAt) - Date.parse(a.acceptedAt))
          .slice(0, 6)
        // Only the fresh trades that survived the cut are graded — grading rows nobody sees is pure cost.
        const freshIds = new Set(fresh.map((trade) => trade.id))
        await Promise.all(recentTrades.filter((trade) => freshIds.has(trade.id)).map((trade) => gradeProviderRecentTrade(trade)))
        tradesTimer.lap('newTradeGrades')
      }
    }
    return recentTrades
  })())
  const tradesDone = () => tradesTimer.done({ platform: String(league.platform ?? ''), preSeason })
  recentTradesRead.then(tradesDone, tradesDone)
  const activityRead = timer.time('activity', getLeagueActivity({
    leagueId: league.id,
    platformLeagueId: league.platformLeagueId,
    platform: league.platform,
    sport: league.sport,
    limit: 8,
  }).catch(() => null))
  const settingsWeek = leagueWeekFromSettings(league.settings)
  const savedWeekRead: Promise<number | null> =
    settingsWeek != null
      ? Promise.resolve(settingsWeek)
      : league.platformLeagueId
        ? timer.time('currentWeek', resolveCurrentWeekForLeague(league.platformLeagueId).then((r) => r?.week ?? null).catch(() => null))
        : Promise.resolve(null)
  const seasonStatus = league.settings && typeof league.settings === 'object' && !Array.isArray(league.settings)
    ? (league.settings as Record<string, unknown>).status : null
  const seasonFinished = ['complete', 'completed'].includes(String(seasonStatus ?? '').toLowerCase())
  const powerBoardRead =
    league.season != null
      ? timer.time('powerBoard', savedWeekRead.then((cw) => getAllPlayBoard({
          leagueId: league.id,
          platformLeagueId: league.platformLeagueId,
          seasonYear: league.season as number,
          throughWeek: seasonFinished || cw == null ? null : cw - 1,
        })).catch(() => null))
      : Promise.resolve(null)
  const rosterReads = timer.time('rosters', Promise.all([
    prisma.roster.findMany({
        where: { leagueId },
        select: { platformUserId: true, faabRemaining: true, playerData: true },
      })
      .catch((): Array<{ platformUserId: string; faabRemaining: number | null; playerData: unknown }> => []),
    prisma.leagueWaiverSettings.findUnique({ where: { leagueId }, select: { waiverType: true } })
      .catch(() => null),
  ]))
  const teamsRead = timer.time('teams', prisma.leagueTeam.findMany({
    where: { leagueId, ...CURRENT_TEAMS },
    select: {
      id: true,
      teamName: true,
      ownerName: true,
      wins: true,
      losses: true,
      ties: true,
      pointsFor: true,
      currentRank: true,
      claimedByUserId: true,
      // The platform's roster id, so the scoreboard can mark your own game.
      externalId: true,
      avatarUrl: true,
      // Both flags: a co-commissioner is exactly who the hub preview is for.
      isCommissioner: true,
      isCoCommissioner: true,
      // With claimedByUserId and platformUserId, tells an empty seat from a manager (isUnownedTeam).
      isOrphan: true,
      // The owner id, which is how Roster rows (and their FAAB) are found.
      platformUserId: true,
    },
    orderBy: [{ currentRank: 'asc' }, { wins: 'desc' }, { pointsFor: 'desc' }],
  }))
  const matchupRead = timer.time('matchup', preSeason ? Promise.resolve(null) : getMatchupData(league.id, userId, null, lc).catch(() => null))
  const rivalRead = timer.time('rivals', preSeason ? Promise.resolve(null) : getRivalRecords(userId, [league.id]).catch(() => null))
  const pairingRead = timer.time('pairing', resolvePairedHalf(league.id, userId).catch(() => null))
  /*
   * ⚠ AND THE WAIVERS THE PANEL SAID WERE "NOT READ". They are read — the
   * Decision-OS activity cron writes completed Sleeper waivers, free-agent
   * moves and trades daily, league-wide. The old copy blamed the data for a
   * query nobody had written.
   */
  const activity = await activityRead

  const activityRows = (activity?.items ?? [])
    // Trades already arrive through the grade sweep below, with valuations
    // attached. Listing them twice would double the feed.
    .filter((i) => i.kind !== 'trade')
    .map((i) => {
      const moved = [
        i.adds.length > 0 ? `added ${i.adds.map((pl) => pl.label).join(', ')}` : null,
        i.drops.length > 0 ? `dropped ${i.drops.map((pl) => pl.label).join(', ')}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
      return {
        id: i.id,
        /*
         * The team name is what people call each other in a league; the
         * manager's handle is the fallback. "A manager" is the last resort and
         * now genuinely rare — it used to be EVERY row, because the attribution
         * joined on a column the writer hardcodes to null.
         */
        actor: i.teamName ?? i.managerName ?? 'A manager',
        text: moved || (i.kind === 'waiver' ? 'a waiver claim' : 'a roster move'),
        at: i.occurredAt,
        avatarUrl: i.avatarUrl,
        /*
         * Adds lead: the interesting half of a waiver is who you got. Drops
         * follow so a straight swap still shows both faces.
         */
        players: [...i.adds, ...i.drops],
        bid: i.bid,
      }
    })

  /*
   * ⚠ TWO QUESTIONS. Which week is it: a Fantrax league's stored period dates, since its saved week stops when its
   * sync does. Which weeks are finished: only those before the saved week. It was still being played at the last
   * sync, so its scores are partial until the next one, whatever the calendar says. One week for everyone else.
   */
  const savedWeek = await savedWeekRead
  const fantraxPeriod = league.season != null ? storedFantraxPeriod(league, league.season) : null
  const currentWeek = fantraxPeriod ?? savedWeek
  const finalBefore = fantraxPeriod != null && savedWeek != null ? Math.min(savedWeek, fantraxPeriod) : currentWeek
  const powerBoard = await powerBoardRead

  const buzzRowsOf = (recentTrades: RecentTrade[]) => recentTrades.map((t) => ({
    id: t.id,
    actor: t.sides.map((sd) => sd.teamName || sd.managerName).join(' ⇄ '),
    text: t.sides
      .map(
        (sd) =>
          `${sd.teamName || sd.managerName} got ${
            sd.received.length > 0
              ? sd.received.map((a) => a.name).join(', ')
              : 'no players or picks on record'
          }`,
      )
      .join(' · '),
    at: new Date(t.acceptedAt),
    ...tradeBuzzGrade(t),
    // Faces for the players who moved, as a waiver row already shows them.
    players: t.sides.flatMap((sd) =>
      sd.received
        .filter((a) => a.kind === 'player')
        .map((a, i): ActivityPlayer => ({
          id: a.playerId ?? `${sd.rosterId}:${i}:${a.name}`,
          label: a.name,
          name: a.name,
          position: a.position,
          team: a.team,
          imageUrl: a.headshotUrl,
        })),
    ),
  }))

  /*
   * Rosters, for two unrelated jobs: how many exist (evidence a draft happened,
   * even when the draft object itself was never ingested) and how much FAAB
   * each has left.
   *
   * Joined to teams on `platformUserId`, which is the owner id on both sides.
   * A miss here costs one dash in one column — it is a display join, not a
   * gate, so it does not need the three-candidate fallback the scoreboard uses.
   */
  const [rosterRows, waiverSettings] = await rosterReads
  const faabEnabled = waiverSettings?.waiverType?.toLowerCase() === 'faab'

  const rosteredPlayerCount = rosterRows.reduce((total, row) => total + rosterPlayerIds(row.playerData).length, 0)
  const faabBy = new Map(rosterRows.map((r) => [r.platformUserId, r.faabRemaining]))

  /*
   * ⚠ `CURRENT_TEAMS` EXCLUDES A FRANCHISE THAT LEFT THE PROVIDER. Reconciliation now archives one
   * that carries history rather than deleting it, so without this the standings list would keep
   * showing a team nobody manages, ranked among the live ones. `isOrphan` below does NOT do this
   * job — it is selected to LABEL an empty seat, not to exclude a departed one.
   */
  const teams = await teamsRead

  const yours = teams.find((t) => t.claimedByUserId === userId) ?? null

  /*
   * Commissioner status decides whether the hub preview exists at all.
   *
   * NOT `lib/commissioner/permissions.ts`. That family gates on `League.userId`
   * alone, which 403s every CO-commissioner — exactly the people this panel is
   * for. The team's own flags are the complete answer and are already loaded.
   */
  const viewerIsCommissioner = Boolean(yours?.isCommissioner || yours?.isCoCommissioner)

  /*
   * Who is inactive — THE SAME JUDGEMENT THE COMMISSIONER HUB SHOWS (`memberActivityFromReads`),
   * so this card and the hub it opens cannot disagree.
   *
   * 🛑 THIS USED `getLeagueManagerHealth`, WHICH JUDGES BY `Roster.updatedAt`. On an imported
   * league the sync rewrites every roster row on each pass (production 2026-09-16: 12 rows within
   * 130ms), so every manager read active and the only "inactive" rows were leftover roster rows
   * with no team behind them. An imported league is now judged by its moves, and a league whose
   * sync has stopped is not judged at all.
   */
  const hubHref = `/core/commissioner?league=${encodeURIComponent(league.id)}`
  const activityNow = new Date()
  const nativeLeague = resolveWriteAuthority(league) === 'NATIVE'
  const activityStale = viewerIsCommissioner
    ? staleActivityReason({ native: nativeLeague, lastSyncedAt: league.lastSyncedAt, now: activityNow })
    : null
  const memberActivity =
    viewerIsCommissioner && !activityStale
      ? memberActivityFromReads(
          await readMemberActivityInputs(league.id, nativeLeague),
          teams,
          activityNow,
          MANAGER_INACTIVE_AFTER_DAYS,
        )
      : null

  /*
   * Did this league draft, whatever we captured of the board? Populated rosters
   * are the evidence. Without this, a league with full rosters on screen was
   * told "no draft has been set up".
   */
  const draftedAlready = rosteredPlayerCount > 0

  // A league whose teams all sit at 0-0 has been imported but never had results
  // read. Showing that as a standings table would present "everyone is 0-0" as a
  // finding rather than as an absence.
  const anyResults = teams.some((t) => t.wins > 0 || t.losses > 0 || t.ties > 0 || t.pointsFor > 0)

  /*
   * ⚠ STANDINGS AND THE POWER BOARD READ DIFFERENT TABLES, and only one of them
   * was being consulted. `LeagueTeam.wins/losses` comes from the import and sits
   * at 0-0 for plenty of leagues that have absolutely been played; the power
   * board derives its records from `WeeklyMatchup`, week by week. So the panel
   * said "no results read yet" while a full record for every team sat one
   * section above it.
   *
   * The import's own numbers still win when it has them — they are the
   * platform's official record, including any commissioner correction we would
   * never see in the weekly rows. This is only a fallback.
   */
  const standingsFromPowerBoard: LeagueStanding[] | null =
    !anyResults && powerBoard
      ? powerBoard.rows.map((r) => ({
          teamId: String(r.rosterId),
          teamName: r.teamName ?? r.managerName ?? `Roster ${r.rosterId}`,
          ownerName: r.managerName ?? '',
          wins: r.wins,
          losses: r.losses,
          ties: r.ties,
          pointsFor: r.pointsFor,
          rank: r.powerRank,
          // rosterIdsMatch, not a raw string ===: an MFL `externalId` ("0001") no longer
          // equals `String(r.rosterId)` ("1") once it has been through the Int column —
          // see rosterIdMatch.ts. `yours.externalId` is already numeric-normalized
          // elsewhere in this file (see `yourRosterId` below); this is the one spot
          // that had not been.
          isYou: rosterIdsMatch(yours?.externalId, r.rosterId),
          /*
           * The power board is keyed on roster id and carries no owner id, so
           * FAAB cannot be joined on this path. Null is the honest answer —
           * better than joining on a key that means something else.
           */
          faabRemaining: null,
        }))
      : null

  const standings: SectionState<LeagueStanding[]> =
    teams.length === 0
      ? { available: false, reason: 'no teams imported for this league' }
      : !anyResults && standingsFromPowerBoard && standingsFromPowerBoard.length > 0
        ? { available: true, data: standingsFromPowerBoard }
        : !anyResults
        ? preSeason
          ? { available: false, reason: 'no standings until the season starts — this league has not drafted' }
          : { available: false, reason: 'teams imported but no results read yet — every record is 0-0' }
        : {
            available: true,
            data: teams.map((t) => ({
              teamId: t.id,
              teamName: t.teamName,
              ownerName: t.ownerName,
              wins: t.wins,
              losses: t.losses,
              ties: t.ties,
              pointsFor: t.pointsFor,
              rank: t.currentRank,
              isYou: t.id === yours?.id,
              faabRemaining: faabEnabled && t.platformUserId ? faabBy.get(t.platformUserId) ?? null : null,
            })),
          }

  const yourTeam: SectionState<{ teamName: string; record: string; rank: number | null; pointsFor: number }> =
    yours == null
      ? { available: false, reason: 'we cannot tell which team is yours in this league yet' }
      : // Same test the standings block uses. Without it the header printed a
        // confident "0-0" directly above a panel saying no results had been read
        // — the screen contradicting itself, and "0-0" reading as a real record
        // rather than as the absence of one.
        !anyResults
        ? { available: false, reason: 'no results read for this league yet' }
        : {
          available: true,
          data: {
            teamName: yours.teamName,
            record: recordOf(yours),
            rank: yours.currentRank,
            pointsFor: yours.pointsFor,
          },
        }

  const age = describeAge('roster', league.updatedAt)

  /*
   * Current week comes from the ingested schedule, not from the League row —
   * which has no week column — and not from the calendar, which cannot know a
   * league's own week numbering.
   *
   * This is the first real consumer of the TheSportsDB games ingest: find the
   * next game for this sport and season that has not kicked off, and take its
   * week. If the sport's schedule was never ingested, currentWeek stays null and
   * the timeline reports itself unavailable rather than guessing.
   */
  /*
   * ⚠ THIS ASKED THE NFL CALENDAR A QUESTION ONLY THE LEAGUE CAN ANSWER.
   *
   * It used to take the next `SportsGame` kickoff, with no `seasonType` filter,
   * and render that row's `week` as the fantasy week. On 2026-08-24 the next
   * NFL fixture was PRESEASON week 3, so the header said "You are here · week 3"
   * for a season that had not kicked off. The number was real; it was a
   * preseason round number wearing a fantasy week's clothes.
   *
   * A real-world kickoff cannot answer this in principle — it knows nothing
   * about this league. Sleeper's own `leg` does, and is read first. The matchup
   * rows are the fallback, resolved as the earliest week still holding an
   * unscored row (sync bootstraps all 18 weeks at 0-0, so `max(week)` returns
   * 18 in August).
   */
  /*
   * Which weeks this league plays, and which one to show.
   *
   * The picker is offered only when we know the season's length from the
   * league's own settings. Offering 1..18 to a 14-week league would invite
   * someone to select a week that does not exist and read the empty result as
   * broken ingestion.
   */
  const seasonWeeks = regularSeasonWeeks(league.settings)
  // Include reached postseason weeks so selecting a prior week can always return to today.
  const weekOptions =
    seasonWeeks != null && seasonWeeks > 0 && seasonWeeks <= 30
      ? Array.from({ length: seasonWeeks }, (_, i) => i + 1)
      : null
  if (weekOptions && currentWeek && currentWeek <= 30 && isDynastyLeague(league)) {
    for (let week = weekOptions.length + 1; week <= currentWeek; week++) weekOptions.push(week)
  }

  const viewWeek =
    requestedWeek != null && weekOptions != null && weekOptions.includes(requestedWeek)
      ? requestedWeek
      : currentWeek

  /*
   * The whole league's games. Scoped to the week the LEAGUE is in, not the NFL
   * calendar's — see the currentWeek note above — unless the viewer picked
   * another one.
   */
  const boardRead =
    viewWeek != null && league.season != null
      ? timer.time('scoreboard', latestProjectionWeek().catch(() => null).then(async (projectionWeek) => getLeagueScoreboard({
          afIntelligence: await viewerHasAfIntelligence(userId),
          leagueId: league.id,
          platformLeagueId: league.platformLeagueId,
          seasonYear: league.season as number,
          week: viewWeek,
          sportWeek: storedFantraxSportWeek(league, league.season as number, viewWeek),
          yourRosterId: yours?.externalId ?? null,
          scoringSettings: extractScoringSettings(league.settings),
          projectionWeek,
        })).catch(() => null))
      : Promise.resolve(null)

  /*
   * The redraft "season race" deck (lib/core-app/redraftLeagueHome.ts), for an imported league whose
   * STORED data positively says redraft (lib/league-media/redraftIdentity.ts). Everything it shows is
   * already read above except the recap's week, which is the same WeeklyMatchup read as `board` for
   * the week before the current one — skipped when `board` already is that week. Null for every other
   * league, which renders exactly as before.
   */
  const redraftIdentity = resolveRedraftIdentity({
    platform: league.platform,
    sport: league.sport,
    leagueType: league.leagueType,
    leagueVariant: league.leagueVariant,
    isDynasty: league.isDynasty,
    bestBallMode: league.bestBallMode,
    guillotineMode: league.guillotineMode,
    settings: league.settings,
  })
  const lastWeek = currentWeek != null && currentWeek > 1 ? currentWeek - 1 : null
  // "Last week's recap" waits for last week's scores to be final rather than recapping half of it.
  const recapWeek = lastWeek != null && finalBefore != null && lastWeek < finalBefore ? lastWeek : null
  const recapBoard = async () =>
    getLeagueScoreboard({
      afIntelligence: await viewerHasAfIntelligence(userId),
      leagueId: league.id,
      platformLeagueId: league.platformLeagueId,
      seasonYear: league.season as number,
      week: recapWeek as number,
      yourRosterId: yours?.externalId ?? null,
      scoringSettings: extractScoringSettings(league.settings),
      projectionWeek: null,
    }).catch(() => null)
  // Same rule as before — reuse `board` when it already IS last week — but when it is not, the
  // recap read no longer waits for this week's board to finish first.
  const lastWeekBoardRead =
    redraftIdentity && !preSeason && recapWeek != null && league.season != null
      ? viewWeek === recapWeek
        ? boardRead.then((b) => (b?.week === recapWeek ? b : recapBoard()))
        : timer.time('recapScoreboard', recapBoard())
      : Promise.resolve(null)
  const board = await boardRead
  const mirror = board && league.platform?.toLowerCase() === 'sleeper' &&
    league.sport?.toUpperCase() === 'NFL' && hasPirateSurface(league) ? board : null
  const starterRead = mirror && !mirror.allUnplayed && league.platformLeagueId &&
    (currentWeek == null || mirror.week <= currentWeek)
    ? readPirateStarters(league.platformLeagueId, mirror.seasonYear, mirror.week).catch(() => new Map())
    : null
  const lastWeekBoard = await lastWeekBoardRead
  const redraft = redraftIdentity
    ? buildRedraftHomeDeck({
        identity: redraftIdentity,
        settings: league.settings,
        currentWeek,
        finalBefore,
        stage,
        preSeason,
        standings: standings.available ? standings.data : null,
        board,
        lastWeekBoard,
      })
    : null

  const dynasty = usesDynastyBackground({
    isDynasty: league.isDynasty,
    leagueType: league.leagueType,
    leagueVariant: league.leagueVariant,
    guillotineMode: league.guillotineMode,
  })
    ? await loadDynastyHomeDeck({
        league,
        rosterRows,
        yours,
        userId,
        stage,
        draftRow: draftSummaryRead.then(([all]) => all?.rows?.[0] ?? null).catch(() => null),
      }).catch(() => null)
    : null

  // One league through the shared aggregator — three set-based queries, and the
  // same status vocabulary handling (including `complete` vs `completed`).
  const [draftAll, importedDrafts] = await draftSummaryRead
  const draftRow = draftAll?.rows?.[0] ?? null
  const importedDraft = importedDrafts?.[0]

  /*
   * Both of these were previously hardcoded as unavailable with reasons that were
   * not true. Reusing the SAME resolvers the other screens use, rather than a
   * second query, so two surfaces cannot disagree about one league's matchup.
   */
  const [matchupData, rivalData, pairing] = await Promise.all([
    matchupRead,
    rivalRead,
    /*
     * ⚠ NOT GATED ON `preSeason`, UNLIKE THE TWO ABOVE. A franchise pairing is a
     * fact about the leagues, not about the week — and a C2C pair is at its most
     * useful precisely before the season, when the college half is drafting and
     * the pro half has nothing to show. Gating it would hide the feature during
     * the only window this user has actually been looking at it.
     */
    pairingRead,
  ])

  const resolvedMatchup: LeagueHomeData['matchup'] = preSeason
    ? { available: false, reason: 'no matchups yet \u2014 this league has not drafted' }
    : matchupData?.sides.available && matchupData.week.available
      ? {
          available: true,
          data: {
            week: matchupData.week.data.week,
            season: matchupData.week.data.season,
            you: {
              name: matchupData.sides.data.you.teamName,
              points: matchupData.sides.data.you.points,
            },
            opponent: {
              name: matchupData.sides.data.opponent.teamName,
              points: matchupData.sides.data.opponent.points,
            },
            /*
             * Carried only when the engine actually produced one. A matchup whose
             * lineups could not both be priced shows scores and NO percentage,
             * rather than a hedged one — a hedged probability still reads as a
             * probability.
             */
            winProbability: matchupData.winProbability.available
              ? {
                  pWin: matchupData.winProbability.data.pWin,
                  detail: matchupData.winProbability.data.detail,
                  confidence: matchupData.winProbability.data.confidence,
                }
              : null,
          },
        }
      : {
          available: false,
          // The resolver's OWN reason, not a blanket claim about ingestion.
          reason:
            (matchupData && !matchupData.sides.available ? matchupData.sides.reason : null) ??
            'no weekly result is stored for this league yet',
        }

  const resolvedRivalry: LeagueHomeData['rivalry'] = preSeason
    ? { available: false, reason: 'no head-to-head yet \u2014 this league has not drafted' }
    : rivalData?.available
      ? {
          available: true,
          data: leagueRivalRows(rivalData.data.rows),
        }
      : {
          available: false,
          reason: rivalData?.reason ?? 'no scored weeks are stored for this league yet',
        }

  const pirateMirror = mirror ? buildPirateMirror({
    board: mirror, seats: teams, mine: yours?.externalId ?? null, current: currentWeek,
    weeks: weekOptions ?? [], starters: await starterRead ?? new Map(), syncedAt: mirror.syncedAt ?? null,
  }) : null
  /** Newest first. `emptyReason` is only said when there is nothing to list. */
  const buzzOf = (trades: ReturnType<typeof buzzRowsOf>, emptyReason: string): LeagueHomeData['buzz'] => {
    const merged = [...trades, ...activityRows].sort((a, b) => {
      const at = a.at?.getTime() ?? 0
      const bt = b.at?.getTime() ?? 0
      return bt - at
    })
    if (merged.length > 0) return { available: true, data: merged.slice(0, 10) }
    return { available: false, reason: emptyReason }
  }
  timer.done({ platform: String(league.platform ?? ''), preSeason })
  return {
    pirateMirror,
    redraft,
    dynasty,
    stage,
    preSeason,
    teamDirectory: teams.map((team) => ({
      id: team.id,
      name: team.teamName,
      ownerName: team.ownerName,
      isYou: team.id === yours?.id,
    })),
    rosteredPlayerCount,
    pairing,
    calendar: leagueCalendar(league.settings),
    league: {
      id: league.id,
      variant: league.leagueVariant,
      name: leagueDisplayName(league.name),
      platform: String(league.platform ?? 'manual').toLowerCase(),
      canRemoveImported: league.userId === userId || isImportedPlatform(league.platform),
      isDynasty: Boolean(league.isDynasty),
      format: league.leagueType ?? null,
      formatFaqHref: leagueFormatFaqHref(league),
      sport: String(league.sport ?? 'NFL'),
      season: league.season ?? null,
      currentWeek,
    },
    /* Derived, never stored twice: the banner and the nav gating both read this one
       function so the sentence and the tabs cannot disagree. */
    importCoverage: resolveImportCoverageSummary({
      settings: league.settings,
      platform: league.platform,
    }),
    yourTeam,
    weekPicker:
      weekOptions != null && viewWeek != null
        ? {
            weeks: weekOptions,
            selected: viewWeek,
            current: currentWeek,
            isFuture: currentWeek != null && viewWeek > currentWeek,
          }
        : null,
    standings,
    faabEnabled,
    /*
     * The timeline marks "you are here" against a week number. Before a draft there is no
     * meaningful week, and the League.lifecycleState default of in_season is exactly what
     * made an undrafted league render as WEEK 2. Withheld rather than pointed at a week
     * the league has not reached.
     */
    /*
     * ⚠ NO LONGER WITHHELD IN THE PRESEASON, AND NO LONGER INVENTED.
     *
     * The old builder fell back to a hardcoded playoff week 15 and a
     * championship at +2 whenever the league had no playoff start on file, so a
     * league that trades all season, or has no bracket at all, was shown a
     * typical 12-team redraft calendar as if it were its own. It also hid
     * itself entirely before the draft — which is exactly when a manager most
     * wants to see the draft and preseason ahead of them.
     *
     * `buildSeasonTimeline` reads the league's own settings, omits any phase
     * whose setting is absent, and reshapes for leagues with no playoffs.
     */
    timeline: (() => {
      const t = buildSeasonTimeline({
        settings: league.settings,
        currentWeek,
        status: league.status,
        variant: league.leagueType,
        guillotineMode: league.guillotineMode,
      })
      return { available: true as const, data: t.phases }
    })(),
    matchup: resolvedMatchup,
    powerBoard: powerBoard
      ? { available: true, data: powerBoard }
      : {
          available: false,
          reason: 'no week has been scored yet, so there is nothing to rank on',
        },
    scoreboard: board
      ? { available: true, data: board }
      : {
          available: false,
          reason:
            currentWeek == null
              ? 'we cannot tell which week this league is in yet'
              : `no week ${currentWeek} matchups are on file for this league`,
        },
    /*
     * ⚠ THIS REASON WAS STALE. It said "pick inventory and lottery odds are not
     * ingested", which is true of the handoff's LOTTERY ODDS and false of the
     * draft itself: DraftSession and DraftPick are populated and already feed
     * Draft Season HQ on the all-leagues dashboard. Reusing that aggregator for
     * one league rather than writing a second query, so the two surfaces cannot
     * disagree about the same draft.
     */
    draftHq: draftRow
      ? {
          available: true,
          data: {
            // A live draft goes straight to the room; Draft HQ is the planning screen.
            href: draftRow.phase === 'live' ? draftRoomHref(league.id) : `/core/draft-hq?league=${league.id}`,
            linkLabel:
              draftRow.phase === 'done'
                ? 'Open the draft board'
                : draftRow.phase === 'live'
                  ? 'Go to the draft room'
                  : 'Open Draft HQ',
            headline:
              draftRow.phase === 'unknown'
                ? draftRow.rawStatus
                : draftRow.phase === 'live'
                  ? 'Draft is live'
                  : draftRow.phase === 'done'
                    ? // The season is the useful half. "Draft complete" on a
                      // dynasty league says nothing about WHICH draft.
                      `${league.season ?? ''} draft has ended`.trim()
                    : 'Draft not started',
            detail: [
              draftRow.teamCount != null ? `${draftRow.teamCount} teams` : null,
              draftRow.rounds != null ? `${draftRow.rounds} rounds` : null,
              draftRow.draftType,
              draftRow.picksMade != null
                ? `${draftRow.picksMade} ${draftRow.picksMade === 1 ? 'pick' : 'picks'} recorded`
                : null,
              // Pick inventory and lottery odds genuinely are not ingested — the
              // part of the old reason that was right, kept.
            ]
              .filter(Boolean)
              .join(' · '),
          },
        }
      : importedDraft && importedDraft._count._all > 0
        ? {
            available: true,
            data: {
              headline: `${importedDraft.season} imported draft`,
              detail: `${importedDraft._count._all} picks on file${importedDraft._max.round != null ? ` · ${importedDraft._max.round} rounds` : ''}`,
              href: `/core/draft-hq?league=${encodeURIComponent(league.id)}`,
              linkLabel: 'Open the draft board',
            },
          }
        : draftedAlready
          ? {
              // Populated rosters do not prove which season's draft is on file.
              available: true,
              data: {
                headline: 'Rosters are populated',
                detail: 'Rosters are populated. Open Draft HQ to check the draft history on file.',
                href: `/core/draft-hq?league=${encodeURIComponent(league.id)}`,
                linkLabel: 'Open Draft HQ',
              },
            }
          : { available: false, reason: 'no draft on file for this league' },
    /*
     * THE OLD REASON WAS FALSE AND THE PANEL WAS PERMANENTLY BLANK. It claimed
     * commissioner tasks are not ingested for imported leagues. League health
     * and manager activity are both real, both work on imported leagues, and
     * nothing was reading either.
     *
     * This is a PREVIEW, deliberately: the two facts a commissioner would open
     * the app for — is anybody checked out, and who — plus a way through to the
     * full surface. Anything more belongs behind that link.
     */
    commissioner: !viewerIsCommissioner
      ? {
          available: false,
          reason: 'the commissioner hub is visible to this league\u2019s commissioner and co-commissioners',
        }
      : memberActivity && memberActivity.available
        ? {
            available: true,
            data: {
              inactiveCount: memberActivity.data.inactive,
              atRiskCount: nativeLeague
                ? memberActivity.data.rows.filter((r) => r.status === 'at_risk').length
                : null,
              totalManagers: memberActivity.data.total,
              /*
               * Named, not counted. "3 inactive" is a statistic; three names is
               * something a commissioner can act on this afternoon.
               */
              inactiveNames: memberActivity.data.rows
                .filter((r) => r.status === 'inactive')
                .map((r) => r.name)
                .slice(0, 4),
              basis: memberActivity.data.basis,
              /*
               * The per-league Commissioner Hub in /core, the same page the left nav's
               * "Commissioner" opens for this league. This used to open
               * `/league/<id>/intelligence`, so one league had two commissioner doors
               * leading to two different pages, and that page shows its console only to
               * `League.userId`: the co-commissioners this card is for got the page
               * without the console. The hub admits both roles and links to that page
               * as one of its areas.
               */
              href: hubHref,
            },
          }
        : {
            // Never zeroes for a league nobody could judge: the reason, and the way to the hub.
            available: false,
            reason:
              activityStale ??
              (memberActivity && !memberActivity.available
                ? memberActivity.reason
                : 'League activity couldn’t be read just now.'),
            href: hubHref,
          },
    rivalry: resolvedRivalry,
    /*
     * ⚠ THIS WAS HARD-CODED UNAVAILABLE, AND ITS STATED REASON WAS FALSE:
     * "league transactions are not ingested for this platform yet". They are.
     * The trade-grade sweep resolves both sides of every trade in every
     * imported Sleeper league every 30 minutes and caches the result; this
     * screen simply never looked. The remaining honest gap is narrower and now
     * says so — waivers and roster moves are not read, only completed trades.
     */
    /*
     * ⚠ THE OLD REASON WAS FALSE. It said "waivers and roster moves are not
     * read". They are — `decision_os_imported_activity` carries completed
     * Sleeper waivers, free-agent moves and trades, league-wide, refreshed
     * daily. A panel that blames the data for a query nobody wrote is worse
     * than an empty panel, because it stops anyone looking again.
     *
     * Trades keep their valuations from the grade sweep; waivers and roster
     * moves come from the activity feed. Newest first, both merged.
     */
    buzz: buzzOf([], 'Checking for recent trades…'),
    // A failed check keeps the waivers and says the trades are unknown (`tradesUnknown`). It is never "no trades".
    buzzWithTrades: recentTradesRead.then(
      (recentTrades) => buzzOf(
        buzzRowsOf(recentTrades),
        preSeason
          ? 'no league activity yet — trades and waivers start after the draft'
          : 'nothing has moved in this league recently — no completed trades, waivers or roster moves on file',
      ),
    ).catch(() => {
      const rest = buzzOf([], 'recent trades could not be checked just now')
      return rest.available ? { ...rest, tradesUnknown: true } : rest
    }),
    syncAge: { label: age.label, stale: age.stale },
  }
}

/**
 * The Dynasty Era deck's reads (lib/core-app/dynastyLeagueHome.ts). Every read is best-effort and only
 * empties its own block: the history (rafters + first season), the outlook (future picks + starter
 * ages, the SAME loader My Team uses), and the taxi count off the roster already read above.
 *
 * ⚠ AGES ONLY FOR SLEEPER-ID ROSTERS. `SportsPlayer.age` is keyed by Sleeper id. A Sleeper import and a
 * native league store Sleeper ids on the roster; ESPN, Yahoo, MFL, Fantrax and Fleaflicker store their
 * own ids, and a numeric id from one namespace can equal a different player's Sleeper id — so for those
 * the age block is left empty rather than risk another player's age.
 */
async function loadDynastyHomeDeck(args: {
  league: {
    id: string
    platform: string | null
    sport: string | null
    season: number | null
    status: string | null
    leagueType: string | null
    isDynasty: boolean | null
    settings: unknown
    createdAt: Date | null
    taxiSlots: number | null
  }
  rosterRows: Array<{ platformUserId: string; playerData: unknown }>
  yours: { platformUserId: string | null; externalId: string | null } | null
  userId: string
  /** `resolveLeagueStage(league)`, computed once above. */
  stage: string | null
  /** This league's Draft HQ row (the read already in flight above), for a live / waiting rookie draft. */
  draftRow: Promise<{ phase: string; modeLabel: string | null } | null>
  now?: Date
}): Promise<DynastyHomeDeck> {
  const { league } = args
  const candidates = args.yours ? myRosterCandidates(args.yours, args.userId) : []
  const mine =
    candidates.map((id) => args.rosterRows.find((r) => r.platformUserId === id)).find((r) => r != null) ?? null
  const platform = String(league.platform ?? '').trim().toLowerCase()
  const sleeperIds = platform === 'sleeper' || isNativePlatform(league.platform)
  const starterIds = mine && sleeperIds ? starterIdsOf(mine.playerData) : []
  const rosterIds = mine && sleeperIds ? rosterPlayerIds(mine.playerData) : []

  const sportRaw = String(league.sport ?? '').trim()
  const positions = rosterIds.length
    ? await prisma.sportsPlayer
        .findMany({
          where: {
            sleeperId: { in: rosterIds },
            ...(sportRaw ? { sport: { in: [...new Set([sportRaw, sportRaw.toUpperCase(), sportRaw.toLowerCase()])] } } : {}),
          },
          select: { sleeperId: true, position: true },
          orderBy: { updatedAt: 'desc' },
        })
        .catch(() => [] as Array<{ sleeperId: string | null; position: string | null }>)
    : []
  const positionOf = new Map<string, string | null>()
  for (const row of positions) if (row.sleeperId && !positionOf.has(row.sleeperId)) positionOf.set(row.sleeperId, row.position)
  const asPlayer = (id: string) => ({ sleeperId: id, name: id, position: positionOf.get(id) ?? null })

  const [history, outlook] = await Promise.all([
    loadChampionHistory(league.id, args.userId, league.season).catch(() => ({ rafters: null, firstSeason: null })),
    args.yours
      ? loadDynastyOutlook({
          league: {
            id: league.id,
            platform: league.platform,
            leagueType: league.leagueType,
            isDynasty: league.isDynasty,
            season: league.season,
            status: league.status,
            sport: league.sport,
          },
          teamExternalId: args.yours.externalId,
          rosterCandidates: candidates,
          starters: starterIds.map(asPlayer),
          roster: rosterIds.map(asPlayer),
        }).catch(() => null)
      : Promise.resolve(null),
  ])

  const offseason = await loadDynastyOffseasonInput({
    league,
    stage: args.stage,
    firstSeasonOnFile: history.firstSeason,
    draftRow: args.draftRow,
    now: args.now ?? new Date(),
  }).catch(() => null)

  return buildDynastyHomeDeck({
    league: { season: league.season, sport: league.sport, createdAt: league.createdAt, settings: league.settings, platform: league.platform },
    firstSeasonOnFile: history.firstSeason,
    rafters: history.rafters,
    outlook,
    taxi: mine ? { count: taxiIdsOf(mine.playerData).length, slots: Math.max(0, Number(league.taxiSlots ?? 0) || 0) } : null,
    offseason,
  })
}

/**
 * The offseason state's reads — ONLY for a league between seasons, so an in-season Home pays no extra
 * query and its deck is built exactly as before. Every value is a stored row or setting; nothing is
 * derived from a sport's usual calendar:
 *
 *   rookie draft   League.settings draft_start / draftStartTime / draft_date (leagueCalendar), else
 *                  LeagueSettings.draftDateUtc; live / waiting from this league's Draft HQ row when that
 *                  row is a rookie draft. The builder drops a start already past (an earlier draft's).
 *   keeper         the open KeeperSelectionSession's deadline, else League.settings keeper_deadline_at.
 *   rollover       RedraftSeason `setup` for the next season — when it was created (native leagues).
 *   kickoff        the next season's first regular-season SportsGame on file, when one is stored.
 *
 * No contract-deadline read: no column or setting stores one for a league.
 */
async function loadDynastyOffseasonInput(args: {
  league: { id: string; sport: string | null; season: number | null; settings: unknown }
  stage: string | null
  firstSeasonOnFile: number | null
  draftRow: Promise<{ phase: string; modeLabel: string | null } | null>
  now: Date
}): Promise<DynastyOffseasonInput | null> {
  const { league, stage, now } = args
  const season = league.season
  if (season == null || !Number.isInteger(season)) return null
  const over = isSeasonOverStage(stage)
  const rolled = isPreDraftOrDrafting({ status: stage }) && args.firstSeasonOnFile != null && args.firstSeasonOnFile < season
  if (!over && !rolled) return null
  /*
   * 🛑 A NATIVE DYNASTY LEAGUE'S YEAR HAS ALREADY MOVED ON WHEN ITS SEASON ENDS. The championship creates next
   * season's `setup` shell, which sets `League.season` to the next year, while the league's status still reads
   * "complete". Reading `season` as the season just played put the card a year ahead ("Year 2 complete" the day
   * Year 1 ended), lost the champion and looked up the wrong rollover and kickoff (dynasty walkthrough,
   * 2026-12-01). The shell is the stored fact that says which year is next.
   */
  const shellForSeason = over
    ? await prisma.redraftSeason
        .findFirst({ where: { leagueId: league.id, status: 'setup', season }, select: { id: true } })
        .catch(() => null)
    : null
  const completedSeason = over ? (shellForSeason ? season - 1 : season) : season - 1
  const nextSeason = completedSeason + 1

  const settingsEvents = leagueCalendar(league.settings)
  const fromSettings = (key: string) => {
    const at = settingsEvents.find((e) => e.key === key)?.at
    return at ? new Date(at) : null
  }
  const sportRaw = String(league.sport ?? '').trim()
  const sports = sportRaw ? [...new Set([sportRaw, sportRaw.toUpperCase(), sportRaw.toLowerCase()])] : []

  const [row, leagueSettings, keeperSession, setupSeason, firstGame] = await Promise.all([
    args.draftRow.catch(() => null),
    prisma.leagueSettings.findUnique({ where: { leagueId: league.id }, select: { draftDateUtc: true } }).catch(() => null),
    prisma.keeperSelectionSession
      .findFirst({ where: { leagueId: league.id, status: 'open', deadline: { gt: now } }, orderBy: { deadline: 'asc' }, select: { deadline: true } })
      .catch(() => null),
    prisma.redraftSeason
      .findFirst({ where: { leagueId: league.id, status: 'setup', season: nextSeason }, select: { createdAt: true } })
      .catch(() => null),
    sports.length
      ? prisma.sportsGame
          .findFirst({
            where: { sport: { in: sports }, season: nextSeason, seasonType: 'regular', startTime: { gt: now } },
            orderBy: { startTime: 'asc' },
            select: { startTime: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
  ])
  const rookieRow = row && String(row.modeLabel ?? '').toLowerCase() === 'rookie' ? row : null
  return {
    stage,
    now,
    draftAt: fromSettings('draft') ?? leagueSettings?.draftDateUtc ?? null,
    draftLive: rookieRow?.phase === 'live',
    draftScheduled: rookieRow?.phase === 'upcoming',
    keeperDeadlineAt: keeperSession?.deadline ?? fromSettings('keeper'),
    rolledOverAt: setupSeason?.createdAt ?? null,
    nextSeasonStartAt: firstGame?.startTime ?? null,
    completedSeason,
  }
}
