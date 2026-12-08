import type { Prisma } from '@prisma/client'
import { hasAfCommissionerPlan } from '@/lib/entitlements/afCommissionerPlan'

export async function pirateCommissionerPlan(db: Prisma.TransactionClient, userId: string) {
  const account = await db.appUser.findUnique({ where: { id: userId }, select: { email: true, username: true } })
  return hasAfCommissionerPlan({ id: userId, email: account?.email ?? null, username: account?.username ?? null })
}

export async function readPirateCommissionerReport(db: Prisma.TransactionClient, leagueId: string, protectionLimit: number) {
  const season = await db.redraftSeason.findFirst({
    where: { leagueId }, orderBy: { season: 'desc' }, select: { id: true, currentWeek: true },
  })
  if (!season) return { week: null, protectionLimit, teams: [], completed: 0, passed: 0 }
  const [teams, claims] = await Promise.all([
    db.redraftRoster.findMany({
      where: { seasonId: season.id }, select: { id: true, teamName: true, ownerName: true,
        _count: { select: { players: { where: { droppedAt: null } } } },
      },
    }),
    db.pirateClaim.findMany({
      where: { leagueId, seasonId: season.id, status: { in: ['transferred', 'passed'] } },
      select: { status: true, winnerRosterId: true, loserRosterId: true },
    }),
  ])
  const moved = claims.filter((claim) => claim.status === 'transferred')
  return {
    week: Math.max(1, season.currentWeek),
    protectionLimit,
    completed: moved.length,
    passed: claims.length - moved.length,
    teams: teams.map((team) => ({
      id: team.id, name: team.teamName || team.ownerName,
      gained: moved.filter((claim) => claim.winnerRosterId === team.id).length,
      lost: moved.filter((claim) => claim.loserRosterId === team.id).length,
      eligibleAtFullProtection: Math.max(0, team._count.players - protectionLimit),
    })),
  }
}
