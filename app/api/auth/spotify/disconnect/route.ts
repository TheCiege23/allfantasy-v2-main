import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { memberHasPassword, PASSWORD_STATE_SELECT } from '@/lib/auth/memberPassword'

export const dynamic = 'force-dynamic'

export async function POST() {
  const session = (await getServerSession(authOptions as never)) as {
    user?: { id?: string }
  } | null

  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  /*
   * 🛑 THIS DISCONNECT REMOVES A WAY TO SIGN IN, AND IT HAD NO LOCKOUT GUARD. The `spotify`
   * AuthAccount is both the music token store and what "Sign in with Spotify" resolves to, and it is
   * deleted below. The guarded route for sign-in methods (/api/user/connected-accounts/[providerId])
   * refuses to remove an account's last way in; this one removed it in a single request. And a
   * Spotify sign-in cannot simply be redone afterwards: Spotify does not assert a verified email, so
   * with the link gone the next "Sign in with Spotify" is refused as an unverified match.
   *
   * Refused when Spotify is the only sign-in method and no password is set. A failed read refuses
   * too — it must not be read as "safe to remove".
   */
  let lockoutRisk = false
  try {
    const [accounts, user] = await Promise.all([
      prisma.authAccount.findMany({ where: { userId: session.user.id }, select: { provider: true } }),
      prisma.appUser.findUnique({ where: { id: session.user.id }, select: PASSWORD_STATE_SELECT }),
    ])
    const signsInWithSpotify = accounts.some((account) => account.provider === 'spotify')
    const hasOtherSignIn = accounts.some((account) => account.provider !== 'spotify')
    lockoutRisk = signsInWithSpotify && !hasOtherSignIn && !memberHasPassword(user)
  } catch {
    return NextResponse.json({ error: 'UNAVAILABLE' }, { status: 503 })
  }
  if (lockoutRisk) {
    return NextResponse.json(
      { error: 'LOCKOUT_RISK', message: 'Add another sign-in method or a password before disconnecting Spotify.' },
      { status: 409 },
    )
  }

  await prisma.userProfile.updateMany({
    where: { userId: session.user.id },
    data: {
      spotifyAccessToken: null,
      spotifyRefreshToken: null,
      spotifyExpiresAt: null,
      spotifyDisplayName: null,
      spotifyConnectedAt: null,
    },
  })

  await prisma.authAccount.deleteMany({
    where: {
      userId: session.user.id,
      provider: 'spotify',
    },
  })

  return NextResponse.json({ ok: true })
}
