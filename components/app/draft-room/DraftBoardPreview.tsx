'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { TournamentPickStrip } from './TournamentPickStrip'
import { DraftRoundOneAnnouncementOverlay } from './DraftRoundOneAnnouncementOverlay'
import type { RoundOneAnnouncementQueueItem } from '@/lib/draft-room/resolvePickAnnouncementAssets'
import { DraftBoard } from './DraftBoard'
import type { DraftPickSnapshot, DraftType, SlotOrderEntry, TradedPickRecord } from '@/lib/live-draft-engine/types'
import type { SlotSalary } from '@/lib/draft-room/leagueNote'
import type { TileSignatureChip } from '@/lib/draft-room/leagueSignature'
import type { DraftRoomDisplayPlayerLike } from '@/lib/player-data/adapters/draftRoomDisplayFields'

type DraftBoardPreviewTeam = {
  id: string
  slot: number
  name: string
  avatarUrl?: string | null
  isUser?: boolean
  isCpu?: boolean
  isOrphan?: boolean
}

export type DraftBoardPreviewPick = {
  overall: number
  round: number
  slot: number
  rosterId: string
  originalRosterId?: string | null
  playerName?: string | null
  playerId?: string | null
  position?: string | null
  team?: string | null
  headshotUrl?: string | null
  byeWeek?: number | null
  amount?: number | null
  source?: string
}

type Props = {
  teams: DraftBoardPreviewTeam[]
  picks: DraftBoardPreviewPick[]
  teamCount: number
  rounds: number
  sport: string
  draftType?: DraftType
  thirdRoundReversal?: boolean
  reversalRound?: number | null
  currentOverall?: number | null
  poolPlayerById?: Record<string, DraftRoomDisplayPlayerLike>
  /** Only standalone rooms need their own strip. The main mock shell supplies its own. */
  room?: { id:string; manager?:string|null; mine:boolean }
  orderSourceLabel?: string | null
  /** League mock of a snake salary-cap league: what each slot signs for (same terms as the live room). */
  slotSalaryByOverall?: Record<number, SlotSalary> | null
  /** League mock: each made pick's signature chip (age or class year), as the live board draws it. */
  signatureByOverall?: Record<number, TileSignatureChip> | null
}

/** Display adapter for the mock engines. Pick ownership and turn timing remain with the caller. */
export function DraftBoardPreview({
  room, teams, picks, teamCount, rounds, sport, draftType = 'snake',
  thirdRoundReversal = false, reversalRound = null, currentOverall = null, orderSourceLabel, slotSalaryByOverall = null,
  signatureByOverall = null, poolPlayerById,
}: Props) {
  const slotOrder = useMemo<SlotOrderEntry[]>(() => teams.map((team) => ({
    slot: team.slot, rosterId: team.id, displayName: team.name,
  })), [teams])
  const teamMetaByRoster = useMemo(() => Object.fromEntries(teams.map((team) => [team.id, {
    rosterId: team.id, teamName: team.name, avatarUrl: team.avatarUrl, isOrphan: team.isOrphan,
  }])), [teams])
  const boardPicks = useMemo<DraftPickSnapshot[]>(() => picks
    .filter((pick) => Boolean(pick.playerName?.trim()))
    .map((pick) => ({
      id: `preview-${pick.overall}`, overall: pick.overall, round: pick.round, slot: pick.slot,
      rosterId: pick.rosterId,
      displayName: teams.find((team) => team.id === pick.rosterId)?.name ?? null,
      playerName: pick.playerName!, position: pick.position ?? '', team: pick.team ?? null,
      byeWeek: pick.byeWeek ?? null, playerId: pick.playerId ?? null,
      playerImageUrl: pick.headshotUrl ?? null, amount: pick.amount ?? null,
      tradedPickMeta: pick.originalRosterId && pick.originalRosterId !== pick.rosterId
        ? { originalRosterId: pick.originalRosterId } : null,
      source: pick.source ?? 'mock', pickLabel: `${pick.round}.${String((pick.overall - 1) % teamCount + 1).padStart(2, '0')}`,
      createdAt: '',
    })), [picks, teams, teamCount])
  const tradedPicks = useMemo<TradedPickRecord[]>(() => picks
    .filter((pick) => pick.originalRosterId && pick.originalRosterId !== pick.rosterId)
    .map((pick) => ({
      round: pick.round, originalRosterId: pick.originalRosterId!, newRosterId: pick.rosterId,
      previousOwnerName: teams.find((team) => team.id === pick.originalRosterId)?.name ?? 'Original owner',
      newOwnerName: teams.find((team) => team.id === pick.rosterId)?.name ?? 'New owner',
    })), [picks, teams])

  const [announcement, setAnnouncement] = useState<RoundOneAnnouncementQueueItem[]>([])
  const previous = useRef<{id:string; overall:number} | null>(null)
  const dismiss = useCallback(() => setAnnouncement([]), [])
  const ordered = draftType !== 'auction'
  const roomId = room?.id
  useEffect(() => {
    if (!roomId || !ordered) {
      previous.current = null
      setAnnouncement(items => items.length ? [] : items)
      return
    }
    const last = boardPicks.reduce<DraftPickSnapshot | undefined>((p, next) =>
      !p || next.overall > p.overall ? next : p, undefined)
    const before = previous.current
    previous.current = {id:roomId, overall:last?.overall ?? 0}
    if (!before || before.id !== roomId || !last || last.overall < before.overall) {
      if (before) dismiss()
      return
    }
    if (last.overall === before.overall || last.round !== 1 || last.source === 'keeper') return
    setAnnouncement([{id:last.id, pick:last, headshotUrl:last.playerImageUrl ?? null, teamLogoUrl:null}])
  }, [boardPicks, roomId, ordered, dismiss])

  return <>
    {room && ordered && currentOverall != null && <TournamentPickStrip
      picks={boardPicks} animate={!announcement.length} mine={room.mine}
      turn={{displayName:room.manager, pickLabel: Math.ceil(currentOverall / teamCount)+'.'+String((currentOverall-1)%teamCount+1).padStart(2,'0')}}
    />}
    {room && ordered && <DraftRoundOneAnnouncementOverlay variant="toast"
      sportLabel={sport} queue={announcement} onDismissFront={dismiss}/>}
    <DraftBoard
    picks={boardPicks} slotOrder={slotOrder} tradedPicks={tradedPicks}
    teamCount={teamCount} rounds={rounds} sport={sport} draftType={draftType}
    thirdRoundReversal={thirdRoundReversal || reversalRound != null} reversalRound={reversalRound}
    currentOverallPick={currentOverall}
    currentUserRosterId={teams.find((team) => team.isUser)?.id ?? null}
    aiManagedRosterIds={teams.filter((team) => team.isCpu).map((team) => team.id)}
    teamMetaByRoster={teamMetaByRoster} orderSourceLabel={orderSourceLabel} poolPlayerById={poolPlayerById}
    slotSalaryByOverall={slotSalaryByOverall ?? undefined}
    signatureByOverall={signatureByOverall ?? undefined}
    />
  </>
}
