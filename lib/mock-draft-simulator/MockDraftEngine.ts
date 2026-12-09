/**
 * MockDraftEngine — platform-wide mock draft: runs full draft with AI opponents and optional user picks.
 */

import { makeAIPick } from './DraftAIManager'
import { predictWithMeta } from './MetaDraftPredictor'
import type { MockDraftConfig, DraftPickResult, DraftPlayer, DraftType } from './types'

const playerNameKey = (player: DraftPlayer) => `${player.name.trim().toLowerCase()}|${player.position.trim().toUpperCase()}`

export function uniqueDraftPlayers(players: DraftPlayer[]): DraftPlayer[] {
  const seen = new Set<string>()
  return players.filter((player) => {
    if (!player.name?.trim() || !player.position?.trim()) return false
    const key = player.playerId ? `id:${player.playerId}` : playerNameKey(player)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Which team (1-based slot) has the k-th overall pick (0-based index). */
function getSlotForPickIndex(pickIndex: number, numTeams: number, draftType: DraftType): number {
  const round = Math.floor(pickIndex / numTeams) + 1
  const pickInRound = (pickIndex % numTeams) + 1 // 1-based position in round
  if (draftType === 'linear') return pickInRound
  return round % 2 === 1 ? pickInRound : numTeams - pickInRound + 1
}

export interface RunDraftInput {
  config: MockDraftConfig
  playerPool: DraftPlayer[]
}

export interface RunDraftResult {
  picks: DraftPickResult[]
  config: MockDraftConfig
}

/**
 * Run a full mock draft. User picks (if any) are consumed in order when it's the user's turn.
 */
export async function runDraft(input: RunDraftInput): Promise<RunDraftResult> {
  const { config, playerPool } = input
  const {
    numTeams,
    rounds,
    draftType,
    teamNames,
    userSlot = null,
    userPicks = [],
    isSuperflex = false,
    useMeta = true,
  } = config

  const totalPicks = numTeams * rounds
  const picks: DraftPickResult[] = []
  const available = uniqueDraftPlayers(playerPool)
  // Meta uses a sport-wide snapshot for the entire board, including picks late in the draft.
  const meta = useMeta
    ? await predictWithMeta({ sport: config.sport, available, round: 1 }).catch(() => null)
    : null
  const metaBoosts = new Map(meta?.playerScores.map((score) => [`${score.name}|${score.position}`, score.metaBoost]))
  const rosterBySlot = new Map<number, { position: string }[]>()
  let userPickIndex = 0


  for (let overall = 1; overall <= totalPicks; overall++) {
    const idx = overall - 1
    const round = Math.floor(idx / numTeams) + 1
    const slot1Based = getSlotForPickIndex(idx, numTeams, draftType)
    const manager = teamNames[slot1Based - 1] ?? `Team ${slot1Based}`
    const isUser = userSlot != null && slot1Based === userSlot + 1

    let player: DraftPlayer | null = null

    if (isUser && userPicks.length > userPickIndex) {
      const chosen = userPicks[userPickIndex++]
      if (typeof chosen?.name === 'string' && typeof chosen.position === 'string') {
        const index = chosen.playerId
          ? available.findIndex((entry) => entry.playerId === chosen.playerId)
          : available.findIndex((entry) => playerNameKey(entry) === playerNameKey(chosen))
        if (index >= 0) [player] = available.splice(index, 1)
      }
    }

    if (!player && available.length > 0) {
      const roster = rosterBySlot.get(slot1Based) ?? []
      player = await makeAIPick({
        sport: config.sport,
        managerName: manager,
        rosterSoFar: roster,
        availablePlayers: available,
        round,
        overall,
        slot: slot1Based,
        numTeams,
        draftType,
        isSuperflex,
        useMeta,
        metaBoosts,
      })
      if (player) available.splice(available.indexOf(player), 1)
    }

    if (player) {
      const roster = rosterBySlot.get(slot1Based) ?? []
      roster.push({ position: player.position })
      rosterBySlot.set(slot1Based, roster)

      picks.push({
        overall,
        round,
        slot: slot1Based,
        manager,
        playerName: player.name,
        ...(player.playerId ? { playerId: player.playerId } : {}),
        ...(player.imageUrl ? { imageUrl: player.imageUrl } : {}),
        position: player.position,
        team: player.team,
        isUser: !!isUser,
        adp: player.adp,
      })
    }
  }

  return { picks, config }
}
