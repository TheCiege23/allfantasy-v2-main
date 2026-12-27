import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { C2CPageFrame } from '@/app/c2c/components/C2CPageFrame'
import { authOptions } from '@/lib/auth'
import { isImportedPlatform } from '@/lib/league/isNativeLeague'
import { prisma } from '@/lib/prisma'
import { C2CMatchupClient } from './C2CMatchupClient'

export const dynamic = 'force-dynamic'

/**
 * True when this screen can show the league's game. It reads AllFantasy's own matchup table, which an imported
 * league never fills, and the scores of the old C2C setup, which a league made in the create wizard does not have.
 */
async function screenHasTheGame(leagueId: string): Promise<boolean> {
  const [league, oldSetup] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true } }),
    prisma.c2CLeague.findUnique({ where: { leagueId }, select: { id: true } }),
  ])
  return oldSetup != null && !isImportedPlatform(league?.platform)
}

export default async function C2CMatchupPage({ params }: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await params
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  if (!session?.user?.id) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/c2c/${leagueId}/matchup`)}`)
  }
  // Every other league's game is on its own Matchup tab.
  if (!(await screenHasTheGame(leagueId))) redirect(`/league/${encodeURIComponent(leagueId)}?view=matchups`)

  return (
    <C2CPageFrame leagueId={leagueId} title="C2C matchup">
      <C2CMatchupClient leagueId={leagueId} userId={session.user.id} />
    </C2CPageFrame>
  )
}
