import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { DEFAULT_SPORT } from '@/lib/sport-scope'
import { arrayFromUnknown, numberFromUnknown, readLeagueMockPreview, recordFromUnknown, stringFromUnknown } from '@/lib/mock-draft/readLeagueMockPreview'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id

  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { searchParams } = new URL(req.url)
  const leagueId = stringFromUnknown(searchParams?.get('leagueId'))

  if (searchParams.get('view') === 'weekly-boards') {
    if (!leagueId) return NextResponse.json({ error: 'League is required' }, { status: 400 })
    const [{ resolveLeagueMembership }, { EntitlementResolver }, { readWeeklyMockBoards }] = await Promise.all([
      import('@/lib/league-access'), import('@/lib/subscription/EntitlementResolver'), import('@/lib/mock-draft/weeklyBoardStore'),
    ])
    const member = await resolveLeagueMembership(leagueId, userId)
    if (!member.ok) return NextResponse.json({ error: 'League unavailable' }, { status: 404 })
    const paid = await new EntitlementResolver().resolveForUser(userId, 'pro_draft_ai')
    if (!paid.hasAccess) return NextResponse.json({ error: 'AF Pro or AF Supreme required' }, { status: 403 })
    const archive = await readWeeklyMockBoards(leagueId, true)
    return NextResponse.json(archive, { headers: { 'Cache-Control': 'private, no-store' } })
  }

  if (searchParams.get('view') === 'history') {
    if (!leagueId) return NextResponse.json({ status: 'unavailable' }, { status: 400 })
    const { readLeagueMockHistory } = await import('@/lib/mock-draft/historyLoader')
    const history = await readLeagueMockHistory(leagueId, userId, true).catch(() => ({ status: 'unavailable' as const }))
    return history
      ? NextResponse.json(history, { headers: { 'Cache-Control': 'private, no-store' } })
      : NextResponse.json({ status: 'unavailable' }, { status: 404 })
  }

  return readLeagueMockPreview(userId, searchParams)
}

export async function POST(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id

  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => null)
  const rawBody = recordFromUnknown(body)

  if (!rawBody) {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  if (rawBody.intent === 'league-mock-weekly') {
    const leagueId = stringFromUnknown(rawBody.leagueId)
    if (!leagueId || typeof rawBody.enabled !== 'boolean') {
      return NextResponse.json({ error: 'League ID and refresh setting required' }, { status: 400 })
    }
    const { setMockWeeklyRefresh } = await import('@/lib/mock-draft/weeklyRefresh')
    const result = await setMockWeeklyRefresh(leagueId, userId, rawBody.enabled)
    return result.ok
      ? NextResponse.json({ weekly: result.weekly }, { headers: { 'Cache-Control': 'private, no-store' } })
      : NextResponse.json({ error: result.error }, { status: result.status })
  }

  const results = recordFromUnknown(rawBody.results)
  if (!results) {
    return NextResponse.json({ error: 'results object is required' }, { status: 400 })
  }

  const picks = arrayFromUnknown(results.picks)
  if (picks.length === 0) {
    return NextResponse.json({ error: 'results.picks must contain at least one pick' }, { status: 400 })
  }

  const settings = recordFromUnknown(results.settings)
  const draftId = stringFromUnknown(rawBody.draftId)
  const leagueId = stringFromUnknown(rawBody.leagueId)
  const resolvedRounds =
    numberFromUnknown(rawBody.rounds) ??
    numberFromUnknown(settings?.rounds) ??
    picks.reduce<number>(
      (maxRound, entry) => Math.max(maxRound, numberFromUnknown(recordFromUnknown(entry)?.round) ?? 0),
      0,
    ) ??
    15

  const shareId = crypto.randomBytes(8).toString('base64url')
  const metadata: Prisma.InputJsonObject = {
    sport: stringFromUnknown(settings?.sport) ?? DEFAULT_SPORT,
    leagueType: leagueId ? 'league' : 'open',
    draftType: stringFromUnknown(results.draftType) ?? stringFromUnknown(settings?.draftType) ?? 'snake',
    numTeams: numberFromUnknown(settings?.teamCount) ?? 12,
    scoringFormat: stringFromUnknown(settings?.scoring) ?? 'Standard',
    timerSeconds: numberFromUnknown(settings?.speed) ?? 15,
    aiEnabled: true,
    shareVersion: 'sleeper-room-v1',
    ...(leagueId ? { leagueId } : {}),
  }

  const data = {
    leagueId: leagueId ?? undefined,
    userId,
    rounds: Math.max(1, resolvedRounds),
    results: results as Prisma.InputJsonValue,
    shareId,
    metadata,
    status: 'completed',
  } satisfies Prisma.MockDraftUncheckedCreateInput

  const draft = draftId
    ? await prisma.mockDraft.updateMany({
        where: {
          id: draftId,
          userId,
        },
        data,
      }).then(async (result) => {
        if (result.count === 0) return null
        return prisma.mockDraft.findUnique({
          where: { id: draftId },
          select: { id: true, shareId: true },
        })
      })
    : null

  const created =
    draft ??
    (await prisma.mockDraft.create({
      data,
      select: { id: true, shareId: true },
    }))

  return NextResponse.json({
    draftId: created.id,
    shareId: created.shareId,
  })
}

