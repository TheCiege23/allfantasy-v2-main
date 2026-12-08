import type { PrismaClient } from '@prisma/client'
import { findSportsPlayersForLeague } from '@/lib/player-identity/findSportsPlayerByLeagueId'

const normalizeName = (name: string) => name.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

export type StoryPlayerIdentity = {
  ids: string[]
  match: (sourceId: string, playerName: string) => string | null
}

const PROVIDER_ID = { espn: 'espnId', mfl: 'mflId', fantrax: 'fantraxId', fleaflicker: 'fleaflickerId' } as const

/** Only mapped, unambiguous identities can cross from a feed ID to a league roster ID. */
export async function readStoryPlayerIdentity(
  db: PrismaClient, sport: string, platform: string | null, ownedIds: string[], knownNames: ReadonlyMap<string, string>,
): Promise<StoryPlayerIdentity> {
  const key = platform?.toLowerCase() as keyof typeof PROVIDER_ID | undefined
  const providerField = platform?.toLowerCase() === 'sleeper'
    ? sport.toUpperCase() === 'NBA' ? 'sleeperNbaId' : sport.toUpperCase() === 'NFL' ? 'sleeperId' : undefined
    : key && Object.hasOwn(PROVIDER_ID, key) ? PROVIDER_ID[key] : undefined
  const [rows, catalog] = await Promise.all([
    ownedIds.length && providerField ? Promise.resolve().then(() => db.playerIdentityMap.findMany({
    where: { sport: sport.toUpperCase(), [providerField]: { in: ownedIds } },
    select: { id: true, canonicalName: true, sleeperId: true, sleeperNbaId: true, rollingInsightsId: true,
      apiSportsId: true, espnId: true, mflId: true, fantraxId: true, fleaflickerId: true, cfbdId: true, clearSportsId: true },
    })).catch(() => []) : [],
    ownedIds.length ? findSportsPlayersForLeague(sport, platform, ownedIds, { db }).catch(() => null) : null,
  ])
  const owners = new Map<string, Map<string, Set<string>>>()
  function add(alias: string | null, rosterId: string, name: string) {
    if (!alias || !name.trim()) return
    const candidates = owners.get(alias) ?? new Map<string, Set<string>>()
    const names = candidates.get(rosterId) ?? new Set<string>()
    names.add(normalizeName(name))
    candidates.set(rosterId, names)
    owners.set(alias, candidates)
  }
  for (const rosterId of ownedIds) {
    const player = catalog?.get(rosterId)
    add(rosterId, rosterId, knownNames.get(rosterId) ?? '')
    if (!player) continue
    for (const alias of [rosterId, player.id, player.externalId, player.sleeperId]) add(alias, rosterId, player.name)
  }
  if (providerField) for (const row of rows) {
    const rosterId = row[providerField]
    if (!rosterId) continue
    for (const id of [row.id, row.sleeperId, row.sleeperNbaId, row.rollingInsightsId, row.apiSportsId,
      row.espnId, row.mflId, row.fantraxId, row.fleaflickerId, row.cfbdId, row.clearSportsId]) {
      add(id, rosterId, row.canonicalName)
    }
  }
  return {
    ids: [...owners.keys()],
    match(sourceId, playerName) {
      const candidates = owners.get(sourceId)
      if (!candidates || candidates.size !== 1) return null
      const [id, names] = [...candidates][0]
      return names.has(normalizeName(playerName)) ? id : null
    },
  }
}
