import { prisma } from '@/lib/prisma'
import { isPirateLeague, isProtectionLocked, pirateClaimsEnabled, pirateStealsResumeWeek, protectedIds, readPirateRules } from './rules'
import { pirateScoringPeriod } from './period'

export type PirateShield = {
  /** The team's locks this week. Null means nothing is saved yet, which is not the same as none. */
  protectedIds: string[] | null
  /** Locks allowed per team in this league. */
  limit: number
  basis: string | null
}

/**
 * The locks a hosted Pirate team really has this week, for trade advice.
 *
 * Hosted leagues keep them in `pirate_protection_sets`. Trade advice used to read `Roster.settings`,
 * where only connected leagues' house rules live, so every hosted manager was told that nothing was on
 * file. Null when this is not a hosted Pirate team; the caller then keeps the connected-league read.
 */
export async function readHostedPirateShield(leagueId: string, rosterRowId: string | null | undefined, now = new Date()): Promise<PirateShield | null> {
  if (!rosterRowId) return null
  const [league, roster] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId },
      select: { platform: true, leagueType: true, leagueVariant: true, sport: true, settings: true } }),
    prisma.roster.findFirst({ where: { id: rosterRowId, leagueId }, select: { redraftRosterId: true } }),
  ])
  if (!league || !isPirateLeague(league) || !['af', 'manual', 'allfantasy'].includes(String(league.platform)) || !roster?.redraftRosterId) return null
  const rules = readPirateRules(league.settings)
  const limit = rules.protectionLimit
  const season = await prisma.redraftSeason.findFirst({
    where: { leagueId }, orderBy: [{ season: 'desc' }, { createdAt: 'desc' }],
    select: { id: true, season: true, currentWeek: true, totalWeeks: true, playoffStartWeek: true },
  })
  if (!season) return { protectedIds: null, limit, basis: null }
  const { week, lockAt } = await pirateScoringPeriod(league, season, prisma)
  if (!pirateClaimsEnabled(week, season, rules)) {
    const back = pirateStealsResumeWeek(week, season, rules)
    return { protectedIds: null, limit, basis: back
      ? `Steals are paused until Week ${back}, so nobody on this roster can be taken before then.`
      : 'Steals are over for this season, so nobody on this roster can be taken.' }
  }
  const exposed = 'every player on this roster can be taken by the team that beats you.'
  const set = await prisma.pirateProtectionSet.findUnique({
    where: { leagueId_seasonId_week_rosterId: { leagueId, seasonId: season.id, week, rosterId: roster.redraftRosterId } },
    select: { status: true, playerIds: true },
  })
  if (set) {
    const ids = protectedIds(set)
    return { protectedIds: ids, limit, basis: ids.length ? null : `Nobody is locked for week ${week}, so ${exposed}` }
  }
  if (isProtectionLocked(lockAt, now)) return { protectedIds: [], limit, basis: `No locks were saved for week ${week}, so ${exposed}` }
  return { protectedIds: null, limit, basis: rules.keepLastWeekLocks
    ? `Week ${week} locks are not saved yet. If you leave them, last week’s carry over when games start.`
    : `Week ${week} locks are not saved yet. Until they are, ${exposed}` }
}
