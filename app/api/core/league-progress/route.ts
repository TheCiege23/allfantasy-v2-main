import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { loadLeagueProgress } from '@/lib/core-app/loadLeagueProgress'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({}, { status: 401, headers })
  const ids = [...new Set(request.nextUrl.searchParams.getAll('league'))]
  if (!ids.length || ids.length > 40 || ids.some(id => !id || id.length > 100))
    return NextResponse.json({}, { status: 400, headers })
  try {
    return NextResponse.json({ userId, results: await loadLeagueProgress(userId, ids) }, { headers })
  } catch (error) {
    console.error('[league-progress]', error instanceof Error ? error.name : 'unavailable')
    return NextResponse.json({}, { status: 503, headers })
  }
}
