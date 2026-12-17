/**
 * SAMPLE dynasty league for /e2e/dynasty-review and the dynasty matchup in the league workspace harness.
 * Every manager, player and number is invented; club codes are real so the crests draw. Both screens read
 * the SAME `sampleMatchup`, so what the preview shows and what the league page shows cannot differ by data.
 */
import type { MatchupData, MatchupPlayerCell, MatchupSlot } from '@/lib/core-app/matchup'
import { buildMatchupSeries, playerStatusTag, type CellWeather, type ReservePlayer } from '@/lib/core-app/matchupExtrasModel'
import { assembleBracket, yourPathIn, type BoardGameInput, type BoardTeam, type PlayoffBoard, type WeekState } from '@/lib/core-app/playoffBoardModel'

export type SampleStage = 'missed' | 'playoffs' | 'bye' | 'season' | 'won'

const SUN = '2026-12-20T18:00:00.000Z'
const MON = '2026-12-22T01:15:00.000Z'
const wx = (symbol: string, temperatureF: number, windSpeedMph: number, precipChancePct: number, conditionLabel: string): CellWeather => ({ indoors: false, symbol, conditionLabel, temperatureF, windSpeedMph, precipChancePct })
const DOME: CellWeather = { indoors: true, symbol: '🏟', conditionLabel: null, temperatureF: null, windSpeedMph: null, precipChancePct: null }

type Over = Partial<MatchupPlayerCell> & { rank?: number; injury?: string; injuryType?: string }
function cell(name: string, position: string, team: string, opponentClub: string, projected: number, over: Over = {}): MatchupPlayerCell {
  const { rank, injury, injuryType, ...rest } = over
  return {
    playerId: name, sleeperId: null, name, position, team, sport: 'NFL', imageUrl: null,
    projected, afEngine: null, actual: null, empty: false, unavailable: null, gameState: 'upcoming',
    kickoff: SUN, home: true, opponentClub,
    opponentRank: rank ? { rank, of: 32, position, allowedPerGame: Math.round((8 + rank * 0.45) * 10) / 10, games: 13 } : null,
    weather: wx('☀', 48, 6, 5, 'Clear'),
    status: playerStatusTag(injury, injuryType),
    ...rest,
  } as MatchupPlayerCell
}

const SLOTS: MatchupSlot[] = [
  { slotLabel: 'QB', you: cell('Marlon Vexley', 'QB', 'BUF', 'CLE', 21.4, { rank: 24, weather: wx('❄', 24, 18, 60, 'Snow') }), opponent: cell('Dorian Pell', 'QB', 'PHI', 'WAS', 20.1, { rank: 17, home: false }) },
  { slotLabel: 'RB', you: cell('Teague Ransome', 'RB', 'DET', 'PIT', 14.8, { rank: 5, weather: DOME }), opponent: cell('Kofi Brandt', 'RB', 'ATL', 'ARI', 16.2, { rank: 30, home: false, weather: DOME }) },
  { slotLabel: 'RB', you: cell('Isaiah Colt', 'RB', 'MIA', 'CIN', 11.2, { rank: 27, injury: 'Questionable', injuryType: 'Ankle', weather: wx('🌧', 71, 12, 70, 'Rain') }), opponent: cell('Rennick Shaw', 'RB', 'NYG', 'MIN', 9.4, { rank: 9 }) },
  { slotLabel: 'WR', you: cell('Alaric Dunne', 'WR', 'CIN', 'MIA', 17.3, { rank: 19, home: false, weather: wx('🌧', 71, 12, 70, 'Rain') }), opponent: cell('Jovan Estrella', 'WR', 'LAR', 'SEA', 18.8, { rank: 14, home: false }) },
  { slotLabel: 'WR', you: cell('Bastian Crewe-Whitfield', 'WR', 'SEA', 'LAR', 12.6, { rank: 8, kickoff: MON }), opponent: cell('Tate Holloway', 'WR', 'DAL', 'LAC', 13.1, { rank: 22, weather: DOME }) },
  { slotLabel: 'TE', you: cell('Grady Kolb', 'TE', 'GB', 'CHI', 0, { rank: 11, injury: 'Injured Reserve', injuryType: 'Knee', unavailable: 'out', home: false }), opponent: cell('Maxen Trill', 'TE', 'KC', 'TEN', 12.2, { rank: 28, home: false }) },
  { slotLabel: 'FLEX', you: cell('Orlando Fenn', 'WR', 'HOU', 'LV', 10.9, { rank: 26, weather: DOME }), opponent: cell('Casimir Boone', 'RB', 'TB', 'CAR', 12.7, { rank: 31, home: false }) },
  { slotLabel: 'SFLEX', you: cell('Leif Arden', 'QB', 'JAX', 'DEN', 15.4, { rank: 2, home: false, injury: 'Game-time decision', injuryType: 'Shoulder' }), opponent: cell('Quincy Vale', 'QB', 'NO', 'NYJ', 16.6, { rank: 21, weather: DOME }) },
]

const reserve = (name: string, position: string, team: string, injury?: string, type?: string): ReservePlayer => ({ playerId: name, sleeperId: null, name, position, team, imageUrl: null, status: playerStatusTag(injury, type) })

const FACTS: Array<[season: number, week: number, you: number, them: number]> = [
  [2026, 4, 131.2, 118.6], [2026, 11, 97.4, 122.9], [2025, 2, 108.1, 99.7], [2025, 13, 141.6, 120.4], [2025, 15, 88.3, 104.2], [2024, 6, 112.7, 109.9], [2023, 3, 94.5, 127.8], [2023, 12, 119.3, 101.1], [2022, 8, 103.6, 98.2],
]

export function sampleMatchup(): MatchupData {
  const sum = (side: 'you' | 'opponent') => Math.round(SLOTS.reduce((n, s) => n + (s[side]!.projected ?? 0), 0) * 10) / 10
  const team = (teamName: string, isYou: boolean) => ({ teamName, ownerName: isYou ? 'sampleowner' : 'samplerival', record: isYou ? '6-8' : '6-8', isYou, avatarUrl: null })
  return {
    league: { id: 'L-dynasty', name: 'Sample Dynasty', platform: 'sleeper', sport: 'NFL', logoUrl: null, sourceLink: null, lineupLink: null },
    week: { available: true, data: { week: 15, season: 2026, isFinal: false } },
    teams: { available: true, data: { you: team('Sample You', true), opponent: team('Sample Rival', false) } },
    sides: { available: false, reason: 'not scored yet' },
    lineups: { available: true, data: SLOTS },
    identityNote: null,
    playerScoring: { available: false, reason: 'projections' },
    winProbability: { available: true, data: { pWin: 0.38, detail: 'model', confidence: 'medium' } },
    projectedFinal: { available: true, data: { you: sum('you'), opponent: sum('opponent'), model: 'starters', unprojected: { you: 0, opponent: 0 } } },
    yetToPlay: { available: false, reason: 'tally' },
    starterCountsBySide: { you: { upcoming: 8, live: 0, final: 0, unknown: 0 }, opponent: { upcoming: 8, live: 0, final: 0, unknown: 0 } },
    headToHead: null,
    reserve: {
      you: {
        ir: [reserve('Hollis Draper', 'RB', 'CLE', 'Injured Reserve', 'Achilles'), reserve('Nico Salter', 'WR', 'NE', 'Out', 'Hamstring')],
        taxi: [reserve('Emmett Rusk', 'WR', 'CAR'), reserve('Dario Finch', 'TE', 'IND')],
      },
      opponent: { ir: [reserve('Wendell Oakes', 'QB', 'TEN', 'PUP', 'Back')], taxi: [reserve('Silas Merrow', 'RB', 'LV')] },
      irSlots: 3,
      taxiSlots: 4,
    },
    series: buildMatchupSeries({
      mine: 'me',
      facts: FACTS.map(([season, weekOrPeriod, scoreA, scoreB]) => ({ season, weekOrPeriod, teamA: 'me', teamB: 'them', scoreA, scoreB })),
      weekly: [],
      exclude: { season: 2026, week: 15 },
      seasonsOnFile: [2022, 2023, 2024, 2025, 2026],
      playoffStartBySeason: new Map([[2025, 15]]),
      matchedBy: 'managers',
    }),
  } as unknown as MatchupData
}

const NAMES = ['Gridiron Gurus', 'Waiver Wire Wolves', 'Touchdown Tonys', 'Fourth & Longfellows', 'Dynasty Dogs', 'Blitz Brigade', 'Hail Mary Poppins', 'Sample You', 'Sample Rival', 'The Rebuilders', 'Punt Intended', 'Last Place Larry']

/** Six teams in, playoffs from week 15, as the owner's league is set up. `yourSeed` moves you round the table. */
export function samplePlayoffBoard(stage: SampleStage): PlayoffBoard {
  const yourSeed = stage === 'missed' ? 8 : stage === 'bye' ? 2 : stage === 'won' ? 1 : 4
  const names = NAMES.filter((n) => n !== 'Sample You')
  names.splice(yourSeed - 1, 0, 'Sample You')
  const teams = new Map<string, BoardTeam>(names.map((name, i) => [String(i + 1), { id: String(i + 1), name, avatarUrl: null, record: `${12 - i}-${2 + i}`, seed: i + 1, isYou: name === 'Sample You' }]))
  const g = (key: string, round: number, a: string | null, b: string | null, over: Partial<BoardGameInput> = {}): BoardGameInput => ({ key, round, weeks: [14 + round], a, b, ...over })
  const w = (game: string) => ({ kind: 'winner' as const, game })
  const l = (game: string) => ({ kind: 'loser' as const, game })
  const champ: BoardGameInput[] = [
    g('1', 1, '4', '5'), g('2', 1, '3', '6'),
    g('3', 2, '1', null, { fromB: w('1') }), g('4', 2, '2', null, { fromB: w('2') }), g('5', 2, null, null, { fromA: l('1'), fromB: l('2'), place: 5 }),
    g('6', 3, null, null, { fromA: w('3'), fromB: w('4'), place: 1 }), g('7', 3, null, null, { fromA: l('3'), fromB: l('4'), place: 3 }),
  ]
  const lower: BoardGameInput[] = [
    g('1', 1, '9', '8'), g('2', 1, '10', '7'),
    g('3', 2, '12', null, { fromB: w('1') }), g('4', 2, '11', null, { fromB: w('2') }),
    g('5', 3, null, null, { fromA: w('3'), fromB: w('4'), place: 1 }),
  ]
  const over = stage === 'won'
  const weekState = (week: number): WeekState => (stage === 'season' ? 'upcoming' : over ? 'final' : week === 15 ? 'live' : 'upcoming')
  const scoreOf = (id: string, weeks: readonly number[]) => Math.round((150 - Number(id) * 5.3 + (weeks[0]! % 3) * 4.1) * (over ? 1 : 0.42) * 10) / 10
  const championship = assembleBracket({ games: champ, teams, weekState, scoreOf, advanceFromScores: true })!
  const consolation = assembleBracket({ games: lower, teams, weekState, scoreOf, advanceFromScores: over })
  const you = [...teams.values()].find((t) => t.isYou) ?? null
  return {
    season: 2026, currentWeek: stage === 'season' ? 11 : 15, startWeek: 15, endWeek: 17, teamCount: 6,
    state: stage === 'season' ? 'projected' : over ? 'complete' : 'live',
    championship, consolation,
    you: yourPathIn({ championship, consolation, you }),
  }
}
