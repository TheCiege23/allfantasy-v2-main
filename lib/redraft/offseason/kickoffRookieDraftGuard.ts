/**
 * A dynasty season does not start over a traded rookie pick that no draft ever used.
 *
 * 🛑 THE KICKOFF RULE DROPPED TRADED PICKS (dynasty walkthrough, 2026-12-01). `activateDynastyNewSeasonsAtKickoff`
 * starts a dynasty league's next season at its sport's week 1 even with no rookie draft — rightly, so a league whose
 * commissioner never created one is still played. But a future pick only reaches a team through a rookie draft
 * (`consumeNativeFuturePicksForDraft`); once the season started, the horizon moved on a year and every pick traded
 * for that draft was simply gone, with the manager who paid for it told nothing.
 *
 * So when a season reaches kickoff with no rookie draft AND some team holds another team's pick for that year, the
 * draft is created then — exactly as the button does — and, like any open draft, it holds the season until it is
 * run — for two days, after which the roller finishes it by Auto-pick (finishRookieDraftAtKickoff.ts). The
 * commissioner is told. A league with no traded pick for that year starts on time, as before. Once per
 * season: a draft the commissioner deletes is not re-created, and the season then starts as it always did.
 *
 * Free leagues also open their rookie draft automatically from 2026-12-03 (rookieDraftCalendar.ts), so this is the
 * net under a commissioner who switched that off and never created one.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'

/** `League.lifecycleMetadata` key: the season a kickoff created a rookie draft for. */
export const ROOKIE_DRAFT_KICKOFF_CREATED_METADATA_KEY = 'rookieDraftCreatedAtKickoff'

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export function kickoffDraftCreatedFor(lifecycleMetadata: unknown, seasonId: string): boolean {
  return record(record(lifecycleMetadata)[ROOKIE_DRAFT_KICKOFF_CREATED_METADATA_KEY]).seasonId === seasonId
}

/** Picks for `season`'s rookie draft held by a team other than the one they started with. */
export async function tradedRookiePickCount(leagueId: string, season: number): Promise<number> {
  const rows = await prisma.futureDraftPick.findMany({
    where: { leagueId, pickSeason: season, status: 'active' },
    select: { originalRosterId: true, currentOwnerId: true },
  })
  return rows.filter((r) => r.currentOwnerId && r.currentOwnerId !== r.originalRosterId).length
}

export type KickoffDraftGuardResult =
  | { action: 'none'; reason: 'no_traded_picks' | 'already_created_once' }
  | { action: 'created'; sessionId: string; tradedPicks: number }
  | { action: 'failed'; code: string }

/**
 * Called for a season at kickoff that has no rookie draft. Creates one when a traded pick for it exists; the caller
 * then holds the season (an open draft holds it) instead of starting it. Never throws.
 */
export async function createRookieDraftForTradedPicksAtKickoff(input: {
  leagueId: string
  season: { id: string; season: number }
  actorUserId: string
  now: Date
}): Promise<KickoffDraftGuardResult> {
  const league = await prisma.league.findUnique({
    where: { id: input.leagueId },
    select: { lifecycleMetadata: true, userId: true, name: true },
  })
  if (league && kickoffDraftCreatedFor(league.lifecycleMetadata, input.season.id)) return { action: 'none', reason: 'already_created_once' }
  const traded = await tradedRookiePickCount(input.leagueId, input.season.season)
  if (traded === 0) return { action: 'none', reason: 'no_traded_picks' }

  const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
  const created = await createNextLeagueDraft(input.leagueId, input.actorUserId)
  if (!created.ok) return { action: 'failed', code: created.code }

  // Re-read: `createNextLeagueDraft` has just written the lifecycle metadata.
  const fresh = await prisma.league.findUnique({ where: { id: input.leagueId }, select: { lifecycleMetadata: true } })
  await prisma.league.update({
    where: { id: input.leagueId },
    data: {
      lifecycleMetadata: {
        ...record(fresh?.lifecycleMetadata),
        [ROOKIE_DRAFT_KICKOFF_CREATED_METADATA_KEY]: {
          seasonId: input.season.id,
          season: input.season.season,
          sessionId: created.sessionId,
          tradedPicks: traded,
          createdAt: input.now.toISOString(),
        },
      } as Prisma.InputJsonValue,
    },
  })

  if (league?.userId) {
    const name = league.name?.trim() || 'your league'
    await dispatchNotification({
      userIds: [league.userId],
      category: 'commissioner_alerts',
      type: 'rookie_draft_created_at_kickoff',
      title: `${name}: the ${input.season.season} rookie draft is open. Run it to start the season`,
      body:
        `The season reached week 1 with no rookie draft, and ${traded} traded pick${traded === 1 ? '' : 's'} for it would have been lost. ` +
        'AllFantasy opened the draft so they count. The season starts once the draft is done. ' +
        'If it is not run within 2 days, Auto-pick completes it so the season is not held up.',
      actionHref: `/league/${input.leagueId}?tab=draft`,
      actionLabel: 'Open the draft',
      leagueId: input.leagueId,
      meta: { seasonId: input.season.id, season: input.season.season, sessionId: created.sessionId },
      severity: 'high',
      dedupePrefix: `rookie_draft_created_at_kickoff:${input.season.id}`,
    }).catch(() => {})
  }
  return { action: 'created', sessionId: created.sessionId, tradedPicks: traded }
}
