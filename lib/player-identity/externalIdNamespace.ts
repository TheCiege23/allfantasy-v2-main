/**
 * Which id space a `SportsPlayer.externalId` is written in, and how to query it safely.
 *
 * ⚠ `externalId` IS FOUR NAMESPACES IN ONE COLUMN, AND THE FORMAT DOES NOT IDENTIFY THEM.
 * Measured on production 2026-08-27:
 *
 *   rolling_insights  bare numeric   113,669
 *   sleeper           sleeper:*       11,896
 *   thesportsdb       tsdb_*           5,852
 *   cfbd              bare numeric     5,226
 *   api_football      bare numeric       737
 *   backfill          bare numeric       261
 *
 * Three different sources write bare numerics, so only `source` says which space a row is in.
 * The spaces overlap: 42,032 bare-numeric ids also exist as a Sleeper id and 42,031 of those
 * are a DIFFERENT PERSON — one coincidental true match in the whole table. A numeric match
 * between the Sleeper space and the provider spaces is not weak evidence, it is none.
 *
 * ⚠ THIS HAS ALREADY SHIPPED WRONG DATA TWICE. `getPlayerDataForSurface` served 211 players
 * another player's photograph, because it keyed one map by both columns and its tie-break
 * ranked `rolling_insights` above `sleeper`, actively preferring the impostor.
 * `sleeperPlayerCrosswalk` had the same shape and leaked name, position and team as well.
 *
 * The rule this module exists to make easy: NEVER look a Sleeper id up against `externalId`.
 * `SportsPlayer` has a dedicated `sleeperId` column — use `sleeperIdWhere`. Provider ids belong
 * against `externalId` and must be scoped by `source` — use `providerIdWhere`.
 */

import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { declaredRollingInsightsIds } from './declaredRollingInsightsId'

/** The id spaces `SportsPlayer` rows are written in. */
export type IdNamespace =
  | 'sleeper'
  | 'rolling_insights'
  | 'thesportsdb'
  | 'cfbd'
  | 'api_football'
  /** A row whose source we do not recognise; treat its `externalId` as unjoinable. */
  | 'unknown'

/**
 * Sources whose `externalId` is a bare number.
 *
 * These are the dangerous ones: they are numerically indistinguishable from a Sleeper id and
 * from each other, so a query that filters `externalId` without `source` can match any of them.
 */
export const BARE_NUMERIC_SOURCES: readonly string[] = ['rolling_insights', 'cfbd', 'api_football', 'backfill']

const SOURCE_TO_NAMESPACE: Record<string, IdNamespace> = {
  sleeper: 'sleeper',
  rolling_insights: 'rolling_insights',
  thesportsdb: 'thesportsdb',
  cfbd: 'cfbd',
  api_football: 'api_football',
}

/** The namespace a row's `externalId` is written in, decided by its `source`. */
export function externalIdNamespace(source: string | null | undefined): IdNamespace {
  return SOURCE_TO_NAMESPACE[String(source ?? '').trim().toLowerCase()] ?? 'unknown'
}

/** True when this source writes a bare number, and so cannot be told apart by id shape alone. */
export function isBareNumericSource(source: string | null | undefined): boolean {
  return BARE_NUMERIC_SOURCES.includes(String(source ?? '').trim().toLowerCase())
}

/**
 * Look players up BY SLEEPER ID.
 *
 * ⚠ QUERIES THE `sleeperId` COLUMN, NOT `externalId`, AND THAT IS THE WHOLE POINT. Sleeper-sourced
 * rows store `sleeper:8144` in `externalId`, so a bare `8144` never matches them there — it
 * matches a Rolling Insights row for someone else instead. That is not a near miss, it is the
 * documented failure: the bare id is a valid RI id belonging to a different player.
 *
 * The prefixed form is accepted too, because it is the same row reached by its own spelling.
 */
export function sleeperIdWhere(sleeperIds: readonly string[], sport?: string) {
  const ids = [...new Set(sleeperIds.map((id) => String(id ?? '').trim()).filter(Boolean))]
  return {
    ...(sport ? { sport: sport.toUpperCase() } : {}),
    OR: [
      { sleeperId: { in: ids } },
      { externalId: { in: ids.map((id) => `sleeper:${id}`) } },
    ],
  }
}

/**
 * Look players up by Sleeper id when the ids come from SEVERAL leagues of different sports.
 *
 * 🛑 A SLEEPER ID IS NOT A PERSON UNTIL ITS SPORT IS KNOWN. Sleeper numbers each sport
 * separately: NFL 1466 is Travis Kelce, NBA 1466 is JaVale McGee, NFL 4866 is Saquon Barkley and
 * NBA 4866 AJ Dybantsa — every pair `source='sleeper'` in `SportsPlayer`. A dashboard that reads a
 * user's NFL and NBA rosters in one `sleeperId IN (...)` gets both people under each id. This
 * builds one `(sport, sleeperId IN ids)` arm per sport, so a row comes back only in a sport where
 * that id is actually rostered. Entries with no sport are dropped, not widened: an unscoped arm is
 * the bug. No arms → `OR: []`, which Prisma reads as "match nothing".
 *
 * Keying the RESULT is still the caller's job: if one id is rostered in two sports, an id-keyed
 * map cannot hold both — `composePlayerIdentities` refuses such an id rather than picking.
 */
export function sleeperIdsBySportWhere(
  bySport: Iterable<readonly [string | null | undefined, Iterable<string | null | undefined>]>,
) {
  const merged = new Map<string, Set<string>>()
  for (const [rawSport, rawIds] of bySport) {
    const sport = String(rawSport ?? '').trim().toUpperCase()
    if (!sport) continue
    const set = merged.get(sport) ?? new Set<string>()
    for (const id of rawIds) {
      const v = String(id ?? '').trim()
      if (v) set.add(v)
    }
    if (set.size) merged.set(sport, set)
  }
  return { OR: [...merged].map(([sport, ids]) => ({ sport, sleeperId: { in: [...ids] } })) }
}

/**
 * Look players up by OUR row id or a Sleeper id — the two spellings a native league's player ids
 * come in (its pools are seeded from Sleeper; some paths store `SportsPlayer.id`).
 *
 * ⚠ STILL NEVER A BARE ID AGAINST `externalId`. The old spelling of this — `id IN ids OR externalId
 * IN ids` — could reach a Sleeper-id'd player ONLY through a Rolling Insights row for somebody else,
 * because Sleeper's own rows store `sleeper:<id>` there (2026-09-29: 422 of the top 900 week-4
 * projections had such an impostor). A caller must key its results with `playerRowKeys`, not by
 * `externalId`, or the impostor comes back in through the map.
 */
export function ourIdOrSleeperIdWhere(ids: readonly string[], sport?: string) {
  const clean = [...new Set(ids.map((id) => String(id ?? '').trim()).filter(Boolean))]
  const bySleeper = sleeperIdWhere(clean)
  return {
    ...(sport ? { sport: sport.toUpperCase() } : {}),
    OR: [{ id: { in: clean } }, ...bySleeper.OR],
  }
}

/**
 * The ids a `SportsPlayer` row may be looked up BY, in the Sleeper/our-row space: its own `id` and
 * its `sleeperId`. Never its `externalId` — for a Rolling Insights, CFBD, API-Football or backfill
 * row that is the provider's own number, which collides with Sleeper's for a different person.
 */
export function playerRowKeys(row: { id?: string | null; sleeperId?: string | null }): string[] {
  return [row.id, row.sleeperId].map((k) => String(k ?? '').trim()).filter(Boolean)
}

/**
 * Rows from a `sleeperIdWhere` read, keyed by Sleeper id. Several rows can carry one Sleeper id
 * (Sleeper's own plus the RI / TheSportsDB rows the crosswalk stamped) — one person, but Sleeper's
 * row holds the fantasy-shaped fields (`QB`, `CAR`), so it wins; otherwise the first row found.
 */
export function indexBySleeperId<T extends { sleeperId?: string | null; source?: string | null }>(rows: readonly T[]): Map<string, T> {
  const out = new Map<string, T>()
  for (const row of rows) {
    const key = String(row.sleeperId ?? '').trim()
    if (!key) continue
    const held = out.get(key)
    if (!held || (row.source === 'sleeper' && held.source !== 'sleeper')) out.set(key, row)
  }
  return out
}

/**
 * Can this id be a Sleeper id? Only in NFL — the one sport whose `SportsPlayer` rows carry Sleeper
 * ids (13,838 NFL rows; ZERO in NBA, MLB, NHL, NCAAB, NCAAF and SOCCER, measured 2026-09-29) — and
 * only as a bare number. `name:Josh Allen:QB:BUF` (backfill) and `tsdb_34415964` (TheSportsDB)
 * describe their own space, so they can never be mistaken for one.
 */
export function mayBeSleeperId(id: string, sport: string | null | undefined): boolean {
  return String(sport ?? '').trim().toUpperCase() === 'NFL' && /^\d+$/.test(String(id ?? '').trim())
}

/**
 * Look ids up against `externalId` when they CANNOT be Sleeper ids — a native league's
 * self-describing ids, or a provider's numbers in a sport Sleeper does not cover (a native NHL
 * roster holds Rolling Insights ids, and `externalId` is the only place they are named).
 *
 * Any id that `mayBeSleeperId` is DROPPED rather than matched: in NFL a bare number reaching
 * `externalId` finds Rolling Insights' or the backfill's player of that number, who is someone else
 * (Sleeper 9228 is Bryce Young; RI 9228 is an offensive tackle). Those go through `sleeperIdWhere`.
 * Sleeper's own rows are excluded too — their `externalId` is `sleeper:<id>`, never a bare token.
 */
export function nonSleeperExternalIdWhere(ids: readonly string[], sport: string) {
  const s = sport.toUpperCase()
  const clean = [...new Set(ids.map((id) => String(id ?? '').trim()).filter((id) => id && !mayBeSleeperId(id, s)))]
  return {
    sport: s,
    source: { not: 'sleeper' },
    externalId: { in: clean },
  }
}

/**
 * A league's player ids (roster, draft pick, queue), split by the id space they are in — so each
 * half is asked only of the column that speaks it:
 *
 *   - `sleeperIds`   → `sleeperIdWhere`, keyed with `indexBySleeperId`
 *   - `providerIds`  → `nonSleeperExternalIdWhere`, keyed by `externalId`
 *
 * Sleeper league: every id is a Sleeper id. Native league: a bare number in NFL is a Sleeper id
 * (native pools are seeded from Sleeper); everything else is self-describing (`name:…`, `tsdb_…`)
 * or a provider's number in a sport Sleeper does not cover (a native NHL draft holds Rolling
 * Insights ids). Any other platform: NEITHER — its ids are its own, and one read as a Sleeper id
 * or an `externalId` names a stranger. An ESPN roster that came through `sleeperReadableRosters`
 * is in Sleeper's space already; say so with `translated`.
 *
 * Measured on production 2026-09-29: of 6,692 Sleeper-league draft picks, EVERY id is a Sleeper id
 * and 3,558 of them also match a Rolling Insights / backfill `externalId` row for a DIFFERENT
 * person — the three-column `OR` this replaces resolved half the board to a stranger.
 */
export function leagueIdSpaces(
  ids: readonly string[],
  sport: string | null | undefined,
  platform: string | null | undefined,
  opts: { translated?: boolean } = {},
): { sleeperIds: string[]; providerIds: string[] } {
  const clean = [...new Set(ids.map((id) => String(id ?? '').trim()).filter(Boolean))]
  const p = String(platform ?? '').trim().toLowerCase()
  if (p === 'sleeper' || (opts.translated && p === 'espn')) return { sleeperIds: clean, providerIds: [] }
  if (!isNativePlatform(p)) return { sleeperIds: [], providerIds: [] }
  const sleeperIds = clean.filter((id) => mayBeSleeperId(id, sport))
  return { sleeperIds, providerIds: clean.filter((id) => !mayBeSleeperId(id, sport)) }
}

/** The `PlayerIdentityMap` columns a league's own player ids can be written in. */
export type LeagueIdentityColumn = 'sleeperId' | 'espnId' | 'mflId' | 'fleaflickerId' | 'fantraxId' | 'rollingInsightsId'

const PLATFORM_IDENTITY_COLUMN: Record<string, LeagueIdentityColumn> = {
  sleeper: 'sleeperId',
  espn: 'espnId',
  mfl: 'mflId',
  fleaflicker: 'fleaflickerId',
  fantrax: 'fantraxId',
}

export type LeagueIdentityLookup = {
  column: LeagueIdentityColumn
  /** What to ask the column for. */
  ids: string[]
  /** Set only when the column holds something other than the roster id itself: its value → the roster id. */
  rosterIdByValue?: ReadonlyMap<string, string>
}

/** The roster id a column value was asked for. Every caller that files a row under a league id goes through this. */
export function rosterIdOfValue(lookup: LeagueIdentityLookup, value: string): string {
  return lookup.rosterIdByValue?.get(value) ?? value
}

/**
 * A league's player ids, grouped by the ONE `PlayerIdentityMap` column each is written in — the
 * identity-map counterpart of `leagueIdSpaces`.
 *
 * 🛑 NEVER ONE LIST AGAINST SEVERAL COLUMNS. `sleeperId OR rollingInsightsId OR espnId OR mflId …`
 * with the same ids finds a different person in every column the number happens to exist in:
 * Sleeper 9228 is Bryce Young, Rolling Insights 9228 is an offensive tackle, and 17 of 489 live ESPN
 * ids are somebody else's Sleeper id. A result keyed by every column then files the stranger under
 * the asked id.
 *
 * The platform decides: Sleeper, ESPN, MFL, Fleaflicker and Fantrax ids each have their own column.
 * A native league (and ids with no league, which are native-shaped) holds Sleeper ids for NFL bare
 * numbers and Rolling Insights ids for other sports' bare numbers (a native NHL roster). An imported
 * roster id that says it is ours (`rolling_insights:<id>`, a connected Yahoo league) is asked of that
 * column by its number. Anything else — Yahoo's own keys, an unknown platform, a self-describing
 * `name:`/`tsdb_` token — has no column and resolves to nobody.
 */
export function leagueIdentityColumns(
  ids: readonly string[],
  sport: string | null | undefined,
  platform: string | null | undefined,
): LeagueIdentityLookup[] {
  const clean = [...new Set(ids.map((id) => String(id ?? '').trim()).filter(Boolean))]
  if (clean.length === 0) return []
  const p = String(platform ?? '').trim().toLowerCase()
  const own = PLATFORM_IDENTITY_COLUMN[p]
  if (own) return [{ column: own, ids: clean }]
  if (!isNativePlatform(p)) {
    const declared = declaredRollingInsightsIds(clean)
    return declared.size ? [{ column: 'rollingInsightsId', ids: [...declared.keys()], rosterIdByValue: declared }] : []
  }
  const { sleeperIds, providerIds } = leagueIdSpaces(clean, sport, p)
  const riIds = providerIds.filter((id) => /^\d+$/.test(id))
  return [
    ...(sleeperIds.length ? [{ column: 'sleeperId' as const, ids: sleeperIds }] : []),
    ...(riIds.length ? [{ column: 'rollingInsightsId' as const, ids: riIds }] : []),
  ]
}

/**
 * Look players up by a PROVIDER's own id, scoped to that provider.
 *
 * The `source` argument is required rather than optional on purpose: an unscoped `externalId`
 * filter is the bug this module exists to prevent, so there is no way to spell one here.
 */
export function providerIdWhere(
  source: Exclude<IdNamespace, 'unknown' | 'sleeper'> | 'sleeper',
  externalIds: readonly string[],
  sport?: string,
) {
  const ids = [...new Set(externalIds.map((id) => String(id ?? '').trim()).filter(Boolean))]
  return {
    source,
    externalId: { in: ids },
    ...(sport ? { sport: sport.toUpperCase() } : {}),
  }
}

/**
 * Two names for the same person, allowing for how differently sources spell them.
 *
 * ⚠ THE LAST LINE OF DEFENCE WHEN AN ID MATCH CANNOT BE SCOPED. Where a query has to accept
 * ids of unknown provenance, the row it finds should still be checked against the name before
 * it is used. This is the same guard `getPlayerDataForSurface` applies; it is duplicated here
 * so callers migrating off unscoped lookups have it to hand rather than reinventing it.
 */
export function playerNamesAgree(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (s: string | null | undefined) =>
    String(s ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z]/g, '')
      .replace(/(jr|sr|ii|iii|iv|v)$/, '')
  const x = norm(a)
  const y = norm(b)
  if (!x || !y) return false
  if (x === y) return true
  // Coastal Carolina listed the same #23 RB as Dominic Knicely in its 2025 guide
  // and Dominic Lee-Knicely on its 2026 roster. Keep this verified alias exact.
  return [x, y].sort().join('|') === 'dominicknicely|dominicleeknicely'
}

/**
 * The `PlayerIdentityMap` filter for ONE league id. An NFL bare number is a Sleeper id
 * (`mayBeSleeperId`), so it is asked of `sleeperId` alone: ORing it across `rollingInsightsId`,
 * `espnId`, `apiSportsId` and the rest finds whichever provider uses that number for somebody else
 * (Sleeper 8394 is Percy Butler; RI 8394 is Rome Odunze). Any other id keeps every column.
 */
export function identityWhereForLeagueId(rawId: string, sport: string) {
  const id = String(rawId ?? '').trim()
  if (mayBeSleeperId(id, sport)) return { sleeperId: id }
  return {
    OR: [
      { sleeperId: id },
      { fantasyCalcId: id },
      { rollingInsightsId: id },
      { apiSportsId: id },
      { espnId: id },
      { clearSportsId: id },
    ],
  }
}
