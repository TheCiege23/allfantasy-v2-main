/**
 * The multi-season (dynasty) grade for NBA, NHL, MLB and Soccer: the same points-over-replacement price as the
 * one-season grade (`./sportPointsValue.ts`), counted for this season AND the next four, each future
 * season moved by the player's age on his sport's aging curve. Draft picks are priced too.
 *
 * Owner's decision, 2026-10-27: dynasty leagues in these sports get a grade managers see, and picks get
 * a value. Before this every dynasty deal in them was withheld, so the
 * lopsided, repeat-partner and deadline-rush collusion checks could never run there — they read the
 * one grade (`./tradeReviewContext.ts`).
 *
 * PURE. The loader (`./sportPointsContext.ts`) reads the ages; this module prices against them.
 *
 * ── A player ─────────────────────────────────────────────────────────────────────────────────────
 *   season 0   (perGame − replacement) × games left this season          — the one-season grade, unchanged
 *   season y   (perGame × curve(age + y) / curve(age) − replacement) × a full season × FUTURE_DISCOUNT^y
 * Each season floors at zero: a player below the free agent is worth what the free agent is, not less.
 * `curve` is the repo's one aging curve (`lib/dynasty-engine/AgingCurveService.ts`, peak ages per sport
 * and position from `SportDynastyResolver`). Today's per-game line already reflects today's age, so a
 * future season moves it by the RATIO of the curve, never by the curve itself.
 *
 * ── A draft pick ─────────────────────────────────────────────────────────────────────────────────
 * Worth the dynasty value of the young player ranked at the pick's spot: the league's young players
 * (at most YOUNG_POOL_MAX_AGE, on today's board) sorted best first, and pick N of the draft is the Nth.
 * They are what past picks became — the honest price of a pick is what picks turn into. A pick in a
 * later draft waits one discount per year, and NHL and MLB draftees usually spend seasons in junior or
 * the minors before they score, so those wait PROSPECT_WAIT_SEASONS more. Where in a round the pick
 * lands comes from its tier (early / mid / late), mid when nobody knows.
 *
 * ⚠ THESE ARE ESTIMATES AND THE BASIS SAYS SO. Ages on file are accurate to about a year
 * (`lib/sports-data/playerAge.ts`), the curve is a shape rather than a fit to these sports' data, and
 * the young pool only holds players good enough to have a projection — which flatters a pick. Every
 * choice is a named constant below so it can be tuned in one place.
 *
 * Refusals, never guesses: a pick for a draft already held and a pick when there is no young pool at all
 * withhold the grade with the reason. FAAB is priced since 2026-12-02 (`./boardFaabValue.ts`): the NFL rule on
 * this board's unit, for THIS season only, because that is all it buys.
 *
 * ── Tuned 2026-10-29 (phase 7) — two refusals that hid most grades now price, and say how ─────────
 * • A player with no age on file is valued as if he were at the END of his position's peak
 *   (`MISSING_AGE_ASSUMPTION`): his later seasons fall off as a veteran's would. That never overpays an
 *   unknown, which matters more here than underpaying one — the collusion checks read this grade.
 * • A pick deeper than the young pool is worth the weakest young player in it, cut by
 *   DEEP_PICK_ROUND_SHARE for each round past the pool's end. A late pick is a long shot, not nothing.
 * The grade's basis names every player and pick priced this way.
 */

import { projectedAgeMultiplier } from '@/lib/dynasty-engine/AgingCurveService'
import { getPeakAgeRange } from '@/lib/dynasty-engine/SportDynastyResolver'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import {
  describeOdds, describeTierOdds, projectedPickPrice, projectedPicksNote, RULE_UNCERTAINTY, type PickSlotProjection,
} from '@/lib/trade-value/pickSlotProjection'
import { gradeTrade, type TradeGradeLine, type TradeGradeView } from './tradeGrade'
import {
  indexBoard,
  isNbaDevyLeague,
  isProspectLeagueType,
  meetsSampleBar,
  MIN_SAMPLE_GAMES,
  replacementForBoardPlayer,
  resolveBoardPlayer,
  sportFaabValue,
  sportPointsBasis,
  typicalBoardStarter,
  type BoardPlayer,
  type SportPointsContext,
} from './sportPointsValue'

import type { RookieDraftEvidence } from './rookieDraftEvidence'
import type { NbaProspectRank } from '@/lib/adp/nbaProspectRanks'
import { LARGE_LEAGUE_PICK_THRESHOLD } from '@/lib/fantasycalc-profile-capture'
import { basketballDraftRateFor, remainingDraftWindow, type BasketballDraftRateCell } from '@/lib/devy/basketballDraftRates'
import { boardFaabBasis, faabLineName } from './boardFaabValue'
import { playerNamesAgree } from '@/lib/player-identity/externalIdNamespace'
import { isProjectablePick, prospectDraftSlot } from './prospectDraftSlot'
export { pickSlotInRound } from './prospectDraftSlot'

export type DynastyGradedSport = 'NBA' | 'NHL' | 'MLB' | 'SOCCER' | 'NCAAF' | 'NCAAB'
type DynastyGradeContext = Omit<SportPointsContext, 'sport'> & { sport: DynastyGradedSport }

export function isDynastyGradedSport(sport: string | null | undefined): sport is DynastyGradedSport {
  const s = String(sport ?? '').trim().toUpperCase()
  return s === 'NBA' || s === 'NHL' || s === 'MLB' || s === 'SOCCER' || s === 'NCAAF' || s === 'NCAAB'
}

/** A league whose type says dynasty. Devy, C2C and salary cap are graded over five seasons too (`gradesFiveSeasons`). */
export function isDynastyLeagueType(leagueType: string | null | undefined): boolean {
  return String(leagueType ?? '').trim().toLowerCase().includes('dynasty')
}

export function isSalaryCapLeagueType(leagueType: string | null | undefined): boolean {
  return String(leagueType ?? '').trim().toLowerCase() === 'salary_cap'
}

/** `isDynastyLeagueType` for the points loader in one sport: an NBA devy league is graded as dynasty too (`isNbaDevyLeague`). */
export function gradesFiveSeasons(leagueType: string | null | undefined, sport: string | null | undefined): boolean {
  // Devy and C2C in every sport this grade covers since 2026-12-02 (`isProspectLeagueType`).
  // Salary cap since 2026-12-22: its players are held for years, and its contracts are counted on top (`./leagueCosts.ts`).
  return isDynastyLeagueType(leagueType) || isNbaDevyLeague(leagueType, sport)
    || (isDynastyGradedSport(sport) && (isProspectLeagueType(leagueType) || isSalaryCapLeagueType(leagueType)))
}

/** This season and the next four. */
export const DYNASTY_SEASONS = 5
/** Each season after this one counts for this share of the one before it. */
export const FUTURE_DISCOUNT = 0.85
/** A full regular season, for every season after this one. */
export const FULL_SEASON_GAMES: Record<DynastyGradedSport, number> = { NBA: 82, NHL: 82, MLB: 162, SOCCER: 38, NCAAF: 12, NCAAB: 31 }
/** Players this age or younger make up the pool a draft pick is priced from. */
const YOUNG_POOL_MAX_AGE: Record<DynastyGradedSport, number> = { NBA: 22, NHL: 22, MLB: 24, SOCCER: 22, NCAAF: 22, NCAAB: 22 }
export function isEarlyCareerPlayer(sport: DynastyGradedSport, age?: number, collegeYear?: number) {
  return (age != null && age > 0 && age <= YOUNG_POOL_MAX_AGE[sport]) ||
    ((sport === 'NCAAF' || sport === 'NCAAB') && collegeYear != null && collegeYear >= 1 && collegeYear <= 2)
}
/** Seasons a new draftee usually waits before he scores: junior hockey, the minor leagues. */
export const PROSPECT_WAIT_SEASONS: Record<DynastyGradedSport, number> = { NBA: 0, NHL: 2, MLB: 2, SOCCER: 0, NCAAF: 0, NCAAB: 0 }

/** A pick this many rounds past the end of the young pool is worth this share, per round, of its last player. */
export const DEEP_PICK_ROUND_SHARE = 0.5

/** The age a player with none on file is valued at: the last year of his position's peak. */
export function missingAgeAssumption(sport: DynastyGradedSport, position: string): number {
  return getPeakAgeRange(sport, position).peakEnd
}

/** What the loader adds to a dynasty league's context. */
export type SportDynastyContext = {
  /** Board id → age today. A player missing here has no age on file. */
  ages: ReadonlyMap<string, number>
  /** Season-qualified class year for college players. Years 1–4 estimate the standard horizon. */
  classYears?: ReadonlyMap<string, number>
  /** The next rookie draft's year: a pick for an earlier one has been used. */
  nextDraftYear: number
  /** Where that draft's picks land, by original owner (`./sportPickSlots.ts`). Absent: the middle of the round. */
  pickSlots?: PickSlotProjection | null
  rookieDraftEvidence?: ReadonlyMap<string, RookieDraftEvidence>
  prospectAdp?: ReadonlyMap<string, { name: string; rank: number }>
  nbaProspectRanks?: ReadonlyMap<string, NbaProspectRank>
  /** Only a verified league inventory can establish which ranked prospects are still draftable. */
  nbaDevyDraft?: {
    held: ReadonlySet<string>
    orderFor(pick: Extract<TradeAssetInput, { kind: 'pick' }>): { pick: Extract<TradeAssetInput, { kind: 'pick' }>; teams: number; nextYear: number; rounds?: number }
  }
  /** A verified pool for a separate college draft, in college dynasty units. */
  campusDraftValues?: readonly number[]
  /**
   * NBA only: a college prospect's recruiting evidence, for the MEASURED path (`nbaMeasuredProspectValue`).
   * Filled by `loadNbaProspectRecruiting` (`lib/devy/nbaProspectRecruiting.ts`) from stored recruiting rows
   * (`cbbd:recruits:v1:*`) linked to our ESPN ids (`cbbd:athlete-espn:v1:*`), keyed `espn:ncaab:<id>`. A
   * prospect with no stored link is absent, and prices as he did before: the generic floor, or not at all.
   */
  nbaProspectRecruiting?: ReadonlyMap<string, NbaRecruitingProspect>
  /**
   * A devy or C2C league (`isProspectLeagueType`). Read only for college basketball, where a held prospect has no
   * prospect id space of his own: there an unprojected player in such a league is priced at the generic-prospect
   * floor (`genericProspectFloor`).
   */
  prospectLeague?: boolean
}

/** What the measured NBA prospect path reads for one college player. */
export type NbaRecruitingProspect = {
  name: string
  /** G / F / C, the NBA draft feed's vocabulary. */
  position: string | null
  /** National rank in his recruiting class, 1 = best. */
  nationalRank: number | null
  /** The NBA draft he is expected to enter. Read only when `classYear` is absent. */
  draftYear: number | null
  /**
   * His high-school class year, from the recruiting row. When set, he is priced on the drafts of his five-draft
   * window that are still ahead of him, each at its own year, and `draftYear` is not read.
   */
  classYear?: number | null
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** A player's dynasty value: seasons over replacement, this one first, each later one aged and discounted. */
export function playerDynastyValue(args: PlayerDynastyArgs): number {
  return playerDynastySplit(args).value
}

type PlayerDynastyArgs = {
  sport: DynastyGradedSport
  player: Pick<BoardPlayer, 'position' | 'perGame' | 'tradeMarket'>
  age?: number
  collegeSeasons?: number
  replacementPerGame: number
  gamesRemaining: number
}

/** The same value, with the share of it this season's remaining games carry (null when he is worth nothing). */
export function playerDynastySplit(args: PlayerDynastyArgs): { value: number; nowShare: number | null } {
  const { sport, player, age, replacementPerGame } = args
  const now = age == null ? 1 : projectedAgeMultiplier(sport, player.position, age)
  const thisSeason = Math.max(0, player.perGame - replacementPerGame) * Math.max(0, args.gamesRemaining)
  let total = thisSeason
  for (let y = 1; y < (args.collegeSeasons ?? DYNASTY_SEASONS); y++) {
    // Past the end of the curve no later season is expected: only this one counts.
    const perGame = age == null ? player.perGame
      : now > 0 ? (player.perGame * projectedAgeMultiplier(sport, player.position, age + y)) / now : 0
    total += Math.max(0, perGame - replacementPerGame) * FULL_SEASON_GAMES[sport] * FUTURE_DISCOUNT ** y
  }
  return { value: total * (1 + (player.tradeMarket?.percent ?? 0) / 100), nowShare: total > 0 ? thisSeason / total : null }
}

/**
 * The young players a pick is priced from, best first. Only projections that clear the sample bar and
 * have a replacement level count — the same players the grade itself can price.
 */
export function youngPlayerPool(ctx: DynastyGradeContext, dynasty: SportDynastyContext): number[] {
  const college = ctx.sport === 'NCAAF' || ctx.sport === 'NCAAB'
  const out: number[] = []
  for (const p of ctx.board) {
    const age = dynasty.ages.get(p.id)
    if (college ? dynasty.classYears?.get(p.id) !== 1 : age == null || age > YOUNG_POOL_MAX_AGE[ctx.sport]) continue
    if (!meetsSampleBar(p)) continue
    const replacement = replacementForBoardPlayer(ctx, p)
    if (!replacement) continue
    const value = playerDynastyValue({
      sport: ctx.sport, player: p, age, ...(college ? { collegeSeasons: 4 } : {}),
      replacementPerGame: replacement.perGame, gamesRemaining: FULL_SEASON_GAMES[ctx.sport],
    })
    if (value > 0) out.push(value)
  }
  return out.sort((a, b) => b - a)
}

const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`
}

export function pickLabel(p: Extract<TradeAssetInput, { kind: 'pick' }>): string {
  return String(p.label ?? '').trim() || `${p.year} ${ordinal(p.round)}-round pick`
}

/** A pick's dynasty value, or why it cannot be priced. */
export function pickDynastyValue(args: {
  sport: DynastyGradedSport
  pick: Extract<TradeAssetInput, { kind: 'pick' }>
  pool: readonly number[]
  teams: number
  nextDraftYear: number
}): { ok: true; value: number; deep?: boolean } | { ok: false; reason: string } {
  const { pick, sport } = args
  const label = pickLabel(pick)
  if (!Number.isFinite(pick.year) || !Number.isFinite(pick.round) || pick.round < 1) {
    return { ok: false, reason: `${label} does not say which draft and round it is, so it cannot be priced.` }
  }
  if (pick.year < args.nextDraftYear) {
    return { ok: false, reason: `The ${pick.year} draft has already been held, so that pick is a player now. Trade the player drafted with it — this deal is not graded as it stands.` }
  }
  const teams = Math.max(1, Math.round(args.teams))
  const slot = prospectDraftSlot(pick, teams)
  if (!slot) {
    return { ok: false, reason: `${label} has a draft slot outside its round or conflicting slot numbers.` }
  }
  const spot = slot.overall - 1
  const last = args.pool[args.pool.length - 1]
  if (last == null) {
    return { ok: false, reason: `No young ${sport} player has a projection to price ${label} against, so this deal is not graded.` }
  }
  // Past the pool's end, discount the weakest young player by draft depth. Large boards use
  // fractional rounds so adjacent picks don't get the same tail value.
  const deep = spot >= args.pool.length
  const extraRounds = (spot - (args.pool.length - 1)) / teams
  const depth = teams > LARGE_LEAGUE_PICK_THRESHOLD ? extraRounds : Math.ceil(extraRounds)
  const base = deep ? last * DEEP_PICK_ROUND_SHARE ** depth : args.pool[spot]!
  const wait = pick.year - args.nextDraftYear + PROSPECT_WAIT_SEASONS[sport]
  return { ok: true, value: base * FUTURE_DISCOUNT ** wait, ...(deep ? { deep: true } : {}) }
}

/**
 * A pick priced where its original owner's finish puts it: the known slot, else the odds of an early, middle or
 * late pick — the same arithmetic as an NFL pick (`projectedPickPrice`), on this league's own rookie pick curve.
 * A pick the projection cannot place is `pickDynastyValue`, the middle of its round.
 */
export function placedPickValue(
  args: Parameters<typeof pickDynastyValue>[0],
  slots: PickSlotProjection | null | undefined,
): ReturnType<typeof pickDynastyValue> & { projection?: string } {
  const generic = pickDynastyValue(args)
  const { pick } = args
  if (!generic.ok || !slots || slots.draftYear !== args.nextDraftYear || !isProjectablePick(pick, args.nextDraftYear)) return generic
  const owner = pick.originalRosterId!.trim()
  const odds = slots.oddsByTeam.get(owner)
  if (!odds) return generic
  const at = (over: { tier?: 'early' | 'mid' | 'late'; roundPick?: number }) => pickDynastyValue({ ...args, pick: { ...pick, ...over } })
  const ord = `${pick.year} ${ordinal(pick.round)}`
  const slot = slots.slotByTeam?.get(owner)
  const exact = slot != null ? at({ roundPick: slot }) : null
  if (slot != null && exact?.ok) {
    const set = slots.orderSource === 'draft_order_set'
    const share = set ? 0 : RULE_UNCERTAINTY
    return {
      ...exact, value: (1 - share) * exact.value + share * generic.value,
      projection: `${ord} pick ${pick.round}.${String(slot).padStart(2, '0')}${set ? ', the draft order the league set' : ', by last season’s finish and playoffs'}`,
    }
  }
  const [early, mid, late] = [at({ tier: 'early' }), at({ tier: 'mid' }), at({ tier: 'late' })]
  if (!early.ok || !mid.ok || !late.ok) return generic
  return {
    ...generic,
    value: projectedPickPrice(odds, { early: early.value, mid: mid.value, late: late.value, generic: generic.value }),
    projection: slots.basis ? `${ord} ${describeTierOdds(odds)} · ${slots.basis}` : `${ord} ${describeOdds(odds)}`,
  }
}

/**
 * A college prospect with a verified pre-draft NBA rank: the pick that rank implies, on this league's own rookie
 * pick curve, discounted to his draft year. Used by NBA dynasty, NBA devy (`isNbaDevyLeague`) and Campus-to-Canton.
 *
 * ⚠ ONE SCALE WITH THE LEAGUE'S PICKS, BY CONSTRUCTION — NOT FOOTBALL'S SPLIT. Football's devy option is in
 * FantasyCalc board units and does NOT reconcile with `lib/pick-curve.ts` (see `lib/devy/devyOptionValue.ts`).
 * Here the prospect IS `pickDynastyValue` at his rank's slot, the same function and young-player pool every NBA
 * pick in the deal is priced from, so a prospect and a pick can be added and compared freely. Nothing here
 * converts to or from `lib/pick-curve.ts` or the FantasyCalc board, and nothing may.
 *
 * ⚠ NO P(drafted). This is not a measured devy option: the rank board is taken as the expected draft slot. The
 * data a P(drafted | rating) for basketball would need does not exist yet (`contracts/cbbd/GAPS.md` B-02), so
 * an unranked prospect returns nothing here rather than a rate someone invented.
 */
export function nbaProspectValue(rank: NbaProspectRank, args: {
  pool: readonly number[]
  teams: number
  season: number
  nextDraftYear: number
}): number | null {
  const { pool, teams, season, nextDraftYear } = args
  if (rank.draftYear !== nextDraftYear) return null
  const estimate = pickDynastyValue({
    sport: 'NBA', pool, teams, nextDraftYear,
    pick: { kind: 'pick', year: rank.draftYear, round: Math.ceil(rank.rank / teams), overall: rank.rank },
  })
  return estimate.ok ? estimate.value * FUTURE_DISCOUNT ** Math.max(0, rank.draftYear - season) : null
}

/**
 * An earlier-class college prospect with a MEASURED recruiting cohort and no pre-draft rank (owner, 2026-11-28):
 *
 *     P(drafted | rank band, position) × E[this league's pickDynastyValue at the drafted slot | drafted] × discount
 *
 * — football's devy option (`lib/devy/devyOptionValue.ts`) with the value factor taken in THIS league's units at
 * grade time, because the NBA scale is league-relative. The cohort table (`lib/devy/basketballDraftRates.ts`)
 * stores where drafted recruits went, overall pick by overall pick; each slot is priced here on the same
 * young-player pool and `pickDynastyValue` the league's own picks use, so the result adds to picks, ranked
 * prospects and pros freely. The overall NBA pick is read as the league rookie pick of the same number — the
 * convention `nbaProspectValue` already uses for a rank.
 *
 * The discount is `nbaProspectValue`'s: the pick is priced in his draft year's class, then
 * `FUTURE_DISCOUNT` per season until that draft — one horizon rule for both NBA prospect paths.
 *
 * ⚠ NULL, NEVER ZERO, when the cell is missing or under its minimum n, the draft year is unknown or already
 * past, or any slot cannot be priced. The committed table was measured on 2026-12-21 from classes 2017-2021
 * (`contracts/cbbd/GAPS.md` B-06); most of its cells are under their minimum n and price nobody.
 *
 * WITH A CLASS YEAR (what the loader supplies) the price is over the drafts of his window still ahead of him,
 * among recruits not drafted before them (`remainingDraftWindow`), each draft at its own year. A sophomore is
 * not priced on the freshmen who already left.
 * `table` is a test seam; production reads the generated file.
 */
export function nbaMeasuredProspectValue(prospect: NbaRecruitingProspect, args: {
  pool: readonly number[]
  teams: number
  season: number
  nextDraftYear: number
  table?: readonly BasketballDraftRateCell[]
}): { value: number; pDrafted: number; recruits: number; drafted: number; expectedIfDrafted: number } | null {
  const { pool, teams, season, nextDraftYear } = args
  const cell = basketballDraftRateFor(prospect.position, prospect.nationalRank, args.table)
  if (!cell) return null
  /** E[the league's pick value at the slots drafted recruits of this cell went at], for a pick in `year`'s draft. */
  const expectedAt = (year: number): number | null => {
    let weighted = 0
    let counted = 0
    for (const { overall, count } of cell.slots) {
      const at = pickDynastyValue({
        sport: 'NBA', pool, teams, nextDraftYear,
        pick: { kind: 'pick', year, round: Math.ceil(overall / Math.max(1, Math.round(teams))), overall },
      })
      if (!at.ok) return null
      weighted += at.value * count
      counted += count
    }
    return counted === 0 || counted !== cell.drafted ? null : weighted / counted
  }

  const classYear = prospect.classYear
  if (classYear != null) {
    /*
     * A player still in college: the drafts of his window already held cannot be his, and the recruits who left
     * in them are no longer his cohort. So the rate is over those still undrafted, and each remaining draft is
     * priced at its own year. The slots are the cell's, pooled over every draft of the window: the table does
     * not say which slot went in which year.
     */
    if (!Number.isInteger(classYear)) return null
    const left = remainingDraftWindow(cell, nextDraftYear - classYear - 1)
    if (!left) return null
    let value = 0
    let ifDrafted = 0
    for (const [offset, count] of left.byOffset) {
      const year = classYear + offset
      const at = expectedAt(year)
      if (at == null) return null
      value += (count / left.atRisk) * at * FUTURE_DISCOUNT ** Math.max(0, year - season)
      ifDrafted += (count / left.drafted) * at
    }
    return { value, pDrafted: left.rate, recruits: left.atRisk, drafted: left.drafted, expectedIfDrafted: ifDrafted }
  }

  const draftYear = prospect.draftYear
  if (draftYear == null || !Number.isInteger(draftYear) || draftYear < nextDraftYear) return null
  const expectedIfDrafted = expectedAt(draftYear)
  if (expectedIfDrafted == null) return null
  const value = cell.rate * expectedIfDrafted * FUTURE_DISCOUNT ** Math.max(0, draftYear - season)
  return { value, pDrafted: cell.rate, recruits: cell.recruits, drafted: cell.drafted, expectedIfDrafted }
}

/*
 * ── THE GENERIC-PROSPECT FLOOR (owner, 2026-12-03) ───────────────────────────────────────────────────
 *
 * A held prospect with no rookie-draft slot, no ADP, no verified rank and no measured cohort used to withhold
 * the whole deal: an earlier ruling said a prospect is never counted as worthless. The owner now wants those
 * trades graded, so such a prospect is priced as a GENERIC prospect of his class, conservatively:
 *
 *     floor = min( the last pick of round GENERIC_PROSPECT_PICK_ROUND in his class's rookie draft,
 *                  the lowest value this league prices ANY prospect at from evidence )
 *
 * Both halves run through `pickDynastyValue`, the same young-player pool and rookie pick curve every pick and
 * evidenced prospect in the deal uses, so the floor sits on the same scale. "His class" is his draft year when
 * the evidence on file names one (a rank or recruiting row for a later draft), else the next rookie draft. The
 * cap is taken over every position, so the floor is never above an evidence-backed prospect at HIS position.
 * Never zero: the pool's values are positive and a deep pick only halves per round. Null (the deal still
 * withholds) only when there is no young pool at all to price a pick against.
 *
 * The grade says so in one "Estimate:" sentence of its basis, and the line's source is the pick curve, which
 * the evidence panel already reads as an estimate (`tradeEvidence.ts`).
 */
export const GENERIC_PROSPECT_PICK_ROUND = 3

/** The lowest value the league's own evidence prices any prospect at, or null when it prices none. */
export function lowestEvidencedProspectValue(args: {
  sport: DynastyGradedSport
  pool: readonly number[]
  teams: number
  season: number
  dynasty: SportDynastyContext
}): number | null {
  const { sport, pool, teams, season, dynasty } = args
  let lowest: number | null = null
  const take = (v: number | null | undefined) => {
    if (v != null && Number.isFinite(v) && v > 0 && (lowest == null || v < lowest)) lowest = v
  }
  const atSlot = (overall: number, round: number, slotTeams: number) => {
    const at = pickDynastyValue({ sport, pool, teams: slotTeams, nextDraftYear: dynasty.nextDraftYear, pick: { kind: 'pick', year: dynasty.nextDraftYear, round, overall } })
    return at.ok ? at.value : null
  }
  for (const e of dynasty.rookieDraftEvidence?.values() ?? []) take(atSlot(e.overall, e.round, e.teams))
  for (const a of dynasty.prospectAdp?.values() ?? []) take(atSlot(a.rank, Math.ceil(a.rank / Math.max(1, teams)), teams))
  if (sport === 'NBA') {
    for (const r of dynasty.nbaProspectRanks?.values() ?? []) take(nbaProspectValue(r, { pool, teams, season, nextDraftYear: dynasty.nextDraftYear }))
    for (const r of dynasty.nbaProspectRecruiting?.values() ?? []) take(nbaMeasuredProspectValue(r, { pool, teams, season, nextDraftYear: dynasty.nextDraftYear })?.value)
  }
  return lowest
}

/** A prospect with no evidence, priced as a generic prospect of his class. Null only with no young pool at all. */
export function genericProspectFloor(args: {
  sport: DynastyGradedSport
  pool: readonly number[]
  teams: number
  nextDraftYear: number
  /** His draft year when the evidence names one; earlier years read as the next draft. */
  draftYear?: number | null
  /** `lowestEvidencedProspectValue`: the floor never rises above it. */
  evidencedLowest: number | null
}): { value: number; draftYear: number } | null {
  const teams = Math.max(1, Math.round(args.teams))
  const draftYear = args.draftYear != null && Number.isInteger(args.draftYear) && args.draftYear > args.nextDraftYear ? args.draftYear : args.nextDraftYear
  const late = pickDynastyValue({
    sport: args.sport, pool: args.pool, teams, nextDraftYear: args.nextDraftYear,
    pick: { kind: 'pick', year: draftYear, round: GENERIC_PROSPECT_PICK_ROUND, overall: GENERIC_PROSPECT_PICK_ROUND * teams },
  })
  if (!late.ok) return null
  const value = args.evidencedLowest != null ? Math.min(late.value, args.evidencedLowest) : late.value
  return Number.isFinite(value) && value > 0 ? { value, draftYear } : null
}

/** The one "Estimate:" sentence a grade carries when it priced any prospect at the floor. */
export function genericProspectFloorNote(names: readonly string[]): string {
  const one = names.length === 1
  return `Estimate: ${names.join(', ')} ${one ? 'has' : 'have'} no rookie-draft, ADP or rank evidence on file, so ${one ? 'he is' : 'they are'} priced as a generic prospect of ${one ? 'his' : 'their'} class (a late round-${GENERIC_PROSPECT_PICK_ROUND} rookie pick, never above a prospect this league prices from evidence). Read this grade as softer.`
}

function sportDynastyBasis(ctx: DynastyGradeContext, availableCampusPool: boolean): string {
  const pointsBasis = ctx.sport === 'NCAAF'
    ? `Points over the best free agent at each position for the ${ctx.window.seasonLabel} college football season, using this league’s rules and its remaining weeks.`
    : sportPointsBasis({ ...ctx, sport: ctx.sport })
  if (ctx.sport === 'NCAAF' || ctx.sport === 'NCAAB') {
    return `Dynasty value. ${pointsBasis} Future seasons use the player’s recorded class year to estimate a standard four-year horizon, discounted by 15% each year. Picks use the ranked projected ${availableCampusPool ? 'available ' : ctx.sport === 'NCAAF' ? 'rostered ' : ''}freshmen as a proxy for future entrants. Redshirts, waivers, transfers and early pro exits can change the actual horizon.`
  }
  const wait = PROSPECT_WAIT_SEASONS[ctx.sport]
  const waitNote = wait > 0 ? `, then waits ${wait} more season${wait === 1 ? '' : 's'} for a draftee to reach the ${ctx.sport}` : ''
  return (
    `Dynasty value: ${pointsBasis.charAt(0).toLowerCase()}${pointsBasis.slice(1)} ` +
    `Then each of the next ${DYNASTY_SEASONS - 1} full seasons is added, moved by the player’s age on the ${ctx.sport} aging curve for his position and counted at ${Math.round(FUTURE_DISCOUNT * 100)}% of the season before. ` +
    `Ages on file are accurate to about a year. ` +
    `A draft pick is worth the dynasty value of the young player (${YOUNG_POOL_MAX_AGE[ctx.sport]} or under) ranked at that pick’s spot on a full-season board; a later draft waits one season per year${waitNote}. ` +
    `These are estimates, not a market price.`
  )
}

/** `nowShare` is set on a projected player; a pick or a prospect plays in later seasons, and FAAB is spent in this one. */
type Priced = { name: string; value: number; nowShare?: number | null; kind: 'player' | 'pick' | 'faab'; prospectBasis?: 'draft' | 'adp' | 'nba_rank' | 'nba_measured' | 'floor'; asOf?: string }

/**
 * The dynasty grade for one deal. `give` is what the graded side sends. Withheld, with the reason,
 * whenever any asset cannot be priced — never a letter drawn from part of the deal.
 */
type DynastyDeal = {
  give: readonly TradeAssetInput[]
  get: readonly TradeAssetInput[]
  ctx: DynastyGradeContext
  dynasty: SportDynastyContext
}

/** Why a deal holding an unpriceable MLB/NHL prospect is not graded, naming him as a prospect. */
export function fantraxProspectUnpricedReason(sport: string, name: string | null): string {
  const who = name?.trim() || 'This prospect'
  const kind = String(sport).toUpperCase() === 'NHL' ? 'junior or minor-league prospect' : 'minor-league prospect'
  return `${who} is a ${kind} with no rookie-draft or ADP evidence yet, so this deal isn’t graded — a prospect is never counted as worthless.`
}

/** The same, for a soccer youth prospect (Premier League 2, `apifootball:` ids). */
export function soccerYouthUnpricedReason(name: string | null): string {
  const who = name?.trim() || 'This prospect'
  return `${who} is an academy (U21) prospect with no rookie-draft evidence yet, so this deal isn’t graded — a prospect is never counted as worthless.`
}

/** The one entry whose name agrees with `name`, or none: two prospects sharing a name answer to neither. */
function uniqueByName<T extends { name: string }>(evidence: ReadonlyMap<string, T> | undefined, name: string | null | undefined): T | undefined {
  const wanted = String(name ?? '').trim()
  if (!evidence || !wanted) return undefined
  let hit: T | undefined
  for (const row of evidence.values()) {
    if (!playerNamesAgree(row.name, wanted)) continue
    if (hit && hit !== row) return undefined
    hit = row
  }
  return hit
}

export function priceSportDynastySides(args: DynastyDeal) {
  const { ctx, dynasty } = args
  const basis = sportDynastyBasis(ctx, dynasty.campusDraftValues != null)
  const index = indexBoard(ctx.board)
  const college = ctx.sport === 'NCAAF' || ctx.sport === 'NCAAB'
  let pool: number[] | null = null
  let devyPool: number[] | null = null
  const devyPickNotes: string[] = []
  const assumedAge: string[] = []
  const deepPicks: string[] = []
  const placedPicks: string[] = []
  const floored: string[] = []
  let evidencedLowest: number | null | undefined

  const priceSide = (assets: readonly TradeAssetInput[]): { priced: Priced[] } | { withheld: string; valuationGap?: 'unresolved_player' | 'missing_projections' } => {
    const priced: Priced[] = []
    for (const asset of assets) {
      if (asset.kind === 'faab') {
        priced.push({ name: faabLineName(asset.amount), value: sportFaabValue(asset.amount, ctx, FULL_SEASON_GAMES[ctx.sport]), kind: 'faab' })
        continue
      }
      if (asset.kind === 'pick') {
        pool ??= youngPlayerPool(ctx, dynasty)
        if (asset.pool === 'devy') {
          const draft = dynasty.nbaDevyDraft
          if (ctx.sport !== 'NBA' || !draft) return { withheld: 'This devy pick needs a verified college draft pool and league roster inventory.' }
          const order = draft.orderFor(asset)
          if (asset.year < order.nextYear || (order.rounds != null && asset.round > order.rounds)) {
            return { withheld: 'This devy pick is outside the league’s future draft years or configured rounds.' }
          }
          devyPool ??= [...(dynasty.nbaProspectRanks ?? [])].flatMap(([id, rank]) => {
            if (draft.held.has(id)) return []
            const value = nbaProspectValue(rank, { pool: pool!, teams: ctx.teams, season: ctx.window.season, nextDraftYear: dynasty.nextDraftYear })
            return value == null ? [] : [value]
          }).sort((a, b) => b - a)
          const slot = prospectDraftSlot(order.pick, order.teams)
          const value = slot ? devyPool[slot.overall - 1] : undefined
          if (!slot || value == null) return { withheld: 'The saved lineup order and ranked available NBA college prospects do not cover this devy pick.' }
          const quoted = value * FUTURE_DISCOUNT ** (asset.year - order.nextYear)
          devyPickNotes.push(`NBA devy pick uses ${slot.exact ? 'known' : 'estimated'} selection #${slot.overall} among ${devyPool.length} ranked available college prospects. Later drafts are discounted.`)
          priced.push({ name: pickLabel(asset), value: quoted, kind: 'pick' })
          continue
        }
        const campus = asset.draftSide === 'campus' ? dynasty.campusDraftValues : undefined
        const collegeSlot = campus ? prospectDraftSlot(asset, ctx.teams) : null
        if (campus && (!collegeSlot || collegeSlot.overall > campus.length)) {
          return { withheld: 'The verified available college prospects do not cover this Campus pick’s draft slot.' }
        }
        const p = placedPickValue({ sport: ctx.sport, pick: asset, pool: campus ?? pool, teams: ctx.teams, nextDraftYear: dynasty.nextDraftYear }, dynasty.pickSlots)
        if (!p.ok) return { withheld: p.reason }
        if (p.deep) deepPicks.push(pickLabel(asset))
        if (p.projection) placedPicks.push(p.projection)
        priced.push({ name: pickLabel(asset), value: p.value, kind: 'pick' })
        continue
      }
      const assetId = (asset.rosterPlayerId ?? asset.playerId)?.trim()
      const nbaCollege = ctx.sport === 'NBA' && /^espn:ncaab:\d+$/.test(assetId ?? '')
      const found = nbaCollege
        ? { ok: false as const, reason: `${asset.name ?? 'This college player'} needs a verified NBA prospect rank or rookie draft selection.`, valuationGap: 'missing_projections' as const }
        : resolveBoardPlayer(asset, ctx.board, index, ctx.rosterIndex, ctx.requireProviderId, ctx.rosterProvider)
      const rosterId = asset.rosterPlayerId ?? (nbaCollege || assetId?.startsWith('fantrax:') || assetId?.startsWith('apifootball:') ? assetId : null)
      const drafted = rosterId && dynasty.rookieDraftEvidence?.get(rosterId)
      const marketId = rosterId && ctx.rosterProvider === 'fantrax' && !rosterId.startsWith('fantrax:') ? 'fantrax:' + rosterId : rosterId
      /*
       * An id first; otherwise a name carried by EXACTLY ONE prospect in that evidence (2026-12-02). A league on
       * another platform holds the same prospect under an id this evidence does not use, and he must still land
       * on the pro board beside the players he is traded for.
       */
      const unresolved = !found.ok
      const adp = (marketId && dynasty.prospectAdp?.get(marketId)) || (unresolved ? uniqueByName(dynasty.prospectAdp, asset.name) : undefined)
      const ranked = ctx.sport === 'NBA'
        ? (rosterId && dynasty.nbaProspectRanks?.get(rosterId)) || (unresolved ? uniqueByName(dynasty.nbaProspectRanks, asset.name) : undefined)
        : undefined
      if ((!found.ok || !meetsSampleBar(found.player)) && ranked && !drafted) {
        pool ??= youngPlayerPool(ctx, dynasty)
        const value = nbaProspectValue(ranked, { pool, teams: ctx.teams, season: ctx.window.season, nextDraftYear: dynasty.nextDraftYear })
        if (value != null) {
          priced.push({ name: ranked.name, value, kind: 'player', prospectBasis: 'nba_rank', asOf: ranked.publishedAt })
          continue
        }
      }
      // No usable rank (none, or for a later draft): the measured recruiting cohort, when one reaches its minimum n.
      const recruit = rosterId && ctx.sport === 'NBA' ? dynasty.nbaProspectRecruiting?.get(rosterId) : undefined
      if ((!found.ok || !meetsSampleBar(found.player)) && recruit && !drafted) {
        pool ??= youngPlayerPool(ctx, dynasty)
        const measured = nbaMeasuredProspectValue(recruit, { pool, teams: ctx.teams, season: ctx.window.season, nextDraftYear: dynasty.nextDraftYear })
        if (measured) {
          priced.push({ name: recruit.name, value: measured.value, kind: 'player', prospectBasis: 'nba_measured' })
          continue
        }
      }
      const evidence = drafted || (adp && { name: adp.name, overall: adp.rank, round: Math.ceil(adp.rank / ctx.teams), teams: ctx.teams })
      if ((!found.ok || !meetsSampleBar(found.player)) && evidence) {
        pool ??= youngPlayerPool(ctx, dynasty)
        const reference = pickDynastyValue({
          sport: ctx.sport, pool, teams: evidence.teams, nextDraftYear: dynasty.nextDraftYear,
          pick: { kind: 'pick', year: dynasty.nextDraftYear, round: evidence.round, overall: evidence.overall },
        })
        if (reference.ok) {
          priced.push({ name: evidence.name, value: reference.value, kind: 'player', prospectBasis: drafted ? 'draft' : 'adp' })
          continue
        }
      }
      /*
       * An MLB/NHL Fantrax prospect (minors, juniors, unsigned) with no rookie-draft pick and no ADP to stand on:
       * still not graded — a prospect is never counted as worthless — but named as one, not "has no projection"
       * (owner, 2026-11-30, MLB/NHL devy phase 1).
       */
      /*
       * The generic-prospect floor (owner, 2026-12-03, `genericProspectFloor`). Only for an asset that IS a
       * prospect by its id space (an NBA league's college player, a Fantrax minor-leaguer or junior, a soccer
       * academy player) or, in a college basketball devy/C2C league, a named player with no projection at all.
       * Anything else unresolved, and any name matching several players, still withholds: never a guess.
       */
      const isProspect = !found.ok && !drafted && (
        nbaCollege || assetId?.startsWith('fantrax:') || assetId?.startsWith('apifootball:') ||
        (ctx.sport === 'NCAAB' && dynasty.prospectLeague === true && found.valuationGap === 'missing_projections')
      )
      if (isProspect) {
        pool ??= youngPlayerPool(ctx, dynasty)
        evidencedLowest ??= lowestEvidencedProspectValue({ sport: ctx.sport, pool, teams: ctx.teams, season: ctx.window.season, dynasty })
        const floor = genericProspectFloor({
          sport: ctx.sport, pool, teams: ctx.teams, nextDraftYear: dynasty.nextDraftYear,
          draftYear: ranked ? ranked.draftYear : recruit?.draftYear ?? null,
          evidencedLowest,
        })
        if (floor) {
          const name = asset.name?.trim() || (ranked ? ranked.name : '') || recruit?.name || (adp ? adp.name : '') || 'Unnamed prospect'
          priced.push({ name, value: floor.value, kind: 'player', prospectBasis: 'floor' })
          floored.push(name)
          continue
        }
      }
      if (!found.ok && assetId?.startsWith('apifootball:')) {
        return { withheld: soccerYouthUnpricedReason(asset.name ?? null), valuationGap: found.valuationGap }
      }
      if (!found.ok && assetId?.startsWith('fantrax:')) {
        return { withheld: fantraxProspectUnpricedReason(ctx.sport, asset.name ?? null), valuationGap: found.valuationGap }
      }
      if (!found.ok) return { withheld: `${found.reason} This deal is not graded.`, valuationGap: found.valuationGap }
      const { player } = found
      if (!meetsSampleBar(player)) {
        const has = player.sampleBar?.has ?? `${player.sampleGames} game${player.sampleGames === 1 ? '' : 's'}`
        const needs = player.sampleBar?.needs ?? `${MIN_SAMPLE_GAMES} games`
        return { withheld: `${player.name}’s projection rests on ${has}, too few to price — grades start at ${needs}. This deal is not graded.` }
      }
      const pos = player.position.trim().toUpperCase()
      const replacement = replacementForBoardPlayer(ctx, player)
      if (!replacement) {
        return { withheld: `No free agent at ${pos || `${player.name}’s position`} has a projection to measure ${player.name} against, so there is no replacement level. This deal is not graded.` }
      }
      let age = dynasty.ages.get(player.id)
      let collegeSeasons: number | undefined
      if (college) {
        const year = dynasty.classYears?.get(player.id)
        if (year == null || !Number.isInteger(year) || year < 1 || year > 4) {
          return { withheld: `${player.name} has no verified class year for this college season, so the dynasty horizon cannot be priced.` }
        }
        collegeSeasons = 5 - year
        age = undefined
      } else if (age == null) {
        age = missingAgeAssumption(ctx.sport, player.position)
        assumedAge.push(player.name)
      }
      priced.push({
        name: player.name,
        ...playerDynastySplit({ sport: ctx.sport, player, age, collegeSeasons, replacementPerGame: replacement.perGame, gamesRemaining: ctx.window.gamesRemaining }),
        kind: 'player',
      })
    }
    return { priced }
  }

  const give = priceSide(args.give)
  if ('withheld' in give) return { graded: false as const, reason: give.withheld, basis, ...(give.valuationGap ? { valuationGap: give.valuationGap } : {}) }
  const get = priceSide(args.get)
  if ('withheld' in get) return { graded: false as const, reason: get.withheld, basis, ...(get.valuationGap ? { valuationGap: get.valuationGap } : {}) }

  const giveTotal = give.priced.reduce((s, p) => s + p.value, 0)
  const getTotal = get.priced.reduce((s, p) => s + p.value, 0)
  const notes = [
    ...new Set(devyPickNotes),
    projectedPicksNote(placedPicks) ?? '',
    assumedAge.length ? `${assumedAge.join(', ')} ${assumedAge.length === 1 ? 'has' : 'have'} no age on file, so ${assumedAge.length === 1 ? 'his later seasons are' : 'their later seasons are'} valued as a player at the end of his peak.` : '',
    deepPicks.length ? `${deepPicks.join(', ')} ${deepPicks.length === 1 ? 'is' : 'are'} deeper than the young players with a projection, so ${deepPicks.length === 1 ? 'it is' : 'they are'} priced as a long shot: the weakest of them, cut to ${Math.round(DEEP_PICK_ROUND_SHARE * 100)}% for each round deeper.` : '',
  ].filter(Boolean)
  if ([...give.priced, ...get.priced].some((p) => p.prospectBasis === 'draft')) {
    notes.push('A prospect without a usable projection is estimated from the slot where this league actually selected him in a recent rookie draft, using the same points-based pick curve.')
  }
  if ([...give.priced, ...get.priced].some((p) => p.prospectBasis === 'adp')) {
    notes.push('A prospect without a usable projection is estimated from his observed Fantrax ADP rank among verified prospects, translated onto the same points-based rookie pick curve.')
  }
  if ([...give.priced, ...get.priced].some((p) => p.prospectBasis === 'nba_rank')) {
    notes.push('A verified pre-draft NBA rank estimates the prospect’s pro value on the same points-based rookie pick curve, discounted until his draft year.')
  }
  if ([...give.priced, ...get.priced].some((p) => p.prospectBasis === 'nba_measured')) {
    notes.push('A college prospect with no pre-draft rank is priced from his recruiting cohort: the measured share of recruits like him who were drafted, times the average value of the picks they went at on this league’s rookie pick curve, discounted until his draft year.')
  }
  if ([...give.priced, ...get.priced].some((p) => p.kind === 'faab')) notes.push(boardFaabBasis(ctx.faab).trim())
  if (floored.length) notes.push(genericProspectFloorNote(floored))
  const dealBasis = notes.length ? `${basis} ${notes.join(' ')}` : basis
  const source = `${ctx.sport.toLowerCase()}-${ctx.valueKind === 'categories' ? 'category' : 'points'}-dynasty`
  const line = (side: 'give' | 'get') => (p: Priced): TradeGradeLine => ({
    side,
    name: p.name,
    marketValue: round1(p.value),
    leagueValue: round1(p.value),
    source,
    valueSource: p.kind === 'faab' ? 'faab_formula' : p.kind === 'pick' || p.prospectBasis ? 'pick_curve' : 'sport_projection',
    valueAsOf: p.asOf ?? null,
    // A player worth nothing has no split to read; 0 keeps the rest of the deal's readable.
    nowShare: p.kind === 'faab' ? 1 : p.kind === 'pick' || p.prospectBasis ? 0 : p.nowShare ?? 0,
  })
  return { graded: true as const, giveTotal, getTotal, basis: dealBasis, lines: [...give.priced.map(line('give')), ...get.priced.map(line('get'))] }
}

/** A typical starter's dynasty value in this league, over the same seasons and ages the grade uses. */
export function typicalDynastyStarter(ctx: DynastyGradeContext, dynasty: SportDynastyContext): number | null {
  return typicalBoardStarter(ctx, ['dynasty', dynasty.ages, dynasty.classYears], dynastyValueOn(ctx, dynasty))
}

/** Any board player's five-season value, by any id the board knows him by. What a salary is measured against. */
export function boardDynastyValues(ctx: DynastyGradeContext, dynasty: SportDynastyContext): Map<string, number> {
  const valueOf = dynastyValueOn(ctx, dynasty)
  const out = new Map<string, number>()
  for (const player of ctx.board) {
    const replacement = meetsSampleBar(player) ? replacementForBoardPlayer(ctx, player) : null
    const value = replacement ? valueOf(player, replacement.perGame) : null
    if (value == null) continue
    for (const id of [player.id, player.rosterAlias, ...player.aliases]) if (id) out.set(id, value)
  }
  return out
}

function dynastyValueOn(ctx: DynastyGradeContext, dynasty: SportDynastyContext) {
  const college = ctx.sport === 'NCAAF' || ctx.sport === 'NCAAB'
  return (player: BoardPlayer, replacementPerGame: number): number | null => {
    const year = college ? dynasty.classYears?.get(player.id) : undefined
    if (college && (year == null || !Number.isInteger(year) || year < 1 || year > 4)) return null
    return playerDynastyValue({
      sport: ctx.sport, player, replacementPerGame, gamesRemaining: ctx.window.gamesRemaining,
      ...(college ? { age: undefined, collegeSeasons: 5 - year! } : { age: dynasty.ages.get(player.id) ?? missingAgeAssumption(ctx.sport, player.position) }),
    })
  }
}

export function gradeSportDynastyDeal(args: DynastyDeal): TradeGradeView {
  const priced = priceSportDynastySides(args)
  if (!priced.graded) return priced
  const { giveTotal, getTotal, basis, lines } = priced
  if (giveTotal <= 0 && getTotal <= 0) {
    return {
      graded: false,
      valuationGap: 'at_replacement',
      reason: 'Nobody in this deal is projected above the best free agent at his position, over the seasons covered by the grade.',
      basis,
    }
  }
  const FLOOR = 0.01
  return gradeTrade({
    giveValue: Math.max(giveTotal, FLOOR),
    getValue: Math.max(getTotal, FLOOR),
    giveMarket: giveTotal,
    getMarket: getTotal,
    unpriced: 0,
    giveCount: args.give.length,
    getCount: args.get.length,
    typicalStarter: typicalDynastyStarter(args.ctx, args.dynasty),
    basis,
    scoringApplied: args.ctx.scoringBasis === 'league',
    needApplied: false,
    needGap: null,
    lines,
    moves: [],
  })
}
