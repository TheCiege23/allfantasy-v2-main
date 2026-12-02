import 'server-only'

/**
 * #graveyard (lib/league-chat/leagueChatChannels.ts): a Guilly league's chat room for chopped managers. Anyone in
 * the league reads it; only a manager whose team has been chopped (GuillotineRosterState.choppedAt) posts in it.
 * A league that is not a Guilly league has no chopped teams, so nobody can post there.
 */
import { prisma } from '@/lib/prisma'
import { findViewerRosterId } from './guillotineCurrentWeek'

export const GRAVEYARD_POST_REFUSAL = 'Only managers whose team has been chopped post in #graveyard.'

/** Fails closed: any read error means no. */
export async function canPostInGraveyard(leagueId: string, userId: string): Promise<boolean> {
  try {
    const rosterId = await findViewerRosterId(leagueId, userId)
    if (!rosterId) return false
    const state = await prisma.guillotineRosterState.findUnique({ where: { rosterId }, select: { leagueId: true, choppedAt: true } })
    return !!state && state.leagueId === leagueId && state.choppedAt != null
  } catch {
    return false
  }
}
