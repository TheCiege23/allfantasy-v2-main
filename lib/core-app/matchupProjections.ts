import 'server-only'

import { prisma } from '@/lib/prisma'
import { sleeperLookupId, withTeamDefenseIds } from './rosterIdCrosswalk'
import { lineupCrosswalkToSleeperIds, lineupRegistryNames, type LineupRegistryName } from './lineupCrosswalk'
import { readRegistryInjuryStatus, registryStatusKey } from './registryInjuryStatus'
import { taxiIdsOf } from './dynastyLeagueHome'
import { isDailyFormSport } from '@/lib/projections/dailySportForm'
import { readImportedRosterMetadata } from '@/lib/league-import/importedPlayerMetadata'
import { isAtRisk, isRuledOut } from './injuryStatus'
import { namesBySleeperId, readInjuryStatusById } from './injuryStatusById'
import { getByeWeeks } from './byeWeeks'
import { loadLeaguePlayerMetrics } from '@/lib/af-projections/leaguePlayerMetrics'
import { composePlayerIdentities } from './playerIdentityCompose'
import {
  extractScoringSettings,
  hasScoringRules,
  NO_LEAGUE_SCORING_REASON,
} from '@/lib/projections/leagueScoring'
import type { MatchupPlayer } from '@/lib/projections/winProbability'
import {
  EMPTY_SLOT,
  forecastMatchup,
  UNATTRIBUTED_REASON,
  type ForecastSide,
} from './matchupForecast'
import type { StarterGameState } from './matchupGameState'
import { isBestBallSettings } from './lineupMode'
import { startingSlotTemplate } from './rosterSlots'
import { displayPosition } from './positionLabels'
import type { RenderTimer } from './renderTiming'

/**
 * Turns stored rosters + projections into the numbers the Matchup screen was
 * withholding.
 *
 * ⚠ THESE SECTIONS WERE MARKED "NOT INGESTED" AND THAT WAS WRONG. The resolver
 * was written when fantasy_projections was empty and never revisited; 994 rows
 * exist for 2026 wk1, keyed by Sleeper id, and roster starters are Sleeper ids
 * too — a sampled lineup matched 10 of 10. The data was there the whole time and
 * the screen said we did not have it, which is its own kind of lie.
 */

/** A starter who is certain to score nothing this week, and why. */
export type Unavailable = 'out' | 'bye'

/** Starters as stored, plus the projections we can price them with. */
export type SideProjection = {
  starters: MatchupPlayer[]
  /** Starters we could not price — surfaced, never silently treated as zero. */
  unprojected: number
  projectedRemaining: number
  /**
   * EVERY starter, in the order the platform stores the lineup, priced or not.
   *
   * ⚠ THIS IS NOT `starters` WITH NULLS. `starters` is the priced subset the win
   * probability model consumes and it must stay that way — a player carried into
   * the model at zero reads as "certain to score nothing" rather than "unknown".
   * The slot-by-slot view has the opposite requirement: a starter we cannot
   * price still occupies a slot, and dropping him would silently shorten one
   * side's lineup against the other's.
   *
   * `null` here means unpriced. It never means zero.
   *
   * `unavailable` says WHY a starter is a priced 0 — ruled out, or his club is off this week — so
   * the board can print the reason beside the number instead of a bare 0.0.
   */
  lineup: Array<{
    playerId: string
    projected: number | null
    unavailable?: Unavailable | null
    /** AllFantasy's own engine for the same starter, carried into this league's rules. Display only. */
    afEngine?: number | null
  }>
  /**
   * The slot the PROVIDER recorded for each starter, keyed by roster id — ESPN's `lineupSlotId`
   * label, stored at import as `starter_slot_by_id`. Absent for a side read from a live lineup, and
   * for any roster imported before the field existed. The board places starters by it.
   */
  slotById?: Record<string, string> | null
}

/**
 * Both sides, priced under THIS league's own scoring — or not at all.
 *
 * ⚠ SAME STANCE AS playerImpact: REFUSE rather than fall back to the generic
 * full-PPR number. A standard projection silently substituted for a
 * league-specific one is indistinguishable from the real thing on screen, and
 * it is wrong in exactly the leagues that differ most from default. When
 * `leagueScoring` is unavailable the sides carry no priced starters, so a
 * caller that forgets to check still cannot leak a generic number.
 */
export type SideProjections = {
  you: SideProjection
  opponent: SideProjection
  leagueScoring: { available: true } | { available: false; reason: string }
  /** Starters with no Sleeper id, named by our registry (`lineupRegistryNames`), by roster id. */
  registryNames?: ReadonlyMap<string, LineupRegistryName>
  /** Whoever the import could name, by roster id: the last word when neither Sleeper nor the registry knows him. */
  importedNames?: ReturnType<typeof readImportedRosterMetadata>
  /**
   * A starter's injury designation when it is an UNCERTAINTY — questionable, doubtful, day-to-day —
   * keyed by Sleeper id (`registryStatusKey` for a starter who has none). A designation of absence is already `unavailable: 'out'` on the lineup and
   * is not repeated here. Read in the same pass as the absences, so the two cannot disagree; the
   * board shows it as a Q / D tag beside the name. Absent (not empty) when nothing was read.
   */
  /** Who each side has parked on injured reserve and taxi, by the id the roster holds. */
  reserves?: { you: ParkedIds; opponent: ParkedIds }
  /** A parked player's current designation and reason, by the id the roster holds. */
  parkedStatus?: Record<string, { status: string; detail: string | null }>
  injuryDetails?: Record<string, string>
  outBySleeperId?: Record<string, string>
  atRiskBySleeperId?: Record<string, string>
  bestBall?: {
    slots: string[] | null
    you: BestBallCandidate[]
    opponent: BestBallCandidate[]
  }
}

export type ParkedIds = { ir: string[]; taxi: string[] }

export type BestBallCandidate = {
  playerId: string
  position: string | null
  projected: number | null
  unavailable: Unavailable | null
  inactive: boolean
}

/**
 * ⚠ SOME STARTERS ARE STORED AS A DESCRIPTOR, NOT AN ID. Real production values
 * include `"name:Lamar Jackson:QB:BAL"` and `"name:Philadelphia Defense:DEF:PHI"`
 * — a fallback the importer writes when it cannot resolve a player to a platform
 * id. They can never join to a projection, so they are counted as unprojected
 * rather than dropped: a lineup with three of these is a lineup we cannot price,
 * and the screen must say so.
 */
function isResolvableId(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.length > 0 && !raw.startsWith('name:')
}

function startersOf(playerData: unknown): string[] {
  if (!playerData || typeof playerData !== 'object') return []
  const s = (playerData as Record<string, unknown>).starters
  return Array.isArray(s) ? s.map(String) : []
}

function rosterList(playerData: unknown, key: string): string[] {
  if (!playerData || typeof playerData !== 'object') return []
  const value = (playerData as Record<string, unknown>)[key]
  // Keep unresolved `name:` entries in the FULL roster. Excluding one would let a
  // forecast claim complete coverage while silently omitting an eligible player.
  return Array.isArray(value) ? value.map(String).filter((id) => id && id !== '0') : []
}

/**
 * Load starters for two rosters and price them against this week's projections.
 *
 * Every starter comes back with `actualPoints: 0`; points already scored are applied
 * later from `LivePoints` (see `winProbabilityFor` / `projectedFinalFor`), where a
 * starter with no score row is treated as not yet played — the safe direction: a
 * player counted as still-to-come adds variance, whereas one wrongly counted as
 * final removes it and makes the model overconfident.
 */
export async function loadSideProjections(args: {
  leagueId: string
  season: number
  week: number
  yourPlatformUserId: string | null
  opponentPlatformUserId: string | null
  /**
   * The platform's live lineup for THIS week, per side, when the caller holds one (Sleeper — see
   * `loadMatchupSides`). A side left null is read from its stored `Roster` row, as before. Empty
   * slots must stay in place as `'0'`: the board pairs the two lineups by index.
   */
  liveLineups?: { you: readonly string[] | null; opponent: readonly string[] | null } | null
  /** The viewer's AF Intelligence: false prices both sides — and the win odds — without AF's learned factors. */
  afIntelligence?: boolean
  /** This league's stored rosters, when the caller has just read them, so the two sides are not read again. */
  rosters?: ReadonlyArray<{ platformUserId: string; playerData: unknown }>
  /** The screen's `[render-timing]` line, so a slow matchup says which of the reads below took the time. */
  timer?: RenderTimer
}): Promise<SideProjections | null> {
  const { leagueId, season, week } = args
  if (!args.yourPlatformUserId || !args.opponentPlatformUserId) return null
  const timed = <T>(label: string, read: Promise<T>): Promise<T> => (args.timer ? args.timer.time(label, read) : read)

  const bothSides = [args.yourPlatformUserId, args.opponentPlatformUserId]
  const rosters = args.rosters
    ? args.rosters.filter((r) => bothSides.includes(r.platformUserId))
    : await prisma.roster.findMany({
        where: { leagueId, platformUserId: { in: bothSides } },
        select: { platformUserId: true, playerData: true },
      })
  if (rosters.length < 2) return null

  // The league's own scoring rules — the SAME extraction playerImpact uses, so
  // the Matchup screen and the game-day screen cannot disagree about one
  // league's rules or one player's price.
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { settings: true, platform: true, sport: true, bestBallMode: true, leagueVariant: true },
  })
  const scoring = extractScoringSettings(league?.settings)
  const bestBall = league?.bestBallMode === true || league?.leagueVariant === 'best_ball' || isBestBallSettings(league?.settings)

  const byUser = new Map(rosters.map((r) => [r.platformUserId, startersOf(r.playerData)]))
  /*
   * 🛑 THE STORED ROW IS WHATEVER THE LAST SYNC WROTE. Both sides were read from it, so a lineup
   * set in Sleeper since then was invisible here: a benched starter kept his slot on the board, his
   * projection in the total and his weight in the win probability. The live lineup wins where the
   * caller has one; the stored row is the fallback, never the other way round.
   */
  const yourIds = args.liveLineups?.you ? [...args.liveLineups.you] : byUser.get(args.yourPlatformUserId) ?? []
  const oppIds = args.liveLineups?.opponent ? [...args.liveLineups.opponent] : byUser.get(args.opponentPlatformUserId) ?? []
  if (yourIds.length === 0 || oppIds.length === 0) return null

  const dataByUser = new Map(rosters.map((r) => [r.platformUserId, r.playerData]))
  const rosterPlayers = (key: string) => [...new Set(rosterList(dataByUser.get(key), 'players'))]
  const yourPlayers = bestBall ? rosterPlayers(args.yourPlatformUserId) : []
  const oppPlayers = bestBall ? rosterPlayers(args.opponentPlatformUserId) : []
  const rosterIds = [...yourIds, ...oppIds, ...yourPlayers, ...oppPlayers].filter(isResolvableId)
  /*
   * Injured reserve and taxi ride along on the same reads as the starters: the id crosswalk and the one
   * availability query. They are never priced, so they stay out of `rosterIds`. A player activated since
   * the last sync is in the live lineup and still parked in the stored row: the lineup wins.
   */
  const parked = (key: string, lineup: readonly string[]): ParkedIds => {
    const taxi = taxiIdsOf(dataByUser.get(key)).filter((id) => !lineup.includes(id))
    const reserve = [...new Set(rosterList(dataByUser.get(key), 'reserve'))]
    return { ir: reserve.filter((id) => !taxi.includes(id) && !lineup.includes(id)), taxi }
  }
  const reserves = { you: parked(args.yourPlatformUserId, yourIds), opponent: parked(args.opponentPlatformUserId, oppIds) }
  const parkedIds = [...reserves.you.ir, ...reserves.you.taxi, ...reserves.opponent.ir, ...reserves.opponent.taxi].filter(isResolvableId)

  /*
   * ⚠ `fantasyProjection.playerId` IS A SLEEPER ID, so an ESPN roster priced
   * nothing at all — every starter came back unprojected and the board showed a
   * column of em dashes beside names it could now read. Same cause as the
   * identity join in `matchup.ts`, and the same fix: translate through the
   * id-composed crosswalk before the lookup.
   *
   * ⚠ THE LINEUP KEEPS THE ROSTER'S OWN IDS. `matchup.ts` pairs slots and joins
   * live scores on the id the roster holds, and `league_player_weekly_scores` is
   * written with the platform's ids too — so only the projection lookup is
   * translated, and `lineup[].playerId` below stays exactly what came off the
   * roster.
   */
  const playerCrosswalk = await lineupCrosswalkToSleeperIds(
    String(league?.platform ?? ''),
    String(league?.sport ?? 'NFL'),
    [...rosterIds, ...parkedIds],
  ).catch(() => new Map<string, string>())
  /*
   * ⚠ AN ESPN D/ST IS `-16000 - proTeamId` (`-16002` is BUF) AND THE PLAYER CROSSWALK DOES NOT
   * CARRY IT, so the defence on every ESPN lineup was unpriced here. The id alone names the club, so
   * the rows are just the ids. NFL only — a defence is an NFL slot.
   */
  const sleeperIdByRosterId = String(league?.sport ?? 'NFL').toUpperCase() === 'NFL'
    ? withTeamDefenseIds(String(league?.platform ?? ''), playerCrosswalk, rosterIds.map((playerId) => ({ playerId })))
    : playerCrosswalk

  const leaguePlatform = String(league?.platform ?? '')
  const lookupOf = (id: string) => sleeperLookupId(leaguePlatform, id, sleeperIdByRosterId, league?.sport)
  const lookupIds = [...new Set(rosterIds.map(lookupOf).filter((x): x is string => x != null))]
  const readAvailability = () => timed('sideAvailability', readPlayerAvailability({
    sport: String(league?.sport ?? 'NFL'), season, week,
    sleeperIds: [...new Set([...lookupIds, ...parkedIds.map(lookupOf).filter((x): x is string => x != null)])],
  }))
  /*
   * Who is out is read BESIDE the prices (2026-12-26), where the league's rules already say it will be needed; the
   * rare league with no rules of its own still waits to hear whether anything was priced. It never rejects.
   */
  const availabilityRead = hasScoringRules(scoring) ? readAvailability() : null
  /*
   * 🛑 `rosterOnly`: PRICING ~40 PLAYERS SCORED AND RANKED ABOUT 1,900, for every matchup, on the web server's only
   * thread (2026-12-26). The season is scored for its ranks, and nothing here reads one; each player's own number is
   * the same either way. The rail's boards have asked this way since 2026-12-25 (`leagueRosterWeek.ts`).
   */
  const metrics = await timed('sidePrices', loadLeaguePlayerMetrics({ leagueId, week, rosterIds, rosterOnly: true, limit: rosterIds.length, includeTradeValues: false, afIntelligence: args.afIntelligence }))
  const pointBoard = metrics?.season === season && metrics.unit === 'fantasy points'
  const byPlayer = new Map((pointBoard ? metrics.rows : []).map((p) => [p.rosterPlayerId, p]))

  /*
   * 🛑 A STARTER RULED OUT IS A 0, NOT HIS PROJECTION. This file read no injury data at all, so
   * the board, the projected final and the win probability all counted an OUT starter at full
   * value — while My Team, pricing the same player, showed 0.0. Same read, same `isRuledOut`
   * rule, so the two screens cannot disagree about who is playing. Only under real rules: with
   * none, nothing here is priced, and a 0 is no exception to that.
   *
   * 🛑 AND A STARTER WHOSE CLUB IS OFF THIS WEEK IS A 0 TOO. He had no special case, so he was
   * priced from whatever the feed held or shown as unpriced — a coverage gap on the board for what
   * is a certainty. `getByeWeeks` is the same bye read My Team uses, and it refuses to call anything
   * a bye unless the week's schedule is otherwise complete.
   */
  const canScore = hasScoringRules(scoring) || (pointBoard && byPlayer.size > 0)
  const { unavailableBySleeperId, atRiskBySleeperId, outBySleeperId, injuryDetails } = canScore
    ? await (availabilityRead ?? readAvailability())
    : { unavailableBySleeperId: new Map<string, Unavailable>(), injuryDetails: {} as Record<string, string>, outBySleeperId: {} as Record<string, string>, atRiskBySleeperId: {} as Record<string, string> }

  /*
   * 🛑 A BASKETBALL, HOCKEY OR BASEBALL STARTER WITH NO SLEEPER ID WAS NEVER RULED OUT. Every read above is keyed on
   * Sleeper ids, which a Fantrax or connected Yahoo lineup of those sports does not hold, so a starter listed Out kept
   * his whole projection on the board and in the win chance. His registry row says who he is, and the same rules decide.
   */
  const sport = String(league?.sport ?? 'NFL')
  const registryNames = isDailyFormSport(sport)
    ? await lineupRegistryNames(leaguePlatform, sport, [...new Set([...rosterIds, ...parkedIds].filter((id) => lookupOf(id) == null))])
        .catch(() => new Map<string, LineupRegistryName>())
    : new Map<string, LineupRegistryName>()
  if (canScore && registryNames.size > 0) {
    const statuses = await readRegistryInjuryStatus(
      sport,
      [...registryNames].map(([id, player]) => ({ id, ...player })),
      (id, detail) => { injuryDetails[registryStatusKey(id)] = detail },
    ).catch(() => new Map<string, string>())
    for (const [id, status] of statuses) {
      if (isRuledOut(status)) {
        unavailableBySleeperId.set(registryStatusKey(id), 'out')
        outBySleeperId[registryStatusKey(id)] = status.trim()
      } else if (isAtRisk(status)) atRiskBySleeperId[registryStatusKey(id)] = status.trim()
    }
  }

  const build = (ids: string[]): SideProjection => {
    const starters: MatchupPlayer[] = []
    const lineup: SideProjection['lineup'] = []
    let unprojected = 0
    let projectedRemaining = 0
    for (const id of ids) {
      /*
       * 🛑 AN EMPTY SLOT IS A CERTAIN ZERO, NOT AN UNPRICED STARTER. `'0'` passed `isResolvableId`,
       * found no projection and was counted here as unprojected — so an opponent with four empty IDP
       * slots refused the whole win probability ("5 starters could not be priced") while the
       * all-leagues board priced the same game at 98% (production, 2026-10-02). It keeps its slot on
       * the board, which prints "Slot empty" for it, and adds nothing to anything.
       */
      if (id === EMPTY_SLOT) {
        lineup.push({ playerId: id, projected: null })
        continue
      }
      const unavailable = isResolvableId(id)
        ? unavailableBySleeperId.get(lookupOf(id) ?? registryStatusKey(id)) ?? null
        : null
      if (unavailable) {
        starters.push({ playerId: id, projectedPoints: 0, actualPoints: 0, isFinal: false })
        lineup.push({ playerId: id, projected: 0, unavailable })
        continue
      }
      const projected = byPlayer.get(id)?.weekly
      if (projected == null) {
        unprojected++
        lineup.push({ playerId: id, projected: null })
        continue
      }
      starters.push({
        playerId: id,
        projectedPoints: projected,
        actualPoints: 0,
        isFinal: false,
      })
      lineup.push({
        playerId: id,
        projected, afEngine: projected,
      })
      projectedRemaining += projected
    }
    return {
      starters,
      unprojected,
      projectedRemaining: Math.round(projectedRemaining * 100) / 100,
      lineup,
    }
  }

  const positions = bestBall && lookupIds.length > 0
    ? composePlayerIdentities(await prisma.sportsPlayer.findMany({
        where: { sport: String(league?.sport ?? 'NFL').toUpperCase(), sleeperId: { in: lookupIds } },
        select: { sleeperId: true, name: true, team: true, sport: true, position: true, source: true, fetchedAt: true },
      }))
    : new Map()
  const candidates = (ids: string[], key: string): BestBallCandidate[] => {
    const data = dataByUser.get(key)
    const inactive = new Set([...rosterList(data, 'reserve'), ...rosterList(data, 'taxi')])
    return ids.map((id) => {
      // A foreign league's unmapped id resolves to nothing — never to the Sleeper player sharing its number.
      const sleeperId = lookupOf(id) ?? ''
      const unavailable = unavailableBySleeperId.get(sleeperId) ?? null
      return {
        playerId: id,
        position: displayPosition(byPlayer.get(id)?.position ?? positions.get(sleeperId)?.position),
        projected: unavailable ? 0 : byPlayer.get(id)?.weekly ?? null,
        unavailable,
        inactive: inactive.has(id),
      }
    })
  }

  /* A live lineup carries no provider slot map — only a side read from its stored row does. */
  const storedSlots = (key: string, live: readonly string[] | null | undefined): Record<string, string> | null => {
    if (live) return null
    const data = dataByUser.get(key)
    const map = data && typeof data === 'object' ? (data as Record<string, unknown>).starter_slot_by_id : null
    return map && typeof map === 'object' && !Array.isArray(map) ? (map as Record<string, string>) : null
  }

  return {
    you: { ...build(yourIds), slotById: storedSlots(args.yourPlatformUserId, args.liveLineups?.you) },
    opponent: { ...build(oppIds), slotById: storedSlots(args.opponentPlatformUserId, args.liveLineups?.opponent) },
    ...(bestBall ? { bestBall: {
      slots: startingSlotTemplate(league?.settings),
      you: candidates(yourPlayers, args.yourPlatformUserId),
      opponent: candidates(oppPlayers, args.opponentPlatformUserId),
    } } : {}),
    reserves,
    parkedStatus: Object.fromEntries(parkedIds.flatMap((id) => {
      const key = lookupOf(id) ?? registryStatusKey(id)
      const status = outBySleeperId[key] ?? atRiskBySleeperId[key]
      return status ? [[id, { status, detail: injuryDetails[key] ?? null }]] : []
    })),
    registryNames,
    importedNames: {
      ...readImportedRosterMetadata(dataByUser.get(args.opponentPlatformUserId), leaguePlatform),
      ...readImportedRosterMetadata(dataByUser.get(args.yourPlatformUserId), leaguePlatform),
    },
    injuryDetails,
    outBySleeperId,
    atRiskBySleeperId,
    // A metadata-only settings object is "no rules" too — see `hasScoringRules`. Without this the
    // eight label-only leagues read "N starters could not be priced", blaming the feed.
    leagueScoring: canScore
      ? { available: true }
      : { available: false, reason: NO_LEAGUE_SCORING_REASON },
  }
}

/**
 * What is already on the board for one matchup.
 *
 * `team` is the scoreboard total for each side (`WeeklyMatchup.pointsFor`) — the number the
 * screen prints, and the authority on how much has been banked. `byPlayer` is each starter's
 * own points so far (`league_player_weekly_scores`), keyed by the id the ROSTER holds, or null
 * when per-player scoring was not read. The model needs both: the team total says how much is
 * banked, the per-player points say how much of each projection is still to come.
 */
export type LivePoints = {
  team: { you: number; opponent: number }
  byPlayer: ReadonlyMap<string, number> | null
}

/** Before kickoff: nothing banked, and per-player points are not needed. */
export const NO_LIVE_POINTS: LivePoints = { team: { you: 0, opponent: 0 }, byPlayer: null }

/**
 * Why a live matchup cannot be priced when only team totals are known. Shared by the win
 * probability and the projected final so the screen gives one reason, not two.
 */
export const LIVE_SCORES_UNATTRIBUTED_REASON = UNATTRIBUTED_REASON

/** A banked total with no player row behind it — see `liveSide`. Never a real player id. */
const UNATTRIBUTED_BANKED = '__banked_unattributed__'

/**
 * A side with points on its scoreboard and not one per-player row behind them.
 *
 * ⚠ PER SIDE, NOT PER MATCHUP. The Sleeper ingester skips a roster that has not scored and
 * writes every player of one that has, so rows can exist for one side and not the other when
 * the two syncs are a pass apart. Checked across the matchup, that side's whole total would be
 * banked while every one of its starters still counted his full projection as to come.
 */
const unattributable = (side: SideProjection, teamPoints: number, byPlayer: ReadonlyMap<string, number> | null) =>
  teamPoints !== 0 && !side.lineup.some((slot) => byPlayer?.has(slot.playerId))

const liveUnattributable = (sides: SideProjections, live: LivePoints): boolean =>
  unattributable(sides.you, live.team.you, live.byPlayer) ||
  unattributable(sides.opponent, live.team.opponent, live.byPlayer)

/**
 * One side's starters with their own points so far, plus whatever the scoreboard has banked
 * that no player row accounts for.
 *
 * 🛑 PER PLAYER, NEVER A TEAM TOTAL ON ONE STARTER. This used to attach the whole team's points
 * to the first starter, on the reasoning that only sums matter. They do not: the model takes
 * each starter's remaining projection as `max(0, projected − actual)`, so the team total was
 * subtracted from ONE player's projection (clamped at zero) while every other starter — games
 * already over included — kept his full projection as still to come. A 20-point QB listed
 * first, with a WR projected 14 who had already scored 25, came out at 115 instead of 121.
 *
 * ⚠ THE SCOREBOARD STAYS THE AUTHORITY ON WHAT IS BANKED. Per-player rows and team totals are
 * written by different syncs and can drift apart mid-slate. When the team total is ahead, the
 * difference is added as a finished, zero-projection entry: banked exactly once, never
 * double-counted and never lost. When the player rows are ahead, their sum stands.
 *
 * A starter with no row is treated as not yet played — the model's safe direction (more
 * uncertainty, never false certainty), the same stance `lib/live/starterSwings.ts` takes.
 *
 * ⚠ STILL UNKNOWN: WHETHER A STARTER'S GAME IS OVER. Nothing sets `isFinalized` on these rows
 * (`ingestSleeperPlayerScores` always writes false), so a starter who finished UNDER his
 * projection still counts the gap as to come. That overstates his side and widens the spread;
 * a starter who BEAT his projection is no longer affected.
 */
function liveSide(side: SideProjection, teamPoints: number, byPlayer: ReadonlyMap<string, number> | null) {
  const actualOf = (playerId: string) => byPlayer?.get(playerId) ?? 0
  const starters: MatchupPlayer[] = side.starters.map((p) => ({ ...p, actualPoints: actualOf(p.playerId) }))
  // Over the whole LINEUP: an unpriced starter's points are banked too, just not projectable.
  const attributed = side.lineup.reduce((sum, slot) => sum + actualOf(slot.playerId), 0)
  const unattributed = teamPoints - attributed
  if (unattributed > 0.005) {
    starters.push({ playerId: UNATTRIBUTED_BANKED, projectedPoints: 0, actualPoints: unattributed, isFinal: true })
  }
  const banked = Math.max(teamPoints, attributed)
  const remaining = starters.reduce(
    (sum, p) => (p.isFinal || p.projectedPoints == null ? sum : sum + Math.max(0, p.projectedPoints - p.actualPoints)),
    0,
  )
  return { starters, banked, remaining }
}

/**
 * Each side's projected final: what is banked plus what its priced starters are still
 * projected to add. Before kickoff that is the plain projected total.
 *
 * Returns an explicit refusal when points are on the board but per-player scores are not —
 * the one case where "what is left" cannot be known.
 */
export function projectedFinalFor(
  sides: SideProjections,
  live: LivePoints,
): { available: true; data: { you: number; opponent: number } } | { available: false; reason: string } {
  if (liveUnattributable(sides, live)) {
    return { available: false, reason: LIVE_SCORES_UNATTRIBUTED_REASON }
  }
  const round2 = (n: number) => Math.round(n * 100) / 100
  const you = liveSide(sides.you, live.team.you, live.byPlayer)
  const opponent = liveSide(sides.opponent, live.team.opponent, live.byPlayer)
  return {
    available: true,
    data: { you: round2(you.banked + you.remaining), opponent: round2(opponent.banked + opponent.remaining) },
  }
}

/**
 * Win probability for a matchup, or an explicit reason there is none.
 *
 * ⚠ AN UNPROJECTED STARTER MAKES THE WHOLE MATCHUP UNANSWERABLE, NOT MERELY LESS
 * PRECISE — the engine enforces this and this wrapper surfaces WHY. A starter with
 * no projection contributes zero expected points and zero variance, which does not
 * read as "unknown"; it reads as "certain to score nothing", and it tilts the
 * result toward whichever side has full coverage.
 */
export function winProbabilityFor(
  sides: SideProjections,
  live: LivePoints,
  opts: {
    /**
     * Each lineup player's game state, by the id the roster holds. Omitted, a starter is final
     * exactly when `starters[].isFinal` says so and upcoming otherwise — the state this function
     * was called with before game states existed.
     */
    states?: ReadonlyMap<string, StarterGameState> | null
    bestBall?: boolean
  } = {},
):
  | { available: true; data: { pWin: number; projectedMargin: number; confidence: string; detail: string } }
  | { available: false; reason: string } {
  /* The rules live in `matchupForecast.ts`, shared with the all-leagues board. This only maps inputs. */
  const [you, opponent] = forecastSidesFor(sides, live, opts.states ?? null)
  const result = forecastMatchup(you, opponent, {
    bestBall: opts.bestBall,
    noRulesReason: sides.leagueScoring.available ? null : sides.leagueScoring.reason,
  })
  if (!result.available) return { available: false, reason: result.reason }
  return {
    available: true,
    data: {
      pWin: result.pWin,
      projectedMargin: result.projectedMargin,
      confidence: result.confidence,
      detail: result.detail,
    },
  }
}

/** Both sides in the shared forecast's terms, from the board's own lineups. */
export function forecastSidesFor(
  sides: SideProjections,
  live: LivePoints,
  states: ReadonlyMap<string, StarterGameState> | null,
): [ForecastSide, ForecastSide] {
  const side = (s: SideProjection, teamPoints: number): ForecastSide => {
    const finalById = new Map(s.starters.map((p) => [p.playerId, p.isFinal]))
    /*
     * ⚠ THE PRICE COMES FROM `starters` WHERE IT HAS ONE — that is the model's input, and callers
     * adjust it there (`playerLeagueImpact.sidesWithoutPlayer` zeroes one starter's projection to
     * measure what he is worth). `lineup` only fills in the slots `starters` leaves out.
     */
    const priceById = new Map(s.starters.map((p) => [p.playerId, p.projectedPoints]))
    return {
      teamPoints,
      hasPlayerPoints: s.lineup.some((slot) => live.byPlayer?.has(slot.playerId)),
      starters: s.lineup.map((slot) => ({
        playerId: slot.playerId,
        projected: slot.unavailable ? 0 : priceById.has(slot.playerId) ? priceById.get(slot.playerId) ?? null : slot.projected,
        unavailable: slot.unavailable != null,
        actual: live.byPlayer?.get(slot.playerId) ?? 0,
        state: states ? states.get(slot.playerId) ?? 'unknown' : finalById.get(slot.playerId) ? 'final' : 'upcoming',
      })),
    }
  }
  return [side(sides.you, live.team.you), side(sides.opponent, live.team.opponent)]
}

/**
 * Who cannot play this week: ruled out (`'out'`) or on a bye (`'bye'`), and who is at risk (Q/D), keyed by
 * Sleeper id. Shared by the matchup board and the league list's best-ball field (bestBallField.ts), so the two
 * can never disagree about who is playing.
 */
export async function readPlayerAvailability(args: {
  sport: string
  season: number
  week: number
  sleeperIds: readonly string[]
}): Promise<{ unavailableBySleeperId: Map<string, Unavailable>; outBySleeperId: Record<string, string>; injuryDetails: Record<string, string>; atRiskBySleeperId: Record<string, string> }> {
  const { sport, season, week, sleeperIds } = args
  const unavailableBySleeperId = new Map<string, Unavailable>()
  const injuryDetails: Record<string, string> = {}
  const outBySleeperId: Record<string, string> = {}
  const atRiskBySleeperId: Record<string, string> = {}
  if (sleeperIds.length > 0) {
    try {
      const playerRows = await prisma.sportsPlayer.findMany({
        // Scoped to the league's sport: Sleeper's NFL and NBA pools reuse the same ids.
        where: { sport: sport.toUpperCase(), sleeperId: { in: [...sleeperIds] } },
        select: { sleeperId: true, name: true, team: true, sport: true, position: true, source: true, fetchedAt: true },
      })
      const identities = composePlayerIdentities(playerRows)
      const playerTeams = new Map([...identities].map(([id, p]) => [id, p.team]))
      const [statuses, byes] = await Promise.all([
        // Club and position, so a namesake's "Out" (LB vs WR Justin Jefferson) never zeroes a starter.
        readInjuryStatusById(
          sport,
          namesBySleeperId(playerRows),
          playerTeams,
          new Map([...identities].map(([id, p]) => [id, p.position ?? null])),
          (id, detail) => { injuryDetails[id] = detail },
        ),
        getByeWeeks({
          sport,
          season,
          playerTeams,
          fromWeek: week,
          horizon: 0,
        }).catch(() => null),
      ])
      for (const [sleeperId, status] of statuses) {
        if (isRuledOut(status)) {
          unavailableBySleeperId.set(sleeperId, 'out')
          if (status) outBySleeperId[sleeperId] = status.trim()
        }
        /*
         * 🛑 `isAtRisk`, NOT "ANY NON-EMPTY STATUS". "Active" is the feed's second most common
         * value, and the non-empty test turned it into an amber "ACTI" chip beside nearly every
         * healthy starter on the matchup board (production, 2026-10-02) — the exact mistake
         * `isHealthyDesignation` documents.
         */
        else if (status && isAtRisk(status)) atRiskBySleeperId[sleeperId] = status.trim()
      }
      // A bye is the stronger fact — no game at all — so it wins over any status he also carries.
      for (const sleeperId of byes?.byWeek.get(week) ?? []) unavailableBySleeperId.set(sleeperId, 'bye')
    } catch {
      // Unknown is "available" — the same direction `isRuledOut` takes on a missing status.
    }
  }
  return { unavailableBySleeperId, atRiskBySleeperId, outBySleeperId, injuryDetails }
}
