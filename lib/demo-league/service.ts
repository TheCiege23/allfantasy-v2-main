/**
 * Demo league service — the one entry point every demo page and API route uses.
 *
 *   config → load real source → stable aliases → allowlist view → redactor scrub → leak assert
 *
 * "Load real source" is one of three things: the live league, a frozen week, or one recorded moment
 * of a recorded week. All three go through `getDemoContextForSnapshot`, the single wall.
 *
 * A fourth thing leaves through here too: the REPLAY of a recorded week (`prepareDemoReplay`). It is
 * built once, when the demo is frozen on that week, checked by `demoJsonBody` like any other response,
 * and stored already anonymized. A visitor is only ever handed that stored replay.
 *
 * The leak assertion is the last thing before any response: the serialized view is
 * scanned for every real identifier of the source league, and a non-zero count FAILS
 * CLOSED (the demo shows "unavailable") rather than shipping. Logs carry counts only.
 *
 * A short in-process cache (per source league) keeps a burst of public traffic from
 * re-reading the source on every request. Sixty seconds is far below the source's own
 * sync cadence, so the demo stays as live as the league itself.
 */
import 'server-only'
import { getDemoSourceConfig, ensureTeamAliases } from './config'
import { loadDemoSource, type SourceSnapshot } from './source'
import { getFrozenDemo } from './frozenStore'
import { loadWeekKickoffs, readRecordedMoment, readRecordedWeek } from './weekTimelineStore'
import { momentToSnapshot } from './weekTimeline'
import { buildWeekReplay } from './weekReplay'
import { clearStoredReplay, getStoredReplay, saveStoredReplay } from './replayStore'
import { buildDemoLeagueView, seatOfRoster } from './view'
import { DemoRedactor } from './redactor'
import type { DemoLeagueView, DemoReplay, DemoUnavailable } from './types'

const CACHE_TTL_MS = 60_000

export const NEUTRAL_PLACEHOLDER = '[name hidden]'

export type DemoContext = {
  view: DemoLeagueView
  /** Replaces a real identifier with its ALIAS. For data we built ourselves. */
  redactor: DemoRedactor
  /**
   * Replaces a real identifier with a NEUTRAL placeholder. For text a VISITOR supplied, or a
   * model echoed back: mapping a typed real name to its alias would confirm who the alias is.
   */
  neutralRedactor: DemoRedactor
}

type CacheEntry = { at: number; sourceId: string; ctx: DemoContext }
let cache: CacheEntry | null = null

/** Drop the cached view (after the source changes, and in tests). */
export function resetDemoCache(): void {
  cache = null
}

export async function getDemoContext(): Promise<DemoContext | DemoUnavailable> {
  const cfg = await getDemoSourceConfig()
  if (!cfg) return { demo: true, available: false, reason: 'not_configured' }

  if (cache && cache.sourceId === cfg.leagueId && Date.now() - cache.at < CACHE_TTL_MS) return cache.ctx

  try {
    // A frozen week, when one was taken FOR THIS source league, replaces the live read. One taken
    // for a different league is ignored (the admin route clears it when the source changes; this is
    // the second lock). An unreadable one reads as "none", so the demo falls back to live.
    const frozen = await getFrozenDemo().catch(() => null)
    const useFrozen = frozen != null && frozen.leagueId === cfg.leagueId
    const src = useFrozen ? frozen.snapshot : await loadDemoSource(cfg.leagueId)
    if (!src) return { demo: true, available: false, reason: 'source_missing' }

    const ctx = await getDemoContextForSnapshot(cfg.leagueId, src, useFrozen ? new Date(frozen.capturedAt) : new Date())
    if ('view' in ctx) cache = { at: Date.now(), sourceId: cfg.leagueId, ctx }
    return ctx
  } catch (error) {
    // Never log the error object itself: a Prisma error can echo query values.
    console.error('[demo-league] build failed', { name: error instanceof Error ? error.name : 'unknown' })
    return { demo: true, available: false, reason: 'error' }
  }
}

/**
 * THE WALL. Every real snapshot of the source league passes through here on its way to a visitor,
 * whichever of the three it is: the live read, the frozen week, or a recorded moment.
 *
 *   stable aliases → allowlist view → redactor scrub → leak assert (fails CLOSED)
 *
 * Nothing else may turn a `SourceSnapshot` into something a visitor receives. Not cached: the
 * caller decides what a result is worth keeping for.
 */
export async function getDemoContextForSnapshot(leagueId: string, src: SourceSnapshot, at: Date): Promise<DemoContext | DemoUnavailable> {
  const aliases = await ensureTeamAliases(leagueId, src.teams.map((t) => t.key))
  const built = buildDemoLeagueView(src, aliases, at)
  const redactor = new DemoRedactor(built.sensitive, built.protectedStrings)

  let view = redactor.scrubDeep(built.view)
  if (redactor.countLeaks(JSON.stringify(view)) > 0) {
    // Free-text commissioner headlines are the only field not built from an alias.
    view = { ...view, alerts: view.alerts.filter((a) => a.kind !== 'commissioner') }
  }
  const leaks = redactor.countLeaks(JSON.stringify(view))
  if (leaks > 0) {
    console.error('[demo-league] refusing to serve: identifiers survived anonymization', { count: leaks })
    return { demo: true, available: false, reason: 'error' }
  }
  if (redactor.stats.replaced > 0) {
    console.warn('[demo-league] redactor replaced identifiers the allowlist let through', {
      count: redactor.stats.replaced,
    })
  }

  const neutralRedactor = new DemoRedactor(
    built.sensitive.map((t) => ({ value: t.value, replacement: NEUTRAL_PLACEHOLDER })),
    built.protectedStrings,
  )
  return { view, redactor, neutralRedactor }
}

/**
 * One recorded moment of a recorded week (`weekTimelineStore.ts`), anonymized exactly like the live
 * demo. `at` omitted means the last moment of the week. This is the ONLY way a recorded frame may
 * leave the server; no page calls it yet, and the replay that will must call this and nothing else.
 */
export async function getDemoContextAtRecordedMoment(season: number, week: number, at?: Date): Promise<DemoContext | DemoUnavailable> {
  const cfg = await getDemoSourceConfig()
  if (!cfg) return { demo: true, available: false, reason: 'not_configured' }
  try {
    const moment = await readRecordedMoment(cfg.leagueId, season, week, at)
    if (!moment) return { demo: true, available: false, reason: 'source_missing' }
    return await getDemoContextForSnapshot(cfg.leagueId, moment.snapshot, moment.capturedAt)
  } catch (error) {
    console.error('[demo-league] recorded moment build failed', { name: error instanceof Error ? error.name : 'unknown' })
    return { demo: true, available: false, reason: 'error' }
  }
}

export type PrepareReplayResult =
  | { ok: true; week: number; steps: number }
  /** not_recorded: no frames for that week. too_short: too few score changes to replay. blocked: the leak check refused it. */
  | { ok: false; reason: 'not_configured' | 'not_recorded' | 'too_short' | 'blocked' | 'error' }

/**
 * Turn a recorded week into the replay the demo home plays, and store it. Run when the demo is frozen
 * on a week (the admin route): freezing on a week that was recorded is what turns its replay on.
 *
 * Any replay stored before is dropped FIRST, so a week with no recording, or one this cannot build,
 * leaves the demo with no replay rather than with another week's. `keepCurrent` is for rebuilding the
 * replay of the week already on screen (`refreshDemoReplay`): the one visitors have stays until the new
 * one is stored, and stays for good when the new one cannot be built.
 *
 *   recorded week → the wall, on its last moment (aliases + the redactor that knows this league)
 *                 → buildWeekReplay (frames, public player names, seat numbers; no snapshot)
 *                 → demoJsonBody (scrub + leak assert on the final bytes, fails CLOSED)
 *                 → stored as exactly that text
 */
export async function prepareDemoReplay(season: number, week: number, now = new Date(), keepCurrent = false): Promise<PrepareReplayResult> {
  const cfg = await getDemoSourceConfig()
  if (!cfg) return { ok: false, reason: 'not_configured' }
  try {
    if (!keepCurrent) await clearStoredReplay()
    const recorded = await readRecordedWeek(cfg.leagueId, season, week)
    if (!recorded) return { ok: false, reason: 'not_recorded' }

    const last = recorded.frames[recorded.frames.length - 1]
    const ctx = await getDemoContextForSnapshot(cfg.leagueId, momentToSnapshot(recorded.base, recorded.players, last.frame, week), last.capturedAt)
    if (!('view' in ctx)) return { ok: false, reason: 'error' }

    const aliases = await ensureTeamAliases(cfg.leagueId, recorded.base.teams.map((t) => t.key))
    // A schedule that cannot be read costs the window names their accuracy, never the replay.
    const kickoffs = await loadWeekKickoffs(season, week).catch((): number[] => [])
    const replay = buildWeekReplay({ season, week, frames: recorded.frames, players: recorded.players, seatOf: seatOfRoster(recorded.base, aliases), kickoffs })
    if (!replay) return { ok: false, reason: 'too_short' }

    const body = demoJsonBody(ctx, replay)
    if (!body.ok) return { ok: false, reason: 'blocked' }
    const stored = await saveStoredReplay(cfg.leagueId, body.text, now)
    return stored ? { ok: true, week, steps: stored.replay.steps.length } : { ok: false, reason: 'error' }
  } catch (error) {
    console.error('[demo-league] replay build failed', { name: error instanceof Error ? error.name : 'unknown' })
    return { ok: false, reason: 'error' }
  }
}

/**
 * Build the replay of the week the demo is frozen on again, from the same recording, and touch nothing
 * else. Freezing the week again would do it too, but it also saves TODAY's rosters beside that week's
 * scores. Null when the demo is not frozen on a week of its current league.
 */
export async function refreshDemoReplay(now = new Date()): Promise<PrepareReplayResult | null> {
  const [cfg, frozen] = await Promise.all([getDemoSourceConfig(), getFrozenDemo().catch(() => null)])
  if (!cfg || !frozen || frozen.leagueId !== cfg.leagueId || frozen.season == null) return null
  return prepareDemoReplay(frozen.season, frozen.week, now, true)
}

/** Drop the stored replay (the demo left its frozen week, or its source league changed). */
export async function dropDemoReplay(): Promise<void> {
  await clearStoredReplay()
}

/**
 * The replay for the view a visitor is being shown, or null. Only when the demo is frozen on the very
 * week the replay was prepared for, for the league it was prepared from: a replay of another week
 * under this week's scoreboard would be a made-up result. An unreadable one reads as none.
 */
export async function getDemoReplayForView(view: DemoLeagueView): Promise<DemoReplay | null> {
  if (view.frozenWeek == null) return null
  try {
    const [cfg, stored] = await Promise.all([getDemoSourceConfig(), getStoredReplay()])
    if (!cfg || !stored || stored.leagueId !== cfg.leagueId) return null
    // The week is enough: freezing on a week drops any stored replay before preparing that week's own.
    return stored.replay.week === view.frozenWeek ? stored.replay : null
  } catch (error) {
    console.error('[demo-league] replay read failed', { name: error instanceof Error ? error.name : 'unknown' })
    return null
  }
}

/** What the admin screen says about the replay: which week it is for and how long. Counts only. */
export async function describeDemoReplay(): Promise<{ week: number; season: number; steps: number; builtAt: string } | null> {
  const [cfg, stored] = await Promise.all([getDemoSourceConfig(), getStoredReplay().catch(() => null)])
  if (!cfg || !stored || stored.leagueId !== cfg.leagueId) return null
  return { week: stored.replay.week, season: stored.replay.season, steps: stored.replay.steps.length, builtAt: stored.builtAt }
}

export async function getDemoLeagueView(): Promise<DemoLeagueView | DemoUnavailable> {
  const ctx = await getDemoContext()
  return 'view' in ctx ? ctx.view : ctx
}

export function isDemoUnavailable(v: unknown): v is DemoUnavailable {
  return Boolean(v && typeof v === 'object' && (v as { available?: unknown }).available === false)
}

/**
 * Serialize a response body for a demo API route, re-scrubbing and re-asserting on the
 * FINAL bytes — so anything a route adds after the view (a Chimmy answer, a trade
 * verdict) passes the same wall.
 */
export function demoJsonBody(ctx: DemoContext, body: unknown): { ok: true; text: string } | { ok: false } {
  const scrubbed = ctx.redactor.scrubDeep(body)
  const text = JSON.stringify(scrubbed)
  const leaks = ctx.redactor.countLeaks(text)
  if (leaks > 0) {
    console.error('[demo-league] response blocked: identifiers survived scrub', { count: leaks })
    return { ok: false }
  }
  return { ok: true, text }
}
