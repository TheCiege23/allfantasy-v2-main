/**
 * What a league charges for holding a player, put onto the grade's own scale. PURE, and shared by every sport:
 * `withLineValues` moves a finished grade by the league's costs (keeper rounds, auction dollars, salaries), and
 * `gradeWithContracts` is the salary-cap half of it.
 *
 * SALARY CAP. A contract is good or bad next to what the league pays for that much player. Value and salary are both
 * read over the years left on the deal, each later season at 85% of the one before, the same five seasons a dynasty
 * price covers:
 *
 *   fair salary = the league's going rate (the middle of salary / value over its own contracts) x his value
 *   his value   = value + (value - salary / going rate) x the share of those five seasons the contract covers
 *
 * So a $5 star on a three-year deal is worth more than the same star at $50, and an overpaid veteran is worth less, down
 * to nothing. Never below: every total in the app reads an asset as worth zero or more.
 *
 * 🛑 NO SALARY ON FILE USED TO MEAN NO GRADE (trade engine audit, 2026-12-21): all 12 salary-cap leagues in production
 * are imports with no contracts, so every deal in them was refused. It is now graded on player value and says so. One
 * missing contract leaves salaries out for BOTH teams, because counting them for one side only would tilt the grade.
 */
import { nameList } from '@/lib/trade-value/baseChartPrice'
import { withBasisNote } from './basisText'
import { DYNASTY_SEASONS, FUTURE_DISCOUNT } from './sportDynastyValue'
import { gradeTrade, signedGapPct, withYourTeamLetter, type TradeGradeLine, type TradeGradeView, type TradeRosterFit } from './tradeGrade'

export type GradedTrade = Extract<TradeGradeView, { graded: true }>

export type Contract = { playerId: string; salary: number; yearSigned: number; yearsTotal: number; source: string }

const MIN_AUCTION_ANCHORS = 5
/** Contracts of any age needed to read a league's going rate when it held no auction this season. */
const MIN_CONTRACT_ANCHORS = 10

export const NO_SALARIES_NOTE = 'This league’s player salaries are not on file, so this grade is on player value only.'

/** What a year of salary costs here, per point of player value: the middle of the league's own contracts. */
export function goingRate(rows: readonly Contract[], valueOf: (playerId: string) => number | null | undefined, season: number): number | null {
  const rates = (list: readonly Contract[]) => list.flatMap((r) => {
    const value = valueOf(r.playerId) ?? 0
    return r.salary > 0 && value > 0 ? [r.salary / value] : []
  }).sort((a, b) => a - b)
  const auction = rates(rows.filter((r) => r.source === 'startup_auction' && r.yearSigned === season))
  const fromAuction = auction.length >= MIN_AUCTION_ANCHORS
  // No auction this season: the contracts already on the books, rookie deals left out (their pay is set by the slot).
  const all = fromAuction ? auction : rates(rows.filter((r) => !/rookie/i.test(r.source)))
  if (all.length < (fromAuction ? MIN_AUCTION_ANCHORS : MIN_CONTRACT_ANCHORS)) return null
  return (all[Math.floor(all.length / 2)]! + all[Math.floor((all.length - 1) / 2)]!) / 2
}

/** One contract against what this league pays for that much player: the two numbers behind its share of the letter. */
export function contractFact(name: string, contract: Pick<Contract, 'salary' | 'yearSigned' | 'yearsTotal'>, fair: number): string {
  const usual = fair >= 0.5 ? `about $${Math.round(fair).toLocaleString('en-US')}` : 'under $1'
  return `${name} costs $${contract.salary.toLocaleString('en-US')} through ${contract.yearSigned + Math.max(1, contract.yearsTotal) - 1}; his value usually costs ${usual} here.`
}

/** The share of a dynasty price's five seasons a contract covers. */
export function contractShare(contract: Pick<Contract, 'yearSigned' | 'yearsTotal'>, season: number): number {
  const seasons = (n: number) => (1 - FUTURE_DISCOUNT ** n) / (1 - FUTURE_DISCOUNT)
  const years = Math.min(DYNASTY_SEASONS, contract.yearSigned + contract.yearsTotal - season)
  return seasons(Math.max(0, years)) / seasons(DYNASTY_SEASONS)
}

/**
 * The same grade with each line at its value under the league's own costs. The roster-spot credit and both teams' own
 * letters stay: a cost moves an asset by the same amount for whoever holds him, so it moves their totals by it too.
 */
export function withLineValues(view: GradedTrade, lines: TradeGradeLine[], note: string): TradeGradeView {
  const moved = (side: TradeGradeLine['side']) => lines.reduce((sum, line, i) =>
    sum + (line.side === side ? (line.leagueValue ?? 0) - (view.lines[i]!.leagueValue ?? 0) : 0), 0)
  const give = moved('give')
  const get = moved('get')
  const basis = withBasisNote(view.basis, note)
  if (view.giveValue + give <= 0 && view.getValue + get <= 0) {
    return { graded: false, reason: 'Neither side has positive value after the league’s costs.', basis }
  }
  const graded = gradeTrade({
    giveValue: Math.max(0.01, view.giveValue + give), getValue: Math.max(0.01, view.getValue + get),
    giveMarket: view.giveMarket, getMarket: view.getMarket, unpriced: 0,
    giveCount: lines.filter((line) => line.side === 'give').length,
    getCount: lines.filter((line) => line.side === 'get').length,
    basis, scoringApplied: view.scoringApplied, needApplied: view.needApplied, needGap: view.needGap, lines, moves: view.moves,
    rosterSpot: view.rosterSpot ?? null,
  })
  if (!graded.graded) return graded
  const fit = (own: TradeRosterFit | null | undefined, sends: number, receives: number): TradeRosterFit | null => {
    if (!own) return null
    const giveValue = Math.max(0.01, own.giveValue + sends)
    const getValue = Math.max(0.01, own.getValue + receives)
    return { ...own, giveValue, getValue, percentDiff: signedGapPct(giveValue, getValue) }
  }
  const rosterFit = fit(view.rosterFit, give, get)
  const partnerFit = fit(view.partnerFit, get, give)
  const next: TradeGradeView = { ...graded, ...(rosterFit ? { rosterFit } : {}), ...(partnerFit ? { partnerFit } : {}) }
  return view.letterBasis === 'your_team' ? withYourTeamLetter(next) : next
}

/** A salary-cap deal: every contract in it against the league's going rate, or the plain grade and why not. */
export function gradeWithContracts(view: GradedTrade, args: {
  contracts: ReadonlyMap<string, Contract>
  /** One entry per line, in the grade's own order: his contract, null when none is on file, undefined for a pick or FAAB. */
  deals: ReadonlyArray<Contract | null | undefined>
  /** The league value of any player under contract, on the grade's own scale. */
  valueOf: (playerId: string) => number | null | undefined
  season: number
}): TradeGradeView {
  const plain = (note: string): TradeGradeView => ({ ...view, basis: withBasisNote(view.basis, note) })
  if (args.contracts.size === 0) return plain(NO_SALARIES_NOTE)
  const missing = view.lines.filter((_, i) => args.deals[i] === null).map((line) => line.name)
  if (missing.length > 0) return plain(`No contract is on file for ${nameList(missing)}, so salaries are left out for both teams.`)
  if (!args.deals.some(Boolean)) return view
  const rate = goingRate([...args.contracts.values()], args.valueOf, args.season)
  if (rate == null) return plain('Too few contracts are on file to read this league’s going rate, so this grade is on player value only.')
  const facts = view.lines.flatMap((line, i) => {
    const contract = args.deals[i]
    return contract ? [contractFact(line.name, contract, (line.leagueValue ?? 0) * rate)] : []
  })
  const lines = view.lines.map((line, i) => {
    const contract = args.deals[i]
    const value = line.leagueValue ?? 0
    return contract ? { ...line, leagueValue: Math.max(0, value + (value - contract.salary / rate) * contractShare(contract, args.season)) } : line
  })
  return withLineValues(view, lines, `Each contract is counted against this league’s going rate, over the years left on it. ${facts.join(' ')}`)
}
