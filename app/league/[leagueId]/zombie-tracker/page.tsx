import { getServerSession } from 'next-auth'
import { notFound, redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { resolveZombieUniverseAccess } from '@/lib/zombie/zombieUniverseAccess'

export const metadata = { title: 'Zombie Universe Tracker', robots: { index: false, follow: false } }

export default async function ZombieUniverseTrackerPage({ params }: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await params
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) notFound()
  const league = await prisma.zombieLeague.findUnique({ where: { leagueId }, select: { universeId: true, season: true } })
  if (!league?.universeId) notFound()
  const access = await resolveZombieUniverseAccess(league.universeId, session.user.id)
  if (!access.isMember) notFound()
  redirect('/app/zombie-universe/' + encodeURIComponent(league.universeId) + '/standings?season=' + league.season)
}
