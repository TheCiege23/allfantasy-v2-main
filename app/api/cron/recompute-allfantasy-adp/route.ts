/**
 * D.5-scheduler — daily AllFantasy AI ADP recompute (Neon + Prisma).
 * Vercel Cron hits `GET /api/cron/recompute-allfantasy-adp` (see `vercel.json`).
 * Auth: `requireCronAuth` (`CRON_SECRET`, `X-Cron-Secret`, or Bearer).
 */

import { describeHoldout } from '@/lib/trade-market/holdoutCheck'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { requireCronAuth } from '@/app/api/cron/_auth'
import { recomputeAllFantasyAdp } from '@/lib/adp/recomputeAllFantasyAdp'
import { CRON_HARD_RESPONSE_MS, respondBeforeEdge } from '@/lib/cron/runBudget'
import { syncMarketReferences, captureCachedReferences, captureProviderAdp } from '@/lib/draft-archive/ingestion/referenceWriter'
import { recordSyncJobRun, withSyncJobRun } from '@/lib/production-health/syncJobRunTelemetry'
import { prisma } from '@/lib/prisma'
import { runScheduledMarketRecalc, type ScheduledMarketRecalcResult } from '@/lib/trade-market/scheduledMarketRecalc'
import { describePickMarket } from '@/lib/trade-market/pickMarketLearner'
import { describePostureMarket } from '@/lib/trade-market/postureMarketLearner'
import { describeNeedMarket } from '@/lib/trade-market/needMarketLearner'
import { describeBoardSportMarket } from '@/lib/trade-market/boardSportLearner'

/*
 * ⚠ THE AllFantasy TRADE MARKET REBUILD RIDES THIS SLOT (2026-11-11) — the same reason MLB/NBA/NHL
 * did: main sits at the 60-cron ceiling (`scripts/cron-budget-check.mjs`), and this is the daily job
 * that already computes an AllFantasy-owned market number from our own data with no provider call.
 * It runs AFTER every sport, isolated: its own try/catch and its own heartbeat
 * (`cron-af-market-values`), so a refused or failed rebuild never turns an ADP fire red and an ADP
 * failure never hides a rebuild. See `lib/trade-market/scheduledMarketRecalc.ts`.
 *
 * ⚠ DEADLINE, BECAUSE THE DISPATCHER CUTS AT 300 s. This fire measured p50 45 s, max 113 s over the
 * 30 days to 2026-11-11 (`sync_job_runs`). The rebuild only starts if the sports finished inside
 * `TRADE_MARKET_START_BUDGET_MS`; a skipped day costs nothing — the read layer serves rows up to 21
 * days old, and the next day's fire rebuilds. `?includeTradeMarket=false` turns it off without a deploy.
 */
const TRADE_MARKET_JOB = 'cron-af-market-values'
const TRADE_MARKET_START_BUDGET_MS = 150_000

/*
 * 🛑 ONE REBUILD AT A TIME. The dispatcher cuts this request at 300 s and RETRIES it, and the retry lands on the
 * other worker replica. Measured 2026-12-05 → 12-12: two `cron-af-market-values` rows started ~2 min apart every
 * morning, and both replicas were SIGKILLed at 5.5–6.3 GB RSS between 09:03 and 09:08 UTC on six of those days,
 * killing every other cron in flight on them. A run already `running` that started inside this window means the
 * retry declines; the sweep marks a dead run failed after 30 min, so a crashed rebuild never blocks the next day.
 */
const TRADE_MARKET_SINGLE_FLIGHT_MS = 45 * 60_000

async function tradeMarketAlreadyRunning(now = Date.now()): Promise<boolean> {
  const model = (prisma as unknown as { syncJobRun?: { findFirst?: (a: unknown) => Promise<unknown> } }).syncJobRun
  if (!model?.findFirst) return false
  try {
    const row = await model.findFirst({
      where: { jobName: TRADE_MARKET_JOB, status: 'running', startedAt: { gt: new Date(now - TRADE_MARKET_SINGLE_FLIGHT_MS) } },
      select: { id: true },
    })
    return row != null
  } catch {
    // Telemetry unreadable: run as before rather than skip the day's rebuild on a read error.
    return false
  }
}

async function rebuildTradeMarket(startedAt: number): Promise<
  { ran: true; result: ScheduledMarketRecalcResult } | { ran: false; reason: string }
> {
  const elapsed = Date.now() - startedAt
  if (elapsed > TRADE_MARKET_START_BUDGET_MS) {
    const reason = `skipped: ADP recompute used ${Math.round(elapsed / 1000)}s of the start budget`
    await recordHeartbeat({ jobName: TRADE_MARKET_JOB, trigger: 'cron' }, { rowsWritten: 0, rowsSkipped: 1, status: 'partial', warnings: [reason] }, 0)
    return { ran: false, reason }
  }
  if (await tradeMarketAlreadyRunning()) {
    const reason = 'skipped: a rebuild is already running (dispatcher retry)'
    await recordHeartbeat({ jobName: TRADE_MARKET_JOB, trigger: 'cron' }, { rowsWritten: 0, rowsSkipped: 1, status: 'waiting', warnings: [reason] }, 0)
    return { ran: false, reason }
  }
  try {
    const result = await withSyncJobRun(
      { jobName: TRADE_MARKET_JOB, trigger: 'cron' },
      () => runScheduledMarketRecalc(prisma),
      (r) => ({
        rowsWritten: r.written,
        rowsSkipped: r.written > 0 ? 0 : 1,
        // Every window refused is `partial`: it correctly declined a biased population, but the market is ageing out.
        status: r.written > 0 ? ('success' as const) : ('partial' as const),
        warnings: [
          ...(r.written > 0 ? [] : ['no book published in any window']),
          ...r.attempts.filter((a) => a.refused.length > 0).map((a) => `${a.sinceSeason}: not centred — ${a.refused.join(', ')}`),
          ...(r.lineup ? [`lineup factors: ${r.lineup.published} of ${r.lineup.measured} published (since ${r.lineup.sinceSeason})`] : []),
          ...(r.tradesStamped ? [`trades given a league format: ${r.tradesStamped}`] : []),
          // Every season's unlabelled trades: how many histories were drawn, resolved, left unresolved, and rows labelled.
          ...(r.formatBackfill
            ? [`league type, all seasons: ${r.formatBackfill.resolved} of ${r.formatBackfill.histories} trade histories resolved (${r.formatBackfill.unresolved} unresolved), ${r.formatBackfill.rowsStamped} trade rows labelled`]
            : ['league type, all seasons: the pass failed this run']),
          // FAAB filled onto older Sleeper trades from the transaction warehouse, before the markets read them.
          ...(r.faabBackfill == null
            ? ['FAAB backfill: the pass failed this run']
            : r.faabBackfill.off
              ? ['FAAB backfill: off (TRADE_FAAB_BACKFILL=off)']
              : [`FAAB backfill: ${r.faabBackfill.rowsFilled} trade rows given their FAAB`]),
          // Where the pick, posture and need markets read from, and what the historical series priced.
          ...(r.structural
            ? [
                r.structural.ok
                  ? `structural pass (picks, posture, need): every season from ${r.structural.sinceSeason}`
                  : `structural pass failed: picks, posture and need read the market's widest window instead`,
                ...r.structural.history.map(
                  (h) => `history chart ${h.book}: ${h.tradesPriced} older trades priced on their own day; ${h.scale?.note ?? 'not measured'}`,
                ),
              ]
            : []),
          // The dated market, in words per book. It publishes since 2026-12-23 (TRADE_MARKET_LEARNER=current switches back); the gap to the other market is still logged.
          ...(r.datedShadow ?? []).map(
            (d) =>
              `dated market ${d.concept} (${d.learner === 'dated' ? 'LIVE' : 'shadow'}, since ${d.sinceSeason}): ${d.published} published from ${d.tradesUsed} trades; ` +
              `${d.bothPublished} also in the current market, median gap ${d.medianGapPercent ?? '—'} pts; ${d.onlyCurrent} only current, ${d.onlyDated} only dated; ` +
              `not measured: ${Object.entries(d.skipped).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`,
          ),
          // Pick values learned from the trades (shadow) — read from sync_job_runs before anything uses them.
          ...(r.pickMarkets ?? []).map(
            (m) =>
              `${describePickMarket(`${m.concept} (shadow, since ${m.sinceSeason})`, m)}; ` +
              `not used: ${Object.entries(m.skipped).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}${r.pickMarketsWritten ? '' : '; ⚠ not stored this run'}`,
          ),
          // What contenders and rebuilders pay over middle teams (shadow).
          ...(r.postureMarkets ?? []).map(
            (m) =>
              `${describePostureMarket(`${m.concept} (shadow, since ${m.sinceSeason})`, m)}; ` +
              `not used: ${Object.entries(m.skipped).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}${r.postureMarketsWritten ? '' : '; ⚠ not stored this run'}`,
          ),
          // What teams short of (or deep at) a position pay for it over normal-depth teams (shadow).
          ...(r.needMarkets ?? []).map(
            (m) =>
              `${describeNeedMarket(`${m.concept} (shadow, since ${m.sinceSeason})`, m)}; ` +
              `not used: ${Object.entries(m.skipped).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}${r.needMarketsWritten ? '' : '; ⚠ not stored this run'}`,
          ),
          // Did each learner hold on later trades? A `not_held` book is ignored by the grades until it holds again.
          ...(r.holdout?.rows ?? []).map((h) => `hold-out ${h.learner} ${h.book}: ${describeHoldout(h)}`),
          // The player card's trade stock, per kind of league. No arrow is a normal answer: it needs a lot of trades.
          ...(r.tradeStock == null
            ? ['trade stock: the pass failed this run']
            : r.tradeStock.off
              ? ['trade stock: off (TRADE_STOCK=off)']
              : r.tradeStock.books.map((b) => `trade stock ${b.sport} ${b.book}: ${b.trades} trades, ${b.players} players; ${b.up} up, ${b.down} down, ${b.steady} no big move`)),
          // NBA / MLB / NHL / NCAAB / soccer: posture and need from the board values saved with each trade (shadow).
          ...(r.boardSports?.markets ?? []).map(
            (m) =>
              `${describeBoardSportMarket(m)} not used: ${Object.entries(m.skipped).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}${r.boardSports?.written ? '' : '; ⚠ not stored this run'}`,
          ),
        ],
      }),
    )
    return { ran: true, result }
  } catch (err) {
    const reason = err instanceof Error ? err.message.slice(0, 240) : String(err).slice(0, 240)
    console.error('[recompute-allfantasy-adp] trade market rebuild failed:', reason)
    return { ran: false, reason: `failed: ${reason}` }
  }
}

/*
 * MLB / NBA / NHL dynasty values. Only the bare (NFL) fire was scheduled, so the dynasty War Room had
 * no value data for any other sport. The scheduled entry is now `?sport=NFL,MLB,NBA,NHL` — the SAME
 * cron slot, recomputing one sport at a time — rather than a new entry, because main already sits
 * at the 60-cron ceiling `scripts/cron-budget-check.mjs` enforces. NFL runs first and keeps its
 * reference-capture step, so the NFL work is unchanged.
 *
 * A multi-sport fire records a heartbeat carrying each sport's errors (a table probe cannot say
 * WHICH sport wrote nothing). The name is a literal so grep finds it. A single-sport `?sport=X`
 * or bare call is unchanged and records nothing.
 */
const MULTISPORT_HEARTBEAT_JOB = 'cron-recompute-allfantasy-adp-multisport'

/** Telemetry must never turn a finished recompute into a 500. */
async function recordHeartbeat(...args: Parameters<typeof recordSyncJobRun>): Promise<void> {
  try {
    await recordSyncJobRun(...args)
  } catch (err) {
    console.warn('[recompute-allfantasy-adp] heartbeat not recorded:', err instanceof Error ? err.message : String(err))
  }
}

/**
 * NOTE: `requireCronAuth` resolves `preferredSecretEnv ?? LEAGUE_CRON_SECRET ?? CRON_SECRET`.
 * Vercel Cron presents `Authorization: Bearer $CRON_SECRET`, so a BARE call checks
 * LEAGUE_CRON_SECRET first and 401s whenever that variable is set to anything else — which is
 * what happened in production the moment #284 made these routes reachable again (404 -> 401,
 * measured 2026-07-20 00:01 UTC). Naming CRON_SECRET explicitly is what `keeper/session` and
 * `weather/refresh-cron` already do, and those are the crons that were returning 200.
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function handle(req: NextRequest) {
  // Vitest passes a standard `Request` (no `nextUrl`); production uses `NextRequest` — both expose `url`.
  const url = new URL(req.url)
  const includeTest = url.searchParams.get('includeTest') === 'true'
  const dryRun = url.searchParams.get('dryRun') === 'true'
  const sportParam = url.searchParams.get('sport')
  const seasonParam = url.searchParams.get('season')
  /*
   * Ops kill switch for the imported-draft pass (lib/adp/draftFactSamples.ts). Default ON - those
   * facts are the largest body of real picks we hold and reached nothing before. `?includeImported=false`
   * turns them off WITHOUT A DEPLOY if the pass ever misbehaves in production; the CLI has the same
   * control, but the CLI is not what runs at 09:00.
   */
  const includeImported = url.searchParams.get('includeImported') !== 'false'

  const sports = (sportParam ? sportParam.toUpperCase() : 'NFL')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const season = seasonParam?.trim() ? seasonParam.trim() : null

  const refs = { includeTest, dryRun, includeReferences: url.searchParams.get('includeReferences') !== 'false' }
  const includeTradeMarket = url.searchParams.get('includeTradeMarket') !== 'false'
  if (sports.length > 1) return handleMultiSport({ sports, season, includeImported, includeTradeMarket, ...refs })
  const sport = sports[0] ?? 'NFL'

  try {
    const { report, references, referenceErrors } = await recomputeOne({ sport, season, includeImported, ...refs })
    const hasErrors = report.errors.length > 0 || referenceErrors
    const status = hasErrors ? 207 : 200

    return NextResponse.json({ ok: !hasErrors, report, references, referenceErrors }, { status })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}

type RunArgs = {
  season: string | null
  includeTest: boolean
  dryRun: boolean
  includeImported: boolean
  includeReferences: boolean
}

async function recomputeOne(args: RunArgs & { sport: string }) {
  const report = await recomputeAllFantasyAdp({
    sport: args.sport,
    season: args.season,
    draftMode: 'real',
    includeTest: args.includeTest,
    apply: !args.dryRun,
    includeImportedDrafts: args.includeImported,
  })

  let references: unknown = null
  let referenceErrors = false
  if (args.sport === 'NFL' && !args.includeTest && !args.dryRun && args.includeReferences) {
    try {
      const date = new Date(Date.now() - 86400000).toISOString().slice(0,10)
      const market = await syncMarketReferences(date, true)
      const providerAdp = await captureProviderAdp(true)
      references = { market, cached: await captureCachedReferences(true), providerAdp }
      referenceErrors = market.failed > 0 || providerAdp.unavailable
    } catch { referenceErrors = true }
  }
  return { report, references, referenceErrors }
}

type MultiSportProgress = {
  reports: Record<string, unknown>
  errors: string[]
  failed: number
  tradeMarket: Awaited<ReturnType<typeof rebuildTradeMarket>> | { ran: 'pending'; reason: string } | null
}

/*
 * The fire has grown to 256-300 s and the edge cuts at 300 s: this call answered 502 or timed out on 10 of the 17
 * days to 2026-12-31. The guard bounds the RESPONSE only. The work is not told to stop: it ran on after a 502 as
 * well, there is no later fire today to finish it, and each part keeps its own `sync_job_runs` row, which is where a
 * rebuild that fails after the answer shows up.
 */
async function handleMultiSport(args: RunArgs & { sports: string[]; includeTradeMarket: boolean }) {
  const progress: MultiSportProgress = { reports: {}, errors: [], failed: 0, tradeMarket: null }
  const { overran } = await respondBeforeEdge(
    () => runMultiSport(args, progress),
    () => undefined,
    CRON_HARD_RESPONSE_MS,
    'recompute-allfantasy-adp',
  )

  const { reports, errors, failed } = progress
  const stillRunning = overran ? args.sports.filter((s) => !(s in reports)) : []
  const settledNothing = stillRunning.length === args.sports.length
  const tradeMarket: MultiSportProgress['tradeMarket'] =
    overran && stillRunning.length === 0 && progress.tradeMarket == null
      ? { ran: 'pending', reason: `still running when the response was due; see ${TRADE_MARKET_JOB} in sync_job_runs` }
      : progress.tradeMarket
  const status = settledNothing || failed === args.sports.length ? 500 : errors.length > 0 ? 207 : 200
  return NextResponse.json(
    {
      ok: errors.length === 0 && !settledNothing,
      reports,
      tradeMarket,
      stillRunning: stillRunning.length ? stillRunning : undefined,
    },
    { status },
  )
}

/** One sport at a time, so one sport throwing still lets the others recompute. */
async function runMultiSport(
  args: RunArgs & { sports: string[]; includeTradeMarket: boolean },
  progress: MultiSportProgress,
): Promise<void> {
  const startedAt = Date.now()
  const { reports, errors } = progress
  let rowsWritten = 0
  for (const sport of args.sports) {
    try {
      const run = await recomputeOne({ ...args, sport })
      reports[sport] = { report: run.report, references: run.references, referenceErrors: run.referenceErrors }
      rowsWritten += run.report.snapshotsWritten
      errors.push(...run.report.errors.map((e) => `${sport}: ${e}`.slice(0, 240)))
      if (run.referenceErrors) errors.push(`${sport}: reference capture failed`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      reports[sport] = { error: message }
      errors.push(`${sport}: ${message}`.slice(0, 240))
      progress.failed++
    }
  }
  // Manual runs (dry runs, test-draft runs) must not refresh the scheduled heartbeat. A failing
  // fire still records one: it ran, and losing that would read as "never scheduled".
  if (!args.dryRun && !args.includeTest) {
    await recordHeartbeat(
      { jobName: MULTISPORT_HEARTBEAT_JOB, jobScope: args.sports.join(','), trigger: 'cron' },
      { rowsWritten, errors },
      Date.now() - startedAt,
    )
  }
  /*
   * The trade market rebuild — scheduled fires only (never a dry or test-draft run), and it does not
   * touch `status`: its outcome lives in its own heartbeat and in `tradeMarket` below.
   */
  if (args.dryRun || args.includeTest || !args.includeTradeMarket) return
  // How the fire splits between the sports and the rebuild: the number to read before making either faster.
  const sportsMs = Date.now() - startedAt
  progress.tradeMarket = await rebuildTradeMarket(startedAt)
  console.log(`[recompute-allfantasy-adp] sports ${sportsMs}ms, trade market ${Date.now() - startedAt - sportsMs}ms`)
}

export async function GET(req: NextRequest) {
  if (!requireCronAuth(req, 'CRON_SECRET')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return handle(req)
}

export async function POST(req: NextRequest) {
  if (!requireCronAuth(req, 'CRON_SECRET')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return handle(req)
}
