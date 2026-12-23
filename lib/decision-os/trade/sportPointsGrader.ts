import 'server-only'
import { prisma } from '@/lib/prisma'
import { getDevyConfig } from '@/lib/devy/DevyLeagueConfig'
import { collegePlayerIds } from '@/lib/c2c/campusLineup'
import { isNbaDevyLeague } from './sportPointsValue'
import { readOpenDevyDraft, savedSpecialtyDraftSlot } from './openAnnualC2CDraft'
import type { SportDynastyContext } from './sportDynastyValue'

import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import type { TradeGradeView } from './tradeGrade'
import {
  lineupSlotsFor,
  loadSportPointsBase,
  type SportPointsBaseResult,
  type SportPointsLeague,
  type SportScoringFormat,
} from './sportPointsContext'
import { gradeSportPointsDeal, isPointsGradedSport, type PointsGradedSport } from './sportPointsValue'
import { loadCachedLeagueBoardBase } from '../value-os/leagueBoard'
import { boardDynastyValues, gradeSportDynastyDeal, isDynastyGradedSport, isSalaryCapLeagueType } from './sportDynastyValue'
import { gradeSalaryCapBoardDeal } from './salaryCapBoardGrade'
import { loadContracts } from './loadContracts'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { createNbaCampusTradeGrader } from './nbaCampusTradeValue'
import { pointsSeasonsFromLeagueBook } from './conceptGradingRegistry'
import { leagueVariantFor } from '@/lib/core-app/valueBook'
import { loadPointsKeeperCosts } from './sportPointsKeeperCosts'
import { sportPickSlots, type LoadSportPickSlots } from './sportPickSlots'
import type { PointsKeeperCosts } from './sportPointsKeeper'
import { withBoardTeams } from './boardTeamNeed'
import { sportNeedBoard } from './needBoards'
import type { DealTeams } from './teamGrade'

/**
 * The daily-sport half of the one grade — NBA, college basketball, NHL — shared by
 * `createLeagueTradeGrader` and the Trade Center console (in a league and in the open analyzer), so no
 * two surfaces can grade one of these deals differently. Null for every other sport.
 *
 * Every view it returns is final for that deal: a letter on points over replacement, or withheld with
 * the reason (a category league it cannot read, a keeper league, a thin projection, a pick outside a
 * dynasty league). An NBA, NHL or MLB dynasty league is graded over five seasons, picks included. It
 * never falls through to the NFL chart, which prices none of these sports.
 */
type SportPointsGrader = {
  /** `teams` gives each side its own letter (`./boardTeamNeed.ts`); without it the grade is league value. */
  grade(give: readonly TradeAssetInput[], get: readonly TradeAssetInput[], teams?: DealTeams | null): Promise<TradeGradeView>
}

type SportPointsGraderDeps = {
  loadBase: typeof loadSportPointsBase
  /**
   * The in-league board, through Value OS's cache (2026-11-21) — the board every value surface reads, so a trade
   * grade and a value answer price a player alike. Absent (as in tests that inject `loadBase`): `loadBase` is used.
   */
  loadLeagueBase?: (args: { sport: PointsGradedSport; league: SportPointsLeague }) => Promise<SportPointsBaseResult>
  /** A KEEPER league's costs (`./sportPointsKeeperCosts.ts`). Absent: the production loader. */
  loadKeeperCosts?: (league: SportPointsLeague) => Promise<PointsKeeperCosts>
  /** A SALARY-CAP league's contracts. Absent: the production loader. */
  loadContracts?: typeof loadContracts
  /** Where the next rookie draft's picks land. Absent: this league's stored standings and draft order. */
  loadPickSlots?: LoadSportPickSlots
}

/**
 * 🛑 PIRATE AND EFL SIT ON A BOOK, AND THE BOOK DECIDES HOW MANY SEASONS COUNT (owner's fix, 2026-11-26).
 *
 * The loader reads the seasons off the league type (`isDynastyLeagueType`), and neither `pirate` nor `efl`
 * contains "dynasty" — so a Pirate or EFL league outside football was graded on this season alone, valuing a
 * 21-year-old exactly like a 33-year-old in a league that keeps both for years. The concept registry marks
 * those rows `seasons: 'league_book'`; for them the loader is handed the league's BOOK as its type — the one
 * answer `leagueVariantFor` gives every value surface (EFL always dynasty; Pirate dynasty unless the
 * commissioner confirmed a redraft base). Every other league is passed through untouched.
 */
function bookSeasonsLeague(league: SportPointsLeague | null, sport: string): SportPointsLeague | null {
  if (!league || !pointsSeasonsFromLeagueBook(league.leagueType, sport)) return league
  return { ...league, leagueType: leagueVariantFor(league.settings, league.leagueType).dynasty ? 'dynasty' : 'redraft' }
}

export function createSportPointsGrader(
  args: {
    sport: string | null | undefined
    league: SportPointsLeague | null
    /** The open analyzer's scoring choice (points, or a category preset). A league uses its own settings. */
    format?: SportScoringFormat | null
  },
  deps: SportPointsGraderDeps = { loadBase: loadSportPointsBase, loadLeagueBase: (a) => loadCachedLeagueBoardBase(a) },
): SportPointsGrader | null {
  const sport = String(args.sport ?? '').trim().toUpperCase()
  if (!isPointsGradedSport(sport)) return null
  const league = bookSeasonsLeague(args.league, sport)
  if (sport === 'NBA' && league?.leagueType === 'c2c' && isNativePlatform(league.platform)) {
    const grade = createNbaCampusTradeGrader(league, deps.loadBase)
    return { async grade(give, get) {
      try { return await grade(give, get) }
      catch { return { graded: false, reason: 'Campus-to-Canton values could not be loaded just now.', basis: null } }
    } }
  }
  let base: Promise<SportPointsBaseResult> | null = null
  const baseOnce = () =>
    (base ??= (league && deps.loadLeagueBase
      ? deps.loadLeagueBase({ sport, league })
      : deps.loadBase({ sport, league, format: league ? null : args.format ?? null }))
      .catch((): SportPointsBaseResult => ({ ok: false, reason: `This league’s ${sport} values could not be loaded just now.` })))

  // A keeper league: this season plus a one-season keeper option, priced on costs that must be on file (2026-11-30).
  const isKeeper = String(league?.leagueType ?? '').trim().toLowerCase() === 'keeper'
  let keeperCosts: Promise<PointsKeeperCosts> | null = null
  const keeperCostsOnce = () =>
    (keeperCosts ??= (deps.loadKeeperCosts ?? loadPointsKeeperCosts)(league!)
      .catch((): PointsKeeperCosts => ({ ok: false, reason: 'This league’s keeper costs could not be read just now.' })))

  let contracts: ReturnType<typeof loadContracts> | undefined

  const pickSlotsFor = sportPickSlots(league, sport, deps.loadPickSlots)
  let devyDraft: Promise<SportDynastyContext['nbaDevyDraft']> | undefined
  const loadDevyDraft = async (teams: number, nextDraftYear: number) => {
    if (!league || !isNbaDevyLeague(league.leagueType, sport)) return undefined
    const [rosters, rights, drafts, config] = await Promise.all([
      prisma.roster.findMany({ where: { leagueId: league.id }, select: { playerData: true } }),
      prisma.devyRights.findMany({ where: { leagueId: league.id, state: { notIn: ['PROMOTED_TO_PRO', 'RIGHTS_EXPIRED'] } }, select: { devyPlayerId: true } }),
      readOpenDevyDraft(league.id).catch(() => []),
      getDevyConfig(league.id).catch(() => null),
    ])
    if (league.leagueSize !== teams || rosters.length !== teams) return undefined
    const held = new Set([...rosters.flatMap((roster) => [...collegePlayerIds(roster.playerData)]), ...rights.map((row) => row.devyPlayerId)])
    const nextYear = Math.min(nextDraftYear, ...drafts.map((draft) => draft.year))
    return { held, orderFor(pick: Extract<TradeAssetInput, { kind: 'pick' }>) {
      const matching = drafts.filter((draft) => draft.year === pick.year)
      const open = matching.length === 1 ? matching[0]! : null
      return { pick: savedSpecialtyDraftSlot(pick, open), teams: open?.teams ?? teams, nextYear, rounds: open?.rounds ?? config?.devyDraftRounds }
    } }
  }

  return {
    async grade(give, get, teams) {
      const loaded = await baseOnce()
      if (!loaded.ok) return { graded: false, reason: loaded.reason, basis: null, ...(loaded.valuationGap ? { valuationGap: loaded.valuationGap } : {}) }
      const { ctx } = loaded
      const forTeams = (view: TradeGradeView) => teams ? withBoardTeams(view, {
        give, get, teams, board: sportNeedBoard(ctx, () => lineupSlotsFor(ctx.sport, league?.settings ?? null).slots),
      }) : view
      // An NBA, NHL or MLB dynasty league: five seasons and draft picks (`./sportDynastyValue.ts`).
      if (ctx.dynasty && isDynastyGradedSport(ctx.sport)) {
        const hasDevyPick = [...give, ...get].some((asset) => asset.kind === 'pick' && asset.pool === 'devy')
        const nbaDevyDraft = hasDevyPick
          ? await (devyDraft ??= loadDevyDraft(ctx.teams, ctx.dynasty.nextDraftYear).catch(() => undefined))
          : undefined
        const pickSlots = await pickSlotsFor([...give, ...get], ctx.dynasty.nextDraftYear)
        const board = { ...ctx, sport: ctx.sport }
        const dynasty = { ...ctx.dynasty, ...(nbaDevyDraft ? { nbaDevyDraft } : {}), ...(pickSlots ? { pickSlots } : {}) }
        const view = gradeSportDynastyDeal({ give, get, ctx: board, dynasty })
        if (!league || !isSalaryCapLeagueType(league.leagueType)) return forTeams(view)
        const season = league.season ?? ctx.window.season
        return forTeams(gradeSalaryCapBoardDeal(view, {
          assets: [...give, ...get], season, board: ctx.board, rosterIndex: ctx.rosterIndex,
          contracts: await (contracts ??= (deps.loadContracts ?? loadContracts)(league.id, season).catch(() => new Map())),
          values: () => boardDynastyValues(board, dynasty),
        }))
      }
      if (isKeeper) {
        const costs = await keeperCostsOnce()
        return forTeams(gradeSportPointsDeal({ give, get, ctx,
          ...(costs.ok ? { keeperCosts: costs.byId, ...(costs.auction ? { keeperAuction: costs.auction } : {}) } : { keeperGap: costs.reason }) }))
      }
      return forTeams(gradeSportPointsDeal({ give, get, ctx }))
    },
  }
}
