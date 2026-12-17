/**
 * Post guillotine-related messages to league chat (chop announcement, etc.).
 */

import { createLeagueChatMessage } from '@/lib/league-chat/LeagueChatMessageService'
import { chopAnnouncementText, type ChopLineMargin } from './chopAnnouncement'
import type { ChopClaimRoute } from './chopClaimRoute'

/**
 * ⚠ AUTHORED BY THE LEAGUE OWNER, TAGGED AS A HOST ANNOUNCEMENT. `LeagueChatMessage.userId` must be a
 * real AppUser, and there is no system user — the league owner is the established stand-in
 * (`lib/notifications/outboxRelay.ts`, `lib/league/faqGenerator.ts`, the zombie weekly update). As a
 * plain `text` message it read as the owner typing it; `host_announcement` + `senderIsHost` is how
 * every other automated post in league chat says otherwise.
 *
 * ONE POST PER CHOP (2026-12-02). The message id is the chop's own key — league, season, week and the
 * teams chopped — so a second call for the same chop (a retry, a recovery run) writes nothing, while a
 * chop that was undone and re-run on a different team is announced again.
 */
export function chopAnnouncementKey(args: { leagueId: string; season?: number | null; weekOrPeriod: number; choppedRosterIds: readonly string[] }): string {
  return `guillotine-chop-post:${args.leagueId}:${args.season ?? 'na'}:w${args.weekOrPeriod}:${[...args.choppedRosterIds].sort().join(',')}`
}

export async function postChopToLeagueChat(args: {
  leagueId: string
  weekOrPeriod: number
  choppedRosterIds: string[]
  displayNames: Record<string, string>
  userId: string
  season?: number | null
  /** How close it was (./chopAnnouncement.ts); the post names the margin when given. */
  line?: ChopLineMargin | null
  /** How the players can be had (./chopClaimRoute.ts). Absent = the next waiver run. */
  claim?: ChopClaimRoute | null
}): Promise<void> {
  const { leagueId, weekOrPeriod, choppedRosterIds, displayNames, userId } = args
  const message = chopAnnouncementText(weekOrPeriod, choppedRosterIds.map((id) => displayNames[id] ?? id), args.line, args.claim)
  await createLeagueChatMessage(leagueId, userId, message, {
    type: 'host_announcement',
    idempotencyKey: chopAnnouncementKey(args),
    metadata: {
      senderIsHost: true,
      contentType: 'guillotine_chop',
      guillotineChop: true,
      weekOrPeriod,
      choppedRosterIds,
      ...(args.line ? { chopMargin: Math.round(args.line.margin * 10) / 10, chopLineTeam: args.line.survivorName } : {}),
      chopPageHref: `/league/${leagueId}?tab=guillotine`,
    },
  })
}
