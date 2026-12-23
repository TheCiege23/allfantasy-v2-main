import 'server-only'

import { prisma } from '@/lib/prisma'
import { getDevyConfig } from '@/lib/devy/DevyLeagueConfig'
import { loadRookieFirsts } from '@/lib/devy/rookieFirsts'
import type { LeagueTradeChart } from '@/lib/trade-value-console/leagueTradePricing'
import { readOpenDevyDraft, savedSpecialtyDraftSlot } from './openAnnualC2CDraft'
import type { PricedAsset } from '@/lib/hybrid-valuation'
import type { LeagueTypeBasis } from '@/lib/league/leagueTypeGrading'
import type { TradeAssetInput, TradeConsolePlayerLine } from '@/lib/trade-value-console/types'
import {
  applyDevyPickPricing,
  applyDevyPricing,
  devyPickBoard,
  nextDraftYearFor,
  pickPolicyRefusal,
  priceHeldDevyAssets,
  type HeldDevyPlayer,
} from './leagueAssetRules'

/**
 * The league half of Phase 9's asset rules (`./leagueAssetRules.ts`), shared by `createLeagueTradeGrader`
 * and the Trade Center console — the deal and its counters — so no chart-path grade can price a pick or
 * a devy prospect differently from another.
 *
 * DB-first: `DevyRights` and `DevyPlayer`. No provider call.
 *
 * ⚠ A PROSPECT IS PRICED ONLY WHEN THIS LEAGUE HOLDS HIM. The league type is not the evidence: an
 * imported "dynasty" league can carry devy rights and a "devy" label can carry none. Rights held here
 * are the fact, and matching inside them — by id, or a name only one held prospect carries — is how a
 * college player avoids being priced as the stranger who shares his name.
 */

type DevyPricedSide = {
  lines: TradeConsolePlayerLine[]
  priced: PricedAsset[]
  devyPriced: number
  unmeasured: string[]
  /** Held prospects priced at the generic-prospect floor (`devyProspectFloor`): the grade notes the estimate. */
  floored: string[]
  /** Held prospects priced as a first-round rookie pick (`eliteProspectPick`): the grade says so. */
  elite?: string[]
  pickNotes?: string[]
}

type LeagueAssetPolicy = {
  /** Why the deal's picks cannot be priced in this league, or null. */
  pickRefusal(assets: readonly TradeAssetInput[]): string | null
  /** Price the lines the chart could not, when they are prospects this league holds. */
  priceDevy(side: { inputs: readonly TradeAssetInput[]; lines: TradeConsolePlayerLine[]; priced: PricedAsset[]; chart?: LeagueTradeChart }): Promise<DevyPricedSide>
}

/**
 * Rights that no longer make him a prospect held here. Exported so the per-league Devy tab
 * (`lib/core-app/devyLeagueTab.ts`) counts "held" exactly as the grade prices it.
 */
export const DEVY_RIGHTS_NOT_HELD_STATES: readonly string[] = ['PROMOTED_TO_PRO', 'RIGHTS_EXPIRED']

export async function loadHeldDevyPlayers(leagueId: string): Promise<HeldDevyPlayer[]> {
  const rights = await prisma.devyRights
    .findMany({ where: { leagueId, state: { notIn: [...DEVY_RIGHTS_NOT_HELD_STATES] } }, select: { devyPlayerId: true } })
    .catch(() => [] as Array<{ devyPlayerId: string }>)
  const ids = [...new Set(rights.map((r) => r.devyPlayerId))]
  if (ids.length === 0) return []
  const rows = await prisma.devyPlayer
    .findMany({
      where: { id: { in: ids }, graduatedToNFL: false },
      select: {
        id: true,
        name: true,
        sport: true,
        position: true,
        ppaSeasonTotal: true,
        recruitingComposite: true,
        recruitingStars: true,
        recruitingRanking: true,
        draftEligibleYear: true,
      },
    })
    .catch(() => [])
  const rookieFirsts = rows.length ? await loadRookieFirsts() : undefined
  return rows.map((r) => ({
    ...(rookieFirsts ? { rookieFirsts, recruitingRanking: r.recruitingRanking ?? null } : {}),
    devyPlayerId: r.id,
    name: r.name,
    sport: r.sport ?? null,
    position: r.position ?? null,
    ppaSeasonTotal: r.ppaSeasonTotal ?? null,
    recruitingComposite: r.recruitingComposite ?? null,
    recruitingStars: r.recruitingStars ?? null,
    draftEligibleYear: r.draftEligibleYear ?? null,
  }))
}

const DEVY_SKILL_POSITIONS = ['QB', 'RB', 'WR', 'TE']

/**
 * The prospects a devy-draft pick in this league can still select: every not-yet-drafted skill prospect
 * no team here holds rights on. DB-first (`DevyRights`, `DevyPlayer`). Empty on a read failure — every
 * devy pick is then withheld, never priced on the rookie chart.
 */
export async function loadAvailableDevyPool(
  leagueId: string,
  campus?: { season: number; held: readonly string[] },
): Promise<Array<HeldDevyPlayer & { cfbdId?: string | null }>> {
  const rights = await prisma.devyRights
    .findMany({ where: { leagueId, state: { notIn: [...DEVY_RIGHTS_NOT_HELD_STATES] } }, select: { devyPlayerId: true } })
    .catch(() => null)
  if (!rights) return []
  const taken = [...new Set([...rights.map((r) => r.devyPlayerId), ...(campus?.held ?? [])])]
  const rows = await prisma.devyPlayer
    .findMany({
      where: { graduatedToNFL: false, devyEligible: true, sport: 'NCAAF', position: { in: DEVY_SKILL_POSITIONS },
        ...(campus ? { lastRosterYear: campus.season, classYear: 1, draftStatus: 'college', cfbdId: { not: null } } : {}),
        ...(taken.length ? { id: { notIn: taken } } : {}) },
      select: { id: true, name: true, position: true, cfbdId: true, ppaSeasonTotal: true, recruitingComposite: true, recruitingStars: true, recruitingRanking: true, draftEligibleYear: true },
    })
    .catch(() => [])
  const rookieFirsts = rows.length ? await loadRookieFirsts() : undefined
  return rows.map((r) => ({
    ...(rookieFirsts ? { rookieFirsts, recruitingRanking: r.recruitingRanking ?? null } : {}),
    devyPlayerId: r.id,
    name: r.name,
    cfbdId: r.cfbdId,
    position: r.position ?? null,
    ppaSeasonTotal: r.ppaSeasonTotal ?? null,
    recruitingComposite: r.recruitingComposite ?? null,
    recruitingStars: r.recruitingStars ?? null,
    draftEligibleYear: r.draftEligibleYear ?? null,
  }))
}

/**
 * The trade evaluator's first pricing pass, given the grade's devy rule (2026-09-28, see
 * `priceHeldDevyAssets`). Same conditions as `priceDevy` below: an NFL league with a known season, and
 * prospects THIS league holds. `leagueId` must be a league the caller is a member of — the route
 * passes the id `resolveEvaluationLeagueId` returned, the one the grade itself uses. Never throws.
 */
export async function priceEvaluatorDevy(
  args: { leagueId: string; prices: readonly PricedAsset[] },
  deps: {
    loadHeld: (leagueId: string) => Promise<HeldDevyPlayer[]>
    loadLeague: (leagueId: string) => Promise<{ sport: string | null; season: number | null } | null>
  } = {
    loadHeld: loadHeldDevyPlayers,
    loadLeague: async (leagueId) => {
      const row = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, season: true } }).catch(() => null)
      return row ? { sport: String(row.sport), season: row.season } : null
    },
  },
): Promise<{ prices: PricedAsset[]; devyPriced: string[]; unmeasured: string[]; floored: string[] }> {
  const unchanged = { prices: [...args.prices], devyPriced: [] as string[], unmeasured: [] as string[], floored: [] as string[] }
  try {
    if (!args.prices.some((p) => p.unpriced)) return unchanged
    const league = await deps.loadLeague(args.leagueId)
    if (!league || String(league.sport ?? '').toUpperCase() !== 'NFL' || league.season == null) return unchanged
    const held = await deps.loadHeld(args.leagueId).catch(() => [] as HeldDevyPlayer[])
    if (held.length === 0) return unchanged
    return priceHeldDevyAssets({ prices: args.prices, held, currentSeason: league.season, prospectFloor: true })
  } catch {
    return unchanged
  }
}

type LeagueAssetPolicyDeps = {
  loadHeld: (leagueId: string) => Promise<HeldDevyPlayer[]>
  /** The undrafted pool a devy-draft pick selects from. */
  loadPool?: (leagueId: string) => Promise<HeldDevyPlayer[]>
}

export function createLeagueAssetPolicy(
  league: {
    id: string
    sport: string
    leagueType: LeagueTypeBasis
    season?: number | null
    status?: string | null
    /** Teams in the league — places a devy-draft pick's slot. */
    leagueSize?: number | null
  },
  deps: LeagueAssetPolicyDeps = { loadHeld: loadHeldDevyPlayers, loadPool: loadAvailableDevyPool },
): LeagueAssetPolicy {
  const isNfl = String(league.sport).toUpperCase() === 'NFL'
  let held: Promise<HeldDevyPlayer[]> | null = null
  const heldOnce = () => (held ??= deps.loadHeld(league.id).catch(() => []))
  let board: Promise<number[]> | null = null
  let devyDrafts: ReturnType<typeof readOpenDevyDraft> | undefined
  let devyConfig: ReturnType<typeof getDevyConfig> | undefined
  const factors = new WeakMap<LeagueTradeChart, Promise<number | null>>()
  const factorFor = (chart?: LeagueTradeChart) => {
    if (!chart || league.leagueType.type === 'c2c') return Promise.resolve(1)
    let factor = factors.get(chart)
    if (!factor) {
      factor = import('./footballCampusTradeValue').then(({ optionChartFactor }) => optionChartFactor(chart)).catch(() => null)
      factors.set(chart, factor)
    }
    return factor
  }
  const qbShares = new WeakMap<LeagueTradeChart, Promise<number>>()
  const qbShareOf = (chart?: LeagueTradeChart) => {
    if (!chart || league.leagueType.type === 'c2c') return Promise.resolve(1)
    let share = qbShares.get(chart)
    if (!share) {
      share = import('./footballCampusTradeValue').then(({ optionChartQbShare }) => optionChartQbShare(chart)).catch(() => 1)
      qbShares.set(chart, share)
    }
    return share
  }
  const boardOnce = (season: number, qbShare: number) =>
    (board ??= (deps.loadPool ?? loadAvailableDevyPool)(league.id).catch(() => [] as HeldDevyPlayer[]).then((pool) => devyPickBoard(pool, season, qbShare)))

  /*
   * A devy-draft pick (`pool: 'devy'`) buys a prospect, so it is priced on the prospects' scale or
   * withheld — never left on the NFL rookie chart (see `devyDraftPickValue`). C2C keeps its own pick rules
   * (`footballTradeFormatGrade`), which already withhold a pick without its Campus/Canton/Combined side.
   */
  const priceDevyPicks = async (side: DevyPricedSide & { inputs: readonly TradeAssetInput[] }, scale: number | null, qbShare: number): Promise<DevyPricedSide> => {
    if (league.leagueType.type === 'c2c' || !side.inputs.some((a) => a.kind === 'pick' && a.pool === 'devy')) return side
    const season = league.season ?? null
    const refusal = !isNfl
      ? null // pickPolicyRefusal already refuses every pick outside the NFL.
      : season == null
        ? 'A devy-draft pick cannot be priced: the league season is not on file, so neither is the pool it selects from.'
        : null
    const [drafts, config] = await Promise.all([
      devyDrafts ??= readOpenDevyDraft(league.id).catch(() => []),
      devyConfig ??= getDevyConfig(league.id).catch(() => null),
    ])
    const earliest = Math.min(...drafts.map((draft) => draft.year))
    const nextDraftYear = season == null ? 0 : Math.min(earliest, nextDraftYearFor(season, league.status))
    const out = applyDevyPickPricing({
      inputs: side.inputs,
      lines: side.lines,
      priced: side.priced,
      board: season != null && isNfl && scale != null ? (await boardOnce(season, qbShare)).map((value) => value * scale) : [],
      teams: league.leagueSize ?? null,
      nextDraftYear,
      refusal: refusal ?? (scale == null ? 'This devy pick needs comparable players to translate its prospect value to the league’s market scale.' : null),
      draftForPick(pick) {
        const matching = drafts.filter((draft) => draft.year === pick.year)
        const draft = matching.length === 1 ? matching[0]! : null
        return { pick: savedSpecialtyDraftSlot(pick, draft), teams: draft?.teams ?? league.leagueSize ?? null,
          rounds: draft?.rounds ?? config?.devyDraftRounds, nextDraftYear }
      },
    })
    return { lines: out.lines, priced: out.priced, devyPriced: side.devyPriced, unmeasured: [...side.unmeasured, ...out.refused],
      floored: side.floored, elite: side.elite, pickNotes: out.notes }
  }

  return {
    pickRefusal(assets) {
      return pickPolicyRefusal({
        sport: league.sport,
        leagueType: league.leagueType.type,
        leagueSeason: league.season ?? null,
        leagueStatus: league.status ?? null,
        assets,
      })
    },
    async priceDevy(side) {
      const hasDevyPick = isNfl && league.leagueType.type !== 'c2c' &&
        side.inputs.some((asset) => asset.kind === 'pick' && asset.pool === 'devy')
      const players = await (async (): Promise<DevyPricedSide> => {
        const unchanged: DevyPricedSide = { lines: side.lines, priced: side.priced, devyPriced: 0, unmeasured: [], floored: [] }
        // Nothing the chart missed, or no season to measure the wait from: nothing to read.
        if (!isNfl || league.season == null || !side.lines.some((l) => l.unpriced)) return unchanged
        const list = await heldOnce()
        if (list.length === 0) return unchanged
        return applyDevyPricing({ inputs: side.inputs, lines: side.lines, priced: side.priced, held: list, currentSeason: league.season, prospectFloor: true, optionScale: await factorFor(side.chart), qbShare: await qbShareOf(side.chart) })
      })()
      return priceDevyPicks({ ...players, inputs: side.inputs }, hasDevyPick ? await factorFor(side.chart) : 1, hasDevyPick ? await qbShareOf(side.chart) : 1)
    },
  }
}
