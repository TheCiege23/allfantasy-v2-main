/**
 * Redemption (2026-12-02): a commissioner option, OFF by default. At a week the commissioner chooses, one chopped
 * team comes back — the one with the best total over its LAST N scored weeks before it was chopped.
 *
 * Why "before it was chopped": a chopped roster is released, so it scores nothing afterwards. The only scores a
 * chopped team has are the ones it put up while alive, and its last N of them are the fairest comparison between
 * a team chopped in week 3 and one chopped last week (each is measured on its own final N weeks, not on weeks
 * one of them never played). A team with fewer than N scored weeks is measured on what it has.
 *
 * Who is eligible: a team chopped in a week BEFORE the redemption week. Ties: the higher total, then the more
 * recent chop, then roster id, so the answer never reshuffles between loads.
 *
 * ⚠ THIS MODULE ONLY DECIDES WHO WOULD RETURN. Bringing the team back is not built: the one restore path the
 * engine has (./chopUndoService.ts `undoLatestChop`) restores only the MOST RECENT chop and refuses once any
 * waiver claim has run since — by the redemption week the returning team's players are on other rosters. A real
 * comeback needs a fresh roster (a re-entry draft or a pick of free agents) and the engine to count the team as
 * alive again. Until that exists the rules page and the Chop page say so plainly.
 *
 * Stored in League.settings under REDEMPTION_KEY; absent = off. Pure (no I/O).
 */

export const REDEMPTION_KEY = 'guillotineRedemption'

export const REDEMPTION_LOOKBACK_CHOICES = [1, 2, 3, 4] as const
export const DEFAULT_REDEMPTION_LOOKBACK = 3

export type GuillotineRedemption = {
  enabled: boolean
  /** The week the comeback happens. Null while off. */
  week: number | null
  /** How many of each chopped team's last scored weeks are added up. */
  lookbackWeeks: number
}

export const DEFAULT_REDEMPTION: GuillotineRedemption = { enabled: false, week: null, lookbackWeeks: DEFAULT_REDEMPTION_LOOKBACK }

function isLookback(n: unknown): n is number {
  return typeof n === 'number' && (REDEMPTION_LOOKBACK_CHOICES as readonly number[]).includes(n)
}

/** The league's redemption rule. Anything malformed reads as off. */
export function readRedemption(settings: unknown): GuillotineRedemption {
  const raw = settings && typeof settings === 'object' ? (settings as Record<string, unknown>)[REDEMPTION_KEY] : null
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_REDEMPTION }
  const r = raw as Record<string, unknown>
  const week = typeof r.week === 'number' && Number.isInteger(r.week) && r.week > 0 ? r.week : null
  const lookbackWeeks = isLookback(r.lookbackWeeks) ? r.lookbackWeeks : DEFAULT_REDEMPTION_LOOKBACK
  return { enabled: r.enabled === true && week != null, week, lookbackWeeks }
}

/**
 * Validate a redemption patch. The week must leave at least one chop before it (after `startWeek`) and fall inside
 * the chop window (`endWeek`). Off is always accepted, whatever else is sent.
 */
export function normalizeRedemption(
  raw: unknown,
  bounds: { startWeek: number; endWeek: number },
): { ok: true; value: GuillotineRedemption } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: 'Turn redemption on or off.' }
  const r = raw as Record<string, unknown>
  if (typeof r.enabled !== 'boolean') return { ok: false, message: 'Turn redemption on or off.' }
  if (!r.enabled) return { ok: true, value: { ...DEFAULT_REDEMPTION } }
  const week = typeof r.week === 'string' && r.week.trim() !== '' ? Number(r.week) : r.week
  if (typeof week !== 'number' || !Number.isInteger(week) || week <= bounds.startWeek || week > bounds.endWeek) {
    return { ok: false, message: `The redemption week must be between week ${bounds.startWeek + 1} and week ${bounds.endWeek}, so at least one chop comes before it.` }
  }
  const lookback = typeof r.lookbackWeeks === 'string' ? Number(r.lookbackWeeks) : r.lookbackWeeks
  if (!isLookback(lookback)) return { ok: false, message: `Redemption adds up the last ${REDEMPTION_LOOKBACK_CHOICES.join(', ')} weeks.` }
  return { ok: true, value: { enabled: true, week, lookbackWeeks: lookback } }
}

/** One line for the rules page and the Chop page. */
export function describeRedemption(r: GuillotineRedemption): string {
  if (!r.enabled || r.week == null) return 'Off. A chopped team stays chopped.'
  const n = r.lookbackWeeks === 1 ? 'its last week' : `its last ${r.lookbackWeeks} weeks`
  return `In week ${r.week}, the chopped team with the best total over ${n} before its chop comes back.`
}

export type RedemptionCandidate = { rosterId: string; choppedInPeriod: number; total: number; weeksCounted: number }

export type RedemptionPlan = {
  week: number
  lookbackWeeks: number
  /** Every eligible chopped team, best first. */
  standings: RedemptionCandidate[]
  /** The team that would return if the comeback ran on today's chops; null when nobody is eligible yet. */
  returning: RedemptionCandidate | null
}

/**
 * Who would return. `chopped`: each chopped team and the week it went (GuillotineRosterState.choppedInPeriod).
 * `scores`: weekly scores (GuillotinePeriodScore.weekOrPeriod / periodPoints). Null when redemption is off.
 */
export function planRedemption(args: {
  redemption: GuillotineRedemption
  chopped: ReadonlyArray<{ rosterId: string; choppedInPeriod: number | null }>
  scores: ReadonlyArray<{ rosterId: string; week: number; points: number }>
}): RedemptionPlan | null {
  const { redemption } = args
  if (!redemption.enabled || redemption.week == null) return null
  const byRoster = new Map<string, Array<{ week: number; points: number }>>()
  for (const s of args.scores) {
    if (!Number.isFinite(s.points)) continue
    const list = byRoster.get(s.rosterId) ?? []
    list.push({ week: s.week, points: s.points })
    byRoster.set(s.rosterId, list)
  }
  const standings: RedemptionCandidate[] = []
  for (const c of args.chopped) {
    if (c.choppedInPeriod == null || c.choppedInPeriod >= redemption.week) continue
    const lastWeeks = (byRoster.get(c.rosterId) ?? [])
      .filter((s) => s.week <= c.choppedInPeriod!)
      .sort((a, b) => b.week - a.week)
      .slice(0, redemption.lookbackWeeks)
    const total = Math.round(lastWeeks.reduce((sum, s) => sum + s.points, 0) * 100) / 100
    standings.push({ rosterId: c.rosterId, choppedInPeriod: c.choppedInPeriod, total, weeksCounted: lastWeeks.length })
  }
  standings.sort((a, b) => b.total - a.total || b.choppedInPeriod - a.choppedInPeriod || a.rosterId.localeCompare(b.rosterId))
  return { week: redemption.week, lookbackWeeks: redemption.lookbackWeeks, standings, returning: standings[0] ?? null }
}
