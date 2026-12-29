import { isDeadlineError, leagueTurn } from "@/lib/cron/leagueTurn"
import { NextResponse } from "next/server"

import { prisma } from "@/lib/prisma"
import { createReactionConsumer } from "@/lib/sports-os/reactionConsumer"
import { ingestSleeperImportedActivity } from "@/lib/decision-os/ingestion/sleeperActivityEmitter"
import { buildPlatformManagerMapping, ingestPlatformImportedActivity } from "@/lib/decision-os/ingestion/platformActivityEmitter"
import { fetchEspnActivityForSync } from "@/lib/league-import/espn/EspnLeagueFetchService"
import { fetchYahooActivityForSync } from "@/lib/league-import/yahoo/YahooLeagueFetchService"
import { fetchMflActivityForSync } from "@/lib/league-import/mfl/MflLeagueFetchService"
import { runImportedLeagueNormalizationPipeline } from "@/lib/league-import/ImportedLeagueNormalizationPipeline"
import { isFantraxAccessRefusal } from "@/lib/league-import/fantrax/accessMessage"
import { buildManagerIdentityIndex } from "@/lib/decision-os/ingestion/importedActivityNormalizer"
import { PrismaImportedActivityStore } from "@/lib/decision-os/ingestion/prismaImportedActivityStore"
import {
  buildWeekRange,
  mapSleeperTransactionToRaw,
  mapSleeperDraftPickResponseItem,
  resolveDraftOccurredAt,
  getDraftId,
  buildSleeperManagerMapping,
  collectRosterOwnerIds,
} from "@/scripts/decision-os-ingest-sleeper-activity-helpers"
import { getLeagueRosters, getLeagueTransactions, getLeagueDrafts, getDraftPicks } from "@/lib/sleeper-client"
import { withSyncJobRun } from "@/lib/production-health/syncJobRunTelemetry"
import { mergeRotation } from "@/lib/league-import/rotationPolicy"
import { getValue as getConfigValue, setValue as setConfigValue } from "@/lib/feature-toggle/FeatureToggleService"
import {
  OutboxRelay,
  PrismaOutboxStore,
  inProcessEventBus,
  createPrismaAuditFeedConsumer,
  type PrismaLike,
  type AuditFeedPrisma,
} from "@/lib/events"
// Import the consumer DIRECTLY rather than through the `lib/intelligence` barrel — that barrel
// re-exports server-only-tainted modules. Same reason `scripts/run-outbox-relay.ts` does this.
import { createIntelligenceSnapshotConsumer } from "@/lib/intelligence/projections/snapshotProjection"
import { importedProjectionWindow } from "@/lib/intelligence/projections/importedProjectionWindow"
import { projectImportedManagerSnapshots } from "@/lib/intelligence/projections/importedManagerProjection"
import { projectImportedLeagueSnapshots } from "@/lib/intelligence/projections/importedLeagueProjection"
import { secretsMatch } from "@/lib/security/secretCompare"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 300

/**
 * GET /api/cron/decision-os-activity-ingest?discover=1
 * Auth: `Authorization: Bearer ${CRON_SECRET}` (same pattern as the snapshot-capture cron).
 *
 * Aug 2026 — the PRODUCTION wiring for the Decision OS imported-activity pipeline. The whole
 * emitter → normalizer → writer → store chain (Phase A) plus the real-Sleeper orchestration
 * (Phase D Inc. 7's nonprod script) existed fully built and tested, but nothing scheduled it —
 * so `DecisionOsImportedActivity` stayed empty in prod and every behavioral surface
 * (dashboard-intelligence, league pulse, snapshots, Manager DNA) read zero imported activity.
 *
 * This cron reuses that exact orchestration, unchanged in shape:
 *   rosters → real identity mapping (UserProfile.sleeperUserId reverse-lookup, honest
 *   external-only fallback) → per-week transactions → draft picks → ingest (idempotent writer,
 *   externalSourceKey dedupe — safe to re-run daily).
 *
 * Bounds: ≤250 Sleeper leagues queued per fire (`LEAGUE_CAP`), split between a starved
 * (longest-since-attempted) bucket and a demand (freshest-updated) bucket — see the 2026-09-07 header
 * note below — 180s ingest budget with honest skippedForTime, per-league failure isolation.
 * Telemetry: SyncJobRun `cron-decision-os-activity-ingest`.
 *
 * Runs every 4 hours (since 2026-11-23; daily at 07:00 before). One daily fire could not lap 811
 * leagues, and the inactive-manager ladder reads this table. The 04:00 fire still lands before the
 * 07:30 snapshot-capture walk, so each day's snapshots see that day's activity.
 *
 * ── Aug 2026, step 1: THE HANG ────────────────────────────────────────────────────────────
 * This job stopped completing after 2026-08-17 and left six `SyncJobRun` rows stuck in `running`
 * with `rows_read: 0` — the giveaway that the row was never UPDATED at all, since `rowsRead` is
 * `discovered`, which is only known once the body returns. Three defects compounded:
 *
 *   1. Every `lib/sleeper-client.ts` call was a bare `fetch()` with no timeout. Node applies no
 *      total-request deadline, so one stalled Sleeper connection hangs forever.
 *   2. The time budget was only ever checked BETWEEN leagues. Nothing bounded the work INSIDE
 *      `ingestOneLeague`, so a single hung league could never be skipped — the budget check it
 *      was supposed to hit was on the far side of the await that never resolved.
 *   3. Once the invocation blew past `maxDuration`, Vercel killed it. A platform kill runs no
 *      user code, so `withSyncJobRun`'s catch never fired and the `running` row was never closed.
 *
 * The likely trigger is Sleeper throttling: one fire issued up to 40 x 21 = 840 requests, with
 * the 18 transaction weeks fired as one concurrent burst per league. That is why the weeks are
 * now walked in bounded chunks rather than all at once.
 *
 * Fixes: `sleeperFetch` gives every provider call a 12s `AbortSignal.timeout`; `strict: true`
 * makes an unreachable Sleeper a counted FAILURE instead of an empty league; each league races a
 * deadline that can never exceed the remaining budget; and the shared stale-run sweep closes rows that a
 * future kill still manages to orphan.
 *
 * ── Aug 2026, step 2: THE OUTBOX RELAY DRAIN ──────────────────────────────────────────────
 * Exactly the same bug class this cron was created to fix, one layer down. `event_outbox` held
 * 7,809 rows in prod and EVERY ONE was still `pending`: the relay that projects them exists, but
 * its only non-doc caller was `app/api/e2e/run-relay/route.ts` — an e2e-only drain route. Nothing
 * scheduled it. So `IntelligenceLeagueSnapshot` stayed empty, and because Decision OS resolves its
 * evidence through that snapshot (`loadLeagueSourceVersion` → `buildLeagueIntelligenceEvidence`),
 * every three-brain request would have returned an honest `evidence_unavailable`.
 *
 * The drain is appended HERE rather than as a new route because this repo does not add API routes
 * (it sits at Vercel's 2048-route ceiling). Running it after the ingest loop also means any events
 * this fire just emitted are projected in the same pass.
 *
 * Safety: the relay claims rows with a worker id + stale-claim timeout, so an overlapping fire
 * cannot double-deliver. Both consumers are idempotent (`intelligence_processed_event` /
 * audit-feed markers with `skipDuplicates`), so a re-drain is a no-op. A relay failure is caught
 * and reported — it never fails the ingest job that ran before it.
 *
 * Why a DAILY drain is enough (measured on prod 2026-08-20): events accrue at ~100–290/day
 * (7,809 total spanning Jun 28 → Aug 20). One 60s fire drains well over a thousand, so steady
 * state has ~4x headroom and the accumulated backlog clears in roughly a week of fires. If the
 * accrual rate climbs materially, give the drain its own more-frequent schedule rather than
 * widening RELAY_BUDGET_MS into the ingest budget.
 *
 * ── 2026-09-07: THE 40-LEAGUE CAP WAS NEVER A ROTATION, AND `updatedAt DESC` STARVES THE TAIL ──
 *
 * Production carries 238 eligible Sleeper leagues, `LEAGUE_CAP` selected 40, and selection was
 * `orderBy: { updatedAt: "desc" }` with no cursor. `leagues.updatedAt` bumps on ANY write to the
 * row, not just activity relevant to this cron, so the "freshest 40" cohort is whichever leagues
 * were touched most recently by anything — and it can rotate among the same leagues indefinitely
 * while leagues ranked beyond ~40 are never attempted at all. Measured live: a league with real,
 * ongoing Sleeper history (7 trades, 31 waivers, its most recent event 18 days old) ranked #115 of
 * 238 by `updatedAt desc` — nowhere near the top 40 — and its last successful ingest write was 2
 * weeks earlier. It read as "the league went quiet"; it was actually "this league has not been
 * attempted since".
 *
 * Fixed the same way `sleeper-historical-refresh` already solved this exact shape of problem: two
 * buckets via the shared, pure `mergeRotation` (`lib/league-import/rotationPolicy.ts`) — a starved
 * bucket (oldest-considered-by-THIS-cron first) reserved a floor of slots so the tail cannot be
 * locked out, and a demand bucket (`updatedAt desc`, same signal as before) filling the rest so
 * actively-touched leagues keep near-daily coverage. Either bucket donates unused slots to the
 * other, so a quiet system still does full rotation work rather than idling.
 *
 * `updatedAt` cannot serve as the STARVED signal — it is the exact field whose noise caused the
 * starvation, so ordering the tail bucket by it would just re-launder the same bug. Instead:
 * `decision_os_activity_ingest_rotation` in `platform_config` (via the existing, already-proven
 * `FeatureToggleService.getValue`/`setValue` — no schema change) holds a JSON map of every
 * eligible league id to the ISO timestamp it was last ATTEMPTED by this cron (success or handled
 * failure both count — an attempt is what re-marks a league as no longer neglected, matching
 * `sleeper-historical-refresh`'s own "refreshing is what makes it least stale" reasoning). A
 * league skipped-for-time this fire keeps its old timestamp, so it stays maximally starved and is
 * first in line next time rather than being pushed to the back for work that never happened.
 *
 * `LEAGUE_CAP` raised 40 -> 90 alongside the rotation, not instead of it: measured throughput is
 * ~1.5s/league (the last good pre-rotation run did 40 in 59s), so 90 leagues costs ~135s against
 * the 180s ingest budget — the existing per-league deadline and between-league budget check are
 * untouched and still fully bound total ingest time regardless of how many candidates are queued,
 * so raising the cap adds no overshoot risk. `STARVED_RESERVE_INGEST = 50` biases the majority of
 * each fire at clearing the backlog (238 leagues / ~90 effective per fire laps in ~3 days, versus
 * never before) while still leaving demand up to 40 slots — close to the entire previous cap — so
 * actively-touched leagues should not read as meaningfully worse off than before this change.
 */
/**
 * Ingest budget. Deliberately 180s rather than the full `maxDuration` — the outbox drain below
 * needs the tail. Both changes that landed in Aug 2026 chose the same name AND value for this, so
 * they never disagree about the budget.
 */
const INGEST_BUDGET_MS = 180_000
/**
 * Hard ceiling on one league. Backstop for pathology only: a healthy league takes ~1.5s (the last
 * good run did 40 leagues in 59s), and the worst honest case is a handful of 12s fetch timeouts.
 *
 * Always clamped to the budget that is actually left (see `leagueDeadline`), so a slow league
 * cannot push the ingest phase past `INGEST_BUDGET_MS` at all. That zero-overshoot property is
 * what leaves the relay drain its full 60s tail inside `maxDuration`.
 *
 * The loop's own budget check is deliberately left in its original
 * `Date.now() - startedAt > INGEST_BUDGET_MS` shape: that makes the line byte-identical to the
 * one the relay-drain branch produces, so it auto-merges instead of conflicting.
 */
const LEAGUE_DEADLINE_MS = 45_000
/**
 * Transaction weeks fetched at once. Was all 18 — a burst that, multiplied across 40 leagues,
 * is the most plausible reason Sleeper began stalling this caller. Sleeper documents no public
 * rate limit; 6 keeps the peak in-flight count per league modest while still costing only three
 * sequential rounds.
 */
const WEEK_FETCH_CONCURRENCY = 6
/**
 * Reserved tail of the fire for the outbox drain.
 *
 * The relay-drain branch originally documented a worst case of "180 + one league + 60 + one
 * batch" here, because the ingest budget was only checked BETWEEN leagues and could overshoot by
 * a whole league. The per-league clamp added by the hang fix (`LEAGUE_DEADLINE_MS`, bounded by
 * the remaining budget) removes that overshoot: the ingest phase cannot exceed 180s, so the relay
 * genuinely gets its full 60s inside `maxDuration` (300s). Keep that clamp if you raise either
 * number — without it this comment reverts to the old, looser guarantee.
 */
const RELAY_BUDGET_MS = 60_000
/** Small batches keep the per-batch overshoot past `relayDeadline` correspondingly small. */
const RELAY_BATCH_SIZE = 100
/**
 * When the snapshot projections stop, measured from the start of the fire. They run after the relay
 * and had no time check of their own, and on 2026-12-22, 12-24, 12-26 and 12-29 the fire passed the
 * 300s edge limit and answered 502. The rest is left for a later fire; every write is an absolute
 * tally, so stopping early leaves nothing half-counted.
 */
const PROJECTION_STOP_MS = 270_000
/** Leagues projected between two looks at the clock. A batch cannot be interrupted, so keep it small. */
const PROJECTION_BATCH = 20

/**
 * Budget for a `?relayOnly=1` fire, which skips discovery and ingest entirely.
 *
 * ⚠ WHY THIS MODE EXISTS. The relay is the LAST phase of a handler that measured 290,461ms
 * against a 300s edge ceiling on 2026-08-23. `OutboxRelay.run()` checks `shouldStop()` BEFORE
 * its first `runOnce()`, so once ingest has spent the budget the relay breaks out having
 * fetched nothing: 0 dispatched, no error, and `attempts` left at 0 on every row. It looked
 * exactly like "there was nothing to do".
 *
 * It was not nothing. Prod held 7,645 pending rows, ALL with attempts=0, none claimed, none
 * backed off, the oldest available since 2026-07-21 -- the relay had never touched one since
 * it landed in #518 on 2026-08-20. A shared budget cannot fix this, because whichever phase
 * runs last is the one starved, so the drain needs its own fire.
 *
 * 240s against the 300s ceiling, matching CRON_RUN_BUDGET_MS in lib/cron/runBudget.ts (#598).
 * The 60s of headroom is not padding: the budget is checked only BETWEEN batches, so a batch
 * started at 239s runs to completion past the check and the response still has to return.
 */
const RELAY_ONLY_BUDGET_MS = 240_000
/**
 * Was 40, then 90 (2026-09-07). 250 since 2026-11-23, when the writer stopped spending ~1,000
 * sequential queries per league re-saving unchanged rows (prismaImportedActivityStore.ts `prefetch`).
 *
 * MEASURED BEFORE: 811 eligible Sleeper leagues (796 in season), ~38 processed per 180s fire and 52
 * of 90 deferred, so one lap took about three weeks — TPG Fantasy League's newest imported move was
 * 14 days old while `dw_transaction_facts` held 52 newer ones. The cap only bounds how many are
 * QUEUED: `INGEST_BUDGET_MS` and the per-league deadline still bound the fire exactly as before, so
 * a cap the budget cannot reach costs nothing. Re-read `sync_job_runs` after the first fires and set
 * it from the measured per-league time rather than this estimate.
 */
const LEAGUE_CAP = 250
/** Slots reserved for the starved (longest-since-attempted) bucket before demand gets any. Same ~55% share as at 90. See `mergeRotation`. */
const STARVED_RESERVE_INGEST = 140
/** `platform_config` key holding the rotation's `{ [leagueId]: isoLastAttemptedAt }` map. Not a feature toggle — reuses the same generic KV store deliberately, no schema change. */
const ROTATION_CONFIG_KEY = "decision_os_activity_ingest_rotation"
/**
 * ESPN and Yahoo leagues per fire (2026-09-06). Their activity is read through the league
 * importers with the IMPORTING user's stored credentials (League.userId → LeagueAuth), one
 * team read plus one transaction read per league; production holds five ESPN leagues and
 * no Yahoo ones today, so this cap is headroom, not a limit anyone has hit.
 */
const PLATFORM_LEAGUE_CAP = 10
/** Reserve half of each external-provider pass for leagues least recently attempted by this job. */
const PLATFORM_STARVED_RESERVE = 5
/**
 * ⚠ THE ESPN/YAHOO LOOP RUNS FIRST, UNDER ITS OWN BUDGET. Measured in sync_job_runs on 2026-09-05
 * and 2026-09-06: the Sleeper phase spends the whole `INGEST_BUDGET_MS` on every daily fire (34 and
 * 32 of its 40 leagues "deferred by the 180s ingest budget"). A loop placed after it under the same
 * budget check therefore never ran — the platform leagues were "skipped for time" on every fire,
 * and nothing said so. Ten leagues at one team read plus one feed read each is seconds; they go
 * first, bounded here, and the Sleeper phase keeps its ABSOLUTE deadline (`startedAt +
 * INGEST_BUDGET_MS`), so the handler's total does not move by a millisecond.
 */
const PLATFORM_BUDGET_MS = 40_000
const WEEKS = 18

/** Map with a bounded number of in-flight promises, preserving input order. */
async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += limit) {
    out.push(...(await Promise.all(items.slice(i, i + limit).map(fn))))
  }
  return out
}

/**
 * Reject if `promise` has not settled by `deadline`.
 *
 * This abandons the pending work rather than cancelling it — but every provider call underneath
 * now carries its own `AbortSignal.timeout`, so the abandoned work unwinds on its own instead of
 * living on. The race is the guarantee that the LOOP keeps moving, which is precisely what defect
 * (2) above cost us.
 */
async function withDeadline<T>(promise: Promise<T>, deadline: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`deadline_exceeded:${label}`)), Math.max(0, deadline - Date.now()))
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function authorizeCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const auth = request.headers.get("authorization")
  const bearer = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : null
  if (secretsMatch(secret, bearer)) return true
  if (process.env.NODE_ENV !== "production") {
    const q = new URL(request.url).searchParams.get("secret")
    if (secretsMatch(secret, q)) return true
  }
  return false
}

type LeagueRow = { id: string; platformLeagueId: string | null; season: number | null }
type EligibleLeagueRow = { id: string; platformLeagueId: string | null; season: number | null; updatedAt: Date }

/** `{ [leagueId]: isoLastAttemptedAt }`. Malformed or missing config reads as "nothing considered yet" — safe, not a crash. */
type RotationMap = Record<string, string>

async function loadRotationMap(): Promise<RotationMap> {
  const raw = await getConfigValue(ROTATION_CONFIG_KEY)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: RotationMap = {}
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === "string") out[k] = v
      }
      return out
    }
    return {}
  } catch {
    return {}
  }
}

/**
 * Two orderings over the SAME eligible set, computed in memory from one query — no second
 * round trip, unlike `sleeper-historical-refresh`'s two separate tables.
 *
 * `starved`: oldest-attempted-by-THIS-cron first. A league absent from `rotationMap` (never
 * attempted) sorts as maximally starved — `''` is lexicographically before any ISO timestamp.
 * `demand`: `updatedAt desc`, the same signal the pre-rotation selection used alone.
 */
function buildRotationBuckets(
  eligible: readonly EligibleLeagueRow[],
  rotationMap: RotationMap,
): { starvedLeagueIds: string[]; demandLeagueIds: string[] } {
  const starvedLeagueIds = [...eligible]
    .sort((a, b) => (rotationMap[a.id] ?? "").localeCompare(rotationMap[b.id] ?? ""))
    .map((l) => l.id)
  const demandLeagueIds = [...eligible]
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .map((l) => l.id)
  return { starvedLeagueIds, demandLeagueIds }
}

async function ingestOneLeague(
  league: LeagueRow,
  store: PrismaImportedActivityStore,
): Promise<{ created: number; updated: number; skipped: number }> {
  const sourceLeagueId = league.platformLeagueId as string

  // `strict` so an unreachable Sleeper throws instead of returning `[]`. Without it a timed-out
  // league is indistinguishable from a genuinely empty one, and the job reports a clean
  // "processed" for a league it never actually read.
  const rosters = await getLeagueRosters(sourceLeagueId, { strict: true })
  if (rosters.length === 0) return { created: 0, updated: 0, skipped: 0 }

  const ownerIds = collectRosterOwnerIds(rosters)
  const resolveAfUserId = async (sleeperUserId: string): Promise<string | null> => {
    const profile = await prisma.userProfile.findFirst({ where: { sleeperUserId }, select: { userId: true } })
    return profile?.userId ?? null
  }
  const mappings = await Promise.all(ownerIds.map((id) => buildSleeperManagerMapping(id, resolveAfUserId)))
  const identityIndex = buildManagerIdentityIndex(mappings)

  const rawTransactions = (
    await mapWithConcurrency(buildWeekRange(WEEKS), WEEK_FETCH_CONCURRENCY, (week) =>
      getLeagueTransactions(sourceLeagueId, week, { strict: true }),
    )
  ).flat()
  const transactions = rawTransactions.map(mapSleeperTransactionToRaw)

  const drafts = await getLeagueDrafts(sourceLeagueId, { strict: true })
  let draftPicks: ReturnType<typeof mapSleeperDraftPickResponseItem>[] = []
  let draftPicksOccurredAt: string | null = null
  if (drafts.length > 0) {
    const draft = drafts[0]
    const draftId = getDraftId(draft)
    draftPicksOccurredAt = resolveDraftOccurredAt(draft)
    if (draftId) {
      const rawPicks = await getDraftPicks(draftId, { strict: true })
      draftPicks = rawPicks.map((p) => mapSleeperDraftPickResponseItem(p, draftId, league.season?.toString()))
    }
  }
  const validDraftPicks = draftPicks.filter((p): p is NonNullable<typeof p> => p !== null)

  const result = await ingestSleeperImportedActivity(
    {
      // `providerLeagueId` is Sleeper's own id (the same one every fetch above used); `afLeagueId`
      // is AllFantasy's canonical `League.id`. Passing `league.id` as the provider id was the
      // Aug 2026 column-misuse bug: it wrote the canonical uuid into `providerLeagueId`, left
      // `afLeagueId` NULL on all 6,429 rows, and baked the uuid into the idempotency key.
      providerLeagueId: sourceLeagueId,
      afLeagueId: league.id,
      transactions,
      draftPicks: validDraftPicks,
      rosters,
      draftPicksOccurredAt,
    },
    identityIndex,
    store,
  )
  return { created: result.writer.created, updated: result.writer.updated, skipped: result.writer.skipped }
}

type PlatformLeagueRow = EligibleLeagueRow & { platform: string; sport: string | null; userId: string | null }

/**
 * One non-Sleeper league: the importer's own fetch for teams + transactions, the team → owner
 * map the emitter binds through, and the league's claimed teams as the identity index (a claimed
 * team attributes to its AllFantasy user; an unclaimed one to `<provider>:<manager id>`).
 */
async function ingestOnePlatformLeague(
  league: PlatformLeagueRow,
  store: PrismaImportedActivityStore,
): Promise<{ created: number; updated: number; skipped: number; fetched: boolean }> {
  const provider =
    league.platform === "espn"
      ? "espn"
      : league.platform === "yahoo"
        ? "yahoo"
        : league.platform === "mfl"
          ? "mfl"
          : league.platform === "fantrax"
            ? "fantrax"
            : league.platform === "fleaflicker"
              ? "fleaflicker"
              : null
  if (!provider) throw new Error(`unsupported_platform:${league.platform}`)
  if (provider !== "fleaflicker" && !league.userId) throw new Error("no_importing_user")
  const importingUserId = league.userId as string
  const sourceLeagueId = league.platformLeagueId as string

  const claimed = await prisma.leagueTeam.findMany({
    where: { leagueId: league.id },
    select: { platformUserId: true, claimedByUserId: true },
  })
  const afUserByManager = new Map<string, string | null>()
  for (const t of claimed) if (t.platformUserId) afUserByManager.set(t.platformUserId, t.claimedByUserId ?? null)

  if (provider === "espn") {
    const activity = await fetchEspnActivityForSync(importingUserId, sourceLeagueId, league.season ?? new Date().getUTCFullYear())
    const teamOwnerMap = new Map<string, string | null>(activity.teams.map((t) => [t.teamId, t.managerId || null]))
    const managerIds = [...new Set(activity.teams.map((t) => t.managerId).filter(Boolean))]
    const identityIndex = buildManagerIdentityIndex(managerIds.map((id) => buildPlatformManagerMapping("espn", id, afUserByManager.get(id) ?? null)))
    const r = await ingestPlatformImportedActivity(
      { provider: "espn", providerLeagueId: sourceLeagueId, afLeagueId: league.id, transactions: activity.transactions, teamOwnerMap },
      identityIndex,
      store,
    )
    return { created: r.writer.created, updated: r.writer.updated, skipped: r.writer.skipped, fetched: activity.transactionsFetched }
  }

  if (provider === "mfl") {
    /*
     * MFL needs the season: its export URL is `/<season>/export`, so the year is part of the
     * address rather than a filter. `League.season` when we have it, this year otherwise —
     * the same fallback the ESPN branch above uses.
     */
    const activity = await fetchMflActivityForSync(
      importingUserId,
      sourceLeagueId,
      league.season ?? new Date().getUTCFullYear(),
    )
    const teamOwnerMap = new Map<string, string | null>(
      activity.teams.map((t) => [t.franchiseId, t.managerKey || null]),
    )
    const managerIds = [...new Set(activity.teams.map((t) => t.managerKey).filter(Boolean))]
    const identityIndex = buildManagerIdentityIndex(
      managerIds.map((id) => buildPlatformManagerMapping("mfl", id, afUserByManager.get(id) ?? null)),
    )
    const r = await ingestPlatformImportedActivity(
      { provider: "mfl", providerLeagueId: sourceLeagueId, afLeagueId: league.id, transactions: activity.transactions, teamOwnerMap },
      identityIndex,
      store,
    )
    return { created: r.writer.created, updated: r.writer.updated, skipped: r.writer.skipped, fetched: activity.transactionsFetched }
  }

  if (provider === "yahoo") {
    const activity = await fetchYahooActivityForSync(importingUserId, sourceLeagueId)
    const teamOwnerMap = new Map<string, string | null>(activity.teams.map((t) => [t.teamKey, t.managerKey || null]))
    const managerIds = [...new Set(activity.teams.map((t) => t.managerKey).filter(Boolean))]
    const identityIndex = buildManagerIdentityIndex(managerIds.map((id) => buildPlatformManagerMapping("yahoo", id, afUserByManager.get(id) ?? null)))
    const r = await ingestPlatformImportedActivity(
      { provider: "yahoo", providerLeagueId: activity.leagueKey, afLeagueId: league.id, transactions: activity.transactions, teamOwnerMap },
      identityIndex,
      store,
    )
    return { created: r.writer.created, updated: r.writer.updated, skipped: r.writer.skipped, fetched: true }
  }

  if (provider === "fleaflicker") {
    const season = league.season ?? new Date().getUTCFullYear()
    const sport = String(league.sport ?? "NFL").toUpperCase()
    const sourceId = sourceLeagueId.includes(":")
      ? sourceLeagueId
      : `${sport}:${sourceLeagueId}:${season}`
    const imported = await runImportedLeagueNormalizationPipeline({
      provider: "fleaflicker",
      sourceId,
      currentStateOnly: true,
      /* An already-imported league: the import-time sport gate must not strand its sync. */
      refreshOfImportedLeague: true,
    })
    if (!imported.success) throw new Error(`${imported.code}:${imported.error}`)

    const teamOwnerMap = new Map<string, string | null>(
      imported.normalized.rosters.map((roster) => [roster.source_team_id, roster.source_manager_id || null]),
    )
    const managerIds = [...new Set(imported.normalized.rosters.map((roster) => roster.source_manager_id).filter(Boolean))]
    const identityIndex = buildManagerIdentityIndex(
      managerIds.map((id) => buildPlatformManagerMapping("fleaflicker", id, afUserByManager.get(id) ?? null)),
    )
    const r = await ingestPlatformImportedActivity(
      {
        provider: "fleaflicker",
        providerLeagueId: imported.normalized.source.source_league_id,
        afLeagueId: league.id,
        transactions: imported.normalized.transactions,
        teamOwnerMap,
      },
      identityIndex,
      store,
    )
    return { created: r.writer.created, updated: r.writer.updated, skipped: r.writer.skipped, fetched: true }
  }

  if (provider === "fantrax") {
    const imported = await runImportedLeagueNormalizationPipeline({
      provider: "fantrax",
      sourceId: sourceLeagueId,
      userId: importingUserId,
      currentStateOnly: true,
      /* An already-imported league: the import-time sport gate must not strand its sync. */
      refreshOfImportedLeague: true,
    })
    if (!imported.success) throw new Error(`${imported.code}:${imported.error}`)
    const teamOwnerMap = new Map<string, string | null>(
      imported.normalized.rosters.map((roster) => [roster.source_team_id, roster.source_manager_id || null]),
    )
    const managerIds = [...new Set(imported.normalized.rosters.map((roster) => roster.source_manager_id).filter(Boolean))]
    const identityIndex = buildManagerIdentityIndex(
      managerIds.map((id) => buildPlatformManagerMapping("fantrax", id, afUserByManager.get(id) ?? null)),
    )
    const r = await ingestPlatformImportedActivity(
      {
        provider: "fantrax",
        providerLeagueId: imported.normalized.source.source_league_id,
        afLeagueId: league.id,
        transactions: imported.normalized.transactions,
        teamOwnerMap,
      },
      identityIndex,
      store,
    )
    return { created: r.writer.created, updated: r.writer.updated, skipped: r.writer.skipped, fetched: true }
  }

  /*
   * 🛑 YAHOO WAS THE FALL-THROUGH UNTIL MFL WAS ADDED, AND THAT IS WHY THIS LINE EXISTS.
   * With two providers, "not espn" meant Yahoo by elimination. A third one added to the
   * resolution above without its own branch would have been handed to the Yahoo fetcher —
   * wrong credential, wrong id space, wrong parser — and nothing would have thrown.
   *
   * `never` makes that a COMPILE error instead: the next provider added to `provider` fails to
   * build until it has a branch here. Cheaper than the test that would otherwise have to
   * notice, and it cannot be forgotten.
   */
  const exhaustive: never = provider
  throw new Error(`unsupported_platform:${String(exhaustive)}`)
}

export async function GET(request: Request) {
  if (!authorizeCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  // `?relayOnly=1` drains the outbox and does nothing else. Same second-vercel.json-entry
  // pattern as `import-schedules?source=tsdb-only`: one route, two schedules, and no new route
  // at the 2048-route ceiling.
  const relayOnly = new URL(request.url).searchParams.get("relayOnly") === "1"

  /*
   * ⚠ A DISTINCT JOB NAME PER MODE, AND THE REASON MATTERS.
   *
   * Both vercel.json entries hit this one route. Sharing a heartbeat name would let the daily
   * ?discover=1 fire satisfy a probe on the drain -- reporting the drain healthy on a day it
   * never ran. That is precisely the shared-probe false green fixed in #602, where import-scores
   * probed the same SportsGame column import-schedules writes and read `ok 6m` for a job that
   * had not run at all.
   *
   * Separate names make the drain independently observable, which is the whole point here: it
   * was invisible for three days behind a green 200.
   */
  const jobName = relayOnly ? "cron-decision-os-relay-drain" : "cron-decision-os-activity-ingest"

  const summary = await withSyncJobRun(
    { jobName, trigger: "cron" },
    async () => {
      const startedAt = Date.now()

      // Same honest-refusal precedent as the snapshot route: without the generated
      // delegate this environment cannot store activity at all.
      const delegate = (prisma as unknown as { decisionOsImportedActivity?: unknown }).decisionOsImportedActivity
      if (!delegate) {
        return {
          projectionIndexError: null, projectionLeagues: 0,
          storeUnavailable: true, discovered: 0, processed: 0, failed: 0, skippedForTime: 0, created: 0, updated: 0,
          errors: [] as string[],
          // Keep the shape identical on both return paths so `summary.relay` stays a single type.
          relay: { fetched: 0, dispatched: 0, retried: 0, deadLettered: 0, relayFailed: 0, relayError: null as string | null, starved: false },
          managerProjection: { managersWritten: 0, leaguesConsidered: 0, leaguesSkippedNative: 0, error: null as string | null },
          leagueProjection: { leaguesWritten: 0, leaguesConsidered: 0, leaguesSkippedNative: 0, error: null as string | null },
          rotation: { totalEligible: 0, fromStarved: 0, fromDemand: 0 },
          rotationPersistError: null as string | null,
          projectionsDeferred: 0,
        }
      }
      const store = new PrismaImportedActivityStore(
        delegate as ConstructorParameters<typeof PrismaImportedActivityStore>[0],
      )

      // ── Rotation selection (see the 2026-09-07 header note) ─────────────────────────────────
      // Fetch every eligible league once, unpaginated — 238 rows in prod, trivial — and derive
      // BOTH orderings from it in memory rather than two separate queries.
      const eligible: EligibleLeagueRow[] = relayOnly ? [] : (await prisma.league
        .findMany({
          where: {
            platform: "sleeper",
            platformLeagueId: { not: "" },
            status: { notIn: ["complete", "completed", "archived"] },
          },
          select: { id: true, platformLeagueId: true, season: true, updatedAt: true },
        })
        .catch(() => [])) as EligibleLeagueRow[]

      const rotationMap = relayOnly ? {} : await loadRotationMap().catch(() => ({}) as RotationMap)
      const { starvedLeagueIds, demandLeagueIds } = buildRotationBuckets(eligible, rotationMap)
      const rotation = mergeRotation({
        starvedLeagueIds,
        demandLeagueIds,
        cap: LEAGUE_CAP,
        starvedReserve: STARVED_RESERVE_INGEST,
      })
      const byId = new Map(eligible.map((l) => [l.id, l]))
      const leagues: LeagueRow[] = rotation.leagueIds
        .map((id) => byId.get(id))
        .filter((l): l is EligibleLeagueRow => l !== undefined)

      /*
       * ESPN and Yahoo leagues, read through their importers (2026-09-06); MFL added 2026-09-11;
       * Fantrax snapshot activity and Fleaflicker's explicit lifecycle feed joined 2026-09-14.
       * They share Sleeper's persisted last-attempt map, so a quiet imported league cannot sit
       * outside a permanent `updatedAt desc` top ten. Half the pass is reserved for the most
       * starved external leagues while the remaining slots still favor active leagues.
       *
       * ⚠ THIS LIST AND THE `provider` RESOLUTION IN `ingestOnePlatformLeague` MUST AGREE, AND
       * ONLY ONE OF THEM FAILS LOUDLY. A platform selected here but unhandled there throws
       * `unsupported_platform` once per league per fire — visible, but only in the error
       * counters. A platform handled there and missing HERE is silent: the branch simply never
       * runs, and the provider looks quietly inactive rather than unwired.
       */
      const platformEligible = relayOnly ? ([] as PlatformLeagueRow[]) : (await prisma.league
        .findMany({
          where: {
            platform: { in: ["espn", "yahoo", "mfl", "fantrax", "fleaflicker"] },
            platformLeagueId: { not: "" },
            status: { notIn: ["complete", "completed", "archived"] },
          },
          select: { id: true, platform: true, platformLeagueId: true, season: true, sport: true, userId: true, updatedAt: true },
        })
        .catch(() => [])) as PlatformLeagueRow[]
      const platformBuckets = buildRotationBuckets(platformEligible, rotationMap)
      const platformRotation = mergeRotation({
        starvedLeagueIds: platformBuckets.starvedLeagueIds,
        demandLeagueIds: platformBuckets.demandLeagueIds,
        cap: PLATFORM_LEAGUE_CAP,
        starvedReserve: PLATFORM_STARVED_RESERVE,
      })
      const platformById = new Map(platformEligible.map((league) => [league.id, league]))
      const platformLeagues = platformRotation.leagueIds
        .map((id) => platformById.get(id))
        .filter((league): league is PlatformLeagueRow => league !== undefined)

      let processed = 0
      let failed = 0
      let skippedForTime = 0
      let created = 0
      let updated = 0
      const errors: string[] = []
      // Only leagues actually ATTEMPTED (entered the try below) get their rotation timestamp
      // bumped. A league skipped for time keeps its old (more-starved) timestamp so it stays at
      // the front of the starved bucket next fire instead of being penalized for work that never
      // happened.
      const attemptedLeagueIds: string[] = []
      const ingestDeadline = startedAt + INGEST_BUDGET_MS

      // External providers first, under their own budget — see PLATFORM_BUDGET_MS for why the order matters.
      const platform = { discovered: platformEligible.length, selected: platformLeagues.length, processed: 0, failed: 0, refused: 0, skippedForTime: 0, created: 0, updated: 0, unfetched: 0, errors: [] as string[] }
      const platformDeadline = Math.min(startedAt + PLATFORM_BUDGET_MS, ingestDeadline)
      for (const league of platformLeagues) {
        if (Date.now() > platformDeadline) {
          platform.skippedForTime += 1
          continue
        }
        const turn = leagueTurn(Date.now(), LEAGUE_DEADLINE_MS, platformDeadline, platform.processed + platform.failed + platform.refused === 0)
        attemptedLeagueIds.push(league.id)
        try {
          const r = await withDeadline(ingestOnePlatformLeague(league, store), turn.deadline, "platform_league_ingest")
          platform.processed += 1
          platform.created += r.created
          platform.updated += r.updated
          if (!r.fetched) platform.unfetched += 1
        } catch (error) {
          if (turn.cutShort && isDeadlineError(error)) {
            platform.skippedForTime += 1
            attemptedLeagueIds.pop()
            continue
          }
          // Fantrax refusing the whole integration is a known gap, not this league failing.
          if (league.platform === "fantrax" && error instanceof Error && isFantraxAccessRefusal(error.message)) {
            platform.refused += 1
            continue
          }
          platform.failed += 1
          if (platform.errors.length < 5) platform.errors.push(`${league.platform}:${league.id}: ${error instanceof Error ? error.message : "unknown_error"}`)
        }
      }

      for (const league of leagues) {
        if (Date.now() - startedAt > INGEST_BUDGET_MS) {
          skippedForTime += 1
          continue
        }
        // Clamped to whatever budget is actually left, so no single league can carry the ingest
        // phase past `ingestDeadline`. That keeps the phase's overshoot at zero.
        const turn = leagueTurn(Date.now(), LEAGUE_DEADLINE_MS, ingestDeadline, processed + failed === 0)
        attemptedLeagueIds.push(league.id)
        try {
          const r = await withDeadline(ingestOneLeague(league, store), turn.deadline, "league_ingest")
          processed += 1
          created += r.created
          updated += r.updated
        } catch (error) {
          // The phase ended before this league had its own time: it was deferred, it did not fail. It keeps
          // its place, so the next fire starts with it and gives it the full deadline.
          if (turn.cutShort && isDeadlineError(error)) {
            skippedForTime += 1
            attemptedLeagueIds.pop()
            continue
          }
          failed += 1
          if (errors.length < 5) errors.push(`${league.id}: ${error instanceof Error ? error.message : "unknown_error"}`)
        }
      }

      // Persist the rotation map. Isolated: a config-write hiccup must not fail an ingest phase
      // that already completed its real work, same isolation as the relay/projection phases below.
      let rotationPersistError: string | null = null
      if (!relayOnly && attemptedLeagueIds.length > 0) {
        try {
          const nowIso = new Date().toISOString()
          const nextMap: RotationMap = { ...rotationMap }
          for (const id of attemptedLeagueIds) nextMap[id] = nowIso
          await setConfigValue(ROTATION_CONFIG_KEY, JSON.stringify(nextMap))
        } catch (error) {
          rotationPersistError = error instanceof Error ? error.message : "rotation_persist_failed"
        }
      }

      // ── Outbox drain (see the header note). Bounded by RELAY_BUDGET_MS; whatever is left
      // stays `pending` and is picked up by the next fire, so a large backlog drains across
      // days rather than blowing this fire's `maxDuration`.
      const ingestMs = Date.now() - startedAt
      const relayDeadline = startedAt + (relayOnly ? RELAY_ONLY_BUDGET_MS : INGEST_BUDGET_MS + RELAY_BUDGET_MS)
      const relay = { fetched: 0, dispatched: 0, retried: 0, deadLettered: 0, relayFailed: 0, relayError: null as string | null, starved: false }
      // Detected BEFORE run(), because run() breaks out silently: it checks shouldStop() ahead of
      // its first batch, so a closed window is indistinguishable from an empty outbox in the
      // summary. That is exactly how this hid from 2026-08-20 to 2026-08-23.
      relay.starved = Date.now() > relayDeadline
      try {
        const outboxRelay = new OutboxRelay(new PrismaOutboxStore(prisma as unknown as PrismaLike), {
          // Both durable consumers, matching scripts/run-outbox-relay.ts. NOTE: do NOT use
          // `getOutboxRelay()` here — the container's default relay is best-effort fan-out with
          // NO DB consumers, so it would drain the outbox while projecting nothing.
          consumers: [
            createPrismaAuditFeedConsumer(prisma as unknown as AuditFeedPrisma),
            createIntelligenceSnapshotConsumer(prisma as unknown as Parameters<typeof createIntelligenceSnapshotConsumer>[0]),
            /*
             * Sports OS point 7: an event invalidates the screen summaries it makes wrong and
             * enqueues the jobs it makes due (lib/sports-os/reactions.ts).
             *
             * ⚠ SAFE TO SIT BESIDE THE TWO PROJECTION CONSUMERS ONLY BECAUSE IT CANNOT THROW. The
             * relay fails the WHOLE event when any consumer throws, retries it, and dead-letters
             * it — so a reaction that rethrew a cache error would destroy the audit-feed and
             * intelligence-snapshot delivery of that same event. `createReactionConsumer` wraps
             * everything for exactly this reason; do not "improve" it by letting errors out.
             *
             * ⚠ AND IT IS GATED. Invalidation runs for 10% of leagues, job enqueue for 0% — see
             * DEFAULT_ROLLOUTS. Both are bucketed on leagueId, so a league is wholly in or out.
             */
            createReactionConsumer(),
          ],
          bus: inProcessEventBus,
          batchSize: RELAY_BATCH_SIZE,
          // Unique per fire so an overlapping run claims different rows instead of double-delivering.
          workerId: `cron-activity-ingest-${startedAt}`,
        })
        const r = await outboxRelay.run({
          stopWhenEmpty: true,
          shouldStop: () => Date.now() > relayDeadline,
        })
        relay.fetched = r.fetched
        relay.dispatched = r.dispatched
        relay.retried = r.retried
        relay.deadLettered = r.deadLettered
        relay.relayFailed = r.failed
      } catch (error) {
        // Isolated: the ingest above already succeeded and must still be reported as such.
        relay.relayError = error instanceof Error ? error.message : "relay_failed"
      }
      const relayMs = Date.now() - startedAt - ingestMs

      // A pair of full-history scans took discovery past the 300s proxy deadline.
      // Read the indexed league keys once and constrain BOTH projections. Never
      // pass an empty list to the projectors, where it means "all leagues".
      let projectionIds = [...new Set(attemptedLeagueIds)]
      let projectionIndexError: string | null = null
      if (!relayOnly) {
        try {
          const history = await prisma.decisionOsImportedActivity.groupBy({
            by: ["afLeagueId"], where: { afLeagueId: { not: null } },
          })
          projectionIds = importedProjectionWindow(history.map(row => row.afLeagueId), attemptedLeagueIds, startedAt)
        } catch {
          projectionIndexError = "historical activity index unavailable"
        }
      }

      // ── Manager coverage for imported leagues ──────────────────────────────────────────────
      // `applyManagerSnapshot` only writes when a DomainEvent carries a user/commissioner actor
      // WITH an actorId and a leagueId. On prod 2026-08-20 that was true of 2 events, because 24 of
      // the 26 user-attributed events were registrations with no leagueId -- so exactly ONE
      // `intelligence_manager_snapshot` row existed. `IntelligenceQueryService` reads that table and
      // feeds Chimmy grounding and the StoryEngine, so both were grounded on a single manager.
      //
      // The managers were never missing, only unprojected: imported activity carries
      // `normalized.managerKeys` on every row -- 534 (league, manager) pairs across 42 leagues.
      //
      // Runs here because this cron already owns imported activity, and adding a route is not an
      // option at the 2048-route ceiling. Idempotent (absolute tallies, not increments), and it
      // skips any league that already has native snapshots, so it cannot overwrite first-party data.
      const managerProjection = { managersWritten: 0, leaguesConsidered: 0, leaguesSkippedNative: 0, error: null as string | null }
      // Skipped on a relay-only fire: the drain above may legitimately consume the full 240s, and
      // this phase would then push the handler into the same 300s edge 502 the mode exists to avoid.
      const projectManagers = async (leagueIds: string[]) => {
        try {
          const r = await projectImportedManagerSnapshots(prisma as never, { leagueIds })
          managerProjection.managersWritten += r.managersWritten
          managerProjection.leaguesConsidered += r.leaguesConsidered
          managerProjection.leaguesSkippedNative += r.leaguesSkippedNative
        } catch (error) {
          // Isolated for the same reason as the relay: ingest already succeeded.
          managerProjection.error = error instanceof Error ? error.message : "manager_projection_failed"
        }
      }

      /*
       * League coverage for the same imported activity.
       *
       * ⚠ THE MANAGER HALF EXISTED AND THE LEAGUE HALF DID NOT, WHICH IS THE WHOLE GAP.
       * intelligence_league_snapshot is fed only by the domain-event consumer, and getPlatformEvents()
       * is called almost entirely from lib/redraft/* -- the NATIVE product. Production has 56 sleeper
       * leagues and 1 native, so league intelligence described a product nobody uses: 29 snapshots,
       * max 6 events, none with 10+. Manager coverage was 677 over the same period purely because
       * projectImportedManagerSnapshots exists.
       *
       * Same isolation as the phases above: enrichment must never fail the ingest that fed it.
       */
      const leagueProjection = { leaguesWritten: 0, leaguesConsidered: 0, leaguesSkippedNative: 0, error: null as string | null }
      const projectLeagues = async (leagueIds: string[]) => {
        try {
          const r = await projectImportedLeagueSnapshots(prisma as never, { leagueIds })
          leagueProjection.leaguesWritten += r.leaguesWritten
          leagueProjection.leaguesConsidered += r.leaguesConsidered
          leagueProjection.leaguesSkippedNative += r.leaguesSkippedNative
        } catch (error) {
          leagueProjection.error = error instanceof Error ? error.message : "league_projection_failed"
        }
      }

      // Both halves take each batch in turn, so a fire that runs out of time cannot starve the second.
      // A half that failed is not tried again this fire. A batch is never empty: to the projectors an
      // empty list means "all leagues".
      let projectionsDeferred = 0
      if (!relayOnly) {
        for (let i = 0; i < projectionIds.length; i += PROJECTION_BATCH) {
          if (Date.now() - startedAt >= PROJECTION_STOP_MS) {
            projectionsDeferred = projectionIds.length - i
            break
          }
          const batch = projectionIds.slice(i, i + PROJECTION_BATCH)
          if (!managerProjection.error) await projectManagers(batch)
          if (!leagueProjection.error) await projectLeagues(batch)
        }
        console.log(`[activity-ingest-timing] ${JSON.stringify({
          ingestMs, relayMs, projectionMs: Date.now() - startedAt - ingestMs - relayMs,
          projectionLeagues: projectionIds.length, projectionsDeferred,
        })}`)
      }

      return {
        projectionIndexError, projectionLeagues: projectionIds.length,
        storeUnavailable: false, discovered: leagues.length, processed, failed, skippedForTime, created, updated, errors, platform, relay, managerProjection, leagueProjection,
        rotation: { totalEligible: eligible.length, fromStarved: rotation.fromStarved, fromDemand: rotation.fromDemand },
        rotationPersistError,
        projectionsDeferred,
      }
    },
    (s) => ({
      rowsRead: s.discovered,
      // Projected events are real writes too — count them so the relay's progress is visible
      // in SyncJobRun telemetry rather than hidden inside the ingest job's numbers.
      rowsWritten: s.created + s.updated + (s.platform?.created ?? 0) + (s.platform?.updated ?? 0) + s.relay.dispatched + s.managerProjection.managersWritten + s.leagueProjection.leaguesWritten,
      rowsSkipped: s.skippedForTime,
      /*
       * ⚠ A FEW SLOW LEAGUES ARE A WARNING, NOT A FAILED RUN (2026-11-23). Any entry here marks the whole
       * run `failed` (buildSyncJobRunPayload), and two or three of ~90 leagues timing out did that to
       * every fire for weeks — 37 leagues ingested correctly, "failed" in the dashboard. They are warnings
       * now, so the run reads `partial`; a fire where NOTHING was ingested still reports them as errors.
       */
      errors: [
        ...(s.storeUnavailable ? ["imported_activity_store_unavailable"] : s.processed === 0 ? s.errors : []),
        // Same rule for the external-provider leagues: errors only when none of them was ingested.
        ...((s.platform?.processed ?? 0) === 0 ? (s.platform?.errors ?? []) : []),
        // A relay failure must be visible, not swallowed by the isolating catch above.
        ...(s.relay.relayError ? [`outbox_relay: ${s.relay.relayError}`] : []),
        ...(s.projectionIndexError ? [s.projectionIndexError] : []),
        ...(s.managerProjection.error ? [`manager_projection: ${s.managerProjection.error}`] : []),
        ...(s.leagueProjection.error ? [`league_projection: ${s.leagueProjection.error}`] : []),
        ...(s.rotationPersistError ? [`rotation_persist: ${s.rotationPersistError}`] : []),
      ],
      warnings: [
        ...(!s.storeUnavailable && s.processed > 0 && s.failed > 0 ? [`${s.failed} of ${s.processed + s.failed} leagues failed: ${s.errors.join('; ')}`] : []),
        ...((s.platform?.processed ?? 0) > 0 && (s.platform?.failed ?? 0) > 0 ? [`${s.platform!.failed} external-provider leagues failed: ${s.platform!.errors.join('; ')}`] : []),
        ...(s.skippedForTime > 0 ? [`${s.skippedForTime} leagues deferred by the ${INGEST_BUDGET_MS / 1000}s ingest budget`] : []),
        // A platform league deferred by its own budget wrote nothing — say so, or it reads as quiet.
        ...((s.platform?.skippedForTime ?? 0) > 0 ? [`${s.platform!.skippedForTime} external-provider leagues deferred by the ${PLATFORM_BUDGET_MS / 1000}s platform budget`] : []),
        // A platform league whose provider served no feed wrote nothing — say so rather than count it as quiet.
        // ⚠ A WARNING, NOT AN ERROR: `buildSyncJobRunPayload` marks the whole run `failed` for any
        // entry in `errors`, so one ESPN league without a feed failed every run that also ingested
        // hundreds of rows correctly. A provider with nothing to serve is a gap, not a crash — the
        // run reads `partial`. Real per-league failures stay in `errors` via `platform.errors`.
        // ⚠ This said "ESPN/Yahoo". Only the ESPN and MFL branches can report `fetched: false`; Yahoo's
        // is hard-coded true. Update the parenthetical if another branch starts reporting it.
        ...((s.platform?.unfetched ?? 0) > 0 ? [`${s.platform!.unfetched} external-provider leagues (ESPN/MFL) served no activity feed`] : []),
        ...(s.projectionsDeferred > 0 ? [`${s.projectionsDeferred} league snapshots deferred at the ${PROJECTION_STOP_MS / 1000}s mark`] : []),
        // A relay whose window closed before its first batch reports 0/0 with no error, which reads
        // as "nothing to do". Name it -- this is the failure that hid 7,645 rows for three days.
        ...(s.relay.starved ? ["outbox relay skipped: its window closed before the first batch"] : []),
        // Dead-lettered rows will never be retried by the relay — they need a human.
        ...(s.relay.deadLettered > 0 ? [`${s.relay.deadLettered} outbox events dead-lettered`] : []),
      ],
      knownGaps: (s.platform?.refused ?? 0) > 0 ? [`${s.platform!.refused} Fantrax leagues not read: Fantrax requires API access`] : [],
    }),
  )

  if (summary.storeUnavailable) {
    return NextResponse.json({ ok: false, error: "imported_activity_store_unavailable" }, { status: 503 })
  }
  return NextResponse.json({
    // 🛑 This was `summary.failed === 0` — the SLEEPER loop only. A thrown ESPN/Yahoo/MFL/Fleaflicker
    // league lands in `platform.failed`, and the fire still answered ok:true.
    ok: summary.failed === 0 && (summary.platform?.failed ?? 0) === 0,
    discovered: summary.discovered,
    processed: summary.processed,
    failed: summary.failed,
    skippedForTime: summary.skippedForTime,
    // The external-provider (ESPN/Yahoo/MFL/Fantrax/Fleaflicker) counters, so a fire's body says whether the platform loop ran (it silently did not until this fix).
    platform: summary.platform ?? null,
    relay: summary.relay,
    projectionLeagues: summary.projectionLeagues,
    projectionsDeferred: summary.projectionsDeferred,
    projectionIndexError: summary.projectionIndexError,
    managerProjection: summary.managerProjection,
    leagueProjection: summary.leagueProjection,
    created: summary.created,
    updated: summary.updated,
    errors: summary.errors,
    rotation: summary.rotation,
  })
}
