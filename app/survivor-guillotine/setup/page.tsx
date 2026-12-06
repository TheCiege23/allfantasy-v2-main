import { getServerSession } from 'next-auth'
import { notFound } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { resolveLeagueAccess } from '@/lib/league-access'
import { prisma } from '@/lib/prisma'
import { canCreateSurvivorInRelease, isSurvivorReleaseRestricted } from '@/lib/survivor/reservedRelease'
import type { Metadata } from 'next'
import { SurvivorGuillotineSetup } from '@/components/survivor-guillotine/SurvivorGuillotineSetup'

export const metadata: Metadata = { title: 'Survivor Guilly Setup | AllFantasy' }

export default async function SurvivorGuillotineSetupPage({
  searchParams,
}: { searchParams: Promise<{ leagueId?: string | string[] }> }) {
  if (isSurvivorReleaseRestricted()) {
    const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
    const userId = session?.user?.id
    if (!canCreateSurvivorInRelease(userId)) {
      const { leagueId } = await searchParams
      if (!userId || typeof leagueId !== 'string') notFound()
      const access = await resolveLeagueAccess(leagueId, userId)
      if (!access?.isCommissioner || !await prisma.survivorGuillotineLeague.findUnique({
        where: { leagueId }, select: { leagueId: true },
      })) notFound()
    }
  }
  return <SurvivorGuillotineSetup />
}
