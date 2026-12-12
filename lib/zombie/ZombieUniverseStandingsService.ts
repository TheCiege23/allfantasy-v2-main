/** Native season results joined by owner; no current-team totals leaking into an archived season. */
import type { Prisma } from '@prisma/client'
import { isZombiePolicySport } from './zombieItemPolicy'
import { prisma } from '@/lib/prisma'

export interface UniverseStandingsRow {
  leagueId: string; rosterId: string; levelId: string; levelName: string; status: string
  wins: number; losses: number; ties: number; totalPoints: number; pointsPerWeek: number[]
  winnings: number; serums: number; weapons: number; weekKilled: number | null; killedByRosterId: string | null
  /** The team's and league's own names; the tracker showed raw roster and league ids without them (2026-12-12). */
  displayName: string | null; leagueName: string | null
  /** The tier's rank (Gamma 1 up to Alpha), so the sheet can order tiers; and the week the Horde took this league. */
  levelRank: number; hordeTakeoverWeek: number | null
}
export async function getUniverseStandings(universeId: string, season?: number, db: Prisma.TransactionClient = prisma): Promise<UniverseStandingsRow[]> {
  const selectedSeason = season ?? (await db.zombieLeague.aggregate({ where: { universeId }, _max: { season: true } }))._max.season
  const leagues = await db.zombieLeague.findMany({
    where: { universeId, ...(selectedSeason != null ? { season: selectedSeason } : {}) }, include: { level: true, league: { select: { name: true } } },
  })
  const out: UniverseStandingsRow[] = []
  for (const z of leagues) {
    if (!z.levelId || !z.level) continue
    const se = season ?? z.season
    const native = await db.redraftSeason.findUnique({ where: { leagueId_season: { leagueId: z.leagueId, season: se } } })
    const [teams, owners, results, money, resources] = await Promise.all([
      db.zombieLeagueTeam.findMany({ where: { leagueId: z.leagueId }, include: { items: { where: { isUsed: false, isExpired: false }, select: { itemType: true } } } }),
      db.roster.findMany({ where: { leagueId: z.leagueId }, select: { id: true, platformUserId: true } }),
      native ? db.redraftRoster.findMany({ where: { seasonId: native.id } }) : Promise.resolve([]),
      db.zombieWeeklyWinnings.findMany({ where: { leagueId: z.leagueId }, select: { rosterId: true, amount: true } }),
      db.zombieResourceLedger.findMany({ where: { leagueId: z.leagueId }, select: { rosterId: true, resourceType: true, balance: true } }),
    ])
    const ownerByRoster = new Map(owners.map(r => [r.id, r.platformUserId]))
    const resultByOwner = new Map(results.map(r => [r.ownerId, r]))
    for (const team of teams) {
      const result = resultByOwner.get(ownerByRoster.get(team.rosterId) ?? '')
      out.push({
        leagueId: z.leagueId, rosterId: team.rosterId, levelId: z.levelId, levelName: z.level.name,
        status: team.status, wins: result?.wins ?? 0, losses: result?.losses ?? 0, ties: result?.ties ?? 0,
        totalPoints: result?.pointsFor ?? 0, pointsPerWeek: [],
        winnings: money.filter(r => r.rosterId === team.rosterId).reduce((n, r) => n + r.amount, 0),
        serums: native && isZombiePolicySport(z.sport) ? (team.items ?? []).filter(i => i.itemType.includes('serum')).length : resources.filter(r => r.rosterId === team.rosterId && r.resourceType === 'serum').reduce((n, r) => n + r.balance, 0),
        weapons: native && isZombiePolicySport(z.sport) ? (team.items ?? []).filter(i => i.itemType.startsWith('weapon_')).length : resources.filter(r => r.rosterId === team.rosterId && r.resourceType === 'weapon').reduce((n, r) => n + r.balance, 0),
        weekKilled: team.weekBecameZombie, killedByRosterId: team.killedByRosterId,
        displayName: team.fantasyTeamName || team.displayName || null, leagueName: z.league?.name ?? null,
        levelRank: z.level.rankOrder, hordeTakeoverWeek: z.hordeTakeoverWeek ?? null,
      })
    }
  }
  return out
}
