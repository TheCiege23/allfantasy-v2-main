import { saveNflPointPlays } from './nflPointPlays'
import { prisma } from '@/lib/prisma'
import { cacheBusted } from '@/lib/scores/gameScoreProviders'
import { normaliseStatus } from './rollingInsightsAdapter'
import { persistIdpForGame, gameWeekMeta } from '@/lib/idp/persistIdpLines'

import { notifyBigPlays } from '@/lib/live/bigPlayNotifier'

import { parsePlayByPlay, playsToLiveEvents } from './rollingInsightsPlayByPlay'
import type { LiveEvent } from './eventDetector'

/**
 * The caller for the play-by-play parser: find the games actually being played,
 * ask for their plays, and keep a rolling feed of what happened.
 *
 * ⚠ NO MIGRATION, DELIBERATELY. There is no live-event table and adding one is
 * not a small change in this repo — migration history is a known hazard here.
 * `SportsDataCache` is an existing key / JSON / TTL store and a rolling game-day
 * feed is exactly a cache: it is worthless the next morning and nothing
 * reconciles against it. If plays ever need to be queried historically that is a
 * real table and a deliberate migration, not a widened cache.
 *
 * ⚠ `game_id` IS PER PROVIDER. The contract requires it and it must come from
 * Rolling Insights' own rows — SportsGame stores one row per (sport, externalId,
 * source), so ESPN and TheSportsDB carry different ids for the same fixture.
 * Passing a TheSportsDB id to RI returns nothing, quietly.
 */

const FEED_KEY = 'pbp:feed:NFL'
const CURSOR_KEY = 'pbp:cursor:NFL'
/** A game-day feed is stale by morning; nothing reconciles against it. */
const FEED_TTL_MS = 6 * 3_600_000
/** Enough for a Sunday's worth of scoring plays without unbounded growth. */
const FEED_MAX = 200

function riCredentials(): { token: string | null; base: string } {
  const token =
    process.env.ROLLING_INSIGHTS_RSC_TOKEN?.trim() ||
    process.env.ROLLING_INSIGHTS_RSC_TOKEN2?.trim() ||
    null
  const base =
    process.env.ROLLING_INSIGHTS_REST_BASE_URL?.trim() ||
    'https://rest.datafeeds.rolling-insights.com/api/v1'
  return { token, base }
}

/**
 * ⚠ SAME 304 DISCIPLINE AS THE SCORE PATH. PLAY-BY-PLAY.yaml records
 * `declared_304: false` for this endpoint, but ENDPOINTS.yaml's transport section
 * flags the 304 contradiction as unresolved — a response the spec does not
 * declare is exactly the one nobody handles. Cache-bust, send no-cache, retry
 * once; correct whichever reading turns out to be true.
 */
async function getJsonNoCache(url: string): Promise<unknown | null> {
  const attempt = async () => {
    const res = await fetch(cacheBusted(url), {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache, no-store, max-age=0', Pragma: 'no-cache' },
    })
    if (res.status === 304) return { status: 304, body: null as unknown }
    if (!res.ok) return { status: res.status, body: null as unknown }
    const text = await res.text()
    if (!text.trim()) return { status: res.status, body: null as unknown }
    return { status: res.status, body: JSON.parse(text) as unknown }
  }
  try {
    const first = await attempt()
    if (first.status !== 304) return first.body
    return (await attempt()).body
  } catch {
    return null
  }
}

/** Rolling Insights game ids for fixtures being played right now. */
export async function inProgressRiGameIds(now: Date = new Date(), trackedGames: ReadonlySet<string> = new Set()): Promise<string[]> {
  const from = new Date(now.getTime() - 4 * 3_600_000)
  const to = new Date(now.getTime() + 30 * 60_000)
  const rows = await prisma.sportsGame
    .findMany({
      where: {
        sport: 'NFL',
        // Only RI's own rows — see the note at the top about per-provider ids.
        source: 'rolling_insights',
        startTime: { gte: from, lte: to },
      },
      select: { externalId: true, status: true, startTime: true },
      take: 40,
    })
    .catch(() => [])

  return rows
    .filter((r) => isPollable(r, now, trackedGames))
    .map((r) => r.externalId)
    .filter(Boolean)
}

const CALLED_OFF = /postpon|cancel|suspend|delay/i

/**
 * Should this game's play-by-play be read now?
 *
 * 🛑 KICKOFF, NOT THE STORED STATUS (2026-10-25). The row's status is written by the slower schedule
 * sync, not by the live tick, so it can say "scheduled" long after kickoff. On 2026-10-25 the London
 * game (PIT at NO, 13:30 UTC) read "scheduled" until 16:17 UTC: every tick skipped it as
 * "no-live-games", and every starter play from the first three quarters went out in one burst at
 * 16:18. So a game whose kickoff has passed is polled unless it is final or called off. The window
 * (4h after kickoff) bounds a status that never catches up, and a final game is still read once more
 * while it has a cursor, so its last plays are not lost.
 */
export function isPollable(
  row: { externalId: string; status: string | null; startTime: Date | null },
  now: Date,
  trackedGames: ReadonlySet<string>,
): boolean {
  const status = normaliseStatus(row.status ?? undefined)
  if (status === 'final') return trackedGames.has(row.externalId)
  if (status === 'in_progress') return true
  if (CALLED_OFF.test(row.status ?? '')) return false
  return row.startTime != null && row.startTime.getTime() <= now.getTime()
}

type Cursor = Record<string, number>

async function readCache<T>(key: string): Promise<T | null> {
  const row = await prisma.sportsDataCache
    .findUnique({ where: { cacheKey: key } })
    .catch(() => null)
  if (!row || row.expiresAt.getTime() < Date.now()) return null
  return row.data as T
}

async function writeCache(key: string, data: unknown): Promise<void> {
  const expiresAt = new Date(Date.now() + FEED_TTL_MS)
  await prisma.sportsDataCache
    .upsert({
      where: { cacheKey: key },
      update: { data: data as never, expiresAt },
      create: { cacheKey: key, data: data as never, expiresAt },
    })
    .catch(() => undefined)
}

export type FeedRefreshResult = {
  gamesPolled: number
  newEvents: number
  /** Defensive stat rows written this pass — 0 on a quiet poll is correct. */
  idpRowsWritten: number

  /** Big-play notifications sent this pass. 0 on a quiet poll is correct. */
  alertsSent: number

  skipped: 'no-token' | 'no-live-games' | null
}

/**
 * Poll play-by-play for every in-progress game and append what is new.
 *
 * ⚠ THE CURSOR IS PER GAME AND IS A HIGH-WATER MARK. PLAY-BY-PLAY.yaml warns
 * `sequence` is monotonic but SPARSE — never 1..N — so it can only be compared,
 * never counted. Re-reading the full plays array each poll and filtering by the
 * cursor is what the contract recommends, and it is also what makes a corrected
 * or reversed play safe: the array is authoritative, our cursor is just a
 * bookmark.
 */
export async function refreshPlayByPlayFeed(now: Date = new Date()): Promise<FeedRefreshResult> {
  const { token, base } = riCredentials()

  const cursor = (await readCache<Cursor>(CURSOR_KEY)) ?? {}
  const gameIds = await inProgressRiGameIds(now, new Set(Object.keys(cursor)))

  if (!token) return { gamesPolled: 0, newEvents: 0, idpRowsWritten: 0, alertsSent: 0, skipped: 'no-token' }

  if (gameIds.length === 0) return { gamesPolled: 0, newEvents: 0, idpRowsWritten: 0, alertsSent: 0, skipped: 'no-live-games' }


  const feed = (await readCache<LiveEvent[]>(FEED_KEY)) ?? []
  const fresh: LiveEvent[] = []
  let idpWritten = 0

  let alertsSent = 0


  for (const gameId of gameIds) {
    const url = `${base}/play-by-play/NFL?RSC_token=${encodeURIComponent(token)}&game_id=${encodeURIComponent(gameId)}`
    const payload = await getJsonNoCache(url)
    if (!payload) {
      console.warn('[play-feed] game unavailable; retaining its cursor', gameId)
      continue
    }

    for (const game of parsePlayByPlay(payload)) {
      const since = cursor[game.gameId] ?? -1
      const events = playsToLiveEvents(game, { sinceSequence: since, now })
      if (events.length > 0) fresh.push(...events)

      // Advance to the highest sequence SEEN, not the highest that produced an
      // event — most plays are not scoring plays, and re-reading them every poll
      // would re-emit the next big play forever.
      const high = game.plays.reduce((m, p) => (p.sequence > m ? p.sequence : m), since)

      /*
       * Defensive stat lines are re-derived and written only when this game
       * actually produced new plays.
       *
       * ⚠ THE CURSOR IS THE THROTTLE. Without this check every poll would
       * re-upsert every defender in every live game — roughly 260 rows a pass
       * on a full Sunday, for stat lines that had not changed. Gating on the
       * cursor means a game in a television timeout costs nothing.
       *
       * Derivation is cumulative: each poll re-reads the whole plays array, so
       * the line written is always the complete one, not a delta to merge.
       */
      // A reversal may change the game without advancing the cursor.
      if (high > since || game.plays.some(play => play.isReversed)) {
        const meta = await gameWeekMeta(game.gameId)
        await saveNflPointPlays(prisma, game, meta).catch(() => null)
        const persisted = high > since ? await persistIdpForGame(game, meta).catch(() => null) : null
        idpWritten += persisted?.playersWritten ?? 0
      }

      cursor[game.gameId] = high
    }
  }

  /*
   * ⚠ NOTIFY ON `fresh` ONLY — the events this pass newly discovered. The feed
   * array holds the whole game, so notifying on it would re-alert every
   * touchdown on every poll. `fresh` is already cursor-filtered, which makes it
   * the only correct input here.
   */
  if (fresh.length > 0) {
    const notified = await notifyBigPlays(fresh)
    if (notified.failed) throw new Error('Play notifications failed; cursor retained for retry')
    alertsSent += notified.notificationsSent
  }

  if (fresh.length > 0) {
    /*
     * Dedupe on idempotencyKey across the whole feed, not just this batch. A
     * retried invocation or an overlapping poll must not show the same
     * touchdown twice — the key is game + sequence + type precisely so this
     * check is cheap and total.
     */
    const seen = new Set(feed.map((e) => e.idempotencyKey))
    const merged = [...fresh.filter((e) => !seen.has(e.idempotencyKey)), ...feed]
    await writeCache(FEED_KEY, merged.slice(0, FEED_MAX))
  }
  await writeCache(CURSOR_KEY, cursor)


  return { gamesPolled: gameIds.length, newEvents: fresh.length, idpRowsWritten: idpWritten, alertsSent, skipped: null }

}

/**
 * The feed for rendering — newest first.
 *
 * Returns [] rather than throwing when nothing has been polled: an empty feed on
 * a Tuesday is the correct answer, not an error state.
 */
export async function readPlayByPlayFeed(limit = 20): Promise<LiveEvent[]> {
  const feed = (await readCache<LiveEvent[]>(FEED_KEY)) ?? []
  return feed.slice(0, Math.max(1, Math.min(limit, FEED_MAX)))
}
