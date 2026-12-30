/**
 * Fantasy OS — ESPN/Yahoo weekly-matchup parity collector.
 *
 * The durable Sleeper collector fills `WeeklyMatchup` through
 * `ensureMatchupsCached`; ESPN and Yahoo leagues had NO writer at all, so every
 * WeeklyMatchup-backed surface (week board, matchup views, season outlook)
 * silently rendered empty for them while every reader joins on the PLATFORM
 * league id. This collector writes the SAME shape: `leagueId` =
 * `League.platformLeagueId`, `rosterId` = the provider's numeric team id (the
 * ESPN team id; the `.t.<n>` tail of a Yahoo team key), `matchupId` = the
 * pairing's 1-based index within its week (synthesized, consistent for both
 * rows of a pairing), and 0-0 placeholder rows for unplayed weeks — the exact
 * conventions of `lib/rankings-engine/sleeper-matchup-cache`.
 *
 * Credentials are per importing user (ESPN cookies for private leagues, Yahoo
 * OAuth always). Each mirror row's user is tried in turn; a league with no
 * working credentials is SKIPPED with an honest note — never guessed at.
 *
 * Cadence state lives in `SportsDataCache` under
 * `external_matchup_sync:<provider>:<externalLeagueId>:<season>` — no schema
 * change. Per-league error isolation mirrors `runDueSleeperLeagues`: one
 * league's failure never blocks another, and stable enumeration order plus the
 * per-league TTL rotates the portfolio across heartbeats.
 */
import { prisma } from '@/lib/prisma'
import { resolveCadence, isInSeason } from '@/lib/import-os/season'
import {
  EspnImportConnectionError,
  EspnImportLeagueNotFoundError,
  fetchEspnScheduleForSync,
} from '@/lib/league-import/espn/EspnLeagueFetchService'
import {
  fetchYahooWeeklyMatchupsForSync,
  YahooImportConnectionError,
  YahooImportLeagueNotFoundError,
} from '@/lib/league-import/yahoo/YahooLeagueFetchService'
import { importedCategoryCacheKey, verifiedCategoryPairs, yahooRosterId } from './importedCategorySnapshots'

const CACHE_KEY_PREFIX = 'external_matchup_sync'
/** Full provider reads are heavier than Sleeper's keyless burst — refresh each league every 6h in season, not every 30min. */
const SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000
/** After an unexpected failure retry sooner, without hammering the provider. */
const FAILURE_RETRY_MS = 30 * 60 * 1000
/** Bound credential probes per league (a league can have many importing users). */
const MAX_USER_CANDIDATES = 3

/** A provider read window only; the provider still supplies the actual week and scoring period. */
export function externalMatchupSeasonActive(sport: string, season: number, now: Date): boolean {
  if (!Number.isInteger(season) || Number.isNaN(now.getTime())) return false
  const month = now.getUTCMonth() + 1
  const year = now.getUTCFullYear()
  switch (sport.toUpperCase()) {
    case 'NBA': return month >= 10 ? season === year : month <= 6 && season === year - 1
    case 'NHL': return month >= 9 ? season === year : month <= 6 && season === year - 1
    case 'NCAAB': return month >= 11 ? season === year : month <= 4 && season === year - 1
    case 'NCAAF': return month >= 8 ? season === year : month === 1 && season === year - 1
    case 'SOCCER': return month >= 8 ? season === year : month <= 6 && season === year - 1
    case 'MLB': return month >= 3 && month <= 11 && season === year
    default: return false
  }
}

type ExternalMatchupProvider = 'espn' | 'yahoo'

interface ExternalMatchupConnection {
  provider: ExternalMatchupProvider
  /** The provider's league id — ESPN numeric id / Yahoo league key. Matches `League.platformLeagueId`. */
  externalLeagueId: string
  season: number
  sport: string
  /** Importing users whose stored credentials may unlock the league, in import order. */
  userIds: string[]
}

export interface ExternalMatchupLeagueResult {
  runKey: string
  status: 'synced' | 'skipped' | 'failed' | 'not_due'
  note?: string
  weeksWritten?: number
  weeksUnchanged?: number
  /** Rows written for a week with no opponent — see `applySchedule`. */
  soloRowsWritten?: number
}

export interface ExternalMatchupParityResult {
  enumerated: number
  synced: number
  skipped: number
  failed: number
  notDue: number
  results: ExternalMatchupLeagueResult[]
}

/**
 * Latest imported season per (provider, externalLeagueId) — older seasons are
 * frozen history and never refetched — with every same-season mirror's user id
 * collected as a credential candidate.
 */
export async function enumerateExternalMatchupConnections(): Promise<ExternalMatchupConnection[]> {
  const rows = await prisma.league.findMany({
    where: {
      platform: { in: ['espn', 'yahoo'] },
      platformLeagueId: { not: '' },
    },
    select: { platform: true, platformLeagueId: true, season: true, sport: true, userId: true },
    orderBy: [{ season: 'desc' }, { createdAt: 'asc' }],
  })

  const byLeague = new Map<string, ExternalMatchupConnection>()
  for (const row of rows) {
    const provider = row.platform as ExternalMatchupProvider
    const externalLeagueId = String(row.platformLeagueId ?? '').trim()
    if (!externalLeagueId) continue
    const key = `${provider}:${externalLeagueId}`
    const existing = byLeague.get(key)
    if (!existing) {
      byLeague.set(key, {
        provider,
        externalLeagueId,
        season: row.season,
        sport: String(row.sport),
        userIds: [row.userId],
      })
    } else if (existing.season === row.season && !existing.userIds.includes(row.userId)) {
      existing.userIds.push(row.userId)
    }
  }
  return Array.from(byLeague.values())
}

/**
 * Provider team id → WeeklyMatchup.rosterId. ESPN team ids are numeric
 * strings; Yahoo team keys carry the numeric id after `.t.`. Anything
 * non-numeric is rejected (the row is dropped, never invented).
 *
 * Still validates as an integer even though the column is now String: ESPN and
 * Yahoo ids are never zero-padded (unlike MFL's), so canonicalizing through
 * `String(n)` strips incidental whitespace/formatting and keeps their id space
 * exactly as plain-unpadded as it always was -- this function is not where a
 * zero-padded id would ever appear.
 */
function toRosterId(provider: ExternalMatchupProvider, sourceTeamId: string): string | null {
  if (provider === 'yahoo') return yahooRosterId(sourceTeamId)
  const raw = sourceTeamId
  const n = Number(String(raw).trim())
  return Number.isInteger(n) && n >= 0 ? String(n) : null
}

export type ScheduleWeekInput = {
  week: number
  season: number
  /**
   * `teamId2` is null for a week with NO OPPONENT — an ESPN total-points or knockout
   * league, where every team is scored against the field rather than paired off.
   *
   * ⚠ WIDENED RATHER THAN FORKED. Fantrax, Fleaflicker, MFL and Yahoo all build this
   * shape and all pass a real id, so `string | null` costs them nothing; a second
   * "solo" array would have meant a second row-writing path, and `applySchedule` is
   * shared precisely because what a WeeklyMatchup row MEANS must not diverge per
   * provider.
   */
  matchups: Array<{ teamId1: string; teamId2: string | null; points1?: number; points2?: number;
    categories1?: Record<string, number>; categories2?: Record<string, number> }>
}

/**
 * Idempotent per-week apply. Same row semantics as the Sleeper writer
 * (`sleeper-matchup-cache`): an unplayed side is 0-0, win = pointsFor >
 * pointsAgainst. A week whose stored rows already match is left untouched;
 * a changed week is replaced whole (delete + createMany), mirroring
 * `refreshWeekCache`.
 */
/**
 * ⚠ EXPORTED, AND TAKES A RESOLVER RATHER THAN A PROVIDER NAME.
 *
 * `provider` was only ever used to pick a `toRosterId`, and a second writer
 * (`fantraxMatchupParity`) needs the identical row semantics with a different
 * id mapping. Copying this function would put two definitions of "what a
 * WeeklyMatchup row means" in the tree, and the two drifting is invisible: both
 * write rows, both look right, and the surfaces that read them disagree about
 * who won. One definition, one resolver argument.
 */
export async function applySchedule(
  toRoster: (sourceTeamId: string) => string | null,
  externalLeagueId: string,
  schedule: ScheduleWeekInput[]
): Promise<{ weeksWritten: number; weeksUnchanged: number; soloRowsWritten: number }> {
  let weeksWritten = 0
  let weeksUnchanged = 0
  /*
   * 🛑 THIS COUNTER IS THE EXPERIMENT, NOT DECORATION. Before this change an ESPN
   * total-points league recorded `weeksWritten: 0, weeksUnchanged: 0` — and that reading
   * is produced BOTH by "ESPN sent unpaired entries and we dropped every one" and by
   * "ESPN sent no schedule at all". The two are indistinguishable in the sync state, so
   * there was no way to tell whether a fix would do anything. A non-zero count here says
   * unpaired entries exist and are now landing; a count that stays 0 while the league
   * still reads 0/0 says ESPN genuinely serves no schedule for that format, and the next
   * step is the standings, not this path.
   */
  let soloRowsWritten = 0

  for (const weekEntry of schedule) {
    const rows: Array<{
      rosterId: string
      matchupId: number
      /** Which of this roster's games in the week the row is; 1 unless the league plays several. */
      game: number
      pointsFor: number
      pointsAgainst: number
      win: number
    }> = []
    /*
     * A league whose teams play several games a week (Fantrax: 3 or 5) lists a roster once per
     * game. Each game is its own row, numbered in the order the provider lists them; the pairing
     * stays on `matchupId`, which every reader already groups by. Before `game` existed the
     * roster-week key kept the first game and `skipDuplicates` silently dropped the rest, leaving
     * the survivors as half-pairs.
     */
    const gamesSeen = new Map<string, number>()
    const nextGame = (rosterId: string): number => {
      const game = (gamesSeen.get(rosterId) ?? 0) + 1
      gamesSeen.set(rosterId, game)
      return game
    }
    weekEntry.matchups.forEach((m, index) => {
      const roster1 = toRoster(m.teamId1)
      if (roster1 == null) return
      const p1 = typeof m.points1 === 'number' && Number.isFinite(m.points1) ? m.points1 : 0
      /*
       * `index + 1` is unique WITHIN the week, so a solo entry can never share a
       * `matchupId` with a pair or with another solo. That is what keeps `pairRows`
       * honest: it groups on (league, season, week, matchupId) and takes only groups of
       * exactly two, so these rows stay unpaired by construction rather than by a flag.
       */
      const matchupId = index + 1

      /*
       * ⚠ NO OPPONENT. `pointsAgainst` is 0 because there is no opponent to have scored
       * it — NOT because the opponent scored nothing, and the distinction is load-bearing:
       * `isScored` treats a row as played when EITHER side is positive, so a solo row with
       * real points still counts, while an unplayed one stays 0-0 exactly as before.
       *
       * `win` is 0 for the same reason. In a field format the result is a rank, which is
       * not knowable from one row, and inventing a 1 here would put a fake record on a
       * standings screen.
       */
      if (m.teamId2 == null || m.teamId2 === '') {
        rows.push({ rosterId: roster1, matchupId, game: nextGame(roster1), pointsFor: p1, pointsAgainst: 0, win: 0 })
        soloRowsWritten += 1
        return
      }

      const roster2 = toRoster(m.teamId2)
      if (roster2 == null) return
      const p2 = typeof m.points2 === 'number' && Number.isFinite(m.points2) ? m.points2 : 0
      rows.push({ rosterId: roster1, matchupId, game: nextGame(roster1), pointsFor: p1, pointsAgainst: p2, win: p1 > p2 ? 1 : 0 })
      rows.push({ rosterId: roster2, matchupId, game: nextGame(roster2), pointsFor: p2, pointsAgainst: p1, win: p2 > p1 ? 1 : 0 })
    })
    if (rows.length === 0) continue

    const existing = await prisma.weeklyMatchup.findMany({
      where: { leagueId: externalLeagueId, seasonYear: weekEntry.season, week: weekEntry.week },
      select: { rosterId: true, matchupId: true, game: true, pointsFor: true, pointsAgainst: true, win: true },
    })
    // Keyed by roster AND game: a roster has one row per game it plays in the week.
    const byRoster = new Map(existing.map((r) => [`${r.rosterId}#${r.game ?? 1}`, r]))
    const unchanged =
      existing.length === rows.length &&
      rows.every((r) => {
        const prev = byRoster.get(`${r.rosterId}#${r.game}`)
        return (
          prev != null &&
          prev.matchupId === r.matchupId &&
          Math.abs(prev.pointsFor - r.pointsFor) < 0.005 &&
          Math.abs(prev.pointsAgainst - r.pointsAgainst) < 0.005 &&
          prev.win === r.win
        )
      })
    if (unchanged) {
      weeksUnchanged++
      continue
    }

    await prisma.weeklyMatchup.deleteMany({
      where: { leagueId: externalLeagueId, seasonYear: weekEntry.season, week: weekEntry.week },
    })
    await prisma.weeklyMatchup.createMany({
      data: rows.map((r) => ({
        leagueId: externalLeagueId,
        seasonYear: weekEntry.season,
        week: weekEntry.week,
        ...r,
      })),
      skipDuplicates: true,
    })
    weeksWritten++
  }

  return { weeksWritten, weeksUnchanged, soloRowsWritten }
}

function cacheKeyFor(connection: ExternalMatchupConnection): string {
  return `${CACHE_KEY_PREFIX}:${connection.provider}:${connection.externalLeagueId}:${connection.season}`
}

async function recordSyncState(
  cacheKey: string,
  ttlMs: number,
  data: Record<string, unknown>
): Promise<void> {
  const expiresAt = new Date(Date.now() + ttlMs)
  await prisma.sportsDataCache.upsert({
    where: { cacheKey },
    update: { data: data as object, expiresAt },
    create: { cacheKey, data: data as object, expiresAt },
  })
}

/**
 * Fetch the league's weekly schedule, trying each importing user's stored
 * credentials in turn. A connection error (missing/expired cookies or OAuth)
 * moves on to the next candidate; running out of candidates returns an honest
 * skip note. A not-found is a skip too. Anything else throws to the caller's
 * per-league isolation.
 */
async function fetchScheduleWithCandidates(
  connection: ExternalMatchupConnection
): Promise<{ schedule: ScheduleWeekInput[] } | { skipNote: string }> {
  const candidates = connection.userIds.slice(0, MAX_USER_CANDIDATES)
  let lastConnectionNote: string | null = null

  for (const userId of candidates) {
    try {
      if (connection.provider === 'espn') {
        const schedule = await fetchEspnScheduleForSync(
          userId,
          connection.externalLeagueId,
          connection.season
        )
        return { schedule }
      }
      const { schedule } = await fetchYahooWeeklyMatchupsForSync(userId, connection.externalLeagueId)
      return {
        schedule: schedule.map((week) => ({
          week: week.week,
          season: week.season,
          matchups: week.matchups.map((m) => ({
            teamId1: m.teamKey1,
            teamId2: m.teamKey2,
            points1: m.points1,
            points2: m.points2,
            categories1: m.categories1,
            categories2: m.categories2,
          })),
        })),
      }
    } catch (err) {
      if (err instanceof EspnImportConnectionError || err instanceof YahooImportConnectionError) {
        // This user's stored credentials don't unlock the league — try the next mirror's user.
        lastConnectionNote = err.message
        continue
      }
      if (err instanceof EspnImportLeagueNotFoundError || err instanceof YahooImportLeagueNotFoundError) {
        return { skipNote: err.message }
      }
      throw err
    }
  }
  return { skipNote: lastConnectionNote ?? 'no importing user with working credentials' }
}

export async function runExternalMatchupParity(input?: {
  now?: Date
  /** Max leagues to actually sync this tick — full provider reads are heavier than Sleeper's. Default 3. */
  maxLeagues?: number
}): Promise<ExternalMatchupParityResult> {
  const now = input?.now ?? new Date()
  const maxLeagues = input?.maxLeagues ?? 3
  const connections = await enumerateExternalMatchupConnections()

  const summary: ExternalMatchupParityResult = {
    enumerated: connections.length,
    synced: 0,
    skipped: 0,
    failed: 0,
    notDue: 0,
    results: [],
  }

  let executed = 0
  for (const connection of connections) {
    if (executed >= maxLeagues) break
    const runKey = `${connection.provider}:${connection.externalLeagueId}:${connection.season}`

    // The NFL answers from the shared calendar. Other sports use a bounded provider-read
    // window that also checks the league's own season year: the calendar knows the date, not
    // which season a league belongs to, so by it alone an NBA league last played two years ago
    // would read as in season every winter. The provider supplies the actual scoring week.
    const { state } = resolveCadence({ sport: connection.sport, provider: connection.provider, now })
    const active = connection.sport.toLowerCase() === 'nfl'
      ? isInSeason(state)
      : externalMatchupSeasonActive(connection.sport, connection.season, now)
    if (!active) {
      summary.notDue++
      summary.results.push({ runKey, status: 'not_due', note: `season state ${state}` })
      continue
    }

    const cacheKey = cacheKeyFor(connection)
    const cached = await prisma.sportsDataCache.findUnique({
      where: { cacheKey },
      select: { expiresAt: true },
    })
    if (cached && cached.expiresAt.getTime() > now.getTime()) {
      summary.notDue++
      summary.results.push({ runKey, status: 'not_due' })
      continue
    }

    executed++
    try {
      const fetched = await fetchScheduleWithCandidates(connection)
      if ('skipNote' in fetched) {
        summary.skipped++
        summary.results.push({ runKey, status: 'skipped', note: fetched.skipNote })
        await recordSyncState(cacheKey, SYNC_INTERVAL_MS, {
          status: 'skipped',
          note: fetched.skipNote,
          at: now.toISOString(),
        })
        continue
      }
      const { weeksWritten, weeksUnchanged, soloRowsWritten } = await applySchedule(
        (id) => toRosterId(connection.provider, id),
        connection.externalLeagueId,
        fetched.schedule
      )
      if (connection.provider === 'yahoo' || connection.provider === 'espn') {
        for (const week of fetched.schedule) {
          const pairs = verifiedCategoryPairs(week.matchups, (id) => toRosterId(connection.provider, id))
          if (!pairs.length) continue
          const key = importedCategoryCacheKey(connection.provider, connection.externalLeagueId, week.season, week.week)
          const expiresAt = new Date(now.getTime() + 10 * 365 * 86_400_000)
          const data = { provider: connection.provider, leagueId: connection.externalLeagueId, season: week.season,
            week: week.week, fetchedAt: now.toISOString(), pairs }
          await prisma.sportsDataCache.upsert({ where: { cacheKey: key },
            create: { cacheKey: key, data, expiresAt }, update: { data, expiresAt } })
        }
      }
      summary.synced++
      summary.results.push({ runKey, status: 'synced', weeksWritten, weeksUnchanged, soloRowsWritten })
      /*
       * ⚠ `soloRowsWritten` IS RECORDED EVEN WHEN ZERO, on purpose. A league reading
       * `weeksWritten: 0, weeksUnchanged: 0, soloRowsWritten: 0` after this change has been
       * served no schedule by ESPN at all — which is a different problem from the one this
       * counter exists to catch, and the only way to tell them apart from outside.
       */
      await recordSyncState(cacheKey, SYNC_INTERVAL_MS, {
        status: 'synced',
        weeksWritten,
        weeksUnchanged,
        soloRowsWritten,
        at: now.toISOString(),
      })
    } catch (err) {
      // Per-league isolation: one league's failure never blocks the rest.
      const note = err instanceof Error ? err.message.slice(0, 200) : 'sync failed'
      summary.failed++
      summary.results.push({ runKey, status: 'failed', note })
      await recordSyncState(cacheKey, FAILURE_RETRY_MS, {
        status: 'failed',
        note,
        at: now.toISOString(),
      }).catch(() => {})
    }
  }

  return summary
}
