/*
 * ⚠ NO `import 'server-only'` HERE, DELIBERATELY, AND ITS SIBLINGS DO THE SAME.
 * `backfillSleeperDraftIds.ts` and `sleeperHostedDraftHistory.ts` both omit it
 * for the same reason: these modules are invoked by scripts as well as by server
 * code, and `server-only` throws the moment a plain Node/tsx process imports
 * them. It bought nothing here — this module has no client caller and could not
 * acquire one without also importing prisma — and it cost the backfill script
 * the ability to reuse the writer instead of duplicating it.
 *
 * ⚠ THE TEST SUITE WOULD NOT HAVE CAUGHT THIS. vitest stubs `server-only`, so
 * all nine tests passed with the import present. `npx tsx` is the honest control
 * for whether a lib module is script-importable.
 */
import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { sharedReadCacheActive } from '@/lib/af-projections/sharedReadCache'
import { getLeagueMatchups } from '@/lib/sleeper-client'
import { changeAwareWritesEnabled } from '@/lib/league-import/changeAwareWrites'

/**
 * Sleeper → `league_player_weekly_scores`: per-player weekly scoring for an
 * imported league, stored as Sleeper itself scored it.
 *
 * This is the writer whose absence made `lib/core-app/matchup.ts` declare
 * `playerScoring` unavailable ("per-player weekly scoring is not ingested for
 * imported leagues"). Every other piece already existed — the endpoint, the
 * client, the typed payload — but nothing joined them to storage.
 *
 * ⚠ POINTS ARE STORED AS SLEEPER REPORTS THEM AND ARE NEVER RECOMPUTED.
 * `players_points` is already scored by that league's own settings. Re-deriving
 * it from raw stats would mean reproducing Sleeper's arithmetic — including
 * whatever custom rules the commissioner set — and any mismatch shows the user a
 * number their own platform disagrees with. The whole value of an imported
 * league is fidelity to the source. This is also why no other provider can fill
 * this gap: contracts/rolling-insights/ENDPOINTS.yaml states its only fantasy
 * fields are DraftKings scoring, explicitly "useless for custom league settings".
 *
 * ⚠ IDS STAY IN PROVIDER SPACE. See the model doc — resolving to canonical
 * players here would discard the ~13% that do not bridge. The read path resolves
 * them, and it already knows how.
 */

/** What one league-week ingestion did, in terms a caller can act on. */
export type IngestSleeperPlayerScoresResult = {
  leagueId: string
  season: number
  week: number
  /**
   * Rows actually INSERTED or CHANGED by this call — never rows that were already correct.
   *
   * ⚠ THIS USED TO COUNT EVERY ROW SENT TO THE DATABASE, changed or not, so a sync of an
   * unchanged week reported hundreds of "upserts". `liveSleeperPointsSync` reads it as "this
   * league's board moved" and reruns season outlooks on it, so the old count reran them on
   * every pass whether or not a single point had changed.
   */
  scoresUpserted: number
  /** Rows the provider reported that were already stored exactly as reported — nothing written. */
  scoresUnchanged: number
  /** Rosters whose week carried no real scoring yet, so nothing was written. */
  rostersSkippedUnscored: number
  /**
   * Rosters Sleeper returned with a `players_points` map we could not read.
   * Surfaced rather than swallowed — a provider shape change should be visible,
   * not silently produce an empty week.
   */
  rostersMalformed: number
  /** Never thrown past the caller; a bad week must not abort a multi-week run. */
  error: string | null
}

/**
 * A Sleeper matchup row with no real recorded scoring yet.
 *
 * ⚠ SLEEPER RETURNS A PLACEHOLDER ROW FOR EVERY WEEK/ROSTER REGARDLESS OF
 * WHETHER IT HAS BEEN PLAYED, with all-zero points. Writing those would fill the
 * table with zeroes that are indistinguishable from "he played and scored
 * nothing" — the exact null-is-not-zero confusion `LineupPlayer.projectedPoints`
 * already documents. Borrowed from the replay framework's
 * `ingestSleeperLineupsForLeague`, which hit this first.
 */
/*
 * ── SAME-PAYLOAD SKIP (2026-12-02) ────────────────────────────────────────────────────────────
 *
 * ⚠ THE STORED-WEEK READ BELOW WAS THE #5 QUERY BY ROWS RETURNED: ~1.1M calls in 18 days, ~284 rows
 * each (pg_stat_statements on the production Neon project). The active sync lane re-syncs FINISHED weeks
 * every five minutes per league and the live tick re-reads every two, so almost every call fetched a
 * Sleeper payload identical to the last one, read the whole stored week, and wrote nothing.
 *
 * So: once a league-week has been fully applied (read, compared, written, no error), its payload's hash
 * is remembered in this process. A later call whose payload hashes the same returns before the read,
 * reporting every row as unchanged. The entry is NOT refreshed by a skip, so a full read-and-compare
 * still happens at least every SAME_PAYLOAD_SKIP_MS — that bounds the one thing a skip cannot see: a row
 * another writer changed to DIFFERENT values in the meantime (the old path would have re-asserted
 * Sleeper's values on the next call; now it does so within 15 minutes).
 *
 * Per process, never shared: a skip is a claim about what THIS process last wrote. Off under Vitest
 * unless a test turns the shared-read cache on, so suites keep exercising the read on every call.
 */
const SAME_PAYLOAD_SKIP_MS = 15 * 60_000
const SAME_PAYLOAD_MAX_ENTRIES = 5_000

type AppliedPayload = { at: number; hash: string; unchanged: number; rostersSkippedUnscored: number; rostersMalformed: number }
const appliedPayloads = new Map<string, AppliedPayload>()

function payloadHash(matchups: unknown): string | null {
  try {
    return createHash('sha256').update(JSON.stringify(matchups)).digest('hex')
  } catch {
    return null
  }
}

function recallAppliedPayload(key: string, hash: string | null, now: number): AppliedPayload | null {
  if (!hash || !sharedReadCacheActive()) return null
  const hit = appliedPayloads.get(key)
  if (!hit) return null
  if (now - hit.at > SAME_PAYLOAD_SKIP_MS) {
    appliedPayloads.delete(key)
    return null
  }
  return hit.hash === hash ? hit : null
}

function rememberAppliedPayload(key: string, hash: string | null, now: number, result: IngestSleeperPlayerScoresResult, rows: number): void {
  if (!hash || result.error || !sharedReadCacheActive()) return
  if (appliedPayloads.size >= SAME_PAYLOAD_MAX_ENTRIES) {
    for (const [k, v] of appliedPayloads) if (now - v.at > SAME_PAYLOAD_SKIP_MS) appliedPayloads.delete(k)
    if (appliedPayloads.size >= SAME_PAYLOAD_MAX_ENTRIES) appliedPayloads.clear()
  }
  appliedPayloads.set(key, {
    at: now,
    hash,
    unchanged: rows,
    rostersSkippedUnscored: result.rostersSkippedUnscored,
    rostersMalformed: result.rostersMalformed,
  })
}

/** Tests only: forget every remembered payload. */
export function resetAppliedSleeperPayloadsForTests(): void {
  appliedPayloads.clear()
}

function scoreNumber(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && value.trim() === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/**
 * 🛑 EVERY PLAYER IS EVIDENCE, NOT ONLY THE STARTERS. In best ball Sleeper leaves the starter slots empty until the week
 * closes, so a team whose best five had 81 points showed 0 for the team and 0 for every starter. Its week was filed as
 * unplayed and none of its players' points were stored (a real Guilly final, 2026-12-27). An unplayed week is still all
 * zeros, players included.
 */
function hasRealScoring(points: unknown, startersPoints: unknown[], pointsByPlayer: object): boolean {
  return [points, ...startersPoints, ...Object.values(pointsByPlayer)].some(value => {
    const score = scoreNumber(value)
    return score !== null && score !== 0
  })
}

type StoredScore = {
  playerId: string
  rosterId: number | null
  points: number
  isStarter: boolean
  source: string
}

type IncomingScore = {
  playerId: string
  rosterId: number | null
  points: number
  isStarter: boolean
}

/** Stored exactly as Sleeper now reports it, so writing it again would change nothing. */
function sameScore(stored: StoredScore, incoming: IncomingScore): boolean {
  return (
    stored.source === 'sleeper' &&
    stored.points === incoming.points &&
    stored.rosterId === incoming.rosterId &&
    stored.isStarter === incoming.isStarter
  )
}

/**
 * Ingest one league-week.
 *
 * `platformLeagueId` is the SLEEPER league id — the same space
 * `WeeklyMatchup.leagueId` uses, so the two join without a translation step.
 *
 * `isFinalized` is deliberately not a parameter here. Stat corrections reprocess
 * for ~12h after a game ends, so nothing this writer observes at ingestion time
 * can justify calling a score final; only a later reconcile pass can. A row this
 * writer inserts or CHANGES is therefore written provisional (`false`).
 *
 * 🛑 AN UNCHANGED ROW IS NOT WRITTEN AT ALL, AND THAT IS WHAT KEEPS A SEALED SCORE SEALED.
 * This used to upsert every row on every call with `isFinalized: false`, so each re-sync of a
 * finished week (every five minutes, per league, from the active lane) un-sealed every score
 * the reconcile pass in `lib/draft-archive/ingestion/importedResults.ts` had sealed, and that
 * pass then had to seal them all again. A score the provider still reports identically has
 * not been corrected, so there is nothing to make provisional.
 *
 * ⚠ ONE READ AND AT MOST TWO WRITES PER LEAGUE-WEEK. The stored week is read once (it also
 * answers the "has this roster-week been scored before" question that used to be one query per
 * roster). New rows go in one `createMany`; changed rows in one guarded `UPDATE`, which
 * re-checks `IS DISTINCT FROM` itself, so a row another writer brought up to date between the
 * read and the write is left alone rather than un-sealed. An unchanged week issues no write.
 *
 * Kill switch: `AF_CHANGE_AWARE_WRITES_OFF` containing `weekly-scores` (or `all`) restores the
 * previous one-upsert-per-row writer below, unchanged. See `lib/league-import/changeAwareWrites.ts`.
 */
export async function ingestSleeperPlayerScoresForWeek(
  platformLeagueId: string,
  season: number,
  week: number,
): Promise<IngestSleeperPlayerScoresResult> {
  if (!changeAwareWritesEnabled('weekly-scores')) {
    return ingestSleeperPlayerScoresForWeekLegacy(platformLeagueId, season, week)
  }
  const result: IngestSleeperPlayerScoresResult = {
    leagueId: platformLeagueId,
    season,
    week,
    scoresUpserted: 0,
    scoresUnchanged: 0,
    rostersSkippedUnscored: 0,
    rostersMalformed: 0,
    error: null,
  }

  /*
   * 🛑 WHEN THIS OBSERVATION WAS TAKEN, AND THE ONLY ORDERING TWO WRITERS SHARE.
   *
   * The league sync (both lanes) and the live-score tick call this same function for the same
   * league-weeks, and no lock spans them: the sync's lock is per run key, the live tick takes
   * none. So a sync that began fetching before a live tick can finish writing AFTER it, and
   * without a guard it would replace the newer live points with its older ones.
   *
   * Captured BEFORE the provider call and stored as the row's `updatedAt`, it makes every row
   * carry the time its values were observed. The UPDATE below then refuses to touch a row whose
   * stored observation is newer than this one — so the newest observation wins regardless of
   * which write commits last. Nothing else reads this table's `updatedAt` (checked), so giving
   * it observation-time meaning changes no consumer.
   */
  const observedAt = new Date()
  const observedAtIso = observedAt.toISOString()

  let matchups
  try {
    matchups = await getLeagueMatchups(platformLeagueId, week)
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e)
    return result
  }

  if (!Array.isArray(matchups) || matchups.length === 0) {
    return result
  }

  const payloadKey = `${platformLeagueId}|${season}|${week}`
  const hash = payloadHash(matchups)
  const applied = recallAppliedPayload(payloadKey, hash, observedAt.getTime())
  if (applied) {
    return {
      ...result,
      scoresUnchanged: applied.unchanged,
      rostersSkippedUnscored: applied.rostersSkippedUnscored,
      rostersMalformed: applied.rostersMalformed,
    }
  }

  let stored: StoredScore[]
  try {
    stored = await prisma.leaguePlayerWeeklyScore.findMany({
      where: { leagueId: platformLeagueId, seasonYear: season, week },
      select: { playerId: true, rosterId: true, points: true, isStarter: true, source: true },
    })
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e)
    return result
  }
  const storedByPlayer = new Map(stored.map(row => [row.playerId, row]))
  const scoredRosters = new Set(
    stored.filter(row => row.source === 'sleeper' && row.rosterId !== null).map(row => row.rosterId),
  )

  /*
   * Keyed by player, last roster wins — the same row the old one-upsert-per-player loop left
   * behind when a player appeared under two rosters. It also matters for correctness now: one
   * INSERT … ON CONFLICT cannot touch the same row twice, and Postgres rejects the whole
   * statement if it is asked to.
   */
  const incoming = new Map<string, IncomingScore>()

  for (const m of matchups) {
    const startersPoints = Array.isArray(m.starters_points) ? m.starters_points : []
    const pointsByPlayer = m.players_points
    if (!pointsByPlayer || typeof pointsByPlayer !== 'object' || Array.isArray(pointsByPlayer)) {
      result.rostersMalformed += 1
      continue
    }

    if (!hasRealScoring(m.points, startersPoints, pointsByPlayer)) {
      // A previously scored roster can legitimately be corrected back to zero.
      // Unknown/future roster-weeks still have no evidence of actual scoring.
      const rosterId = scoreNumber(m.roster_id)
      const recorded = rosterId !== null && Number.isSafeInteger(rosterId) && rosterId > 0 && scoredRosters.has(rosterId)
      if (!recorded) {
        result.rostersSkippedUnscored += 1
        continue
      }
    }

    // Starters are identified by position in `starters`, which is how Sleeper
    // pairs them with `starters_points`. Membership is all we need here.
    const starterIds = new Set(Array.isArray(m.starters) ? m.starters : [])
    const rosterId = Number.isFinite(Number(m.roster_id)) ? Number(m.roster_id) : null

    /*
     * ⚠ READ AS `unknown`, NOT AS THE DECLARED `number`. `SleeperMatchup` types
     * `players_points` as Record<string, number>, but that is a claim about the
     * provider rather than a guarantee about the bytes on the wire — nothing
     * validates the payload at the boundary. Trusting the declared type made
     * `raw === ''` unreachable-by-type and tsc rejected it, which is the compiler
     * correctly pointing out that the guard and the type disagree. The runtime is
     * the one that decides, so the value is widened here and narrowed below.
     */
    const rawEntries = Object.entries(pointsByPlayer) as Array<[string, unknown]>

    for (const [playerId, raw] of rawEntries) {
      /*
       * ⚠ THE ABSENCE CHECK HAS TO COME BEFORE THE COERCION, AND MY FIRST VERSION
       * DID NOT. `Number(null)` is 0 and `Number.isFinite(0)` is true, so guarding
       * only on the coerced value lets a missing score through as a real zero —
       * writing a row that asserts "he scored nothing" from a value that said
       * nothing at all. Caught by the test below, not by review.
       *
       * Null is not zero: the same rule `LineupPlayer.projectedPoints` states, and
       * the same direction of harm — a fabricated zero drags a lineup total down
       * and makes someone bench a player they should start.
       */
      const points = scoreNumber(raw)
      if (points === null) continue

      /*
       * ⚠ SLEEPER USES "0" AS THE EMPTY-SLOT MARKER in `starters`. It is not a
       * player id and must never become a row, or every league with an unfilled
       * starter slot grows a phantom player who scores.
       */
      if (!playerId || playerId === '0') continue

      incoming.delete(playerId)
      incoming.set(playerId, {
        playerId,
        rosterId,
        points,
        isStarter: starterIds.has(playerId),
      })
    }
  }

  const inserts: IncomingScore[] = []
  const updates: IncomingScore[] = []
  for (const row of incoming.values()) {
    const prior = storedByPlayer.get(row.playerId)
    if (!prior) inserts.push(row)
    else if (sameScore(prior, row)) result.scoresUnchanged += 1
    else updates.push(row)
  }
  if (inserts.length === 0 && updates.length === 0) {
    rememberAppliedPayload(payloadKey, hash, observedAt.getTime(), result, incoming.size)
    return result
  }

  try {
    /*
     * NEW rows go through Prisma, so they get the model's own `@default(cuid())` id and its
     * `createdAt`/`updatedAt` handling, exactly as the old per-row upsert gave them.
     *
     * ⚠ `skipDuplicates` MEANS A ROW ANOTHER WRITER INSERTED SINCE THE READ IS SKIPPED, NOT
     * OVERWRITTEN — and `count` says only HOW MANY were skipped, never WHICH. So when it falls
     * short, EVERY attempted insert joins the update pass. That is safe for the rows this call did
     * insert: they already hold exactly these values, so `IS DISTINCT FROM` leaves them alone.
     * The conflicting rows are then settled by the same two guards as any other update.
     */
    if (inserts.length > 0) {
      const created = await prisma.leaguePlayerWeeklyScore.createMany({
        data: inserts.map(row => ({
          leagueId: platformLeagueId,
          seasonYear: season,
          week,
          playerId: row.playerId,
          rosterId: row.rosterId,
          points: row.points,
          isStarter: row.isStarter,
          isFinalized: false,
          source: 'sleeper',
          updatedAt: observedAt,
        })),
        skipDuplicates: true,
      })
      result.scoresUpserted += created.count
      if (created.count < inserts.length) updates.push(...inserts)
    }

    /*
     * CHANGED rows in one statement, with two guards evaluated against each row AS IT IS AT WRITE
     * TIME, not as it was read:
     *   - `IS DISTINCT FROM`: a row another writer already brought to these values — or one the
     *     reconcile pass sealed with these values — is not touched, and stays sealed.
     *   - `"updatedAt" <= observedAt`: a row holding a NEWER observation than ours (a live tick
     *     that fetched after we did) is not overwritten with our older one. See `observedAt`.
     *
     * ⚠ THE TIMESTAMP IS CONVERTED EXPLICITLY. The column is `timestamp(3)` without a zone and
     * Prisma stores UTC in it; `::timestamptz AT TIME ZONE 'UTC'` yields that same UTC wall time
     * whatever the session time zone is. A bare timestamp parameter would not.
     */
    if (updates.length > 0) {
      result.scoresUpserted += await prisma.$executeRaw`
        UPDATE league_player_weekly_scores AS s
           SET points = r.points,
               "rosterId" = r."rosterId",
               "isStarter" = r."isStarter",
               source = 'sleeper',
               "isFinalized" = false,
               "updatedAt" = (${observedAtIso}::timestamptz AT TIME ZONE 'UTC')
          FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb)
            AS r("playerId" text, "rosterId" integer, points double precision, "isStarter" boolean)
         WHERE s."leagueId" = ${platformLeagueId}
           AND s."seasonYear" = ${season}
           AND s.week = ${week}
           AND s."playerId" = r."playerId"
           AND s."updatedAt" <= (${observedAtIso}::timestamptz AT TIME ZONE 'UTC')
           AND (s.points, s."rosterId", s."isStarter", s.source)
               IS DISTINCT FROM
               (r.points, r."rosterId", r."isStarter", 'sleeper'::varchar)`
    }
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e)
  }

  rememberAppliedPayload(payloadKey, hash, observedAt.getTime(), result, incoming.size)
  return result
}

/*
 * ── LEGACY WRITER — kill-switch fallback only ──────────────────────────────────────────────────
 *
 * The writer as it was before change-aware writes (commit 82fc5b2b), kept byte-for-byte apart from
 * its name and the new `scoresUnchanged: 0` field, so `AF_CHANGE_AWARE_WRITES_OFF=weekly-scores`
 * restores exactly the old behaviour: one upsert per player per call, every row written, and
 * `scoresUpserted` counting every row sent. Delete once the change-aware path has run cleanly
 * through a full NFL week.
 */
async function ingestSleeperPlayerScoresForWeekLegacy(
  platformLeagueId: string,
  season: number,
  week: number,
): Promise<IngestSleeperPlayerScoresResult> {
  const result: IngestSleeperPlayerScoresResult = {
    leagueId: platformLeagueId,
    season,
    week,
    scoresUpserted: 0,
    scoresUnchanged: 0,
    rostersSkippedUnscored: 0,
    rostersMalformed: 0,
    error: null,
  }

  let matchups
  try {
    matchups = await getLeagueMatchups(platformLeagueId, week)
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e)
    return result
  }

  if (!Array.isArray(matchups) || matchups.length === 0) {
    return result
  }

  for (const m of matchups) {
    const startersPoints = Array.isArray(m.starters_points) ? m.starters_points : []
    const pointsByPlayer = m.players_points
    if (!pointsByPlayer || typeof pointsByPlayer !== 'object' || Array.isArray(pointsByPlayer)) {
      result.rostersMalformed += 1
      continue
    }

    if (!hasRealScoring(m.points, startersPoints, pointsByPlayer)) {
      // A previously scored roster can legitimately be corrected back to zero.
      // Unknown/future roster-weeks still have no evidence of actual scoring.
      const rosterId = scoreNumber(m.roster_id)
      const recorded = rosterId !== null && Number.isSafeInteger(rosterId) && rosterId > 0
        ? await prisma.leaguePlayerWeeklyScore.findFirst({
            where: { leagueId: platformLeagueId, seasonYear: season, week, rosterId, source: 'sleeper' },
            select: { playerId: true },
          })
        : null
      if (!recorded) {
        result.rostersSkippedUnscored += 1
        continue
      }
    }

    // Starters are identified by position in `starters`, which is how Sleeper
    // pairs them with `starters_points`. Membership is all we need here.
    const starterIds = new Set(Array.isArray(m.starters) ? m.starters : [])

    /*
     * ⚠ READ AS `unknown`, NOT AS THE DECLARED `number`. `SleeperMatchup` types
     * `players_points` as Record<string, number>, but that is a claim about the
     * provider rather than a guarantee about the bytes on the wire — nothing
     * validates the payload at the boundary. Trusting the declared type made
     * `raw === ''` unreachable-by-type and tsc rejected it, which is the compiler
     * correctly pointing out that the guard and the type disagree. The runtime is
     * the one that decides, so the value is widened here and narrowed below.
     */
    const rawEntries = Object.entries(pointsByPlayer) as Array<[string, unknown]>

    for (const [playerId, raw] of rawEntries) {
      /*
       * ⚠ THE ABSENCE CHECK HAS TO COME BEFORE THE COERCION, AND MY FIRST VERSION
       * DID NOT. `Number(null)` is 0 and `Number.isFinite(0)` is true, so guarding
       * only on the coerced value lets a missing score through as a real zero —
       * writing a row that asserts "he scored nothing" from a value that said
       * nothing at all. Caught by the test below, not by review.
       *
       * Null is not zero: the same rule `LineupPlayer.projectedPoints` states, and
       * the same direction of harm — a fabricated zero drags a lineup total down
       * and makes someone bench a player they should start.
       */
      const points = scoreNumber(raw)
      if (points === null) continue

      /*
       * ⚠ SLEEPER USES "0" AS THE EMPTY-SLOT MARKER in `starters`. It is not a
       * player id and must never become a row, or every league with an unfilled
       * starter slot grows a phantom player who scores.
       */
      if (!playerId || playerId === '0') continue

      await prisma.leaguePlayerWeeklyScore.upsert({
        where: {
          leagueId_seasonYear_week_playerId: {
            leagueId: platformLeagueId,
            seasonYear: season,
            week,
            playerId,
          },
        },
        update: {
          // A fresh provider ingest is provisional until a reconciliation pass seals it again.
          isFinalized: false,
          points,
          isStarter: starterIds.has(playerId),
          rosterId: Number.isFinite(Number(m.roster_id)) ? Number(m.roster_id) : null,
          source: 'sleeper',
        },
        create: {
          leagueId: platformLeagueId,
          seasonYear: season,
          week,
          playerId,
          points,
          isStarter: starterIds.has(playerId),
          rosterId: Number.isFinite(Number(m.roster_id)) ? Number(m.roster_id) : null,
          isFinalized: false,
          source: 'sleeper',
        },
      })
      result.scoresUpserted += 1
    }
  }

  return result
}
