import { getServerSession } from 'next-auth'
import { NextRequest, NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import { openManagedSeasonSheet } from '@/lib/tournament/seasonManagedSheets'
import { seasonReportWindow } from '@/lib/tournament/seasonReportAccess'

export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store' }

export async function POST(request: NextRequest, { params }: { params: Promise<{ tournamentId: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'Sign in required.' }, { status: 401, headers })
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return NextResponse.json({ error: 'Choose a scoring week.' }, { status: 400, headers })
  }
  const window = seasonReportWindow.safeParse(await request.json().catch(() => null))
  if (!window.success) return NextResponse.json({ error: 'Choose a scoring week.' }, { status: 400, headers })
  const { tournamentId } = await params
  try {
    const result = await openManagedSeasonSheet(tournamentId, session.user.id, window.data)
    return result.status === 200 ? NextResponse.json({ url: result.url }, { headers })
      : NextResponse.json({ error: result.error }, { status: result.status, headers })
  } catch {
    return NextResponse.json({ error: 'Google Sheets is temporarily unavailable. Your standings are available here.' }, { status: 503, headers })
  }
}
