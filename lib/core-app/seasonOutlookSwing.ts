import 'server-only'

import { prisma } from '@/lib/prisma'
import { sharedRun } from './simShare'
import { inTurns } from './simTurns'
import { rootingGuideSteps, simulateSeasonSteps, type RootingGame, type SimInput, type SimSteps } from './outlookSim'

/**
 * Season Outlook — the stored "week that matters most" runs, one per manager and league.
 *
 * WHY STORED. Each one is three more simulations of the league (you win the game, you lose it, nobody's
 * result fixed), and a page asks for up to nine. They were re-run on every fresh build of the page even when
 * nothing in the league had changed: about half of all the simulating behind the slow page of 2026-12-25.
 *
 * WHAT MAKES ONE REUSABLE is what makes the league's main run reusable (`leagueSimHash`: records, points,
 * scoring averages, schedule, live scores, model version), plus the same game and run count. Anything else
 * on the card, names included, is filled in fresh by the page.
 *
 * One row per league and roster, overwritten in place, for the reason given in `seasonOutlookSims.ts`.
 */

const KEY_PREFIX = 'core-outlook:swing:v1:'
/** The hash decides whether a row may be used; this only clears out leagues nobody opens any more. */
const TTL_MS = 7 * 24 * 60 * 60 * 1000

export type SwingGame = { week: number; you: string; opponent: string }

export type SwingRun = SwingGame & {
  hash: string
  iterations: number
  /** Runs where you made the field, with this game fixed as a win and as a loss. */
  winIn: number
  loseIn: number
  /** In the lose runs, by rival: how often they missed the field, and how often you were in when they did. */
  rivals: Record<string, [missed: number, missedAndYouIn: number]>
  rooting: RootingGame[]
}

/** The three simulations behind one league's swing card, with stopping points. */
export function* swingRunSteps(args: {
  sim: SimInput
  seed: number
  hash: string
  iterations: number
  game: SwingGame
}): SimSteps<SwingRun> {
  const { sim, seed, hash, iterations, game } = args
  const fixed = (winner: string) => [{ week: game.week, a: game.you, b: game.opponent, winner }]

  const win = yield* simulateSeasonSteps(sim, { iterations, seed, forced: fixed(game.you) })

  /*
   * The lose branch is observed run-by-run so "what help do I need" is answered from the same
   * simulation. For each rival: runs where they missed, and runs where they missed AND you made it.
   */
  let loseIn = 0
  const rivals: SwingRun['rivals'] = {}
  yield* simulateSeasonSteps(sim, {
    iterations,
    seed,
    forced: fixed(game.opponent),
    onRun: ({ field }) => {
      const youIn = field.has(game.you)
      if (youIn) loseIn += 1
      for (const t of sim.teams) {
        if (t.rosterId === game.you || field.has(t.rosterId)) continue
        const seen = (rivals[t.rosterId] ??= [0, 0])
        seen[0] += 1
        if (youIn) seen[1] += 1
      }
    },
  })

  const rooting = yield* rootingGuideSteps(sim, { iterations, seed, youId: game.you, week: game.week })
  return { ...game, hash, iterations, winIn: win.counts[game.you]?.playoff ?? 0, loseIn, rivals, rooting }
}

/** The same, in turns, and run once when several pages want the same card at the same moment (`simShare.ts`). */
export function sharedSwingRun(args: Parameters<typeof swingRunSteps>[0]): Promise<SwingRun> {
  const { hash, iterations, game } = args
  return sharedRun(`swing:${hash}:${iterations}:${game.week}:${game.you}:${game.opponent}`, () => inTurns(swingRunSteps(args)))
}

export function swingRunCacheKey(platformLeagueId: string, rosterId: string): string {
  return `${KEY_PREFIX}${platformLeagueId}:${rosterId}`
}

/** Whether a stored row answers exactly this question. Anything unreadable is a no, never a guess. */
export function swingRunMatches(
  value: unknown,
  want: { hash: string; iterations: number; game: SwingGame },
): value is SwingRun {
  if (!value || typeof value !== 'object') return false
  const v = value as Partial<SwingRun>
  return (
    v.hash === want.hash &&
    v.iterations === want.iterations &&
    v.week === want.game.week &&
    v.you === want.game.you &&
    v.opponent === want.game.opponent &&
    typeof v.winIn === 'number' &&
    typeof v.loseIn === 'number' &&
    !!v.rivals &&
    typeof v.rivals === 'object' &&
    Array.isArray(v.rooting)
  )
}

/** Stored rows by cache key, unchecked: `swingRunMatches` decides. A failed read is an empty map. */
export async function readSwingRuns(cacheKeys: readonly string[], now = new Date()): Promise<Map<string, unknown>> {
  if (cacheKeys.length === 0) return new Map()
  const rows = await prisma.sportsDataCache
    .findMany({
      where: { cacheKey: { in: [...cacheKeys] }, expiresAt: { gt: now } },
      select: { cacheKey: true, data: true },
    })
    .catch(() => [])
  return new Map(rows.map((r) => [r.cacheKey, r.data]))
}

/** Never throws: a failed write costs a re-run next time, nothing more. */
export async function writeSwingRuns(entries: ReadonlyArray<[cacheKey: string, run: SwingRun]>, now = new Date()): Promise<void> {
  const expiresAt = new Date(now.getTime() + TTL_MS)
  await Promise.allSettled(
    entries.map(async ([cacheKey, run]) => {
      const data = run as unknown as object
      await prisma.sportsDataCache.upsert({ where: { cacheKey }, create: { cacheKey, data, expiresAt }, update: { data, expiresAt } })
    }),
  )
}
