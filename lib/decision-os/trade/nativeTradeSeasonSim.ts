import { accumulateTeamTotals, resolveCategoryMatchup, type CategoryDefinition, type TeamStatTotals } from '@/lib/category-scoring'
import { createRng, seedFromString } from '@/lib/core-app/outlookSim'
import {
  advanceNflRedraftPlayoffRound, currentNflRedraftPlayoffSeeds, generateNflRedraftPlayoffBracket, seedProjectedPlayoffField,
  type NflRedraftPlayoffRuntimeState, type NflRedraftRegularSeasonMatchupInput,
} from '@/lib/playoff-runtime/canonicalNflRedraftPlayoffRuntime'
import { byeWeekMedianCredits, computeWeeklyMedianResults } from '@/lib/redraft/medianGame'
import { detectPlayIn } from '@/lib/playoff-brackets/playIn'
import { playoffRoundWeeks } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { resolvePlayoffSeries } from '@/lib/playoff-runtime/playoffSeries'

export type SeasonSample = number | TeamStatTotals
export type PartialTitleScore = { completed: number; home: TeamStatTotals; away: TeamStatTotals }
export type TradeSeasonShift = { week: number; byRoster: ReadonlyMap<string, SeasonSample>; additional?: ReadonlyMap<number, ReadonlyMap<string, SeasonSample>> }
export type SeasonGame = { week: number; homeRosterId: string; awayRosterId: string | null }
export type SettledSeasonGame = SeasonGame & { home: SeasonSample; away: SeasonSample | null }
export type SeasonScoring = { categories: readonly CategoryDefinition[]; recordMode: 'each' | 'most'; imported?: boolean;
  minimum?: { stat: string; count: number; categories: readonly string[]; scope?: 'matchup' };
  regularTie?: { home: true } | { stat: string; lowerWins: boolean } | { categoryId: string };
  regularCategoryTies?: readonly CategoryDefinition[] } | null

export function tradeSeasonMatchup(home: SeasonSample[], away: SeasonSample[], scoring: SeasonScoring, regular = false) {
  if (scoring) {
    const a = accumulateTeamTotals(home as TeamStatTotals[])
    const b = accumulateTeamTotals(away as TeamStatTotals[])
    const result = resolveCategoryMatchup(a, b, scoring.categories)
    const minimum = scoring.minimum
    const failsA = Boolean(minimum && (a[minimum.stat] ?? 0) < minimum.count * (minimum.scope === 'matchup' ? 1 : home.length))
    const failsB = Boolean(minimum && (b[minimum.stat] ?? 0) < minimum.count * (minimum.scope === 'matchup' ? 1 : away.length))
    const tie = regular ? scoring.regularTie : null
    const totals = { home: 0, away: 0, ties: 0 }
    let categoryTiebreak = 0
    for (const category of result.categories) {
      const limited = minimum?.categories.includes(category.categoryId)
      const useStored = minimum?.scope !== 'matchup' || !limited
      const canA = !((useStored && a['ineligible_' + category.categoryId]) || (limited && failsA))
      const canB = !((useStored && b['ineligible_' + category.categoryId]) || (limited && failsB))
      let winner = canA && canB ? category.winner : canA ? 'a' : canB ? 'b' : 'tie'
      if (winner === 'tie' && canA && canB && scoring.recordMode === 'each' && tie && 'home' in tie) winner = 'a'
      if (tie && 'categoryId' in tie && category.categoryId === tie.categoryId) {
        categoryTiebreak = Number(winner === 'a') - Number(winner === 'b')
      }
      totals.home += Number(winner === 'a')
      totals.away += Number(winner === 'b')
      totals.ties += Number(winner === 'tie')
    }
    if (regular && scoring.recordMode === 'most' && totals.home === totals.away && scoring.regularCategoryTies?.length) {
      for (const rule of scoring.regularCategoryTies) {
        const winner = result.categories.find(({ categoryId }) => categoryId === rule.id)?.winner
        if (winner === 'a' || winner === 'b') {
          totals.home += Number(winner === 'a')
          totals.away += Number(winner === 'b')
          break
        }
      }
    }
    if (scoring.recordMode === 'most' && tie && totals.home === totals.away) {
      const difference = 'home' in tie ? 1 : 'categoryId' in tie ? categoryTiebreak :
        ((a[tie.stat] ?? 0) - (b[tie.stat] ?? 0)) * (tie.lowerWins ? -1 : 1)
      totals.home += Number(difference > 0)
      totals.away += Number(difference < 0)
    }
    return totals
  }
  const sum = (values: SeasonSample[]) => Math.round((values as number[]).reduce((total, score) => total + score, 0) * 100) / 100
  return { home: sum(home), away: sum(away), ties: 0 }
}

function addShift(sample: SeasonSample, shift?: SeasonSample): SeasonSample {
  if (typeof sample === 'number') return sample + (typeof shift === 'number' ? shift : 0)
  if (!shift || typeof shift === 'number') return sample
  const result = { ...sample }
  for (const [key, delta] of Object.entries(shift)) {
    const value = (result[key] ?? 0) + delta
    result[key] = /^(plus_minus|plusminus|plusMinus|pm)$/.test(key) ? value : Math.max(0, value)
  }
  return result
}

function seedRound(data: {
  state: NflRedraftPlayoffRuntimeState
  history: SettledSeasonGame[]
  schedule: SeasonGame[]
  read: (rosterId: string, week: number) => SeasonSample
  scoring: SeasonScoring
  medianGame?: boolean
}) {
  const { state, history, schedule, read, scoring, medianGame } = data
  if (state.bracket.generated) return state
  const standings = new Map(state.teams.map((team) => [team.rosterId, { ...team, wins: 0, losses: 0, ties: 0,
    pointsFor: 0, pointsAgainst: 0, divisionWins: 0, divisionLosses: 0, divisionTies: 0, playoffSeed: null, isEliminated: false }]))
  const results: NflRedraftRegularSeasonMatchupInput[] = []
  const add = (game: SettledSeasonGame) => {
    if (!game.awayRosterId || game.away == null) {
      results.push({ week: game.week, type: 'regular', homeRosterId: game.homeRosterId, awayRosterId: null,
        status: typeof game.home === 'number' ? 'final' : 'scheduled', homeScore: typeof game.home === 'number' ? game.home : null })
      return
    }
    const home = standings.get(game.homeRosterId)!
    const away = standings.get(game.awayRosterId)!
    const result = tradeSeasonMatchup([game.home], [game.away], scoring, true)
    const each = scoring?.recordMode === 'each'
    home.wins += each ? result.home : Number(result.home > result.away)
    home.losses += each ? result.away : Number(result.home < result.away)
    away.wins += each ? result.away : Number(result.away > result.home)
    away.losses += each ? result.home : Number(result.away < result.home)
    const ties = each ? result.ties : Number(result.home === result.away)
    home.ties += ties
    away.ties += ties
    home.pointsFor += result.home
    home.pointsAgainst += result.away
    away.pointsFor += result.away
    away.pointsAgainst += result.home
    if (home.divisionId && home.divisionId === away.divisionId) {
      const useCategories = each && scoring?.imported === true
      home.divisionWins += useCategories ? result.home : Number(result.home > result.away)
      home.divisionLosses += useCategories ? result.away : Number(result.home < result.away)
      away.divisionWins += useCategories ? result.away : Number(result.away > result.home)
      away.divisionLosses += useCategories ? result.home : Number(result.away < result.home)
      home.divisionTies += useCategories ? result.ties : Number(result.home === result.away)
      away.divisionTies += useCategories ? result.ties : Number(result.home === result.away)
    }
    results.push({ week: game.week, type: 'regular', homeRosterId: game.homeRosterId, awayRosterId: game.awayRosterId,
      status: 'final', homeScore: result.home, awayScore: result.away,
      ...(each && scoring?.imported ? { categoryRecord: result } : {}) })
  }
  history.forEach(add)
  for (const game of schedule) add({ ...game, home: read(game.homeRosterId, game.week),
    away: game.awayRosterId ? read(game.awayRosterId, game.week) : null })
  const medianRows = results.map((game) => ({ ...game, week: game.week!, status: game.status!,
    homeRosterId: game.homeRosterId!, homeScore: game.homeScore ?? null, awayScore: game.awayScore ?? null, lineupSnapshots: null }))
  for (const { rosterId, median } of byeWeekMedianCredits(medianRows, { playoffStartWeek: state.settings.playoffStartWeek })) {
    standings.get(rosterId)!.pointsFor += median
  }
  if (medianGame) for (const { outcomes } of computeWeeklyMedianResults(medianRows)) {
    for (const [rosterId, result] of outcomes) {
      const row = standings.get(rosterId)!
      row.wins += Number(result === 'W')
      row.losses += Number(result === 'L')
      row.ties += Number(result === 'T')
    }
  }
  const teams = [...standings.values()].map((team) => ({ ...team,
    pointsFor: Math.round(team.pointsFor * 100) / 100, pointsAgainst: Math.round(team.pointsAgainst * 100) / 100 }))
  return seedProjectedPlayoffField(state, teams, results)
}

function simulateTitle(seedState: NflRedraftPlayoffRuntimeState, rounds: number[][],
  read: (rosterId: string, week: number) => SeasonSample, scoring: SeasonScoring,
  regularSeasonMargin?: (home: string, away: string) => number, partialTitle?: ReadonlyMap<string, PartialTitleScore>) {
  const bracket = seedState.bracket.generated ? seedState.bracket : generateNflRedraftPlayoffBracket({ state: seedState }).bracket
  let state: NflRedraftPlayoffRuntimeState = { ...seedState, bracket: { ...bracket, consolationRounds: [], thirdPlaceMatchup: null } }
  for (const planned of state.bracket.rounds) {
    const round = state.bracket.rounds.find((row) => row.roundNumber === planned.roundNumber)!
    if (round.status === 'completed') continue
    const weeks = rounds[round.roundNumber - 1]
    if (!weeks?.length) return null
    const filled = round.matchups.map((matchup) => {
      const { homeRosterId: home, awayRosterId: away } = matchup
      if (matchup.complete || matchup.winnerRosterId || matchup.bye || !home || !away) return matchup
      if (state.settings.seriesLengths) {
        const series = resolvePlayoffSeries({ bestOf: weeks.length, homeRosterId: home, awayRosterId: away,
          homeSeed: matchup.homeSeed, awaySeed: matchup.awaySeed, games: weeks.map((week) => {
            const score = tradeSeasonMatchup([read(home, week)], [read(away, week)], scoring)
            return { week, homePoints: score.home, awayPoints: score.away }
          }) })
        return { ...matchup, winnerRosterId: series.winnerRosterId }
      }
      const partial = partialTitle?.get(matchup.matchupId)
      const remaining = partial ? weeks.slice(partial.completed) : weeks
      const padding = partial ? Array.from({ length: partial.completed - 1 }, () => ({})) : []
      const left = remaining.map((week) => read(home, week))
      const right = remaining.map((week) => read(away, week))
      const score = tradeSeasonMatchup(partial ? [partial.home, ...padding, ...left] : left,
        partial ? [partial.away, ...padding, ...right] : right, scoring)
      if (score.home === score.away && regularSeasonMargin) {
        const margin = regularSeasonMargin(home, away)
        if (margin) return { ...matchup, winnerRosterId: margin > 0 ? home : away }
      }
      return { ...matchup, homeScore: score.home, awayScore: score.away }
    })
    state = { ...state, bracket: { ...state.bracket,
      rounds: state.bracket.rounds.map((row) => row.roundNumber === round.roundNumber ? { ...row, matchups: filled } : row) } }
    const result = advanceNflRedraftPlayoffRound({ state })
    if (!result.ok) return null
    state = result.state
  }
  return { champion: state.bracket.rounds.at(-1)?.matchups.find((game) => !game.bye)?.winnerRosterId ?? null,
    roundOneLosers: new Set(state.bracket.rounds[0]?.matchups.flatMap((game) => game.bye || !game.loserRosterId ? [] : [game.loserRosterId])) }
}

export function nativeForecastRounds(state: NflRedraftPlayoffRuntimeState, weeksPerRound: number | null, championshipLength: number | null) {
  const count = state.bracket.generated ? state.bracket.rounds.length : state.settings.roundCount
  if (!Number.isInteger(count) || count < 1 || count > 8 || (weeksPerRound ?? 1) > 12 || (championshipLength ?? 1) > 12) return []
  return Array.from({ length: count }, (_, index) => playoffRoundWeeks({
    playoffStartWeek: state.settings.playoffStartWeek, roundNumber: index + 1, finalRoundNumber: count,
    weeksPerRound, championshipLength, seriesLengths: state.settings.seriesLengths,
  }))
}

export function simulateNativeTradeSeason(args: {
  state: NflRedraftPlayoffRuntimeState
  history: SettledSeasonGame[]
  schedule: SeasonGame[]
  samples: ReadonlyMap<string, readonly SeasonSample[]>
  scoring: SeasonScoring
  rounds: number[][]
  medianGame?: boolean
  titleHeadToHead?: boolean
  partialTitle?: ReadonlyMap<string, PartialTitleScore>
  shift: TradeSeasonShift | null
  iterations?: number
}) {
  const { state, samples, shift, rounds } = args
  const ids = state.teams.map((team) => team.rosterId).sort()
  if (!ids.length || ids.some((id) => (samples.get(id)?.length ?? 0) < 3)) return null
  const iterations = args.iterations ?? 1200
  const weeks = [...new Set([...args.schedule.map((game) => game.week), ...rounds.flat()])].sort((a, b) => a - b)
  const rng = createRng(seedFromString(state.leagueId + ':' + state.season))
  const totals = new Map(ids.map((id) => [id, { currentPlayoffPct: 0, offerPlayoffPct: 0, currentTitlePct: 0, offerTitlePct: 0 }]))
  const playIn = detectPlayIn(state.settings.playoffTeamCount, state.settings.byePlan)
  let completeTitles = rounds.length > 0
  for (let run = 0; run < iterations; run++) {
    const draw = new Map(weeks.map((week) => [week, new Map(ids.map((id) => {
      const pool = samples.get(id)!
      return [id, pool[Math.floor(rng() * pool.length)]!]
    }))]))
    const read = (rosterId: string, week: number) => draw.get(week)!.get(rosterId)!
    for (const after of shift ? [false, true] : [false]) {
      const sample = (id: string, week: number) => addShift(read(id, week), after && shift
        ? (shift.week === week ? shift.byRoster : shift.additional?.get(week))?.get(id) : undefined)
      const seeded = seedRound({ ...args, read: sample })
      const margin = args.titleHeadToHead ? (home: string, away: string) => {
        let difference = 0
        const add = (game: SettledSeasonGame) => {
          if (game.away == null) return
          const orientation = game.homeRosterId === home && game.awayRosterId === away ? 1
            : game.homeRosterId === away && game.awayRosterId === home ? -1 : 0
          if (!orientation) return
          const result = tradeSeasonMatchup([game.home], [game.away], args.scoring, true)
          const delta = result.home - result.away
          difference += orientation * (args.scoring?.recordMode === 'each' ? delta : Math.sign(delta))
        }
        args.history.forEach(add)
        for (const game of args.schedule) {
          if (game.awayRosterId) add({ ...game, home: sample(game.homeRosterId, game.week), away: sample(game.awayRosterId, game.week) })
        }
        return difference
      } : undefined
      const result = rounds.length ? simulateTitle(seeded, rounds, sample, args.scoring, margin, args.partialTitle) : null
      if (playIn && !result) return null
      for (const { rosterId } of currentNflRedraftPlayoffSeeds(seeded).seeds) {
        if (!playIn || !result?.roundOneLosers.has(rosterId)) totals.get(rosterId)![after ? 'offerPlayoffPct' : 'currentPlayoffPct']++
      }
      if (result?.champion) totals.get(result.champion)![after ? 'offerTitlePct' : 'currentTitlePct']++
      else completeTitles = false
    }
  }
  const pct = (count: number) => Math.round(count * 100 / iterations)
  return new Map([...totals].map(([id, tally]) => [id, {
    currentPlayoffPct: pct(tally.currentPlayoffPct),
    offerPlayoffPct: shift ? pct(tally.offerPlayoffPct) : null,
    currentTitlePct: completeTitles ? pct(tally.currentTitlePct) : null,
    offerTitlePct: completeTitles && shift ? pct(tally.offerTitlePct) : null,
  }]))
}
