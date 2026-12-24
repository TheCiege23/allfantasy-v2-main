/**
 * The one grade for a POINTS league in the daily sports — NBA, college basketball, NHL: points over the
 * best free agent at each position, for the regular-season games still to play, scored under the
 * league's own rules. The college-football redraft grade (`./ncaafRedraftValue.ts`) is the template;
 * this is the same rule for the sports that had no grade at all (trade grade audit, 2026-10-09).
 *
 * PURE. The loader (`./sportPointsContext.ts`) reads the projection board, the league's rules, rosters
 * and schedule; this module prices a deal against what it read.
 *
 * ── The rules, each a refusal rather than a guess ───────────────────────────────────────────────
 *   - A player must resolve to EXACTLY ONE player on the projection board: by id when the surface has
 *     one (identity id, Rolling Insights id, Sleeper id), otherwise by a name no other board player shares.
 *   - A projection resting on fewer than MIN_SAMPLE_GAMES games is not a price. Hockey's board this
 *     week is built from 2–4 games of the new season and ranks fringe defencemen above Connor McDavid;
 *     grading on it would be confident and wrong.
 *   - A position with no free agent above the sample bar has no replacement level, so the deal is not
 *     graded — a zero would price that position at full points against every other one.
 *   - FAAB is priced (`./boardFaabValue.ts`, 2026-12-02): the NFL rule on this board's unit. A pick in THIS
 *     season's draft, before the season starts, is worth the player the board expects at that slot; in a
 *     keeper league so is a later draft's, discounted a season. A later pick where rosters reset still refuses.
 *
 * ⚠ DOUBLE- AND TRIPLE-DOUBLE BONUSES ARE NOT PROJECTED. The stat normalizer derives them from ONE
 * game's line. Applied to a season AVERAGE, a 12-point, 10-rebound player would collect a double-double
 * every night. They are removed from the projected line and the basis says so.
 *
 * ⚠ GAMES REMAINING DOES NOT MOVE THE LETTER. It is one multiplier on every player (the schedule gives
 * every team within a couple of games of each other), and the grade is a percentage gap. It sets the size
 * of the numbers a manager is shown and whether there is a season left to grade.
 *
 * ⚠ EXCEPT THAT A BASEBALL PITCHER DOES NOT PLAY EVERY GAME. MLB's projection rates are per APPEARANCE —
 * a starter's line is per start, about one team game in five — so the loader scales every pitcher to his
 * share of team games BEFORE anything is compared, and `perGame` on an MLB board is per TEAM game. Times
 * team games left, a starter's line taken per start would be worth five times his season.
 */

import { gradeTrade, type TradeGradeLine, type TradeGradeView } from './tradeGrade'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import { playerNamesAgree } from '@/lib/player-identity/externalIdNamespace'
import { declaredRollingInsightsId } from '@/lib/player-identity/declaredRollingInsightsId'
import { PRIOR_SEASON_APPEARANCES as SOCCER_PRIOR_APPEARANCES } from './soccerBoard'
import { dollarValue, FULL_SEASON_TEAM_GAMES, KEEPER_OPTION_BASIS, KEEPER_OPTION_SHARE, keeperCostChart, keeperCostFor, keeperOptionValue, keeperPriceBasis, mostKeeperValue, type KeeperAuction, type KeeperCost } from './sportPointsKeeper'
import { keeperCostsNote, keeperCostText, keeperGapNote, settleKeeperDeal } from './keeperDeal'
import { boardFaabBasis, boardFaabValue, faabLineName, type LeagueFaab } from './boardFaabValue'
import { roundCostOnChart } from '@/lib/keeper/roundCostOnChart'
import { leftOutRulesNote } from '@/lib/core-app/leftOutRulesNote'

/** Sports this grade covers. Soccer's board comes from its match rows, not projections (`./soccerBoard.ts`). */
export type PointsGradedSport = 'NBA' | 'NCAAB' | 'NHL' | 'MLB' | 'SOCCER'

export function isPointsGradedSport(sport: string | null | undefined): sport is PointsGradedSport {
  const s = String(sport ?? '').trim().toUpperCase()
  return s === 'NBA' || s === 'NCAAB' || s === 'NHL' || s === 'MLB' || s === 'SOCCER'
}

const SPORT_LABEL: Record<PointsGradedSport, string> = { NBA: 'NBA', NCAAB: 'college basketball', NHL: 'NHL', MLB: 'MLB', SOCCER: 'soccer' }

/** Fewer games than this behind a projection and it is not a price. */
export const MIN_SAMPLE_GAMES = 10

/** One player on the projection board, already scored under the league's rules. */
export type BoardPlayer = {
  /** The projection's own id (`PlayerIdentityMap.id`). */
  id: string
  name: string
  /** As the projection files it (PG, SG, SF, PF, C · G, F, C · C, LW, RW, D, G). */
  position: string
  eligiblePositions?: readonly string[]
  eligibleSlots?: readonly string[]
  /** Fantasy points per game under the league's rules, bonuses derived from one game removed. */
  perGame: number
  /** Category contributions in standardized units, with higher values helping the team. */
  categoryContributions?: Record<string, number>
  statsPerTeamGame?: Record<string, number>
  appearanceShare?: number
  /** Games behind the projection, when the projection says. */
  sampleGames: number | null
  /** Every other id this player is known by (Rolling Insights, Sleeper), for resolving a surface's id. */
  aliases: readonly string[]
  rosterAlias?: string | null
  /** The season the projection's numbers come from (last season, until this one has games). */
  tradeMarket?: { percent: number; trades: number }
  currentSeasonParticipant?: boolean
  /** NBA date (Eastern) when a verified roster review found the player outside the NBA. */
  verifiedNbaInactiveSince?: string
  verifiedNbaTeam?: string
  sourceSeason?: number | null
  /** Set when the projection blends this season with last (`af-projections/seasonBlend.ts`): each season's games. */
  seasonBlend?: { currentGames: number; previousGames: number; currentWeight: number } | null
  /**
   * A sport-specific sample bar, replacing the games bar when present. Baseball's: ten games is a weekend
   * hot streak (31 at-bats put a September call-up among the top five hitters, measured 2026-10-09), so an
   * MLB projection needs at-bats or innings behind it instead — `has` and `needs` are said in those terms.
   */
  sampleBar?: {
    ok: boolean
    has: string
    needs: string
    /** What `has` counts, as a number — so a surface can show "412 at-bats" in its own language. */
    unit?: 'at_bats' | 'innings'
    count?: number
  }
}

/**
 * Below this share of the board clearing the sample bar, the board is mid-switch to a new season and its
 * replacement levels would be computed from a fragment. Measured 2026-10-09: NBA 516 of 585 (88%) clear
 * it; NHL 219 of 1,049 (21%) — 707 of its projections already rest on 2–4 games of the new season.
 */
const MIN_BOARD_COVERAGE = 0.6

/** A starting lineup slot: how many per team and which positions may fill it. */
export type LineupSlot = { slot: string; eligible: readonly string[]; count: number }

type SportSeasonWindow = {
  season: number
  seasonLabel: string
  gamesRemaining: number
  /** When the projections still come from an earlier season, that season's label ("2025-26"). */
  baselineSeasonLabel?: string | null
  /**
   * False when `gamesRemaining` is the sport's standard regular season because the season's schedule is
   * not posted yet (MLB in the offseason). The basis says so rather than presenting it as counted.
   */
  scheduleKnown?: boolean
}

export type SportPointsContext = {
  sport: PointsGradedSport
  board: readonly BoardPlayer[]
  rosterIndex?: ReadonlyMap<string, BoardPlayer>
  /** Fantrax Soccer uses a verified Fantrax ID for every player in a league grade. */
  requireProviderId?: boolean
  /** Best free agent per position (upper-cased), already computed against this league. */
  replacementByPosition: ReadonlyMap<string, { name: string; perGame: number }>
  replacementSlots?: readonly LineupSlot[]
  replacementWireEstimated?: boolean
  /** Starting slots per team, for what a typical starter is worth (`typicalStarterValue`). */
  startersPerTeam?: number
  window: SportSeasonWindow
  /** How the scoring was chosen: this league's rules, or the sport's defaults with no league. */
  scoringBasis: 'league' | 'default' | 'default_in_league' | 'partial_fantrax_soccer'
  teams: number
  teamCountAssumed?: boolean
  /** Set when an imported league is scored by its host's own rules: the ones left out, in plain words (may be empty). */
  rulesLeftOut?: readonly string[]
  /** With `rulesLeftOut`: double-doubles and other single-game bonuses are in `perGame`, from each player's games. */
  gameBonusesCounted?: boolean
  /**
   * What `perGame` measures: fantasy points, or — in a category league — the sum of the player's per-game
   * category scores (`./sportCategoryValue.ts`). Absent means points.
   */
  valueKind?: 'points' | 'categories'
  /** In a category league, the categories valued ("PTS, REB, … and TO"). */
  categoryList?: string | null
  /**
   * Present in an NBA, NHL or MLB dynasty league: what the multi-season grade reads
   * (`./sportDynastyValue.ts`). Board id → age today, and the year of the next rookie draft.
   */
  dynasty?: import('./sportDynastyValue').SportDynastyContext
  verifiedSoccerOwnGoals?: boolean
  publishedSoccerPoints?: boolean
  /** Only this provider’s alias may resolve an explicit roster ID. */
  rosterProvider?: string
  /** The league's FAAB budget and balances (`./leagueFaabBalances.ts`). Absent: FAAB prices on the standard $100 budget. */
  faab?: LeagueFaab | null
}

const SPORT_PICKS_REASON = (sport: PointsGradedSport) =>
  `Draft picks have no ${SPORT_LABEL[sport]} price yet, so a deal carrying one is not graded.`

/** The best board player's full-season value over replacement: what a whole FAAB budget is measured against. */
export function boardTopSeasonValue(
  ctx: Pick<SportPointsContext, 'board' | 'replacementByPosition' | 'replacementSlots'>,
  fullSeasonGames: number,
): number {
  let top = 0
  for (const p of ctx.board) {
    if (!meetsSampleBar(p)) continue
    const replacement = replacementForBoardPlayer(ctx, p)
    if (replacement) top = Math.max(top, (p.perGame - replacement.perGame) * fullSeasonGames)
  }
  return top
}

/** FAAB on this board, by the NFL rule (`./boardFaabValue.ts`). `fullSeasonGames` is the sport's regular season. */
export function sportFaabValue(
  amount: number,
  ctx: Pick<SportPointsContext, 'board' | 'replacementByPosition' | 'replacementSlots' | 'window' | 'faab'>,
  fullSeasonGames: number,
): number {
  return boardFaabValue({
    amount,
    faab: ctx.faab ?? null,
    topSeasonValue: boardTopSeasonValue(ctx, fullSeasonGames),
    gamesRemaining: ctx.window.gamesRemaining,
    fullSeasonGames,
  })
}

type PickInput = Extract<TradeAssetInput, { kind: 'pick' }>

/**
 * A draft pick on a ONE-season board (2026-12-02): worth the full-season value of the player the board
 * ranks at that slot (the exact overall when the pick carries it, otherwise the middle of its round, the
 * keeper-cost rule `roundCostOnChart`).
 *   - this season's draft, season not started   that value for the games left
 *   - this season's draft, season under way     refused: the pick is a player now
 *   - a later draft, keeper league              that value at 85% a season (the keeper option's own discount)
 *   - a later draft, rosters reset              refused: nothing carries into it
 */
export function seasonPickValue(args: {
  pick: PickInput
  ctx: Pick<SportPointsContext, 'sport' | 'teams' | 'window'>
  chart: readonly number[]
  keeper: boolean
}): { ok: true; value: number } | { ok: false; reason: string } {
  const { pick, ctx } = args
  const full = FULL_SEASON_TEAM_GAMES[ctx.sport]
  if (!Number.isInteger(pick.year) || !Number.isInteger(pick.round)) {
    return { ok: false, reason: 'A draft pick in this deal has no season or round on file, so this deal is not graded.' }
  }
  const years = pick.year - ctx.window.season
  const started = ctx.window.gamesRemaining < full && ctx.window.scheduleKnown !== false
  if (years < 0 || (years === 0 && started)) {
    return { ok: false, reason: `The ${pick.year} draft has already been held, so that pick is a player now. Trade the player drafted with it. This deal is not graded as it stands.` }
  }
  if (years > 0 && !args.keeper) return { ok: false, reason: SPORT_PICKS_REASON(ctx.sport) }
  const at = pick.overall != null && Number.isInteger(pick.overall) && pick.overall >= 1
    ? args.chart[pick.overall - 1] ?? 0
    : roundCostOnChart(pick.round, ctx.teams, args.chart) ?? (pick.round >= 1 ? 0 : null)
  if (at == null) return { ok: false, reason: `The ${pick.year} round ${pick.round} pick cannot be placed on this league’s board, so this deal is not graded.` }
  const share = years === 0 ? Math.min(1, Math.max(0, ctx.window.gamesRemaining) / full) : KEEPER_OPTION_SHARE ** years
  return { ok: true, value: Math.max(0, at) * share }
}

export const SEASON_PICK_BASIS =
  ' A draft pick is worth the full-season points over replacement of the player this board ranks at that pick (the middle of its round when the slot is not set); a later draft counts at 85% a season.'

const round1 = (n: number) => Math.round(n * 10) / 10

export function sportPointsBasis(
  ctx: Pick<SportPointsContext, 'sport' | 'window' | 'scoringBasis' | 'teams' | 'teamCountAssumed' | 'valueKind' | 'categoryList' | 'verifiedSoccerOwnGoals' | 'publishedSoccerPoints' | 'replacementSlots' | 'replacementWireEstimated' | 'rulesLeftOut' | 'gameBonusesCounted'>,
): string {
  const label = SPORT_LABEL[ctx.sport]
  const teamCountNote = ctx.teamCountAssumed ? ` This league has no verified team count. The grade uses ${ctx.teams} teams.` : ''
  const baseline = ctx.window.baselineSeasonLabel
    ? ` Projections are built from the ${ctx.window.baselineSeasonLabel} season until this one has enough games.`
    : ''
  const soccer = ctx.sport === 'SOCCER'
  const games = soccer ? 'matches' : 'games'
  const season =
    ctx.window.scheduleKnown === false
      ? `the ${ctx.window.seasonLabel} ${label} regular season (${ctx.window.gamesRemaining} ${games} — the schedule is not posted yet)`
      : soccer
        ? `the rest of the ${ctx.window.seasonLabel} ${label} season (about ${ctx.window.gamesRemaining} ${games} a club)`
        : `the rest of the ${ctx.window.seasonLabel} ${label} regular season (about ${ctx.window.gamesRemaining} ${games})`
  const mlb = ctx.sport === 'MLB'
  // MLB rates are per appearance; the loader puts every pitcher on the team-game scale first.
  const pitchers = mlb
    ? ' Pitchers count for the share of team games they pitched in that season — a starter about one in five.'
    : ctx.sport === 'NHL'
      ? ' Goalies count for the share of team games they played in that season — a starter about three in four, a backup about one in three.'
      : ''
  const replacementBasis = ctx.replacementSlots?.length
    ? ctx.replacementWireEstimated ? 'estimated replacements for the league’s starting slots' : 'available replacements for the league’s starting slots'
    : 'the best free agent at each position'
  if (ctx.valueKind === 'categories') {
    const where =
      ctx.scoringBasis === 'league'
        ? 'this league’s categories'
        : `a standard ${ctx.teams}-team head-to-head category league`
    // Only what this league's categories actually hold: the 8-category standard has no turnovers.
    const named = new Set((ctx.categoryList ?? '').split(/, | and /))
    const notes = mlb
      ? [
          named.has('AVG') ? 'AVG is weighted by at-bats' : null,
          named.has('ERA') || named.has('WHIP') ? `${named.has('ERA') && named.has('WHIP') ? 'ERA and WHIP' : named.has('ERA') ? 'ERA' : 'WHIP'} by innings` : null,
          'hitters are measured against hitters and pitchers against pitchers',
        ].filter(Boolean)
      : [
          named.has('FG%') || named.has('FT%') ? 'percentages are weighted by shot volume' : null,
          named.has('TO') ? 'turnovers count against' : null,
        ].filter(Boolean)
    const how = notes.length ? ` ${notes.join(mlb ? '; ' : ' and ').replace(/^./, (c) => c.toUpperCase())}.` : ''
    const per = mlb ? 'per team game' : 'per game'
    return `Category value over ${replacementBasis} for ${season}, on ${where}: each category is scored as standard deviations above or below the rosterable player pool, ${per}, then summed across ${ctx.categoryList ?? 'the categories'}.${how}${pitchers} Punting a category is not modelled.${baseline}${teamCountNote}`
  }
  const scoring =
    ctx.scoringBasis === 'league'
      ? 'scored under this league’s rules'
      : ctx.scoringBasis === 'default_in_league'
        ? `scored on AllFantasy’s default ${label} points`
        : ctx.scoringBasis === 'partial_fantrax_soccer'
          ? 'scored on supported Fantrax Soccer rules. Some categories are omitted because their stats or rules cannot be reproduced'
          : `scored on AllFantasy’s default ${label} points for a ${ctx.teams}-team league with standard lineups`
  const leftOut = leftOutRulesNote(ctx.rulesLeftOut)
  const bonus = ctx.rulesLeftOut
    ? `${ctx.gameBonusesCounted ? ' Double-doubles and other single-game bonuses count at the rate each player has earned them in his games.' : ''}${leftOut ? ` ${leftOut}` : ''}`
    : ctx.sport === 'NBA' || ctx.sport === 'NCAAB' ? ' Double-double and triple-double bonuses are not projected.' : ''
  // A quality start is a one-game test that a season line cannot pass or fail.
  const qs = mlb ? ' Quality starts are not projected.' : ''
  // Soccer's board blends two seasons and scales to club matches (`./soccerBoard.ts`).
  const clubs = ctx.publishedSoccerPoints
    ? ' Projections use the league’s published Fantrax fantasy-point totals per club match, including the scoring categories Fantrax applied.'
    : soccer ? ` Players count for the share of their club’s matches they play. Each line is this season’s matches plus last season counted as up to ${SOCCER_PRIOR_APPEARANCES} more, so last season fades as this one fills in.${ctx.verifiedSoccerOwnGoals ? ' Own goals use verified match timelines.' : ' Own goals are not projected.'}`
    : ''
  return `Points over ${replacementBasis} for ${season}, ${scoring}.${bonus}${pitchers}${qs}${clubs}${baseline}${teamCountNote}`
}

/**
 * Why a whole projection board cannot be graded on yet, or null. Two cases, both measured 2026-10-09:
 *   - the board is mid-switch to a new season (too little of it clears the sample bar) — hockey today;
 *   - college basketball still projecting from LAST season. College rosters turn over every year, so last
 *     season's board carries players who have left — it ranked Cameron Boozer, now in the NBA, first — and
 *     they would set the replacement level as "free agents".
 */
export function boardReadinessReason(args: {
  sport: PointsGradedSport
  board: readonly BoardPlayer[]
  season: number
  seasonLabel: string
  verifiedWire?: boolean
  rosterDepth?: number
}): string | null {
  const label = SPORT_LABEL[args.sport]
  if (args.board.length === 0) return `No ${label} projection could be scored, so this deal cannot be graded.`
  // College first: its cause is the turnover, and a thin board is only a symptom of it.
  if (args.sport === 'NCAAB') {
    const prior = args.board.filter((p) => !p.currentSeasonParticipant && p.sourceSeason != null && p.sourceSeason < args.season).length
    if (prior / args.board.length > 0.5) {
      return `College rosters turn over every year, and these projections still come from last season, which includes players who have since left. College basketball grades start once the ${args.seasonLabel} season has games behind it.`
    }
  }
  /*
   * Games, not a sport's own bar: this asks whether the season the board projects from has started to
   * replace the last one. Baseball's at-bat bar would count every call-up as "not ready" and pause a
   * complete board.
   */
  const cleared = args.board.filter(meetsGamesBar).length
  // A national college pool includes thousands of new players every November. A
  // verified returning pool deep enough to fill this league can set replacement
  // while newcomers accumulate the normal player-level sample.
  const collegeDepth = args.sport === 'NCAAB' && args.rosterDepth != null && args.rosterDepth > 0 &&
    args.board.every((p) => p.currentSeasonParticipant) && (args.verifiedWire || cleared >= args.rosterDepth)
  if (!collegeDepth && cleared / args.board.length < MIN_BOARD_COVERAGE) {
    return `${label[0]!.toUpperCase()}${label.slice(1)} projections are switching to the ${args.seasonLabel} season, and most players have fewer than ${MIN_SAMPLE_GAMES} games behind them, so grades pause until the board fills in.`
  }
  return null
}

/** Games behind a projection, read from its own confidence reasons ("65 games in the season sample"). */
export function sampleGamesFromReasons(reasons: unknown): number | null {
  if (!Array.isArray(reasons)) return null
  for (const r of reasons) {
    const m = /(\d+)\s+games?\s+in the season sample/i.exec(String(r))
    if (m) return Number(m[1])
  }
  return null
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

/**
 * Why a CATEGORY league whose categories could not be read is not graded. A category league is won
 * category by category, so a points total answers a different question — it must never fall back to the
 * points grade. The loader values the standard presets it can read (`./sportCategoryValue.ts`); this is
 * for the rest (custom category lists, roto basketball). Read only from stored modes, never from a label.
 */
export function categoryLeagueReason(settings: unknown, sport: PointsGradedSport): string | null {
  const s = isRecord(settings) ? settings : {}
  const modes = [s.scoring_mode, s.scoring_type, s.scoringType, isRecord(s.scoringSettings) ? s.scoringSettings.categoryType : undefined]
    .map((v) => String(v ?? '').trim().toLowerCase())
    .filter(Boolean)
  const category = modes.some((m) => m === 'head' || m.includes('cat') || m.includes('roto'))
  if (!category) return null
  const covered =
    sport === 'NBA'
      ? 'category grades cover the standard 8- and 9-category head-to-head setups and 9-category rotisserie so far'
      : sport === 'MLB'
        ? 'category grades cover the standard 5x5 and 6x6 setups so far'
        : `there are no ${SPORT_LABEL[sport]} category grades yet`
  return `This league scores ${SPORT_LABEL[sport]} by categories we could not read — ${covered} — and a points total would answer a different question, so this deal is not graded.`
}

export function isFantraxNbaCampusLeague(
  sport: string,
  league: { platform?: string | null; leagueType?: string | null },
): boolean {
  return sport === 'NBA' && isFantraxCampusProjectionLeague(sport, league)
}

export function isFantraxCampusProjectionLeague(
  sport: string,
  league: { platform?: string | null; leagueType?: string | null },
): boolean {
  return (sport === 'NBA' || sport === 'NCAAB') &&
    league.platform?.trim().toLowerCase() === 'fantrax' && league.leagueType?.trim().toLowerCase() === 'c2c'
}

/**
 * 🛑 AN NBA DEVY LEAGUE IS GRADED AS AN NBA DYNASTY LEAGUE (owner, 2026-11-28). A devy league keeps its pros
 * for years exactly as a dynasty league does, so the five-season grade (`./sportDynastyValue.ts`) is the right
 * one for its pro players and picks. Its college prospects (`espn:ncaab:<id>`) price ONLY through a verified
 * pre-draft NBA rank for the next draft, on the same rookie pick curve as the league's own picks
 * (`nbaProspectValue`); every other prospect withholds the deal.
 *
 * ⚠ NOT A MEASURED DEVY OPTION. Football's devy price is P(drafted | recruiting) × E[board value | drafted],
 * both measured (`lib/devy/devyOptionValue.ts`). Basketball has neither input on file — no NCAAB recruiting
 * ratings, one NBA draft class captured — so no P(drafted) is applied here: a ranked prospect is priced as
 * the pick his rank implies. `contracts/cbbd/GAPS.md` B-02 names the missing data. Only NBA: NHL, MLB and
 * soccer devy have no prospect evidence wired at all, and college basketball devy is not a concept.
 */
export function isNbaDevyLeague(leagueType: string | null | undefined, sport: string | null | undefined): boolean {
  return String(sport ?? '').trim().toUpperCase() === 'NBA' && String(leagueType ?? '').trim().toLowerCase() === 'devy'
}

/**
 * 🛑 DEVY AND CAMPUS-TO-CANTON ARE GRADED LIKE DYNASTY IN EVERY POINTS SPORT (owner, 2026-12-02: "this needs to
 * exist for native and imported leagues"). Before this only NBA devy and native NBA C2C were; NHL, MLB, college
 * basketball, soccer and imported NBA C2C refused every deal as "this season only".
 *
 * Both formats keep their pros for years, so the five-season grade (`./sportDynastyValue.ts`) is the right one
 * for the pros and the picks. A held prospect is priced the way that grade already prices one — as an option on
 * the pro board, the rookie pick his evidence implies: his slot in this league's own rookie draft, his rank among
 * verified prospects (ADP), or a verified pre-draft rank. That puts him on the same scale as the pros beside him.
 * A prospect with none of that on file still withholds the deal: he is never counted as worthless.
 */
export function isProspectLeagueType(leagueType: string | null | undefined): boolean {
  const t = String(leagueType ?? '').trim().toLowerCase()
  return t === 'devy' || t === 'c2c'
}

export function meetsSampleBar(p: Pick<BoardPlayer, 'sampleGames' | 'sampleBar'>): boolean {
  if (p.sampleBar) return p.sampleBar.ok
  return meetsGamesBar(p)
}

/** The games bar alone — what says a whole board is mid-switch to a new season, in every sport. */
function meetsGamesBar(p: Pick<BoardPlayer, 'sampleGames'>): boolean {
  return p.sampleGames == null || p.sampleGames >= MIN_SAMPLE_GAMES
}

/**
 * One board player, or why not. Any id the surface carries is tried against the projection id and every
 * alias, with a sport prefix (`NBA:114`) stripped; a name must be carried by exactly one board player.
 */
export function resolveBoardPlayer(
  asset: { playerId?: string | null; rosterPlayerId?: string | null; name?: string | null },
  board: readonly BoardPlayer[],
  index?: ReadonlyMap<string, BoardPlayer>,
  rosterIndex?: ReadonlyMap<string, BoardPlayer>,
  requireProviderId = false,
  rosterProvider?: string,
): { ok: true; player: BoardPlayer } | { ok: false; reason: string; valuationGap?: 'unresolved_player' | 'missing_projections' } {
  const label = String(asset.name ?? '').trim() || String(asset.playerId ?? '').trim() || 'A player'
  const raw = String(asset.playerId ?? '').trim()
  const rosterId = asset.rosterPlayerId?.trim()
  /* `rolling_insights:123` (a Yahoo basketball, baseball or hockey roster) names one man. Its bare number is
     another player's in Sleeper's numbering, so it is never looked up without the prefix. */
  const declared = [rosterId, raw].find((id) => declaredRollingInsightsId(id))
  if (declared) {
    const hit = rosterIndex?.get(declared)
    return hit ? { ok: true, player: hit }
      : { ok: false, reason: `${label} has no projection linked to this league’s player ID.`, valuationGap: 'unresolved_player' }
  }
  if (requireProviderId) {
    const hit = rosterIndex?.get(rosterId || raw)
    return hit ? { ok: true, player: hit }
      : { ok: false, reason: `${label} has no projection linked to a verified Fantrax player ID.`, valuationGap: 'unresolved_player' }
  }
  if (rosterId && rosterIndex) {
    const hit = rosterIndex.get(rosterId) ?? (!rosterProvider && raw ? rosterIndex.get(raw) : undefined)
    return hit ? { ok: true, player: hit }
      : { ok: false, reason: `${label} has no projection linked to this league’s player ID.`, valuationGap: 'unresolved_player' }
  }
  if (raw) {
    const byId = index ?? indexBoard(board)
    const bare = raw.includes(':') ? raw.slice(raw.indexOf(':') + 1) : raw
    const hit = byId.get(raw) ?? byId.get(bare)
    if (hit) return { ok: true, player: hit }
  }
  const name = String(asset.name ?? '').trim()
  if (!name) return { ok: false, reason: `${label} has no projection on file.` }
  const matches = board.filter((p) => playerNamesAgree(p.name, name))
  if (matches.length === 1) return { ok: true, player: matches[0]! }
  if (matches.length === 0) return { ok: false, reason: `${name} has no projection on file for this season.`, valuationGap: 'missing_projections' }
  return { ok: false, reason: `${name} matches ${matches.length} players with projections, so it is not clear who is being traded.`, valuationGap: 'unresolved_player' }
}

/** Every id a board player answers to, mapped to him. An id two players share answers to neither. */
export function indexBoard(board: readonly BoardPlayer[], leagueRoster: boolean | 'provider' = false): Map<string, BoardPlayer> {
  const out = new Map<string, BoardPlayer>()
  const clashed = new Set<string>()
  for (const p of board) {
    const ids = leagueRoster === 'provider' ? [p.rosterAlias] : leagueRoster ? [p.id, p.rosterAlias] : [p.id, ...p.aliases]
    for (const id of ids) {
      if (!id || clashed.has(id)) continue
      const prior = out.get(id)
      if (prior && prior !== p) {
        out.delete(id)
        clashed.add(id)
        continue
      }
      out.set(id, p)
    }
  }
  return out
}

/**
 * The league's rostered players, plus the ones its unmatched roster ids must be hiding.
 *
 * 🛑 A PLAYER WE CANNOT FIND ON A ROSTER IS NOT THEREFORE FREE. When a board player has no id in the league's
 * numbering, the roster holding him matches nobody and he reads as available. Measured in production on
 * 2026-12-22: Luka Doncic and Nikola Jokic had no Sleeper NBA id, so they were the "best free agent" at guard
 * and center in every Sleeper NBA league, and every guard and center below them (Gilgeous-Alexander, LaMelo
 * Ball, Bam Adebayo) was worth zero in a trade. The NFL had the same failure with Bijan Robinson on 2026-10-11.
 *
 * Each unmatched id is one held player, so the best `unmatched` players without an id (`linked` false) are
 * taken as held. With every id matched, nobody is hidden and nothing changes. `canSetLevel` is the caller's own
 * games bar for a free agent (3 in the NFL guillotine, 10 elsewhere). PURE.
 */
export function withUnmatchedHeld(
  board: readonly BoardPlayer[],
  rosteredBoardIds: ReadonlySet<string>,
  unmatched: number,
  linked: (player: BoardPlayer) => boolean,
  canSetLevel: (player: BoardPlayer) => boolean = meetsSampleBar,
): ReadonlySet<string> {
  if (unmatched <= 0 || !board.some(linked)) return rosteredBoardIds
  const hidden = board
    .filter((p) => !linked(p) && !rosteredBoardIds.has(p.id) && canSetLevel(p))
    .sort((a, b) => b.perGame - a.perGame)
    .slice(0, unmatched)
  return new Set([...rosteredBoardIds, ...hidden.map((p) => p.id)])
}

/**
 * The best free agent at each position, when the league's rosters are known: the highest-scoring board
 * player at that position who meets the sample bar and is on no roster.
 */
export function replacementFromRosters(
  board: readonly BoardPlayer[],
  rosteredBoardIds: ReadonlySet<string>,
  { splitPositions = false } = {},
): Map<string, { name: string; perGame: number }> {
  const out = new Map<string, { name: string; perGame: number }>()
  for (const p of board) {
    if (rosteredBoardIds.has(p.id) || !meetsSampleBar(p)) continue
    const position = p.position.trim().toUpperCase()
    const positions = splitPositions ? p.eligiblePositions ?? position.split(/[,/]/).map((entry) => entry.trim()).filter(Boolean) : [position]
    for (const pos of positions) {
      const best = out.get(pos)
      if (!best || p.perGame > best.perGame) out.set(pos, { name: p.name, perGame: p.perGame })
    }
  }
  return out
}

/**
 * The best free agent at each position when no rosters are known (the open analyzer, or a league whose
 * rosters could not be read): fill every team's starting slots, most restrictive slot first, then its
 * bench, from the best players down; whoever is left is the waiver wire.
 */
export function replacementFromLineups(
  board: readonly BoardPlayer[],
  args: { teams: number; slots: readonly LineupSlot[]; benchPerTeam: number; splitPositions?: boolean },
): Map<string, { name: string; perGame: number }> {
  const ordered = board.filter(meetsSampleBar).slice().sort((a, b) => b.perGame - a.perGame)
  const capacity = args.slots
    .map((s) => ({ slot: s.slot, eligible: new Set(s.eligible.map((e) => e.toUpperCase())), left: Math.max(0, s.count) * args.teams }))
    .sort((a, b) => a.eligible.size - b.eligible.size)
  let bench = Math.max(0, args.benchPerTeam) * args.teams
  const free: BoardPlayer[] = []
  for (const p of ordered) {
    const pos = p.position.trim().toUpperCase()
    const positions = args.splitPositions ? p.eligiblePositions ?? pos.split(/[,/]/).map((entry) => entry.trim()) : [pos]
    const slot = capacity.find((c) => c.left > 0 && (p.eligibleSlots
      ? p.eligibleSlots.includes(c.slot)
      : positions.some((entry) => c.eligible.has(entry))))
    if (slot) {
      slot.left -= 1
      continue
    }
    // No starting slot left for him: a bench spot if one is left, otherwise he is available.
    if (bench > 0) {
      bench -= 1
      continue
    }
    free.push(p)
  }
  return replacementFromRosters(free, new Set(), { splitPositions: args.splitPositions })
}

/**
 * Compare each supported starter slot with its best projected replacement. A player gains value from
 * the slot where they have the largest edge. The conventional position price covers partial imports.
 */
export function replacementForBoardPlayer(
  ctx: Pick<SportPointsContext, 'replacementByPosition' | 'replacementSlots'>,
  player: BoardPlayer,
): { name: string; perGame: number; slot?: string } | undefined {
  const position = player.position.trim().toUpperCase()
  const positions = player.eligiblePositions ?? position.split(/[,/]/).map((entry) => entry.trim())
  let best: { name: string; perGame: number; slot: string } | undefined
  for (const { slot, eligible } of ctx.replacementSlots ?? []) {
    const fits = player.eligibleSlots ? player.eligibleSlots.includes(slot) : eligible.some((entry) => positions.includes(entry))
    if (!fits) continue
    let strongest = ctx.replacementByPosition.get(slot)
    for (const entry of eligible) {
      const alternative = ctx.replacementByPosition.get(entry)
      if (alternative && (!strongest || alternative.perGame > strongest.perGame)) strongest = alternative
    }
    if (strongest && (!best || strongest.perGame < best.perGame)) best = { ...strongest, slot }
  }
  return best ?? ctx.replacementByPosition.get(position)
}

/**
 * What a typical starter is worth: the middle value among the league's starters, taking its most valuable
 * players as the ones who start. Null when the lineup or the values are not known. PURE.
 */
export function typicalStarterValue(values: Iterable<number>, starters: number): number | null {
  if (!Number.isFinite(starters) || starters < 1) return null
  const best = [...values].filter(Number.isFinite).sort((a, b) => b - a).slice(0, Math.round(starters))
  const middle = best[Math.floor((best.length - 1) / 2)]
  return middle != null && middle > 0 ? middle : null
}

const starterMemo = new WeakMap<object, { key: readonly unknown[]; value: number | null }>()

/** The league board's typical starter under one way of valuing a player, computed once per loaded board. */
export function typicalBoardStarter(
  ctx: Pick<SportPointsContext, 'board' | 'replacementByPosition' | 'replacementSlots' | 'startersPerTeam' | 'teams' | 'window'>,
  key: readonly unknown[],
  valueOf: (player: BoardPlayer, replacementPerGame: number) => number | null,
): number | null {
  if (!ctx.startersPerTeam) return null
  const full = [ctx.replacementByPosition, ctx.window.gamesRemaining, ctx.teams, ctx.startersPerTeam, ...key]
  const hit = starterMemo.get(ctx.board)
  if (hit && hit.key.length === full.length && hit.key.every((k, i) => k === full[i])) return hit.value
  const values: number[] = []
  for (const player of ctx.board) {
    if (!meetsSampleBar(player)) continue
    const replacement = replacementForBoardPlayer(ctx, player)
    const value = replacement ? valueOf(player, replacement.perGame) : null
    if (value != null) values.push(value)
  }
  const value = typicalStarterValue(values, ctx.teams * ctx.startersPerTeam)
  starterMemo.set(ctx.board, { key: full, value })
  return value
}

type Priced = { name: string; value: number; kind?: 'pick' | 'faab'; /** Keeper leagues: what keeping him adds (null: cost not on file), and the most it could. */ option?: number | null; most?: number; /** What keeping him costs, in words. */ cost?: string | null }

/** One player's price on the board, or why not — what a value lookup and the trade grade both read. */
type BoardPlayerPrice =
  | {
      ok: true
      player: BoardPlayer
      /** The best free agent at his position, per game, under the league's rules. */
      replacementPerGame: number
      replacementName: string
      replacementSlot?: string
      /** Rest-of-season value over replacement: max(0, perGame − replacement) × games left. */
      value: number
    }
  | { ok: false; reason: string; valuationGap?: 'unresolved_player' | 'missing_projections' }

/**
 * ONE player, priced the way the trade grade prices him (2026-11-16): the same resolution, sample bar,
 * replacement level and rest-of-season multiplier. `priceSide` below calls this, so a player's value and
 * a deal's grade cannot disagree about him. The refusal reasons are the grade's own, minus its
 * "This deal is not graded." tail.
 */
export function priceBoardPlayer(
  asset: { playerId?: string | null; rosterPlayerId?: string | null; name?: string | null },
  ctx: SportPointsContext,
  index: ReadonlyMap<string, BoardPlayer> = indexBoard(ctx.board),
): BoardPlayerPrice {
  const found = resolveBoardPlayer(asset, ctx.board, index, ctx.rosterIndex, ctx.requireProviderId, ctx.rosterProvider)
  if (!found.ok) return { ok: false, reason: found.reason, valuationGap: found.valuationGap }
  const { player } = found
  if (!meetsSampleBar(player)) {
    const has = player.sampleBar?.has ?? `${player.sampleGames} game${player.sampleGames === 1 ? '' : 's'}`
    const needs = player.sampleBar?.needs ?? `${MIN_SAMPLE_GAMES} games`
    return { ok: false, reason: `${player.name}’s projection rests on ${has}, too few to price — values start at ${needs}.` }
  }
  const pos = player.position.trim().toUpperCase()
  const replacement = replacementForBoardPlayer(ctx, player)
  if (!replacement) {
    return {
      ok: false,
      reason: `No free agent at ${pos || `${player.name}’s position`} has a projection to measure ${player.name} against, so there is no replacement level.`,
    }
  }
  // Below the best free agent is worth nothing more than the free agent: he can be picked up instead.
  return {
    ok: true,
    player,
    replacementPerGame: replacement.perGame,
    replacementName: replacement.name,
    ...(replacement.slot ? { replacementSlot: replacement.slot } : {}),
    value: Math.max(0, player.perGame - replacement.perGame) * ctx.window.gamesRemaining * (1 + (player.tradeMarket?.percent ?? 0) / 100),
  }
}

/** A keeper league's costs, and the board's full-season chart they are priced on (`./sportPointsKeeper.ts`). */
type KeeperPricing = { costs: ReadonlyMap<string, KeeperCost>; chart: readonly number[]; perDollar?: number }

function priceSide(
  assets: readonly TradeAssetInput[],
  ctx: SportPointsContext,
  index: ReadonlyMap<string, BoardPlayer>,
  keeper?: KeeperPricing,
): { priced: Priced[] } | { withheld: string; valuationGap?: 'unresolved_player' | 'missing_projections' } {
  const priced: Priced[] = []
  let chart: readonly number[] | undefined
  for (const asset of assets) {
    if (asset.kind === 'pick') {
      const pick = seasonPickValue({ pick: asset, ctx, chart: (chart ??= keeper?.chart ?? keeperCostChart(ctx)), keeper: Boolean(keeper) })
      if (!pick.ok) return { withheld: pick.reason }
      priced.push({ name: asset.label ?? `${asset.year} round ${asset.round} pick`, value: pick.value, kind: 'pick' })
      continue
    }
    if (asset.kind === 'faab') {
      priced.push({ name: faabLineName(asset.amount), value: sportFaabValue(asset.amount, ctx, FULL_SEASON_TEAM_GAMES[ctx.sport]), kind: 'faab' })
      continue
    }
    const price = priceBoardPlayer(asset, ctx, index)
    if (!price.ok) {
      const reason = price.reason.replace(/ — values start at /, ' — grades start at ')
      return { withheld: `${reason} This deal is not graded.`, ...(price.valuationGap ? { valuationGap: price.valuationGap } : {}) }
    }
    const option = keeper && keeperOptionValue({ asset, player: price.player, replacementPerGame: price.replacementPerGame, ctx, ...keeper })
    priced.push({ name: price.player.name, value: price.value,
      ...(option ? { option: option.ok ? option.value : null, most: mostKeeperValue(price.player, price.replacementPerGame, ctx.sport),
        cost: option.ok ? keeperCostText(keeperCostFor(keeper!.costs, asset, price.player)) : null } : {}) })
  }
  return { priced }
}

/**
 * The one grade for a deal in a daily-sport points league. `give` is what the graded side sends.
 * Withheld, with the reason, whenever any asset cannot be priced on this basis — never a letter drawn
 * from part of the deal.
 */
export function gradeSportPointsDeal(args: {
  give: readonly TradeAssetInput[]
  get: readonly TradeAssetInput[]
  ctx: SportPointsContext
  /** A keeper league's costs on file: each player's value gains the one-season keeper option. */
  keeperCosts?: ReadonlyMap<string, KeeperCost>
  /** Set when those costs are auction prices, not rounds. */
  keeperAuction?: KeeperAuction
  /** A keeper league with no costs on file, and why. Its deals are graded on this season, and say so. */
  keeperGap?: string
}): TradeGradeView {
  const { ctx } = args
  const keeper: KeeperPricing | undefined = args.keeperCosts || args.keeperGap
    ? { costs: args.keeperCosts ?? new Map(), chart: keeperCostChart(ctx), ...(args.keeperAuction ? { perDollar: dollarValue(ctx, args.keeperAuction) } : {}) }
    : undefined
  const all = [...args.give, ...args.get]
  const keeperBasis = args.keeperGap ? ` Keeper value is not counted in this grade. ${args.keeperGap}`
    : args.keeperAuction ? keeperPriceBasis(args.keeperAuction) : keeper ? KEEPER_OPTION_BASIS : ''
  const basisWith = (keeperNote: string) =>
    sportPointsBasis(ctx) + keeperNote +
    (all.some((a) => a.kind === 'pick') ? SEASON_PICK_BASIS : '') +
    (all.some((a) => a.kind === 'faab') ? boardFaabBasis(ctx.faab) : '')
  let basis = basisWith(keeperBasis)
  if (ctx.window.gamesRemaining <= 0) {
    return { graded: false, reason: `The ${ctx.window.seasonLabel} ${SPORT_LABEL[ctx.sport]} regular season has no games left to play, so there is nothing to grade this deal on.`, basis }
  }
  const index = indexBoard(ctx.board)
  const give = priceSide(args.give, ctx, index, keeper)
  if ('withheld' in give) return { graded: false, reason: give.withheld, basis, ...(give.valuationGap ? { valuationGap: give.valuationGap } : {}) }
  const get = priceSide(args.get, ctx, index, keeper)
  if ('withheld' in get) return { graded: false, reason: get.withheld, basis, ...(get.valuationGap ? { valuationGap: get.valuationGap } : {}) }

  if (keeper && !args.keeperGap) {
    const sides = [...give.priced.map((p) => ({ p, side: 'give' as const })), ...get.priced.map((p) => ({ p, side: 'get' as const }))]
    const settled = settleKeeperDeal(sides.map(({ p, side }) => ({
      side, name: p.name, base: p.value, plain: p.value, option: p.option === undefined ? 0 : p.option, most: p.most ?? 0,
    })))
    sides.forEach(({ p }, i) => { p.value = settled.values[i]! })
    basis = basisWith((settled.mode === 'not_counted' ? '' : keeperBasis + keeperCostsNote(sides.map(({ p }) => p))) + keeperGapNote(settled))
  }
  const giveTotal = give.priced.reduce((s, p) => s + p.value, 0)
  const getTotal = get.priced.reduce((s, p) => s + p.value, 0)
  if (giveTotal <= 0 && getTotal <= 0) {
    return {
      graded: false,
      valuationGap: 'at_replacement',
      reason: 'Nobody in this deal is projected above the best free agent at his position — every player in it could be replaced from the wire.',
      basis,
    }
  }
  const source = `${ctx.sport.toLowerCase()}-${ctx.valueKind === 'categories' ? 'category' : 'points'}-vorp`
  const line = (side: 'give' | 'get') => (p: Priced): TradeGradeLine => ({
    side,
    // Only on a pick or FAAB line: the package review reads a deal only when EVERY line names its kind.
    ...(p.kind ? { assetKind: p.kind } : {}),
    name: p.name,
    marketValue: round1(p.value),
    leagueValue: round1(p.value),
    source,
    valueSource: p.kind === 'faab' ? 'faab_formula' : p.kind === 'pick' ? 'pick_curve' : 'sport_projection',
    valueAsOf: null,
  })
  const lines: TradeGradeLine[] = [...give.priced.map(line('give')), ...get.priced.map(line('get'))]
  /*
   * A side worth nothing over replacement is a real answer ("every player here is replaceable"), not a
   * missing one; a hundredth of a point keeps it gradable without moving a displayed number — the same
   * floor the college grade uses.
   */
  const FLOOR = 0.01
  return gradeTrade({
    giveValue: Math.max(giveTotal, FLOOR),
    getValue: Math.max(getTotal, FLOOR),
    giveMarket: giveTotal,
    getMarket: getTotal,
    unpriced: 0,
    giveCount: args.give.length,
    getCount: args.get.length,
    typicalStarter: typicalBoardStarter(ctx, ['season'], (player, replacement) =>
      Math.max(0, player.perGame - replacement) * ctx.window.gamesRemaining),
    basis,
    scoringApplied: ctx.scoringBasis === 'league',
    needApplied: false,
    needGap: null,
    lines,
    moves: [],
  })
}
