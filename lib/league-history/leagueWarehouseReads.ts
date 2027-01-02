import { prisma } from '@/lib/prisma'

/**
 * League scoring, standings and transaction history, read from the facts warehouse the import
 * wrote — the same tables `importedFactsH2HService` in this directory already reads.
 *
 * ── WHY THIS LIVES HERE AND NOT IN `lib/commissioner-ui/` ────────────────────────────────────
 *
 * It was written there first, and that was wrong twice over.
 *
 * Architecturally: none of this is Commissioner-OS-specific. It answers "what happened in this
 * league" from `dw_matchup_facts` / `season_results` / `league_teams` — a question the league page,
 * a season recap or the manager hub would ask in the same words. Burying it inside one UI module
 * made a general league-history reader a private detail of that module.
 *
 * 🛑 AND IT BROKE THREE ENFORCED COMMISSIONER OS INVARIANTS, ONE OF WHICH IS A REAL BUG.
 * `.eslintrc.json` restricts `lib/commissioner-ui/**` from importing prisma, from raw SQL, and
 * from `findUnique` — with a bounded exemption list of exactly three grandfathered files and a
 * test asserting a fourth cannot appear without explaining itself. The first version added two.
 * The invariants, and what each one was protecting:
 *
 *  1. RAW SQL bypasses the Prisma extensions entirely, so tenancy and soft-delete scoping do not
 *     apply to it. Every query below now uses the Prisma model API and aggregates in JS instead.
 *     That is affordable precisely because the volumes are small — a six-season league is ~600
 *     matchup rows — and it removed the `season` text-vs-integer mismatch that raw SQL made easy
 *     to get wrong.
 *  2. DB access through `lib/domain/` only. Honoured by moving out rather than by widening the
 *     exemption: the reads leave Commissioner OS instead of Commissioner OS growing a fourth and
 *     fifth way to reach Postgres.
 *  3. `findUnique` cannot be soft-delete filtered — its `where` takes only unique fields, so it
 *     returns rows that have been deleted. The first version used `prisma.league.findUnique` to
 *     resolve a league's provider identity, which would have happily read a deleted league's
 *     Sleeper id. `findFirst` throughout.
 *
 * These tables carry no tenant id, so they are outside the Commissioner OS tenancy model rather
 * than smuggled past it — the same reason that model's own three exempt files "cannot move until
 * a tenant id can be resolved".
 */

/** The newest season with real scores — never merely the newest season. */
export interface LeagueWarehouseTeamPoints {
  teamName: string
  pointsFor: number
  pointsAgainst: number
}

export interface LeagueWarehouseSeasonPoint {
  season: string
  averagePointsFor: number
}

export interface LeagueWarehouseMargins {
  games: number
  blowouts: number
  oneScore: number
  averageMargin: number
}

export interface LeagueWarehouseTitles {
  distinctChampions: number
  titleSeasons: number
}

export interface LeagueWarehouseTransactionWeek {
  weekStart: Date
  tradeCount: number
  waiverCount: number
}

export interface LeagueWarehouseManagerActivity {
  managerName: string
  currentCount: number
  priorCount: number
  lastActionAt: Date | null
}

/** Latest imported trades from the provider-neutral activity warehouse. */
export async function readRecentImportedTrades(leagueId: string, take = 10): Promise<Array<{
  id: string; occurredAt: Date; provider: string; providerEventId: string | null
  activityType: string; rosterId: string | null; payload: unknown; normalized: unknown
}>> {
  const identity = await providerIdentity(leagueId)
  return prisma.decisionOsImportedActivity.findMany({
    where: { ...activityWhere(leagueId, identity), activityType: 'trade' },
    // payload + normalized carry the players, picks and managers the hub names a trade with.
    select: { id: true, occurredAt: true, provider: true, providerEventId: true, activityType: true, rosterId: true, payload: true, normalized: true },
    orderBy: { occurredAt: 'desc' }, take,
  })
}

export interface LeagueWarehouseActivityWindow {
  lastActivityAt: Date | null
  tradeCount: number
  waiverCount: number
  eventCount: number
}

/**
 * Prisma returns `Decimal` for a `Decimal?` column — an OBJECT, not a number or a string.
 *
 * 🛑 THE `object` ARM IS LOAD-BEARING. `SeasonResult.pointsFor` is `Decimal?`; without it a team
 * that scored 2,488 points coerces to 0 and any `> 0` filter downstream deletes the row entirely,
 * so real points render as "no data". `count`-style values arrive as plain numbers and coerce
 * fine, which is what masked it the first time.
 */
function num(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'string') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  if (value && typeof value === 'object') {
    const parsed = Number((value as { toString(): string }).toString())
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

function round(value: number, dp = 1): number {
  const f = 10 ** dp
  return Math.round(value * f) / f
}

/** Monday-anchored week start, matching what `date_trunc('week', …)` produced before. */
function weekStart(at: Date): Date {
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
  const dow = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - dow)
  return d
}

/**
 * A league's provider identity, for the shared-league arm of every activity query.
 *
 * One provider league produces one AF `leagues` row PER IMPORTING USER, and the globally-unique
 * `externalSourceKey` means imported activity attaches to only ONE of them. Matching on
 * `provider` + `providerLeagueId` as well as `afLeagueId` is what lets a sibling row read its own
 * league's history; scoping by BOTH fields keeps a Sleeper id from matching an ESPN league that
 * happens to carry the same digits.
 */
async function providerIdentity(leagueId: string): Promise<{ provider: string; providerLeagueId: string } | null> {
  const league = await prisma.league.findFirst({
    where: { id: leagueId },
    select: { platform: true, platformLeagueId: true },
  })
  if (!league?.platform || !league.platformLeagueId) return null
  return { provider: league.platform, providerLeagueId: league.platformLeagueId }
}

function activityWhere(leagueId: string, identity: { provider: string; providerLeagueId: string } | null) {
  return {
    OR: [
      { afLeagueId: leagueId },
      { providerLeagueId: leagueId },
      ...(identity ? [{ provider: identity.provider, providerLeagueId: identity.providerLeagueId }] : []),
    ],
  }
}

export async function latestScoredSeason(leagueId: string): Promise<number | null> {
  const scored = await prisma.matchupFact.findFirst({
    where: { leagueId, scoreA: { gt: 0 } },
    orderBy: { season: 'desc' },
    select: { season: true },
  })
  return scored?.season ?? null
}

/** Team names come from `league_teams`, joined on the roster id both fact tables use. */
async function teamNames(leagueId: string): Promise<Map<string, string>> {
  const teams = await prisma.leagueTeam.findMany({
    where: { leagueId },
    select: { externalId: true, teamName: true, ownerName: true },
  })
  const names = new Map<string, string>()
  for (const t of teams) {
    // A Sleeper team can be left unnamed, in which case the owner handle is what people call it.
    const label = t.teamName?.trim() || t.ownerName?.trim()
    if (label) names.set(t.externalId, label)
  }
  return names
}

export async function readSeasonPoints(leagueId: string, season: number): Promise<LeagueWarehouseTeamPoints[]> {
  const [rows, names] = await Promise.all([
    prisma.seasonResult.findMany({
      where: { leagueId, season: String(season) },
      select: { rosterId: true, pointsFor: true, pointsAgainst: true },
    }),
    teamNames(leagueId),
  ])
  return rows
    .map((r) => ({
      teamName: names.get(r.rosterId) ?? 'Unnamed team',
      pointsFor: round(num(r.pointsFor)),
      pointsAgainst: round(num(r.pointsAgainst)),
    }))
    .filter((t) => t.pointsFor > 0 || t.pointsAgainst > 0)
    .sort((a, b) => b.pointsFor - a.pointsFor)
}

export async function readSeasonPointTotals(leagueId: string): Promise<LeagueWarehouseSeasonPoint[]> {
  const rows = await prisma.seasonResult.findMany({
    where: { leagueId },
    select: { season: true, pointsFor: true },
  })
  const bySeason = new Map<string, { sum: number; n: number }>()
  for (const r of rows) {
    const pf = num(r.pointsFor)
    if (pf <= 0) continue
    const acc = bySeason.get(r.season) ?? { sum: 0, n: 0 }
    acc.sum += pf
    acc.n += 1
    bySeason.set(r.season, acc)
  }
  return [...bySeason.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([season, acc]) => ({ season, averagePointsFor: round(acc.sum / acc.n) }))
}

export async function readSeasonPointsForDistribution(leagueId: string, season: number): Promise<number[]> {
  const rows = await prisma.seasonResult.findMany({
    where: { leagueId, season: String(season) },
    select: { pointsFor: true },
  })
  return rows.map((r) => num(r.pointsFor)).filter((v) => v > 0)
}

export async function readMargins(leagueId: string, season: number): Promise<LeagueWarehouseMargins> {
  const games = await prisma.matchupFact.findMany({
    where: { leagueId, season, scoreA: { gt: 0 } },
    select: { scoreA: true, scoreB: true },
  })
  let blowouts = 0
  let oneScore = 0
  let total = 0
  for (const g of games) {
    const margin = Math.abs(g.scoreA - g.scoreB)
    total += margin
    if (margin >= 30) blowouts += 1
    if (margin < 10) oneScore += 1
  }
  return {
    games: games.length,
    blowouts,
    oneScore,
    averageMargin: games.length ? round(total / games.length) : 0,
  }
}

export async function readSeasonSpread(leagueId: string, season: number): Promise<{ high: number; low: number } | null> {
  const points = await readSeasonPointsForDistribution(leagueId, season)
  if (points.length === 0) return null
  return { high: round(Math.max(...points)), low: round(Math.min(...points)) }
}

export async function readTitles(leagueId: string): Promise<LeagueWarehouseTitles> {
  const champs = await prisma.seasonResult.findMany({
    where: { leagueId, champion: true },
    select: { rosterId: true },
  })
  return { distinctChampions: new Set(champs.map((c) => c.rosterId)).size, titleSeasons: champs.length }
}

export async function readTransactionsByWeek(leagueId: string): Promise<LeagueWarehouseTransactionWeek[]> {
  const identity = await providerIdentity(leagueId)
  const rows = await prisma.decisionOsImportedActivity.findMany({
    where: { ...activityWhere(leagueId, identity), activityType: { in: ['trade', 'waiver'] } },
    select: { occurredAt: true, activityType: true },
  })
  const byWeek = new Map<number, { weekStart: Date; tradeCount: number; waiverCount: number }>()
  for (const r of rows) {
    const start = weekStart(r.occurredAt)
    const key = start.getTime()
    const acc = byWeek.get(key) ?? { weekStart: start, tradeCount: 0, waiverCount: 0 }
    if (r.activityType === 'trade') acc.tradeCount += 1
    else acc.waiverCount += 1
    byWeek.set(key, acc)
  }
  return [...byWeek.values()].sort((a, b) => a.weekStart.getTime() - b.weekStart.getTime())
}

/**
 * Per-manager action counts for the current window and the one immediately before it.
 *
 * ⚠ THE MANAGER KEY IS INSIDE THE JSON, NOT IN A COLUMN. `stableExternalManagerKey`,
 * `externalManagerId`, `rosterId` and `appUserId` are null on 100% of imported rows; identity
 * lives in `normalized.managerKeys` as `sleeper:<ownerId>`. Grouping on any of those columns
 * returns one bucket and looks like it worked.
 *
 * ⚠ AND THE NAME MAP MUST COME FROM THE NEWEST SNAPSHOT SEASON ONLY. Rosters change hands, so a
 * map built across all seasons attributes a departed manager's activity to whoever holds their
 * roster now — measured: two different Sleeper owner ids both resolving to one team.
 *
 * 🛑 A KEY WITH NO PROVIDER PREFIX IS AN ALLFANTASY USER, NOT A PROVIDER OWNER. The ingest keys a
 * move by the AllFantasy user whenever that manager has CLAIMED their team
 * (`buildPlatformManagerMapping`), and by `sleeper:<ownerId>` otherwise. Only the second form is in
 * the snapshot owner map, so every move by a manager who linked their account was dropped — the
 * most engaged people in a league read as the least active. Measured on production 2026-09-17:
 * 454 of 5,955 manager references in 28 days, 23 accounts, 118 leagues; a league owner showed as
 * inactive in their own league. Those keys resolve through `LeagueTeam.claimedByUserId`.
 *
 * Rows are one per TEAM, not one per key: a claimed manager's older moves carry the provider key and
 * newer ones the AllFantasy key, and co-owners carry two provider keys. Both are one team.
 */
/**
 * Sleeper transaction ids are time-ordered snowflakes: `id = (createdMs - SLEEPER_ID_EPOCH_MS) << 22`.
 * Not documented by Sleeper — DERIVED, and verified on production 2026-11-23 against all 442,870
 * `dw_transaction_facts` rows that carry both an id and Sleeper's own `createdAt`: every one decoded
 * to within one second. Used only for rows with no timestamp of their own (the trade backfills).
 */
const SLEEPER_ID_EPOCH_MS = 1_454_362_509_000

export function sleeperTransactionIdToDate(id: unknown): Date | null {
  if (typeof id !== 'string' || !/^\d{15,20}$/.test(id)) return null
  const ms = Number(BigInt(id) >> BigInt(22)) + SLEEPER_ID_EPOCH_MS
  // Outside 2017..now+1d is not a Sleeper transaction id, whatever it looks like.
  if (ms < Date.UTC(2017, 0, 1) || ms > Date.now() + 86_400_000) return null
  return new Date(ms)
}

/**
 * Each team's move times from `dw_transaction_facts` for one season, one entry per distinct
 * transaction (the table holds one row per player or per side). Rows that cannot be dated are
 * skipped rather than guessed. Never throws: a failed read leaves the imported-activity answer alone.
 */
async function readTransactionFactMoves(
  leagueId: string,
  season: number,
  names: Map<string, string>,
): Promise<Map<string, Date[]>> {
  let rows: Array<{ rosterId: string | null; payload: unknown }> = []
  try {
    rows = await prisma.transactionFact.findMany({
      where: { leagueId, season, type: { in: ['trade', 'waiver', 'free_agent'] } },
      select: { rosterId: true, payload: true },
    })
  } catch {
    rows = []
  }

  const seen = new Set<string>()
  const out = new Map<string, Date[]>()
  for (const row of rows ?? []) {
    const p = (row.payload ?? {}) as { createdAt?: unknown; rosterIds?: unknown; sleeperTransactionId?: unknown }
    const stamp = typeof p.createdAt === 'string' ? new Date(p.createdAt) : null
    const at = stamp && Number.isFinite(stamp.getTime()) ? stamp : sleeperTransactionIdToDate(p.sleeperTransactionId)
    if (!at) continue
    const rosterIds = Array.isArray(p.rosterIds) && p.rosterIds.length > 0 ? p.rosterIds : [row.rosterId]
    const txKey = typeof p.sleeperTransactionId === 'string' ? p.sleeperTransactionId : `${at.getTime()}`
    for (const rid of rosterIds) {
      const team = typeof rid === 'string' ? names.get(rid) : undefined
      if (!team || seen.has(`${txKey}|${team}`)) continue
      seen.add(`${txKey}|${team}`)
      const list = out.get(team) ?? []
      list.push(at)
      out.set(team, list)
    }
  }
  return out
}

export async function readManagerActivity(
  leagueId: string,
  lookbackDays: number,
): Promise<LeagueWarehouseManagerActivity[]> {
  const newestSnapshot = await prisma.rosterSnapshot.findFirst({
    where: { leagueId },
    orderBy: { season: 'desc' },
    select: { season: true },
  })
  if (!newestSnapshot?.season) return []

  const [snapshots, names, identity, claimed] = await Promise.all([
    prisma.rosterSnapshot.findMany({
      where: { leagueId, season: newestSnapshot.season },
      // `teamId` IS the roster id, so only the owner id has to come out of the JSON.
      select: { teamId: true, rosterPlayers: true },
    }),
    teamNames(leagueId),
    providerIdentity(leagueId),
    prisma.leagueTeam.findMany({
      where: { leagueId, claimedByUserId: { not: null } },
      select: { externalId: true, claimedByUserId: true },
    }),
  ])

  // One claimed team per user, or the key cannot say which team moved and is left out.
  const userToTeam = new Map<string, string | null>()
  for (const t of claimed) {
    const team = names.get(t.externalId)
    if (!t.claimedByUserId || !team) continue
    const seen = userToTeam.get(t.claimedByUserId)
    userToTeam.set(t.claimedByUserId, seen === undefined || seen === team ? team : null)
  }

  const ownerToTeam = new Map<string, string>()
  for (const snap of snapshots) {
    const team = names.get(snap.teamId)
    if (!team) continue
    const players = Array.isArray(snap.rosterPlayers) ? snap.rosterPlayers : []
    for (const raw of players) {
      const ownerId = (raw as { ownerId?: unknown } | null)?.ownerId
      if (typeof ownerId === 'string' && ownerId) ownerToTeam.set(ownerId, team)
    }
  }
  if (ownerToTeam.size === 0) return []

  const now = Date.now()
  const windowStart = new Date(now - lookbackDays * 86_400_000)
  const priorStart = new Date(now - lookbackDays * 2 * 86_400_000)

  const rows = await prisma.decisionOsImportedActivity.findMany({
    where: { ...activityWhere(leagueId, identity), activityType: { in: ['trade', 'waiver', 'roster_move'] } },
    select: { occurredAt: true, normalized: true },
  })

  const teamForKey = (rawKey: string): string | null => {
    if (/^[a-z]+:/.test(rawKey)) return ownerToTeam.get(rawKey.replace(/^[a-z]+:/, '')) ?? null
    return userToTeam.get(rawKey) ?? null
  }

  const counts = new Map<string, { current: number; prior: number; lastActionAt: Date | null }>()
  for (const row of rows) {
    const normalized = row.normalized as { managerKeys?: unknown } | null
    const keys = Array.isArray(normalized?.managerKeys) ? normalized.managerKeys : []
    // A move counts once per team, however many of that team's keys it carries.
    const teams = new Set<string>()
    for (const rawKey of keys) {
      if (typeof rawKey !== 'string') continue
      const team = teamForKey(rawKey)
      if (team) teams.add(team)
    }
    for (const team of teams) {
      const acc = counts.get(team) ?? { current: 0, prior: 0, lastActionAt: null }
      if (row.occurredAt > windowStart) acc.current += 1
      else if (row.occurredAt > priorStart) acc.prior += 1
      if (!acc.lastActionAt || row.occurredAt > acc.lastActionAt) acc.lastActionAt = row.occurredAt
      counts.set(team, acc)
    }
  }

  /*
   * ── The fresher second source: the warehouse transaction facts ──────────────────────────────
   * `decision_os_imported_activity` is refreshed by a daily cron that walks ~800 Sleeper leagues
   * ~40 at a time, so a league can go two weeks between refreshes. Measured on production
   * 2026-11-23: TPG Fantasy League's newest imported move was 2026-11-09 while
   * `dw_transaction_facts` (re-synced that morning) held 52 newer moves — so the inactive-manager
   * ladder told a commissioner to REPLACE a manager who had moved the day before.
   *
   * Merged per team by taking the NEWER last move and the LARGER window count from either source,
   * never the sum: the two tables hold the same Sleeper transactions and no shared id joins them
   * (`providerEventId` is null on imported rows), so adding them would double-count.
   */
  const facts = await readTransactionFactMoves(leagueId, newestSnapshot.season, names)
  for (const [team, fact] of facts) {
    const acc = counts.get(team) ?? { current: 0, prior: 0, lastActionAt: null }
    let current = 0
    let prior = 0
    for (const at of fact) {
      if (at > windowStart) current += 1
      else if (at > priorStart) prior += 1
      if (!acc.lastActionAt || at > acc.lastActionAt) acc.lastActionAt = at
    }
    acc.current = Math.max(acc.current, current)
    acc.prior = Math.max(acc.prior, prior)
    counts.set(team, acc)
  }

  const out: LeagueWarehouseManagerActivity[] = []
  for (const [managerName, acc] of counts) {
    out.push({ managerName, currentCount: acc.current, priorCount: acc.prior, lastActionAt: acc.lastActionAt })
  }
  /*
   * Name is the tiebreak, not an accident of Map order. Several managers legitimately share a
   * count in a quiet offseason, and without a deterministic second key the leaderboard reorders
   * between renders of identical data — which reads as movement that did not happen.
   */
  return out.sort((a, b) => b.currentCount - a.currentCount || a.managerName.localeCompare(b.managerName))
}

export interface LeagueWarehouseActivityMixSlice {
  activityType: string
  count: number
}

/**
 * All-time mix of activity types — the part-to-whole a donut is actually for.
 *
 * All-time rather than windowed on purpose: this answers "what kind of league is this", which is a
 * standing characteristic, not a 90-day reading. A windowed version would collapse to one or two
 * slices every offseason and imply the league stopped drafting.
 */
export async function readActivityMix(leagueId: string): Promise<LeagueWarehouseActivityMixSlice[]> {
  const identity = await providerIdentity(leagueId)
  const rows = await prisma.decisionOsImportedActivity.groupBy({
    by: ['activityType'],
    where: activityWhere(leagueId, identity),
    _count: { _all: true },
  })
  return rows
    .map((r) => ({ activityType: r.activityType, count: r._count._all }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count)
}

// The fingerprint reads (`readManagerFingerprints`, `readFingerprintAxisMax`) over `manager_psych_profiles` were
// removed 2026-11-19 with the personality profiles — re-score build item 10.

export interface LeagueWarehouseRecord {
  teamName: string
  wins: number
  losses: number
  seasons: number
  titles: number
}

/** All-time record per team across every season the import captured. */
export async function readAllTimeRecords(leagueId: string): Promise<LeagueWarehouseRecord[]> {
  const [rows, names] = await Promise.all([
    prisma.seasonResult.findMany({
      where: { leagueId },
      select: { rosterId: true, wins: true, losses: true, champion: true },
    }),
    teamNames(leagueId),
  ])
  const byTeam = new Map<string, LeagueWarehouseRecord>()
  for (const r of rows) {
    // A season row with no wins AND no losses is a scheduled-but-unplayed season (preseason
    // carries a full fixture list); counting it would inflate `seasons` with a 0-0 record.
    if (r.wins == null && r.losses == null) continue
    const wins = r.wins ?? 0
    const losses = r.losses ?? 0
    if (wins === 0 && losses === 0) continue
    const teamName = names.get(r.rosterId) ?? `Team ${r.rosterId}`
    const acc = byTeam.get(teamName) ?? { teamName, wins: 0, losses: 0, seasons: 0, titles: 0 }
    acc.wins += wins
    acc.losses += losses
    acc.seasons += 1
    if (r.champion) acc.titles += 1
    byTeam.set(teamName, acc)
  }
  return [...byTeam.values()].sort((a, b) => b.wins - a.wins || a.teamName.localeCompare(b.teamName))
}

/** Freshness and all-time totals for a league's imported activity. */
export async function readActivityWindow(leagueId: string, moveOnly = false): Promise<LeagueWarehouseActivityWindow> {
  const identity = await providerIdentity(leagueId)
  const where = {
    ...activityWhere(leagueId, identity),
    ...(moveOnly ? { activityType: { in: ['trade', 'waiver', 'roster_move'] } } : {}),
  }
  /*
   * The newest move comes from this grouped read, never from a `findFirst` ordered by date. That one made Postgres walk
   * the `occurredAt` index back through EVERY league's moves until it met one of this league's, so a league with no
   * moves read the whole table: 6.8 s on production 2027-01-01, while a commissioner waited for the league page.
   * Grouped, it reads only this league's rows: 4 ms for the same league.
   */
  const byType = await prisma.decisionOsImportedActivity.groupBy({
    by: ['activityType'],
    where,
    _count: { _all: true },
    _max: { occurredAt: true },
  })
  const counts = new Map(byType.map((r) => [r.activityType, r._count._all]))
  let lastActivityAt: Date | null = null
  for (const { _max } of byType) {
    if (_max.occurredAt && (!lastActivityAt || _max.occurredAt > lastActivityAt)) lastActivityAt = _max.occurredAt
  }
  return {
    lastActivityAt,
    tradeCount: counts.get('trade') ?? 0,
    waiverCount: counts.get('waiver') ?? 0,
    eventCount: byType.reduce((sum, r) => sum + r._count._all, 0),
  }
}
