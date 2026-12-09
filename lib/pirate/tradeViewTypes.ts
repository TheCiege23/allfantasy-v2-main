export type PirateKeeperCost = {
  season: number
  label: string | null
  canKeep: boolean
}

export function pirateKeeperCostLabel(cost: PirateKeeperCost | null | undefined): string {
  if (!cost) return 'Keeper cost unavailable'
  if (!cost.canKeep) return 'Ineligible to keep'
  if (!cost.label) return 'Keeper cost unavailable'
  const costLabel = cost.label === 'Free' ? 'No draft cost' : cost.label
  return costLabel + ' · ' + cost.season + ' draft · If kept'
}

export type PirateTradePlayer = {
  slotType: string
  onTradeBlock: boolean
  tradeHold: string | null
  keeperCost?: PirateKeeperCost | null
}

export type PirateTradeBlockPanel = {
  items: Array<{
    id: string; rosterId: string | null; playerId: string; name: string; ownerName: string;
    position: string | null; team: string | null; headshotUrl: string | null; teamLogoUrl: string | null;
    seasonStatsSummary: string[];
    positions: string[]; wantsFaab: boolean; note: string | null; tradeHold: string | null; mine: boolean;
  }>
  myPlayers: Array<{ id: string; name: string; position: string | null; team: string | null }>
  positions: string[]
  faabAllowed: boolean
}
