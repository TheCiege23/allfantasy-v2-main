export type GameLogPlayer = {
  name: string
  team?: string | null
  position?: string | null
}

export type ComparisonGame = {
  id: string
  season: number
  week: number
  date: string | null
  opponent: string | null
  team: string | null
  sources: string[]
  points: number | null
  categories: { label: string; value: number | null }[]
  stats: { label: string; value: number }[]
}

export type GameLogComparison = {
  scoringLabel: string
  players: { games: ComparisonGame[]; status: 'available' | 'empty' | 'unmatched' }[]
}
