import { isRoundReversed } from '@/lib/draft-order/pickOrder'

export type MockKeeperReservation = {
  round: number
  slot: number
  teamSlot: number
  playerId: string | null
  playerName: string
  position: string
  team: string | null
}

type PoolPlayer = { id: string; name: string; position: string }
type KeeperDraft = { teamCount: number; rounds: number; draftType: string; reversalRound?: number | null }

const clean = (value: string): string => value.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()

/** Locks can use a different player ID from ADP. Match name and position only if unique in the pool. */
export function prepareMockKeepers<T extends PoolPlayer>(
  reservations: readonly MockKeeperReservation[],
  players: T[],
  draft: KeeperDraft,
) {
  const byOverall = new Map<number, MockKeeperReservation & { overall: number; resolvedPlayerId: string; poolPlayer: T | null }>()
  const taken = new Set<string>()
  for (const entry of reservations) {
    if (entry.round < 1 || entry.round > draft.rounds || entry.slot < 1 || entry.slot > draft.teamCount
      || entry.teamSlot < 1 || entry.teamSlot > draft.teamCount) return null
    const reverse = isRoundReversed(entry.round, { snake: draft.draftType === 'snake', reversalRound: draft.reversalRound ?? null })
    const overall = (entry.round - 1) * draft.teamCount + (reverse ? draft.teamCount + 1 - entry.slot : entry.slot)
    const named = players.filter((player) => clean(player.name) === clean(entry.playerName)
      && player.position.toUpperCase() === entry.position.toUpperCase())
    const player = players.find((candidate) => candidate.id === entry.playerId)
      ?? (named.length === 1 ? named[0] : null)
    if (!player && named.length > 1) return null
    const resolvedPlayerId = player?.id ?? entry.playerId ?? `keeper:${clean(entry.playerName)}:${entry.position.toUpperCase()}`
    if (byOverall.has(overall) || taken.has(resolvedPlayerId)) return null
    taken.add(resolvedPlayerId)
    byOverall.set(overall, { ...entry, overall, resolvedPlayerId, poolPlayer: player })
  }
  return { byOverall, available: players.filter((player) => !taken.has(player.id)) }
}
