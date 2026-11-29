import 'server-only'

import { prisma } from '@/lib/prisma'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { draftOrder, draftPickOwner, draftNextPick } from './draftHqState'
import { leagueDisplayName, type SectionState, type UnavailableSection } from './leagueHome'
import { leagueContextFor, type LeagueContext } from './leagueContext'
import { loadDraftAfProjections, type DraftAfProjection } from './draftAfProjections'

/**
 * The per-league draft board — "on the clock: board, queue, recommendations and
 * the pick-trade panel".
 *
 * ── 2026-09-08: THIS WAS `warRoom.ts`, AND THE RENAME IS THE POINT ───────────
 *
 * The War Room is now the season-long Decision OS hub, so a draft grid is a
 * Draft HQ concern in every phase a draft can be in. Nothing about the
 * derivation below changed in the move — only the name and the screen that
 * renders it. The `af-wr-` CSS prefix in `af-war-room.css` is left alone
 * deliberately: renaming forty class names carries real risk and buys a reader
 * nothing the file header does not already say.
 *
 * The board is the real thing here. DraftPick holds every pick made, with its
 * overall number, round, roster and player, so the grid the handoff draws —
 * teams across, rounds down — is rendered from stored picks rather than mocked.
 *
 * ⚠ Pick-in-round is derived from `overall`, NOT from DraftPick.slot. `slot` is
 * the roster's draft slot, so using it collapses every column of a snake draft
 * onto one team. That mistake shipped in Draft HQ's made-pick labels and was
 * caught only because a second, independently computed list disagreed; the same
 * derivation is used here from the start.
 *
 * ⚠ Live state is reported only from what the session actually stores. A draft
 * that is `completed` is not "on the clock", and a countdown is shown only when
 * timerEndAt exists — never invented from a default pick length.
 */

export type BoardCell = {
  originalSlot: number
  ownerName: string | null
  round: number
  pickInRound: number
  overall: number
  label: string
  rosterId: string
  playerName: string | null
  position: string | null
  isYours: boolean
  isOnTheClock: boolean
  /** AllFantasy's own projection for the drafted player — see draftAfProjections.ts. Absent when none. */
  af?: DraftAfProjection
}

export type BoardColumn = {
  slot: number
  rosterId: string
  displayName: string
  isYours: boolean
}

export type DraftBoardData = {
  league: { id: string; name: string; platform: string }
  session: SectionState<{
    status: string
    draftType: string
    rounds: number
    teamCount: number
    picksMade: number
    totalPicks: number
    currentRound: number | null
    currentPickOverall: number | null
  }>
  clock: SectionState<{ endsAt: Date | null; pausedSecondsRemaining: number | null; yoursOnClock: boolean }>
  board: SectionState<{ columns: BoardColumn[]; cells: BoardCell[]; rounds: number; draftType: string; thirdRoundReversal: boolean }>
  bestAvailable: UnavailableSection
  queue: UnavailableSection
  advice: UnavailableSection
}

export async function getDraftBoardData(
  leagueId: string,
  userId: string,
  /**
   * The render's shared league context — see `leagueContext.ts`. Draft HQ runs this beside
   * `getDraftHqData` in one render, so without it the same row and team were read twice more.
   */
  ctx?: LeagueContext | null,
): Promise<DraftBoardData | null> {
  const lc = leagueContextFor(leagueId, userId, ctx)
  const league = await lc.league()
  if (!league) return null

  const base = {
    league: {
      id: league.id,
      name: leagueDisplayName(league.name),
      platform: String(league.platform ?? 'manual').toLowerCase(),
    },
    bestAvailable: {
      available: false as const,
      reason:
        'ranking the best available needs the undrafted player pool scored for this league; no draft recommendation output is stored',
    },
    queue: {
      available: false as const,
      reason: 'the saved queue is not connected to this Draft HQ view; check the draft host for the queue that controls autopick',
    },
    advice: {
      available: false as const,
      reason: 'pick-by-pick advice is not generated for imported drafts',
    },
  }

  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: {
      id: true,
      status: true,
      draftType: true,
      rounds: true,
      teamCount: true,
      slotOrder: true,
      timerEndAt: true,
      pausedRemainingSeconds: true,
      nextOverallPick: true,
      thirdRoundReversal: true,
      reversalRound: true,
      tradedPicks: true,
    },
  })

  if (!session) {
    const none = { available: false as const, reason: 'no draft has been set up for this league' }
    return { ...base, session: none, clock: none, board: none }
  }

  const myTeam = await lc.claimedTeam()
  const myRosterId = myTeam?.externalId != null ? String(myTeam.externalId) : null

  const order = draftOrder(session.slotOrder)

  const picks = await prisma.draftPick.findMany({
    where: { sessionId: session.id },
    orderBy: { overall: 'asc' },
    select: { overall: true, round: true, slot: true, displayName: true, rosterId: true, playerName: true, position: true, playerId: true },
  })
  /* AllFantasy's own projection for every drafted player — one read for the board. */
  const afs = await loadDraftAfProjections({
    leagueId,
    platform: league.platform,
    playerIds: picks.map((p) => p.playerId),
    leagueSettings: league.settings,
    sport: league.sport,
  })

  const totalPicks = session.rounds * session.teamCount
  const picksMade = picks.length
  const nextOverall = draftNextPick(session.status, session.nextOverallPick, totalPicks)
  const currentRound =
    nextOverall != null ? Math.ceil(nextOverall / session.teamCount) : null

  const sessionState: DraftBoardData['session'] = {
    available: true,
    data: {
      status: session.status,
      draftType: session.draftType,
      rounds: session.rounds,
      teamCount: session.teamCount,
      picksMade,
      totalPicks,
      currentRound,
      currentPickOverall: nextOverall,
    },
  }

  // Only a running draft has a clock. A completed one is not "on the clock", and
  // a countdown with no stored timer would be a number we made up.
  const isRunning = session.status === 'in_progress' || session.status === 'paused'
  const onClockRosterId = (() => {
    if (!isRunning || nextOverall == null || order.length === 0) return null
    return draftPickOwner({ overall: nextOverall, teamCount: session.teamCount,
      draftType: session.draftType, thirdRoundReversal: session.thirdRoundReversal, reversalRound: session?.reversalRound ?? null,
      slotOrder: order, tradedPicks: session.tradedPicks })?.rosterId ?? null
  })()

  const clock: DraftBoardData['clock'] = !isRunning
    ? {
        available: false,
        reason:
          session.status === 'completed'
            ? 'this draft is complete — there is no clock'
            : 'this draft has not started, so nobody is on the clock',
      }
    : {
        available: true,
        data: {
          endsAt: session.status === 'paused' ? null : session.timerEndAt,
          pausedSecondsRemaining: session.pausedRemainingSeconds ?? null,
          yoursOnClock: myRosterId != null && onClockRosterId === myRosterId,
        },
      }

  const columns: BoardColumn[] = order
    .slice()
    .sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0))
    .map((o) => ({
      slot: Number(o.slot ?? 0),
      rosterId: String(o.rosterId ?? ''),
      displayName: String(o.displayName ?? `Team ${o.slot ?? '?'}`),
      isYours: myRosterId != null && String(o.rosterId) === myRosterId,
    }))

  const cells: BoardCell[] = picks.map((p) => {
    const pickInRound = p.overall - (p.round - 1) * session.teamCount
    const original = draftPickOwner({ overall: p.overall, teamCount: session.teamCount,
      draftType: session.draftType, thirdRoundReversal: session.thirdRoundReversal, reversalRound: session?.reversalRound ?? null, slotOrder: order })
    return {
      originalSlot: original?.slot ?? p.slot,
      ownerName: p.displayName || order.find((o) => o.rosterId === String(p.rosterId))?.displayName || null,
      round: p.round,
      pickInRound,
      overall: p.overall,
      label: `${p.round}.${String(pickInRound).padStart(2, '0')}`,
      rosterId: String(p.rosterId),
      playerName: p.playerName,
      position: p.position,
      isYours: myRosterId != null && String(p.rosterId) === myRosterId,
      isOnTheClock: false,
      ...(p.playerId && afs.byPlayerId.has(p.playerId) ? { af: afs.byPlayerId.get(p.playerId)! } : {}),
    }
  })

  const board: DraftBoardData['board'] =
    columns.length === 0
      ? { available: false, reason: 'this draft has no order set, so the board cannot be laid out' }
      : { available: true, data: { columns, cells, rounds: session.rounds, draftType: session.draftType,
          thirdRoundReversal: session.thirdRoundReversal } }

  return { ...base, session: sessionState, clock, board }
}
