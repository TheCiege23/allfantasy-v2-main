import { prisma } from '@/lib/prisma'

const SETTINGS_KEY = 'commissionerRosterLocks'

export function readCommissionerRosterLocks(settings: unknown): Record<string, boolean> {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {}
  const raw = (settings as Record<string, unknown>)[SETTINGS_KEY]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return Object.fromEntries(
    Object.entries(raw).filter(([id, locked]) => id.length > 0 && locked === true).map(([id]) => [id, true]),
  )
}

export function withCommissionerRosterLocks(settings: unknown, locks: Record<string, boolean>) {
  const current = settings && typeof settings === 'object' && !Array.isArray(settings)
    ? settings as Record<string, unknown>
    : {}
  return { ...current, [SETTINGS_KEY]: readCommissionerRosterLocks({ [SETTINGS_KEY]: locks }) }
}

/** Team IDs are stable through seat claims; the roster owner can change. */
export async function isCommissionerRosterLocked(leagueId: string, rosterId: string): Promise<boolean> {
  const [league, roster] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } }),
    prisma.roster.findFirst({ where: { id: rosterId, leagueId }, select: { platformUserId: true } }),
  ])
  if (!league || !roster) return false
  const locks = readCommissionerRosterLocks(league.settings)
  if (!Object.keys(locks).length) return false
  const teams = await prisma.leagueTeam.findMany({
    where: {
      leagueId,
      OR: [
        { externalId: rosterId },
        { platformUserId: roster.platformUserId },
        { claimedByUserId: roster.platformUserId },
      ],
    },
    select: { id: true },
  })
  return teams.some((team) => locks[team.id] === true)
}

export const LOCKED_ROSTER_TRADE_MESSAGE = 'The commissioner has locked a team in this trade. It cannot trade until the lock is lifted.'

/**
 * The Trade Center's offers (the redraft trade path) name teams by their season-roster id. "Lock Roster" says it
 * stops a team "adding, dropping or trading", and that path never looked: a locked manager still proposed and
 * accepted there. One settings read and out for a league with no lock.
 */
export async function commissionerLockedTradeRefusal(leagueId: string, redraftRosterIds: ReadonlyArray<string | null | undefined>): Promise<string | null> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  if (!league || !Object.keys(readCommissionerRosterLocks(league.settings)).length) return null
  const ids = [...new Set(redraftRosterIds.filter((id): id is string => Boolean(id)))]
  if (!ids.length) return null
  const rosters = await prisma.roster.findMany({ where: { leagueId, redraftRosterId: { in: ids } }, select: { id: true } })
  for (const roster of rosters) {
    if (await isCommissionerRosterLocked(leagueId, roster.id)) return LOCKED_ROSTER_TRADE_MESSAGE
  }
  return null
}
