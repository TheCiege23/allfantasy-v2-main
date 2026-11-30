import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'
import { SOCCER_YOUTH_LINKS_CACHE_KEY } from '@/lib/redraft/rosterGameLogIdBridge'
import {
  isSoccerYouthProspectId,
  loadSoccerYouthProspects,
  parseSoccerYouthSnapshot,
  SOCCER_YOUTH_CACHE_KEY,
  SOCCER_YOUTH_PROSPECT_ID_PREFIX,
  SOCCER_YOUTH_PROSPECT_LIMIT,
  soccerYouthPosition,
  type SoccerYouthDb,
  type SoccerYouthProspect,
} from '@/lib/player-identity/soccerYouthProspects'
import { NHL_PROSPECT_SOURCE } from '@/lib/draft-room/nhlProspectPoolRows'
import { getRosterPlayerIds } from './roster-utils'

/**
 * Soccer youth prospects (Premier League 2, `apifootball:<id>`) in a SOCCER DYNASTY league's free agency — owner,
 * 2026-11-30. The soccer twin of `nhlProspectFreeAgency.ts`; read that header first, this one states the differences.
 *
 *  - WHO: `loadSoccerYouthProspects` (DB-first: the stored youth pool, no provider call), minus every id on a roster
 *    in the league and every name already in the league's pool.
 *  - WHERE: SOCCER leagues in the dynasty family. Redraft and keeper soccer leagues, and every other sport, untouched.
 *  - THE ID: `apifootball:<id>`, the id the rookie draft writes, so the scoring bridge scores him through the youth
 *    link map (`linkSoccerYouthIdentities.ts`) once he reaches our pro pool, and zero until then.
 *  - VALIDATION: an `apifootball:` id is refused outside soccer dynasty, and inside it unless he is a current youth
 *    prospect in the stored pool. An unreadable pool refuses the add (fails closed) and leaves the list as it was.
 *  - A LINKED YOUTH: once linked, his pro identity's ids read as rostered too, on the list and at the gate; and a
 *    claim awarded after the link puts him on the roster under his PRO id, as NHL does.
 *
 * Roster limits, locks, FAAB, holds and the waiver type are not touched: a youth passes every other check like any
 * player. He has no projection, ADP or rank, so the lists place youth after real players.
 */

export const SOCCER_YOUTH_FA_LIST_LIMIT = SOCCER_YOUTH_PROSPECT_LIMIT
export const SOCCER_YOUTH_FA_SEARCH_LIMIT = 50

export const SOCCER_YOUTH_NOT_IN_LEAGUE_MESSAGE =
  'This player is unavailable in this league: academy prospects can only be added in soccer dynasty leagues.'
export const SOCCER_YOUTH_NOT_ON_LIST_MESSAGE =
  'This player is unavailable: he is not a current academy prospect on the stored Premier League 2 list.'
export const SOCCER_YOUTH_LIST_UNREADABLE_MESSAGE =
  'This prospect is unavailable right now: the stored Premier League 2 list could not be read.'
const LINKED_YOUTH_ROSTERED_MESSAGE = 'This player is already on another roster in this league.'

export type SoccerYouthFreeAgencyLeague = { sport?: string | null; isDynasty?: boolean | null; leagueType?: string | null }

export function offersSoccerYouthFreeAgency(league: SoccerYouthFreeAgencyLeague | null | undefined): boolean {
  if (!league) return false
  if (String(league.sport ?? '').trim().toUpperCase() !== 'SOCCER') return false
  return isDynastyFamilyLeague(league)
}

export function isSoccerYouthFreeAgentId(id: string | null | undefined): boolean {
  const s = String(id ?? '').trim()
  return isSoccerYouthProspectId(s) && s.length > SOCCER_YOUTH_PROSPECT_ID_PREFIX.length
}

/** Every free youth prospect, optionally filtered by a name search, capped at `limit`. */
export async function loadSoccerYouthFreeAgents(
  db: SoccerYouthDb,
  opts: { rosteredIds: ReadonlySet<string>; poolNames?: ReadonlySet<string>; query?: string | null; limit?: number },
): Promise<{ prospects: SoccerYouthProspect[]; total: number }> {
  const loaded = await loadSoccerYouthProspects(db, { poolNames: opts.poolNames, limit: Number.MAX_SAFE_INTEGER })
  const free = loaded.prospects.filter((p) => !opts.rosteredIds.has(p.playerId))
  const q = String(opts.query ?? '').trim().toLowerCase()
  const matched = q ? free.filter((p) => p.name.toLowerCase().includes(q)) : free
  const cap = Math.max(0, Math.floor(opts.limit ?? SOCCER_YOUTH_FA_LIST_LIMIT))
  return { prospects: matched.slice(0, cap), total: free.length }
}

/** A youth as the waiver pool's row shape, so the route serializes him like any player. */
export function soccerYouthPoolRow(p: SoccerYouthProspect) {
  return {
    player_id: p.playerId,
    sport_type: 'SOCCER' as const,
    team_id: null,
    team_abbreviation: p.club || null,
    team: p.club || null,
    full_name: p.name,
    position: p.position,
    status: null,
    injury_status: null,
    external_source_id: null,
    sleeper_id: null,
    experience: 0,
  }
}

/** Same marker as the NHL wire rows, so every screen badges a youth as a prospect (see `soccerYouthPoolRows.ts`). */
export const SOCCER_YOUTH_WIRE_SOURCE = NHL_PROSPECT_SOURCE

/** Name, position and club for an `apifootball:<id>` roster row, from the stored pool. Null when absent or unreadable. */
export async function soccerYouthRosterMeta(
  db: { sportsDataCache: SoccerYouthDb['sportsDataCache'] },
  playerId: string,
): Promise<{ playerName: string; position: string; team: string | null } | null> {
  if (!isSoccerYouthFreeAgentId(playerId)) return null
  const id = playerId.trim().slice(SOCCER_YOUTH_PROSPECT_ID_PREFIX.length)
  const row = await db.sportsDataCache.findUnique({ where: { cacheKey: SOCCER_YOUTH_CACHE_KEY }, select: { data: true, expiresAt: true } })
  const hit = parseSoccerYouthSnapshot(row?.data)?.rows.find((r) => r[0].trim() === id)
  if (!hit) return null
  return { playerName: hit[1], position: soccerYouthPosition(hit[4]) ?? 'UNK', team: hit[3].trim() || null }
}

type LinkMapDb = { sportsDataCache: { findUnique(args: { where: { cacheKey: string }; select: { data: true } }): Promise<{ data: unknown } | null> } }
type IdentityDb = {
  playerIdentityMap: {
    findMany(args: { where: { sport: string; id: { in: string[] } }; select: { id: true; rollingInsightsId: true; sleeperId: true } }): Promise<Array<{ id: string; rollingInsightsId: string | null; sleeperId: string | null }>>
  }
}

async function readLinkMap(db: LinkMapDb): Promise<Record<string, string>> {
  const row = await db.sportsDataCache.findUnique({ where: { cacheKey: SOCCER_YOUTH_LINKS_CACHE_KEY }, select: { data: true } })
  const links = row?.data && typeof row.data === 'object' ? (row.data as { links?: unknown }).links : null
  if (!links || typeof links !== 'object' || Array.isArray(links)) return {}
  return Object.fromEntries(Object.entries(links as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
}

/** The pro ids of every rostered `apifootball:X` the linker has since attached to a SOCCER identity. */
export async function linkedRosteredYouthIds(db: LinkMapDb & IdentityDb, rosteredIds: Iterable<string>): Promise<Set<string>> {
  const youthIds = [...new Set([...rosteredIds].filter(isSoccerYouthFreeAgentId).map((id) => id.slice(SOCCER_YOUTH_PROSPECT_ID_PREFIX.length)))]
  const out = new Set<string>()
  if (youthIds.length === 0) return out
  const links = await readLinkMap(db)
  const identityIds = [...new Set(youthIds.map((id) => links[id]).filter((v): v is string => Boolean(v)))]
  if (identityIds.length === 0) return out
  const rows = await db.playerIdentityMap.findMany({ where: { sport: 'SOCCER', id: { in: identityIds } }, select: { id: true, rollingInsightsId: true, sleeperId: true } })
  for (const r of rows) for (const id of [r.id, r.rollingInsightsId, r.sleeperId]) if (id) out.add(String(id))
  return out
}

/** The add / claim gate. Throws a user-facing message; returns quietly for every id it does not own. */
export async function assertSoccerYouthFreeAgencyAdd(
  db: SoccerYouthDb & LinkMapDb & IdentityDb,
  league: SoccerYouthFreeAgencyLeague,
  addPlayerId: string,
  leagueRosterPlayerData: readonly unknown[],
): Promise<void> {
  const addId = String(addPlayerId).trim()
  const offered = offersSoccerYouthFreeAgency(league)
  if (isSoccerYouthFreeAgentId(addId)) {
    if (!offered) throw new Error(SOCCER_YOUTH_NOT_IN_LEAGUE_MESSAGE)
    const loaded = await loadSoccerYouthProspects(db, { limit: Number.MAX_SAFE_INTEGER }).catch(() => null)
    if (!loaded) throw new Error(SOCCER_YOUTH_LIST_UNREADABLE_MESSAGE)
    if (!loaded.prospects.some((p) => p.playerId === addId)) throw new Error(SOCCER_YOUTH_NOT_ON_LIST_MESSAGE)
    return
  }
  if (!offered) return
  const rostered = new Set<string>()
  for (const data of leagueRosterPlayerData) for (const id of getRosterPlayerIds(data)) rostered.add(id)
  const linked = await linkedRosteredYouthIds(db, rostered).catch(() => new Set<string>())
  if (linked.has(addId)) throw new Error(LINKED_YOUTH_ROSTERED_MESSAGE)
}

/*
 * ── AWARD TIME ── the NHL rule (`nhlProspectFreeAgency.ts`), for an `apifootball:` claim:
 *  - linked to a SOCCER identity, and none of that man's ids on a roster → award under his pro id
 *    (`rollingInsightsId`, the id the SOCCER pool hands out; the identity id when he has none);
 *  - not linked, and still a youth on the stored pool → award `apifootball:X`;
 *  - any of his ids rostered, outside soccer dynasty, or off the list → fail as an unavailable player;
 *  - anything unreadable → fail (closed).
 */
export const SOCCER_YOUTH_AWARD_NOT_IN_LEAGUE_MESSAGE =
  'Player no longer available: academy prospects can only be claimed in soccer dynasty leagues.'
export const SOCCER_YOUTH_AWARD_NOT_ON_LIST_MESSAGE =
  'Player no longer available: he is not a current academy prospect on the stored Premier League 2 list.'
export const SOCCER_YOUTH_AWARD_UNREADABLE_MESSAGE =
  'This prospect could not be checked: the stored Premier League 2 list could not be read.'
const AWARD_TAKEN_BY_OTHER_MESSAGE = 'Player no longer available (awarded to another team in this run).'
const AWARD_TAKEN_BY_SELF_MESSAGE = 'Player no longer available.'

type AwardDecision =
  | { kind: 'award'; playerId: string; aliases: string[]; claimedPlayerId?: string }
  | { kind: 'fail'; message: string; extra?: Record<string, unknown> }

type AwardDb = SoccerYouthDb &
  LinkMapDb &
  IdentityDb & {
    sportsPlayer: {
      findMany(args: { where: { sport: string; OR: Array<{ source: string; externalId: { in: string[] } }> }; select: { id: true } }): Promise<Array<{ id: string }>>
    }
  }

export async function resolveSoccerYouthClaimAward(
  db: AwardDb,
  league: SoccerYouthFreeAgencyLeague | null,
  claimedPlayerId: string,
  claimingRosterId: string,
  rosteredByPlayer: ReadonlyMap<string, string>,
): Promise<AwardDecision> {
  const addId = String(claimedPlayerId).trim()
  if (!league) return { kind: 'fail', message: SOCCER_YOUTH_AWARD_UNREADABLE_MESSAGE }
  if (!offersSoccerYouthFreeAgency(league)) return { kind: 'fail', message: SOCCER_YOUTH_AWARD_NOT_IN_LEAGUE_MESSAGE }
  const taken = (ids: Iterable<string>): AwardDecision | null => {
    for (const id of ids) {
      const owner = rosteredByPlayer.get(id)
      if (!owner) continue
      return { kind: 'fail', message: owner !== claimingRosterId ? AWARD_TAKEN_BY_OTHER_MESSAGE : AWARD_TAKEN_BY_SELF_MESSAGE, extra: { competingRosterId: owner } }
    }
    return null
  }
  const takenAsClaimed = taken([addId])
  if (takenAsClaimed) return takenAsClaimed

  const youthId = addId.slice(SOCCER_YOUTH_PROSPECT_ID_PREFIX.length)
  const links = await readLinkMap(db).catch(() => null)
  if (!links) return { kind: 'fail', message: SOCCER_YOUTH_AWARD_UNREADABLE_MESSAGE }
  const identityId = links[youthId]
  if (identityId) {
    const people = await db.playerIdentityMap
      .findMany({ where: { sport: 'SOCCER', id: { in: [identityId] } }, select: { id: true, rollingInsightsId: true, sleeperId: true } })
      .catch(() => null)
    if (!people) return { kind: 'fail', message: SOCCER_YOUTH_AWARD_UNREADABLE_MESSAGE }
    const person = people[0]
    if (person) {
      const riId = person.rollingInsightsId ? String(person.rollingInsightsId) : null
      // Pool rows for the same man, each id asked only of the source that speaks it: his Rolling Insights row, and an
      // `api_football` row keyed by this very API-Football id (737 SOCCER pool rows are). Never a bare id across sources.
      const poolRows = await db.sportsPlayer
        .findMany({
          where: {
            sport: 'SOCCER',
            OR: [...(riId ? [{ source: 'rolling_insights', externalId: { in: [riId] } }] : []), { source: 'api_football', externalId: { in: [youthId] } }],
          },
          select: { id: true },
        })
        .catch(() => null)
      if (!poolRows) return { kind: 'fail', message: SOCCER_YOUTH_AWARD_UNREADABLE_MESSAGE }
      const proId = riId || person.id
      const aliases = [...new Set([proId, person.id, ...(person.sleeperId ? [person.sleeperId] : []), ...poolRows.map((r) => r.id), addId].map(String))]
      const takenAsPro = taken(aliases)
      if (takenAsPro) return takenAsPro
      return { kind: 'award', playerId: proId, aliases, claimedPlayerId: addId }
    }
  }

  const loaded = await loadSoccerYouthProspects(db, { limit: Number.MAX_SAFE_INTEGER }).catch(() => null)
  if (!loaded) return { kind: 'fail', message: SOCCER_YOUTH_AWARD_UNREADABLE_MESSAGE }
  if (!loaded.prospects.some((p) => p.playerId === addId)) return { kind: 'fail', message: SOCCER_YOUTH_AWARD_NOT_ON_LIST_MESSAGE }
  return { kind: 'award', playerId: addId, aliases: [addId] }
}
