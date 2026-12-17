'use client'

import { useMemo } from 'react'
import { DraftBoardPreview } from '@/components/app/draft-room/DraftBoardPreview'
import { getSlotInRoundForOverall } from '@/lib/live-draft-engine/DraftOrderService'
import { normalizePlayer } from '@/lib/draft-asset-pipeline'
import type { DraftRoomDisplayPlayerLike } from '@/lib/player-data/adapters/draftRoomDisplayFields'
import type { DraftPickRecord, DraftPickOrderEntry, DraftPlayerRow } from '../types'

type Props = {
  numTeams: number
  numRounds: number
  pickOrder: DraftPickOrderEntry[]
  picks: DraftPickRecord[]
  sport: string
  playersById: Record<string, DraftPlayerRow>
  roomId?: string
  manager?: string
  mine?: boolean
  selfIndex?: number
  currentOverall: number | null
}

export function DraftBoard({ numTeams, numRounds, pickOrder, picks, currentOverall, sport, playersById, roomId, manager, mine = false, selfIndex }: Props) {
  const teams = useMemo(() => Array.from({ length: numTeams }, (_, i) => ({
    id: pickOrder[i]?.id ?? String(i + 1), slot: i + 1,
    name: pickOrder[i]?.label ?? ('Team ' + (i + 1)),
    isUser: i === selfIndex, avatarUrl: pickOrder[i]?.avatarUrl, isCpu: pickOrder[i]?.isCpu,
  })), [pickOrder, numTeams, selfIndex])
  const boardPicks = useMemo(() => picks.map(pick => ({
    overall: pick.overallPick, round: pick.round,
    slot: getSlotInRoundForOverall({ overall: pick.overallPick, teamCount: numTeams, draftType: 'snake', thirdRoundReversal: false , reversalRound: null}),
    rosterId: pick.currentOwnerId, originalRosterId: pick.originalOwnerId,
    playerId: pick.playerId, playerName: pick.playerName, position: pick.position, team: pick.team,
  })), [picks, numTeams])

  const poolPlayerById = useMemo(() => Object.fromEntries(picks.flatMap((pick) => {
    const player = pick.playerId ? playersById[pick.playerId] : null
    if (!player) return []
    const { display } = normalizePlayer({ ...player, playerId: player.id }, sport)
    return [[player.id, {
      ...player,
      display: { ...display, assets: { ...display.assets, teamLogoUrl: player.teamLogoUrl ?? display.assets.teamLogoUrl } },
    } satisfies DraftRoomDisplayPlayerLike] as const]
  })), [picks, playersById, sport])

  return <div data-testid="legacy-draft-board" className="max-h-[50vh] min-h-[200px] overflow-auto">
    <DraftBoardPreview teams={teams} picks={boardPicks} teamCount={numTeams} rounds={numRounds}
      room={roomId ? {id:roomId,manager,mine} : undefined}
      sport={sport} poolPlayerById={poolPlayerById} currentOverall={currentOverall != null && currentOverall <= numTeams * numRounds ? currentOverall : null} />
  </div>
}
