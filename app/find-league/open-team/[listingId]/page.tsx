import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { OpenTeamDetails, OpenTeamOutcome } from '@/components/find-league/OpenTeamsFinder'
import { getOrphanAdoptionRequests } from '@/lib/orphan-marketplace'
import { getPublicOpenTeam } from '@/lib/orphan-marketplace/openTeamListings'
import { commissionerAccess } from '@/lib/league/commissionerAccess'
import { managedRosterWhere } from '@/lib/league/rosterManager'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { isOpenTeamListingId } from '@/lib/orphan-marketplace/publicOpenTeam'
import { prisma } from '@/lib/prisma'
import '../../open-team-layout.css'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Open team · AllFantasy',
  description: 'Review an open fantasy team and its league before requesting a seat.',
  robots: { index: false },
}

export default async function OpenTeamPage({ params }: { params: Promise<{ listingId: string }> }) {
  const { listingId } = await params
  const [team, session] = await Promise.all([getPublicOpenTeam(listingId), getServerSession(authOptions)])
  const userId = session?.user?.id
  if (!team) {
    const assigned = userId && isOpenTeamListingId(listingId) ? await getAssignedTeam(listingId, userId) : null
    return <OpenTeamOutcome assigned={assigned} />
  }
  const viewer = !userId ? 'guest' : await getViewer(team.leagueId, userId)
  const requests = getOrphanAdoptionRequests(typeof viewer === 'object' ? viewer.settings : null)
  const request = requests.findLast(item => item.userId === userId && item.rosterId === team.rosterId)
  return <OpenTeamDetails team={team} viewer={typeof viewer === 'object' ? viewer.role : viewer} requestStatus={request?.status} />
}

async function getAssignedTeam(listingId: string, userId: string) {
  const listing = await prisma.findLeagueListing.findUnique({
    where: { id: listingId, isActive: false },
    select: {
      rosterId: true,
      league: { select: { id: true, name: true, settings: true, platform: true, lifecycleState: true } },
    },
  })
  if (!listing || listing.league.lifecycleState === 'archived') return null
  const { league, rosterId } = listing
  const request = getOrphanAdoptionRequests(league.settings)
    .findLast(item => item.userId === userId && item.rosterId === rosterId)
  if (request?.status !== 'approved') return null

  const roster = await prisma.roster.findFirst({
    where: { ...managedRosterWhere(league.id, userId), id: rosterId },
    select: { id: true },
  })
  if (!roster) return null

  return {
    leagueId: league.id,
    leagueName: league.name ?? '',
    needsHostSteps: !isNativePlatform(league.platform),
  }
}

async function getViewer(leagueId: string, userId: string) {
  const [commissioner, league] = await Promise.all([
    commissionerAccess(leagueId, userId, 'league'),
    prisma.league.findUnique({ where: { id: leagueId }, select: {
      settings: true,
      rosters: { where: managedRosterWhere(leagueId, userId), select: { id: true }, take: 1 },
      teams: { where: { claimedByUserId: userId, lifecycleState: { not: 'ARCHIVED' }, role: { not: 'viewer' } }, select: { id: true }, take: 1 },
    } }),
  ])
  const role = commissioner.ok ? 'commissioner' : league?.rosters.length || league?.teams.length ? 'manager' : 'applicant'
  return { role, settings: league?.settings } as const
}
