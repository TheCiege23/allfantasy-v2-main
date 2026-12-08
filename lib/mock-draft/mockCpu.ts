import type { SupportedSport } from '@/lib/sport-scope'
import { bestBallDepthShortfall, mockBestBallStarterSlots, mockBestBallTemplate } from './mockBestBall'
import { mockHistoryScore, type MockManagerHistory } from './historyProfile'

export type CpuSettings = {
  sport: SupportedSport
  teamCount: number
  rounds: number
  superflex?: boolean
  rosterSlots?: string[]
  bestBall?: boolean
}

type CpuPick = { position: string; keeperOwnerSlot?: number }
type CpuTeam = { slot: number; picks: readonly CpuPick[] }
export type CpuPlayer = {
  position: string
  adp: number | null
  projectedPts: number
  ownership: number
  isRookie: boolean
}

export function getRosterSlots(settings: CpuSettings): string[] {
  if (settings.rosterSlots?.length) return settings.rosterSlots
  if (settings.bestBall) {
    const bestBallSlots = mockBestBallStarterSlots(settings.sport)
    if (bestBallSlots) return bestBallSlots
  }
  switch (settings.sport) {
    case 'NHL':
      return ['C', 'C', 'LW', 'RW', 'LW', 'RW', 'D', 'D', 'UTIL', 'G']
    case 'NBA':
      return ['PG', 'SG', 'SF', 'PF', 'C', 'G', 'F', 'UTIL']
    case 'MLB':
      return ['C', '1B', '2B', '3B', 'SS', 'OF', 'OF', 'OF', 'UTIL', 'P', 'P']
    case 'NCAAB':
      return ['G', 'G', 'F', 'F', 'C', 'UTIL']
    case 'NCAAF':
      return settings.superflex
        ? ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'SUPER_FLEX']
        : ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX']
    case 'SOCCER':
      return ['GK', 'DEF', 'DEF', 'MID', 'MID', 'FWD', 'UTIL']
    default:
      return settings.superflex
        ? ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'SUPER_FLEX', 'K', 'DEF']
        : ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF']
  }
}

/** The mock's flat slot list ("QB", "RB", "RB", …, "BN") as the counts the shared roster panel reads. */
export function mockStarterSlotCounts(slots: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const slot of slots) {
    const key = String(slot ?? '').trim().toUpperCase()
    if (!key || key === 'BN' || key === 'BENCH' || key === 'IR' || key === 'TAXI') continue
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}

function slotSupportsPosition(slot: string, position: string): boolean {
  const normalizedSlot = slot.toUpperCase()
  const normalizedPosition = position.toUpperCase()
  if (normalizedSlot === normalizedPosition) return true

  if (normalizedSlot === 'FLEX') {
    return ['RB', 'WR', 'TE'].includes(normalizedPosition)
  }
  if (normalizedSlot === 'WRRB_FLEX') return ['WR', 'RB'].includes(normalizedPosition)
  if (normalizedSlot === 'REC_FLEX') return ['WR', 'TE'].includes(normalizedPosition)
  if (normalizedSlot === 'SUPER_FLEX') {
    return ['QB', 'RB', 'WR', 'TE'].includes(normalizedPosition)
  }
  if (['UTIL', 'SUPER_UTIL', 'BN'].includes(normalizedSlot)) {
    return true
  }
  if (normalizedSlot === 'G') {
    return ['PG', 'SG', 'G'].includes(normalizedPosition)
  }
  if (normalizedSlot === 'F') {
    return ['SF', 'PF', 'F'].includes(normalizedPosition)
  }
  if (normalizedSlot === 'P') {
    return ['P', 'SP', 'RP'].includes(normalizedPosition)
  }
  return false
}

export function assignRosterSlots<T extends { position: string }>(
  picks: T[], settings: CpuSettings, allowUnmatched = true,
): Array<T | null> {
  const slots = getRosterSlots(settings)
  const assigned = Array.from({ length: slots.length }, () => null as T | null)

  for (const pick of picks) {
    const exactIndex = slots.findIndex((slot, index) => !assigned[index] && slot.toUpperCase() === pick.position.toUpperCase())
    if (exactIndex >= 0) {
      assigned[exactIndex] = pick
      continue
    }

    const flexIndex = slots.findIndex((slot, index) => !assigned[index] && slotSupportsPosition(slot, pick.position))
    if (flexIndex >= 0) {
      assigned[flexIndex] = pick
      continue
    }

    const firstOpen = allowUnmatched ? assigned.findIndex((entry) => entry == null) : -1
    if (firstOpen >= 0) assigned[firstOpen] = pick
  }

  return assigned
}

export function computeTeamNeeds(team: CpuTeam, settings: CpuSettings, keeperPicks: readonly CpuPick[] = [], existingPositions: readonly string[] = []): string[] {
  const slots = getRosterSlots(settings)
  const reserved = keeperPicks.filter((pick) => pick.keeperOwnerSlot === team.slot)
  const assigned = assignRosterSlots([...existingPositions.map((position) => ({ position })), ...team.picks, ...reserved], settings, false)
  const needs = slots
    .map((slot, index) => (assigned[index] == null ? slot : null))
    .filter((slot): slot is string => slot != null)
    .flatMap((slot) => {
      switch (slot.toUpperCase()) {
        case 'FLEX':
          return ['RB', 'WR', 'TE']
        case 'WRRB_FLEX':
          return ['RB', 'WR']
        case 'REC_FLEX':
          return ['WR', 'TE']
        case 'SUPER_FLEX':
          return ['QB', 'RB', 'WR', 'TE']
        case 'UTIL':
        case 'SUPER_UTIL':
        case 'BN':
          return []
        case 'G':
          return ['PG', 'SG']
        case 'F':
          return ['SF', 'PF']
        case 'P':
          return ['P']
        default:
          return [slot]
      }
    })

  return Array.from(new Set(needs))
}

/** How much a CPU team wants a player. Exported for tests. */
export function scorePlayerForTeam(
  player: CpuPlayer,
  team: CpuTeam,
  needs: string[],
  settings: CpuSettings,
  picks: readonly CpuPick[],
  availablePlayers: readonly CpuPlayer[],
  history?: MockManagerHistory,
  newsAdjustment = 0,
  positionCounts?: ReadonlyMap<string, number>,
): number {
  let score = Math.max(0, 200 - (player.adp ?? 9999))
  const primaryNeed = needs[0] ?? null
  const roundNumber = Math.ceil((picks.length + 1) / settings.teamCount)
  score += newsAdjustment + mockHistoryScore(history, player.position, roundNumber, needs.includes(player.position))

  if (needs.includes(player.position)) score += 20
  if (primaryNeed === player.position) score += 10

  if (settings.superflex && player.position === 'QB' && !team.picks.some((pick) => pick.position === 'QB')) {
    score += 15
  }

  const remainingAtPosition = positionCounts?.get(player.position) ?? availablePlayers.filter((entry) => entry.position === player.position).length
  if (remainingAtPosition < Math.max(3, Math.floor(settings.teamCount / 3)) && needs.includes(player.position)) {
    score += 8
  }

  if (roundNumber > settings.rounds * 0.7) {
    if (player.ownership < 50 && player.adp != null && player.adp > (roundNumber * settings.teamCount * 0.8)) {
      score += 5
    }
    if (player.isRookie) score += 3
  }

  score += Math.min(20, player.projectedPts / 12)
  // Best ball: no lineup moves all season, so a CPU team builds its bench to the depth targets instead of to ADP alone.
  if (settings.bestBall) {
    score += 18 * bestBallDepthShortfall(team.picks.map((pick) => pick.position), player.position, mockBestBallTemplate(settings.sport))
  }
  return score
}

/** A best ball room drafts only players its seats can hold: no kicker or defense in an NFL best ball mock. */
export function mockBestBallPool<T extends { position: string }>(players: T[], slots: readonly string[]): T[] {
  return players.filter((player) => slots.some((slot) => slotSupportsPosition(slot, player.position)))
}
