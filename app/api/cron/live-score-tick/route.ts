/**
 * GET /api/cron/live-score-tick — scheduled live-scoring tick (G11 Phase 3b).
 *
 * Drives the reusable live-scoring orchestrator for every active redraft season via
 * the real NFL provider: poll only active games, persist only changed stat lines,
 * rescore only affected matchups/standings, broadcast only affected entities over
 * SSE. Cron-auth protected + instrumented (SyncJobRun). Idempotent — an unchanged
 * poll does no writes. The 5-minute full score-sync remains as a reconciliation/
 * correction fallback.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { requireCronAuth } from '@/app/api/cron/_auth'
import { prisma } from '@/lib/prisma'
import { withSyncJobRun } from '@/lib/production-health/syncJobRunTelemetry'
import { runLiveScoringForActiveSeasons } from '@/server/services/liveScoring/liveScoreRunner'
import { RollingInsightsLiveProvider } from '@/lib/live/rollingInsightsLiveProvider'
import { anyGameInProgress, runPollLoop, createCadenceGate, LIVE_POLL_INTERVAL_MS, PBP_POLL_INTERVAL_MS, POLL_BUDGET_MS } from '@/lib/live/gamedayPoller'
import { refreshNbaCupLive } from '@/lib/playoffs/nbaCupLiveTick'
import { refreshPlayByPlayFeed } from '@/lib/live/playByPlayFeed'
import { refreshLiveSleeperPoints, LIVE_POINTS_INTERVAL_MS } from '@/lib/live/liveSleeperPointsSync'
import { runGrokTdClipPilot } from '@/lib/live/grokTdClipPilot'
import { resolveDailyLiveSports, runDailySportLiveTick } from '@/lib/live/dailySportLiveTick'
import { createRunBudget } from '@/lib/cron/runBudget'
import { captureDemoWeekFrame } from '@/lib/demo-league/weekTimelineCapture'
import { LIVE_FRAME_INTERVAL_MS } from '@/lib/demo-league/weekTimeline'

/**
 * How often, inside one invocation's 10-second loop, the daily-sport tick is even ASKED. The real
 * cadence (default 3 min) is persisted per sport in the DB; this only stops the loop re-reading
 * that state six times a minute.
 */
const DAILY_LIVE_CHECK_MS = 60_000

/**
 * ⚠ ONE PASS MAY HOLD THE LOOP FOR AT MOST THIS LONG. `tickOnce` is sequential and the worker is
 * one JavaScript thread, so a daily-sport pass rescoring many leagues would otherwise delay the
 * next NFL tick on a Sunday with MLB on. Seasons not reached are reconciled by the 5-minute
 * `/api/redraft/score-sync` anyway; this only bounds how much of the live loop they may take.
 */
const DAILY_LIVE_PASS_BUDGET_MS = 30_000

/**
 * The league-points pass may run for its own 30s budget plus the slate digest and outlook re-runs
 * that ride it. It only starts when at least this much of the invocation's poll budget is left.
 */
const POINTS_PASS_RESERVE_MS = 35_000

/**
 * The demo-week recording (lib/demo-league/weekTimelineCapture.ts) is one small read when it is
 * switched off, which is the default, and a handful of reads plus at most one Sleeper request (it
 * waits 10s for that at most) when an admin has switched it on. It only starts with this much of
 * the poll budget left, and like plays it must never take down scoring.
 */
const DEMO_FRAME_RESERVE_MS = 15_000

/** Telemetry shape for the daily-sport tick: statuses and counts only, never provider text beyond a scrubbed error. */
function summariseDailyLive(daily: Awaited<ReturnType<typeof runDailySportLiveTick>> | null) {
  if (!daily) return null
  return {
    sports: Object.fromEntries(
      Object.entries(daily.sports).map(([sport, o]) => [
        sport,
        { status: o?.status, dates: o?.dates, linesWritten: o?.linesWritten ?? 0, credential: o?.credential ?? null, error: o?.error ?? null },
      ]),
    ),
    seasonsRescored: daily.seasonsRescored,
    matchupsRecalculated: daily.matchupsRecalculated,
    rescoreErrors: daily.rescoreErrors,
  }
}

/**
 * Opt-in Rolling Insights live provider, PRESEASON ONLY.
 *
 * ⚠ OFF UNLESS `LIVE_PROVIDER_RI_PRESEASON=1`. This swaps the data source under a
 * live-scoring path that already works: the incumbent NflLiveStatsProvider reads
 * prisma.sportsGame, filled by import-scores from API-Sports. A silent default
 * change here would alter every active league's scoring with no way to attribute
 * a regression. The flag exists so the swap can be turned off in one env edit
 * rather than a redeploy.
 *
 * ⚠ AND THE PROVIDER ITSELF IS SCOPED TO PRESEASON, so even with the flag ON it
 * returns nothing for a regular-season game — belt and braces, because the flag
 * protects the rollout while the scope protects the users.
 *
 * What it buys: PLAYER-LEVEL live stats. The DB path carries team scores; RI's
 * live feed carries per-player box lines, which is what fantasy scoring needs.
 *
 * ⚠ Construction THROWS without ROLLING_INSIGHTS_RSC_TOKEN (CLIENT_SECRET2 is the
 * other-sports credential and 304s forever against NFL). Caught here so a missing
 * token degrades to the incumbent provider instead of failing the whole tick.
 */
function resolveLiveProvider() {
  /*
   * ⚠⚠ HARD-DISABLED PENDING AN ID CROSSWALK. Rolling Insights keys players by its
   * OWN numeric ids, which collide numerically with Sleeper ids while referring to
   * different people (RI 143 = Marcus Mariota; our sleeper:143 = John Carlson).
   * With this provider live, a QB's stats would be credited to a TE — silently,
   * with plausible numbers.
   *
   * The env flag alone is NOT sufficient protection: it is already set in
   * production. This second gate means the flag cannot cause harm even while on,
   * and it is removed only when the crosswalk lands and is coverage-asserted.
   */
  /*
   * Flipped true once scripts/build-ri-player-crosswalk.ts wrote 2,311 rows at
   * 94.9% coverage of active RI players, with the three ids that exposed the
   * original collision now resolving to the right humans (RI 8735 -> Ollie Gordon
   * II, previously Jairon McVea). The provider skips any RI player still
   * unmapped rather than passing the raw id through.
   */
  const ID_CROSSWALK_READY = true
  if (!ID_CROSSWALK_READY) {
    if (process.env.LIVE_PROVIDER_RI_PRESEASON === '1') {
      console.warn(
        '[live-score-tick] LIVE_PROVIDER_RI_PRESEASON is set but the RI provider is disabled: ' +
          'RI player ids are not Sleeper player ids and collide numerically. Using the incumbent provider.'
      )
    }
    return undefined
  }
  if (process.env.LIVE_PROVIDER_RI_PRESEASON !== '1') return undefined
  try {
    return new RollingInsightsLiveProvider({ scope: 'preseason' })
  } catch (err) {
    console.error('[live-score-tick] RI provider unavailable, falling back:', err)
    return undefined
  }
}

export const dynamic = 'force-dynamic'

/**
 * ⚠ RAISED FOR THE IN-INVOCATION POLL LOOP, AND IT MUST EXCEED POLL_BUDGET_MS.
 * INTEGRATION.md §4 asks for a 35s cadence on live data; Vercel cron granularity
 * is one minute, so a single invocation polls several times inside its own
 * lifetime instead of one invocation per poll. The loop budgets 105s against
 * this cron's 120s interval, leaving margin at both ends — under maxDuration so
 * the function is not killed mid-tick, and under the interval so invocation N
 * finishes before N+1 starts.
 */
export const maxDuration = 120

export async function GET(request: NextRequest) {
  // `requireCronAuth` resolves `preferredSecretEnv ?? LEAGUE_CRON_SECRET ?? CRON_SECRET`, and
  // LEAGUE_CRON_SECRET is set in production — so a BARE call compares Vercel's
  // `Authorization: Bearer $CRON_SECRET` against the wrong variable and 401s. This route is
  // scheduled `*/2` and was doing exactly that: 60 invocations / 60 x 401 in a 2h production
  // sample, never once running. Naming CRON_SECRET explicitly is the same fix as #289.
  if (!requireCronAuth(request, 'CRON_SECRET')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const provider = resolveLiveProvider()

    /*
     * One tick is exactly what this route used to do per invocation. The loop
     * repeats it at the live cadence while games are on, and stops after a
     * single pass when nothing is — so a quiet Tuesday costs what it always did
     * and a Sunday gets 35s coverage.
     */
    let loop: Awaited<ReturnType<typeof runPollLoop>> | null = null
    let pbp: Awaited<ReturnType<typeof refreshPlayByPlayFeed>> | null = null
    let points: Awaited<ReturnType<typeof refreshLiveSleeperPoints>> | null = null
    let clipPilot: Awaited<ReturnType<typeof runGrokTdClipPilot>> | null = null
    let daily: Awaited<ReturnType<typeof runDailySportLiveTick>> | null = null
    let cup: Awaited<ReturnType<typeof refreshNbaCupLive>> | null = null
    let demoFrame: Awaited<ReturnType<typeof captureDemoWeekFrame>> | null = null
    /*
     * NBA / NHL / MLB in-game scoring (Phase 3.3d); the flag can narrow or disable it.
     * Folded into this route rather than a new cron slot (cron-budget-check caps the list at 60),
     * and bounded by THIS invocation's poll budget so it can never push the tick past its 2-minute
     * interval. An explicit off value issues no query at all.
     */
    const dailySports = resolveDailyLiveSports()
    const dailyBudget = createRunBudget(POLL_BUDGET_MS)
    /*
     * ⚠ THE POLL BUDGET COUNTS FROM THE START OF THE INVOCATION, NOT FROM THE START OF THE LOOP.
     * The first tick runs before `runPollLoop` and is the heaviest one: every cadence gate is open,
     * so it carries the league-points pass (up to ~30s plus digests and outlooks) and the daily-sport
     * pass (up to 30s) as well as NFL scoring. When the loop then took its full 105s on top, a
     * game-night invocation ran 112-185s against a 120s interval and the dispatcher's 150s timeout
     * (measured 2026-10-23, NBA and TNF live): every start after an overrun was skipped, which is
     * a minute or more with no live updates. The loop gets what is left, and a heavy pass only
     * starts when its own budget still fits.
     */
    const invocationStartedAt = Date.now()
    const remainingMs = () => POLL_BUDGET_MS - (Date.now() - invocationStartedAt)

    const report = await withSyncJobRun(
      {
        jobName: 'cron-live-score-tick',
        trigger: 'cron',
        // Telemetry records WHICH provider ran, so a scoring anomaly can be
        // attributed to the swap rather than guessed at.
        provider: provider ? 'rolling_insights_preseason' : 'sleeper',
        sport: 'NFL',
      },
      async () => {
        /*
         * Scores and plays are polled in the SAME tick, at the same 35s cadence
         * INTEGRATION.md §4 specifies for both. They are separate endpoints —
         * /live returns the whole slate in one call, /play-by-play needs a
         * game_id each — so a Sunday is 1 + N calls per cycle. The vendor has
         * confirmed no quota (GAPS N-03), and this is the ~85% of call volume
         * that estimate was about.
         *
         * ⚠ PLAYS MUST NEVER TAKE DOWN SCORING. The feed is a retention feature;
         * the score is the product. If play-by-play throws, the tick still
         * returns the scoring result and the loop keeps going.
         */
        /*
         * ⚠ PLAYS RUN ON THEIR OWN CLOCK, NOT ONCE PER TICK. The loop now ticks
         * at the live cadence, which is faster than the play-by-play cadence on
         * purpose: `/live` is one call for the whole slate, `/play-by-play` is
         * one call PER LIVE GAME. Refreshing plays on every tick would multiply
         * the expensive endpoint by the cheap one's frequency — on a 13-game
         * Sunday that is 13 extra requests every 10 seconds, for plays the
         * contract says arrive every 35.
         */
        const pbpDue = createCadenceGate(PBP_POLL_INTERVAL_MS)
        /*
         * League points on their own, slower clock: one Sleeper matchup call per
         * league per pass, so it runs every two minutes rather than every tick. It
         * gates itself on a game being in progress, and like plays it must never
         * take down scoring.
         */
        const pointsDue = createCadenceGate(LIVE_POINTS_INTERVAL_MS)
        /*
         * PILOT (off unless GROK_TD_CLIP_PILOT=1): Grok X-search for touchdown
         * clips, logged only — see lib/live/grokTdClipPilot.ts. Started BESIDE the
         * scoring loop, not inside it, because one search takes seconds and the
         * loop's cadence is the product. It reads the play feed as it stood at the
         * start of this invocation, which is fine: a play is not due for five
         * minutes anyway. Bounded by the loop's own budget and never thrown.
         */
        const clipPilotRun = runGrokTdClipPilot({ deadline: Date.now() + POLL_BUDGET_MS }).catch((err) => {
          console.error('[live-score-tick] clip pilot failed:', err instanceof Error ? err.message : err)
          return null
        })
        const dailyDue = createCadenceGate(DAILY_LIVE_CHECK_MS)
        const cupDue = createCadenceGate(30_000)
        /* Once per invocation in practice: the gate equals the cron interval, and its first call always opens. */
        const demoFrameDue = createCadenceGate(LIVE_FRAME_INTERVAL_MS)
        const tickOnce = async () => {
          const scored = await runLiveScoringForActiveSeasons(prisma, provider ? { provider } : {})
          // At most two date-level scoreboard reads; no per-pool provider fan-out.
          if (remainingMs() >= 20_000 && cupDue()) cup = await refreshNbaCupLive().catch(() => ({ activeGames: cup?.activeGames ?? 0, providerFailures: 1, skipped: "sync-failed" }))
          if (pbpDue()) pbp = await refreshPlayByPlayFeed().catch(() => pbp)
          if (remainingMs() >= POINTS_PASS_RESERVE_MS && pointsDue()) points = await refreshLiveSleeperPoints().catch(() => points)
          // AFTER the points pass, so a recorded moment holds the points this tick just wrote.
          if (remainingMs() >= DEMO_FRAME_RESERVE_MS && demoFrameDue()) demoFrame = await captureDemoWeekFrame().catch(() => demoFrame)
          // ⚠ LIKE PLAYS, THE DAILY SPORTS MUST NEVER TAKE DOWN NFL SCORING.
          if (dailySports.length > 0 && !dailyBudget.exhausted() && remainingMs() >= DAILY_LIVE_PASS_BUDGET_MS && dailyDue()) {
            const pass = createRunBudget(DAILY_LIVE_PASS_BUDGET_MS)
            daily = await runDailySportLiveTick({
              sports: dailySports,
              shouldStop: () => dailyBudget.exhausted() || pass.exhausted(),
            }).catch((err) => {
              console.error('[live-score-tick] daily-sport tick failed:', err instanceof Error ? err.name : 'error')
              return daily
            })
          }
          return scored
        }
        let last = await tickOnce()
        loop = await runPollLoop(async () => {
          last = await tickOnce()
        }, { budgetMs: Math.max(0, remainingMs()), isActive: async () => Boolean(cup?.activeGames) || await anyGameInProgress() })
        clipPilot = await clipPilotRun
        return last
      },
      (r) => ({
        rowsRead: r.ticked,
        rowsUpdated: r.summaries.reduce((s, x) => s + x.affectedMatchups, 0),
        status: 'success',
        metadata: {
          seasonsTicked: r.ticked,
          seasonsPolled: r.polled,
          /* Which slate each season actually polled, and whether the schedule or
             the calendar decided it. A preseason tick persists nothing by design,
             so "0 rows updated" is only correct if this says 'pre'. */
          slates: r.summaries.map((x) => ({
            seasonId: x.seasonId,
            week: x.week,
            seasonType: x.seasonType,
            slateSource: x.slateSource,
          })),
          liveProvider: provider ? 'rolling_insights_preseason' : 'sleeper',
          /* Recorded so a quiet Sunday can be told apart from a broken loop:
             ticks=1 with 'no-active-games' is correct on a Tuesday and a bug at
             4pm on a Sunday. */
          pollTicks: loop?.ticks ?? 1,
          pollStoppedBecause: loop?.stoppedBecause ?? 'no-active-games',
          pollElapsedMs: loop?.elapsedMs ?? 0,
          pollIntervalMs: LIVE_POLL_INTERVAL_MS,
          pbpIntervalMs: PBP_POLL_INTERVAL_MS,
          pollBudgetMs: POLL_BUDGET_MS,
          /* Wall time of the whole invocation, first tick included; the loop's own elapsed is pollElapsedMs. */
          invocationElapsedMs: Date.now() - invocationStartedAt,
          /* `pbpSkipped: 'no-token'` is a configuration problem; 'no-live-games'
             is a Tuesday. Distinguishing them in telemetry is the difference
             between an alert and a shrug. */
          pbpGamesPolled: pbp?.gamesPolled ?? 0,
          pbpNewEvents: pbp?.newEvents ?? 0,
          pbpSkipped: pbp?.skipped ?? null,
          /* 'no-live-games' on a Tuesday is correct; 'no-leagues' on a Sunday means no
             claimed Sleeper league for the season, which is worth seeing in telemetry. */
          pointsLeaguesSynced: points?.leaguesSynced ?? 0,
          pointsScoresUpserted: points?.scoresUpserted ?? 0,
          pointsErrors: points?.errors ?? 0,
          /* Slate summaries handed to the notification engine this tick (lib/live/slateDigest.ts).
             Zero on almost every tick: one batch per slate, once it has closed and settled. */
          pointsSlateDigests: points?.slateDigests ?? 0,
          /* Season Outlook runs redone because this tick moved their league's board. */
          pointsOutlooksRerun: points?.outlooksRerun ?? 0,
          pointsSkipped: points?.skipped ?? null,
          /* The Grok clip pilot. 'disabled' is the default and says nothing is
             being spent; the searched/found pair is the pilot's running tally. */
          clipPilotSkipped: clipPilot?.skipped ?? null,
          clipPilotSearched: clipPilot?.searched ?? 0,
          clipPilotFound: clipPilot?.found ?? 0,
          clipPilotErrors: clipPilot?.errors ?? 0,
          /* NBA/NHL/MLB in-game scoring, plus NCAAF/NCAAB box lines (written, not scored). `dailyLiveEnabled: []` means the flag
             is off; per-sport status tells a quiet night ('no-live-games') from a stuck feed. */
          dailyLiveEnabled: dailySports,
          dailyLive: summariseDailyLive(daily),
          nbaCupLive: cup,
          /* The demo-week recording. 'off' is the default and costs one read; 'saved' / 'unchanged'
             say it looked, and 'error' is worth an alert only while an admin has it switched on. */
          demoFrame: demoFrame?.status ?? null,
          demoFrameWeek: demoFrame?.week ?? null,
          demoFrameRefreshed: demoFrame?.refreshed ?? false,
        },
      }),
    )
    return NextResponse.json({ ok: true, ...report, ranAt: new Date().toISOString() })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'live-score-tick failed' },
      { status: 500 },
    )
  }
}

export async function POST(request: NextRequest) {
  return GET(request)
}
