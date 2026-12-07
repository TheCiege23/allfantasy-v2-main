import { type NflRedraftPlayoffMatchupInput, type NflRedraftPlayoffRuntimeState } from '@/lib/playoff-runtime/canonicalNflRedraftPlayoffRuntime'
import type { ImportedTradeLeague } from './importedTradeSeason'
import { categoryComponentKeys, categoryRecord, readImportedCategoryRules } from './importedCategoryRules'
import type { PartialTitleScore } from './nativeTradeSeasonSim'
import { yahooRosterId } from '@/lib/import-os/collector/importedCategorySnapshots'
import { yahooImportSettings } from './importedPlayoffRules'

type SnapshotGame = { id: string; home: string | null; away: string | null; winner: string | null; next: string | null; tier: string | null; underway: boolean; partial: Record<string, unknown> }
type LockedBracket = { matchups: NflRedraftPlayoffMatchupInput[]; seedByRoster: Map<string, number>; rounds: number[][]; firstForecastPeriod: number; partial: Map<string, PartialTitleScore> }

const re = /^[\w.:-]{1,80}$/
const id = (input: unknown) => typeof input === 'string' && re.test(input) ? input : null
const int = (input: unknown) => typeof input === 'number' && Number.isInteger(input) ? input : null

export function uploadedPlayoffConfig(league: ImportedTradeLeague, week: number) {
  const upload = categoryRecord(categoryRecord(league.settings).category_trade_upload)
  const bracket = categoryRecord(upload.bracket)
  if (upload.season !== league.season || bracket.currentWeek !== week || !Array.isArray(bracket.rounds) ||
    !bracket.rounds.length || !Array.isArray(bracket.seeds) || !Array.isArray(bracket.games)) return null
  const rounds = bracket.rounds.map(categoryRecord).map((round) => ({ week: int(round.week), length: int(round.length) }))
  if (rounds.some(({ week, length }) => !week || !length || length < 1 || length > 12)) return null
  const firstWeek = rounds[0]!.week!
  const titleTie = bracket.tiebreaker
  if (week < firstWeek || typeof bracket.reseed !== 'boolean' ||
    (titleTie !== 'higher_seed' && titleTie !== 'regular_season_head_to_head')) return null
  return { firstWeek, currentWeek: week, season: league.season, fieldSize: bracket.seeds.length,
    seeds: bracket.seeds, games: bracket.games.map((entry) => ({ ...categoryRecord(entry), tier: 'WINNERS_BRACKET' })),
    weeks: rounds.map(({ week }) => week!), roundLengths: rounds.map(({ length }) => length!), reseed: bracket.reseed,
    titleTie: titleTie === 'higher_seed' ? 'higher_seed' as const : 'regular_season_head_to_head' as const }
}

function hostCategoryBracket(league: ImportedTradeLeague, week: number): Record<string, unknown> {
  const supplemental = uploadedPlayoffConfig(league, week)
  if (supplemental) return supplemental
  const settings = categoryRecord(league.settings)
  const espn = categoryRecord(settings.espn_settings)
  return categoryRecord(league.platform === 'espn' ? espn.categoryPlayoff
    : league.platform === 'yahoo' ? yahooImportSettings(settings).categoryPlayoff
      : categoryRecord(settings.fantrax_settings).categoryPlayoff)
}

function bracketRoster(league: ImportedTradeLeague, ids: string[], input: unknown) {
  const value = id(input)
  if (!value || ids.includes(value) || league.platform !== 'yahoo') return value
  const alias = /^\d+$/.test(value) ? yahooRosterId(value) : null
  const matches = ids.filter((roster) => alias != null && yahooRosterId(roster) === alias)
  return matches.length === 1 ? matches[0]! : null
}

export function readHostedCategorySeeds(league: ImportedTradeLeague, ids: string[], week: number, start: number, fieldSize: number) {
  const snapshot = hostCategoryBracket(league, week)
  if (week < start || fieldSize < 2 || fieldSize > ids.length || snapshot.season !== league.season || snapshot.firstWeek !== start ||
    snapshot.currentWeek !== week || snapshot.fieldSize !== fieldSize || !Array.isArray(snapshot.seeds) || snapshot.seeds.length !== fieldSize) return null

  const seedByRoster = new Map<string, number>()
  const seenSeeds = new Set<number>()
  for (const value of snapshot.seeds) {
    const entry = categoryRecord(value)
    const roster = bracketRoster(league, ids, entry.id)
    const seed = int(entry.seed)
    if (!roster || !ids.includes(roster) || !seed || seed < 1 || seed > fieldSize || seenSeeds.has(seed) || seedByRoster.has(roster)) return null
    seedByRoster.set(roster, seed)
    seenSeeds.add(seed)
  }
  return seedByRoster
}

/** Each title round is one host matchup. Additional samples represent its component weeks. */
export function importedTradeRoundPeriods(start: number, lengths: number[]) {
  return lengths.map((length, index) => Array.from({ length }, (_, offset) =>
    offset ? 1000 + index * 32 + offset : start + index))
}

export function loadLockedImportedCategoryBracket(league: ImportedTradeLeague, ids: string[], week: number, playoff: {
  start: number; fieldSize: number; roundLengths: number[] | null; reseed: boolean | null;
}): LockedBracket | null {
  const { start, fieldSize, roundLengths, reseed } = playoff
  const snapshot = hostCategoryBracket(league, week)
  const seedByRoster = readHostedCategorySeeds(league, ids, week, start, fieldSize)
  if (!seedByRoster || !Array.isArray(snapshot.games) || snapshot.games.length > 64) return null
  const count = Math.ceil(Math.log2(fieldSize))
  if (!roundLengths || roundLengths.length !== count || roundLengths.some((length) => !Number.isInteger(length) || length < 1 || length > 31)) return null
  const periods = uploadedPlayoffConfig(league, week)?.weeks
  const rounds = importedTradeRoundPeriods(start, roundLengths).map((range, index) =>
    periods ? [periods[index]!, ...range.slice(1)] : range)
  const groups = new Map<number, SnapshotGame[]>()
  const idsInSnapshot = new Set<string>()
  for (const value of snapshot.games) {
    const v = categoryRecord(value)
    const key = id(v.id)
    const period = int(v.week)
    if (!key || !period || idsInSnapshot.has(key)) return null
    idsInSnapshot.add(key)
    const home = bracketRoster(league, ids, v.home)
    const away = bracketRoster(league, ids, v.away)
    const tier = typeof v.tier === 'string' ? v.tier : null
    const winner = typeof v.winner === 'string' ? v.winner : null
    const game = { id: key, home, away, tier, winner, next: id(v.next), underway: v.underway === true, partial: categoryRecord(v.partial) }
    groups.set(period, [...(groups.get(period) ?? []), game])
  }

  let alive = new Set(seedByRoster.keys())
  const matchups: NflRedraftPlayoffMatchupInput[] = []
  let firstForecastPeriod = 0
  const partial = new Map<string, PartialTitleScore>()
  const components = periods ? readImportedCategoryRules(league).value?.categories.flatMap(categoryComponentKeys) : null
  for (const [index, dates] of rounds.entries()) {
    const when = dates[0]!
    const number = index + 1
    const expected = 2 ** (count - number)
    const entries = (groups.get(when) ?? []).filter(({ home, away, tier }) => tier === 'WINNERS_BRACKET' ||
      Boolean(!tier && (home || away) && (!home || alive.has(home)) && (!away || alive.has(away))))
    if (!firstForecastPeriod) {
      // The current round may already have a settled deciding matchup. It remains fixed.
      if (entries.length !== expected || entries.some(({ home, away }) => !home || !alive.has(home) || (away && (!alive.has(away) || home === away)))) return null
      const assigned = entries.flatMap(({ home, away }) => away ? [home!, away] : [home!])
      if (new Set(assigned).size !== alive.size || assigned.length !== alive.size) return null
      const winners = new Set<string>()
      for (const [slot, game] of entries.entries()) {
        const { id, home, away, winner, next } = game
        const bye = !away && number === 1 && alive.size < expected * 2 && ['BYE', 'UNDECIDED', 'HOME'].includes(winner ?? '')
        const won = bye ? home : winner === 'HOME' ? home : winner === 'AWAY' ? away : null
        if (!away && !bye || (when < week && !won)) return null
        if (winner && !['HOME', 'AWAY', 'UNDECIDED', 'BYE', 'TIE'].includes(winner)) return null
        if (won) winners.add(won)
        if (!won && Object.keys(game.partial).length) {
          const completed = int(game.partial.completed)
          const home = categoryRecord(game.partial.home)
          const away = categoryRecord(game.partial.away)
          if (!components?.length || when !== week || !completed || completed >= dates.length ||
            [home, away].some((side) => components.some((key) => !Number.isFinite(side[key])) ||
              Object.values(side).some((value) => !Number.isFinite(value)))) return null
          partial.set(id, { completed, home: home as Record<string, number>, away: away as Record<string, number> })
        }
        matchups.push({ matchupId: id, roundNumber: number, matchupNumber: slot + 1, homeRosterId: home,
          awayRosterId: away, homeSeed: seedByRoster.get(home!), awaySeed: away ? seedByRoster.get(away) : null,
          status: bye ? 'bye' : won ? 'final' : 'scheduled', winnerRosterId: won, nextMatchupId: next })
      }
      if (winners.size === expected) alive = winners
      else {
        // An underway multi-period round needs its partial category score before it can be simulated.
        if (week > when || (dates.length > 1 && entries.some(({ id, underway }) => underway && !partial.has(id) &&
          !matchups.some((row) => row.matchupId === id && row.winnerRosterId)))) return null
        firstForecastPeriod = when
      }
    } else {
      // Once a round is hypothetical only verified bracket edges (or explicit reseeding) can fill its successors.
      const placeholders = entries.filter(({ home, away }) => !home && !away)
      if (!reseed && expected > 1 && placeholders.length !== expected) return null
      for (let slot = 0; slot < expected; slot++) {
        matchups.push({ matchupId: placeholders[slot]?.id ?? `future:${number}:${slot + 1}`,
          roundNumber: number, matchupNumber: slot + 1, status: 'scheduled', nextMatchupId: placeholders[slot]?.next })
      }
    }
  }
  if (!firstForecastPeriod) return null
  if (reseed !== true) {
    for (const previous of matchups.filter((game) => game.roundNumber < count)) {
      const nextRound = matchups.filter((row) => row.roundNumber === previous.roundNumber + 1)
      const matched = previous.winnerRosterId && nextRound.find(({ homeRosterId, awayRosterId }) =>
        homeRosterId === previous.winnerRosterId || awayRosterId === previous.winnerRosterId)
      const explicit = nextRound.find(({ matchupId }) => matchupId === previous.nextMatchupId)
      const next = matched || explicit || (nextRound.length === 1 ? nextRound[0] : null)
      if (!next) return null
      previous.nextMatchupId = next.matchupId
    }
    for (const game of matchups.filter((game) => game.roundNumber > 1)) {
      const feeders = matchups.filter((prior) => prior.nextMatchupId === game.matchupId)
      if (feeders.length !== 2) return null
    }
  }
  return { matchups, seedByRoster, rounds, firstForecastPeriod, partial }
}

/** The host's locked field includes teams eliminated in earlier rounds. */
export function lockHostedSeeds(state: NflRedraftPlayoffRuntimeState, seedByRoster: Map<string, number>): NflRedraftPlayoffRuntimeState {
  const seeds = state.teams.flatMap((team) => {
    const seed = seedByRoster.get(team.rosterId)
    return seed ? [{ seed, rosterId: team.rosterId, displayName: team.displayName, qualifiedBy: 'standings' as const,
      wins: team.wins, losses: team.losses, ties: team.ties, winPct: team.winPct, pointsFor: team.pointsFor,
      pointsAgainst: team.pointsAgainst, divisionRecord: null, tiebreakerValues: team.tiebreakerValues }] : []
  }).sort((a, b) => a.seed - b.seed)
  return { ...state, seeds, coverage: { ...state.coverage, qualifiedTeams: seeds.length } }
}
