import { getServerSession } from 'next-auth'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { canConnectCommissionerDrive, disconnectCommissionerDrive, loadCommissionerDriveConnection } from '@/lib/tournament/commissionerDriveConnection'
import { commissionerDriveConfig, commissionerDriveCookie, commissionerDriveCookiePath, commissionerDriveStart } from '@/lib/tournament/commissionerDriveOAuth'

export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store' }
const tournamentId = z.string().min(1).max(200)

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions)
  const id = tournamentId.safeParse(request.nextUrl.searchParams.get('tournamentId'))
  const config = commissionerDriveConfig()
  if (!config || !session?.user?.id || !id.success || !await canConnectCommissionerDrive(id.data, session.user.id)) {
    return NextResponse.json({ available: false }, { headers })
  }
  const connection = await loadCommissionerDriveConnection(id.data)
  return NextResponse.json({ available: true, connected: !!connection?.refreshTokenEncrypted }, { headers })
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)
  const config = commissionerDriveConfig()
  const origin = request.headers.get('origin')
  if (!config || !session?.user?.id || !request.headers.get('content-type')?.startsWith('application/json') ||
    (origin && origin !== new URL(config.redirectUri).origin)) {
    return NextResponse.json({ error: 'Google Drive connection unavailable.' }, { status: 404, headers })
  }
  const body = z.object({ tournamentId, action: z.enum(['connect', 'disconnect']) }).strict()
    .safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Choose a tournament.' }, { status: 400, headers })
  const userId = session.user.id
  if (!await canConnectCommissionerDrive(body.data.tournamentId, userId)) {
    return NextResponse.json({ error: 'Google Drive connection unavailable.' }, { status: 404, headers })
  }
  if (body.data.action === 'disconnect') {
    const done = await disconnectCommissionerDrive(body.data.tournamentId, userId)
    return done ? NextResponse.json({ connected: false }, { headers })
      : NextResponse.json({ error: 'Google Drive publishing is busy. Try again shortly.' }, { status: 409, headers })
  }
  const flow = commissionerDriveStart(config, userId, body.data.tournamentId)
  const response = NextResponse.json({ url: flow.url }, { headers })
  response.cookies.set(commissionerDriveCookie, flow.stateCookie, {
    httpOnly: true, sameSite: 'lax', secure: new URL(config.redirectUri).protocol === 'https:',
    path: commissionerDriveCookiePath, maxAge: flow.maxAge,
  })
  return response
}
