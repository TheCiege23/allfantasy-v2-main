import 'server-only'
import { loadAvailableDevyPool } from './leagueAssetPolicy'
import { loadNcaafCampusDraftRates } from './ncaafRedraftContext'
import { playerDynastyValue } from './sportDynastyValue'

import type { LeagueTypeBasis } from '@/lib/league/leagueTypeGrading'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import type { TradeGradeView } from './tradeGrade'
import { loadNcaafClassYears, loadNcaafRedraftBase, type NcaafRedraftBaseResult } from './ncaafRedraftContext'
import { gradeNcaafRedraftDeal, ncaafDealPositions, ncaafPickRefusal, NCAAF_C2C_PICK_REASON, NCAAF_SEASON_ONLY_PICKS_REASON } from './ncaafRedraftValue'
import { boardDynastyValues, gradeSportDynastyDeal, isSalaryCapLeagueType, priceSportDynastySides, FULL_SEASON_GAMES } from './sportDynastyValue'
import { gradeSalaryCapBoardDeal } from './salaryCapBoardGrade'
import { loadContracts } from './loadContracts'
import { collegeGradingFor } from './conceptGradingRegistry'
import { nextRookieDraftYear } from './sportPointsContext'
import { indexBoard, type BoardPlayer, type LineupSlot } from './sportPointsValue'
import { withBoardTeams } from './boardTeamNeed'
import { sportNeedBoard } from './needBoards'
import type { DealTeams } from './teamGrade'
import { allowedPositionsForSlot } from '@/lib/redraft/lineupValidation'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { loadLeagueFaab } from './leagueFaabBalances'
import { sportPickSlots, type LoadSportPickSlots } from './sportPickSlots'
import type { LeagueFaab } from './boardFaabValue'

/**
 * The college half of the one grade, shared by `createLeagueTradeGrader` and the Trade Center console
 * (which prices through `gradePricedSides` directly) so the two cannot grade a college deal differently.
 *
 * Every college concept is graded here, on the basis the concept registry names (`collegeGradingFor`):
 * the rest-of-season basis (points over replacement) for concepts whose rosters reset, the dynasty basis
 * (seasons by class year, picks from the projected freshman pool) for multi-season ones, or withheld with
 * the reason where the format's adjustment has no college form. Never the NFL chart.
 */
type NcaafLeagueGrader = {
  /**
   * A grade, or null when another sub-grader owns this league type (Zombie). `teams` gives each side its own letter
   * (`./boardTeamNeed.ts`); without it the grade is league value.
   */
  grade(give: readonly TradeAssetInput[], get: readonly TradeAssetInput[], teams?: DealTeams | null): Promise<TradeGradeView | null>
  priceDivision(give: readonly TradeAssetInput[], get: readonly TradeAssetInput[]): Promise<TradeGradeView | ReturnType<typeof priceSportDynastySides> | null>
}

type NcaafLeagueGraderDeps = {
  loadBase: typeof loadNcaafRedraftBase
  loadClassYears?: typeof loadNcaafClassYears
  /** The league's FAAB budget and balances; read only for a deal that carries FAAB. Absent: the production loader. */
  loadFaab?: (leagueId: string) => Promise<LeagueFaab | null>
  /** Where the next entry draft's picks land. Absent: this league's stored standings and draft order. */
  loadPickSlots?: LoadSportPickSlots
  /** A SALARY-CAP league's contracts. Absent: the production loader. */
  loadContracts?: typeof loadContracts
}

/** The league's starting slots; empty when the lineup cannot be read. */
function collegeLineup(settings: unknown): LineupSlot[] {
  try {
    return [...resolveRedraftRosterConfig('NCAAF', settings).starterCapacities].map(([slot, count]) => ({
      slot, count, eligible: allowedPositionsForSlot('NCAAF', slot),
    }))
  } catch {
    return []
  }
}

export function createNcaafLeagueGrader(
  league: {
    id: string
    platform: string | null | undefined
    settings: unknown
    leagueType: LeagueTypeBasis
    leagueSize?: number | null
    season?: number | null
    status?: string | null
    campusOnly?: boolean
  },
  deps: NcaafLeagueGraderDeps = { loadBase: loadNcaafRedraftBase },
): NcaafLeagueGrader {
  /*
   * 🛑 THE BASIS IS THE CONCEPT REGISTRY'S CALL (`./conceptGradingRegistry.ts`), NOT A SECOND TYPE TEST HERE.
   * This used to grade only redraft and dynasty-family types and return null for every other college concept,
   * so the one grader priced those deals on the NFL market chart (owner's fix, 2026-11-26). Now every college
   * concept has a college basis or a withheld reason; null means only that another grader owns it (Zombie).
   */
  const plan = collegeGradingFor(league.leagueType.type, league.settings)
  const isRedraft = String(league.leagueType.type).toLowerCase() === 'redraft'
  const isDynasty = plan != null && 'basis' in plan && plan.basis === 'dynasty'
  // A college keeper league (2026-12-02): the rest-of-season basis, with its picks priced.
  const isKeeper = String(league.leagueType.type).toLowerCase() === 'keeper'
  let faab: Promise<LeagueFaab | null> | null = null
  const faabOnce = () => (faab ??= (deps.loadFaab ?? loadLeagueFaab)(league.id).catch(() => null))
  const isCap = isSalaryCapLeagueType(league.leagueType.type)
  let contracts: ReturnType<typeof loadContracts> | null = null
  const contractsOnce = async () => league.season
    ? (contracts ??= (deps.loadContracts ?? loadContracts)(league.id, league.season).catch(() => new Map()))
    : new Map<string, never>()
  let base: Promise<NcaafRedraftBaseResult> | null = null
  let eligibility: Promise<Map<string, number>> | null = null
  const lineup = collegeLineup(league.settings)
  const startersPerTeam = lineup.reduce((n, slot) => n + slot.count, 0) || null
  // A Campus side's draft has its own order, so only a whole-league draft follows these standings.
  const pickSlotsFor = sportPickSlots(league.campusOnly ? null : league, 'NCAAF', deps.loadPickSlots)
  const baseOnce = () =>
    (base ??= deps
      .loadBase({ id: league.id, platform: league.platform, settings: league.settings, ...(league.campusOnly ? { campusOnly: true } : {}) })
      .catch((): NcaafRedraftBaseResult => ({ ok: false, reason: 'This league’s college values could not be loaded just now.' })))

  async function evaluate<T>(give: readonly TradeAssetInput[], get: readonly TradeAssetInput[], priceDynasty: (args: Parameters<typeof gradeSportDynastyDeal>[0]) => T, teams: DealTeams | null = null): Promise<TradeGradeView | T | null> {
    if (!plan) return null
    if ('withheld' in plan) return { graded: false, reason: plan.withheld, basis: null }
    if (!isDynasty) {
      // Rest of season: a pick has no season to be used in. Redraft keeps its own wording.
      if (isRedraft) {
        const pick = ncaafPickRefusal([...give, ...get], true)
        if (pick) return { graded: false, reason: pick, basis: null }
      } else if (!isKeeper && [...give, ...get].some((asset) => asset.kind === 'pick')) {
        return { graded: false, reason: NCAAF_SEASON_ONLY_PICKS_REASON, basis: null }
      }
    } else if (plan.campusPicksOnly && [...give, ...get].some((asset) => asset.kind === 'pick' && asset.draftSide !== 'campus')) {
      return { graded: false, reason: NCAAF_C2C_PICK_REASON, basis: null }
    }
    const loaded = await baseOnce()
    if (!loaded.ok) return { graded: false, reason: loaded.reason, basis: null, ...(loaded.valuationGap ? { valuationGap: loaded.valuationGap } : {}) }
    const { rostered, perGameByRosterId, window } = loaded.base
    const assets = [...give, ...get]
    if (league.campusOnly && (league.season !== window.season || assets.some((asset) => asset.kind === 'player' &&
      !rostered.some((player) => player.rosterPlayerId === (asset.rosterPlayerId ?? asset.playerId))))) {
      return { graded: false, reason: 'Each player needs a verified Campus roster ID and projections for this league season.', basis: null }
    }
    const dealPositions = ncaafDealPositions(assets, rostered, perGameByRosterId)
    // FAAB, a keeper pick and a typical starter are measured against the whole rostered board, so every position needs its replacement.
    const wholeBoard = startersPerTeam != null || assets.some((asset) => asset.kind === 'faab' || (isKeeper && asset.kind === 'pick'))
    const positions = wholeBoard
      ? [...new Set([...dealPositions, ...rostered.flatMap((player) => {
          const position = String(perGameByRosterId.get(player.rosterPlayerId)?.position ?? player.position ?? '').trim().toUpperCase()
          return position ? [position] : []
        })])]
      : dealPositions
    const leagueFaab = assets.some((asset) => asset.kind === 'faab') ? await faabOnce() : null
    if (isDynasty) {
      const board: BoardPlayer[] = rostered.flatMap((player) => {
        const line = perGameByRosterId.get(player.rosterPlayerId)
        const position = line?.position ?? player.position
        return line && position ? [{
          id: player.rosterPlayerId, name: player.name, position, perGame: line.perGame, tradeMarket: line.tradeMarket, aliases: [], sampleGames: null,
        }] : []
      })
      const classYears = await (eligibility ??= (deps.loadClassYears ?? loadNcaafClassYears)(
        league.platform, board.map((p) => p.id), window.season, ...(league.campusOnly ? [true] as const : []),
      ).catch(() => new Map()))
      const hasPicks = assets.some((asset) => asset.kind === 'pick')
      const teams = league.leagueSize
      if (hasPicks && (teams == null || !Number.isInteger(teams) || teams < 2)) {
        return { graded: false, reason: 'The league’s team count is needed to price its college dynasty picks.', basis: null }
      }
      const prospects = league.campusOnly && hasPicks
        ? await loadAvailableDevyPool(league.id, { season: window.season, held: rostered.map((player) => player.rosterPlayerId) })
        : null
      const rates = prospects ? await loadNcaafCampusDraftRates(prospects, window.season) : null
      const freshmanPositions = hasPicks ? [...board, ...(rates?.values() ?? [])].flatMap((p) => p.position ? [p.position] : []) : []
      const replacementByPosition = await loaded.base.replacementFor([...new Set([...positions, ...freshmanPositions])])
      const campusDraftValues = prospects?.flatMap((prospect) => {
        const line = rates?.get(prospect.devyPlayerId)
        const pos = line?.position?.toUpperCase()
        const free = pos ? replacementByPosition.get(pos) : undefined
        if (!line || !pos || !free) return []
        const value = playerDynastyValue({ sport: 'NCAAF', player: { ...line, position: pos }, collegeSeasons: 4,
          replacementPerGame: free.perGame, gamesRemaining: FULL_SEASON_GAMES.NCAAF })
        return value > 0 ? [value] : []
      }).sort((a, b) => b - a)
      const nextDraftYear = nextRookieDraftYear(league, window.season, window.weeks, FULL_SEASON_GAMES.NCAAF)
      const pickSlots = await pickSlotsFor(assets, nextDraftYear)
      return priceDynasty({
        give, get,
        ctx: {
          sport: 'NCAAF', board, rosterIndex: indexBoard(board, true), replacementByPosition,
          window: { season: window.season, seasonLabel: String(window.season), gamesRemaining: window.weeks },
          scoringBasis: 'league', teams: teams ?? 12, faab: leagueFaab,
          ...(teams && startersPerTeam ? { startersPerTeam } : {}),
        },
        dynasty: { ages: new Map(), classYears, campusDraftValues, nextDraftYear, ...(pickSlots ? { pickSlots } : {}) },
      })
    }
    const replacementByPosition = await loaded.base.replacementFor(positions)
    const view = gradeNcaafRedraftDeal({
      give, get,
      ctx: { rostered, perGameByRosterId, replacementByPosition, window, faab: leagueFaab,
        ...(league.leagueSize && startersPerTeam ? { starters: league.leagueSize * startersPerTeam } : {}), ...(isKeeper ? { keeper: { teams: league.leagueSize ?? null } } : {}) },
    })
    if (!teams) return view
    const board: BoardPlayer[] = rostered.flatMap((player) => {
      const line = perGameByRosterId.get(player.rosterPlayerId)
      const position = line?.position ?? player.position
      return line && position ? [{ id: player.rosterPlayerId, name: player.name, position, perGame: line.perGame, aliases: [], sampleGames: null }] : []
    })
    return withBoardTeams(view, { give, get, teams, board: sportNeedBoard({ board, replacementByPosition, rosterIndex: indexBoard(board, true) }, () => lineup) })
  }
  return {
    grade: async (give, get, teams) => {
      const capContracts = isCap ? await contractsOnce() : null
      return evaluate(give, get, (deal) => {
        const plain = gradeSportDynastyDeal(deal)
        const view = capContracts ? gradeSalaryCapBoardDeal(plain, {
          assets: [...give, ...get], season: league.season ?? deal.ctx.window.season, board: deal.ctx.board, rosterIndex: deal.ctx.rosterIndex,
          contracts: capContracts, values: () => boardDynastyValues(deal.ctx, deal.dynasty),
        }) : plain
        return teams ? withBoardTeams(view, { give, get, teams, board: sportNeedBoard(deal.ctx, () => lineup) }) : view
      }, teams ?? null)
    },
    priceDivision: (give, get) => evaluate(give, get, priceSportDynastySides),
  }
}
