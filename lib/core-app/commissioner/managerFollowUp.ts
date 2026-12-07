import 'server-only'
import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { MANAGER_CONTACT_ACTION, type ManagerFollowUpPolicy } from '@/lib/commissioner-hub/followUpPolicy'
import { object } from './parityWorkflow'
import { readActivityCalendar } from './activityCalendarReads'

export async function saveFollowUpPolicy(leagueId: string, userId: string, policy: ManagerFollowUpPolicy) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const league = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    if (!league) return false
    await tx.league.update({ where: { id: leagueId }, data: {
      settings: { ...object(league.settings), commissionerManagerFollowUp: policy } as import('@prisma/client').Prisma.InputJsonObject,
    } })
    await tx.leagueAuditLog.create({ data: { leagueId, userId, actionType: 'commissioner_follow_up_policy', entityType: 'league', entityId: leagueId, afterState: policy } })
    return true
  })
}

export async function recordManagerContact(leagueId: string, userId: string, teamId: string, now = new Date()) {
  const calendar = await readActivityCalendar(leagueId, now)
  const row = calendar?.rows.find((team) => team.id === teamId)
  if (!row?.followUp) return false
  const team = await prisma.leagueTeam.findFirst({
    where: { leagueId, id: teamId, isOrphan: false, role: { not: 'viewer' } },
    select: { platformUserId: true, claimedByUserId: true },
  })
  const manager = team?.claimedByUserId ?? team?.platformUserId
  if (!manager) return false
  const id = 'manager-contact-' + createHash('sha256').update([leagueId, teamId, manager, now.toISOString().slice(0, 10)].join(':')).digest('hex')
  await prisma.leagueAuditLog.createMany({ skipDuplicates: true, data: [{
    id, leagueId, userId, entityType: 'league_team', entityId: teamId, actionType: MANAGER_CONTACT_ACTION,
    afterState: { manager, day: now.toISOString() }, createdAt: now,
  }] })
  return true
}
