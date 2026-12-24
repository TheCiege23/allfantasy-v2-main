import type { ExpandedStarterSlot } from '@/lib/league/lineup-expand-template'
import {
  applyLineupPick,
  buildLineupListsFromPlayerData,
  findPlayerLocation,
  playerEligibleForSlot,
  swapPlayersInLists,
  type RosterLineupLists,
} from '@/lib/league/lineup-swap'
import { seatStartersInSlots } from '@/lib/league/native/lineupMoves'
import type { PlayerMap } from '@/lib/hooks/useSleeperPlayers'
import type { DisplayPlayerMap } from '@/lib/player-data/adapters/redraftDisplayPlayers'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import type { SwapCandidate } from '@/components/league/TeamLineupSwapModal'

function rosterSectionBadge(lists: RosterLineupLists, playerId: string): string {
  if (!playerId?.trim()) return '—'
  const loc = findPlayerLocation(lists, playerId)
  if (!loc) return '—'
  if (loc.section === 'starters') return 'S'
  if (loc.section === 'bench') return 'BN'
  if (loc.section === 'ir') return 'IR'
  if (loc.section === 'taxi') return 'TX'
  return 'DV'
}

export function buildPlayerRow(id: string, players: PlayerMap): Record<string, unknown> {
  const p = players[id]
  return {
    id,
    name: p?.name ?? `Player ${id.slice(-4)}`,
    position: p?.position ?? '—',
    team: p?.team ?? '—',
    opponent: '—',
    gameTime: '—',
    projection: 0,
    status: 'healthy',
  }
}

/**
 * The `roster` body `/api/leagues/roster/save` stores, from the slot-aligned lists the tab edits.
 * Each starter row carries `slotIndex`, the expanded starter slot he holds (QB, RB1, …, FLEX,
 * lib/league/lineupSlotPositions.ts), so FLEX vs RB2 or UTIL 2 survives a reload. Without it the save
 * stored a compacted list and the next load re-seated everyone.
 */
export function buildLineupSaveRoster(
  lists: RosterLineupLists,
  players: PlayerMap | DisplayPlayerMap,
  storedPlayerData?: unknown,
): Record<string, Array<Record<string, unknown>>> {
  // The save route admits an IR row by its STATUS (`validateIrSectionAgainstLeague`), so an IR row
  // carries the player's real designation — as the native lineup screen sends it — never 'healthy'.
  // Without a live designation (a Sleeper-map player), the status already stored on his row stands.
  const storedStatus = new Map<string, string>()
  for (const section of Object.values(getNormalizedLineupSections(storedPlayerData))) {
    for (const row of section) {
      const st = row.status ?? row.injury_status
      if (typeof st === 'string' && st.trim()) storedStatus.set(String(row.id), st)
    }
  }
  const irStatus = (id: string) =>
    String((players as DisplayPlayerMap)[id]?.injuryStatus || storedStatus.get(id) || 'healthy').toLowerCase()
  return {
    starters: lists.starters.flatMap((id, slotIndex) => (id ? [{ ...buildPlayerRow(id, players), slotIndex }] : [])),
    bench: lists.bench.map((id) => buildPlayerRow(id, players)),
    ir: lists.ir.map((id) => ({ ...buildPlayerRow(id, players), status: irStatus(id) })),
    taxi: lists.taxi.map((id) => buildPlayerRow(id, players)),
    devy: lists.devy.map((id) => buildPlayerRow(id, players)),
  }
}

export function buildSwapCandidates(args: {
  lists: RosterLineupLists
  slot: ExpandedStarterSlot
  slotIndex: number
  players: PlayerMap
}): SwapCandidate[] {
  const { lists, slot, slotIndex, players } = args
  const ids = new Set<string>()
  const add = (id: string) => {
    if (id) ids.add(id)
  }
  lists.starters.forEach((id, i) => {
    if (i !== slotIndex) add(id)
  })
  lists.bench.forEach(add)
  lists.ir.forEach(add)
  lists.taxi.forEach(add)
  lists.devy.forEach(add)

  const out: SwapCandidate[] = []
  for (const id of ids) {
    const p = players[id]
    const pos = p?.position ?? ''
    const eligible = playerEligibleForSlot(slot, pos)
    out.push({
      id,
      name: p?.name ?? id,
      position: pos || '—',
      team: p?.team ?? '—',
      eligible,
      badge: rosterSectionBadge(lists, id),
    })
  }
  out.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1
    return a.name.localeCompare(b.name)
  })
  return out
}

/** Swap any two rostered players (bench / IR / taxi / devy badge flow). */
export function buildReserveSwapCandidates(args: {
  lists: RosterLineupLists
  sourcePlayerId: string
  players: PlayerMap
}): SwapCandidate[] {
  const { lists, sourcePlayerId, players } = args
  const ids = new Set<string>()
  const add = (id: string) => {
    if (id && id !== sourcePlayerId) ids.add(id)
  }
  lists.starters.forEach(add)
  lists.bench.forEach(add)
  lists.ir.forEach(add)
  lists.taxi.forEach(add)
  lists.devy.forEach(add)

  const out: SwapCandidate[] = []
  for (const id of ids) {
    const p = players[id]
    out.push({
      id,
      name: p?.name ?? id,
      position: p?.position ?? '—',
      team: p?.team ?? '—',
      eligible: true,
      badge: rosterSectionBadge(lists, id),
    })
  }
  out.sort((a, b) => a.name.localeCompare(b.name))
  return out
}

export function initOrSyncLineupLists(
  playerData: unknown,
  slots: ExpandedStarterSlot[],
): RosterLineupLists {
  return buildLineupListsFromPlayerData(playerData, slots.length)
}

/**
 * The rows of a lineup that sets itself, each starter beside a slot he can fill. The draft stores starters in its own
 * order and no manager ever re-saves this lineup, so by list position a kicker sat in the QB row. Display only: a best
 * ball save is refused, so no saved order is changed by it.
 */
export function seatSelfSettingLineup(
  lists: RosterLineupLists,
  playerData: unknown,
  slots: ExpandedStarterSlot[],
  players: ReadonlyArray<{ id: string; position?: string | null }>,
): RosterLineupLists {
  const position = new Map<string, string | null | undefined>()
  for (const row of getNormalizedLineupSections(playerData).starters) {
    const player = row as { id?: unknown; position?: unknown }
    if (typeof player?.id === 'string' && typeof player.position === 'string') position.set(player.id, player.position)
  }
  for (const player of players) if (player.position) position.set(player.id, player.position)
  return { ...lists, starters: seatStartersInSlots(lists.starters, slots, (id) => position.get(id)) }
}

export { applyLineupPick, swapPlayersInLists, type RosterLineupLists }
