import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { CURRENT_TEAMS } from '@/lib/leagues/leagueTeamLifecycle'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { SLEEPER_MIRRORED_DRAFT_CODE, SLEEPER_MIRRORED_DRAFT_ERROR } from '@/lib/draft-room/commissionerDraftActions'
import { buildRosterIdResolver } from '@/lib/league/league-settings-draft-sync'
import { getDraftOrderModeAndLotteryConfig, setDraftOrderModeAndLotteryConfig } from '@/lib/draft-lottery/lotteryConfigStorage'
import {
  draftOrderCanChange, isSameSetOfTeams, manualOrderChatMessage, readSeats, seatTeamsByHand, type SeatEntry,
} from '@/lib/draft-order/manualDraftOrder'

export type SaveManualOrderResult =
  | { ok: true; changed: boolean; seats: SeatEntry[]; chatMessage: string }
  | { ok: false; status: 400 | 404 | 409; error: string; code: string }

const refuse = (status: 400 | 404 | 409, code: string, error: string): SaveManualOrderResult => ({ ok: false, status, code, error })

/**
 * Save the draft order a commissioner set by hand: onto the draft board, and into `LeagueSettings.draftOrderSlots` so
 * a board built later keeps it. The caller has checked that the viewer runs the league.
 *
 * Both are written together. The board write is refused if the draft moved in the meantime, so an order can never land
 * on a draft that has just started.
 */
export async function saveManualDraftOrder(leagueId: string, userId: string, teamIds: readonly string[]): Promise<SaveManualOrderResult> {
  const [league, settings, session, teams, rosters] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { leagueSize: true } }),
    prisma.leagueSettings.findUnique({ where: { leagueId }, select: { draftOrderLocked: true } }),
    prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: { id: true, status: true, version: true, teamCount: true, slotOrder: true, sleeperDraftId: true },
    }),
    // A departed franchise is not given a draft slot.
    prisma.leagueTeam.findMany({
      where: { leagueId, ...CURRENT_TEAMS },
      select: { id: true, externalId: true, claimedByUserId: true, platformUserId: true, teamName: true, ownerName: true, avatarUrl: true },
    }),
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } }),
  ])
  if (!league) return refuse(404, 'LEAGUE_NOT_FOUND', 'League not found')
  if (settings?.draftOrderLocked) return refuse(409, 'DRAFT_ORDER_LOCKED', 'The draft order is locked.')
  // Sleeper rewrites a mirrored draft's order on every sync; an order set here would be undone.
  if (session?.sleeperDraftId) return refuse(409, SLEEPER_MIRRORED_DRAFT_CODE, SLEEPER_MIRRORED_DRAFT_ERROR)
  if (!draftOrderCanChange(session?.status)) {
    return refuse(409, 'DRAFT_STARTED', 'The draft has already started; its order can no longer change.')
  }
  if (!isSameSetOfTeams(teamIds, teams.map((t) => t.id))) {
    return refuse(409, 'TEAMS_CHANGED', 'The teams in this league have changed. Reload the page and set the order again.')
  }

  const rosterOf = buildRosterIdResolver(rosters, teams)
  const byId = new Map(teams.map((t) => [t.id, t]))
  const ordered = teamIds.map((id, i) => {
    const team = byId.get(id)!
    const name = team.teamName?.trim() || team.ownerName?.trim() || `Team ${i + 1}`
    return { team, name, rosterId: rosterOf(id) }
  })
  const unseated = ordered.find((t) => !t.rosterId)
  if (unseated) return refuse(409, 'TEAM_HAS_NO_ROSTER', `${unseated.name} has no roster in this league yet, so it can't be given a place in the draft.`)
  const seated = ordered.map((t) => ({ rosterId: t.rosterId!, displayName: t.team.ownerName?.trim() || t.name }))

  const teamCount = session?.teamCount ?? league.leagueSize ?? teams.length
  const seats = seatTeamsByHand(session?.slotOrder, teamCount, seated)
  if (!seats) return refuse(409, 'TOO_MANY_TEAMS', `This draft has ${teamCount} places and the league has ${teams.length} teams. Change the number of teams first.`)

  const slotOf = new Map(seats.map((s) => [s.rosterId, s.slot]))
  const slots = ordered.map((t) => ({ slot: slotOf.get(t.rosterId!)!, ownerId: t.team.id, ownerName: t.name, avatarUrl: t.team.avatarUrl ?? null }))
  const nameByRoster = new Map(ordered.map((t) => [t.rosterId!, t.name]))
  const before = readSeats(session?.slotOrder)
  const changed = !session || before.length !== seats.length || before.some((s, i) => s.rosterId !== seats[i]!.rosterId)

  const saved = { draftOrderMethod: 'manual', draftOrderSlots: slots as unknown as Prisma.InputJsonValue, updatedBy: userId }
  const written = await prisma.$transaction(async (tx) => {
    if (session && changed) {
      const { count } = await tx.draftSession.updateMany({
        where: { id: session.id, version: session.version, status: session.status },
        data: { slotOrder: seats as unknown as Prisma.InputJsonValue, version: { increment: 1 }, updatedAt: new Date() },
      })
      if (count === 0) return false
    }
    await tx.leagueSettings.upsert({ where: { leagueId }, create: { leagueId, ...saved }, update: saved })
    return true
  })
  if (!written) return refuse(409, 'DRAFT_CHANGED', 'The draft changed while you were saving. Reload the page and try again.')

  // With the lottery left on, the room opened on the lottery before the draft, and running it replaced this order.
  const { draftOrderMode } = await getDraftOrderModeAndLotteryConfig(leagueId)
  if (draftOrderMode === 'weighted_lottery') await setDraftOrderModeAndLotteryConfig(leagueId, { draftOrderMode: 'manual' })

  return { ok: true, changed, seats, chatMessage: manualOrderChatMessage(seats, (id) => nameByRoster.get(id) ?? null) }
}
