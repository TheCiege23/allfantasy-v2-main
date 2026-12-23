/**
 * The job that records a demo week: one look at the source league per call, saved when it changed.
 *
 * Runs on the WORKER, as one step of the live tick (`/api/cron/live-score-tick`), and nowhere else.
 * It does nothing at all unless an admin has switched recording on (`weekTimelineStore.ts`).
 *
 * How often it really looks:
 *   - while NFL games are on, or within their stat-correction window: every call (the tick holds
 *     that to once every two minutes);
 *   - otherwise once every half hour, which is enough to see a lineup or a waiver pickup change.
 * And a moment is only STORED when it differs from the last one stored.
 *
 * ⚠ THE ONE PLACE THE DEMO ASKS FOR A REFRESH. The live tick refreshes Sleeper points for a
 * rotating slice of leagues, which reaches any one league about once an hour (1,021 leagues, 40 a
 * pass, measured 2026-12-20). A replay with hourly steps is not a replay, so while games are on
 * this refreshes the demo league's own week first: one Sleeper matchup request per call, through
 * the same writer the tick and the league sync already use. The demo's request paths still call
 * no provider, and this module must never be imported from one.
 *
 * It never throws and never logs a payload: a recording failure must not cost a live score.
 */
import 'server-only'
import { prisma } from '@/lib/prisma'
import { finishedWeekKey, loadFinishedNflWeeks } from '@/lib/core-app/finishedNflWeeks'
import { pointsRefreshGameIds } from '@/lib/live/pointsRefreshGames'
import { ingestSleeperPlayerScoresForWeek } from '@/lib/sleeper/sync/ingestSleeperPlayerScores'
import { getDemoSourceConfig } from './config'
import { loadDemoSource, resolvePlayers, type SourcePlayer, type SourceSnapshot } from './source'
import {
  BASE_REFRESH_MS,
  QUIET_FRAME_INTERVAL_MS,
  activeRecordingWeek,
  buildWeekFrame,
  framePlayerIds,
} from './weekTimeline'
import {
  basePayload,
  contentHash,
  getRecording,
  isRecordableLeague,
  latestPlayerDirectory,
  latestRow,
  loadWeekWindows,
  saveRow,
  stopRecording,
} from './weekTimelineStore'

/** How long a capture waits for the demo league's own refresh before reading what is already stored. */
const REFRESH_WAIT_MS = 10_000

export type CaptureStatus =
  | 'off' // recording is not switched on: the default, and one small read
  | 'not-due' // quiet time, and the last look was under half an hour ago
  | 'source-changed' // the demo now points at another league than the one being recorded
  | 'unsupported' // the source league is not a Sleeper NFL league
  | 'schedule-unknown' // the schedule has no kickoffs for the recorded weeks: do nothing, ask again
  | 'finished' // every week in the range is over: the recording switched itself off
  | 'unchanged' // looked, and nothing moved since the last stored moment
  | 'saved' // a new moment was stored
  | 'error'

export type CaptureResult = {
  status: CaptureStatus
  week: number | null
  /** Games were on, or within their correction window. */
  live: boolean
  /** The demo league's points were refreshed from Sleeper before reading. */
  refreshed: boolean
  /** A fresh league snapshot was stored with this moment. */
  baseSaved: boolean
}

export type CaptureDeps = {
  liveGameIds: (now: Date) => Promise<string[]>
  refreshScores: (platformLeagueId: string, season: number, week: number) => Promise<unknown>
  weekFinal: (season: number, week: number) => Promise<boolean>
  loadSource: (leagueId: string) => Promise<SourceSnapshot | null>
  resolvePlayers: (platform: string, sport: string, ids: string[]) => Promise<Map<string, SourcePlayer>>
}

const defaultDeps: CaptureDeps = {
  liveGameIds: pointsRefreshGameIds,
  refreshScores: ingestSleeperPlayerScoresForWeek,
  weekFinal: async (season, week) => (await loadFinishedNflWeeks([{ season, week }])).has(finishedWeekKey(season, week)),
  loadSource: loadDemoSource,
  resolvePlayers,
}

/**
 * When this process last looked during quiet time. In memory on purpose: with two worker replicas
 * the worst case is two looks per half hour, and an identical moment is never stored twice anyway.
 */
let lastQuietLookAt = 0

export function resetDemoFrameCadenceForTests(): void {
  lastQuietLookAt = 0
}

/** True when `work` settled within `ms`. The work is not cancelled; a slow refresh still lands for the next call. */
async function settledWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms)
  })
  try {
    return await Promise.race([work.then(() => true, () => false), timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function captureDemoWeekFrame(now: Date = new Date(), deps: CaptureDeps = defaultDeps): Promise<CaptureResult> {
  const out: CaptureResult = { status: 'off', week: null, live: false, refreshed: false, baseSaved: false }
  try {
    const rec = await getRecording()
    if (!rec) return out

    out.live = (await deps.liveGameIds(now).catch(() => [] as string[])).length > 0
    if (!out.live) {
      if (now.getTime() - lastQuietLookAt < QUIET_FRAME_INTERVAL_MS) return { ...out, status: 'not-due' }
      lastQuietLookAt = now.getTime()
    }

    // The recording belongs to one league. If the demo was pointed elsewhere, record nothing: the
    // admin route switches the recording off on that change, and this is the second lock.
    const cfg = await getDemoSourceConfig()
    if (!cfg || cfg.leagueId !== rec.leagueId) return { ...out, status: 'source-changed' }

    const league = await prisma.league.findUnique({
      where: { id: rec.leagueId },
      select: { platform: true, platformLeagueId: true, sport: true, season: true },
    })
    if (!league || !league.platformLeagueId || !isRecordableLeague(league)) return { ...out, status: 'unsupported' }
    const { season, platformLeagueId } = league

    const active = activeRecordingWeek(rec, await loadWeekWindows(season, rec.fromWeek, rec.toWeek), now)
    if (active.kind === 'unknown') return { ...out, status: 'schedule-unknown' }
    if (active.kind === 'finished') {
      await stopRecording()
      console.info('[demo-league] week recording finished and switched itself off', { fromWeek: rec.fromWeek, toWeek: rec.toWeek })
      return { ...out, status: 'finished' }
    }
    const week = active.week
    out.week = week
    const ref = { leagueId: rec.leagueId, season, week }

    if (out.live) out.refreshed = await settledWithin(deps.refreshScores(platformLeagueId, season, week), REFRESH_WAIT_MS)

    const [scores, matchups, games, final] = await Promise.all([
      prisma.leaguePlayerWeeklyScore.findMany({
        where: { leagueId: platformLeagueId, seasonYear: season, week, source: 'sleeper' },
        select: { playerId: true, rosterId: true, isStarter: true, points: true },
      }),
      prisma.weeklyMatchup.findMany({
        where: { leagueId: platformLeagueId, seasonYear: season, week },
        select: { rosterId: true, matchupId: true, pointsFor: true },
      }),
      // Typed schedule rows AND the untyped live-score rows: the scores only exist on the second kind.
      prisma.sportsGame.findMany({
        where: { sport: 'NFL', season, week, OR: [{ seasonType: 'regular' }, { seasonType: null }] },
        select: { homeTeam: true, awayTeam: true, homeScore: true, awayScore: true, status: true, startTime: true, seasonType: true, fetchedAt: true },
        take: 500,
      }),
      deps.weekFinal(season, week).catch(() => false),
    ])
    const frame = buildWeekFrame({ scores, matchups, games, final })

    // A league snapshot once a day while the week is recorded: teams, pairings, rosters, trades.
    const base = await latestRow(ref, 'base')
    if (!base || now.getTime() - base.capturedAt.getTime() >= BASE_REFRESH_MS) {
      const src = await deps.loadSource(rec.leagueId)
      if (src) {
        await saveRow(ref, 'base', now, basePayload(ref, src, now, rec.startedByUserId))
        out.baseSaved = true
      }
    }

    // Names for ids the directory has not seen. Only ids that RESOLVED are written: the resolver
    // answers an outage with "nobody", and recording that would name a player "unlisted" for good.
    const directory = await latestPlayerDirectory(ref)
    const missing = framePlayerIds(frame).filter((id) => !(id in directory))
    if (missing.length > 0) {
      const found = await deps.resolvePlayers(league.platform, String(league.sport), missing).catch(() => new Map<string, SourcePlayer>())
      if (found.size > 0) {
        const next = { ...directory }
        for (const [id, player] of found) next[id] = player
        await saveRow(ref, 'players', now, next)
      }
    }

    const last = await latestRow(ref, 'frame')
    if (last && last.contentHash === contentHash(frame)) return { ...out, status: 'unchanged' }
    await saveRow(ref, 'frame', now, frame)
    return { ...out, status: 'saved' }
  } catch (error) {
    // Never the error object itself: a Prisma error can echo query values.
    console.error('[demo-league] week recording failed', { name: error instanceof Error ? error.name : 'unknown' })
    return { ...out, status: 'error' }
  }
}
