import { identityNameKey, SOCCER_YOUTH_LINKS_CACHE_KEY } from '@/lib/redraft/rosterGameLogIdBridge'
import { parseSoccerYouthSnapshot, SOCCER_YOUTH_CACHE_KEY, SOCCER_YOUTH_MAX_AGE, type SoccerYouthRow } from './soccerYouthProspects'

/**
 * Links a soccer youth prospect to the pro player he becomes (owner, 2026-11-30: soccer "Called up!").
 *
 * A youth is drafted as `apifootball:<API-Football id>` and nothing scores that id. Once he is in our SOCCER player
 * pool, this records `apiFootballId → PlayerIdentityMap.id` in one `sportsDataCache` row (SOCCER game logs are keyed
 * by that identity id — measured, 5,000 of 5,000 recent rows). The scoring bridge (`bridgeRosterIdsToGameLogIds`) then
 * maps `apifootball:<id>` to the identity's game logs, and the lineup screen's
 * "Called up!" flag (`lib/devy/prospectCallUps.ts`) is read through that same bridge — so the flag and his first
 * points arrive together, exactly as for MLB/NHL. Scheduled writer only; reads the stored youth pool, calls no provider.
 *
 * THE RULE. A youth row links to an identity only when ALL of these hold:
 *   1. he is within the prospect age (`SOCCER_YOUTH_MAX_AGE`), so nobody outside the draftable pool is linked;
 *   2. no other youth row has his name, and exactly ONE SOCCER identity has it (normalized or canonical name);
 *   3. that identity's birth date, WHEN IT HAS ONE, is his birth date — a present, different date refuses. ⚠ Only
 *      121 of 4,335 SOCCER identities carry a `dob` (2026-11-30), so for most this is a name-only link; rule 2's
 *      uniqueness on BOTH sides is what keeps it safe, and a refusal leaves him unlinked rather than guessed;
 *   4. he is not linked yet, and no other youth is linked to that identity.
 *
 * 🛑 WHY NOT `PlayerIdentityMap.apiSportsId`, THE OBVIOUS COLUMN. SOCCER Rolling Insights ids run 1–4876 and
 * API-Football ids overlap that range; `identityWhereForLeagueId` and the trade ledger OR a bare number across
 * `apiSportsId`, so a youth id there would answer lookups for another player. A prefixed value would instead break
 * `apiSportsHeadshotUrl` and the `api_football` game-log import, which read that column as a bare id. The map
 * touches no shared column and needs no migration.
 *
 * ADDITIVE ONLY. An existing link is never changed or dropped, so a player who later shares a name with someone new
 * keeps the link he earned while he was unique.
 */
export type SoccerIdentity = { id: string; normalizedName: string | null; canonicalName: string | null; dob: string | null }

export type SoccerYouthLinkCounts = {
  youth: number
  eligible: number
  linked: number
  alreadyLinked: number
  noIdentity: number
  ambiguousName: number
  dobMismatch: number
  identityTaken: number
}

export function planSoccerYouthLinks(
  rows: readonly SoccerYouthRow[],
  identities: readonly SoccerIdentity[],
  now: Date,
  existing: Readonly<Record<string, string>> = {},
): { links: Array<{ identityId: string; apiFootballId: string }>; counts: SoccerYouthLinkCounts } {
  const counts: SoccerYouthLinkCounts = { youth: rows.length, eligible: 0, linked: 0, alreadyLinked: 0, noIdentity: 0, ambiguousName: 0, dobMismatch: 0, identityTaken: 0 }
  const minBirthYear = now.getUTCFullYear() - SOCCER_YOUTH_MAX_AGE

  const youthByName = new Map<string, number>()
  const eligible: Array<{ id: string; key: string; birthDate: string }> = []
  for (const [rawId, name, birthDate] of rows) {
    const id = rawId.trim()
    const key = identityNameKey(name)
    const year = /^\d{4}-\d{2}-\d{2}$/.test(birthDate) ? Number(birthDate.slice(0, 4)) : NaN
    if (!id || !key || !Number.isFinite(year) || year < minBirthYear) continue
    eligible.push({ id, key, birthDate })
    youthByName.set(key, (youthByName.get(key) ?? 0) + 1)
  }
  counts.eligible = eligible.length

  const identitiesByName = new Map<string, Set<string>>()
  const identityById = new Map<string, SoccerIdentity>()
  const linkedIdentities = new Set(Object.values(existing))
  for (const identity of identities) {
    identityById.set(identity.id, identity)
    for (const key of new Set([identityNameKey(identity.normalizedName), identityNameKey(identity.canonicalName)].filter(Boolean))) {
      identitiesByName.set(key, (identitiesByName.get(key) ?? new Set()).add(identity.id))
    }
  }

  const links: Array<{ identityId: string; apiFootballId: string }> = []
  const claimed = new Set<string>()
  for (const youth of eligible) {
    if (existing[youth.id]) { counts.alreadyLinked++; continue }
    const candidates = [...(identitiesByName.get(youth.key) ?? [])]
    if (candidates.length === 0) { counts.noIdentity++; continue }
    if (candidates.length > 1 || (youthByName.get(youth.key) ?? 0) > 1) { counts.ambiguousName++; continue }
    const identity = identityById.get(candidates[0])!
    const dob = identity.dob?.trim().slice(0, 10)
    if (dob && dob !== youth.birthDate) { counts.dobMismatch++; continue }
    if (linkedIdentities.has(identity.id) || claimed.has(identity.id)) { counts.identityTaken++; continue }
    claimed.add(identity.id)
    links.push({ identityId: identity.id, apiFootballId: youth.id })
  }
  counts.linked = links.length
  return { links, counts }
}

export type SoccerYouthLinkDb = {
  sportsDataCache: {
    findUnique(args: { where: { cacheKey: string }; select: { data: true } }): Promise<{ data: unknown } | null>
    upsert(args: { where: { cacheKey: string }; create: { cacheKey: string; data: never; expiresAt: Date }; update: { data: never; expiresAt: Date } }): Promise<unknown>
  }
  playerIdentityMap: {
    findMany(args: { where: { sport: string }; select: { id: true; normalizedName: true; canonicalName: true; dob: true } }): Promise<SoccerIdentity[]>
  }
}

const LINKS_TTL_MS = 400 * 86_400_000

function readLinks(data: unknown): Record<string, string> {
  const links = data && typeof data === 'object' ? (data as { links?: unknown }).links : null
  if (!links || typeof links !== 'object' || Array.isArray(links)) return {}
  return Object.fromEntries(Object.entries(links as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
}

export async function linkSoccerYouthIdentities(
  db: SoccerYouthLinkDb,
  opts: { now?: Date; dryRun?: boolean } = {},
): Promise<SoccerYouthLinkCounts & { written: number; totalLinks: number; skipped?: 'no youth pool' }> {
  const now = opts.now ?? new Date()
  const [poolRow, linkRow] = await Promise.all([
    db.sportsDataCache.findUnique({ where: { cacheKey: SOCCER_YOUTH_CACHE_KEY }, select: { data: true } }),
    db.sportsDataCache.findUnique({ where: { cacheKey: SOCCER_YOUTH_LINKS_CACHE_KEY }, select: { data: true } }),
  ])
  const existing = readLinks(linkRow?.data)
  const snapshot = parseSoccerYouthSnapshot(poolRow?.data)
  if (!snapshot || snapshot.rows.length === 0) {
    return { youth: 0, eligible: 0, linked: 0, alreadyLinked: 0, noIdentity: 0, ambiguousName: 0, dobMismatch: 0, identityTaken: 0, written: 0, totalLinks: Object.keys(existing).length, skipped: 'no youth pool' }
  }
  const identities = await db.playerIdentityMap.findMany({
    where: { sport: 'SOCCER' },
    select: { id: true, normalizedName: true, canonicalName: true, dob: true },
  })
  const { links, counts } = planSoccerYouthLinks(snapshot.rows, identities, now, existing)
  const merged = { ...existing }
  for (const link of links) merged[link.apiFootballId] = link.identityId
  if (!opts.dryRun && links.length > 0) {
    const data = { links: merged, at: now.toISOString() } as never
    const expiresAt = new Date(now.getTime() + LINKS_TTL_MS)
    await db.sportsDataCache.upsert({
      where: { cacheKey: SOCCER_YOUTH_LINKS_CACHE_KEY },
      create: { cacheKey: SOCCER_YOUTH_LINKS_CACHE_KEY, data, expiresAt },
      update: { data, expiresAt },
    })
  }
  return { ...counts, written: opts.dryRun ? 0 : links.length, totalLinks: Object.keys(merged).length }
}
