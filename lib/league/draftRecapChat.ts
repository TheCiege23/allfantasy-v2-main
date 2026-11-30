import 'server-only'

import { prisma } from '@/lib/prisma'
import { createLeagueChatMessage } from '@/lib/league-chat/LeagueChatMessageService'

/**
 * Post a draft recap to the league chat (owner, 2026-11-30: recaps "should show up in the league chat").
 *
 * Posted as a host announcement from the league owner — the stand-in for an automated post that dues and the
 * guillotine chop already use (lib/dues/duesChat.ts). Keyed on the recap row, so a re-run or a backfill never
 * posts the same recap twice. Fail-soft: a chat outage never undoes the recap.
 */
export function draftRecapChatText(recap: { title: string; summary?: string | null }): string {
  const summary = String(recap.summary ?? '').trim()
  return [`📋 ${recap.title}`, summary, 'The full recap is on the League page, under League story.']
    .filter(Boolean)
    .join('\n\n')
}

export async function postDraftRecapToLeagueChat(
  leagueId: string,
  recap: { id: string; title: string; summary?: string | null },
): Promise<boolean> {
  try {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true } })
    if (!league?.userId) return false
    const row = await createLeagueChatMessage(leagueId, league.userId, draftRecapChatText(recap), {
      type: 'host_announcement',
      idempotencyKey: `draftrecap_${recap.id}`.slice(0, 190),
      metadata: { senderIsHost: true, contentType: 'draft_recap', draftRecapId: recap.id },
    })
    return row != null
  } catch (e) {
    console.warn('[draft recap] league chat post failed', e instanceof Error ? e.message : e)
    return false
  }
}
