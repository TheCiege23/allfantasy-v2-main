import 'server-only'

/**
 * Server half of ./chopWatch.ts. Every member's league home asks for it, and building it scores every
 * surviving team, so one build serves the whole league for a minute — about as often as the stats
 * underneath it change (score-sync runs every five minutes, the live tick more often).
 *
 * Never throws: a watch that cannot be built leaves the chop line on its old source.
 */
import { loadChopPreview } from './chopPreviewLoad'
import type { ChopPreview } from './chopPreview'
import { chopWatchDangerRows, chopWatchFromPreview, type ChopWatch } from './chopWatch'
import { getDangerTiers } from './GuillotineDangerEngine'
import type { GuillotineDangerRow } from './types'

export const CHOP_WATCH_TTL_MS = 60 * 1000

const cache = new Map<string, { at: number; value: Promise<ChopPreview | { error: string }> }>()

/** The league's chop preview, cached for {@link CHOP_WATCH_TTL_MS} and shared by the watch and the plan. */
function cachedPreview(leagueId: string, deps: { loadPreview?: typeof loadChopPreview; now?: () => number }) {
  const now = (deps.now ?? Date.now)()
  const hit = cache.get(leagueId)
  if (hit && now - hit.at < CHOP_WATCH_TTL_MS) return hit.value
  // The promise is cached, not the result, so members arriving together share one build.
  const value = (deps.loadPreview ?? loadChopPreview)(leagueId).catch((e: unknown) => ({ error: e instanceof Error ? e.message : 'preview failed' }))
  cache.set(leagueId, { at: now, value })
  if (cache.size > 500) {
    for (const [k, v] of cache) if (now - v.at >= CHOP_WATCH_TTL_MS) cache.delete(k)
  }
  return value
}

export async function loadChopWatch(
  leagueId: string,
  week: number,
  deps: { loadPreview?: typeof loadChopPreview; now?: () => number } = {},
): Promise<ChopWatch | null> {
  return cachedPreview(leagueId, deps)
    .then((preview) => ('error' in preview ? null : chopWatchFromPreview(preview, week)))
    .catch(() => null)
}

/**
 * How many teams `week` chops, by the chop's own rules (schedule, double-chop and no-chop weeks, the endgame),
 * whether or not anyone has scored yet. Null when the preview cannot say (no season yet).
 *
 * 🛑 THE CHOP PAGE GUESSED 1 WITHOUT THIS (2026-12-02). Chop Watch is null before the first score and in a
 * no-chop week, so the board fell back to "the lowest score gets chopped" with one team on the block — in a
 * week that chops nobody, and in a double-chop week before kickoff.
 */
export async function loadChopPlan(
  leagueId: string,
  week: number,
  deps: { loadPreview?: typeof loadChopPreview; now?: () => number } = {},
): Promise<{ week: number; chopCount: number } | null> {
  const preview = await cachedPreview(leagueId, deps).catch(() => null)
  if (!preview || 'error' in preview) return null
  const firstWeek = preview.week - Math.max(1, preview.periodWeeks ?? 1) + 1
  // Before the first chop the preview is keyed by that chop's week, so a week before it chops nobody.
  if (week < firstWeek) return { week, chopCount: 0 }
  if (week > preview.week) return null
  return { week: preview.week, chopCount: preview.outcome === 'chop' ? preview.chopCount : 0 }
}

/**
 * The danger tiers for `weekOrPeriod`, live when Chop Watch can build them, else the danger engine's.
 *
 * 🛑 USE THIS, NOT `getDangerTiers`, WHEREVER A WEEK IS BEING PLAYED. The engine ranks on
 * `GuillotinePeriodScore`, which is written only when a week is chopped, so during the week it ranked
 * on last week's season totals with one team always in the chop zone (./chopWatch.ts). `live` says
 * which source answered: only a live row's `projectedPoints` is this week's score.
 */
export async function getLiveDangerTiers(
  input: { leagueId: string; weekOrPeriod: number },
  deps: { loadWatch?: typeof loadChopWatch; loadTiers?: typeof getDangerTiers } = {},
): Promise<{ rows: GuillotineDangerRow[]; live: boolean }> {
  const watch = await (deps.loadWatch ?? loadChopWatch)(input.leagueId, input.weekOrPeriod).catch(() => null)
  if (watch) return { rows: chopWatchDangerRows(watch), live: true }
  return { rows: await (deps.loadTiers ?? getDangerTiers)(input), live: false }
}

/** Tests only. */
export function clearChopWatchCache(): void {
  cache.clear()
}
