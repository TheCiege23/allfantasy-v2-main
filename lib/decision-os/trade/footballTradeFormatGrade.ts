import 'server-only'

import { prisma } from '@/lib/prisma'
import { keeperCostsFromDrafts, keeperPickFromFact, type KeeperDraftPick } from '@/lib/keeper/importedKeeperCost'
import { roundCostOnChart } from '@/lib/keeper/roundCostOnChart'
import { playerNamesAgree } from '@/lib/player-identity/externalIdNamespace'
import type { LeagueTradeChart } from '@/lib/trade-value-console/leagueTradePricing'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import { withBasisNote } from './basisText'
import { keeperCostsNote, keeperCostText, keeperGapNote, settleKeeperDeal, type KeeperDealItem } from './keeperDeal'
import { gradeWithContracts, NO_SALARIES_NOTE, withLineValues, type Contract, type GradedTrade } from './leagueCosts'
import { loadContracts } from './loadContracts'
import { nflNowShares } from './nflNowShare'
import { FUTURE_DISCOUNT } from './sportDynastyValue'
import { gradeTrade, separateStandingsTradeGrade, type TradeGradeLine, type TradeGradeView } from './tradeGrade'
import { loadFootballCampusTradeEvidence } from './footballCampusTradeValue'
import { getC2CConfig } from '@/lib/merged-devy-c2c/C2CLeagueConfig'
import { isNativePlatform } from '@/lib/league/isNativeLeague'

type Asset = Extract<TradeAssetInput, { kind: 'player' }>
/** What keeping one player costs. `round` and `price` are the league's own terms; null when neither is on file. */
type Cost = { eligible: boolean; free: boolean; round: number | null; price: number | null }
type KeeperTerms = {
  byId: ReadonlyMap<string, Cost>
  /** The draft the costs come from. Null when nothing is on file. */
  season: number | null
  /** An auction league: what a kept player's price goes up by, and what everyone else was bought for. */
  auction: { raise: number; openBuys: ReadonlyArray<{ playerId: string; price: number }> } | null
  /** Between seasons, before the next draft: the coming season has to be paid for too. */
  beforeDraft: boolean
}
type ChartPlayer = { id: string; name: string; value: number }
type League = { id: string; platform?: string | null; season?: number | null; type: string }

/** The weeks a fantasy season plays, for splitting a dynasty price between this season and later ones. */
const NFL_SEASON_WEEKS = 17

const withheld = (reason: string, basis: string | null): TradeGradeView => ({ graded: false, reason, basis })

function chartPlayers(chart: LeagueTradeChart): ChartPlayer[] {
  return chart.fcPlayers.flatMap(({ player, value }) =>
    player.sleeperId && player.position !== 'PICK' && Number.isFinite(value) && value >= 0
      ? [{ id: player.sleeperId, name: player.name, value }]
      : [])
}

function sleeperId(asset: Asset, line: TradeGradeLine, chart: readonly ChartPlayer[], platform: string | null | undefined): string | null {
  const explicit = asset.providerIdentity?.provider === 'sleeper' ? asset.providerIdentity.id
    : platform === 'sleeper' || !platform || platform === 'native' || platform === 'allfantasy'
      ? asset.rosterPlayerId?.replace(/^sleeper:/, '') : null
  if (explicit) return explicit
  const matches = chart.filter((p) => playerNamesAgree(p.name, line.name))
  const ids = new Set(matches.map((p) => p.id))
  return ids.size === 1 ? matches[0]!.id : null
}

const seasonStart = (season: number) => Date.UTC(season, 8, 1)

/** Where a day falls: the season last drafted for, and whether the next draft is still ahead. */
function nflCalendar(day: Date): { season: number; beforeDraft: boolean; seasonLeft: number } {
  const year = day.getUTCFullYear()
  const month = day.getUTCMonth()
  const season = month >= 8 ? year : year - 1
  const weeksIn = (day.getTime() - seasonStart(season)) / (7 * 24 * 60 * 60 * 1000)
  return { season, beforeDraft: month >= 2 && month <= 7, seasonLeft: Math.min(1, Math.max(0, 1 - weeksIn / NFL_SEASON_WEEKS)) }
}

const noTerms = (beforeDraft = false): KeeperTerms => ({ byId: new Map(), season: null, auction: null, beforeDraft })

async function loadDraftPicks(league: League): Promise<KeeperDraftPick[]> {
  const rows = await prisma.draftFact.findMany({
    where: { leagueId: league.id, season: { lte: league.season ?? undefined, not: null } },
    select: { playerId: true, season: true, round: true, metadata: true },
  })
  return rows.flatMap((r) => keeperPickFromFact(r) ?? [])
}

/** The costs this league's own drafts prove, on a given day. A trade in August is not priced on September's draft. */
function draftTerms(picks: readonly KeeperDraftPick[], leagueSeason: number, day: Date, dated: boolean): KeeperTerms {
  const calendar = nflCalendar(day)
  const drafted = !dated && picks.some((p) => p.season === leagueSeason)
  const season = drafted ? leagueSeason : Math.min(leagueSeason, calendar.season)
  const beforeDraft = calendar.beforeDraft && !(drafted && leagueSeason > calendar.season)
  const costs = keeperCostsFromDrafts(picks, season)
  if (!costs.ok) return noTerms(beforeDraft)
  return costs.by === 'round'
    ? { season, beforeDraft, auction: null, byId: new Map([...costs.byId].map(([id, c]) => [id, { eligible: true, free: false, round: c.round, price: null }])) }
    : { season, beforeDraft, auction: { raise: costs.raise, openBuys: costs.openBuys },
        byId: new Map([...costs.byId].map(([id, c]) => [id, { eligible: true, free: false, round: null, price: c.price }])) }
}

async function loadNativeKeeperTerms(league: League): Promise<KeeperTerms> {
  if (!league.season) return noTerms()
  const rows = await prisma.keeperEligibility.findMany({
    where: { leagueId: league.id, season: { season: league.season } },
    select: { playerId: true, isEligible: true, projectedCostRound: true, projectedCost: true },
  })
  const out = new Map<string, Cost>()
  const duplicates = new Set<string>()
  for (const row of rows) {
    const id = row.playerId.replace(/^sleeper:/, '')
    if (out.has(id)) duplicates.add(id)
    out.set(id, { eligible: row.isEligible, round: row.projectedCostRound, price: null, free: row.projectedCost === 'Free' })
  }
  for (const id of duplicates) out.delete(id)
  return { byId: out, season: league.season, auction: null, beforeDraft: false }
}

/** What each player costs to keep, in the chart's own units. Null: not on file. */
function costOnChart(terms: KeeperTerms, players: readonly ChartPlayer[], teams: number) {
  const ranked = players.map((p) => p.value).sort((a, b) => b - a)
  const valueOf = new Map(players.map((p) => [p.id, p.value]))
  const spent = terms.auction?.openBuys.reduce((sum, b) => sum + b.price, 0) ?? 0
  // A dollar is worth what the league's dollars bought: everyone who was not kept, at today's values.
  const perDollar = spent > 0 ? terms.auction!.openBuys.reduce((sum, b) => sum + (valueOf.get(b.playerId) ?? 0), 0) / spent : 0
  return (cost: Cost): number | null => {
    if (cost.price != null) return perDollar > 0 ? cost.price * perDollar : null
    if (cost.round == null || !(cost.round >= 1) || !(teams >= 2) || ranked.length === 0) return null
    // A round past the last player on the chart buys nobody the chart values: it costs nothing to give up.
    return roundCostOnChart(cost.round, teams, ranked) ?? 0
  }
}

/**
 * Every asset's value in a league where keeping a player costs something.
 *
 *   s = the share of him left after paying to keep him: 1 - cost / value, never below 0
 *
 *   one-season chart    his value now, plus 85% of s of it for next season
 *   dynasty chart       this season's part of his price whole, and s of the part that is later seasons. That price
 *                       already holds every later season, so adding a keeper season on top counted it twice.
 *   before the draft    s of his value: the coming season has to be paid for as well
 */
function keeperItems(args: {
  view: GradedTrade
  assets: readonly TradeAssetInput[]
  terms: KeeperTerms
  chart: LeagueTradeChart
  players: readonly ChartPlayer[]
  platform: string | null | undefined
  day: Date
}): KeeperDealItem[] | null {
  const { view, assets, terms, chart, players } = args
  const costOf = costOnChart(terms, players, chart.leagueSize)
  const ids = assets.map((a, i) => (a.kind === 'player' ? sleeperId(a, view.lines[i]!, players, args.platform) : null))
  const nowShares = chart.chartIsDynasty
    ? nflNowShares({ chart: chart.fcPlayers, seasonLeft: nflCalendar(args.day).seasonLeft, lines: ids.map((id) => ({ kind: 'player' as const, sleeperId: id })) })
    : null
  const items: KeeperDealItem[] = []
  for (const [i, asset] of assets.entries()) {
    const line = view.lines[i]!
    const plain = line.leagueValue
    if (plain == null) return null
    const item = { side: line.side, name: line.name, plain }
    // A pick or FAAB has nothing to keep: it holds the value the chart gave it.
    if (asset.kind !== 'player') { items.push({ ...item, base: plain, option: 0, most: 0 }); continue }
    const id = ids[i]
    const cost = id ? terms.byId.get(id) : undefined
    const costValue = !cost ? null : cost.free || !cost.eligible ? 0 : costOf(cost)
    const left = costValue == null ? null : !cost!.eligible ? 0
      : line.marketValue != null && line.marketValue > 0 ? Math.min(1, Math.max(0, 1 - costValue / line.marketValue)) : 0
    const now = nowShares ? nowShares[i] : null
    // The chart cannot split a player it does not list, so his price stays whole.
    if (nowShares && now == null && !terms.beforeDraft) { items.push({ ...item, base: plain, option: 0, most: 0 }); continue }
    const [base, most] = terms.beforeDraft ? [0, plain] : now == null ? [plain, plain * FUTURE_DISCOUNT] : [plain * now, plain * (1 - now)]
    items.push({ ...item, base, most, option: left == null ? null : most * left, cost: costValue == null ? null : keeperCostText(cost) })
  }
  return items
}

function keeperNote(terms: KeeperTerms, dynastyChart: boolean): string {
  const cost = terms.auction
    ? `This league keeps players at last season’s price plus $${terms.auction.raise} (from its own ${terms.season} auction).`
    : `Keeping a player costs the round he holds${terms.season ? ` in the ${terms.season} draft` : ''}, priced as the middle pick of that round.`
  const counts = terms.beforeDraft ? 'Each player counts for what he is worth above that cost.'
    : dynastyChart ? 'Later seasons count only for what he is worth above that cost.'
      : 'Next season counts at 85% of what he is worth above that cost.'
  return `${cost} ${counts}`
}

/** A deal wholly inside the Campus standings: college points, with nothing carried over from the pro chart's scale. */
function campusOnlyGrade(view: GradedTrade, lines: TradeGradeLine[], note: string): TradeGradeView {
  const sum = (side: TradeGradeLine['side']) => lines.reduce((total, line) => total + (line.side === side ? line.leagueValue ?? 0 : 0), 0)
  if (sum('give') === 0 && sum('get') === 0) return withheld('Neither side has positive value after the league’s costs.', note)
  return gradeTrade({
    giveValue: Math.max(0.01, sum('give')), getValue: Math.max(0.01, sum('get')),
    giveMarket: view.giveMarket, getMarket: view.getMarket, unpriced: 0,
    giveCount: lines.filter((line) => line.side === 'give').length,
    getCount: lines.filter((line) => line.side === 'get').length,
    basis: note, scoringApplied: view.scoringApplied, needApplied: false, needGap: null, lines, moves: [],
  })
}

/** Same league economics for the shared grader and the console. Memoized for a batch of proposals. */
export function createFootballTradeFormatGrader(league: League, loadCampus = loadFootballCampusTradeEvidence, loadConfig = getC2CConfig, now: () => Date = () => new Date()) {
  if (league.type !== 'keeper' && league.type !== 'salary_cap' && league.type !== 'c2c') return null
  let nativeTerms: ReturnType<typeof loadNativeKeeperTerms> | undefined
  let draftPicks: ReturnType<typeof loadDraftPicks> | undefined
  let contracts: ReturnType<typeof loadContracts> | undefined
  let campus: ReturnType<typeof loadCampus> | undefined
  let config: ReturnType<typeof loadConfig> | undefined

  const termsOn = async (day: Date, dated: boolean): Promise<KeeperTerms> => {
    if (!league.season) return noTerms()
    if (league.platform === 'sleeper') return draftTerms(await (draftPicks ??= loadDraftPicks(league)), league.season, day, dated)
    // Native keeper costs are kept for today only, so a finished trade's are not known.
    return dated ? noTerms() : (nativeTerms ??= loadNativeKeeperTerms(league))
  }

  /** `asOf`: the day a completed trade is priced on. Null: today. */
  return async (view: TradeGradeView, chart: LeagueTradeChart, assets: readonly TradeAssetInput[], asOf: string | null = null): Promise<TradeGradeView> => {
    if (!view.graded) return view
    const dated = asOf != null
    if (league.type === 'c2c') {
      const picks = assets.filter((asset) => asset.kind === 'pick')
      if (picks.length) {
        const native = isNativePlatform(league.platform)
        const settings = native ? await (config ??= loadConfig(league.id).catch(() => null)) : null
        /*
         * An imported league's NFL half drafts NFL rookies and nobody else: its picks are the chart's rookie picks.
         * Only a league hosted here has a saved college, rookie or joint draft for the pick to name.
         */
        const importedRookiePicks = !native && picks.every((pick) => pick.draftSide == null || pick.draftSide === 'canton')
        if (!importedRookiePicks && (dated || !settings || picks.some((pick) => settings.mergedRookieCollegeDraft
          ? pick.draftSide !== 'combined'
          : pick.draftSide !== 'canton' || pick.round > settings.rookieDraftRounds))) {
          return withheld('Use the pick designation for the saved draft format: Combined for a joint draft, or Canton for the separate rookie draft.', view.basis)
        }
      }
      const combinedBasis = picks.some((pick) => pick.draftSide === 'combined')
        ? ' Combined picks rank available college freshmen and stored Canton rookie slots on the shared league scale. Later drafts are discounted.' : ''
      if (!view.lines.some((line) => line.valueSource === 'devy_option')) return combinedBasis ? { ...view, basis: withBasisNote(view.basis, combinedBasis) } : view
      if (dated || assets.length !== view.lines.length) return withheld('The trade-date Campus-to-Canton values could not be verified.', view.basis)
      const evidence = await (campus ??= loadCampus(league, chart).catch(() => null))
      if (!evidence) return withheld('College production and pro upside do not have enough measured inputs for a common value scale in this Campus-to-Canton league.', view.basis)
      const lines: TradeGradeLine[] = []
      for (const [i, line] of view.lines.entries()) {
        if (line.valueSource !== 'devy_option') { lines.push(line); continue }
        const asset = assets[i]
        const value = asset?.kind === 'player' ? evidence.price(asset, line) : null
        if (value == null) return withheld('A verified campus projection or replacement level is missing for ' + line.name + '.', view.basis)
        lines.push({ ...line, leagueValue: value, source: evidence.separate ? 'c2c-campus' : 'c2c-campus-and-pro' })
      }
      if (evidence.separate) {
        const campus = lines.filter((line) => line.valueSource === 'devy_option')
        const canton = lines.filter((line) => line.valueSource !== 'devy_option')
        if (canton.length) {
          const sum = (rows: TradeGradeLine[], side: TradeGradeLine['side']) => rows.reduce((value, line) => value + (line.side === side ? line.leagueValue ?? 0 : 0), 0)
          const impacts = [
            { division: 'Campus' as const, giveValue: sum(campus, 'give'), getValue: sum(campus, 'get') },
            { division: 'Canton' as const, giveValue: sum(canton, 'give'), getValue: sum(canton, 'get') },
          ]
          /*
           * Two standings, one deal (owner, 2026-12-21: "how do they each get graded separately but the grade combines").
           * Each division's totals stay on their own; the letter is taken on one scale, with college points turned into
           * pro value by the same measured rate a league with shared standings uses. No rate, no letter.
           */
          const combined = view.lines.map((line, i) => {
            if (line.valueSource !== 'devy_option') return line
            const asset = assets[i]
            const value = asset?.kind === 'player' ? evidence.combinedPrice?.(asset, line) ?? null : null
            return value == null ? null : { ...line, leagueValue: value, source: 'c2c-campus-and-pro' }
          })
          const whole = combined.every((line) => line != null)
            ? withLineValues(view, combined as TradeGradeLine[], 'Campus and Canton have their own standings. The letter counts both: college points for the ' + evidence.weeks + ' weeks left this season and every later season until he can enter the NFL draft, turned into pro value at this league’s measured rate.')
            : null
          return whole?.graded ? { ...whole, divisionImpacts: impacts } : separateStandingsTradeGrade(impacts)
        }
        return campusOnlyGrade(view, lines, 'Campus division estimate from college points over replacement for the ' + evidence.weeks + ' weeks left this season and every later season until he can enter the NFL draft.')
      }
      return withLineValues(view, lines, 'Campus-to-Canton estimate. Adds projected college points above replacement for the ' + evidence.weeks + ' weeks left in ' + evidence.season + ' and every later season until he can enter the NFL draft, converted to one season of pro market value using the two observed boards and the league standings weights. Also includes the discounted pro option.' + combinedBasis)
    }
    if (assets.length !== view.lines.length) return withheld('The trade assets could not be matched to the league’s cost records.', view.basis)
    try {
      const day = asOf ? new Date(asOf) : now()
      const players = chartPlayers(chart)
      const priced = (values: readonly number[], note: string) =>
        withLineValues(view, view.lines.map((line, i) => ({ ...line, leagueValue: values[i]! })), note)
      const onCosts = (terms: KeeperTerms, none: string): TradeGradeView => {
        const items = terms.byId.size > 0 ? keeperItems({ view, assets, terms, chart, players, platform: league.platform, day }) : null
        if (!items) return { ...view, basis: withBasisNote(view.basis, none) }
        const settled = settleKeeperDeal(items)
        const gap = keeperGapNote(settled)
        return settled.mode === 'not_counted'
          ? { ...view, basis: withBasisNote(view.basis, gap) }
          : priced(settled.values, keeperNote(terms, chart.chartIsDynasty) + keeperCostsNote(items) + gap)
      }

      if (league.type === 'keeper') {
        return onCosts(await termsOn(day, dated), 'This league’s keeper costs are not on file, so this grade leaves out what each player costs to keep.')
      }

      const season = league.season
      const active = season && !dated ? await (contracts ??= loadContracts(league.id, season)) : new Map<string, Contract>()
      if (!season || active.size === 0) {
        // No contracts: a cap league that drafts by auction still has every player's price in the draft itself.
        const terms = season ? await termsOn(day, dated) : noTerms()
        return onCosts(terms.auction ? terms : noTerms(), NO_SALARIES_NOTE)
      }
      const values = new Map(players.map((p) => [p.id, p.value]))
      return gradeWithContracts(view, {
        contracts: active, season, valueOf: (id) => values.get(id),
        deals: assets.map((asset, i) => {
          if (asset.kind !== 'player') return undefined
          const id = sleeperId(asset, view.lines[i]!, players, league.platform)
          return (id ? active.get(id) : null) ?? null
        }),
      })
    } catch {
      return withheld('The league’s keeper or contract terms could not be read just now.', view.basis)
    }
  }
}
