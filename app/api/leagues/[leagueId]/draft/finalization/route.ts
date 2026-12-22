import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { isCommissioner } from '@/lib/commissioner/permissions'
import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { refuseIfSleeperMirrored } from '@/lib/draft-room/commissionerDraftActions'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { prepareLeague } from '@/lib/live-draft-engine/finalizationJob'
import { nativeBoard } from '@/lib/live-draft-engine/validateFinalBoard'
import { isSeasonTournamentDraft } from '@/lib/tournament/seasonDraftMutationGate'

type Context = { params: Promise<{ leagueId: string }> }

async function serve(req: NextRequest, context: Context, retry: boolean) {
  const { leagueId } = await context.params
  const user = await getServerSession(authOptions)
  const actor = user?.user?.id
  if (!actor || !await canAccessLeagueDraft(leagueId, actor)) return new NextResponse(null, { status: 403 })
  const commissioner = await isCommissioner(leagueId, actor)
  if (retry) {
    if (!commissioner) return new NextResponse(null, { status: 403 })
    const denied = await commissionerAccessResponse(leagueId, actor, 'league')
    if (denied) return denied
    if (await refuseIfSleeperMirrored(leagueId)) return new NextResponse(null, { status: 409 })
  }
  const session = await prisma.draftSession.findFirst({
    where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER, include: { finalization: true },
  })
  if (!session || !session.finalization || !nativeBoard(session) || session.status !== 'completed' ||
      session.id !== req.nextUrl.searchParams.get('sessionId') || await isSeasonTournamentDraft(leagueId)) {
    return new NextResponse(null, { status: 404 })
  }
  const job = retry ? await prepareLeague(leagueId, session.id, actor) : session.finalization
  if (!job) return new NextResponse(null, { status: 409 })
  return NextResponse.json({
    state: job.state, step: job.step, graded: Boolean(job.gradedAt),
    ...(commissioner ? { lastAttempt: job.lastAttempt, issue: job.issue, roster: job.affectedRoster } : {}),
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export function GET(req: NextRequest, context: Context) { return serve(req, context, false) }
export function POST(req: NextRequest, context: Context) { return serve(req, context, true) }
