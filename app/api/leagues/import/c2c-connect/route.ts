import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { linkHalves } from '@/lib/league/collegePro/linkHalves'

export const dynamic = 'force-dynamic'

async function signedInUser() {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  return session?.user?.id
}

export async function GET() {
  const userId = await signedInUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const imports = await prisma.league.findMany({
    where: { userId, platform: { in: ['fantrax', 'sleeper'] }, sport: { in: ['NFL', 'NCAAF', 'NBA', 'NCAAB'] } },
    select: { id: true, name: true, platform: true, sport: true, season: true, leagueSize: true },
    orderBy: [{ season: 'desc' }, { name: 'asc' }, { id: 'asc' }],
  })
  return NextResponse.json({ imports })
}

export async function POST(request: Request) {
  const userId = await signedInUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const input = await request.json().catch(() => null)
  const proId = typeof input?.proId === 'string' ? input.proId.trim() : ''
  const collegeId = typeof input?.collegeId === 'string' ? input.collegeId.trim() : ''
  if (!proId || !collegeId || proId === collegeId) return NextResponse.json({ error: 'Choose one Pro and one College import.' }, { status: 400 })
  const ownership = await prisma.league.count({ where: { id: { in: [proId, collegeId] }, userId } })
  if (ownership !== 2) return NextResponse.json({ error: 'Choose two leagues you imported.' }, { status: 403 })
  const result = await linkHalves({ leagueId: proId, otherLeagueId: collegeId, userId })
  return NextResponse.json(result, { status: result.ok ? 200 : 409 })
}
