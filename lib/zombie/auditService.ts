import { prisma } from '@/lib/prisma'
import type { Prisma, ZombieAuditEntry } from '@prisma/client'
import { LEAGUE_SCOPED_LOG_EVENTS, mergeAuditRows, type AuditNames, type AuditPanelRow } from './auditLogRows'

export type ZombieAuditCreate = Omit<Prisma.ZombieAuditEntryUncheckedCreateInput, 'id' | 'zombieLeagueId'>

/**
 * Persist a universal audit row. Always await from resolution paths so logs are not lost.
 */
export async function logAuditEntry(zombieLeagueId: string, entry: ZombieAuditCreate): Promise<void> {
  await prisma.zombieAuditEntry.create({
    data: {
      zombieLeagueId,
      ...entry,
    },
  })
}

export async function getAuditTrailForTeam(
  zombieLeagueId: string,
  userId: string,
): Promise<ZombieAuditEntry[]> {
  return prisma.zombieAuditEntry.findMany({
    where: {
      zombieLeagueId,
      isVisibleToAffectedUser: true,
      OR: [{ targetUserId: userId }, { actorUserId: userId }],
    },
    orderBy: { createdAt: 'desc' },
    take: 500,
  })
}

/**
 * The commissioner's full log: `zombie_audit_entries` AND `zombie_audit_logs`, merged newest first (see
 * auditLogRows.ts for why both). Reading only the first table hid revives, item trades, bash and maul
 * decisions, Whisperer offers, corrections and owner replacements from the commissioner.
 */
export async function getFullAuditTrail(z: { id: string; leagueId: string }): Promise<AuditPanelRow[]> {
  const take = 2000
  const [entries, logs, teams] = await Promise.all([
    prisma.zombieAuditEntry.findMany({ where: { zombieLeagueId: z.id }, orderBy: { createdAt: 'desc' }, take }),
    prisma.zombieAuditLog.findMany({
      where: {
        OR: [
          { zombieLeagueId: z.id },
          { zombieLeagueId: null, leagueId: z.leagueId, eventType: { in: [...LEAGUE_SCOPED_LOG_EVENTS] } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take,
      select: { id: true, eventType: true, metadata: true, createdAt: true },
    }),
    prisma.zombieLeagueTeam.findMany({
      where: { leagueId: z.leagueId },
      select: { id: true, rosterId: true, fantasyTeamName: true, displayName: true },
    }),
  ])
  const rosters = teams.length
    ? await prisma.roster.findMany({ where: { id: { in: teams.map(t => t.rosterId) } }, select: { id: true, platformUserId: true } })
    : []
  const names: AuditNames = { byRosterId: new Map(), byTeamId: new Map(), byUserId: new Map() }
  for (const t of teams) {
    const name = t.fantasyTeamName || t.displayName
    if (!name) continue
    names.byRosterId.set(t.rosterId, name)
    names.byTeamId.set(t.id, name)
  }
  for (const r of rosters) {
    const name = names.byRosterId.get(r.id)
    if (name && r.platformUserId) names.byUserId.set(r.platformUserId, name)
  }
  return mergeAuditRows(entries.map(entryToPanelRow), logs, names, take)
}

function entryToPanelRow(e: ZombieAuditEntry): AuditPanelRow {
  return {
    id: e.id, source: 'entry', category: e.category, action: e.action, description: e.description,
    actorUserId: e.actorUserId, actorRole: e.actorRole, targetUserId: e.targetUserId, targetStatus: e.targetStatus,
    previousState: e.previousState, newState: e.newState, amount: e.amount, week: e.week, isPublic: e.isPublic,
    isVisibleToAffectedUser: e.isVisibleToAffectedUser, createdAt: e.createdAt,
  }
}
