import { managedRosterWhere } from '@/lib/league/rosterManager'
import 'server-only'

import { prisma } from '@/lib/prisma'
import { isImportedPlatform } from '@/lib/league/isNativeLeague'
import { resolveProvider } from '@/lib/league-import/ImportProviderResolver'
import { isImportProviderAvailable } from '@/lib/league-import/provider-ui-config'
import { leagueDisplayName, type SectionState } from './leagueHome'
import { leagueContextFor, type LeagueContext } from './leagueContext'
import { getPausedSyncKeys } from './syncPreferences'
import { isLeagueGoneState, LEAGUE_GONE_ERROR_PREFIX } from '@/lib/import-os/collector/leagueGone'
import { loadImportedGuillyHealth, type ImportedGuillyHealthView } from '@/lib/guillotine/importedGuillyHealthLoad'
import { isCommissioner } from '@/lib/commissioner/permissions'
import { ANOTHER_YAHOO_LEAGUE, pastedYahooLeague, type PastedYahooLeague } from '@/lib/league-import/yahoo/pastedYahooLeague'
import { yahooReadersOf } from './pastedYahooReaders'

/**
 * League Sync — is THIS league fresh, and what exactly did we read (38a·10).
 *
 * ⚠ THE ACCOUNT-WIDE `/leagues/sync` PAGE IS RETIRED. It was a second import
 * pipeline on the older `/api/league/*` endpoints, skipping the commissioner
 * gate, the attestation step and the team claim; adding a league is /import's
 * job and Yahoo OAuth starts there.
 *
 * This screen is what remains of sync, and it answers a narrower question than
 * that page did: "is THIS league current", which is what you want to know when
 * you are standing inside one. It does not re-sync — `/api/league/sync` still
 * exists and no UI calls it.
 *
 * ── Two honesty rules the schema itself states ───────────────────────────
 *
 * 1. `lastSuccessfulSyncAt` is described in the schema as "AllFantasy's
 *    successful-collection time … AF execution time, NOT a provider-reported
 *    timestamp". So this screen says "we last read this league N ago" and never
 *    "this data is N old" — those are different claims and only the first one
 *    is supported.
 * 2. `sourceDataTimestamp` is RESERVED and deliberately null: Sleeper exposes no
 *    dependable per-league data mtime. Nothing here may populate or infer it.
 *
 * ── The green-when-dead trap ─────────────────────────────────────────────
 *
 * A `SyncJobRun` row stuck in `running` used to make a dead job report amber
 * forever, and healthy for the first two hours after each fire regardless of how
 * old the last success was. `reapAbandonedRuns` now closes rows older than 30
 * minutes — but it only fires when that same job runs AGAIN, so a job that has
 * stopped firing entirely keeps its orphan. The diagnostic tell is checked here
 * directly: `rowsRead === 0 && rowsWritten === 0 && completedAt == null` are the
 * `startRun` defaults, never a measurement, and they prove the row was never
 * updated — which is "killed mid-body", not "ran and found nothing".
 */

export type SyncDataRow = {
  key: 'rosters' | 'transactions' | 'scores' | 'standings' | 'chat'
  label: string
  /** What this row covers, in the user's terms. */
  note: string
  state:
    | { kind: 'fresh'; detail: string }
    | { kind: 'live'; detail: string }
    | { kind: 'stale'; detail: string }
    | { kind: 'never'; detail: string }
    /** Not a failure — a deliberate product decision, and it says so. */
    | { kind: 'by-design'; detail: string }
}

/**
 * A league that is still only what somebody pasted from Yahoo.
 *
 * ⚠ IT GETS ITS OWN STATE BECAUSE EVERY OTHER ONE MISLEADS HERE. It is not failing, stale or gone from Yahoo: it
 * shows the day its pages were read and nothing is reading it since. The one thing that changes that is
 * somebody in the league connecting Yahoo, which no other state on this screen would tell them.
 */
export type PastedSyncState = PastedYahooLeague & {
  /** Somebody in the league has connected Yahoo, so a sync has an account to read it with. */
  canSync: boolean
  /**
   * What Yahoo said the last time a sync asked: `other-league` when the number belongs to a league with different
   * teams, `not-found` when that account sees no such league, `refused` for any other failure (`lastError`).
   */
  problem: 'other-league' | 'not-found' | 'refused' | null
}

export type LeagueSyncData = {
  syncKey?: string | null
  syncPaused?: boolean
  league: { id: string; name: string; platform: string }
  /** When this league was first connected to AllFantasy. */
  connectedSince: Date | null
  /** Distinct seasons of history on file. Withheld rather than guessed at 1. */
  seasonsOnFile: SectionState<number>
  /**
   * Overall state. `attention` covers stale auth and repeated failures — the
   * two cases where the user can actually do something.
   */
  status: 'ok' | 'attention' | 'never' | 'paused' | 'gone' | 'pasted'
  pasted: PastedSyncState | null
  /**
   * Set when the provider answered that this league no longer exists (deleted, or the season was
   * reset under a new id). Not a failure we can retry our way out of: the collector re-asks once
   * a day, and a manual sync re-asks now. Null for every other state.
   */
  providerGone: { checkedAt: Date; detail: string | null } | null
  /**
   * `DELETE /api/league/[id]` can take it off the viewer's list: their own copy is deleted, and
   * an imported league someone else imported is tombstoned for them alone.
   */
  canRemove: boolean
  /** AF's own last successful collection. Never presented as data freshness. */
  lastReadAt: Date | null
  /**
   * When the five-minute lane last read this league's rosters and transactions — a separate,
   * narrower collection with its own state row (`<runKey>:active`). Null when it has never
   * completed here, which is the honest answer for a league outside the lane (offseason,
   * an older season).
   */
  rostersReadAt: Date | null
  lastAttemptedAt: Date | null
  consecutiveFailures: number
  lastError: string | null
  rows: SyncDataRow[]
  /**
   * True when the freshness above comes from `League.lastSyncedAt` because no
   * `LeagueSyncState` row exists — a coarser signal, and the screen says so
   * rather than presenting it as the same thing.
   */
  coarse: boolean
  /**
   * Set when the most recent telemetry row shows the killed-mid-body signature.
   * Rendered as a warning even if everything else looks fine, because
   * everything else looking fine is exactly the failure mode.
   */
  orphanedRun: { startedAt: Date; jobName: string } | null
  /**
   * An imported Guilly league: what we infer about its chops, and where that inference is in doubt
   * (lib/guillotine/importedGuillyHealth.ts). Null for every other league.
   */
  guilly?: ImportedGuillyHealthView | null
  /**
   * The viewer may confirm the league is Guilly from the card — the commissioner, and only while that is
   * still a guess (`guilly.format === 'detected'`). The confirm itself is the commissioner-only
   * `PATCH /api/leagues/[leagueId]/league-type`; this only decides whether the card offers it.
   */
  guillyCanConfirm?: boolean
}

export type LeagueSyncResult =
  | ({ available: true } & LeagueSyncData)
  | { available: false; leagueName: string; reason: string }

/** Older than this and a league is stale enough to say so. */
const STALE_AFTER_MS = 60 * 60 * 1000

function describeAge(from: Date | null, now: Date): string {
  if (!from) return 'never'
  const mins = Math.floor((now.getTime() - from.getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

export async function getLeagueSync(
  leagueId: string,
  userId: string,
  now: Date = new Date(),
  /** The render's shared league context — see `leagueContext.ts`. */
  ctx?: LeagueContext | null,
): Promise<LeagueSyncResult> {
  const lc = leagueContextFor(leagueId, userId, ctx)
  const league = await lc.league()

  const leagueName = leagueDisplayName(league?.name)
  if (!league) {
    return { available: false, leagueName, reason: 'this league could not be read' }
  }

  /*
   * ⚠ MEMBERSHIP GATE. Sync exposes a league's collection history and error
   * text; it is not sensitive in the way the commissioner surface is, but it is
   * still a league's internals and there is no reason a non-member sees it.
   */
  const member = await lc.claimedTeam().catch(() => null)
  const roster = member
    ? null
    : await prisma.roster
        .findFirst({ where: managedRosterWhere(leagueId, userId), select: { id: true } })
        .catch(() => null)

  if (!member && !roster) {
    return {
      available: false,
      leagueName,
      reason: 'you are not a member of this league, so its sync history is not shown',
    }
  }

  const runKey =
    league.platformLeagueId && league.season != null
      ? `${String(league.platform ?? '').toLowerCase()}:${league.platformLeagueId}:${league.season}`
      : null

  const [syncState, activeState, rosterLatest, matchupLatest, seasonCount, lastRun, pausedKeys] = await Promise.all([
    runKey
      ? prisma.leagueSyncState.findUnique({ where: { runKey } }).catch(() => null)
      : Promise.resolve(null),
    /*
     * ⚠ THE FIVE-MINUTE LANE KEEPS ITS OWN ROW, AND READING ONLY THE FULL ONE HID IT. Rosters and
     * transactions are refreshed far more often than the full league-state pass (every league
     * within 20 minutes on a game day), under `<runKey>:active` so the two cadences never postpone
     * each other. This screen read only the full row, so it showed "rosters last changed 7h ago"
     * for a roster we had checked minutes earlier and found unchanged.
     */
    runKey
      ? prisma.leagueSyncState
          .findUnique({
            where: { runKey: `${runKey}:active` },
            select: { lastSuccessfulSyncAt: true, syncStatus: true, lastError: true, lastAttemptedSyncAt: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
    prisma.roster
      .findFirst({ where: { leagueId }, orderBy: { updatedAt: 'desc' }, select: { updatedAt: true } })
      .catch(() => null),
    league.platformLeagueId
      ? prisma.weeklyMatchup
          .findFirst({
            where: { leagueId: league.platformLeagueId },
            orderBy: { updatedAt: 'desc' },
            select: { updatedAt: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
    prisma.matchupFact
      .findMany({ where: { leagueId }, select: { season: true }, distinct: ['season'] })
      .catch(() => []),
    /*
     * The newest telemetry row for this league's collector. Read purely to
     * detect the orphan signature — the run's own status is not trusted for
     * freshness, because that is the number the stuck row lies about.
     */
    prisma.syncJobRun
      .findFirst({
        where: { jobScope: leagueId },
        orderBy: { startedAt: 'desc' },
        select: {
          jobName: true,
          status: true,
          rowsRead: true,
          rowsWritten: true,
          completedAt: true,
          startedAt: true,
        },
      })
      .catch(() => null),
    getPausedSyncKeys(userId),
  ])

  const provider = resolveProvider(String(league.platform ?? ''))
  const sourceId = league.platformLeagueId?.trim()
  const pasted = pastedYahooLeague(league)
  const canSyncPaste =
    pasted != null &&
    (await yahooReadersOf({ platformLeagueId: league.platformLeagueId!, season: league.season!, sport: String(league.sport) })).length > 0
  const syncKey =
    provider && isImportProviderAvailable(provider) && sourceId && (!pasted || canSyncPaste) ? `${provider}:${sourceId}` : null
  const syncPaused = syncKey != null && pausedKeys.has(syncKey)

  const coarse = syncState == null
  const lastReadAt = syncState?.lastSuccessfulSyncAt ?? league.lastSyncedAt ?? null
  const lastAttemptedAt = syncState?.lastAttemptedSyncAt ?? league.lastSyncedAt ?? null
  const consecutiveFailures = syncState?.consecutiveFailures ?? 0
  /*
   * `lastSuccessfulSyncAt` advances only on a run that completed every scope it was given
   * (runner-enforced), so a value here means rosters AND transactions were both read then.
   */
  const rostersReadAt = activeState?.lastSuccessfulSyncAt ?? null

  const orphanedRun =
    lastRun &&
    lastRun.status === 'running' &&
    lastRun.completedAt == null &&
    lastRun.rowsRead === 0 &&
    lastRun.rowsWritten === 0
      ? { startedAt: lastRun.startedAt, jobName: lastRun.jobName }
      : null

  const ageMs = lastReadAt ? now.getTime() - lastReadAt.getTime() : null
  const isStale = ageMs != null && ageMs > STALE_AFTER_MS

  /*
   * 🛑 A LEAGUE THE PROVIDER DELETED READ AS "Never synced" OR "Needs attention" HERE, WITH NOTHING
   * TO DO ABOUT IT. The gone run leaves `consecutiveFailures` alone (on purpose — see leagueGone.ts),
   * so the failure alert below never fired, and the only trace was a generic "Sync failed" on the
   * hubs. Either lane can be the one that learned it; only the NEWEST attempt across both lanes is
   * the current answer, so a later successful read on either one clears it.
   */
  const newestAttempt = Math.max(
    syncState?.lastAttemptedSyncAt?.getTime() ?? 0,
    activeState?.lastAttemptedSyncAt?.getTime() ?? 0,
  )
  const goneRow = [syncState, activeState].find(
    (r) => isLeagueGoneState(r) && (r!.lastAttemptedSyncAt as Date).getTime() === newestAttempt,
  )
  const providerGone = goneRow
    ? {
        checkedAt: goneRow.lastAttemptedSyncAt as Date,
        detail: (goneRow.lastError ?? '').slice(LEAGUE_GONE_ERROR_PREFIX.length).trim() || null,
      }
    : null

  const status: LeagueSyncData['status'] =
    syncPaused ? 'paused' : pasted
      ? 'pasted'
      : providerGone
      ? 'gone'
      : lastReadAt == null
      ? 'never'
      : consecutiveFailures > 0 || isStale || orphanedRun != null
        ? 'attention'
        : 'ok'

  const completedScopes = new Set(
    Array.isArray(syncState?.completedScopes) ? (syncState.completedScopes as string[]) : [],
  )
  const incompleteScopes = new Set(
    Array.isArray(syncState?.incompleteScopes) ? (syncState.incompleteScopes as string[]) : [],
  )

  /*
   * Per-row state. Each one prefers its OWN table's timestamp over the league's
   * overall sync time — "rosters last changed 2m ago" is a fact about rosters,
   * where the league-level figure is a fact about the collector.
   */
  const rowState = (
    scope: string | null,
    ownTimestamp: Date | null,
    /**
     * A later, successful read of this scope by the five-minute lane. It wins over the table's
     * own timestamp when newer: `Roster.updatedAt` says when a roster last CHANGED, and a roster
     * that has not changed since Tuesday is not stale if we looked at it a minute ago.
     */
    laneReadAt: Date | null = null,
  ): SyncDataRow['state'] => {
    /*
     * The full pass's "did not complete" is about ITS run. A lane read that finished after that
     * run started has since collected this scope, so the incomplete marker no longer describes it.
     */
    const laneSupersedesFull =
      laneReadAt != null && (lastAttemptedAt == null || laneReadAt.getTime() > lastAttemptedAt.getTime())
    if (scope && incompleteScopes.has(scope) && !laneSupersedesFull) {
      return { kind: 'stale', detail: 'did not complete on the last run' }
    }
    if (laneReadAt && (ownTimestamp == null || laneReadAt.getTime() > ownTimestamp.getTime())) {
      const age = now.getTime() - laneReadAt.getTime()
      return age > STALE_AFTER_MS
        ? { kind: 'stale', detail: `last checked ${describeAge(laneReadAt, now)}` }
        : { kind: 'fresh', detail: `checked ${describeAge(laneReadAt, now)}` }
    }
    if (ownTimestamp) {
      const age = now.getTime() - ownTimestamp.getTime()
      return age > STALE_AFTER_MS
        ? { kind: 'stale', detail: `last changed ${describeAge(ownTimestamp, now)}` }
        : { kind: 'fresh', detail: `updated ${describeAge(ownTimestamp, now)}` }
    }
    if (scope && completedScopes.has(scope)) {
      return { kind: 'fresh', detail: 'collected on the last run' }
    }
    return { kind: 'never', detail: 'nothing on file' }
  }

  const rows: SyncDataRow[] = [
    {
      key: 'rosters',
      label: 'Rosters',
      note: 'Every roster, bench and IR or taxi slot',
      state: rowState('teams_rosters', rosterLatest?.updatedAt ?? null, rostersReadAt),
    },
    {
      key: 'transactions',
      label: 'Transactions',
      note: 'Trades, waiver claims and free-agent moves',
      state: rowState('transactions', null, rostersReadAt),
    },
    {
      key: 'scores',
      label: 'Scores and matchups',
      note: 'Weekly results and the latest scores received from your platform',
      state: rowState('league_state', matchupLatest?.updatedAt ?? null),
    },
    {
      key: 'standings',
      label: 'Standings',
      note: 'Recalculated from results after each week finalises',
      state: rowState('league_state', matchupLatest?.updatedAt ?? null),
    },
    {
      /*
       * ⚠ NOT A GAP AND NOT A FAILURE. League chat is never read, synced or
       * stored, and saying so on the screen that inventories what we DO collect
       * is the strongest place to say it. The Notifications tab depends on this
       * being true — its Mentions filter is hidden for exactly this reason.
       */
      key: 'chat',
      label: 'League chat',
      note: 'Never read, synced or stored',
      state: { kind: 'by-design', detail: 'not synced, by design' },
    },
  ]

  // Best-effort: a failure here must not take the rest of the Sync screen down with it.
  const guilly = await loadImportedGuillyHealth(league, lastReadAt, now).catch(() => null)
  const guillyCanConfirm = guilly?.format === 'detected' ? await isCommissioner(leagueId, userId).catch(() => false) : false

  return {
    available: true,
    syncKey,
    syncPaused,
    league: {
      id: league.id,
      name: leagueName,
      platform: String(league.platform ?? 'manual').toLowerCase(),
    },
    connectedSince: league.createdAt ?? null,
    seasonsOnFile:
      seasonCount.length > 0
        ? { available: true, data: seasonCount.filter((s) => s.season != null).length }
        : {
            available: false,
            reason: 'no multi-season history has been backfilled for this league',
          },
    status,
    pasted: pasted && {
      ...pasted,
      canSync: canSyncPaste,
      problem: providerGone
        ? providerGone.detail?.includes(ANOTHER_YAHOO_LEAGUE)
          ? 'other-league'
          : 'not-found'
        : consecutiveFailures > 0
          ? 'refused'
          : null,
    },
    lastReadAt,
    rostersReadAt,
    lastAttemptedAt,
    consecutiveFailures,
    lastError: syncState?.lastError ?? null,
    providerGone,
    canRemove: league.userId === userId || isImportedPlatform(league.platform),
    rows,
    coarse,
    orphanedRun,
    guilly,
    guillyCanConfirm,
  }
}
