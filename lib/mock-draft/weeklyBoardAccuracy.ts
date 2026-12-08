import { canonicalName } from '@/lib/draft-room/player-canonical-identity'
import type { WeeklyMockBoard } from './weeklyBoardTypes'

type ActualPick = { overall: number; playerId: string | null; playerName: string; position: string; assetType: string | null }
type CompletedDraft = { id: string; startedAt: Date | null; picks: ActualPick[] }

const label = (name: string, position: string) => canonicalName(name) + ':' + position.trim().toUpperCase()

/** Only a snapshot locked before this particular live draft began is eligible for an accuracy check. */
export function compareMockWithCompletedDraft(board: WeeklyMockBoard, actual: CompletedDraft) {
  if (!actual.startedAt || actual.id !== board.draftSessionId || Date.parse(board.savedAt) >= actual.startedAt.getTime()) return null
  const picks = actual.picks.filter((pick) => !pick.assetType || pick.assetType === 'player')
  const byOverall = new Map(picks.map((pick) => [pick.overall, pick]))
  const actualLabels = new Map<string, number>()
  const boardLabels = new Map<string, number>()
  for (const pick of picks) {
    const key = label(pick.playerName, pick.position)
    actualLabels.set(key, (actualLabels.get(key) ?? 0) + 1)
  }
  for (const pick of board.picks) {
    const key = label(pick.name, pick.position)
    boardLabels.set(key, (boardLabels.get(key) ?? 0) + 1)
  }
  let compared = 0
  let matches = 0
  for (const predicted of board.picks) {
    const observed = byOverall.get(predicted.overall)
    if (!observed) continue
    const expectedLabel = label(predicted.name, predicted.position)
    const actualLabel = label(observed.playerName, observed.position)
    const exact = predicted.playerId === observed.playerId && expectedLabel === actualLabel
    if (!exact && (!observed.playerId || expectedLabel === actualLabel ||
        boardLabels.get(expectedLabel) !== 1 || actualLabels.get(actualLabel) !== 1)) continue
    compared++
    if (exact) matches++
  }
  return compared ? { matches, compared, actualPlayerPicks: picks.length } : null
}
