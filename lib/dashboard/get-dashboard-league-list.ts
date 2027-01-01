/**
 * Shared league list for `/api/league/list` and dashboard SSR so My Leagues hydrates
 * immediately without waiting for a client-side fetch.
 */
import { leagueDeadlineWeek } from '@/lib/trade-deadline/leagueDeadlineWeek'
import { prisma } from '@/lib/prisma'
import { acceptedCoOwnerRosterId, coOwnerTableMissing } from '@/lib/team-coowners/access'
import { DEFAULT_SPORT } from '@/lib/sport-scope'
import { isRealLeague, EXCLUDED_VARIANTS } from '@/lib/leagues/leagueListFilter'
import { resolveLeagueListSeasonYear } from '@/lib/leagues/resolveLeagueListSeasonYear'
import type { ActivityLeagueEntry } from '@/lib/activity/types'
import { clientLeagueSettings } from '@/lib/league/clientLeagueSettings'
import { IMPORT_VIEWERS_KEY } from '@/lib/league/importViewers'
import { IMPORT_CO_COMMISSIONERS_KEY, isTournamentCoCommissioner, TOURNAMENT_CO_COMMISSIONERS_KEY } from '@/lib/league/tournamentCoCommissioners'
import { isImportedPlatform } from '@/lib/league/isNativeLeague'
import { tombstoneLookupKey } from '@/lib/league-delete/leagueTombstones'
import { pastedYahooLeague } from '@/lib/league-import/yahoo/pastedYahooLeague'
import { labelSameNamedLeagues } from '@/lib/dashboard/labelSameNamedLeagues'

const VARIANT_NOT_IN = Array.from(EXCLUDED_VARIANTS)

async function validCoOwnedLeagues(userId: string): Promise<string[]> {
  const invitations = await prisma.teamCoOwner?.findMany({ where: { userId, acceptedAt: { not: null } }, select: { leagueId: true } }).catch((error: unknown) => { if (coOwnerTableMissing(error)) return []; throw error }) ?? []
  const verified = await Promise.all(invitations.map(async ({ leagueId }) => await acceptedCoOwnerRosterId(leagueId, userId) ? leagueId : null))
  return verified.filter((id): id is string => id !== null)
}

/**
 * Leagues whose own settings name this viewer: a tournament or import co-commissioner, or a viewer who joined an
 * imported league with no team. A membership branch like the others, read apart from them.
 *
 * 🛑 NOT AS `settings` CLAUSES IN THE MEMBERSHIP QUERY, WHERE THEY WERE. No index covers them, so Postgres unpacked
 * every league's settings three times on every page of the site: 137 ms on average and never under 107, against
 * about 2 ms for the same query without them (production, 2026-12-31: 1,302 leagues, 4 of them with such a list).
 * `?|` looks once, and the lists are only opened for the few leagues that have one.
 *
 * It throws like any other membership read: a league missing here is one the viewer cannot open.
 */
async function leaguesNamingViewer(userId: string): Promise<string[]> {
  const viewer = JSON.stringify([userId])
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM leagues
    WHERE settings::jsonb ?| ARRAY[${TOURNAMENT_CO_COMMISSIONERS_KEY}, ${IMPORT_CO_COMMISSIONERS_KEY}, ${IMPORT_VIEWERS_KEY}]::text[]
      AND (settings::jsonb -> ${TOURNAMENT_CO_COMMISSIONERS_KEY}::text @> ${viewer}::jsonb
        OR settings::jsonb -> ${IMPORT_CO_COMMISSIONERS_KEY}::text @> ${viewer}::jsonb
        OR settings::jsonb -> ${IMPORT_VIEWERS_KEY}::text @> ${viewer}::jsonb)`
  return rows.map((row) => row.id)
}

/**
 * `NOT (sleeper import-shaped)` sub-clause shared by the full dashboard list and the lean activity
 * resolver: excludes Sleeper rows that are ranking/career-import artifacts rather than active plays.
 */
const NOT_SLEEPER_IMPORT_SHAPED = {
  NOT: {
    AND: [
      { platform: 'sleeper' as const },
      { leagueVariant: null },
      {
        OR: [
          { status: null },
          { importWins: { not: null } },
          { importLosses: { not: null } },
          { importFinalStanding: { not: null } },
        ],
      },
    ],
  },
}

/**
 * Lightweight league resolver for the League Buzz activity feed (`/api/shared/activity`), which
 * `useActivityFeed` polls every ~90s. The three activity sources only ever produce events for
 * leagues the viewer plays LIVE, and each needs only the minimal `ActivityLeagueEntry` shape:
 *   - collectSleeperActivity      → the viewer's real Sleeper leagues (live transactions API)
 *   - collectNativeLeagueActivity → native AllFantasy `leagues` rows (DB trades/waivers/chat)
 *   - collectRosterInjuryActivity → uses computeUserPlayerExposure, NOT this list at all
 *
 * So it resolves ONLY the native leagues + real Sleeper leagues and deliberately skips the entire
 * AF Legacy board (getLegacyLeagueBoardItems), tournaments, and the redraftSeason/leagueSeason
 * season-max groupBy that getDashboardLeagueListForUser runs to label the dashboard board. On the
 * real account with 543 AF Legacy leagues, that full resolution ran on every 90s poll and was a
 * primary contributor to the production 53200 OOM; here it collapses to two lean indexed queries
 * (measured: 9 native rows, 0 Sleeper — vs 547-league fan-out).
 *
 * AF Legacy rows are static historical season snapshots (`LegacyLeague`): a past-season Sleeper id
 * yields no current-week transactions, so dropping them from the Sleeper source surfaces nothing a
 * live feed would have shown, and matches the dashboard card fix (`league-card-fetch-policy.ts`)
 * that already skips `hasUnifiedRecord === false` rows.
 */
export async function getActivityLeaguesForUser(userId: string): Promise<ActivityLeagueEntry[]> {
  const [coOwnedLeagueIds, namedLeagueIds] = await Promise.all([
    validCoOwnedLeagues(userId),
    leaguesNamingViewer(userId).catch((err: unknown) => {
      console.error('[Activity Leagues] named leagues query failed', err)
      return [] as string[]
    }),
  ])
  const [nativeLeagues, sleeperLeagues, removedKeys] = await Promise.all([
    (prisma as any).league
      .findMany({
        where: {
          name: { not: null },
          AND: [
            {
              /*
               * ⚠ FOUR BRANCHES, NOT THREE — THE FOURTH IS THE LARGEST POPULATION.
               * This list is the membership predicate for the whole /core shell: the rail
               * is built from it, and `app/core/(shell)/[[...screen]]/page.tsx` gates `?league=`
               * on it ("a league query is also an authorization boundary"). So a league
               * missing here is a league the user cannot reach ANYWHERE in /core, by a
               * link or by hand.
               *
               * It listed only the three below and omitted `Roster.platformUserId`, which
               * `lib/league-access.ts` — the canonical predicate — calls the largest
               * membership population, because the `source_manager_id` and name-match
               * claim paths update ONLY `Roster`. Measured read-only on `.env.test`
               * (ep-muddy-leaf-adigvvph) 2026-09-16: of 444 roster-backed memberships,
               * 107 (24%) across 105 users were provable by this branch ALONE and were
               * therefore invisible. Production magnitude is unmeasured.
               *
               * ⚠ IT CANNOT ADMIT A STRANGER. `Roster.platformUserId` holds the PROVIDER's
               * id for an unclaimed team and is rewritten to the AllFantasy user id on
               * claim; `AppUser.id` is a uuid, so a Sleeper numeric id can never collide
               * with one. Matching it admits only genuinely claimed rosters.
               */
              OR: [
                { userId },
                { redraftMembers: { some: { userId } } },
                { teams: { some: { claimedByUserId: userId } } },
                { rosters: { some: { OR: [{ platformUserId: userId }, { managerUserId: userId }] } } },
                { id: { in: coOwnedLeagueIds } },
                // A co-commissioner granted by the tournament that created the league runs it without a
                // team (lib/league/tournamentCoCommissioners.ts); `assertLeagueMember` admits them too.
                // …and one who joined an already-imported league as its commissioner, with no team in it.
                // …and a league mate with no team who joined it as a viewer (lib/league/importViewers.ts).
                { id: { in: namedLeagueIds } },
              ],
            },
            { OR: [{ leagueVariant: null }, { leagueVariant: { notIn: VARIANT_NOT_IN } }] },
            NOT_SLEEPER_IMPORT_SHAPED,
          ],
        },
        orderBy: [{ season: 'desc' }, { name: 'asc' }],
        // Only the fields the activity sources + isRealLeague read — no rosters/teams includes.
        select: {
          id: true,
          name: true,
          sport: true,
          platform: true,
          platformLeagueId: true,
          leagueVariant: true,
          leagueSize: true,
          status: true,
          season: true,
          settings: true,
        },
      })
      .catch((err: unknown) => {
        console.error('[Activity Leagues] native leagues query failed', err)
        return [] as Array<Record<string, unknown>>
      }),
    (prisma as any).sleeperLeague
      .findMany({
        where: { userId, totalTeams: { gt: 0 } },
        orderBy: { lastSyncedAt: 'desc' },
        select: { id: true, name: true, sleeperLeagueId: true, totalTeams: true, season: true, status: true },
      })
      .catch((err: unknown) => {
        console.error('[Activity Leagues] sleeper leagues query failed', err)
        return [] as Array<Record<string, unknown>>
      }),
    removedLeagueKeysFor(userId),
  ])

  const native: ActivityLeagueEntry[] = (nativeLeagues as Array<Record<string, unknown>>)
    .filter((lg) =>
      isRealLeague({
        name: lg.name as string | null,
        leagueVariant: lg.leagueVariant as string | null,
        leagueSize: lg.leagueSize as number | null,
        status: lg.status as string | null,
        platform: lg.platform as string | null,
        settings: lg.settings,
      }),
    )
    .filter((lg) =>
      !isImportedPlatform(lg.platform as string | null) ||
      !removedKeys.has(tombstoneLookupKey(String(lg.platform ?? ''), String(lg.platformLeagueId ?? ''))),
    )
    .map((lg) => ({
      id: lg.id as string,
      name: (lg.name as string | null) ?? undefined,
      platform: (lg.platform as string | null) ?? undefined,
      platformLeagueId: (lg.platformLeagueId as string | null) ?? null,
      season: (lg.season as number | null) ?? null,
      status: (lg.status as string | null) ?? null,
      sport: (lg.sport as string | null) ?? null,
    }))

  const sleeper: ActivityLeagueEntry[] = (sleeperLeagues as Array<Record<string, unknown>>)
    .filter((lg) => !removedKeys.has(tombstoneLookupKey('sleeper', String(lg.sleeperLeagueId ?? ''))))
    .map((lg) => ({
    id: lg.id as string,
    name: (lg.name as string | null) ?? undefined,
    platform: 'sleeper',
    platformLeagueId: (lg.sleeperLeagueId as string | null) ?? null,
    season: (lg.season as number | null) ?? null,
    status: (lg.status as string | null) ?? null,
    sport: 'NFL',
  }))

  return [...native, ...sleeper]
}

function normalizeSleeperScoring(raw: string | null | undefined): string {
  const s = (raw ?? '').toLowerCase().trim()
  if (s === 'ppr') return 'PPR'
  if (s === 'half_ppr' || s === '0.5_ppr') return 'Half-PPR'
  return 'Standard'
}

function extractEntryFeeUsd(settings: unknown): number | null {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null
  const o = settings as Record<string, unknown>
  const keys = ['entryFee', 'entry_fee', 'buyIn', 'buy_in', 'buyInAmount', 'entry_fee_usd']
  for (const k of keys) {
    const v = o[k]
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v
  }
  return null
}

function computeUserRole(
  platform: string,
  isCommissioner: boolean
): 'commissioner' | 'member' | 'imported' {
  const p = String(platform || '').toLowerCase()
  if (isCommissioner) return 'commissioner'
  if (p !== 'allfantasy' && p !== 'af' && p !== 'manual' && p !== 'native') return 'imported'
  return 'member'
}

/** The role relations are restricted to this viewer by the sidebar query. */
export function sidebarViewerIsCommissioner(row: {
  platform: string | null
  userId: string | null
  isCommissioner: boolean | null
  teams: { isCommissioner: boolean | null; isCoCommissioner: boolean | null }[]
  redraftMembers: { role: string }[]
}, viewerUserId: string, settings: unknown): boolean {
  return resolveViewerLeagueCommissioner({
    platform: row.platform ?? '',
    leagueRowOwnerId: row.userId ?? '',
    viewerUserId,
    leagueIsCommissionerFlag: Boolean(row.isCommissioner),
    membershipRole: row.redraftMembers.find(member => member.role === 'COMMISSIONER')?.role,
    team: row.teams.find(team => team.isCommissioner || team.isCoCommissioner),
    settings,
  })
}

/** Dashboard viewer is commissioner/co-commish for this league row (not necessarily `League.userId`). */
export function resolveViewerLeagueCommissioner(params: {
  platform: string
  leagueRowOwnerId: string
  viewerUserId: string
  leagueIsCommissionerFlag: boolean
  membershipRole?: string | null
  team?: { isCommissioner?: boolean | null; isCoCommissioner?: boolean | null } | null
  /** `League.settings`, read for the tournament co-commissioner list. */
  settings?: unknown
}): boolean {
  const p = String(params.platform || '').toLowerCase()
  const isRowOwner = params.leagueRowOwnerId === params.viewerUserId
  if (params.team?.isCommissioner || params.team?.isCoCommissioner) return true
  if (isTournamentCoCommissioner(params.settings, params.viewerUserId)) return true
  if (params.membershipRole === 'COMMISSIONER') return true
  if (
    isRowOwner &&
    (params.leagueIsCommissionerFlag || p === 'manual' || p === 'allfantasy' || p === 'af' || p === 'native')
  ) {
    return true
  }
  return false
}

export type DashboardLeagueListPayload = {
  leagues: unknown[]
  sleeperUserId: string | null
}

/**
 * Board entries sourced from `LegacyLeague` — where the guest/authenticated Sleeper career
 * import writes (`lib/legacy-import.ts`), separate from the native `League` table this file
 * otherwise reads. Excludes rows already migrated into a native `League` (via
 * `LegacyLeague.activeLeague`) so an actively-imported league isn't shown twice.
 */
export async function getLegacyLeagueBoardItems(legacyUserId: string): Promise<unknown[]> {
  const rows = await prisma.legacyLeague
    .findMany({
      where: { userId: legacyUserId, activeLeague: null },
      orderBy: [{ season: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        sleeperLeagueId: true,
        name: true,
        season: true,
        sport: true,
        leagueType: true,
        scoringType: true,
        teamCount: true,
        status: true,
        avatar: true,
        isCommissioner: true,
      },
    })
    .catch((err: unknown) => {
      console.error('[League List] legacy leagues query failed', err)
      return []
    })

  return rows
    .map((lg) => ({
      id: lg.id,
      name: lg.name,
      sport: (lg.sport || 'nfl').toUpperCase(),
      sport_type: (lg.sport || 'nfl').toUpperCase(),
      platform: 'sleeper',
      platformLeagueId: lg.sleeperLeagueId,
      leagueSize: lg.teamCount ?? 0,
      teamCount: lg.teamCount ?? 0,
      season: lg.season,
      status: lg.status ?? null,
      format: lg.leagueType || 'Redraft',
      leagueType: lg.leagueType ?? null,
      scoring: lg.scoringType ?? undefined,
      isDynasty: lg.leagueType === 'Dynasty',
      avatarUrl: lg.avatar,
      sleeperLeagueId: lg.sleeperLeagueId,
      navigationLeagueId: null,
      unifiedLeagueId: null,
      hasUnifiedRecord: false,
      /*
       * ⚠ THE ONLY THING THAT MAKES A ROW *HISTORY*, and it has to be explicit.
       *
       * `hasUnifiedRecord: false` is emitted by TWO producers: this one, which is the
       * AF Legacy board and IS historical, and the live Sleeper mapper below, where it
       * means only "not linked to a unified league record yet" — a league that is very
       * often in season right now. My Leagues split live from history on that single
       * field, so active leagues were rendered greyed-out under history. Reported with
       * names: Peach Bowl, KBFL, Yellow Buffalo Dynasty, World Football League.
       *
       * Additive on purpose. `hasUnifiedRecord` keeps meaning exactly what it says and
       * every other consumer of it is untouched; what changes is that "is this history"
       * is now answered by a field that only history sets.
       */
      isLegacyBoardItem: true,
      isCommissioner: lg.isCommissioner,
      userRole: lg.isCommissioner ? 'commissioner' : 'imported',
      isPaid: false,
      entryFee: null,
    }))
    .filter(isRealLeague)
}

/**
 * One row per league, not one per season.
 *
 * ⚠ `League` IS UNIQUE ON (userId, platform, platformLeagueId, SEASON) — the
 * season is part of the key, deliberately, because a dynasty league genuinely
 * is a different row each year. Nothing downstream collapsed them, so the rail
 * rendered the same league once for every season on file: three identical
 * crests with the same name and the same avatar, which reads as a duplicate
 * import and is indistinguishable from one.
 *
 * The newest season wins. Older rows stay in the database and stay reachable —
 * this is a display collapse, not a delete, and no history is lost by it.
 *
 * ⚠ KEYED ON platform + platformLeagueId, NEVER ON NAME. Two genuinely
 * different leagues can share a name, and they very often share a crest — a
 * league series reuses its logo. Collapsing on either would hide a league
 * somebody actually plays in, which is a worse failure than the one this fixes.
 *
 * Rows with no provider identity (AF-native, tournaments) pass through
 * untouched: they have nothing to group on and must never be grouped with each
 * other.
 */
/**
 * Sleeper league id -> the AF league whose `previous_league_id` chain contains it.
 *
 * 🛑 WITHOUT THIS THE COLLAPSE ABOVE IS A NO-OP, WHICH IS WHAT IT WAS FOR ITS WHOLE LIFE.
 * Its doc promises one row per league rather than one per season, and it keys on
 * `platform:platformLeagueId` — but Sleeper mints a NEW league id every season, so the six
 * seasons of "AFC Dreaming!" carry six different ids and never grouped. Measured on the live
 * payload before this existed: 557 entries in, 557 out.
 *
 * `LeagueSeason` is the chain, one row per season with that season's own Sleeper id, written
 * by `syncLeagueHistory`. It was empty of chains until 2026-08-29 (every league held a single
 * current-season row, because the walk was a floating promise that died with the response);
 * once that was fixed and backfilled it went from 78 rows to 294 and became usable as a key.
 */
export async function loadLeagueSeriesMap(
  leagueIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (leagueIds.length === 0) return out
  const rows = await (prisma as any).leagueSeason
    .findMany({
      where: { leagueId: { in: [...leagueIds] } },
      select: { leagueId: true, platformLeagueId: true },
    })
    .catch(() => [] as Array<{ leagueId: string; platformLeagueId: string }>)
  for (const r of rows as Array<{ leagueId: string; platformLeagueId: string }>) {
    if (r.platformLeagueId) out.set(r.platformLeagueId, r.leagueId)
  }
  return out
}

/**
 * Which of two rows for the SAME league and the SAME season to keep: the one imported first, then
 * the lower id. Never "whichever the database returned first".
 *
 * 🛑 THAT IS WHAT IT WAS, AND IT FLIPPED THE LEAGUE ID ON ALMOST EVERY PAGE LOAD. One Sleeper league
 * is one `League` row PER IMPORTER, and a viewer who imported a league somebody else also imported
 * sees both — same season, same name. The query orders by `[season desc, name asc]`, which ties
 * them, so Postgres returned either one and the rail's link for that league changed between loads.
 * Measured 2026-09-25 on KBFL: `c3edd6f0…` and `42957321…` alternated, and every `?league=` link
 * built from the other copy was dropped by `/core` as "not your league".
 */
export function defaultLeagueRowTieBreak(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const created = (x: Record<string, unknown>) => {
    const raw = x.createdAt
    const t = raw instanceof Date ? raw.getTime() : typeof raw === 'string' ? Date.parse(raw) : NaN
    return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY
  }
  const ca = created(a)
  const cb = created(b)
  if (ca !== cb) return ca < cb ? -1 : 1
  const ia = String(a.id ?? '')
  const ib = String(b.id ?? '')
  return ia < ib ? -1 : ia > ib ? 1 : 0
}

/**
 * @param seriesByPlatformLeagueId optional chain map from `loadLeagueSeriesMap`. Omit it and
 * this behaves exactly as before — every existing caller is unaffected, which matters because
 * a dozen surfaces read this list and none of them asked for their rows to start disappearing.
 * @param preferOnTie decides between two rows of the same league and season; negative keeps `a`.
 * Defaults to `defaultLeagueRowTieBreak`.
 */
export function collapseLeagueSeasons<T extends Record<string, unknown>>(
  rows: T[],
  seriesByPlatformLeagueId?: ReadonlyMap<string, string>,
  preferOnTie: (a: T, b: T) => number = defaultLeagueRowTieBreak,
): T[] {
  const byLeague = new Map<string, T>()
  const passthrough: T[] = []

  for (const lg of rows) {
    const platformId = (lg.platformLeagueId ?? lg.platform_league_id ?? null) as string | null
    const platform = (lg.platform ?? null) as string | null
    if (!platformId || !platform) {
      passthrough.push(lg)
      continue
    }
    /*
     * The series wins when the chain knows this id; otherwise fall back to the per-season key,
     * which groups nothing but is exactly the previous behaviour. A league whose chain has not
     * been walked is left alone rather than guessed at.
     */
    const seriesId = seriesByPlatformLeagueId?.get(platformId)
    const key = seriesId ? `series:${seriesId}` : `${platform}:${platformId}`
    const seen = byLeague.get(key)
    if (!seen) {
      byLeague.set(key, lg)
      continue
    }
    const seasonOf = (x: T) => (typeof x.season === 'number' ? (x.season as number) : -1)
    if (seasonOf(lg) > seasonOf(seen)) byLeague.set(key, lg)
    else if (seasonOf(lg) === seasonOf(seen) && preferOnTie(lg, seen) < 0) byLeague.set(key, lg)
  }

  return [...passthrough, ...byLeague.values()]
}

/**
 * Lookup keys of every league this viewer removed. A failed read hides nothing: the list is the
 * /core membership gate, and a removal that briefly reappears beats a list that fails.
 */
async function removedLeagueKeysFor(userId: string): Promise<Set<string>> {
  try {
    const rows = await prisma.deletedLeagueTombstone.findMany({
      where: { userId },
      select: { platform: true, platformLeagueId: true },
    })
    return new Set(rows.map((r) => tombstoneLookupKey(r.platform, r.platformLeagueId)))
  } catch (err) {
    console.error('[League List] tombstone read failed', err)
    return new Set()
  }
}
/**
 * Each league's `settings`, minus the importer's `identity_mappings` table — and minus the retired
 * manager-label keys (`psychologyCache`), which this list must never hand a client
 * (`lib/league/clientLeagueSettings.ts`).
 *
 * 🛑 `identity_mappings` IS ~98% OF THIS LIST'S PAYLOAD AND NOTHING THAT READS THE LIST USES IT.
 * Measured read-only on the test database (ep-muddy-leaf) 2026-09-26: across 229 leagues it is 13.5 MB
 * of JSON, up to 211 KB for ONE league, against a few KB for every other key. For a user in 93
 * leagues the membership query returned 7.4 MB and took 450–800 ms warm; without `settings` it is
 * 121 KB and ~110 ms. This list is the first serial read of every `/core` render — the shell cannot
 * start its other reads until it lands — so that cost was paid on every tab click.
 *
 * Only the import pipeline reads `identity_mappings`, from the league row itself; the two other
 * mentions in the tree (`buildTemplatePayloadFromLeague`, `decision-os/world/assemble`) exclude it
 * on purpose. Every OTHER key is kept, so no consumer of this list loses a field it reads today.
 *
 * ⚠ `jsonb_typeof` GUARDS THE `-`: on a jsonb scalar it throws, and one malformed row would fail the
 * whole read. ⚠ AND A FAILURE FALLS BACK TO THE FULL COLUMN, never to missing settings: the list's
 * consumers read entry fees and roster positions out of it, and silently dropping those is a worse
 * outcome than the old speed.
 */
export async function readListSettings(ids: string[]): Promise<Map<string, unknown>> {
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string; settings: unknown }>>`
      SELECT id,
             CASE WHEN jsonb_typeof(settings::jsonb) = 'object'
                  THEN settings::jsonb - 'identity_mappings'
                  ELSE settings::jsonb END AS settings
      FROM leagues
      WHERE id = ANY(${ids})`
    return new Map(rows.map((r) => [r.id, clientLeagueSettings(r.settings)]))
  } catch (err) {
    console.error('[League List] slim settings read failed; reading the full column', err)
    const rows = await (prisma as any).league
      .findMany({ where: { id: { in: ids } }, select: { id: true, settings: true } })
      .catch(() => [] as Array<{ id: string; settings: unknown }>)
    return new Map(
      (rows as Array<{ id: string; settings: unknown }>).map((r) => [r.id, clientLeagueSettings(r.settings)]),
    )
  }
}

function byLeagueId<T extends { leagueId: string }>(rows: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const row of rows) {
    const list = out.get(row.leagueId)
    if (list) list.push(row)
    else out.set(row.leagueId, [row])
  }
  return out
}

export async function getDashboardLeagueListForUser(
  userId: string,
  opts?: {
    collapseSeries?: boolean
    requireCoreLeagues?: boolean
    /**
     * `'full'` (the default) returns every roster of every league with its `playerData`; `'count'`
     * returns roster ids only — enough for the team-count fallback below, and the shape stays an
     * array.
     *
     * ⚠ OPT-IN, AND ONLY FOR A CALLER WHOSE WHOLE READ PATH WAS CENSUSED. The /core page is the one
     * that asks: nothing it hands these rows to reads `rosters` (every loader that needs a lineup —
     * dash34, portfolio insights, the waivers board — queries rosters itself), and the list is the
     * FIRST serial read of every /core render. For the heaviest test account `rosters` was ~1.1 MB of
     * the list's 2.1 MB after `identity_mappings` went (2026-09-26). Eleven other callers DO read
     * `rosters` off this list (live scores, Chimmy grounding, the dashboard strips, `/api/league/list`
     * …), which is why the default is unchanged.
     */
    rosterDetail?: 'full' | 'count'
  },
): Promise<DashboardLeagueListPayload> {
  const countOnly = opts?.rosterDetail === 'count'
  /** One part of the membership read failed. Core retries rather than show a list with a role or a team missing. */
  const orCoreFails = <T>(what: string, read: Promise<T[]>): Promise<T[]> =>
    read.catch((err: unknown) => {
      console.error(`[League List] ${what} query failed`, err)
      if (opts?.requireCoreLeagues) throw err
      return []
    })
  const [profile, appUser, coOwnedLeagueIds, namedLeagueIds] = await Promise.all([
    prisma.userProfile
      .findUnique({
        where: { userId },
        select: { sleeperUserId: true },
      })
      .catch(() => null),
    prisma.appUser
      .findUnique({
        where: { id: userId },
        select: { legacyUserId: true },
      })
      .catch(() => null),
    validCoOwnedLeagues(userId),
    orCoreFails('named leagues', leaguesNamingViewer(userId)),
  ])

  /*
   * 🛑 THE VIEWER'S TEAMS AND ROLES ARE THEIR OWN READS, BESIDE THE LEAGUES. As relations of the league query,
   * Prisma read them one after another once the leagues were back (draft dates, roles, teams, rosters), and every
   * /core page waited for the whole chain before it could start anything else. These two are keyed by the viewer,
   * so they need no league ids; the two that do are read with the seasons below.
   */
  const [genericLeaguesRead, sleeperLeagues, tournaments, legacyBoardItems, removedKeys, viewerTeamRows, viewerRoleRows] = await Promise.all([
    (prisma as any).league
      .findMany({
        where: {
          name: { not: null },
          AND: [
            {
              /*
               * ⚠ FOUR BRANCHES, NOT THREE — THE FOURTH IS THE LARGEST POPULATION.
               * This list is the membership predicate for the whole /core shell: the rail
               * is built from it, and `app/core/(shell)/[[...screen]]/page.tsx` gates `?league=`
               * on it ("a league query is also an authorization boundary"). So a league
               * missing here is a league the user cannot reach ANYWHERE in /core, by a
               * link or by hand.
               *
               * It listed only the three below and omitted `Roster.platformUserId`, which
               * `lib/league-access.ts` — the canonical predicate — calls the largest
               * membership population, because the `source_manager_id` and name-match
               * claim paths update ONLY `Roster`. Measured read-only on `.env.test`
               * (ep-muddy-leaf-adigvvph) 2026-09-16: of 444 roster-backed memberships,
               * 107 (24%) across 105 users were provable by this branch ALONE and were
               * therefore invisible. Production magnitude is unmeasured.
               *
               * ⚠ IT CANNOT ADMIT A STRANGER. `Roster.platformUserId` holds the PROVIDER's
               * id for an unclaimed team and is rewritten to the AllFantasy user id on
               * claim; `AppUser.id` is a uuid, so a Sleeper numeric id can never collide
               * with one. Matching it admits only genuinely claimed rosters.
               */
              OR: [
                { userId },
                { redraftMembers: { some: { userId } } },
                { teams: { some: { claimedByUserId: userId } } },
                { rosters: { some: { OR: [{ platformUserId: userId }, { managerUserId: userId }] } } },
                { id: { in: coOwnedLeagueIds } },
                // A co-commissioner granted by the tournament that created the league runs it without a
                // team (lib/league/tournamentCoCommissioners.ts); `assertLeagueMember` admits them too.
                // …and one who joined an already-imported league as its commissioner, with no team in it.
                // …and a league mate with no team who joined it as a viewer (lib/league/importViewers.ts).
                { id: { in: namedLeagueIds } },
              ],
            },
            {
              OR: [{ leagueVariant: null }, { leagueVariant: { notIn: VARIANT_NOT_IN } }],
            },
            {
              NOT: {
                AND: [
                  { platform: 'sleeper' },
                  { leagueVariant: null },
                  {
                    OR: [
                      { status: null },
                      { importWins: { not: null } },
                      { importLosses: { not: null } },
                      { importFinalStanding: { not: null } },
                    ],
                  },
                ],
              },
            },
          ],
        },
        orderBy: [{ season: 'desc' }, { name: 'asc' }],
        select: {
          id: true,
          userId: true,
          name: true,
          sport: true,
          leagueVariant: true,
          platform: true,
          platformLeagueId: true,
          leagueSize: true,
          season: true,
          status: true,
          avatarUrl: true,
          scoring: true,
          isDynasty: true,
          leagueType: true,
          guillotineMode: true,
          bestBallMode: true,
          logoUrl: true,
          /*
           * 🛑 NOT `settings` — IT IS READ BELOW, WITHOUT `identity_mappings`. See `readListSettings`.
           */
          syncStatus: true,
          syncError: true,
          lastSyncedAt: true,
          createdAt: true,
          isCommissioner: true,
          lifecycleState: true,
          tradeDeadlineWeek: true,
          playoffStartWeek: true,
          playoffLowerBracket: true,
          // 'count' reads the ids below, once the leagues are known.
          ...(countOnly
            ? {}
            : {
                rosters: {
                  select: {
                    id: true,
                    platformUserId: true,
                    playerData: true,
                    faabRemaining: true,
                  },
                },
              }),
        },
      })
      .catch((err: unknown) => {
        console.error('[League List] generic leagues query failed', err)
        // Core uses this list as its membership gate. A failed read is not an empty list.
        if (opts?.requireCoreLeagues) throw err
        return []
      }),
    (prisma as any).sleeperLeague
      .findMany({
        where: {
          userId,
          totalTeams: { gt: 0 },
        },
        orderBy: { lastSyncedAt: 'desc' },
        select: {
          id: true,
          name: true,
          sleeperLeagueId: true,
          totalTeams: true,
          season: true,
          status: true,
          isDynasty: true,
          scoringType: true,
          syncStatus: true,
          syncError: true,
          lastSyncedAt: true,
          createdAt: true,
          rosters: {
            select: {
              id: true,
              ownerId: true,
              rosterId: true,
              players: true,
              starters: true,
              bench: true,
              faabRemaining: true,
              waiverPriority: true,
            },
          },
        },
      })
      .catch((err: unknown) => {
        console.error('[League List] sleeper leagues query failed', err)
        return []
      }),
    prisma.legacyTournament
      .findMany({
        where: { creatorId: userId },
        orderBy: { createdAt: 'desc' },
        include: {
          leagues: { select: { leagueId: true } },
        },
      })
      .catch((err: unknown) => {
        console.error('[League List] tournament query failed', err)
        return []
      }),
    appUser?.legacyUserId ? getLegacyLeagueBoardItems(appUser.legacyUserId) : Promise.resolve([]),
    removedLeagueKeysFor(userId),
    orCoreFails('viewer teams', prisma.leagueTeam.findMany({
      where: { claimedByUserId: userId },
      select: {
        leagueId: true, isCommissioner: true, isCoCommissioner: true, role: true, teamName: true,
        externalId: true, wins: true, losses: true, ties: true,
      },
    })),
    orCoreFails('viewer roles', prisma.redraftLeagueMember.findMany({
      where: { userId },
      select: { leagueId: true, role: true },
    })),
  ])

  /*
   * A league someone else imported, which this viewer removed from their list (DELETE
   * /api/league/[id] writes only their tombstone for it — the league is shared, so nothing is
   * deleted). Viewer-owned imported rows can also be shared through claims, so their
   * tombstones hide the row without deleting it. Native leagues are never tombstoned by
   * that route, and the check is imported-only so a stray key cannot hide one.
   */
  const genericLeagues = (genericLeaguesRead as Array<{ userId?: unknown; platform?: unknown; platformLeagueId?: unknown }>).filter(
    (lg) =>
      !isImportedPlatform(String(lg.platform ?? '')) ||
      !removedKeys.has(tombstoneLookupKey(String(lg.platform ?? ''), String(lg.platformLeagueId ?? ''))),
  ) as any[]

  const genericLeagueIds = (genericLeagues as { id: string }[]).map((lg) => lg.id).filter(Boolean)
  const [redraftSeasonMaxRows, leagueHistoryMaxRows, settingsById, draftDateRows, rosterIdRows] =
    genericLeagueIds.length > 0
      ? await Promise.all([
          prisma.redraftSeason
            .groupBy({
              by: ['leagueId'],
              where: { leagueId: { in: genericLeagueIds } },
              _max: { season: true },
            })
            .catch((err: unknown) => {
              console.error('[League List] redraft season max query failed', err)
              return [] as { leagueId: string; _max: { season: number | null } }[]
            }),
          prisma.leagueSeason
            .groupBy({
              by: ['leagueId'],
              where: { leagueId: { in: genericLeagueIds } },
              _max: { season: true },
            })
            .catch((err: unknown) => {
              console.error('[League List] league_season max query failed', err)
              return [] as { leagueId: string; _max: { season: number | null } }[]
            }),
          readListSettings(genericLeagueIds),
          orCoreFails('draft dates', prisma.leagueSettings.findMany({
            where: { leagueId: { in: genericLeagueIds } },
            select: { leagueId: true, draftDateUtc: true },
          })),
          countOnly
            ? orCoreFails('roster ids', prisma.roster.findMany({
                where: { leagueId: { in: genericLeagueIds } },
                select: { id: true, leagueId: true },
              }))
            : [],
        ])
      : [[], [], new Map<string, unknown>(), [], []]
  const viewerTeamsByLeague = byLeagueId(viewerTeamRows)
  const viewerRolesByLeague = byLeagueId(viewerRoleRows)
  const draftDateByLeague = new Map(draftDateRows.map((row) => [row.leagueId, row.draftDateUtc]))
  const rosterIdsByLeague = byLeagueId(rosterIdRows)
  for (const lg of genericLeagues as Array<{ id: string; settings?: unknown; rosters?: unknown }>) {
    lg.settings = settingsById.get(lg.id) ?? null
    if (countOnly) lg.rosters = (rosterIdsByLeague.get(lg.id) ?? []).map(({ id }) => ({ id }))
  }

  const redraftMaxByLeagueId = new Map<string, number>()
  for (const row of redraftSeasonMaxRows) {
    const m = row._max.season
    if (typeof m === 'number' && Number.isFinite(m)) {
      redraftMaxByLeagueId.set(row.leagueId, m)
    }
  }
  const leagueHistoryMaxByLeagueId = new Map<string, number>()
  for (const row of leagueHistoryMaxRows) {
    const m = row._max.season
    if (typeof m === 'number' && Number.isFinite(m)) {
      leagueHistoryMaxByLeagueId.set(row.leagueId, m)
    }
  }

  const sleeperGenericSorted = genericLeagues
    .filter((lg: any) => lg.platform === 'sleeper' && typeof lg.platformLeagueId === 'string')
    .sort((a: any, b: any) => (b.season ?? 0) - (a.season ?? 0))
  const unifiedSleeperLeagueIdMap = new Map<string, string>()
  for (const lg of sleeperGenericSorted) {
    if (!unifiedSleeperLeagueIdMap.has(lg.platformLeagueId)) {
      unifiedSleeperLeagueIdMap.set(lg.platformLeagueId, lg.id)
    }
  }

  const normalizedGeneric = genericLeagues.map((lg: any) => {
    const { userId: leagueRowOwnerId, ...lgCore } = lg
    const viewerTeams = viewerTeamsByLeague.get(lgCore.id) ?? []
    const draftDateUtc = draftDateByLeague.get(lgCore.id)
    const rosterCount = Array.isArray(lgCore.rosters) ? lgCore.rosters.length : 0
    const teamCountForFilter =
      typeof lgCore.leagueSize === 'number' && lgCore.leagueSize > 0
        ? lgCore.leagueSize
        : rosterCount > 0
          ? rosterCount
          : 0
    const entryFee = extractEntryFeeUsd(lgCore.settings)
    const isPaid = entryFee != null && entryFee > 0
    const myTeam = viewerTeams[0]
    /* Any of the viewer's teams or memberships can carry the role, not only the first one read. */
    const isCommissioner = sidebarViewerIsCommissioner({
      platform: String(lgCore.platform ?? ''),
      userId: String(leagueRowOwnerId ?? ''),
      isCommissioner: Boolean(lgCore.isCommissioner),
      teams: viewerTeams,
      redraftMembers: viewerRolesByLeague.get(lgCore.id) ?? [],
    }, userId, lgCore.settings)
    const userRole = computeUserRole(lgCore.platform, isCommissioner)

    const seasonDisplay = resolveLeagueListSeasonYear({
      leagueSeason: lgCore.season,
      maxRedraftSeason: redraftMaxByLeagueId.get(lgCore.id) ?? null,
      maxLeagueHistorySeason: leagueHistoryMaxByLeagueId.get(lgCore.id) ?? null,
    })

    return {
      ...lgCore,
      season: seasonDisplay,
      sport_type: lgCore.sport ?? DEFAULT_SPORT,
      league_variant: lgCore.leagueVariant ?? null,
      navigationLeagueId: lgCore.id,
      unifiedLeagueId: lgCore.id,
      hasUnifiedRecord: true,
      /* Set while this Yahoo league is only what somebody pasted. Worked out here because `settings` is dropped
         from the summary response the Settings list reads. */
      pasted: pastedYahooLeague(lgCore),
      teamCount: teamCountForFilter,
      isCommissioner,
      /*
       * Whether this `League` row is the viewer's own copy — the only kind `DELETE /api/league/[id]`
       * deletes (it matches on `userId`). The owner id itself is stripped above and stays stripped;
       * only these booleans leave.
       */
      viewerOwnsRow: String(leagueRowOwnerId ?? '') === userId,
      /* The viewer's own team here, so two copies of one league (two teams in it) can be told apart. */
      viewerTeamName: typeof myTeam?.teamName === 'string' ? myTeam.teamName : null,
      viewerTeamExternalId: typeof myTeam?.externalId === 'string' ? myTeam.externalId : null,
      // A 0-0-0 row can be an unpopulated import. Keep it unknown until a result exists.
      viewerWins: myTeam && myTeam.wins + myTeam.losses + myTeam.ties > 0 ? myTeam.wins : null,
      viewerLosses: myTeam && myTeam.wins + myTeam.losses + myTeam.ties > 0 ? myTeam.losses : null,
      viewerTies: myTeam && myTeam.wins + myTeam.losses + myTeam.ties > 0 ? myTeam.ties : null,
      /*
       * Whether that route can take this league off the viewer's list: their own copy, or an
       * imported league someone else imported (tombstoned for them alone, filtered above). A
       * native league they only joined is not a list preference.
       */
      viewerCanRemove:
        String(leagueRowOwnerId ?? '') === userId || isImportedPlatform(String(lgCore.platform ?? '')),
      userRole,
      isPaid,
      entryFee: entryFee ?? null,
      lifecycleState: lgCore.lifecycleState ?? null,
      tradeDeadlineWeek: leagueDeadlineWeek(lgCore),
      playoffStartWeek: lgCore.playoffStartWeek ?? null,
      playoffLowerBracket: lgCore.playoffLowerBracket ?? null,
      draftDate: draftDateUtc ? draftDateUtc.toISOString() : null,
    }
  })

  const normalizedSleeper = sleeperLeagues
    .filter((lg: any) => !removedKeys.has(tombstoneLookupKey('sleeper', String(lg.sleeperLeagueId ?? ''))))
    .map((lg: any) => {
      const unifiedLeagueId = unifiedSleeperLeagueIdMap.get(lg.sleeperLeagueId) ?? null
      return {
        id: lg.id,
        name: lg.name,
        sport: DEFAULT_SPORT,
        sport_type: DEFAULT_SPORT,
        league_variant: null,
        platform: 'sleeper',
        platformLeagueId: lg.sleeperLeagueId,
        leagueSize: lg.totalTeams,
        teamCount: lg.totalTeams,
        avatarUrl: null,
        scoring: normalizeSleeperScoring(lg.scoringType),
        isDynasty: lg.isDynasty,
        syncStatus: lg.syncStatus,
        syncError: lg.syncError,
        lastSyncedAt: lg.lastSyncedAt,
        createdAt: lg.createdAt,
        season: lg.season,
        status: lg.status,
        navigationLeagueId: unifiedLeagueId,
        unifiedLeagueId,
        hasUnifiedRecord: Boolean(unifiedLeagueId),
        isCommissioner: false,
        userRole: 'imported' as const,
        isPaid: false,
        entryFee: null,
        rosters: (Array.isArray(lg.rosters) ? lg.rosters : []).map((r: any) => ({
          id: r.id,
          platformUserId: r.ownerId,
          players: r.players,
          starters: r.starters,
          bench: r.bench,
          faabRemaining: r.faabRemaining,
          waiverPriority: r.waiverPriority,
        })),
      }
    })
    .filter((lg: any) => !lg.hasUnifiedRecord)

  const normalizedTournaments = tournaments.map((t: any) => {
    const settings =
      t.settings && typeof t.settings === 'object' && !Array.isArray(t.settings)
        ? (t.settings as Record<string, unknown>)
        : {}
    const poolSize =
      typeof settings.participantPoolSize === 'number' && Number.isFinite(settings.participantPoolSize)
        ? settings.participantPoolSize
        : Math.max(12, (Array.isArray(t.leagues) ? t.leagues.length : 1) * 12)
    return {
      id: t.id,
      name: t.name,
      sport: t.sport ?? DEFAULT_SPORT,
      sport_type: t.sport ?? DEFAULT_SPORT,
      league_variant: 'tournament_hub',
      platform: 'allfantasy',
      platformLeagueId: `tournament-${t.id}`,
      leagueSize: 12,
      teamCount: poolSize,
      avatarUrl: null,
      scoring: 'Tournament',
      isDynasty: false,
      syncStatus: null,
      syncError: null,
      lastSyncedAt: t.updatedAt,
      createdAt: t.createdAt,
      season: t.season,
      status: t.status,
      navigationLeagueId: t.id,
      unifiedLeagueId: t.id,
      hasUnifiedRecord: true,
      isCommissioner: true,
      userRole: 'commissioner' as const,
      isPaid: false,
      entryFee: null,
      settings: {
        league_type: 'tournament_hub',
        tournamentId: t.id,
      },
      rosters: [],
    }
  })

  const normalizedGenericFiltered = normalizedGeneric
    .filter(isRealLeague)
    .filter((lg: any) => {
      // Filter out tournament feeder leagues from dashboard - they're accessed via tournament hub
      const settings = lg.settings && typeof lg.settings === 'object' ? lg.settings as Record<string, unknown> : {}
      return settings.league_type !== 'tournament'
    })
  const normalizedSleeperFiltered = normalizedSleeper.filter(isRealLeague)
  const normalizedTournamentFiltered = normalizedTournaments.filter(isRealLeague)
  const filtered = [
    ...normalizedTournamentFiltered,
    ...normalizedGenericFiltered,
    ...normalizedSleeperFiltered,
    ...legacyBoardItems,
  ]

  /*
   * Opt-in, like `?summary=1`. Collapsing by series is what this list was always meant to do,
   * but turning it on for every caller at once would silently shrink a dozen surfaces that
   * never asked for it — so the surface that wants it asks.
   */
  const seriesMap = opts?.collapseSeries
    ? await loadLeagueSeriesMap(
        (filtered as any[]).map((l) => String(l?.id ?? '')).filter(Boolean),
      )
    : undefined
  /*
   * Two importers' rows of one league, same season: the viewer's OWN import wins, then
   * `defaultLeagueRowTieBreak`. Either way the same row every time — see that function for what
   * a database-order tie cost.
   */
  const viewerOwnedRowIds = new Set(
    (genericLeagues as Array<{ id?: unknown; userId?: unknown }>)
      .filter((lg) => lg.userId === userId)
      .map((lg) => String(lg.id)),
  )
  const preferViewerRow = (a: Record<string, unknown>, b: Record<string, unknown>): number => {
    const own = Number(viewerOwnedRowIds.has(String(b.id))) - Number(viewerOwnedRowIds.has(String(a.id)))
    return own !== 0 ? own : defaultLeagueRowTieBreak(a, b)
  }
  const deduped = labelSameNamedLeagues(collapseLeagueSeasons(filtered as any[], seriesMap, preferViewerRow))

  const leaguesSorted = deduped.sort((a: any, b: any) => {
    const aDate = a.lastSyncedAt ? new Date(a.lastSyncedAt).getTime() : 0
    const bDate = b.lastSyncedAt ? new Date(b.lastSyncedAt).getTime() : 0
    return bDate - aDate
  })

  if (process.env.NODE_ENV === 'development' && leaguesSorted.length === 0) {
    console.info('[getDashboardLeagueListForUser] empty dashboard league list (post-filter)', {
      userIdPrefix: userId.slice(0, 12),
      rawCounts: {
        generic: genericLeagues.length,
        sleeper: sleeperLeagues.length,
        tournaments: tournaments.length,
      },
      passedRealLeague: {
        generic: normalizedGenericFiltered.length,
        sleeper: normalizedSleeperFiltered.length,
        tournament: normalizedTournamentFiltered.length,
      },
    })
  }

  return {
    leagues: leaguesSorted,
    sleeperUserId: profile?.sleeperUserId ?? null,
  }
}
