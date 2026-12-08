export const TRADE_BLOCK_ASSETS = {
  picks: 'Draft picks',
  young: 'Young players',
  veterans: 'Veterans',
  prospects: 'College players and prospects',
  faab: 'FAAB',
  nil: 'NIL budget',
} as const

export type TradeBlockInterest = keyof typeof TRADE_BLOCK_ASSETS

export type TeamTradePreferences = {
  playerIds: string[]
  offeringPositions: string[]
  seekingPositions: string[]
  offeringAssets: TradeBlockInterest[]
  seekingAssets: TradeBlockInterest[]
  note: string
}

export const emptyTradePreferences: TeamTradePreferences = {
  playerIds: [], offeringPositions: [], seekingPositions: [], offeringAssets: [], seekingAssets: [], note: '',
}

const positionsBySport: Record<string, string[]> = {
  NFL: ['QB', 'RB', 'WR', 'TE', 'K', 'DST', 'DL', 'DE', 'DT', 'LB', 'OLB', 'ILB', 'DB', 'CB', 'S'],
  NCAAF: ['QB', 'RB', 'WR', 'TE', 'K', 'DST', 'DL', 'DE', 'DT', 'LB', 'OLB', 'ILB', 'DB', 'CB', 'S'],
  NBA: ['PG', 'SG', 'SF', 'PF', 'C', 'G', 'F'],
  NCAAB: ['PG', 'SG', 'SF', 'PF', 'C', 'G', 'F'],
  MLB: ['C', '1B', '2B', '3B', 'SS', 'IF', 'LF', 'CF', 'RF', 'OF', 'DH', 'SP', 'RP', 'P', 'TWP'],
  NHL: ['C', 'LW', 'RW', 'W', 'F', 'D', 'G'],
  SOCCER: ['GK', 'DEF', 'MID', 'FWD'],
}

export function tradeBlockPositions(sport: string, saved: readonly string[]): string[] {
  const code = sport.toUpperCase()
  const inactive = ['BN', 'BE', 'BENCH', 'RES', 'RESERVE', 'IR', 'IL', 'NA', 'MINORS', 'TAXI']
  if (code === 'MLB') inactive.push('DL')
  return [...new Set([...(positionsBySport[code] ?? []), ...saved.map((slot) => slot.toUpperCase())])]
    .filter((slot) => /^[A-Z0-9][A-Z0-9/-]{0,11}$/.test(slot) && !inactive.includes(slot))
}

function readList(value: unknown, limit: number, allowed?: readonly string[]): string[] | null {
  if (!Array.isArray(value) || value.length > limit ||
      !value.every((item) => typeof item === 'string' && item.length > 0 && item.length <= 128 && (!allowed || allowed.includes(item)))) return null
  return [...new Set(value)]
}

export function readTeamTradePreferences(
  value: unknown,
  positions: readonly string[],
  assets: readonly TradeBlockInterest[],
): TeamTradePreferences | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const playerIds = readList(raw.playerIds, 50)
  const offeringPositions = readList(raw.offeringPositions, 32, positions)
  const seekingPositions = readList(raw.seekingPositions, 32, positions)
  const offeringAssets = readList(raw.offeringAssets, 8, assets) as TradeBlockInterest[] | null
  const seekingAssets = readList(raw.seekingAssets, 8, assets) as TradeBlockInterest[] | null
  if (!playerIds || !offeringPositions || !seekingPositions || !offeringAssets || !seekingAssets ||
      typeof raw.note !== 'string' || raw.note.length > 500) return null
  return { playerIds, offeringPositions, seekingPositions, offeringAssets, seekingAssets, note: raw.note.trim() }
}

export function hasTeamTradePreferences(post: TeamTradePreferences): boolean {
  return Boolean(post.note || post.playerIds.length || post.offeringPositions.length ||
    post.seekingPositions.length || post.offeringAssets.length || post.seekingAssets.length)
}
