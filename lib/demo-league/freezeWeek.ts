/**
 * Freeze the demo at one finished week — the pure half (no DB, no I/O).
 *
 * The live demo shows whatever the source league looks like right now: an empty scoreboard on a
 * Tuesday, a half-played one on a Sunday, last season's leftovers in the offseason. A frozen demo
 * shows one chosen, finished week instead, every visit, all year.
 *
 * It works on the `SourceSnapshot` — the one object the whole demo is built from — so the view
 * builder, the redactor and the leak assertion run on a frozen week exactly as on a live one.
 *
 * What "the league as of the end of week N" means here:
 *   - weeks up to N keep their scores; later weeks keep their PAIRINGS at 0–0, so the standings
 *     board still knows the rest of the schedule (who has clinched) without knowing any result;
 *   - week N is the week on screen (`pinnedWeek`), and nothing is mid-play;
 *   - trades accepted after the cutoff are dropped.
 *
 * ⚠ ROSTERS ARE NOT REWOUND. `Roster` holds only today's lineup, so a snapshot carries the rosters
 * of the moment it was TAKEN. Freeze a week soon after it ends and they match it; freeze an old
 * week and they do not. Nothing here can check that — it is why the admin screen says so.
 */
import type { SourceSnapshot } from './source'
import { makeWeekIsFinished } from './weekProgress'

export type FreezeRefusal = 'no_such_week' | 'week_not_finished'

export type FreezeResult = { ok: true; snapshot: SourceSnapshot } | { ok: false; reason: FreezeRefusal }

/** The weeks that can be frozen: every team has points and the week is not the one being played. */
export function freezableWeeks(src: SourceSnapshot): number[] {
  const finished = makeWeekIsFinished(src.weekRows, src.inProgressWeek)
  return [...new Set(src.weekRows.map((r) => r.week))].filter(finished).sort((a, b) => a - b)
}

/**
 * `tradeCutoff`: trades accepted after it are dropped. Null keeps every trade the source has —
 * right when the week just ended, and the only honest choice when the schedule cannot say when
 * the week ended.
 */
export function freezeSnapshotAtWeek(src: SourceSnapshot, week: number, tradeCutoff: Date | null): FreezeResult {
  if (!Number.isInteger(week) || !src.weekRows.some((r) => r.week === week)) return { ok: false, reason: 'no_such_week' }
  if (!freezableWeeks(src).includes(week)) return { ok: false, reason: 'week_not_finished' }

  const weekRows = src.weekRows.map((r) => (r.week <= week ? { ...r } : { ...r, pointsFor: 0, pointsAgainst: 0, win: 0 }))

  const cutoffMs = tradeCutoff ? tradeCutoff.getTime() : null
  const trades = cutoffMs == null ? src.trades : src.trades.filter((t) => new Date(t.acceptedAt).getTime() <= cutoffMs)
  const seasonStartMs = Date.UTC(src.league.season, 0, 1)
  const tradeCountThisSeason = trades.filter((t) => new Date(t.acceptedAt).getTime() >= seasonStartMs).length

  return {
    ok: true,
    snapshot: { ...src, weekRows, inProgressWeek: null, pinnedWeek: week, trades, tradeCountThisSeason },
  }
}

/** What is stored: the trimmed snapshot plus who froze it, when, and for which source league. */
export type FrozenDemo = {
  v: 1
  leagueId: string
  week: number
  season: number | null
  capturedAt: string
  frozenByUserId: string
  snapshot: SourceSnapshot
}

/** JSON has no Date; `lastSyncedAt` is the only one a snapshot carries. */
export function serializeFrozenDemo(f: FrozenDemo): string {
  return JSON.stringify(f)
}

/**
 * Null for anything that is not a complete frozen demo. A half-readable snapshot must never be
 * served: its `teams`/`users` are the redactor's list of what to hide, so a snapshot missing them
 * would anonymize nothing.
 */
export function parseFrozenDemo(raw: string | null | undefined): FrozenDemo | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<FrozenDemo>
    const s = v.snapshot as SourceSnapshot | undefined
    if (v.v !== 1 || typeof v.leagueId !== 'string' || !v.leagueId) return null
    if (typeof v.week !== 'number' || !Number.isInteger(v.week)) return null
    if (typeof v.capturedAt !== 'string' || Number.isNaN(new Date(v.capturedAt).getTime())) return null
    if (!s || typeof s !== 'object' || !s.league || typeof s.league !== 'object') return null
    if (s.league.id !== v.leagueId) return null
    for (const k of ['teams', 'users', 'weekRows', 'rosters', 'trades', 'openAlertHeadlines'] as const) {
      if (!Array.isArray(s[k])) return null
    }
    if (s.teams.length === 0 || s.pinnedWeek !== v.week) return null
    const synced = (s.league as { lastSyncedAt?: unknown }).lastSyncedAt
    const lastSyncedAt = typeof synced === 'string' && !Number.isNaN(new Date(synced).getTime()) ? new Date(synced) : null
    return {
      v: 1,
      leagueId: v.leagueId,
      week: v.week,
      season: typeof v.season === 'number' ? v.season : null,
      capturedAt: v.capturedAt,
      frozenByUserId: typeof v.frozenByUserId === 'string' ? v.frozenByUserId : '',
      snapshot: { ...s, league: { ...s.league, lastSyncedAt } },
    }
  } catch {
    return null
  }
}
