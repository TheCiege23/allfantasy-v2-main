import { getServerSession } from 'next-auth'
import { NextRequest, NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import { canConnectCommissionerDrive, saveCommissionerDriveConnection } from '@/lib/tournament/commissionerDriveConnection'
import {
  commissionerDriveConfig, commissionerDriveCookie, commissionerDriveCookiePath,
  completeCommissionerDriveConsent, readCommissionerDriveState,
} from '@/lib/tournament/commissionerDriveOAuth'

export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: NextRequest) {
  const config = commissionerDriveConfig()
  const session = await getServerSession(authOptions)
  if (!config || !session?.user?.id) {
    return NextResponse.json({ error: 'Sign in and restart Google Drive connection.' }, { status: 401, headers })
  }
  const userId = session.user.id
  const params = request.nextUrl.searchParams
  const state = readCommissionerDriveState(request.cookies.get(commissionerDriveCookie)?.value, params.get('state'), userId)
  if (!state || !await canConnectCommissionerDrive(state.tournamentId, userId)) {
    return NextResponse.json({ error: 'Google Drive authorization expired. Restart from the Commissioner Hub.' }, { status: 400, headers })
  }
  const { tournamentId } = state
  const { redirectUri } = config
  function finish(status: 'connected' | 'cancelled' | 'retry') {
    const destination = new URL('/tournament-hub/' + encodeURIComponent(tournamentId), redirectUri)
    destination.searchParams.set('drive', status)
    destination.hash = 'standings-report-archive'
    const response = NextResponse.redirect(destination, { status: 303, headers })
    response.cookies.set(commissionerDriveCookie, '', { path: commissionerDriveCookiePath,
      httpOnly: true, sameSite: 'lax', secure: destination.protocol === 'https:', maxAge: 0 })
    return response
  }
  const code = params.get('code')
  if (params.get('error') === 'access_denied') return finish('cancelled')
  if (!code) return finish('retry')
  try {
    const grant = await completeCommissionerDriveConsent(config, code, state.verifier)
    const saved = await saveCommissionerDriveConnection(tournamentId, userId, grant.permissionId, grant.refreshToken)
    return finish(saved ? 'connected' : 'retry')
  } catch {
    return finish('retry')
  }
}
