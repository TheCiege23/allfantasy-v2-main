/**
 * Fantasy OS — resolve a fresh normalized payload for ONE connected league, whatever its provider.
 *
 * ── THE ONE PROBLEM GENERALISING THE COLLECTOR ACTUALLY CREATED ──────────────────────
 *
 * Everything else in the collector was already provider-neutral. This is not, and cannot be:
 *
 *   sleeper, fleaflicker   keyless public reads, and UNOWNED. Anyone can refresh any league.
 *   fantrax                unauthenticated `fxea` reads — no credential — but the refresh reads a
 *                          STORED SNAPSHOT whose `appUserId` is checked by a fail-closed ownership
 *                          gate, so it still needs an importing USER.
 *   espn, yahoo, mfl       need a credential stored against a specific AllFantasy user.
 *
 * 🛑 SO THE BRANCH BELOW ASKS `providerNeedsUser`, NOT `providerNeedsCredential`. It used to ask
 * the credential question, which put Fantrax on the no-user path and made the pipeline refuse it
 * with "Sign in before importing from Fantrax." forever — see USER_SCOPED_PROVIDERS in ./types
 * for the production measurement. "Needs a key" and "needs an owner" are different questions and
 * Fantrax is the provider where they diverge.
 *
 * And a connection is not one user. `League` is keyed `(userId, platform, platformLeagueId,
 * season)`, so the same external league is mirrored by a row per importing manager — the
 * collector deliberately collapses those to ONE run key so a refresh costs one provider read.
 * Which means the question "whose credentials do we use?" has no single answer, and some of the
 * candidates will have revoked, expired or never-working ones.
 *
 * So: try the mirrors in turn, bounded, and treat a credential failure as "ask the next one"
 * rather than as a failed run. A league where nobody has working credentials is SKIPPED with an
 * honest note — never guessed at, and never reported as a provider outage.
 *
 * ⚠ THIS IS THE SAME SHAPE `externalMatchupParity` ALREADY USES, AND THAT IS DELIBERATE. That
 * collector solved this for its own narrow schedule fetch; this generalises the idea to the full
 * normalized refresh rather than inventing a second convention beside it.
 *
 * ⚠ CLASSIFY BY CODE, NEVER BY MESSAGE. `runImportedLeagueNormalizationPipeline` returns a
 * typed code, and the distinctions matter enormously here:
 *
 *   CONNECTION_REQUIRED / UNAUTHORIZED   this user's credential is no good  → try the next
 *   LEAGUE_NOT_FOUND                     the league is gone                 → stop, skip, note it
 *   PROVIDER_UNAVAILABLE                 throttled / 5xx / timeout          → THROW, so the
 *                                        runner records the scope incomplete, does not advance
 *                                        freshness, and retries later
 *
 * That third one is why the import path's typed-error work had to land first. Without it a
 * throttle arrived as "League not found", and the collector would have quietly skipped a live
 * league on a transient failure — the same wrong diagnosis, now on a schedule.
 */

import { SyncAccessDeniedError } from '@/lib/import-os/runner'
import { FANTRAX_ACCESS_REQUIRED } from '@/lib/league-import/fantrax/accessMessage'
import { runImportedLeagueNormalizationPipeline } from '@/lib/league-import/ImportedLeagueNormalizationPipeline'
import type { NormalizedImportResult } from '@/lib/league-import/types'
import {
  buildProviderSourceRef,
  findScopeMismatches,
  SyncScopeMismatchError,
} from '@/lib/league-import/sourceRef'
import { prisma } from '@/lib/prisma'
import { isSystemLeagueOwner } from '@/lib/league-import/systemLeagueOwner'
import { resolveTransactionWeekWindow, resolveMatchupWeekCap } from '@/lib/import-os/season'
/*
 * BOTH questions are asked in this file, deliberately: `providerNeedsUser` decides whether to
 * attribute the read to an importing user at all, `providerNeedsCredential` decides whether a
 * stored `leagueAuth` row is a precondition. Fantrax answers yes to the first and no to the second.
 */
import { providerNeedsCredential, providerNeedsUser, type LeagueSyncConnection } from './types'

/**
 * Bound on credential probes per league.
 *
 * A popular league can have a dozen importing users, and probing every one on every heartbeat
 * turns one league's refresh into a dozen provider round trips — most of them failing. Three is
 * the same bound `externalMatchupParity` settled on.
 */
export const MAX_USER_CANDIDATES = 3

/**
 * No mirror of this league has credentials that work.
 *
 * ⚠ DISTINCT FROM A PROVIDER FAILURE ON PURPOSE. This is a durable, structural condition — it
 * will be just as true on the next heartbeat — so the caller records it as a skip with a reason
 * rather than a failure that inflates `consecutiveFailures` and triggers retry backoff against
 * a provider that is behaving perfectly well.
 */
export class SyncCredentialsUnavailableError extends Error {
  readonly provider: string
  readonly candidatesTried: number

  constructor(message: string, options: { provider: string; candidatesTried: number }) {
    super(message)
    this.name = 'SyncCredentialsUnavailableError'
    this.provider = options.provider
    this.candidatesTried = options.candidatesTried
  }
}

/**
 * Reject a payload whose scope is not the scope that was requested — IMP-01.
 *
 * ⚠ THROWS RATHER THAN RETURNING A FLAG ON PURPOSE. Every caller of
 * `fetchNormalizedForConnection` treats a throw as "do not advance freshness, do not
 * write", which is exactly the handling a scope mismatch needs. Returning a payload with
 * a warning attached would leave the writer free to apply it, and the whole point is that
 * last-good data must survive a provider answering about a different league.
 */
function assertScopeOrThrow(
  connection: LeagueSyncConnection,
  normalized: NormalizedImportResult,
): NormalizedImportResult {
  const mismatches = findScopeMismatches({
    provider: connection.provider,
    requested: { sport: connection.sport, season: connection.season },
    returned: {
      sport: normalized.league?.sport,
      season: normalized.league?.season,
    },
  })
  if (mismatches.length > 0) {
    throw new SyncScopeMismatchError(connection.provider, mismatches)
  }
  return normalized
}

/** The league is no longer readable at the provider — not a credential problem, not transient. */
export class SyncLeagueGoneError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SyncLeagueGoneError'
  }
}

/**
 * Importing users who might hold a working credential for this connection, in import order.
 *
 * Oldest first: the original importer is the likeliest to still be a member, and for ESPN the
 * likeliest to hold the cookies that were captured at import time.
 */
export async function resolveCredentialCandidates(
  connection: LeagueSyncConnection,
): Promise<string[]> {
  const rows = await prisma.league
    .findMany({
      where: {
        platform: connection.provider,
        platformLeagueId: connection.externalLeagueId,
        season: connection.season,
      },
      select: { id: true, userId: true },
      orderBy: { createdAt: 'asc' },
    })
    .catch(() => [] as { id: string; userId: string }[])

  const seen = new Set<string>()
  const out: string[] = []
  for (const row of rows) {
    const userId = String(row.userId ?? '').trim()
    if (!userId || seen.has(userId)) continue
    seen.add(userId)
    out.push(userId)
  }

  /*
   * MEMBERS AFTER OWNERS. A league owned by the AllFantasy system account (a public ESPN league
   * joined by picking a team — `espnPublicMemberImport.ts`) has no owner credential at all, and a
   * member who later connects ESPN, or a proven commissioner who joined it, holds the only cookies
   * there are. Reading with a member's cookies only READS; ownership is decided elsewhere.
   */
  if (rows.length > 0) {
    // Through `.then` so a missing delegate (a narrow test double) degrades to "no members" too.
    const claimed = await Promise.resolve()
      .then(() =>
        prisma.leagueTeam.findMany({
          where: { leagueId: { in: rows.map((r) => r.id) }, claimedByUserId: { not: null } },
          select: { claimedByUserId: true },
        }),
      )
      .catch(() => [] as Array<{ claimedByUserId: string | null }>)
    for (const team of claimed) {
      const userId = String(team.claimedByUserId ?? '').trim()
      if (!userId || seen.has(userId)) continue
      seen.add(userId)
      out.push(userId)
    }
  }
  return out
}

/**
 * True when this connection can be read with NO stored credential. Two cases, both ESPN:
 *
 *   - a league owned by the AllFantasy system account, which only ever owns PUBLIC leagues (it is
 *     created by the no-cookie member import, after the gate read the league without cookies);
 *   - a league ESPN itself marked public when we imported it. Its owner never needed to save a login,
 *     so asking for one left the league frozen at its import: "League of Buds 2026" was imported
 *     2026-12-10 and had not synced once by 2026-12-27.
 *
 * The ESPN reader falls back to an uncredentialed read, so the preflight must not skip either. A league
 * made private later fails the read and is reported as a failure, which is right: someone can fix it.
 */
export async function connectionReadableWithoutCredential(connection: LeagueSyncConnection): Promise<boolean> {
  if (connection.provider !== 'espn') return false
  const candidates = await resolveCredentialCandidates(connection)
  if (candidates.some((userId) => isSystemLeagueOwner(userId))) return true
  const rows = await prisma.league
    .findMany({
      where: { platform: 'espn', platformLeagueId: connection.externalLeagueId, season: connection.season },
      select: { settings: true },
    })
    .catch(() => [] as { settings: unknown }[])
  return rows.some((row) => {
    const espn = (row.settings as { espn_settings?: { isPublic?: unknown } } | null)?.espn_settings
    return espn?.isPublic === true
  })
}

/**
 * Which of this connection's importing users have a STORED credential of the right shape.
 *
 * ⚠ THIS IS A PRE-FLIGHT, NOT A VALIDATION, AND THE DIFFERENCE IS THE POINT. It asks a
 * database, never the provider. A league where nobody ever connected ESPN is a durable,
 * structural fact — it will be equally true next heartbeat — so the collector should skip it
 * with a reason and spend nothing. Discovering that by attempting a provider read would cost a
 * request per candidate per heartbeat, forever, to learn something a `SELECT` already knows.
 *
 * ⚠ A STORED CREDENTIAL THAT NO LONGER WORKS IS DELIBERATELY NOT FILTERED HERE. Only the
 * provider can say that, and when it happens the run SHOULD surface as a failure — someone's
 * ESPN cookies expiring is a real problem a manager can fix, and silently skipping it forever
 * would hide a league going stale behind a reassuring "not due".
 *
 * The per-provider shape check matters: a `leagueAuth` row can exist with the wrong column
 * populated (an ESPN row carrying only an `apiKey`, say), and counting that as a credential
 * would send us to the provider to be refused.
 */
export async function resolveStoredCredentialUserIds(
  connection: LeagueSyncConnection,
): Promise<string[]> {
  if (!providerNeedsCredential(connection.provider)) return []
  const candidates = await resolveCredentialCandidates(connection)
  if (candidates.length === 0) return []

  const rows = await prisma.leagueAuth
    .findMany({
      where: { platform: connection.provider, userId: { in: candidates } },
      select: { userId: true, apiKey: true, oauthToken: true, espnSwid: true, espnS2: true },
    })
    .catch(() => [] as Array<{
      userId: string
      apiKey: string | null
      oauthToken: string | null
      espnSwid: string | null
      espnS2: string | null
    }>)

  const usable = new Set<string>()
  for (const row of rows) {
    const ok =
      connection.provider === 'espn'
        ? Boolean(row.espnSwid && row.espnS2)
        : connection.provider === 'yahoo'
          ? Boolean(row.oauthToken)
          : Boolean(row.apiKey) // mfl
    if (ok) usable.add(row.userId)
  }

  /* Preserve import order — `resolveCredentialCandidates` returns oldest first, and that is the
     order the loader probes in. */
  return candidates.filter((userId) => usable.has(userId))
}

/**
 * Yahoo answers nobody who has not connected it, so a person who never did is not a candidate: all they can do is
 * use up one of the few tries. A pasted league is mostly such people, and the one who connects is as likely to be
 * the tenth to join as the first. With nobody connected, the full list is kept for the message it ends in.
 */
async function yahooCandidates(connection: LeagueSyncConnection): Promise<string[]> {
  const connected = await resolveStoredCredentialUserIds(connection)
  return connected.length > 0 ? connected : resolveCredentialCandidates(connection)
}

/**
 * Fetch + normalize the CURRENT state of one connected league.
 *
 * Throws on every path the runner should treat as "do not advance freshness":
 *   - `SyncCredentialsUnavailableError` when no mirror's credential works,
 *   - `SyncLeagueGoneError` when the provider says the league is not there,
 *   - a plain Error for a provider outage, which the runner retries.
 */
export async function fetchNormalizedForConnection(
  connection: LeagueSyncConnection,
  deps: {
    /** Injectable for tests; production uses the canonical pipeline. */
    runPipeline?: typeof runImportedLeagueNormalizationPipeline
    resolveCandidates?: (c: LeagueSyncConnection) => Promise<string[]>
    maxCandidates?: number
    /** Injectable clock; the window below is calendar-derived, so tests must be able to pin it. */
    now?: Date
  } = {},
): Promise<NormalizedImportResult> {
  const runPipeline = deps.runPipeline ?? runImportedLeagueNormalizationPipeline
  const maxCandidates = deps.maxCandidates ?? MAX_USER_CANDIDATES

  /*
   * ⚠ NARROW THE TRANSACTION FETCH TO THE WEEKS A LIVE REFRESH CAN LEARN ANYTHING FROM.
   *
   * `currentStateOnly` above already stops this path chasing prior SEASONS. It does not stop it
   * re-reading the whole current season's transaction log: Sleeper's endpoint is per-week, so the
   * default is 18 requests per league per sync, and at a 10-minute cadence across the rotation
   * that is the single largest provider cost the collector carries.
   *
   * ⚠ `null` MEANS "FETCH THEM ALL", AND PASSING IT ON UNCHANGED IS THE POINT. Offseason and
   * unknown-sport both answer null, because the calendar cannot name a week it is confident about
   * and a dynasty offseason is when trading is heaviest. `undefined` reaches the pipeline as "no
   * window", which restores the full sweep — the safe direction. Cutting cost is worth doing only
   * where it cannot cost a trade.
   */
  const seasonInput = {
    sport: connection.sport,
    provider: connection.provider,
    now: deps.now ?? new Date(),
    season: connection.season,
  }
  const weekWindow = resolveTransactionWeekWindow(seasonInput) ?? undefined

  /*
   * ⚠ AND THE SAME ARGUMENT FOR MATCHUPS, EXCEPT IT IS A CAP RATHER THAN A WINDOW.
   *
   * Sleeper answers `points: 0` for a week that has not been played, and
   * `bootstrapLeagueFromNormalizedImport` upserts a `TeamPerformance` row from every week the
   * payload carries — so the 18-week sweep was re-writing a placeholder for every future week on
   * every run. Measured on production 2026-09-05: all 18 weeks of 2026 `team_performances` are
   * zero-point, ~2,974 rows each. In week 1 that is 16 of 18 requests spent on weeks that cannot
   * contain a score yet.
   *
   * 🛑 PAST WEEKS ARE NEVER DROPPED, WHICH IS WHY THIS IS A CAP. A past week holds a real score,
   * and this path is what keeps it current in both `TeamPerformance` and `dw_matchup_facts`
   * (`currentSeasonMatchupFacts.ts`). The scheduled history refresh
   * (`/api/cron/sleeper-historical-refresh`) takes days to lap every league, so a week omitted
   * here would go stale for that long. `1..current+1` keeps every played week and drops only the
   * unplayed tail.
   */
  const matchupCap = resolveMatchupWeekCap(seasonInput) ?? undefined

  /*
   * 🛑 IMP-01 — RESTORE THE SCOPE THIS CONNECTION ALREADY KNOWS BEFORE ASKING THE PROVIDER.
   *
   * `connection.sport` and `connection.season` are both in hand here, but only the bare
   * `externalLeagueId` used to be passed on — and three providers' parsers fill a missing
   * season with `new Date().getFullYear()`, with Fleaflicker additionally defaulting the
   * sport to NFL. An imported Fleaflicker NBA/2024 league was therefore refreshed as an
   * NFL/current-year request, and ESPN/MFL historical connections asked for the wrong
   * season. The writer then applied whatever came back to the existing league.
   *
   * ⚠ THE FAILURE MODE THAT MATTERS IS THE ONE THAT SUCCEEDS. A wrong scope that is
   * unavailable merely errors; a wrong scope that EXISTS overwrites a good league record
   * with another league's data, and reports itself as a successful refresh.
   */
  const scopedSourceId = buildProviderSourceRef({
    provider: connection.provider,
    externalLeagueId: connection.externalLeagueId,
    sport: connection.sport,
    season: connection.season,
  })

  /*
   * 🛑 EVERY READ HERE REFRESHES A LEAGUE WE ALREADY HOLD, SO `refreshOfImportedLeague` IS SET ON BOTH PATHS.
   * The sport gate decides what may be IMPORTED. Without the flag it ran on every scheduled sync: on 2026-12-24
   * the first Yahoo basketball league had 43 of its 56 syncs refused ("Yahoo imports support NFL leagues right
   * now") by a worker whose sport list was older than the website's. `assertScopeOrThrow` still refuses a
   * payload whose sport or season is not this league's.
   */

  /*
   * An UNOWNED provider takes the no-user path directly. Resolving candidates for it would be a
   * wasted query, and — worse — such a league whose only importing user was deleted would then
   * skip for want of a credential it never needed.
   */
  if (!providerNeedsUser(connection.provider)) {
    const result = await runPipeline({
      provider: connection.provider,
      sourceId: scopedSourceId,
      currentStateOnly: true,
      refreshOfImportedLeague: true,
      transactionWeeks: weekWindow,
      maxMatchupWeeks: matchupCap,
    })
    if (result.success) return assertScopeOrThrow(connection, result.normalized)
    if (result.code === 'LEAGUE_NOT_FOUND') {
      throw new SyncLeagueGoneError(`${connection.provider}: ${result.error}`)
    }
    /* PROVIDER_UNAVAILABLE and anything else are retryable — the runner decides. */
    throw new Error(`${connection.provider} normalize failed: ${result.error}`)
  }

  const resolveCandidates =
    deps.resolveCandidates ?? (connection.provider === 'yahoo' ? yahooCandidates : resolveCredentialCandidates)
  const candidates = (await resolveCandidates(connection)).slice(0, maxCandidates)

  if (candidates.length === 0) {
    throw new SyncCredentialsUnavailableError(
      `${connection.provider}: no importing user remains for this league, so there is no credential to read it with`,
      { provider: connection.provider, candidatesTried: 0 },
    )
  }

  let lastCredentialNote: string | null = null

  for (const userId of candidates) {
    const result = await runPipeline({
      provider: connection.provider,
      sourceId: scopedSourceId,
      userId,
      currentStateOnly: true,
      refreshOfImportedLeague: true,
      transactionWeeks: weekWindow,
      maxMatchupWeeks: matchupCap,
    })
    if (result.success) return assertScopeOrThrow(connection, result.normalized)

    // This denial applies to the whole integration. Switching owners or retrying
    // every scope will yield the same response. Other outages remain retryable.
    if (connection.provider === 'fantrax' && result.error === FANTRAX_ACCESS_REQUIRED) {
      throw new SyncAccessDeniedError(FANTRAX_ACCESS_REQUIRED)
    }
    if (result.code === 'CONNECTION_REQUIRED' || result.code === 'UNAUTHORIZED') {
      /* This user's stored credential does not unlock the league — ask the next mirror. */
      lastCredentialNote = result.error
      continue
    }
    if (result.code === 'LEAGUE_NOT_FOUND') {
      /*
       * ⚠ NOT WORTH TRYING ANOTHER USER. For a credentialed provider "not found" and "you
       * cannot see it" are frequently the same HTTP answer, but the pipeline has already
       * mapped a 401/403 to CONNECTION_REQUIRED above — so reaching here means the provider
       * distinguished them and said the league is gone. Probing two more users would be two
       * more requests for an answer we have.
       */
      throw new SyncLeagueGoneError(`${connection.provider}: ${result.error}`)
    }
    /*
     * PROVIDER_UNAVAILABLE or an unclassified failure. Throw rather than trying the next
     * candidate: the provider is struggling, and hammering it with two more full league reads
     * is the opposite of what a throttle asks for. The runner retries the whole scope later.
     */
    throw new Error(`${connection.provider} normalize failed: ${result.error}`)
  }

  throw new SyncCredentialsUnavailableError(
    lastCredentialNote ??
      `${connection.provider}: no importing user with working credentials for this league`,
    { provider: connection.provider, candidatesTried: candidates.length },
  )
}
