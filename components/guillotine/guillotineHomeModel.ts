/**
 * Pure view-model for the Guillotine specialty home. No fetching, no rules: every tier comes from
 * the engine's `getDangerTiers` (summary.dangerTiers) exactly as served.
 */

export type DangerTierRow = { rosterId: string; displayName?: string; tier: string; pointsFromChopZone: number; immune?: boolean }

export interface ChopLineRow {
  rosterId: string
  rank: number
  name: string
  /** The score the engine ranked on (period points, or its fallback); null when not served. */
  points: number | null
  /** Points above the cut (lowest score); 0 for the chop zone. */
  margin: number
  tier: 'safe' | 'danger' | 'chop_zone'
  /** Last week's top scorer: this week's chop cannot take it (Chop Watch, lib/guillotine/chopWatch.ts). */
  immune: boolean
  isMe: boolean
  /** Bar width, 0–100, relative to the top score. */
  barPct: number
  /** Draw the dashed cut line above this row (the first chop-zone row). */
  cutAbove: boolean
}

interface ChopLine {
  rows: ChopLineRow[]
  cutScore: number | null
  me: ChopLineRow | null
  alive: number
}

/**
 * Sorted safest-first by the engine's margin. `scores` is the engine's own ranking score per roster
 * (summary.home.scores); without it the line still orders and tags correctly but has no score to
 * print (`points` null).
 */
export function buildChopLine(
  tiers: readonly DangerTierRow[] | null | undefined,
  myRosterId: string | null | undefined,
  scores?: Record<string, number> | null,
): ChopLine {
  const list = [...(tiers ?? [])]
  if (list.length === 0) return { rows: [], cutScore: null, me: null, alive: 0 }
  const sorted = list.sort((a, b) => b.pointsFromChopZone - a.pointsFromChopZone)
  const scoreOf = (t: DangerTierRow): number | null => {
    const v = scores?.[t.rosterId]
    return typeof v === 'number' && Number.isFinite(v) ? v : null
  }
  const zone = list.find((t) => t.tier === 'chop_zone')
  const cutScore = zone ? scoreOf(zone) : null
  // Bars scale on the score when known, else on the margin (same order either way).
  const barValue = (t: DangerTierRow) => scoreOf(t) ?? t.pointsFromChopZone
  const top = Math.max(...sorted.map(barValue), 0)
  let cutDrawn = false
  const rows: ChopLineRow[] = sorted.map((t, i) => {
    const tier = t.tier === 'chop_zone' || t.tier === 'danger' ? t.tier : 'safe'
    const cutAbove = tier === 'chop_zone' && !cutDrawn
    if (cutAbove) cutDrawn = true
    return {
      rosterId: t.rosterId,
      rank: i + 1,
      name: t.displayName?.trim() || 'A team',
      points: scoreOf(t),
      margin: t.pointsFromChopZone,
      tier,
      immune: t.immune === true,
      isMe: !!myRosterId && t.rosterId === myRosterId,
      barPct: top > 0 ? Math.max(4, Math.min(100, (barValue(t) / top) * 100)) : 4,
      cutAbove,
    }
  })
  return { rows, cutScore, me: rows.find((r) => r.isMe) ?? null, alive: rows.length }
}

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`
}

/** Hero headline for the viewer, worded from the engine's tier. */
export function guillotineHeadline(args: {
  week: number
  me: ChopLineRow | null
  alive: number
  myChoppedWeek: number | null
}): string {
  const { week, me, alive, myChoppedWeek } = args
  if (myChoppedWeek != null) return `Week ${week} · You were chopped in week ${myChoppedWeek}`
  if (!me) return `Week ${week} · ${alive} alive`
  if (me.tier === 'chop_zone') return `Week ${week} · You’re in the chop zone`
  return `Week ${week} · You’re ${me.margin.toFixed(1)} points over the chop line`
}

/**
 * The hub hero's title: this week's verdict for the viewer, or null when they hold no roster in the league. The
 * hero leads with this rather than the league's name — the workspace banner above already carries the identity.
 * Short on purpose: it is set in the display face, and "You're … points over the cut" wrapped to a lone "CUT".
 */
export function guillotineVerdict(args: { me: ChopLineRow | null; myChoppedWeek: number | null }): string | null {
  const { me, myChoppedWeek } = args
  if (myChoppedWeek != null) return `Chopped in week ${myChoppedWeek}`
  if (!me) return null
  if (me.tier === 'chop_zone') return 'In the chop zone'
  return `${me.margin.toFixed(1)} over the chop line`
}

/** "Week 4 of 11" when the league's last chop week is configured and not yet passed; otherwise "Week 4". */
export function guillotineWeekLabel(week: number, endWeek: number | null | undefined, periodWeeks?: number | null): string {
  // A two-week period is keyed by its last week (lib/guillotine/eliminationPeriods.ts): "Weeks 3–4 of 18".
  const span = (periodWeeks ?? 1) > 1 ? `Weeks ${week - (periodWeeks ?? 1) + 1}–${week}` : `Week ${week}`
  return endWeek != null && endWeek >= week ? `${span} of ${endWeek}` : span
}

const TIEBREAK_LABEL: Record<string, string> = {
  season_points: 'Total season points',
  previous_period: 'Last week’s points',
  draft_slot: 'Draft slot, week 1 only (the later slot loses)',
  bench_points: 'Bench points',
  commissioner: 'Commissioner decision',
  random: 'Random draw',
}

/**
 * The league's configured tiebreak order in words (falls back to the step id). In an MLB two-week league
 * (`periodWeeks` 2, lib/guillotine/eliminationPeriods.ts) the previous-period step reads the last period.
 */
export function tiebreakLabels(order: readonly string[] | null | undefined, periodWeeks?: number): string[] {
  return (order ?? []).map((s) =>
    s === 'previous_period' && (periodWeeks ?? 1) > 1 ? 'Last period’s points' : TIEBREAK_LABEL[s] ?? s.replace(/_/g, ' '),
  )
}

/**
 * The Rules & Settings card, in words. It used to print the stored config verbatim ("Elimination end 11",
 * `season_points → previous_period`, "— pts"); the tiebreak order uses tiebreakLabels so it reads exactly as the
 * hub's "Ties are broken by" card on the same page.
 */
export type GuillotineTradeWindow = {
  tradesAllowed: boolean
  tradesCloseAtTeamsLeft: number | null
  tradesClosed: boolean
  /** Teams alive now; null when trades are off or the count could not be read. */
  teamsLeft: number | null
}

/**
 * The one line the home shows about trades (lib/guillotine/guillotineTrades.ts), or null when there is nothing to
 * warn about: trades off, or on with no closing point.
 */
export function guillotineTradeWindowLine(t: GuillotineTradeWindow | null | undefined): string | null {
  if (!t?.tradesAllowed || t.tradesCloseAtTeamsLeft == null) return null
  if (t.tradesClosed) return `Trades are closed. They closed once ${t.tradesCloseAtTeamsLeft} teams were left.`
  const now = t.teamsLeft != null ? ` ${t.teamsLeft} are left now.` : ''
  return `Trades close once ${t.tradesCloseAtTeamsLeft} teams are left.${now}`
}

const PERIOD_WORD: Record<number, string> = { 2: 'two', 3: 'three', 4: 'four' }

export function guillotineRuleRows(config: {
  eliminationStartWeek: number
  eliminationEndWeek: number | null
  teamsPerChop: number
  tiebreakerOrder?: readonly string[] | null
  dangerMarginPoints: number | null
  trades?: GuillotineTradeWindow | null
  freeAgencyFromWeek?: number | null
  /** 2 in a two-week league: a chop ends each two-week period, not each week. */
  periodWeeks?: number | null
  /** The summary's `scheduleLines` (chopSchedule.ts `describeSchedule`): double-chop, no-chop and stepped weeks. */
  scheduleLines?: readonly string[] | null
  /** 'roto': the cut is ranked on roto totals, so the danger margin is roto points, not fantasy points. */
  chopScoring?: string | null
}): { label: string; value: string | string[] }[] {
  const ties = tiebreakLabels(config.tiebreakerOrder)
  const t = config.trades
  return [
    { label: 'First chop', value: `Week ${config.eliminationStartWeek}` },
    { label: 'Last chop', value: config.eliminationEndWeek != null ? `Week ${config.eliminationEndWeek}` : 'No last week set' },
    // A schedule with double-chop, no-chop or stepped weeks reads it in full: "1 team each week" was shown
    // over a schedule that chopped two in week 10 (2026-12-02).
    { label: (config.periodWeeks ?? 1) > 1 ? `Chopped each ${PERIOD_WORD[config.periodWeeks ?? 2] ?? config.periodWeeks}-week period` : 'Chopped each week', value: chopScheduleValue(config) },
    {
      label: 'Danger tier',
      value: config.dangerMarginPoints != null ? `Within ${config.dangerMarginPoints} ${config.chopScoring === 'roto' ? 'roto points' : 'points'} of the chop line` : 'Not set',
    },
    { label: 'Ties are broken by', value: ties.length > 0 ? ties : 'Not set' },
    ...(t
      ? [{
          label: 'Trades',
          value: !t.tradesAllowed ? 'Off' : t.tradesClosed ? 'Closed' : t.tradesCloseAtTeamsLeft != null ? `On until ${t.tradesCloseAtTeamsLeft} teams are left` : 'On',
        }]
      : []),
    ...(config.freeAgencyFromWeek != null ? [{ label: 'Chopped players skip waivers', value: `From week ${config.freeAgencyFromWeek}` }] : []),
  ]
}

/** The chop count, or every line of the schedule when it is more than one rule (FAAB and immunity lines left out). */
function chopScheduleValue(config: { teamsPerChop: number; scheduleLines?: readonly string[] | null }): string | string[] {
  const base = `${config.teamsPerChop} ${config.teamsPerChop === 1 ? 'team' : 'teams'}`
  const chopLines = (config.scheduleLines ?? []).filter((l) => /^(From week|Week \d|Once )/.test(l))
  return chopLines.length > 1 ? chopLines : base
}

/** Tier → the spec's words. Colour is never the only signal; this text always renders. */
export function tierLabel(tier: ChopLineRow['tier']): string {
  return tier === 'chop_zone' ? 'Chop zone' : tier === 'danger' ? 'Danger' : 'Safe'
}

/**
 * Who a replayed chop names. The replay overlay reads "Chopped @name"; it was handed "Week 3" and read
 * "Chopped @Week 3". Undefined when no name is known: the overlay then plays without one.
 */
export function choppedTeamNames(chopped: ReadonlyArray<{ name?: string | null; week?: number | null }> | null | undefined, week: number): string | undefined {
  const names = (chopped ?? []).filter((c) => c.week === week).map((c) => c.name?.trim()).filter((n): n is string => Boolean(n))
  return names.length > 0 ? names.join(' & ') : undefined
}
