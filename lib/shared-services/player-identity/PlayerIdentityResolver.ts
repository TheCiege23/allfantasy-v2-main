/** The same sport-scoped batch path serves individual players and whole rosters. */
import { declaredRollingInsightsIds } from '@/lib/player-identity/declaredRollingInsightsId'
import { identitySleeperColumn } from '@/lib/player-identity/identityMapSleeperColumn'
import { prisma } from '@/lib/prisma'
import { getTeamInfo, normalizePlayerName, normalizePositionForSport } from '@/lib/team-abbrev'
import { tidyPlayerName } from '@/lib/player-match/displayNameCasing'
import { relatedFirstNames } from '@/lib/player-identity/nflFantraxIdentityPlan'
import { getProviderCapability } from './ProviderAdapters'
import { defaultResolutionCache, type InMemoryResolutionCache } from './ResolutionCache'
import type { AliasMap, CanonicalPlayer, ProviderPlayerRef, ResolutionResult } from './types'

export interface ResolveOptions {
  cache?: InMemoryResolutionCache
  aliasMap?: AliasMap
}

export type PlayerIdentityMapRow = {
  id: string
  canonicalName: string
  normalizedName: string
  position: string | null
  currentTeam: string | null
  sport: string
  fantraxId?: string | null
  sleeperNbaId?: string | null
  dob?: string | null
  sleeperId: string | null
  espnId: string | null
  mflId: string | null
  fleaflickerId: string | null
  rollingInsightsId?: string | null
}

export const IDENTITY_MAP_SELECT = {
  id: true,
  canonicalName: true,
  normalizedName: true,
  position: true,
  currentTeam: true,
  sport: true,
  sleeperNbaId: true,
  fantraxId: true,
  dob: true,
  sleeperId: true,
  espnId: true,
  mflId: true,
  fleaflickerId: true,
  rollingInsightsId: true,
} as const

/**
 * ⚠ THIS MUST STAY THE WRITER'S FUNCTION, NOT A LOOKALIKE. `normalizedName` is
 * produced by `normalizePlayerName` in `lib/team-abbrev.ts` — that is what
 * `lib/sports-data/multiSportIdentityMap.ts` stamps on every row it ingests. A
 * reader that normalizes even slightly differently matches nothing at all.
 *
 * This function previously stripped `[^a-z0-9]`, which removes the SPACE that the
 * writer keeps. Measured on production 2026-08-28, that made `resolveByName` dead
 * on arrival: of 9,563 NFL rows only **4** had a `normalizedName` it could ever
 * produce (and those 4 only by accident — see the J.R. note below). Across all
 * 65,152 rows the reachable total was 127. Delegating to the writer's own
 * function takes NFL to 9,425/9,563 and every other sport to 100%.
 *
 * The residual 138 NFL rows are a second, older writer's convention that keeps
 * periods (`'a.j. terrell'`, `'james pearce jr.'`); they need a data backfill, not
 * a weaker normalizer here — loosening this to match them would re-break the 9,425.
 *
 * ⚠ Known upstream defect, deliberately NOT worked around here: the writer's
 * suffix strip is unanchored, so a player whose FIRST name is "J.R." loses it —
 * `'J.R. Sweezy'` is stored as `'sweezy'`. Four NFL rows are affected. Because we
 * now share the writer's function we still match those rows exactly; fixing the
 * anchor is a writer change plus a re-sync, not a read-side patch.
 */
export function normalizePlayerNameForResolution(name: string | null | undefined): string {
  return normalizePlayerName(name ?? '')
}

function toCanonicalPlayer(row: PlayerIdentityMapRow): CanonicalPlayer {
  return {
    canonicalPlayerId: row.id,
    canonicalName: tidyPlayerName(row.canonicalName, row.sport),
    normalizedName: row.normalizedName,
    position: row.position,
    team: row.currentTeam,
    sport: row.sport,
    providerIds: {
      sleeper: identitySleeperColumn(row.sport) === 'sleeperNbaId' ? row.sleeperNbaId ?? null : row.sport === 'NFL' ? row.sleeperId : null,
      fantrax: row.fantraxId ?? null,
      espn: row.espnId,
      mfl: row.mflId,
      fleaflicker: row.fleaflickerId,
    },
  }
}

function unresolvedResult(input: ProviderPlayerRef, reason: string): ResolutionResult {
  return {
    input,
    player: null,
    confidence: 'unresolved',
    source: 'unresolved',
    resolvedAt: new Date().toISOString(),
    diagnostics: { matchedField: null, candidateCount: 0, tiedCandidates: 0, reason },
  }
}

/**
 * Real disambiguation scoring — adapted from `lib/unified-player-service.ts`'s
 * `disambiguateCandidate`, kept provider-neutral and dependency-free here.
 *
 * ⚠ A POSITION MISMATCH SCORES -3, so a hint in a different vocabulary actively
 * selects the WRONG row rather than merely failing to help. Both sides are
 * therefore folded through `normalizePositionForSport` — the same function the
 * ingest writer applies — before they are compared. Measured 2026-08-28 against
 * `player_season_stats` (Rolling Insights, the finest-grained vocabulary in the
 * repo): raw comparison agreed with `PlayerIdentityMap.position` on 1,326 of 1,973
 * NFL names, because the stats table carries CB/S/OT/DT where the identity map
 * carries the coarse DB/OL buckets. Folding both sides takes that to 1,911/1,973.
 * The residue is genuine tweener reclassification (LB↔DL) plus `G`, which
 * `POSITION_CANONICAL` does not map.
 *
 * `teamHint` has no penalty branch (+4 or 0), so it is safe to pass raw.
 */
export function disambiguate(
  candidates: PlayerIdentityMapRow[],
  positionHint?: string | null,
  teamHint?: string | null
): { best: PlayerIdentityMapRow; candidateCount: number; tiedCandidates: number } {
  if (candidates.length === 1) {
    return { best: candidates[0], candidateCount: 1, tiedCandidates: 1 }
  }

  let best = candidates[0]
  let bestScore = -Infinity
  let tied = 0

  for (const c of candidates) {
    let score = 0
    if (positionHint && c.position) {
      // Fold to the writer's vocabulary on BOTH sides; comparing raw would penalise
      // a correct row purely for being stored as DB rather than CB.
      const hint = normalizePositionForSport(c.sport, positionHint)
      const stored = normalizePositionForSport(c.sport, c.position)
      score += stored === hint ? 5 : -3
    }
    if (teamHint && c.currentTeam) {
      score += c.currentTeam.toUpperCase() === teamHint.toUpperCase() ? 4 : 0
    }
    // Availability readers prefer the populated twin. The canonical resolver
    // below requires unique evidence and never uses this ranking to join IDs.
    if (c.sleeperId) score += 1
    if (c.espnId) score += 1

    if (score > bestScore) {
      best = c
      bestScore = score
      tied = 1
    } else if (score === bestScore) {
      tied += 1
    }
  }

  return { best, candidateCount: candidates.length, tiedCandidates: tied }
}

function group<T>(rows: T[], key: (row: T) => string | null | undefined) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const id = key(row)
    if (!id) continue
    const list = groups.get(id) ?? []
    list.push(row)
    groups.set(id, list)
  }
  return groups
}

export async function resolvePlayer(ref: ProviderPlayerRef, options: ResolveOptions = {}): Promise<ResolutionResult> {
  return (await resolvePlayers([ref], options))[0]!
}

export async function resolvePlayers(refs: ProviderPlayerRef[], options: ResolveOptions = {}): Promise<ResolutionResult[]> {
  const cache = options.cache ?? defaultResolutionCache
  const results: ResolutionResult[] = []
  const pending: number[] = []
  const sportOf = (ref: ProviderPlayerRef) => ref.sport?.trim().toUpperCase() ?? ''
  const namespace = (ref: ProviderPlayerRef) => JSON.stringify([ref.provider, sportOf(ref)])
  refs.forEach((ref, i) => {
    const cached = ref.sourceId && cache.get(namespace(ref), ref.sourceId)
    if (cached) results[i] = { ...cached, input: ref, source: 'cache' }
    else pending.push(i)
  })

  for (const indices of group(pending, i => namespace(refs[i])).values()) {
    const first = refs[indices[0]]
    const sport = sportOf(first)
    const provider = first.provider
    const capability = getProviderCapability(provider)
    const ids = [...new Set(indices.map(i => refs[i].sourceId).filter((id): id is string => !!id))]
    /* Yahoo has no id column. A basketball, baseball or hockey player its import identified carries our own
       id instead, and that number means one man only within his sport. */
    const declared = provider === 'yahoo' && sport ? declaredRollingInsightsIds(ids) : new Map<string, string>()
    const column = provider === 'sleeper' ? identitySleeperColumn(sport)
      : declared.size ? 'rollingInsightsId'
      : capability.directIdSources.find(s => s.table === 'PlayerIdentityMap')?.column
    const columnIds = declared.size ? [...declared.keys()] : ids
    const scope = sport ? { sport } : {}
    const direct = column && columnIds.length ? await prisma.playerIdentityMap.findMany({
      where: { ...scope, [column]: { in: columnIds } }, select: IDENTITY_MAP_SELECT,
    }) : []
    const byId = group(direct, r => {
      const value = column ? r[column as keyof typeof r] : null
      return value && declared.size ? declared.get(value) : value
    })
    const missing = ids.filter(id => !byId.has(id))
    const catalog = provider === 'sleeper' && column && missing.length ? await prisma.sportsPlayer.findMany({
      where: { sport, sleeperId: { in: missing } },
      select: { sleeperId: true, name: true, position: true, team: true, sport: true },
    }) : []
    const secondary = group(catalog, r => r.sleeperId)
    const names = [...new Set(indices.map(i => refs[i]).filter(r => r.nameHint &&
      (!r.sourceId || (!byId.has(r.sourceId) && !secondary.has(r.sourceId))))
      .map(r => normalizePlayerNameForResolution(r.nameHint)).filter(Boolean))]
    const aliases = names.map(n => options.aliasMap?.[n]).filter((v): v is string => typeof v === 'string' && !!v)
    const candidates = names.length && sport ? await prisma.playerIdentityMap.findMany({
      where: { sport, OR: [{ normalizedName: { in: names } }, ...(aliases.length ? [{ id: { in: aliases } }] : [])] },
      select: IDENTITY_MAP_SELECT,
    }) : []
    const byName = group(candidates, r => r.normalizedName)
    // Names nobody is filed under may be the short or long form of one ("Cam Ward" / "Cameron Ward").
    const surnames = sport === 'NFL' ? [...new Set(indices.map(i => refs[i])
      .filter(r => r.teamHint && r.positionHint)
      .map(r => normalizePlayerNameForResolution(r.nameHint))
      .filter(n => names.includes(n) && !byName.has(n) && !options.aliasMap?.[n])
      .map(n => splitName(n).surname).filter(Boolean))] : []
    const bySurname = group(surnames.length ? await prisma.playerIdentityMap.findMany({
      where: { sport, OR: surnames.map(n => ({ normalizedName: { endsWith: ' ' + n } })) },
      select: IDENTITY_MAP_SELECT,
    }) : [], r => splitName(r.normalizedName).surname)
    for (const i of indices) {
      const ref = refs[i]
      const id = ref.sourceId ?? ''
      const exact = byId.get(id) ?? []
      const other = secondary.get(id) ?? []
      const now = new Date().toISOString()
      const match = (player: CanonicalPlayer, source: ResolutionResult['source'], field: string, count = 1) => {
        const isDirect = exact.length + other.length > 0
        const result: ResolutionResult = {
          input: ref, player, source, resolvedAt: now, confidence: isDirect ? 'direct' : 'name_match_confident',
          diagnostics: { matchedField: field, candidateCount: count, tiedCandidates: 1, reason: 'Unique match on ' + field },
        }
        if (isDirect) cache.set(namespace(ref), id, result)
        results[i] = result
      }
      if (exact.length > 1 || other.length > 1) {
        const count = exact.length + other.length
        const miss = unresolvedResult(ref, 'Multiple records claim this provider ID. Review required.')
        results[i] = { ...miss, diagnostics: { ...miss.diagnostics, candidateCount: count, tiedCandidates: count } }
      } else if (exact.length) {
        match(toCanonicalPlayer(exact[0]), 'player_identity_map_direct', column!)
      } else if (other.length) {
        const row = other[0]
        match({
          canonicalPlayerId: 'sportsplayer:' + sport + ':' + provider + ':' + id,
          canonicalName: row.name, normalizedName: normalizePlayerNameForResolution(row.name),
          position: row.position, team: row.team, sport, providerIds: { [provider]: id },
        }, 'sports_player_direct', 'SportsPlayer.sleeperId')
      } else {
        const name = normalizePlayerNameForResolution(ref.nameHint)
        const named = byName.get(name) ?? []
        const alias = options.aliasMap?.[name]
        const agrees = (r: PlayerIdentityMapRow) =>
          (!ref.birthDateHint || r.dob?.slice(0, 10) === ref.birthDateHint) &&
          (!ref.positionHint || !r.position || normalizePositionForSport(sport, r.position) === normalizePositionForSport(sport, ref.positionHint)) &&
          (!ref.teamHint || !r.currentTeam || sameClub(sport, ref.teamHint, r.currentTeam))
        const eligible = named.filter(agrees)
        const { first, surname } = splitName(name)
        const related = named.length || alias ? [] : (bySurname.get(surname) ?? []).filter(r =>
          r.currentTeam && r.position && agrees(r) && relatedFirstNames(first, splitName(r.normalizedName).first))
        const sole = eligible.length === 1 ? eligible[0] : soleRealRecord(ref, sport, eligible)
        const byShortName = related.length === 1 ? related[0] : soleRealRecord(ref, sport, related)
        if (sole) {
          match(toCanonicalPlayer(sole), 'player_identity_map_name_match', 'normalizedName', named.length)
        } else if (byShortName) {
          match(toCanonicalPlayer(byShortName), 'player_identity_map_name_match', 'surname, first name form, club and position', related.length)
        } else if (!named.length && alias && candidates.some(r => r.id === alias)) {
          match(toCanonicalPlayer(candidates.find(r => r.id === alias)!), 'alias_map', 'aliasMap')
        } else {
          const miss = unresolvedResult(ref, named.length ? 'Conflicting or ambiguous player evidence.' : 'No sport-scoped match.')
          results[i] = { ...miss, confidence: eligible.length > 1 ? 'name_match_ambiguous' : 'unresolved',
            diagnostics: { ...miss.diagnostics, candidateCount: named.length, tiedCandidates: eligible.length } }
        }
      }
    }
  }
  return results
}

function sameClub(sport: string, hint: string, current: string): boolean {
  if (hint.toUpperCase() === current.toUpperCase()) return true
  if (sport !== 'NFL' || !/^[a-z]{2,3}$/i.test(hint) || !/^[a-z]{2,3}$/i.test(current)) return false
  const club = getTeamInfo(hint)?.canonical
  return !!club && club === getTeamInfo(current)?.canonical
}

function splitName(normalized: string): { first: string; surname: string } {
  const at = normalized.indexOf(' ')
  return at < 0 ? { first: normalized, surname: '' } : { first: normalized.slice(0, at), surname: normalized.slice(at + 1) }
}

/**
 * One NFL player filed twice: a real record, and leftovers with no provider id at all (measured
 * 2026-12-22: 64 such groups, e.g. two "Chris Rodriguez, RB, JAX"; none with conflicting birth dates).
 * The real record is the answer only when name, club and position all agree and every other row is
 * empty. Two rows that each carry an id may be two people, so they stay ambiguous.
 */
function soleRealRecord(ref: ProviderPlayerRef, sport: string, rows: PlayerIdentityMapRow[]): PlayerIdentityMapRow | null {
  if (sport !== 'NFL' || rows.length < 2 || !ref.teamHint || !ref.positionHint) return null
  if (rows.some(r => !r.currentTeam || !r.position)) return null
  if (new Set(rows.flatMap(r => r.dob ? [r.dob.slice(0, 10)] : [])).size > 1) return null
  const real = rows.filter(r => r.sleeperId || r.espnId || r.mflId || r.fleaflickerId || r.fantraxId)
  return real.length === 1 && real[0].sleeperId ? real[0] : null
}
