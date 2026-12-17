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
 * PICK'EM season points (2026-12-03, ./pickem.ts — chops and top scorers called while chopped), then the more recent
 * chop, then roster id, so the answer never reshuffles between loads. Pick'em comes first among the tie-breaks
 * because it is the one thing a chopped manager could still DO about their own comeback; a manager who never
 * picked has 0 and falls through to the old order, so a league that ignores pick'em is decided exactly as before.
 *
 * HOW THE TEAM COMES BACK: the RE-ENTRY DRAFT (owner, 2026-12-02). By the redemption week the returning team's old
 * players are on other rosters, so it cannot simply be restored (./chopUndoService.ts restores only the most recent
 * chop, before any waiver run). Once the chop before the redemption week has landed, the returning team(s) are
 * counted alive again and draft a whole new roster from the free agents, in the dispersal draft's room with a pick
 * clock and auto-pick (./reentryDraftRun.ts). This module only decides WHO returns.
 *
 * Stored in League.settings under REDEMPTION_KEY; absent = off. Pure (no I/O).
 */

export const REDEMPTION_KEY = 'guillotineRedemption'

export const REDEMPTION_LOOKBACK_CHOICES = [1, 2, 3, 4] as const
export const DEFAULT_REDEMPTION_LOOKBACK = 3
/** How many chopped teams come back through the re-entry draft. */
export const REDEMPTION_RETURNING_CHOICES = [1, 2, 3] as const
export const DEFAULT_REDEMPTION_RETURNING = 1
/** The re-entry draft's pick clock, in seconds: when it runs out the best player for the roster is picked. */
export const REENTRY_PICK_SECONDS_CHOICES = [60, 120, 300, 600] as const
export const DEFAULT_REENTRY_PICK_SECONDS = 120

export type GuillotineRedemption = {
  enabled: boolean
  /** The week the comeback happens. Null while off. */
  week: number | null
  /** How many of each chopped team's last scored weeks are added up. */
  lookbackWeeks: number
  /** How many chopped teams return (the best totals). */
  returningTeams: number
  /** The re-entry draft's pick clock, in seconds. */
  pickSeconds: number
}

export const DEFAULT_REDEMPTION: GuillotineRedemption = {
  enabled: false,
  week: null,
  lookbackWeeks: DEFAULT_REDEMPTION_LOOKBACK,
  returningTeams: DEFAULT_REDEMPTION_RETURNING,
  pickSeconds: DEFAULT_REENTRY_PICK_SECONDS,
}

function isLookback(n: unknown): n is number {
  return typeof n === 'number' && (REDEMPTION_LOOKBACK_CHOICES as readonly number[]).includes(n)
}
function isReturning(n: unknown): n is number {
  return typeof n === 'number' && (REDEMPTION_RETURNING_CHOICES as readonly number[]).includes(n)
}
function isPickSeconds(n: unknown): n is number {
  return typeof n === 'number' && (REENTRY_PICK_SECONDS_CHOICES as readonly number[]).includes(n)
}
function num(v: unknown): unknown {
  return typeof v === 'string' && v.trim() !== '' ? Number(v) : v
}

/** Cheap pre-check for hot paths: the league has a Redemption setting stored at all. */
export function hasRedemptionSetting(settings: unknown): boolean {
  return Boolean(settings && typeof settings === 'object' && (settings as Record<string, unknown>)[REDEMPTION_KEY])
}

/** The league's redemption rule. Anything malformed reads as off. */
export function readRedemption(settings: unknown): GuillotineRedemption {
  const raw = settings && typeof settings === 'object' ? (settings as Record<string, unknown>)[REDEMPTION_KEY] : null
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_REDEMPTION }
  const r = raw as Record<string, unknown>
  const week = typeof r.week === 'number' && Number.isInteger(r.week) && r.week > 0 ? r.week : null
  const lookbackWeeks = isLookback(r.lookbackWeeks) ? r.lookbackWeeks : DEFAULT_REDEMPTION_LOOKBACK
  const returningTeams = isReturning(r.returningTeams) ? r.returningTeams : DEFAULT_REDEMPTION_RETURNING
  const pickSeconds = isPickSeconds(r.pickSeconds) ? r.pickSeconds : DEFAULT_REENTRY_PICK_SECONDS
  return { enabled: r.enabled === true && week != null, week, lookbackWeeks, returningTeams, pickSeconds }
}

/**
 * The first week Redemption can be set for: the week after the league's FIRST CHOP PERIOD ends (2026-12-15).
 *
 * A comeback needs a chopped team, and the first chop lands at the end of the first period: the first chop week
 * itself in a one-week league (so the answer is the week after it, as it always was), the first chop week + 1 in a
 * two-week league, and so on. Any earlier week has nobody to bring back and its re-entry draft can never open
 * (./reentryDraft.ts), so the validator refuses it and the rules page does not offer it.
 */
export function firstRedemptionWeek(startWeek: number, periodWeeks: number = 1): number {
  const n = Number.isFinite(periodWeeks) ? Math.max(1, Math.floor(periodWeeks)) : 1
  return startWeek + n
}

/**
 * Validate a redemption patch. The week must leave at least one chop before it (`firstRedemptionWeek`: after
 * `startWeek`, and after the whole first period when `periodWeeks` is more than one) and fall inside the chop
 * window (`endWeek`). Off is always accepted, whatever else is sent.
 */
export function normalizeRedemption(
  raw: unknown,
  bounds: { startWeek: number; endWeek: number; periodWeeks?: number },
): { ok: true; value: GuillotineRedemption } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: 'Turn redemption on or off.' }
  const r = raw as Record<string, unknown>
  if (typeof r.enabled !== 'boolean') return { ok: false, message: 'Turn redemption on or off.' }
  if (!r.enabled) return { ok: true, value: { ...DEFAULT_REDEMPTION } }
  const week = typeof r.week === 'string' && r.week.trim() !== '' ? Number(r.week) : r.week
  const firstWeek = firstRedemptionWeek(bounds.startWeek, bounds.periodWeeks ?? 1)
  if (typeof week !== 'number' || !Number.isInteger(week) || week < firstWeek || week > bounds.endWeek) {
    // A one-week league gets the message it always got; the extra wording is for multi-week periods only.
    const multiWeek = firstWeek - bounds.startWeek > 1
    if (multiWeek && firstWeek > bounds.endWeek) {
      return { ok: false, message: `There is no week for Redemption: the first chop is at the end of week ${firstWeek - 1}, and the last chop week is week ${bounds.endWeek}.` }
    }
    return {
      ok: false,
      message: `The redemption week must be between week ${firstWeek} and week ${bounds.endWeek}, so at least one chop comes before it.${multiWeek ? ` The first chop is at the end of week ${firstWeek - 1}.` : ''}`,
    }
  }
  const lookback = num(r.lookbackWeeks)
  if (!isLookback(lookback)) return { ok: false, message: `Redemption adds up the last ${REDEMPTION_LOOKBACK_CHOICES.join(', ')} weeks.` }
  // Older clients send neither: the defaults.
  const returning = r.returningTeams === undefined ? DEFAULT_REDEMPTION_RETURNING : num(r.returningTeams)
  if (!isReturning(returning)) return { ok: false, message: `${REDEMPTION_RETURNING_CHOICES.join(', ')} teams can come back.` }
  const pick = r.pickSeconds === undefined ? DEFAULT_REENTRY_PICK_SECONDS : num(r.pickSeconds)
  if (!isPickSeconds(pick)) return { ok: false, message: 'Choose a pick clock for the re-entry draft.' }
  return { ok: true, value: { enabled: true, week, lookbackWeeks: lookback, returningTeams: returning, pickSeconds: pick } }
}

/** One line for the rules page and the Chop page. */
export function describeRedemption(r: GuillotineRedemption): string {
  if (!r.enabled || r.week == null) return 'Off. A chopped team stays chopped.'
  const n = r.lookbackWeeks === 1 ? 'its last week' : `its last ${r.lookbackWeeks} weeks`
  const who = r.returningTeams > 1 ? `the ${r.returningTeams} chopped teams with the best totals` : 'the chopped team with the best total'
  const over = r.returningTeams > 1 ? n.replace('its', 'their') : n
  return `In week ${r.week}, ${who} over ${over} before ${r.returningTeams > 1 ? 'their chops come' : 'its chop comes'} back through a re-entry draft of free agents.`
}

export type RedemptionCandidate = { rosterId: string; choppedInPeriod: number; total: number; weeksCounted: number }

export type RedemptionPlan = {
  week: number
  lookbackWeeks: number
  /** Every eligible chopped team, best first. */
  standings: RedemptionCandidate[]
  /** The team that would return if the comeback ran on today's chops; null when nobody is eligible yet. */
  returning: RedemptionCandidate | null
  /** Every team that would return (the top `returningTeams`), best first. */
  returningAll: RedemptionCandidate[]
}

/**
 * Who would return. `chopped`: each chopped team and the week it went (GuillotineRosterState.choppedInPeriod).
 * `scores`: weekly scores (GuillotinePeriodScore.weekOrPeriod / periodPoints). `pickemPoints`: each roster's pick'em
 * season points (./nextChopPickStore.ts `loadPickemSeasonPoints`), the first tie-break after total; absent or missing
 * a roster = 0. Null when redemption is off.
 */
export function planRedemption(args: {
  redemption: GuillotineRedemption
  chopped: ReadonlyArray<{ rosterId: string; choppedInPeriod: number | null }>
  scores: ReadonlyArray<{ rosterId: string; week: number; points: number }>
  pickemPoints?: ReadonlyMap<string, number>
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
  const pickem = (rosterId: string) => args.pickemPoints?.get(rosterId) ?? 0
  standings.sort(
    (a, b) => b.total - a.total || pickem(b.rosterId) - pickem(a.rosterId) || b.choppedInPeriod - a.choppedInPeriod || a.rosterId.localeCompare(b.rosterId),
  )
  const returningAll = standings.slice(0, Math.max(1, redemption.returningTeams ?? 1))
  return { week: redemption.week, lookbackWeeks: redemption.lookbackWeeks, standings, returning: standings[0] ?? null, returningAll }
}
