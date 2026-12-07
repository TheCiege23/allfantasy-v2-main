/** Only the fictional players in the E2E routes use this neutral portrait. */
import { teamLogoUrl } from '@/lib/core-app/teamLogo'

export const SAMPLE_PLAYER_PORTRAIT = '/images/player-placeholder.svg'

const collegeCrestIds: Readonly<Record<string, number>> = {
  UGA: 61, OSU: 194, TEX: 251, ORE: 2483, BAMA: 333, MICH: 130, LSU: 99, PSU: 213, ND: 87, MIA: 2390,
  DUKE: 150, UK: 96, UNC: 153, KU: 2305, GONZ: 2250, HOU: 248, PUR: 2509, UCONN: 41, ARIZ: 12, BAY: 239,
}
const soccerCrestIds: Readonly<Record<string, number>> = {
  ARS: 359, MCI: 382, LIV: 364, CHE: 363, TOT: 367, NEW: 361, AVL: 362, MUN: 360, BHA: 331, WHU: 371,
}

export function fixtureTeamCrest(sport: string, team: string): string | null {
  const league = sport === 'SOCCER' ? 'soccer' : sport === 'NCAAF' || sport === 'NCAAB' ? 'ncaa' : null
  if (!league) return teamLogoUrl(sport, team)
  const id = (league === 'ncaa' ? collegeCrestIds : soccerCrestIds)[team]
  return id ? `https://a.espncdn.com/i/teamlogos/${league}/500/${id}.png` : null
}

const seasonSamples = {
  NFL: { gamesPlayed: 10, passing_yards: 1937, passing_touchdowns: 13 },
  NCAAF: { gamesPlayed: 8, rushing_yards: 642, rushing_touchdowns: 8 },
  NBA: { gamesPlayed: 12, points: 257, total_rebounds: 78, assists: 52, pointsPerGame: 21.4, reboundsPerGame: 6.5, assistsPerGame: 4.3 },
  NCAAB: { gamesPlayed: 11, points: 196, total_rebounds: 78, assists: 38, pointsPerGame: 17.8, reboundsPerGame: 7.1, assistsPerGame: 3.5 },
  NHL: { gamesPlayed: 17, goals: 9, assists: 11 },
  MLB: { gamesPlayed: 40, hits: 39, home_runs: 8, rbi: 25 },
  SOCCER: { gamesPlayed: 12, goals: 6, assists: 4 },
}
type SampleSport = keyof typeof seasonSamples

export function fixtureSeasonStats(sport: SampleSport): Record<string, number> {
  return seasonSamples[sport]
}

export function fixtureSeasonSummary(sport: SampleSport): string[] {
  switch (sport) {
    case 'NFL': return ['Pass YDS 1937', 'Pass TD 13']
    case 'NCAAF': return ['Rush YDS 642', 'Rush TD 8']
    case 'NBA': return ['PTS/G 21.4', 'REB/G 6.5']
    case 'NCAAB': return ['PTS/G 17.8', 'REB/G 7.1']
    case 'NHL': return ['G 9', 'A 11']
    case 'MLB': return ['H 39', 'HR 8']
    case 'SOCCER': return ['G 6', 'A 4']
  }
}
