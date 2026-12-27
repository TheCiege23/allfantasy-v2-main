/**
 * After a draft that opened another one: put its players on their teams now, without starting the season.
 *
 *   a startup's first draft      its players join the league rosters; the season is built when the second draft ends
 *   a year-two rookie draft      the season already exists, so the rookies join it too. The devy draft that follows
 *                                (./yearlyCollegeDraft.ts) can be weeks away, and until then a rookie can be traded or
 *                                dropped like anyone else.
 */
import { prisma } from '@/lib/prisma'
import { describeRookieDraftStart } from '@/lib/dynasty-core/rookieDraftCalendar'
import { readYearlyCollegeDraftOpened, yearlyCollegeDraftName, type YearlyCollegeDraftOpened } from './yearlyCollegeDraft'

export async function placeBoardBeforeNextDraft(leagueId: string, sessionId: string): Promise<void> {
  const { finalizeRosterAssignments } = await import('@/lib/live-draft-engine/RosterAssignmentService')
  await finalizeRosterAssignments(leagueId, sessionId)

  // The draft is over whatever happens below: a rookie missed here is placed when the devy draft ends.
  try {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { lifecycleMetadata: true } })
    const opened = readYearlyCollegeDraftOpened(league?.lifecycleMetadata)
    const next = opened ? await prisma.draftSession.findUnique({ where: { id: opened.sessionId }, select: { createdAt: true, status: true } }) : null
    const board = next ? await prisma.draftSession.findUnique({ where: { id: sessionId }, select: { createdAt: true } }) : null
    if (!opened || !next || !board || next.status === 'completed' || next.createdAt < board.createdAt) return
    const { syncCompletedDraftToRedraftSeason } = await import('@/lib/redraft/finalizeDraftToRedraftSeason')
    await syncCompletedDraftToRedraftSeason(leagueId, undefined, { boardOnly: sessionId })
    await announceYearlyCollegeDraft(leagueId, opened, league?.lifecycleMetadata)
  } catch (error) {
    console.error('[draft] rookies not placed before the yearly college draft', { leagueId, sessionId, error: error instanceof Error ? error.message : String(error) })
  }
}

async function announceYearlyCollegeDraft(leagueId: string, opened: YearlyCollegeDraftOpened, lifecycleMetadata: unknown): Promise<void> {
  // Week 1 is here and Auto-pick is finishing this season's drafts: members are told that instead.
  const { finishingSeasonAtKickoff } = await import('@/lib/redraft/offseason/finishRookieDraftAtKickoff')
  if (finishingSeasonAtKickoff(lifecycleMetadata, opened.seasonId)) return
  const name = yearlyCollegeDraftName(opened.format)
  const { publishLeagueFanoutEvent } = await import('@/lib/league-events/publisher')
  await publishLeagueFanoutEvent({
    leagueId,
    eventType: 'yearly_college_draft_opened',
    title: `The ${opened.season} ${name} is open`,
    message:
      `The rookie draft is done, so the ${opened.season} ${name} is next: ${opened.rounds} ${opened.rounds === 1 ? 'round' : 'rounds'} of college players, in the same order. ` +
      `${opened.startsAt ? `It starts by itself on ${describeRookieDraftStart(new Date(opened.startsAt))}.` : 'Your commissioner will start it.'} ` +
      'If it is not finished when week 1 starts, Auto-pick completes it so the season starts on time.',
    category: 'league_announcements',
    visibility: 'all_members',
    meta: { seasonId: opened.seasonId, draftSessionId: opened.sessionId },
    dedupeKey: `yearly-college-draft-open:${opened.sessionId}`,
    actionHref: `/league/${leagueId}/draft`,
    actionLabel: 'Open draft room',
  })
}
