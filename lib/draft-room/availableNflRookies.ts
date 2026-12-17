import { prisma } from '@/lib/prisma'
import { NFL_CLASS_KEY, heldKeys, nameKey, testNflClass, type ClassRow } from './nflDraftClass'

// Recompute ownership for cache keys and submissions. A failed ownership
// read must abort validation, never turn into an empty list of reservations.
export async function availableNflRookies(leagueId: string, year: number, settings?: unknown) {
  const available = new Map<string, string>()
  const source = await prisma.sportsDataCache.findUnique({
    where: { cacheKey: NFL_CLASS_KEY }, select: { data: true, expiresAt: true },
  })
  const feed = source && source.expiresAt > new Date() && Array.isArray(source.data)
    ? source.data as unknown as ClassRow[]
    : []
  const simulated = testNflClass(settings, leagueId).filter(row => row.yearsExp === 0)
  const rows = [...feed, ...simulated].filter(row => row.year === year)
  if (!rows.length) return available

  const where = { leagueId }
  const select = { playerId: true, playerName: true } as const
  const [season, rosters, rights, devy, taxi, states, campus] = await Promise.all([
    prisma.redraftSeason.findFirst({ where, orderBy: { createdAt: 'desc' }, select: { id: true } }),
    prisma.roster.findMany({ where, select: { playerData: true } }),
    prisma.devyRights.findMany({ where: { leagueId, state: { not: 'RIGHTS_EXPIRED' } },
      select: { devyPlayerId: true, promotedProPlayerId: true } }),
    prisma.devyDevySlot.findMany({ where: { leagueId, transitionedAt: null }, select }),
    prisma.devyTaxiSlot.findMany({ where: { leagueId, promotedAt: null }, select }),
    prisma.devyPlayerState.findMany({ where, select }),
    prisma.c2CPlayerState.findMany({ where, select }),
  ])
  const held = heldKeys()
  for (const roster of rosters) {
    const data = roster.playerData as Record<string, unknown> | null
    for (const key of ['players', 'devy', 'taxi', 'reserve', 'ir', 'starters', 'bench']) held.add(data?.[key])
  }
  held.add([rights, devy, taxi, states, campus])
  if (season) {
    const players = await prisma.redraftRosterPlayer.findMany({
      where: { droppedAt: null, roster: { leagueId, seasonId: season.id } },
      select: { ...select, slotType: true },
    })
    // Distinct pro IDs can share a name. College and taxi records may still
    // carry the old provider ID, so keep the name fallback for those slots.
    for (const player of players) {
      held.add(!player.playerId || /devy|taxi|college/i.test(player.slotType) ? player : player.playerId)
    }
  }
  const ids = [...held.ids]
  if (ids.length) {
    const [college, linked, pros] = await Promise.all([
      prisma.devyPlayer.findMany({ where: { OR: [{ id: { in: ids } }, { cfbdId: { in: ids } }] },
        select: { name: true, sleeperId: true } }),
      prisma.playerIdentityMap.findMany({ where: { sport: 'NFL', OR: [
        { id: { in: ids } }, { cfbdId: { in: ids } }, { rollingInsightsId: { in: ids } },
      ] }, select: { sleeperId: true } }),
      prisma.sportsPlayer.findMany({ where: { sport: 'NFL', id: { in: ids } }, select: { name: true, sleeperId: true } }),
    ])
    held.add([college, linked, pros])
  }
  for (const row of rows) {
    const key = nameKey(row.name)
    if (key && !held.ids.has(row.id) && !held.names.has(key)) available.set(row.id, key)
  }
  return available
}
