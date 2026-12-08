import { isRoundReversed } from '@/lib/draft-order/pickOrder'
import type { MockKeeperReservation } from './keeperReservations'

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const integer = (value: unknown) => typeof value === 'number' && Number.isInteger(value) ? value : 0

/** Sleeper exposes the original board column separately from the team receiving the keeper. */
export function sleeperKeeperReservations(
  picks: unknown[],
  rosterSlots: ReadonlyMap<number, number>,
  draft: { teamCount: number; rounds: number; draftType: 'snake' | 'linear'; reversalRound: number | null },
): MockKeeperReservation[] {
  const seenPlayers = new Set<string>()
  const seenPicks = new Set<number>()
  const reservations: MockKeeperReservation[] = []
  for (const value of picks) {
    const pick = record(value)
    if (pick.is_keeper !== true) continue
    const round = integer(pick.round)
    const slot = integer(pick.draft_slot)
    const overall = integer(pick.pick_no)
    const teamSlot = rosterSlots.get(integer(pick.roster_id))
    const metadata = record(pick.metadata)
    const playerId = text(pick.player_id)
    const playerName = [text(metadata.first_name), text(metadata.last_name)].filter(Boolean).join(' ')
    const position = text(metadata.position)
    if (!teamSlot || !playerId || !playerName || !position || round < 1 || round > draft.rounds || slot < 1 || slot > draft.teamCount) continue
    const reversed = isRoundReversed(round, { snake: draft.draftType === 'snake', reversalRound: draft.reversalRound })
    const expectedOverall = (round - 1) * draft.teamCount + (reversed ? draft.teamCount + 1 - slot : slot)
    if (overall !== expectedOverall || seenPlayers.has(playerId) || seenPicks.has(overall)) continue
    seenPlayers.add(playerId)
    seenPicks.add(overall)
    reservations.push({ round, slot, teamSlot, playerId, playerName, position, team: text(metadata.team) || null })
  }
  return reservations
}
