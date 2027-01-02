import 'server-only'

import { prisma } from '@/lib/prisma'
import { createLeagueChatMessage } from '@/lib/league-chat/LeagueChatMessageService'
import { duesPaidChatText, readDuesConfig } from '@/lib/dues/duesTracker'

/**
 * Tell the league chat that dues landed (owner, 2026-11-28). Called after a payment is RECORDED — the commissioner
 * marking a team paid, or a LeagueSafe notice marking it — never on a manager's own "I paid" claim.
 *
 * Posted as a host announcement from the league owner, the established stand-in for an automated post
 * (lib/guillotine/guillotineChat.ts). Fail-soft: a chat outage must never undo or block the payment record.
 */
export async function postDuesPaidToLeagueChat(leagueId: string, teamIds: string[], via: 'leaguesafe' | 'commissioner'): Promise<void> {
  if (teamIds.length === 0) return
  try {
    const league = await prisma.league.findUnique({
      where: { id: leagueId },
      select: { userId: true, season: true, settings: true, teams: { select: { id: true, teamName: true, ownerName: true } } },
    })
    if (!league?.userId) return
    const config = readDuesConfig(((league.settings as Record<string, unknown>) ?? {}).dues_tracker, league.season)
    const names = teamIds
      .map((id) => league.teams.find((t) => t.id === id))
      .map((t) => t?.teamName || t?.ownerName || null)
      .filter((n): n is string => Boolean(n))
    if (names.length === 0) return
    const paid = config.entries.filter((e) => e.paid).length
    await createLeagueChatMessage(leagueId, league.userId, duesPaidChatText(names, paid, league.teams.length, via), {
      type: 'host_announcement',
      metadata: { senderIsHost: true, contentType: 'dues_paid', teamIds, via },
    })
  } catch (e) {
    console.warn('[dues] league chat post failed', e instanceof Error ? e.message : e)
  }
}
