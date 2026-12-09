import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { resolveZombieUniverseAccess } from '@/lib/zombie/zombieUniverseAccess'

export const dynamic = 'force-dynamic'
type RouteContext = { params: Promise<{ universeId: string }> }
const kind = 'tracker_notes'

async function getTracker(req: Request, { params }: RouteContext) {
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id
  if (!userId) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const { universeId } = await params
  const access = await resolveZombieUniverseAccess(universeId, userId)
  if (!access.isMember) return { error: NextResponse.json({ error: 'Tracker not found' }, { status: 404 }) }
  const seasonParam = new URL(req.url).searchParams.get('season')
  if (seasonParam != null && !/^\d{4}$/.test(seasonParam)) {
    return { error: NextResponse.json({ error: 'Choose a valid season.' }, { status: 400 }) }
  }
  const league = await prisma.zombieLeague.findFirst({
    where: { universeId, ...(seasonParam == null ? {} : { season: Number(seasonParam) }) },
    orderBy: { season: 'desc' }, select: { season: true },
  })
  if (!league) return { error: NextResponse.json({ error: 'No leagues found for this season.' }, { status: 404 }) }
  return { userId, canEdit: access.isOwner, season: league.season, universeId, scope: 'u:' + universeId, id: 'u:' + universeId + ':' + league.season + ':' + kind }
}

export async function GET(req: Request, context: RouteContext) {
  const tracker = await getTracker(req, context)
  if (tracker.error) return tracker.error
  const [record, leagues] = await Promise.all([
    prisma.zombieOperationsRecord.findUnique({ where: { id: tracker.id } }),
    prisma.zombieLeague.findMany({ where: { universeId: tracker.universeId, season: tracker.season },
      select: { name: true, leagueId: true, hordeTakeoverWeek: true }, orderBy: { orderInLevel: 'asc' } }),
  ])
  const payload = record?.payload as { note?: string } | null
  return NextResponse.json({ season: tracker.season, canEdit: tracker.canEdit, note: payload?.note ?? '', leagues })
}

export async function PUT(req: Request, context: RouteContext) {
  const tracker = await getTracker(req, context)
  if (tracker.error) return tracker.error
  if (!tracker.canEdit) return NextResponse.json({ error: 'Only the Universe commissioner can edit this tracker.' }, { status: 403 })
  const body = await req.json().catch(() => null)
  if (typeof body?.note !== 'string' || body.note.length > 500) {
    return NextResponse.json({ error: 'Enter a note of up to 500 characters.' }, { status: 400 })
  }
  const payload = { note: body.note.trim() }
  await prisma.zombieOperationsRecord.upsert({
    where: { id: tracker.id },
    create: { id: tracker.id, scope: tracker.scope, season: tracker.season, kind, actorUserId: tracker.userId, payload },
    update: { actorUserId: tracker.userId, payload },
  })
  return NextResponse.json({ note: payload.note })
}
