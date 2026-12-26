import { toImageUrl } from '@/lib/media/imageUrl'
import 'server-only'

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { tidyPlayerName } from '@/lib/player-match/displayNameCasing'
import type { ImportProvider } from '@/lib/league-import/types'
import { getProviderCapability } from '@/lib/shared-services/player-identity/ProviderAdapters'
import { declaredRollingInsightsIds } from './declaredRollingInsightsId'

/**
 * Resolve a non-Sleeper platform's roster player ids to names, positions and teams, through the
 * platform's own column on `PlayerIdentityMap`.
 *
 * 🛑 THIS EXISTS BECAUSE THE MATERIALIZER ONLY EVER KNEW SLEEPER. `materializeRedraftRosterPlayers`
 * ran its lookup for `platform === 'sleeper'` alone, so every ESPN, Fantrax and Fleaflicker roster
 * was written with the platform id as the player's NAME and `position: 'UNK'`. Values are looked
 * up by name downstream, so those rosters went from empty to full of rows nothing can price.
 * Measured on production 2026-09-13: 1,873 such rows; of those, ESPN NFL resolves 878 of 1,176 by
 * `espnId` and Fantrax NCAAF 118 of 465 by `fantraxId`.
 *
 * ⚠ THE COLUMN COMES FROM THE PROVIDER CAPABILITY MAP, NOT FROM A SECOND COPY OF IT.
 * `ProviderAdapters` already says which `PlayerIdentityMap` column carries each provider's id;
 * repeating that here would be the one-rule-two-implementations shape `resolveSleeperRosterPlayers`
 * was written to delete. Sleeper is excluded on purpose: it has its own resolver, which also reads
 * `SportsPlayer` and ranks sources.
 *
 * ⚠ NEVER `externalId`. Bare numeric provider ids collide across namespaces and sports (see
 * `./externalIdNamespace`). The dedicated column plus the sport is the only safe key.
 *
 * ⚠ AN ID THAT MATCHES TWO IDENTITIES IS LEFT UNRESOLVED. Measured: zero such `espnId` or
 * `fantraxId` groups today, so this is a guard rather than a workaround — but guessing between two
 * people writes the wrong player onto somebody's roster, and an unresolved id only leaves the name
 * as it was.
 *
 * A platform with no column of its own (Yahoo) can still hold ids that say they are ours,
 * `rolling_insights:<id>`. Those are asked of `rollingInsightsId` and returned under the roster's spelling.
 */
export type ResolvedProviderPlayer = {
  name: string
  position: string | null
  team: string | null
  imageUrl: string | null
  sport: string
  /** The Sleeper id this identity links to, when it has one — what NFL pricing keys on. */
  sleeperId?: string | null
  /**
   * The Rolling Insights id, when it has one. Outside the NFL it is the link that reaches a
   * `sports_players` record (`<SPORT>:<id>`); Fantrax-linked NBA/NHL/college identities carry no Sleeper id.
   */
  rollingInsightsId?: string | null
}

const IDENTITY_COLUMNS = ['espnId', 'fantraxId', 'fleaflickerId', 'mflId'] as const
type IdentityColumn = (typeof IDENTITY_COLUMNS)[number]

/** The `PlayerIdentityMap` column holding this platform's player ids, or null when there is none. */
export function providerIdentityColumn(platform: string): IdentityColumn | null {
  const provider = platform.trim().toLowerCase()
  if (!provider || provider === 'sleeper') return null
  const column = getProviderCapability(provider as ImportProvider).directIdSources.find(
    (s) => s.table === 'PlayerIdentityMap',
  )?.column
  return (IDENTITY_COLUMNS as readonly string[]).includes(column ?? '') ? (column as IdentityColumn) : null
}

/**
 * One query for a whole league's ids. Returns a map keyed by the platform's player id; ids that
 * resolve to nothing, or to more than one identity, are simply absent.
 */
export async function resolveProviderRosterPlayers(
  platform: string,
  playerIds: readonly string[],
  sport: string,
  ambiguousIds?: Set<string>,
): Promise<Map<string, ResolvedProviderPlayer>> {
  const out = new Map<string, ResolvedProviderPlayer>()
  const ids = [...new Set(playerIds.map((i) => String(i ?? '').trim()).filter(Boolean))]
  const own = providerIdentityColumn(platform)
  /* What the column holds → the roster id. The same string, except for a declared id. */
  const rosterIdByValue = own ? new Map(ids.map((id) => [id, id])) : declaredRollingInsightsIds(ids)
  const column = own ?? 'rollingInsightsId'
  if (rosterIdByValue.size === 0) return out

  const rows = await prisma.playerIdentityMap.findMany({
    where: { [column]: { in: [...rosterIdByValue.keys()] }, sport } as Prisma.PlayerIdentityMapWhereInput,
    select: {
      canonicalName: true,
      position: true,
      currentTeam: true,
      sport: true,
      sleeperId: true,
      rollingInsightsId: true,
      espnId: true,
      fantraxId: true,
      fleaflickerId: true,
      mflId: true,
    },
  })

  /*
   * Provider identity rows intentionally hold only identity. Headshots live on
   * SportsPlayer, whose stable cross-provider bridge is sleeperId. Hydrate the
   * whole league in one query so ESPN/Fantrax/Fleaflicker rows have the same
   * display payload as Sleeper rows without ever treating a provider id as a
   * Sleeper id.
   */
  const sleeperIds = [...new Set(rows.map((row) => row.sleeperId).filter((id): id is string => Boolean(id)))]
  const portraits = sleeperIds.length
    ? await prisma.sportsPlayer.findMany({
        where: { sport, sleeperId: { in: sleeperIds }, imageUrl: { not: null } },
        select: { sleeperId: true, imageUrl: true, position: true, team: true },
        orderBy: { fetchedAt: 'desc' },
      }).catch(() => [])
    : []
  const portraitBySleeperId = new Map<string, (typeof portraits)[number]>()
  for (const portrait of portraits) {
    if (portrait.sleeperId && !portraitBySleeperId.has(portrait.sleeperId)) {
      portraitBySleeperId.set(portrait.sleeperId, portrait)
    }
  }

  const matches = new Map<string, number>()
  for (const row of rows) {
    const key = rosterIdByValue.get(row[column] ?? '')
    if (!key) continue
    matches.set(key, (matches.get(key) ?? 0) + 1)
    const portrait = row.sleeperId ? portraitBySleeperId.get(row.sleeperId) : undefined
    out.set(key, {
      name: tidyPlayerName(row.canonicalName, row.sport),
      position: row.position ?? portrait?.position ?? null,
      team: row.currentTeam ?? portrait?.team ?? null,
      imageUrl: toImageUrl(portrait?.imageUrl),
      sport: row.sport,
      sleeperId: row.sleeperId ?? null,
      rollingInsightsId: row.rollingInsightsId ?? null,
    })
  }
  for (const [key, count] of matches) {
    if (count < 2) continue
    out.delete(key)
    ambiguousIds?.add(key)
  }
  return out
}
