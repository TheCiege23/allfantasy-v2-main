import { slotForOverall } from '@/lib/draft-order/pickOrder'
import { mockHistoryForManager, randomizeMockOpponents, type MockManagerHistory } from './historyProfile'
import { computeTeamNeeds, scorePlayerForTeam, type CpuPlayer, type CpuSettings } from './mockCpu'
import { prepareMockKeepers, type MockKeeperReservation } from './keeperReservations'
import { prepareMockPickOwners, type MockPickTransfer } from './mockPickOwnership'
import { bindMockPlayerNews, type MockPlayerNewsSignal } from './mockPlayerNews'
import type { WeeklyMockBoard } from './weeklyBoardTypes'

type BoardPlayer = CpuPlayer & { id: string; name: string; team: string }
type BoardSeat = { slot: number; managerId: string; managerName: string; rosterId: number; isOrphan: boolean }
type Settings = CpuSettings & { draftType: 'snake' | 'linear'; reversalRound?: number | null }

function stableRandom(seed: string) {
  let state = 2166136261
  for (const c of seed) state = Math.imul(state ^ c.charCodeAt(0), 16777619)
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

export function simulateWeeklyMock(args: {
  seed: string
  mode: WeeklyMockBoard['mode']
  official: boolean
  settings: Settings
  managers: BoardSeat[]
  players: BoardPlayer[]
  reservations: MockKeeperReservation[]
  transfers: MockPickTransfer[]
  profiles: Record<string, MockManagerHistory>
  news: MockPlayerNewsSignal[]
  dynastyRosterDepth?: { keyedBy: 'manager' | 'team'; positions: Record<string, string[]> }
}): Pick<WeeklyMockBoard, 'seats' | 'picks'> | null {
  const { official, mode, settings } = args
  const seats = [...args.managers].sort((a, b) => a.slot - b.slot)
  if (seats.length !== settings.teamCount || seats.some((seat, index) => seat.slot !== index + 1)) return null
  const ordered = !official && mode !== 'dynasty'
    ? randomizeMockOpponents(seats, 0, stableRandom(args.seed))
    : seats
  const total = settings.teamCount * settings.rounds
  if (!Number.isInteger(total) || total < 1 || total > 600) return null
  const orderedPlayers = [...args.players].sort((a, b) => (a.adp ?? Infinity) - (b.adp ?? Infinity) || a.id.localeCompare(b.id))
  const unique = [...new Map(orderedPlayers.map((p) => [p.id, p])).values()]
  const keepers = prepareMockKeepers(official ? args.reservations : [], unique, settings)
  if (!keepers || keepers.available.length + keepers.byOverall.size < total) return null
  const transfers = official ? prepareMockPickOwners(args.transfers, settings) : {}
  const adjustments = bindMockPlayerNews(args.news, unique)
  const remaining = [...keepers.available]
  const remainingByPosition = new Map<string, number>()
  for (const player of remaining) remainingByPosition.set(player.position, (remainingByPosition.get(player.position) ?? 0) + 1)
  const teams = ordered.map((seat) => ({ ...seat, picks: [] as WeeklyMockBoard['picks'] }))
  const pendingKeepers = [...keepers.byOverall.values()].map((pick) => ({ position: pick.position, keeperOwnerSlot: pick.teamSlot }))
  const picks: WeeklyMockBoard['picks'] = []
  for (let overall = 1; overall <= total; overall++) {
    const round = Math.ceil(overall / settings.teamCount)
    const slot = slotForOverall(overall, settings.teamCount, { snake: settings.draftType === 'snake', reversalRound: settings.reversalRound })
    const keeper = keepers.byOverall.get(overall)
    const ownerSlot = keeper?.teamSlot ?? transfers[overall] ?? slot
    const team = teams[ownerSlot - 1]
    if (!team) return null
    const pickBase = { overall, round, slot, ownerSlot }
    if (keeper) {
      const index = pendingKeepers.findIndex((pick) => pick.keeperOwnerSlot === ownerSlot && pick.position === keeper.position)
      if (index >= 0) pendingKeepers.splice(index, 1)
      const pick = { ...pickBase, playerId: keeper.resolvedPlayerId, name: keeper.playerName, position: keeper.position, team: keeper.team ?? '', keeper: true }
      picks.push(pick)
      team.picks.push(pick)
      continue
    }
    const depth = args.dynastyRosterDepth
    const rosterKey = depth?.keyedBy === 'team' ? String(team.rosterId) : team.managerId
    const existing = depth && Object.hasOwn(depth.positions, rosterKey) ? depth.positions[rosterKey] : []
    const needs = computeTeamNeeds(team, settings, pendingKeepers, existing)
    const profile = mockHistoryForManager(args.profiles, team)
    let bestIndex = 0
    let bestScore = -Infinity
    for (const [index, player] of remaining.entries()) {
      const score = scorePlayerForTeam(player, team, needs, settings, picks, remaining, profile, adjustments.get(player.id), remainingByPosition)
      if (score > bestScore) {
        bestScore = score
        bestIndex = index
      }
    }
    const [player] = remaining.splice(bestIndex, 1)
    if (!player) return null
    remainingByPosition.set(player.position, (remainingByPosition.get(player.position) ?? 1) - 1)
    const pick = { ...pickBase, playerId: player.id, name: player.name, position: player.position, team: player.team, keeper: false }
    picks.push(pick)
    team.picks.push(pick)
  }
  return { seats: ordered.map(({ slot, managerName }) => ({ slot, label: managerName })), picks }
}

export function compareWeeklyMockPicks(previous: WeeklyMockBoard['picks'], current: WeeklyMockBoard['picks']) {
  const before = new Map(previous.map((pick) => [pick.overall, pick]))
  const after = new Map(current.map((pick) => [pick.overall, pick]))
  return [...new Set([...before.keys(), ...after.keys()])].filter((overall) => {
    const left = before.get(overall)
    const right = after.get(overall)
    return left?.playerId !== right?.playerId || left?.ownerSlot !== right?.ownerSlot ||
      left?.slot !== right?.slot || left?.keeper !== right?.keeper
  })
}
