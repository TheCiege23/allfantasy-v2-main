/**
 * The league-health meter's "why", its weekly history and its "since last week" (2026-12-02). Pure functions: no
 * database, no clock of their own, so the read (lib/league-health/leagueHealthSummary.ts) and its tests share them.
 *
 * WHY — each bar names the facts it was scored from. Every fact comes from the snapshot the score came from
 * (`metrics`, `participation`, `scoreInputs`); nothing is re-derived here, so the explanation cannot drift from
 * the number. Tones follow the engine (lib/league-health/league-health-engine.ts): a fact that raised the bar is
 * `good`, one that lowered it `bad`.
 *
 * HISTORY — at most one point a week, kept in `League.settings.health_history` (newest last, 26 points: a season
 * and a half). No new table: past scores are a convenience, not a record, and a lost history costs a trend line.
 */

export type HealthFact = { text: string; tone: 'good' | 'bad' | 'info' }
export type HealthBarKey = 'activity' | 'participation' | 'fairness' | 'sustainability'
export type HealthWhy = Partial<Record<HealthBarKey, HealthFact[]>>

export type HealthSnapshotFacts = {
  teamCount: number
  metrics: {
    activeManagers: number
    inactiveTeams: number
    lineupSubmissionRate: number | null
    tradeActivity: number
    waiverActivity: number
    chatMessagesLast7Days: number
    /** Pirate leagues only; null or absent everywhere else. */
    pirateActiveTeams?: number | null
  }
  participation?: { activeManagers: number | null; totalManagers: number | null } | null
  scoreInputs?: {
    waiverType: string
    tradeReviewProcess: string
    abandonedTeams: number
    disputeCount: number
    unresolvedDisputes: number
    departureSignals: number
    /** Teams whose manager's activity was read; 0 = unread, which is not "nobody is active". */
    managersMeasured?: number
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function healthBarFacts(snap: HealthSnapshotFacts, opts: { lineupsSetThemselves?: boolean } = {}): HealthWhy {
  const m = snap.metrics
  const teams = snap.teamCount
  const rate = m.lineupSubmissionRate == null ? null : Math.round(Math.max(0, Math.min(1, m.lineupSubmissionRate)) * 100)
  const why: HealthWhy = {}
  /** Nobody's activity was read: the score left it out, so the facts must not call anyone active or idle. */
  const unread = snap.scoreInputs?.managersMeasured === 0

  why.activity = [
    unread
      ? { text: 'Who is active could not be read yet, so it is not part of this score.', tone: 'info' }
      : { text: `${m.activeManagers} of ${teams} managers active.`, tone: m.activeManagers >= teams ? 'good' : m.activeManagers >= teams * 0.75 ? 'info' : 'bad' },
    ...(opts.lineupsSetThemselves || rate == null ? [] : [{ text: `Lineups set by ${rate}% of teams.`, tone: rate >= 90 ? 'good' : 'bad' } as HealthFact]),
    {
      text: `${plural(m.tradeActivity, 'trade')} and ${plural(m.waiverActivity, 'waiver claim')} in the last 7 days.`,
      tone: m.tradeActivity + m.waiverActivity > 0 ? 'good' : 'bad',
    },
    { text: `${plural(m.chatMessagesLast7Days, 'chat message')} in the last 7 days.`, tone: m.chatMessagesLast7Days > 0 ? 'good' : 'info' },
    ...(m.pirateActiveTeams == null ? [] : [{
      text: `${m.pirateActiveTeams} of ${teams} teams made a Pirate move in the last 7 days.`,
      tone: m.pirateActiveTeams >= teams ? 'good' : m.pirateActiveTeams >= teams * 0.75 ? 'info' : 'bad',
    } as HealthFact]),
  ]

  const p = snap.participation
  if (p && p.activeManagers != null && p.totalManagers) {
    why.participation = [
      { text: `${p.activeManagers} of ${p.totalManagers} managers are still taking part.`, tone: p.activeManagers >= p.totalManagers ? 'good' : 'bad' },
    ]
  }

  const i = snap.scoreInputs
  if (i) {
    why.fairness = [
      String(i.waiverType).toUpperCase() === 'FAAB'
        ? { text: 'Waivers run on FAAB bids.', tone: 'good' }
        : { text: 'Waivers are not FAAB. FAAB bidding scores as fairer.', tone: 'info' },
      i.tradeReviewProcess !== 'none'
        ? { text: 'Trades are reviewed before they go through.', tone: 'good' }
        : { text: 'Trades go through without a review.', tone: 'info' },
      i.abandonedTeams === 0
        ? { text: 'No abandoned teams.', tone: 'good' }
        : { text: `${plural(i.abandonedTeams, 'team looks', 'teams look')} abandoned.`, tone: 'bad' },
      i.disputeCount === 0
        ? { text: 'No disputes filed.', tone: 'good' }
        : { text: `${plural(i.disputeCount, 'dispute')} filed.`, tone: 'bad' },
    ]
    why.sustainability = [
      ...(m.inactiveTeams === 0
        ? unread ? [] : [{ text: 'Every team has been active in the last 14 days.', tone: 'good' } as HealthFact]
        : [{ text: `${plural(m.inactiveTeams, 'team has', 'teams have')} been quiet for over 14 days.`, tone: 'bad' } as HealthFact]),
      ...(opts.lineupsSetThemselves || rate == null
        ? []
        : [{ text: rate >= 90 ? 'At least 90% of lineups are set.' : `Only ${rate}% of lineups are set.`, tone: rate >= 90 ? 'good' : 'bad' } as HealthFact]),
      i.unresolvedDisputes === 0
        ? { text: 'No open disputes.', tone: 'good' }
        : { text: `${plural(i.unresolvedDisputes, 'dispute is', 'disputes are')} still open.`, tone: 'bad' },
      ...(i.departureSignals > 0
        ? [{ text: `${plural(i.departureSignals, 'manager has', 'managers have')} talked about leaving.`, tone: 'bad' } as HealthFact]
        : []),
    ]
  }
  return why
}

/* ── Weekly history ─────────────────────────────────────────────────────────────────────────────── */

export const HEALTH_HISTORY_KEY = 'health_history'
export const HEALTH_HISTORY_MAX = 26
const DAY_MS = 86_400_000
/** A new point at most every 6 days: one a week, with slack for when the commissioner looks. */
const POINT_EVERY_MS = 6 * DAY_MS

export type HealthPoint = { at: string; score: number; rules?: number }

/**
 * How a saved score was made. 2 (2026-12-25) = an imported league's managers are counted from their synced moves.
 * Scores saved for imported leagues before that left them out, so a league with 8 of 12 managers gone quiet has a 74
 * on file and scores 42 today: comparing the two would report a fall that never happened. AllFantasy leagues were
 * always counted, so every point of theirs still compares.
 */
export const HEALTH_SCORE_RULES = 2

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** The stored points, oldest first; malformed entries are dropped. */
export function readHealthHistory(settings: unknown): HealthPoint[] {
  const raw = record(settings)[HEALTH_HISTORY_KEY]
  if (!Array.isArray(raw)) return []
  return raw
    .map((p) => record(p))
    .filter((p) => typeof p.at === 'string' && Number.isFinite(Date.parse(p.at as string)) && typeof p.score === 'number' && Number.isFinite(p.score))
    .map((p) => ({ at: p.at as string, score: Math.round(p.score as number), ...(typeof p.rules === 'number' ? { rules: p.rules } : {}) }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}

/** The points today's score may be compared with: all of them, or for an imported league those scored the same way. */
export function comparableHealthHistory(settings: unknown, imported: boolean): HealthPoint[] {
  const history = readHealthHistory(settings)
  return imported ? history.filter((p) => p.rules === HEALTH_SCORE_RULES) : history
}

/** When a league's next weekly score is due: now, or once its newest comparable point is 6 days old. */
export const HEALTH_POINT_EVERY_MS = POINT_EVERY_MS

/** Settings with today's score appended, or null when the last point is under 6 days old (nothing to write). */
export function withHealthPoint(settings: unknown, score: number, now: Date, imported = false): Record<string, unknown> | null {
  const history = comparableHealthHistory(settings, imported)
  const last = history[history.length - 1]
  if (last && now.getTime() - Date.parse(last.at) < POINT_EVERY_MS) return null
  const point: HealthPoint = { at: now.toISOString(), score: Math.round(score), ...(imported ? { rules: HEALTH_SCORE_RULES } : {}) }
  const next = [...history, point].slice(-HEALTH_HISTORY_MAX)
  return { ...record(settings), [HEALTH_HISTORY_KEY]: next }
}

/** "↑6 since last week": the change from the newest point at least 5 days old. Null without one. */
export function healthChange(history: readonly HealthPoint[], current: number, now: Date): { change: number; days: number } | null {
  for (let k = history.length - 1; k >= 0; k--) {
    const age = now.getTime() - Date.parse(history[k].at)
    if (age >= 5 * DAY_MS) return { change: Math.round(current) - history[k].score, days: Math.round(age / DAY_MS) }
  }
  return null
}

/* ── Nudges ─────────────────────────────────────────────────────────────────────────────────────── */

export const HEALTH_NUDGES_KEY = 'health_nudges'
/** One nudge per manager per day, whoever presses the button. */
export const NUDGE_EVERY_MS = DAY_MS

/** userId → when they were last nudged. */
export function readNudges(settings: unknown): Record<string, string> {
  const raw = record(record(settings)[HEALTH_NUDGES_KEY])
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && Number.isFinite(Date.parse(v))) out[k] = v
  return out
}

export function recentlyNudged(nudges: Record<string, string>, userId: string, now: Date): boolean {
  const at = nudges[userId]
  return Boolean(at && now.getTime() - Date.parse(at) < NUDGE_EVERY_MS)
}

/* ── Warnings ───────────────────────────────────────────────────────────────────────────────────── */

/**
 * "Warn" (2026-12-05, the commissioner's step after a nudge): a message the commissioner writes, sent as a
 * notification. Kept apart from nudges because it is the next rung: a manager warned this week is offered
 * "Find a replacement" next, not another warning.
 */
export const HEALTH_WARNS_KEY = 'health_warns'
/** One warning per manager per week. */
export const WARN_EVERY_MS = 7 * DAY_MS
/** The longest warning we send; the composer holds the same limit. */
export const WARN_MAX_CHARS = 600

/** userId → when they were last warned. */
export function readWarns(settings: unknown): Record<string, string> {
  const raw = record(record(settings)[HEALTH_WARNS_KEY])
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && Number.isFinite(Date.parse(v))) out[k] = v
  return out
}

export function recentlyWarned(warns: Record<string, string>, userId: string, now: Date): boolean {
  const at = warns[userId]
  return Boolean(at && now.getTime() - Date.parse(at) < WARN_EVERY_MS)
}

/* ── Trend line ─────────────────────────────────────────────────────────────────────────────────── */

/**
 * A sparkline scaled to its own range (at least 10 points tall), so a move from 54 to 72 reads as a climb. The
 * Decide tab's healthTrendLine draws on the full 0–100 scale, where the same move is a flat line.
 */
export function healthSparkline(
  values: ReadonlyArray<number>,
  width: number,
  height: number,
): { points: string; last: { x: number; y: number }; first: number; latest: number } | null {
  const pts = values.filter((n) => Number.isFinite(n))
  if (pts.length < 2) return null
  const inset = 5
  let lo = Math.min(...pts)
  let hi = Math.max(...pts)
  if (hi - lo < 10) {
    const mid = (hi + lo) / 2
    lo = mid - 5
    hi = mid + 5
  }
  const step = (width - inset * 2) / (pts.length - 1)
  const y = (v: number) => inset + ((hi - v) / (hi - lo)) * (height - inset * 2)
  const coords = pts.map((v, i) => ({ x: inset + i * step, y: y(v) }))
  return {
    points: coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' '),
    last: coords[coords.length - 1],
    first: Math.round(pts[0]),
    latest: Math.round(pts[pts.length - 1]),
  }
}
