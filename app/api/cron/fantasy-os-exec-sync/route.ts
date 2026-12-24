import { NextResponse, type NextRequest } from 'next/server'
import { requireCronAuth } from '@/app/api/cron/_auth'
import { resolveCadence } from '@/lib/import-os/season'
import { syncTradeStarts } from '@/lib/sports-data/tradeStartsSync'
import { syncFantasyProsRankings } from '@/lib/sports-data/fantasyProsRankingsSync'
import {
  runDueLeagues,
  runExternalMatchupParity,
  runFantraxMatchupParity,
  runFleaflickerMatchupParity,
  runMflMatchupParity,
} from '@/lib/import-os/collector'
import { materializeSleeperDraftSessions } from '@/lib/sleeper/sync/materializeSleeperDraftSessions'
import { refreshRedraftRosterPlayersAfterSync } from '@/lib/import-os/collector/refreshRedraftRosterPlayersAfterSync'
import { alignFantraxSeasonCalendars } from '@/lib/league-import/fantrax/fantraxSeasonCalendar'
import { recordSyncJobRun, withSyncJobRun } from '@/lib/production-health/syncJobRunTelemetry'
import { syncFailureWarnings } from '@/lib/import-os/collector/syncFailureWarnings'
import { fullLaneSliceSize } from '@/lib/import-os/collector/enumerate'

/**
 * 🛑 THIS HEARTBEAT RECORDED NOTHING, SO "GATED OFF" AND "NEVER FIRED" WERE THE SAME.
 *
 * The route returned JSON and wrote no `SyncJobRun`, so no surface could tell
 * whether it had run — and because the disabled path still answers 200, a cron
 * that had been switched off for weeks looked exactly like a healthy one. Admin
 * health could only report the flag, never the effect.
 *
 * Both paths now record a run, including the gated one. A gated heartbeat that
 * writes nothing is the single most important row here: it is the state that is
 * otherwise invisible.
 */
const JOB = 'cron-fantasy-os-exec-sync'

/** The old fixed per-provider limit, kept as the floor of the adaptive slice. */
const MIN_LEAGUES_PER_PROVIDER = 25
/**
 * No new league starts after this much of a tick. Leagues not started keep their old attempt
 * time, so they lead the next tick (reported as `deferred`).
 *
 * ⚠ SIZED FOR THE SCHEDULER'S 300s CLIENT CUT, which Railway does not enforce for us
 * (`maxDuration` is a Vercel directive). Measured p50 is ~2s a league, so a league started at
 * the last instant normally ends seconds later, and the bounded enrichment passes after the sync
 * (roster refresh 60s, parity) fit in what is left.
 */
const START_BUDGET_MS = 120_000

/**
 * Fantasy OS — season-aware read-model refresh heartbeat, all providers (durable cron entrypoint).
 *
 * Deploy this on a FREQUENT fixed schedule (every 30 min, per cron-schedule.json). Each invocation enumerates
 * the canonical imported leagues of every syncable provider and refreshes only the ones DUE for their
 * season-aware cadence
 * (10 min in season / 4h offseason) — the fixed heartbeat runs often, but the per-league scheduler
 * decides due-ness, so refreshes never depend on a customer page view and the provider is never hammered.
 *
 * The live collector (rate-limited Sleeper fetch → normalize → idempotent canonical upsert, driven by
 * `runSync` with a Prisma-backed SyncStore + the leased AutomationLock) is gated behind
 * `FANTASY_OS_EXEC_SYNC_LIVE === 'true'`, so deploying this heartbeat is safe and does nothing until the
 * collector is explicitly enabled in an approved environment. Read-only against Sleeper.
 *
 * Mutable roster and transaction scopes have their own bounded five-minute lane folded into
 * the existing notification relay heartbeat; its separate run key means it never postpones
 * this complete league-state/history pass. The dedicated route remains available for operations.
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// ⚠ 300s AND THE CADENCE ARE ONE DECISION, NOT TWO, AND TWO SEPARATE TESTS SAY SO.
//
// `cron-fast-tier-timeouts` requires any fast-tier job declaring 300s to run no more often
// than every 15 minutes — a job allowed to run five minutes must not be re-fired inside its
// own worst case. `cron-fast-tier-phase-stagger` is stricter and more specific: it encodes
// the 2026-09-03 production incident, in which this route is named as one of FIVE
// every-30-minute jobs that must stay phase-separated.
//
// This sat at every-10-minutes and failed both — the only one of the five 300s jobs under
// the line (the others run every 15, 30, 30 and 30 minutes). Every-30-minutes is what the
// header above always said, what the stagger test counts on, and what the per-league
// due-ness cadence (~30 min in season) already is; every-15 satisfies the timeout test
// alone and leaves the stagger test red.
//
// Fixed by widening the cadence rather than trimming the budget: nothing measures how long
// this sync actually needs, and truncating it mid-run is the worse failure. If you tighten
// this schedule, lower `maxDuration` in the same change — both tests will say so.
//
// ⚠ LINE COMMENTS, DELIBERATELY. A cron expression written literally in a BLOCK comment
// ends it: the star-slash in "*/30" is the close-comment token, so everything below turns
// into syntax errors. Caught here by `npm run typecheck` reporting 48 errors against a
// 143-error baseline — a count BELOW the baseline meant a file had stopped parsing, not
// that anything got better.
export const maxDuration = 300

export async function GET(req: NextRequest) {
  // NOTE: name CRON_SECRET explicitly — a bare requireCronAuth checks LEAGUE_CRON_SECRET first and 401s
  // whenever that is set to something else (the #284/#289 production regression).
  if (!requireCronAuth(req, 'CRON_SECRET')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const now = new Date()
  const { state: seasonState, cadenceMinutes, warning } = resolveCadence({ sport: 'nfl', provider: 'sleeper', now })
  const heartbeat = {
    provider: 'sleeper' as const,
    seasonState,
    cadenceMinutes,
    ...(warning ? { warning } : {}),
  }

  const liveEnabled = process.env.FANTASY_OS_EXEC_SYNC_LIVE === 'true'
  if (!liveEnabled) {
    // Safe default: the heartbeat records the season decision but does not touch the provider.
    /*
     * ⚠ RECORDED, NOT SKIPPED — AND `enabled` IS WHY.
     *
     * A gated run and a run that found no work are otherwise the same row: zero
     * read, zero written, status success. Those are opposite situations — one
     * means the feature is switched off, the other means every league is already
     * fresh — and without this field a freshness monitor reports a permanently
     * disabled job as a permanently healthy one. Same reasoning, and the same
     * field name, as `cron-commissioner-workspace-refresh`.
     *
     * `status` stays `success` on purpose: the heartbeat did exactly what it is
     * configured to do. Being switched off is not a failure, and marking it one
     * would train whoever watches this to ignore the signal.
     */
    await recordSyncJobRun(
      { jobName: JOB, provider: 'sleeper', trigger: 'cron' },
      {
        status: 'success',
        rowsRead: 0,
        rowsWritten: 0,
        metadata: {
          enabled: false,
          seasonState,
          cadenceMinutes,
          reason: 'FANTASY_OS_EXEC_SYNC_LIVE is not "true"',
        },
      },
      0,
    )
    return NextResponse.json({
      ...heartbeat,
      executed: false,
      reason: 'live sync disabled (set FANTASY_OS_EXEC_SYNC_LIVE=true to enable the rate-limited collector)',
    })
  }

  // Optional operational bounds via query string (?limit=, ?concurrency=) for large portfolios.
  const url = new URL(req.url)
  const limitRaw = Number(url.searchParams.get('limit'))
  const concRaw = Number(url.searchParams.get('concurrency'))
  /*
   * ⚠ `limit` IS NOW PER PROVIDER, NOT A TOTAL, and it needs a default it never had.
   *
   * While this was Sleeper-only, no default meant "every Sleeper league", which was fine.
   * Across six providers an unbounded enumeration would fan out a full normalized read for
   * every imported league on the platform inside one 300s invocation — the collector's own
   * per-league due-check keeps most of them cheap, but the first tick after a quiet period has
   * no such protection. A per-provider ceiling bounds the worst case without starving anyone,
   * because the cadence check rotates which leagues are due across heartbeats.
   */
  /*
   * ⚠ WITHOUT `?limit=` THE SLICE IS SIZED TO THE PORTFOLIO — see `fullLaneSliceSize`. A fixed 25
   * capped freshness at 1,200 leagues per provider per day however many leagues users imported.
   */
  const limit: number | ((eligible: number) => number) =
    Number.isFinite(limitRaw) && limitRaw > 0
      ? Math.floor(limitRaw)
      : (eligible) => fullLaneSliceSize({ eligibleForProvider: eligible, minPerProvider: MIN_LEAGUES_PER_PROVIDER })
  const concurrency = Number.isFinite(concRaw) && concRaw > 0 ? Math.min(Math.floor(concRaw), 8) : undefined
  /*
   * ⚠ RAISED FROM 3, WHICH WAS A HARD CEILING ON FRESHNESS NOBODY HAD COSTED.
   *
   * Three leagues per 30-minute tick is SIX PER HOUR, platform-wide — not per user. The
   * seventh non-Sleeper league on the platform could not meet an hourly freshness bar no
   * matter how often this cron fired, and raising the cron frequency would not have moved it.
   *
   * Still bounded, because these are full provider reads and this invocation has 300s: the
   * parity collectors keep their own 6h per-league TTL, so this number caps a burst rather
   * than setting a rate. Overridable per run for ops.
   */
  const parityRaw = Number(url.searchParams.get('parityLeagues'))
  const parityLeagues =
    Number.isFinite(parityRaw) && parityRaw > 0 ? Math.min(Math.floor(parityRaw), 50) : 10
  /* Leagues whose redraft rows are refreshed after the sync, per tick. Overridable for ops. */
  const rosterRaw = Number(url.searchParams.get('rosterLeagues'))
  const rosterLeagues =
    Number.isFinite(rosterRaw) && rosterRaw > 0 ? Math.min(Math.floor(rosterRaw), 50) : 10

  try {
    /*
     * The executing path records through `withSyncJobRun` rather than the one-shot
     * recorder used by the gated path above, because this one can DIE MID-RUN.
     *
     * It writes a row at start and finishes it, so a heartbeat killed partway
     * through leaves a visible stuck `running` row that the reaper sweeps — and a
     * stuck row is a finding. A one-shot recorder at the end would leave no row at
     * all, which reads as "never fired": the exact confusion this whole change
     * exists to remove. The gated path cannot die mid-run, so the cheaper
     * recorder is honest there.
     */
    const payload = await withSyncJobRun(
      { jobName: JOB, provider: 'sleeper', trigger: 'cron' },
      async () => {
        /*
         * 🛑 THIS WAS `runDueSleeperLeagues`, AND THAT IS WHY ONLY ONE PLATFORM STAYED FRESH.
         *
         * ESPN, Yahoo and Fantrax got a weekly-matchup parity pass and nothing else — no league
         * state, no rosters, no standings — while MFL and Fleaflicker got nothing at all. Every
         * non-Sleeper league was a snapshot ageing from the moment it imported, which is a poor
         * foundation for an OS that reasons about what changed.
         */
        const tradeStartsPromise = syncTradeStarts(now).catch(() => null)
        const fantasyProsPromise = syncFantasyProsRankings(now).catch(() => null)
        const summary = await runDueLeagues({
          now,
          limit,
          concurrency,
          startDeadlineAt: Date.now() + START_BUDGET_MS,
        })

        /*
         * 🛑 A SYNC THAT CHANGES A ROSTER MUST CHANGE ITS REDRAFT ROWS TOO. Nothing followed a
         * rewritten `playerData` into `RedraftRosterPlayer`, so a player who left a team on the
         * platform stayed active on it here — 1,261 such rows measured 2026-09-13, 234 of them
         * double-rostered, which the waiver engine denies as "already rostered".
         *
         * Bounded and swallowed, same contract as the passes below: it is enrichment, and a slow
         * league must never fail the collector. Leagues past the bound are reported as `deferred`.
         */
        let redraftRosterPlayers: unknown = null
        try {
          redraftRosterPlayers = await refreshRedraftRosterPlayersAfterSync({
            results: summary.results ?? [],
            maxLeagues: rosterLeagues,
            budgetMs: 60_000,
          })
        } catch (rosterErr) {
          redraftRosterPlayers = {
            error: rosterErr instanceof Error ? rosterErr.message.slice(0, 160) : 'redraft roster refresh failed',
          }
        }

        // Imported Fantrax NBA, NHL and MLB seasons follow the period calendar the import stored. One read
        // from Postgres, no Fantrax call, and no write once a season agrees. Swallowed like the passes around it.
        let fantraxCalendars: unknown = null
        try {
          fantraxCalendars = await alignFantraxSeasonCalendars()
        } catch (calendarErr) {
          fantraxCalendars = {
            error: calendarErr instanceof Error ? calendarErr.message.slice(0, 160) : 'fantrax season calendar pass failed',
          }
        }

        // Psychological profiles were refreshed here after each sync until 2026-11-19, when the profile engine
        // was retired (re-score build item 10): its scores were labels about people, and every reader is gone.

        // Draft materialization rides the same heartbeat: a Sleeper league whose synced
        // status has reached pre_draft/drafting gets a DraftSession + sleeperDraftId here,
        // so the draft-tick mirror can populate its board without anyone visiting the page.
        // Bounded and swallowed — enrichment must never take down the collector it rides along with.
        let draftSessions: unknown = null
        try {
          draftSessions = await materializeSleeperDraftSessions({ maxLeagues: 25 })
        } catch (draftErr) {
          draftSessions = {
            error: draftErr instanceof Error ? draftErr.message.slice(0, 160) : 'draft session materialization failed',
          }
        }

        // ESPN/Yahoo weekly-matchup parity rides the same heartbeat. Sleeper
        // leagues get WeeklyMatchup rows from ensureMatchupsCached inside the
        // collector above; ESPN and Yahoo leagues had NO writer at all, so every
        // WeeklyMatchup-backed surface was empty for them. The parity collector
        // keeps its own 6h per-league cadence in SportsDataCache (full provider
        // reads are heavier than Sleeper's), tries each importing user's stored
        // credentials, and skips a league honestly when none work. Bounded and
        // swallowed — same contract as the draft materialization above.
        let externalMatchups: unknown = null
        try {
          externalMatchups = await runExternalMatchupParity({ now, maxLeagues: parityLeagues })
        } catch (externalErr) {
          externalMatchups = {
            error: externalErr instanceof Error ? externalErr.message.slice(0, 160) : 'external matchup parity failed',
          }
        }

        /*
         * 🛑 THE WRITER IS THE HALF THAT IS EASY TO SKIP AND FATAL TO SKIP. A
         * collector with no scheduled caller keeps its table empty in production
         * while every local test of it passes — the same failure `ingestCFBDStats`
         * shipped for months. Fantrax leagues had no WeeklyMatchup writer at all,
         * which is why their league home reports "we cannot tell which week this
         * league is in yet" and "no week has been scored yet".
         *
         * Bounded (one request per PLAYED period per league, three leagues a tick)
         * and swallowed, same contract as the collectors above.
         */
        let fantraxMatchups: unknown = null
        try {
          fantraxMatchups = await runFantraxMatchupParity({ now, maxLeagues: parityLeagues })
        } catch (fantraxErr) {
          fantraxMatchups = {
            error:
              fantraxErr instanceof Error
                ? fantraxErr.message.slice(0, 160)
                : 'fantrax matchup parity failed',
          }
        }

        /*
         * 🛑 AND THE SAME OMISSION HAPPENED AGAIN, ONE PROVIDER LATER. The comment
         * directly above names the trap in capitals, and `fleaflickerMatchupParity`
         * still shipped on 2026-09-11 with no scheduled caller — exported from the
         * collector index, covered by its own green unit tests, and never once run
         * in production. A guard that asserted the EXPORT existed passed the whole
         * time; nothing asserted this file called it. The test added alongside this
         * change asserts the call, not the export.
         *
         * ⚠ Fleaflicker's writer is the most conservative of the three: it writes
         * only games with `isFinalScore === true`, and Fleaflicker OMITS that key
         * rather than sending `false`, so an in-progress game is skipped by absence.
         * It also refuses a season it did not ask for — the API silently CLAMPS a
         * season past the league's last one and echoes back whatever you requested,
         * so a mismatch is treated as "skip this league", never as "write it".
         *
         * Bounded and swallowed, same contract as the collectors above.
         */
        let fleaflickerMatchups: unknown = null
        try {
          fleaflickerMatchups = await runFleaflickerMatchupParity({ now, maxLeagues: parityLeagues })
        } catch (fleaflickerErr) {
          fleaflickerMatchups = {
            error:
              fleaflickerErr instanceof Error
                ? fleaflickerErr.message.slice(0, 160)
                : 'fleaflicker matchup parity failed',
          }
        }
        /*
         * MFL, unwired for exactly the same reason and found by grepping for the
         * sibling rather than by anyone reporting it. The audit that caught
         * Fleaflicker did not mention MFL; `runMflMatchupParity` had the identical
         * shape — exported from the collector index, zero callers anywhere under
         * `app/` or `lib/`. Wiring one and not the other would have left the same
         * defect in the same file for the next audit to find.
         *
         * ⚠ Its rows carry the franchise id VERBATIM, zero-padded ("0001"), because
         * `String(Number(x))` turns that into "1" and never matches
         * `LeagueTeam.externalId` again. Nothing here should normalise it.
         */
        let mflMatchups: unknown = null
        try {
          mflMatchups = await runMflMatchupParity({ now, maxLeagues: parityLeagues })
        } catch (mflErr) {
          mflMatchups = {
            error: mflErr instanceof Error ? mflErr.message.slice(0, 160) : 'mfl matchup parity failed',
          }
        }
        /*
         * Capacity check (work order 2026-12-12 §4.6): one read of the sync-state table after the run,
         * emailing the owner when on-time syncs drop below 95% — at most once every 6 hours across
         * replicas (lib/import-os/syncCapacity.ts). Bounded and swallowed, like the passes above.
         */
        let capacity: unknown = null
        try {
          const { checkSyncCapacityAndAlert } = await import('@/lib/import-os/syncCapacity')
          // 15s at most: a slow or unreachable database must not stretch the heartbeat it rides on.
          capacity = await Promise.race([
            checkSyncCapacityAndAlert(new Date()),
            new Promise<{ error: string }>((resolve) => setTimeout(() => resolve({ error: 'sync capacity check timed out' }), 15_000).unref?.()),
          ])
        } catch (capacityErr) {
          capacity = {
            error: capacityErr instanceof Error ? capacityErr.message.slice(0, 160) : 'sync capacity check failed',
          }
        }
        // Evaluate only completed imports after provider matchup reconciliation.
        const playoffNotices = summary.completed && summary.results?.length
          ? await import('@/lib/decision-os/playoff-push/importAlerts')
              .then(m=>m.importAlerts(summary.results)).catch(()=>({ sent:0, failed:1 }))
          : { sent:0, failed:0 }
        return {
          playoffNotices,
          summary,
          capacity,
          redraftRosterPlayers,
          fantraxCalendars,
          tradeStarts: await tradeStartsPromise,
          fantasyPros: await fantasyProsPromise,
          draftSessions,
          externalMatchups,
          fantraxMatchups,
          fleaflickerMatchups,
          mflMatchups,
        }
      },
      (r) => ({
        rowsRead: r.summary.enumerated,
        rowsWritten: r.summary.completed,
        rowsSkipped: r.summary.notDue + r.summary.locked,
        /*
         * `partial` when any league failed. The heartbeat itself succeeded — it
         * ran and reported — but recording that as plain success would hide a
         * provider outage affecting a subset of leagues behind a green row.
         */
        status: r.summary.failed > 0 || r.summary.errored > 0 ? ('partial' as const) : ('success' as const),
        warnings: syncFailureWarnings(r.summary),
        metadata: {
          enabled: true,
          seasonState,
          cadenceMinutes,
          enumerated: r.summary.enumerated,
          executed: r.summary.executed,
          completed: r.summary.completed,
          partial: r.summary.partial,
          failed: r.summary.failed,
          errored: r.summary.errored,
          locked: r.summary.locked,
          notDue: r.summary.notDue,
          deferred: r.summary.deferred,
          /*
           * The post-sync redraft roster refresh, recorded in FULL. Until this, its result reached only
           * the HTTP response, which the scheduler truncates to 400 characters — so on 2026-09-13 a run
           * that changed ~40 leagues and dropped nothing could not say whether the pass ran at all.
           */
          redraftRosterPlayers: r.redraftRosterPlayers,
          fantraxCalendars: r.fantraxCalendars,
        },
      }),
    )

    return NextResponse.json({
      ...heartbeat,
      executed: true,
      ...payload,
    })
  } catch (err) {
    return NextResponse.json(
      { ...heartbeat, executed: false, error: err instanceof Error ? err.message : 'sync failed' },
      { status: 500 },
    )
  }
}
