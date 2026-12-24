import type { TradeAssetInput, TradeConsoleOpponentRosterTarget } from './types'

/** The other team's players you could still ask for: priced, listed once, and not already in the deal. */
export function availableRosterTargets(input: {
  targets: TradeConsoleOpponentRosterTarget[]
  selected: TradeAssetInput[]
  selectedProviderIds?: Array<{ provider: string; id: string } | null>
}): TradeConsoleOpponentRosterTarget[] {
  const identities = (a: { playerId?: string; providerIdentity?: { provider: string; id: string } }) => [
    a.providerIdentity ? `${a.providerIdentity.provider}:${a.providerIdentity.id}` : null,
    a.playerId ? `record:${a.playerId}` : null,
  ].filter((key): key is string => key !== null)
  const selectedKeys = input.selected.map((a, i) => {
    const verified = input.selectedProviderIds?.[i]
    return a.kind === 'player' ? [...identities(a), ...(verified ? [`${verified.provider}:${verified.id}`] : [])] : []
  })
  const ids = new Set(selectedKeys.flat())
  const names = new Set(input.selected.flatMap((a, i) => a.kind === 'player' && selectedKeys[i].length === 0 && a.name ? [a.name.trim().toLowerCase()] : []))
  const seen = new Set<string>()
  return input.targets.filter(a => {
    const keys = identities(a)
    const dedupeKeys = keys.length ? keys : [a.id]
    if (!a.id || keys.some(key => ids.has(key)) || names.has(a.name.trim().toLowerCase()) ||
      (keys.length === 0 && input.selected.some(s => s.kind === 'player' && s.name?.trim().toLowerCase() === a.name.trim().toLowerCase())) ||
      dedupeKeys.some(key => seen.has(key)) || !Number.isFinite(a.marketValue) || a.marketValue <= 0) return false
    dedupeKeys.forEach(key => seen.add(key))
    return true
  })
}
