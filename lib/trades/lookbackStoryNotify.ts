import 'server-only'

import { prisma } from '@/lib/prisma'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'
import { hourInZone } from '@/lib/notifications/quietHours'
import { getTradeGrades, TRADE_GRADES_CACHE_PREFIX, type TradeGradesPayload } from '@/lib/trade-intel/sleeperTradeGradeService'
import { lookbackStory, pickLookbacks, tradingTrend, tradingTrendLine, type LookbackLanguage } from '@/lib/trades/lookbackStory'

/**
 * Sends a manager the look-back story of a trade when it turns one, two or three years old: who is ahead, by how
 * many points, and what each side has scored since (`lookbackStory.ts` owns the words). Category `career_milestones`.
 *
 * WHO GETS ONE. A manager who has claimed their team in a Sleeper league whose results ledger holds a two-team
 * trade of theirs that reached its anniversary in the last seven days. Measured on production 2026-12-23: 115
 * trades were due that week across 42 leagues, and 14 of their sides belonged to 8 managers on AllFantasy.
 * Sleeper NFL only, because that is the only results ledger there is.
 *
 * FOUR LIMITS, EACH FOR A REASON:
 *   - One story a manager a week, the due trade with the biggest gap. Three anniversaries in a week is real;
 *     three buzzes about old trades is how a category gets switched off.
 *   - Once per trade per anniversary, ever.
 *   - Never from a stale ledger. Points of the season being played change every week, and a ledger can be
 *     months old (9 of 621 were fresh when this was written). A league whose ledger is older than a day is
 *     rebuilt first and told its story on a later run.
 *   - One league a run. This rides `/api/cron/decision-os-intelligence-maintenance` (every ten minutes; the cron
 *     registry is full), so a run is one small read when nothing is waiting.
 *
 * BOTH "ALREADY SENT" RECORDS ARE ROWS THIS FILE WRITES, CLAIMED BEFORE THE SEND. The usual record, the in-app
 * notification row, does not exist for a manager who has in-app alerts off for the category, and the dispatcher
 * still pushes then: read back from that row, a story would repeat on every sweep for a week. A claim is a row
 * created under a unique key, so two worker replicas cannot both win it, and a claim that fails for any reason
 * sends nothing: a missed story is cheaper than a repeated one.
 *
 * THE REBUILD IS NOT AWAITED. Rebuilding a ledger walks a league's whole history on Sleeper, and a cron request
 * held open that long is what stalls the other crons on the worker. The rebuild is started, the league goes to
 * the back of the line, and a later run finds the fresh ledger. Three tries, then it waits for the next sweep.
 *
 * STORIES GO OUT IN THE MANAGER'S OWN DAYTIME. This runs around the clock, and quiet hours only cover managers
 * who set them: on the first night five were emailed between midnight and 2:25 AM Eastern. A league with a
 * manager still asleep goes to the back of the line, so the story is late by hours and never lost.
 *
 * `TRADE_LOOKBACK_STORIES=off` turns the whole thing off. Never throws: it runs beside other maintenance.
 */

const PREFIX = 'trade-lookback'
const STATE_KEY = `${PREFIX}:queue`
const SENT_PREFIX = `${PREFIX}:sent:`
const WEEK_PREFIX = `${PREFIX}:week:`
const TYPE = 'trade_lookback'
const DAY_MS = 24 * 60 * 60 * 1000

/** The whole set of ledgers is read for due trades this often; between sweeps a run only takes from the line. */
export const SWEEP_EVERY_MS = 6 * 60 * 60 * 1000
/** A ledger older than this is rebuilt before its story is told. */
export const LEDGER_FRESH_MS = DAY_MS
/** Rebuilds started for one league before it is left for the next sweep. */
export const MAX_TRIES = 3
/** A trade is due for seven days, so its sent-record only has to outlive that. */
const SENT_KEPT_MS = 30 * DAY_MS
const WEEK_MS = 7 * DAY_MS
/** The manager's local hours a story may arrive in: from the first, up to but not including the second. */
export const DAYTIME = { from: 10, until: 20 } as const
/** The same default the profile column carries. */
const DEFAULT_ZONE = 'America/New_York'

type QueuedLeague = { leagueId: string; platformLeagueId: string; tries: number }
type QueueState = { builtAt: string; leagues: QueuedLeague[] }

export type LookbackTick = {
  status: 'off' | 'idle' | 'refreshing' | 'sent' | 'nothing' | 'waiting' | 'dropped' | 'error'
  /** Leagues still waiting after this run. */
  queued: number
  sent: number
  /** Stories held back: already sent, or the manager had one this week. */
  skipped: number
  swept: boolean
  error?: string
}

const tick = (status: LookbackTick['status'], o: Partial<LookbackTick> = {}): LookbackTick => ({ status, queued: 0, sent: 0, skipped: 0, swept: false, ...o })

async function readState(): Promise<QueueState | null | 'error'> {
  try {
    const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey: STATE_KEY }, select: { data: true } })
    const data = row?.data as unknown as Partial<QueueState> | null | undefined
    if (!data || typeof data.builtAt !== 'string' || !Array.isArray(data.leagues)) return null
    const leagues = data.leagues.filter(
      (l): l is QueuedLeague => Boolean(l) && typeof l.leagueId === 'string' && typeof l.platformLeagueId === 'string' && Number.isInteger(l.tries),
    )
    return { builtAt: data.builtAt, leagues }
  } catch {
    return 'error'
  }
}

async function writeState(state: QueueState, now: Date): Promise<void> {
  const expiresAt = new Date(now.getTime() + 30 * DAY_MS)
  await prisma.sportsDataCache.upsert({ where: { cacheKey: STATE_KEY }, create: { cacheKey: STATE_KEY, data: state, expiresAt }, update: { data: state, expiresAt } })
}

/**
 * Takes a record for itself: true only when this call created it, or took over one that had run out. A record
 * someone else holds refuses, and so does any failure.
 */
async function claim(cacheKey: string, until: Date, now: Date): Promise<boolean> {
  const data = { at: now.toISOString() }
  try {
    const reused = await prisma.sportsDataCache.updateMany({ where: { cacheKey, expiresAt: { lte: now } }, data: { expiresAt: until, data } })
    if (reused.count > 0) return true
    await prisma.sportsDataCache.create({ data: { cacheKey, expiresAt: until, data } })
    return true
  } catch {
    return false
  }
}

/**
 * Leagues with a story to tell: a ledger trade inside an anniversary window, one of whose teams is claimed by a
 * manager who has not had a look-back this week. A coarse filter (a day wider than the window on each side);
 * `pickLookbacks` makes the exact call from the fresh ledger.
 *
 * `createdIso` is compared as text: every value is written by `toISOString()`, and ISO timestamps sort as text,
 * so one malformed row cannot fail the whole read the way a cast would.
 *
 * NFL leagues only: a story is told in points, and the ledger has none for any other sport (`ledgerSport.ts`).
 */
async function dueLeagues(now: Date): Promise<Array<{ leagueId: string; platformLeagueId: string }>> {
  const window = (years: number) => {
    const to = new Date(now)
    to.setUTCFullYear(to.getUTCFullYear() - years)
    return { from: new Date(to.getTime() - 8 * DAY_MS).toISOString(), to: new Date(to.getTime() + DAY_MS).toISOString() }
  }
  const [y1, y2, y3] = [window(1), window(2), window(3)]
  return prisma.$queryRaw<Array<{ leagueId: string; platformLeagueId: string }>>`
    SELECT DISTINCT l.id AS "leagueId", l."platformLeagueId" AS "platformLeagueId"
    FROM "SportsDataCache" c
    CROSS JOIN LATERAL jsonb_array_elements(c.data->'trades') t
    CROSS JOIN LATERAL jsonb_array_elements(t->'sides') s
    JOIN leagues l ON l."platformLeagueId" = c.data->>'sleeperLeagueId' AND lower(l.platform::text) = 'sleeper' AND l.sport::text = 'NFL'
    JOIN league_teams lt ON lt."leagueId" = l.id AND lt."platformUserId" = s->>'ownerId' AND lt."claimedByUserId" IS NOT NULL
    WHERE c."key" LIKE ${`${TRADE_GRADES_CACHE_PREFIX}%`}
      AND jsonb_typeof(c.data->'trades') = 'array'
      AND jsonb_typeof(t->'sides') = 'array'
      AND jsonb_array_length(t->'sides') = 2
      AND (
        (t->>'createdIso' >= ${y1.from} AND t->>'createdIso' < ${y1.to})
        OR (t->>'createdIso' >= ${y2.from} AND t->>'createdIso' < ${y2.to})
        OR (t->>'createdIso' >= ${y3.from} AND t->>'createdIso' < ${y3.to})
      )
      AND NOT EXISTS (
        SELECT 1 FROM "SportsDataCache" w
        WHERE w."key" = ${WEEK_PREFIX}::text || lt."claimedByUserId" AND w."expiresAt" > ${now}
      )
    ORDER BY l.id
    LIMIT 500`
}

const isDaytime = (now: Date, timezone: string | null | undefined): boolean => {
  const hour = hourInZone(now, timezone || DEFAULT_ZONE)
  return hour >= DAYTIME.from && hour < DAYTIME.until
}

const languageOf = (preferred: string | null | undefined): LookbackLanguage => (preferred?.toLowerCase().startsWith('es') ? 'es' : 'en')

/** One run: sweep when it is time, then tell at most one league's stories. */
export async function runTradeLookbackTick(now: Date = new Date()): Promise<LookbackTick> {
  if (process.env.TRADE_LOOKBACK_STORIES === 'off') return tick('off')
  try {
    const state = await readState()
    // A queue that cannot be read is left alone: sweeping over it would forget which leagues are mid-rebuild.
    if (state === 'error') return tick('error', { error: 'queue read failed' })

    let queue = state?.leagues ?? []
    let builtAtIso = state?.builtAt ?? ''
    let swept = false
    const builtAt = Date.parse(builtAtIso)
    if (!state || !Number.isFinite(builtAt) || now.getTime() - builtAt >= SWEEP_EVERY_MS) {
      const due = await dueLeagues(now)
      const tries = new Map(queue.map((l) => [l.leagueId, l.tries]))
      queue = due.map((l) => ({ ...l, tries: tries.get(l.leagueId) ?? 0 }))
      builtAtIso = now.toISOString()
      await writeState({ builtAt: builtAtIso, leagues: queue }, now)
      swept = true
    }
    if (queue.length === 0) return tick('idle', { swept })

    const [league, ...rest] = queue
    const save = (leagues: QueuedLeague[]) => writeState({ builtAt: builtAtIso, leagues }, now)

    const teams = await prisma.leagueTeam.findMany({
      where: { leagueId: league.leagueId, claimedByUserId: { not: null }, platformUserId: { not: null } },
      select: { claimedByUserId: true, platformUserId: true },
    })
    const managers = teams.flatMap((t) => (t.claimedByUserId && t.platformUserId ? [{ userId: t.claimedByUserId, ownerId: t.platformUserId }] : []))
    if (managers.length === 0) {
      await save(rest)
      return tick('nothing', { queued: rest.length, swept })
    }

    const cached = await prisma.sportsDataCache.findUnique({
      where: { cacheKey: `${TRADE_GRADES_CACHE_PREFIX}${league.platformLeagueId}` },
      select: { data: true },
    })
    const raw = cached?.data as unknown as TradeGradesPayload | null | undefined
    const payload = raw && raw.version === 2 && Array.isArray(raw.trades) && raw.sleeperLeagueId === league.platformLeagueId ? raw : null
    const age = payload ? now.getTime() - Date.parse(payload.fetchedAt) : NaN
    if (!payload || !Number.isFinite(age) || age >= LEDGER_FRESH_MS) {
      if (league.tries >= MAX_TRIES) {
        await save(rest)
        return tick('dropped', { queued: rest.length, swept })
      }
      // Moved to the back BEFORE the rebuild starts, so a crash here cannot leave one league rebuilding every run.
      await save([...rest, { ...league, tries: league.tries + 1 }])
      void getTradeGrades(league.platformLeagueId, { force: true }).catch(() => undefined)
      return tick('refreshing', { queued: rest.length + 1, swept })
    }

    const due = pickLookbacks(payload.trades, managers, now)
    if (due.length === 0) {
      await save(rest)
      return tick('nothing', { queued: rest.length, swept })
    }

    const userIds = [...new Set(due.map((d) => d.userId))]
    // Read first so a manager who already had this week's story does not use up this trade's one send.
    const held = await prisma.sportsDataCache
      .findMany({ where: { cacheKey: { in: userIds.map((u) => `${WEEK_PREFIX}${u}`) }, expiresAt: { gt: now } }, select: { cacheKey: true } })
      .catch(() => null)
    if (!held) {
      await save(rest)
      return tick('error', { queued: rest.length, swept, skipped: due.length, error: 'sent-story read failed' })
    }
    const hadOneThisWeek = new Set(held.map((row) => row.cacheKey.slice(WEEK_PREFIX.length)))

    const profiles = await prisma.userProfile
      .findMany({ where: { userId: { in: userIds } }, select: { userId: true, preferredLanguage: true, timezone: true } })
      .catch(() => [] as Array<{ userId: string; preferredLanguage: string | null; timezone: string | null }>)
    const language = new Map(profiles.map((p) => [p.userId, languageOf(p.preferredLanguage)]))
    const zone = new Map(profiles.map((p) => [p.userId, p.timezone]))

    const asleep = new Set(userIds.filter((u) => !hadOneThisWeek.has(u) && !isDaytime(now, zone.get(u))))
    // Written down before anything is sent: a run that dies mid-send must not start over on this league. It keeps
    // its place only for a manager still asleep, and everyone told below is on record by then.
    const line = asleep.size > 0 ? [...rest, league] : rest
    await save(line)

    let sent = 0
    let skipped = 0
    for (const d of due) {
      if (asleep.has(d.userId)) continue
      const prefix = `${PREFIX}:${d.facts.tradeId}:${d.facts.years}`
      const mine =
        !hadOneThisWeek.has(d.userId) &&
        (await claim(`${SENT_PREFIX}${d.facts.tradeId}:${d.facts.years}:${d.userId}`, new Date(now.getTime() + SENT_KEPT_MS), now)) &&
        (await claim(`${WEEK_PREFIX}${d.userId}`, new Date(now.getTime() + WEEK_MS), now))
      if (!mine) {
        skipped += 1
        continue
      }
      const lang = language.get(d.userId) ?? 'en'
      const story = lookbackStory(d.facts, lang)
      const trend = tradingTrend(payload.trades, d.ownerId)
      await dispatchNotification({
        userIds: [d.userId],
        category: 'career_milestones',
        type: TYPE,
        title: story.title,
        body: [...story.lines, ...(trend ? [tradingTrendLine(trend, lang)] : [])].join(' '),
        actionHref: `/league/${league.leagueId}?view=trades`,
        actionLabel: lang === 'es' ? 'Ver el intercambio' : 'See the trade',
        leagueId: league.leagueId,
        severity: 'low',
        dedupePrefix: prefix,
        // Its own tag, or the phone replaces it with the next career alert (see careerMilestoneNotify.ts).
        meta: { tradeId: d.facts.tradeId, years: d.facts.years, standing: d.facts.standing, net: d.facts.net, pushTag: `${prefix}:${d.userId}` },
      })
      sent += 1
    }
    return tick(sent > 0 ? 'sent' : asleep.size > 0 ? 'waiting' : 'nothing', { queued: line.length, sent, skipped, swept })
  } catch (err) {
    console.error('[trade-lookback] run failed', err)
    return tick('error', { error: err instanceof Error ? err.message.slice(0, 120) : 'run failed' })
  }
}
