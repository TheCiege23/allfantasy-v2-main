/**
 * Which `player_game_stats.playerId` belongs to which ROSTER player, for the daily sports.
 *
 * 🛑 THE TWO ARE DIFFERENT ID SPACES, AND NOTHING TRANSLATED BETWEEN THEM. Measured on production
 * 2026-09-24 (read-only):
 *
 *   - A native roster stores whatever id the draft pool handed out: `external_source_id`, which is
 *     `SportsPlayer.sleeperId ?? externalId` (getResolvedDraftPoolForLeague.ts). For NHL, NBA and
 *     NCAAB no `SportsPlayer` row has a `sleeperId`, so that id is the Rolling Insights id ("16158").
 *   - `player_game_stats` rows for those sports are keyed on `PlayerIdentityMap.id` — the RI ingest
 *     resolves the provider id through `rollingInsightsId` and refuses to write provider-keyed rows.
 *
 *   sport   pool ids that find game logs directly   the same players via PlayerIdentityMap
 *   NCAAB   0                                        4,898  (every player with logs)
 *   NHL     0                                          693  (every player with logs)
 *
 * So every drafted NHL player — a sport already switched on for fantasy seasons (#1195), opening
 * 2026-09-29 — would have scored ZERO, with no error anywhere: an empty stat window reads exactly
 * like a player who did not play.
 *
 * THE RULE: every roster id maps to itself (a roster that already holds identity ids keeps
 * working), and a NUMERIC roster id is also mapped through `PlayerIdentityMap.rollingInsightsId`
 * WITHIN THE SPORT (unique per sport since 2026-09-22).
 *
 * ⚠ THE NUMERIC ID SPACES COLLIDE IN THIS REPO (Sleeper 5850 and RI 5850 are different NFL
 * players — memory draft-pool-id-spaces-collide). Today no daily-sport `SportsPlayer` carries a
 * `sleeperId`, so a numeric pool id in these sports IS an RI id. Should that change, an id that is
 * ALSO some player's `sleeperId` in the sport is ambiguous: it is NOT bridged, and is reported, so a
 * roster slot is never scored from another man's games.
 *
 * 🛑 A `tsdb_…` ROSTER ID IS BRIDGED BY NAME, AND ONLY WHEN THE NAME IS ONE MAN (2026-10-25). Leagues
 * drafted before the pool stopped handing out TheSportsDB ids (`isScorablePoolId`) still hold them, and
 * nothing mapped them: in the one live NHL redraft season 21 of 72 roster players were `tsdb_…`, and
 * Adam Fox, Adam Fantilli, Aaron Ekblad, Adin Hill and four other STARTERS scored 0 every week with
 * 7-13 games each in `player_game_stats`. PlayerIdentityMap has no TheSportsDB column, so the roster
 * row's own name is the only link. The rule is the one `collapseSamePersonRows` already uses: exactly
 * one identity carries that normalized name in the sport, else nothing. And an identity another roster
 * id of this league already reaches is REFUSED, not shared — the old pool listed one man under both ids,
 * and that league drafted Aatu Raty twice (`3020` on one team, `tsdb_34184761` on another). Crediting
 * both would score one man's games for two teams.
 *
 * A `fantrax:<id>` ROSTER ID IS BRIDGED THROUGH `PlayerIdentityMap.fantraxId` (2026-10-31). NHL rookie
 * drafts now offer Fantrax-only prospects (`lib/player-identity/nhlFantraxProspects.ts`), who have no
 * Rolling Insights id when drafted. The weekly Fantrax link writes that `fantraxId` onto the Rolling
 * Insights identity once he reaches an NHL roster, and from then on this maps him to that identity's
 * game logs. Same refusals as above: an identity another roster id already reaches is not shared, and
 * a Fantrax id carried by two identities in the sport is refused.
 *
 * MLB rookie drafts offer Fantrax prospects too (`mlbFantraxProspects.ts`); the same lookup, scoped to
 * the MLB sport keys the caller passes, covers them with no MLB-specific code.
 *
 * A `rolling_insights:<id>` ROSTER ID (a connected Yahoo NBA/MLB/NHL league, 2026-12-24) says which column it is, so it
 * needs no Sleeper-id clash check (`lib/player-identity/declaredRollingInsightsId.ts`). Same refusal for an identity
 * another roster id already reaches.
 *
 * AN `apifootball:<id>` ROSTER ID (a SOCCER youth prospect, `lib/player-identity/soccerYouthProspects.ts`) IS BRIDGED
 * THROUGH THE LINK MAP `linkSoccerYouthIdentities.ts` STORES (2026-11-30). 🛑 NOT through `PlayerIdentityMap.apiSportsId`:
 * SOCCER Rolling Insights ids run 1–4876 and API-Football ids overlap them, and `identityWhereForLeagueId` and the trade
 * ledger OR a bare number across `apiSportsId` — so a youth id there would answer for another man. The map is read only
 * when an `apifootball:` id is on the roster and the db can read `sportsDataCache`; same refusals as Fantrax.
 */
import { declaredRollingInsightsIds } from '@/lib/player-identity/declaredRollingInsightsId'
import { normalizePlayerName } from '@/lib/team-abbrev'

type IdentityRow = {
  id: string
  rollingInsightsId: string | null
  sleeperId: string | null
  normalizedName?: string | null
  fantraxId?: string | null
}

export type IdentityDb = {
  /** Optional: only `apifootball:` roster ids read it (the soccer youth link map). */
  sportsDataCache?: { findUnique(args: { where: { cacheKey: string }; select: { data: true } }): Promise<{ data: unknown } | null> }
  playerIdentityMap: {
    findMany(args: {
      where: Record<string, unknown>
      select: { id: true; rollingInsightsId: true; sleeperId: true; normalizedName?: true; fantraxId?: true }
    }): Promise<IdentityRow[]>
  }
}

export type GameLogIdBridge = {
  /** Every id to query `player_game_stats` with. */
  gameLogIds: string[]
  /** A game-log row's playerId -> the roster playerId it belongs to. */
  rosterIdFor: (gameLogId: string) => string | undefined
  /** Numeric roster ids that are ALSO a sleeperId in the sport — refused, never guessed. */
  ambiguous: string[]
  /** How many roster ids were translated through the identity map. */
  bridged: number
  /** How many of those were `tsdb_…` ids matched by name (already counted in `bridged`). */
  bridgedByName: number
  /** `tsdb_…` ids whose name is another roster id's identity, or more than one man — refused. */
  nameRefused: string[]
  /** `fantrax:…` ids translated through `PlayerIdentityMap.fantraxId` (already counted in `bridged`). */
  bridgedByFantrax: number
  /** `fantrax:…` ids whose Fantrax id two identities carry, or whose identity another roster id reaches — refused. */
  fantraxRefused: string[]
  /** `apifootball:…` ids translated through the soccer youth link map (already counted in `bridged`). */
  bridgedByApiFootball?: number
  /** `apifootball:…` ids whose identity another roster id already reaches — refused. */
  apiFootballRefused?: string[]
}

/** Where `linkSoccerYouthIdentities.ts` stores `{ links: { [apiFootballId]: PlayerIdentityMap.id } }`. */
export const SOCCER_YOUTH_LINKS_CACHE_KEY = 'soccer:youth-links:apifootball'

const NUMERIC = /^\d+$/
const TSDB = /^tsdb_/
const FANTRAX = /^fantrax:(.+)$/
const API_FOOTBALL = /^apifootball:(.+)$/

/** The form `PlayerIdentityMap.normalizedName` holds: accents folded first ("Räty" -> "raty"). */
export function identityNameKey(name: string | null | undefined): string {
  return normalizePlayerName(String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''))
}

export async function bridgeRosterIdsToGameLogIds(
  db: IdentityDb,
  sportKeys: string[],
  rosterIds: string[],
  /** Roster id -> the roster row's player name. Only `tsdb_…` ids read it. */
  namesById?: ReadonlyMap<string, string | null | undefined>,
): Promise<GameLogIdBridge> {
  const toRoster = new Map<string, string>(rosterIds.map((id) => [id, id]))
  const numeric = rosterIds.filter((id) => NUMERIC.test(id))
  const ambiguous: string[] = []
  let bridged = 0

  if (numeric.length > 0) {
    const [byRi, bySleeper] = await Promise.all([
      db.playerIdentityMap.findMany({
        where: { sport: { in: sportKeys }, rollingInsightsId: { in: numeric } },
        select: { id: true, rollingInsightsId: true, sleeperId: true },
      }),
      db.playerIdentityMap.findMany({
        where: { sport: { in: sportKeys }, sleeperId: { in: numeric } },
        select: { id: true, rollingInsightsId: true, sleeperId: true },
      }),
    ])
    const sleeperIds = new Set(bySleeper.map((r) => r.sleeperId).filter((v): v is string => Boolean(v)))
    for (const row of byRi) {
      const rosterId = row.rollingInsightsId
      if (!rosterId) continue
      // Also a Sleeper id for SOMEONE in this sport — unless it is this same person's own.
      const clash = sleeperIds.has(rosterId) && bySleeper.some((s) => s.sleeperId === rosterId && s.id !== row.id)
      if (clash) {
        ambiguous.push(rosterId)
        continue
      }
      if (!toRoster.has(row.id)) {
        toRoster.set(row.id, rosterId)
        bridged += 1
      }
    }
  }

  const declared = declaredRollingInsightsIds(rosterIds)
  if (declared.size > 0) {
    const rows = await db.playerIdentityMap.findMany({
      where: { sport: { in: sportKeys }, rollingInsightsId: { in: [...declared.keys()] } },
      select: { id: true, rollingInsightsId: true, sleeperId: true },
    })
    for (const row of rows) {
      const rosterId = row.rollingInsightsId ? declared.get(row.rollingInsightsId) : undefined
      if (!rosterId || toRoster.has(row.id)) continue
      toRoster.set(row.id, rosterId)
      bridged += 1
    }
  }

  // After the numeric pass, so an identity a Rolling Insights id already reaches is seen as claimed.
  let bridgedByName = 0
  const nameRefused: string[] = []
  const byName = new Map<string, string[]>()
  for (const id of rosterIds) {
    if (!TSDB.test(id)) continue
    const key = identityNameKey(namesById?.get(id))
    if (key) byName.set(key, [...(byName.get(key) ?? []), id])
  }
  if (byName.size > 0) {
    const rows = await db.playerIdentityMap.findMany({
      where: { sport: { in: sportKeys }, normalizedName: { in: [...byName.keys()] } },
      select: { id: true, rollingInsightsId: true, sleeperId: true, normalizedName: true },
    })
    const people = new Map<string, Set<string>>()
    for (const row of rows) {
      const key = String(row.normalizedName ?? '')
      people.set(key, (people.get(key) ?? new Set()).add(row.id))
    }
    for (const [key, ids] of byName) {
      const identities = [...(people.get(key) ?? [])]
      if (identities.length === 0) continue
      if (identities.length > 1 || ids.length > 1 || toRoster.has(identities[0])) {
        nameRefused.push(...ids)
        continue
      }
      toRoster.set(identities[0], ids[0])
      bridged += 1
      bridgedByName += 1
    }
  }

  // Last, so an identity a Rolling Insights or name-matched roster id already reaches is seen as claimed.
  let bridgedByFantrax = 0
  const fantraxRefused: string[] = []
  const fantraxRosterIds = new Map<string, string>()
  for (const id of rosterIds) {
    const m = FANTRAX.exec(id)
    if (m?.[1]) fantraxRosterIds.set(m[1], id)
  }
  if (fantraxRosterIds.size > 0) {
    const rows = await db.playerIdentityMap.findMany({
      where: { sport: { in: sportKeys }, fantraxId: { in: [...fantraxRosterIds.keys()] } },
      select: { id: true, rollingInsightsId: true, sleeperId: true, fantraxId: true },
    })
    const byFantrax = new Map<string, string[]>()
    for (const row of rows) {
      if (!row.fantraxId) continue
      byFantrax.set(row.fantraxId, [...(byFantrax.get(row.fantraxId) ?? []), row.id])
    }
    for (const [fantraxId, rosterId] of fantraxRosterIds) {
      const identities = [...new Set(byFantrax.get(fantraxId) ?? [])]
      if (identities.length === 0) continue
      if (identities.length > 1 || toRoster.has(identities[0])) {
        fantraxRefused.push(rosterId)
        continue
      }
      toRoster.set(identities[0], rosterId)
      bridged += 1
      bridgedByFantrax += 1
    }
  }

  // Last of all: a soccer youth prospect, through the stored link map. An identity already reached is refused.
  let bridgedByApiFootball = 0
  const apiFootballRefused: string[] = []
  const apiFootballRosterIds = new Map<string, string>()
  for (const id of rosterIds) {
    const m = API_FOOTBALL.exec(id)
    if (m?.[1]) apiFootballRosterIds.set(m[1], id)
  }
  if (apiFootballRosterIds.size > 0 && db.sportsDataCache) {
    const row = await db.sportsDataCache.findUnique({ where: { cacheKey: SOCCER_YOUTH_LINKS_CACHE_KEY }, select: { data: true } })
    const links = (row?.data && typeof row.data === 'object' ? (row.data as { links?: unknown }).links : null) as Record<string, unknown> | null
    const wanted = new Map<string, string>()
    for (const [apiFootballId, rosterId] of apiFootballRosterIds) {
      const identityId = links && typeof links[apiFootballId] === 'string' ? (links[apiFootballId] as string) : null
      if (identityId) wanted.set(identityId, rosterId)
    }
    if (wanted.size > 0) {
      // The identity must still exist in this sport: a link to a deleted or re-sported row bridges nothing.
      const rows = await db.playerIdentityMap.findMany({
        where: { sport: { in: sportKeys }, id: { in: [...wanted.keys()] } },
        select: { id: true, rollingInsightsId: true, sleeperId: true },
      })
      for (const identity of rows) {
        const rosterId = wanted.get(identity.id)
        if (!rosterId) continue
        if (toRoster.has(identity.id)) {
          apiFootballRefused.push(rosterId)
          continue
        }
        toRoster.set(identity.id, rosterId)
        bridged += 1
        bridgedByApiFootball += 1
      }
    }
  }

  return {
    gameLogIds: [...toRoster.keys()],
    rosterIdFor: (gameLogId) => toRoster.get(gameLogId),
    ambiguous: [...new Set(ambiguous)],
    bridged,
    bridgedByName,
    nameRefused,
    bridgedByFantrax,
    fantraxRefused,
    bridgedByApiFootball,
    apiFootballRefused,
  }
}
